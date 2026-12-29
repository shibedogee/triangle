#define WEBVIEW_STATIC
#include "triangle_host.h"

#include "buffer.h"
#include "json.h"
#include "platform.h"
#include "server.h"
#include "webview/api.h"
#include "window.h"

#include <stdarg.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

/* The types of the public header must not change from one compiler to the other. */
_Static_assert(sizeof(int32_t) == 4 && sizeof(triangle_host_options) == 16 + 9 * sizeof(void *), "The options have gaps");

enum { MOST_SIZE = 16384, VERSION = 10000 };

typedef enum task_kind { TASK_SCRIPT, TASK_RESIZE, TASK_TITLE, TASK_CLOSE, TASK_WARN } task_kind;

/* Something to do on the thread of the window. */
typedef struct task {
  struct task *next;
  triangle_host *host;
  task_kind kind;
  /* JavaScript, a title or a warning. */
  buffer text;
  int width;
  int height;
} task;

struct triangle_host {
  char *folder;
  triangle_read_fn read;
  triangle_event_fn on_event;
  void *user;
  server *files;
  bool owns_window;
  bool fixed_size;
  bool has_title;
  /* JavaScript that tells the page how the game begins. */
  buffer load;

  /* For what follows, since any thread can add a task. */
  mutex_t mutex;
  webview_t view;
  bool closed;
  /* One for the owner, and one for each task that is on its way. */
  int references;

  /* Only for the thread of the window: whether the page listens, and what waits for that. */
  bool ready;
  task *first;
  task *last;
};

struct triangle_file {
  buffer content;
};

/* Errors */

static THREAD_LOCAL char last_error[512];

static int32_t fail(int32_t code, const char *format, ...) {
  va_list values;
  va_start(values, format);
  vsnprintf(last_error, sizeof last_error, format, values);
  va_end(values);
  return code;
}

static int32_t fail_memory(void) { return fail(TRIANGLE_ERROR_SYSTEM, "The system has no memory left"); }

uint32_t triangle_host_version(void) { return VERSION; }
const char *triangle_host_error(void) { return last_error; }

/* Files */

int32_t triangle_file_write(triangle_file *file, const void *data, size_t size) {
  if (file == NULL || (data == NULL && size > 0)) return fail(TRIANGLE_ERROR_ARGUMENT, "There is no file or no data");
  return buffer_add(&file->content, data, size) ? TRIANGLE_OK : fail_memory();
}

static int32_t read_file(void *user, const char *path, buffer *out) {
  triangle_host *host = user;
  if (host->read != NULL) {
    triangle_file file = {*out};
    int32_t found = host->read(host->user, path, &file);
    *out = file.content;
    return found > 0 ? 1 : 0;
  }
  buffer whole = {0};
  buffer_add_text(&whole, host->folder);
  buffer_add_text(&whole, "/");
  buffer_add_text(&whole, path);
  const char *name = buffer_text(&whole);
  int32_t found = name == NULL ? -1 : file_read(name, out);
  buffer_free(&whole);
  return found;
}

/* Tasks */

static void free_task(task *one) {
  buffer_free(&one->text);
  free(one);
}

static void release(triangle_host *host) {
  mutex_lock(&host->mutex);
  bool last = --host->references == 0;
  mutex_unlock(&host->mutex);
  if (!last) return;
  mutex_free(&host->mutex);
  buffer_free(&host->load);
  free(host->folder);
  free(host);
}

static bool is_closed(triangle_host *host) {
  mutex_lock(&host->mutex);
  bool closed = host->closed;
  mutex_unlock(&host->mutex);
  return closed;
}

static void set_closed(triangle_host *host) {
  mutex_lock(&host->mutex);
  host->closed = true;
  mutex_unlock(&host->mutex);
}

static void tell(triangle_host *host, int32_t event, const char *name, const char *data) {
  if (host->on_event != NULL) host->on_event(host->user, event, name, data);
}

static void set_size(triangle_host *host, int width, int height) {
  if (!host->owns_window) window_fit(host->view, width, height);
  else webview_set_size(host->view, width, height, host->fixed_size ? WEBVIEW_HINT_FIXED : WEBVIEW_HINT_NONE);
}

static void do_task(triangle_host *host, task *one) {
  const char *text = buffer_text(&one->text);
  /* The user may have closed the window a moment ago. */
  bool open = webview_get_window(host->view) != NULL;
  if (text == NULL || !open) return;
  switch (one->kind) {
  case TASK_SCRIPT: webview_eval(host->view, text); break;
  case TASK_RESIZE: set_size(host, one->width, one->height); break;
  case TASK_TITLE: webview_set_title(host->view, text); break;
  case TASK_CLOSE: webview_terminate(host->view); break;
  case TASK_WARN: tell(host, TRIANGLE_EVENT_ERROR, "", text); break;
  }
}

static void run_task(webview_t view, void *arg) {
  (void)view;
  task *one = arg;
  triangle_host *host = one->host;
  if (!is_closed(host) && one->kind == TASK_SCRIPT && !host->ready) {
    if (host->last == NULL) host->first = one;
    else host->last->next = one;
    host->last = one;
  } else {
    if (!is_closed(host)) do_task(host, one);
    free_task(one);
  }
  release(host);
}

static task *new_task(triangle_host *host, task_kind kind) {
  task *one = calloc(1, sizeof *one);
  if (one != NULL) *one = (task){.host = host, .kind = kind};
  return one;
}

/* Hands a task to the thread of the window, and frees it if that is not possible. */
static int32_t add_task(triangle_host *host, task *one) {
  if (one == NULL) return fail_memory();
  if (one->text.failed) {
    free_task(one);
    return fail_memory();
  }
  mutex_lock(&host->mutex);
  bool closed = host->closed;
  bool added = !closed && WEBVIEW_SUCCEEDED(webview_dispatch(host->view, run_task, one));
  if (added) host->references++;
  mutex_unlock(&host->mutex);
  if (added) return TRIANGLE_OK;
  free_task(one);
  return closed ? fail(TRIANGLE_ERROR_CLOSED, "The window is closed") : fail(TRIANGLE_ERROR_SYSTEM, "The window takes no messages");
}

/* The page */

static void write_message(buffer *to, const char *type, const char *name, const char *data) {
  buffer_add_text(to, "window.__triangle_receive(");
  json_quote(to, type);
  buffer_add_text(to, ",");
  json_quote(to, name);
  buffer_add_text(to, ",");
  json_quote(to, data);
  buffer_add_text(to, ")");
}

static int32_t send_message(triangle_host *host, const char *type, const char *name, const char *data) {
  if (host == NULL) return fail(TRIANGLE_ERROR_ARGUMENT, "There is no host");
  task *one = new_task(host, TASK_SCRIPT);
  if (one != NULL) write_message(&one->text, type, name, data);
  return add_task(host, one);
}

static void page_is_ready(triangle_host *host) {
  /* A page that was loaded again asks again. */
  host->ready = true;
  const char *load = buffer_text(&host->load);
  if (load != NULL) webview_eval(host->view, load);
  task *waiting = host->first;
  host->first = host->last = NULL;
  while (waiting != NULL) {
    task *next = waiting->next;
    do_task(host, waiting);
    free_task(waiting);
    waiting = next;
  }
}

/* The page called `__triangle_post(type, name, data)`. `list` has the three texts. */
static void on_post(const char *id, const char *list, void *arg) {
  triangle_host *host = arg;
  if (is_closed(host)) return;
  /* Otherwise the page would remember each call for ever. */
  webview_return(host->view, id, 0, "");
  static const struct {
    const char *type;
    int32_t event;
  } EVENTS[] = {{"progress", TRIANGLE_EVENT_PROGRESS}, {"loaded", TRIANGLE_EVENT_LOADED}, {"message", TRIANGLE_EVENT_MESSAGE},
                {"state", TRIANGLE_EVENT_STATE},       {"error", TRIANGLE_EVENT_ERROR}};
  buffer texts[3] = {0};
  if (json_read_texts(list, texts, 3) == 3) {
    const char *type = buffer_text(&texts[0]);
    const char *name = buffer_text(&texts[1]);
    const char *data = buffer_text(&texts[2]);
    if (type != NULL && name != NULL && data != NULL) {
      if (strcmp(type, "ready") == 0) page_is_ready(host);
      if (strcmp(type, "loaded") == 0 && !host->has_title && host->owns_window) webview_set_title(host->view, name);
      for (size_t i = 0; i < sizeof EVENTS / sizeof *EVENTS; i++) {
        if (strcmp(type, EVENTS[i].type) == 0) tell(host, EVENTS[i].event, name, data);
      }
    }
  }
  for (int i = 0; i < 3; i++) buffer_free(&texts[i]);
}

/* Opening */

/* One event loop ends when the last window of webview closes, so two games would hold each other up. */
static int own_windows;

static int32_t check_options(const triangle_host_options *options) {
  if (options == NULL) return fail(TRIANGLE_ERROR_ARGUMENT, "There are no options");
  if (options->size < sizeof *options) {
    return fail(TRIANGLE_ERROR_ARGUMENT, "options.size is %u. It has to be sizeof(triangle_host_options)", options->size);
  }
  if ((options->folder == NULL) == (options->read == NULL)) {
    return fail(TRIANGLE_ERROR_ARGUMENT, "The options need either a folder or a function that reads files");
  }
  if (options->state != NULL && json_kind(options->state) != '{') {
    return fail(TRIANGLE_ERROR_ARGUMENT, "options.state is not a JSON object");
  }
  const char *renderer = options->renderer;
  if (renderer != NULL && strcmp(renderer, "auto") != 0 && strcmp(renderer, "webgpu") != 0 && strcmp(renderer, "webgl2") != 0) {
    return fail(TRIANGLE_ERROR_ARGUMENT, "options.renderer is \"%s\". It has to be auto, webgpu or webgl2", renderer);
  }
  if (options->width < 0 || options->width > MOST_SIZE || options->height < 0 || options->height > MOST_SIZE) {
    return fail(TRIANGLE_ERROR_ARGUMENT, "The window can't be %d x %d large", (int)options->width, (int)options->height);
  }
  if (options->window == NULL && own_windows > 0) {
    return fail(TRIANGLE_ERROR_ARGUMENT, "This program has a game window already. Free that one first");
  }
  return TRIANGLE_OK;
}

static void write_load(buffer *to, const triangle_host_options *options) {
  buffer data = {0};
  buffer_add_text(&data, options->flags & TRIANGLE_FLAG_PAUSED ? "{\"paused\":true" : "{\"paused\":false");
  if (options->renderer != NULL) {
    buffer_add_text(&data, ",\"renderer\":");
    json_quote(&data, options->renderer);
  }
  if (options->state != NULL) {
    buffer_add_text(&data, ",\"state\":");
    buffer_add_text(&data, options->state);
  }
  buffer_add_text(&data, "}");
  const char *text = buffer_text(&data);
  if (text == NULL) to->failed = true;
  else write_message(to, "load", "", text);
  buffer_free(&data);
}

static int32_t check_game(triangle_host *host) {
  buffer page = {0};
  int32_t found = read_file(host, "index.html", &page);
  buffer_free(&page);
  if (found > 0) return TRIANGLE_OK;
  if (host->folder == NULL) return fail(TRIANGLE_ERROR_NO_GAME, "The game has no index.html");
  return fail(TRIANGLE_ERROR_NO_GAME, "There is no index.html in %s. Export the game to a folder first", host->folder);
}

static int32_t open_files(triangle_host *host, const triangle_host_options *options) {
  const char *id = options->id != NULL ? options->id : options->title != NULL ? options->title : "triangle";
  char error[200];
  uint16_t port = server_port_of(id);
  host->files = server_start(port, read_file, host, error, sizeof error);
  if (host->files != NULL) return TRIANGLE_OK;
  host->files = server_start(0, read_file, host, error, sizeof error);
  return host->files != NULL ? TRIANGLE_OK : fail(TRIANGLE_ERROR_SYSTEM, "%s", error);
}

static int32_t warn_of_port(triangle_host *host, uint16_t wanted) {
  char message[300];
  snprintf(message, sizeof message,
           "Port %u is taken, maybe because the game runs already. Saved games of other runs can't be reached this time",
           (unsigned)wanted);
  task *one = new_task(host, TASK_WARN);
  if (one != NULL) {
    buffer_add_text(&one->text, "{\"message\":");
    json_quote(&one->text, message);
    buffer_add_text(&one->text, ",\"fatal\":false}");
  }
  return add_task(host, one);
}

static int32_t open_window(triangle_host *host, const triangle_host_options *options) {
  char error[400];
  host->view = window_open((options->flags & TRIANGLE_FLAG_DEV_TOOLS) != 0, options->window, error, sizeof error);
  if (host->view == NULL) return fail(TRIANGLE_ERROR_NO_WEB_VIEW, "%s", error);
  if (host->owns_window) own_windows++;
  if (host->has_title && host->owns_window) webview_set_title(host->view, options->title);
  if (WEBVIEW_FAILED(webview_bind(host->view, "__triangle_post", on_post, host))) {
    return fail(TRIANGLE_ERROR_NO_WEB_VIEW, "The web view takes no messages");
  }
  if (host->owns_window) set_size(host, options->width > 0 ? options->width : 1280, options->height > 0 ? options->height : 720);
  else set_size(host, options->width, options->height);
  if (WEBVIEW_FAILED(webview_navigate(host->view, server_address(host->files)))) {
    return fail(TRIANGLE_ERROR_NO_WEB_VIEW, "The web view does not load the game");
  }
  return TRIANGLE_OK;
}

int32_t triangle_host_open(const triangle_host_options *options, triangle_host **result) {
  if (result == NULL) return fail(TRIANGLE_ERROR_ARGUMENT, "There is no place for the host");
  *result = NULL;
  int32_t code = check_options(options);
  if (code != TRIANGLE_OK) return code;
  triangle_host *host = calloc(1, sizeof *host);
  if (host == NULL) return fail_memory();
  mutex_init(&host->mutex);
  host->references = 1;
  host->folder = copy_text(options->folder);
  host->read = options->read;
  host->on_event = options->on_event;
  host->user = options->user;
  host->owns_window = options->window == NULL;
  host->fixed_size = (options->flags & TRIANGLE_FLAG_FIXED_SIZE) != 0;
  host->has_title = options->title != NULL;
  write_load(&host->load, options);
  if (host->load.failed || (options->folder != NULL && host->folder == NULL)) code = fail_memory();
  if (code == TRIANGLE_OK) code = check_game(host);
  if (code == TRIANGLE_OK) code = open_files(host, options);
  if (code == TRIANGLE_OK) code = open_window(host, options);
  if (code == TRIANGLE_OK) {
    const char *id = options->id != NULL ? options->id : options->title != NULL ? options->title : "triangle";
    uint16_t wanted = server_port_of(id);
    if (server_port(host->files) != wanted) code = warn_of_port(host, wanted);
  }
  if (code == TRIANGLE_OK) *result = host;
  else triangle_host_free(host);
  return code;
}

int32_t triangle_host_run(triangle_host *host) {
  if (host == NULL) return fail(TRIANGLE_ERROR_ARGUMENT, "There is no host");
  if (!host->owns_window) return fail(TRIANGLE_ERROR_ARGUMENT, "The game is in a window of yours, so your program runs the event loop");
  if (is_closed(host)) return fail(TRIANGLE_ERROR_CLOSED, "The window is closed");
  bool good = WEBVIEW_SUCCEEDED(webview_run(host->view));
  set_closed(host);
  return good ? TRIANGLE_OK : fail(TRIANGLE_ERROR_SYSTEM, "The event loop failed");
}

int32_t triangle_host_close(triangle_host *host) {
  if (host == NULL) return fail(TRIANGLE_ERROR_ARGUMENT, "There is no host");
  if (!host->owns_window) return fail(TRIANGLE_ERROR_ARGUMENT, "The game is in a window of yours. Free the host to take it out");
  return add_task(host, new_task(host, TASK_CLOSE));
}

void triangle_host_free(triangle_host *host) {
  if (host == NULL) return;
  set_closed(host);
  if (host->view != NULL) {
    webview_unbind(host->view, "__triangle_post");
    window_settle(host->view);
    webview_destroy(host->view);
    if (host->owns_window) own_windows--;
  }
  server_stop(host->files);
  while (host->first != NULL) {
    task *next = host->first->next;
    free_task(host->first);
    host->first = next;
  }
  release(host);
}

/* Control */

int32_t triangle_host_start(triangle_host *host) { return send_message(host, "start", "", ""); }
int32_t triangle_host_pause(triangle_host *host) { return send_message(host, "pause", "", ""); }
int32_t triangle_host_restart(triangle_host *host) { return send_message(host, "restart", "", ""); }
int32_t triangle_host_get_state(triangle_host *host) { return send_message(host, "getState", "", ""); }

int32_t triangle_host_send(triangle_host *host, const char *name, const char *data) {
  if (name == NULL || *name == 0) return fail(TRIANGLE_ERROR_ARGUMENT, "A message needs a name");
  if (data != NULL && json_kind(data) == 0) return fail(TRIANGLE_ERROR_ARGUMENT, "The data of \"%.100s\" is not JSON", name);
  return send_message(host, "message", name, data == NULL ? "" : data);
}

int32_t triangle_host_set_state(triangle_host *host, const char *state) {
  if (state == NULL || json_kind(state) != '{') return fail(TRIANGLE_ERROR_ARGUMENT, "The state is not a JSON object");
  return send_message(host, "setState", "", state);
}

int32_t triangle_host_resize(triangle_host *host, int32_t width, int32_t height) {
  if (host == NULL) return fail(TRIANGLE_ERROR_ARGUMENT, "There is no host");
  if (width < 1 || width > MOST_SIZE || height < 1 || height > MOST_SIZE) {
    return fail(TRIANGLE_ERROR_ARGUMENT, "The window can't be %d x %d large", (int)width, (int)height);
  }
  task *one = new_task(host, TASK_RESIZE);
  if (one != NULL) {
    one->width = width;
    one->height = height;
  }
  return add_task(host, one);
}

int32_t triangle_host_set_title(triangle_host *host, const char *title) {
  if (host == NULL || title == NULL) return fail(TRIANGLE_ERROR_ARGUMENT, "There is no host or no title");
  task *one = new_task(host, TASK_TITLE);
  if (one != NULL) buffer_add_text(&one->text, title);
  return add_task(host, one);
}

void *triangle_host_window(triangle_host *host) { return host == NULL || host->view == NULL ? NULL : webview_get_window(host->view); }
