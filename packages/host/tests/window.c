/* Runs an exported games/hosted in a real window, twice, and talks to it. Needs a screen. */
#include "triangle_host.h"

#include "check.h"

#include <stdbool.h>

/* Signs that JSON, JavaScript, C and webview treat in different ways. */
#define ODD_TEXT "\\\"'\\\\ \\n\\u007f</script>\xe2\x80\xa8 \xc3\xa9 \xf0\x9f\x98\x80 `${1}`"

typedef struct seen {
  triangle_host *host;
  bool loaded, hello, state;
  double progress;
  int hits;
  int errors;
  bool started;
} seen;

static void on_event(void *user, int32_t event, const char *name, const char *data) {
  seen *so_far = user;
  triangle_host *host = so_far->host;
  switch (event) {
  case TRIANGLE_EVENT_PROGRESS:
    CHECK(sscanf(data, "%lf", &so_far->progress) == 1);
    break;
  case TRIANGLE_EVENT_LOADED:
    CHECK_TEXT(name, "Hosted");
    CHECK(strstr(data, "\"renderer\":\"webgl2\"") != NULL);
    CHECK(so_far->hello);
    so_far->loaded = true;
    /* It waits until it is told to start. */
    CHECK(triangle_host_send(host, "color", "3394815") == TRIANGLE_OK);
    CHECK(triangle_host_resize(host, 500, 400) == TRIANGLE_OK);
    CHECK(triangle_host_start(host) == TRIANGLE_OK);
    so_far->started = true;
    break;
  case TRIANGLE_EVENT_MESSAGE:
    if (strcmp(name, "hello") == 0) {
      CHECK_TEXT(data, "{\"player\":\"Ada\",\"connected\":true}");
      so_far->hello = true;
    } else if (strcmp(name, "hit") == 0) {
      CHECK(so_far->started);
      if (++so_far->hits > 1) break;
      CHECK(triangle_host_pause(host) == TRIANGLE_OK);
      CHECK(triangle_host_set_state(host, "{\"text\": \"" ODD_TEXT "\", \"hits\": 7}") == TRIANGLE_OK);
      CHECK(triangle_host_get_state(host) == TRIANGLE_OK);
    }
    break;
  case TRIANGLE_EVENT_STATE:
    CHECK_TEXT(data, "{\"player\":\"Ada\",\"hits\":7,\"text\":\"" ODD_TEXT "\"}");
    so_far->state = true;
    CHECK(triangle_host_window(host) != NULL);
    CHECK(triangle_host_close(host) == TRIANGLE_OK);
    break;
  default:
    fprintf(stderr, "Event %d: %s\n", (int)event, data);
    so_far->errors++;
    /* A fatal one would leave the window open for ever. */
    triangle_host_close(host);
  }
}

static void play(const char *folder) {
  seen so_far = {0};
  triangle_host_options options = {
      .size = sizeof options,
      .flags = TRIANGLE_FLAG_PAUSED,
      .folder = folder,
      .on_event = on_event,
      .user = &so_far,
      .id = "triangle.test.window",
      .state = "{\"player\": \"Ada\"}",
      .renderer = "webgl2",
      .width = 640,
      .height = 360,
  };
  int32_t code = triangle_host_open(&options, &so_far.host);
  if (code != TRIANGLE_OK) fprintf(stderr, "%s\n", triangle_host_error());
  CHECK(code == TRIANGLE_OK);
  if (code != TRIANGLE_OK) return;
  triangle_host *second;
  CHECK(triangle_host_open(&options, &second) == TRIANGLE_ERROR_ARGUMENT && second == NULL);
  CHECK(triangle_host_run(so_far.host) == TRIANGLE_OK);
  CHECK(so_far.loaded && so_far.state && so_far.progress == 1 && so_far.hits > 0 && so_far.errors == 0);
  CHECK(triangle_host_send(so_far.host, "late", NULL) == TRIANGLE_ERROR_CLOSED);
  triangle_host_free(so_far.host);
}

static void test_wrong_options(const char *folder) {
  triangle_host *host;
  triangle_host_options good = {.size = sizeof good, .folder = folder};
  triangle_host_options bad = good;
  bad.size = 4;
  CHECK(triangle_host_open(&bad, &host) == TRIANGLE_ERROR_ARGUMENT);
  bad = good;
  bad.state = "[1]";
  CHECK(triangle_host_open(&bad, &host) == TRIANGLE_ERROR_ARGUMENT);
  CHECK_TEXT(triangle_host_error(), "options.state is not a JSON object");
  bad = good;
  bad.renderer = "canvas";
  CHECK(triangle_host_open(&bad, &host) == TRIANGLE_ERROR_ARGUMENT);
  bad = good;
  bad.folder = "/nowhere";
  CHECK(triangle_host_open(&bad, &host) == TRIANGLE_ERROR_NO_GAME && host == NULL);
  CHECK_TEXT(triangle_host_error(), "There is no index.html in /nowhere. Export the game to a folder first");
  CHECK(triangle_host_open(NULL, &host) == TRIANGLE_ERROR_ARGUMENT);
  CHECK(triangle_host_run(NULL) == TRIANGLE_ERROR_ARGUMENT);
  CHECK(triangle_host_start(NULL) == TRIANGLE_ERROR_ARGUMENT);
  triangle_host_free(NULL);
}

int main(int count, char **values) {
  if (count != 2) {
    fprintf(stderr, "Usage: %s <folder of an exported games/hosted>\n", values[0]);
    return 2;
  }
  test_wrong_options(values[1]);
  play(values[1]);
  /* Everything of the first one is gone, its port too. */
  play(values[1]);
  if (check_failures == 0) puts("The window works");
  return check_failures == 0 ? 0 : 1;
}
