/*
 * triangle-host: runs an exported Triangle game in a window of its own, or in one of your program,
 * and lets the two talk. docs/embedding.md in Triangle's repository explains it with examples.
 *
 *   triangle_host_options options = { .size = sizeof options, .folder = "build/web" };
 *   triangle_host *host;
 *   if (triangle_host_open(&options, &host) != TRIANGLE_OK) return fail(triangle_host_error());
 *   triangle_host_run(host);
 *   triangle_host_free(host);
 *
 * - All texts are UTF-8 and end with a zero. The library copies what it is given.
 * - Open, run and free a host on one thread. On macOS it has to be the program's first thread. All
 *   other functions can be called from any thread.
 * - `on_event` is called on that same thread, while the event loop runs.
 * - Functions return TRIANGLE_OK or an error below 0. triangle_host_error() describes it.
 *
 * SPDX-License-Identifier: MIT-0
 */
#ifndef TRIANGLE_HOST_H
#define TRIANGLE_HOST_H

#include <stddef.h>
#include <stdint.h>

#if defined(TRIANGLE_HOST_STATIC)
#define TRIANGLE_API
#elif defined(_WIN32) && defined(TRIANGLE_HOST_BUILD)
#define TRIANGLE_API __declspec(dllexport)
#elif defined(_WIN32)
#define TRIANGLE_API __declspec(dllimport)
#elif defined(__GNUC__)
#define TRIANGLE_API __attribute__((visibility("default")))
#else
#define TRIANGLE_API
#endif

#ifdef __cplusplus
extern "C" {
#endif

/* Results */
enum {
  TRIANGLE_OK = 0,
  /* A value that makes no sense, such as text that is not JSON. */
  TRIANGLE_ERROR_ARGUMENT = -1,
  /* There is no index.html in the folder. */
  TRIANGLE_ERROR_NO_GAME = -2,
  /* The system has no web view, or no screen to show one on. */
  TRIANGLE_ERROR_NO_WEB_VIEW = -3,
  /* The system refused something, such as memory. */
  TRIANGLE_ERROR_SYSTEM = -4,
  /* The window is closed. */
  TRIANGLE_ERROR_CLOSED = -5
};

/* Events */
enum {
  /* `data` is how much of the game is loaded, from 0 to 1. */
  TRIANGLE_EVENT_PROGRESS = 1,
  /* The game is there. `name` is its name, `data` {"version": "1.0", "renderer": "webgl2"}. */
  TRIANGLE_EVENT_LOADED = 2,
  /* A script called Host.send(name, data). */
  TRIANGLE_EVENT_MESSAGE = 3,
  /* The answer to triangle_host_get_state: `data` is Game.state. */
  TRIANGLE_EVENT_STATE = 4,
  /* `data` is {"message": "...", "fatal": false}. After a fatal one there is no game. */
  TRIANGLE_EVENT_ERROR = 5
};

/* Flags */
enum {
  /* Shows the first picture and waits for triangle_host_start. */
  TRIANGLE_FLAG_PAUSED = 1,
  /* The user can't change the size of the window. */
  TRIANGLE_FLAG_FIXED_SIZE = 2,
  /* The web view's tools for developers, with a right click. */
  TRIANGLE_FLAG_DEV_TOOLS = 4
};

typedef struct triangle_host triangle_host;
/* A file that a triangle_read_fn fills. */
typedef struct triangle_file triangle_file;

/* `name` and `data` are only there during the call. `data` is always JSON. */
typedef void (*triangle_event_fn)(void *user, int32_t event, const char *name, const char *data);

/*
 * Gives the files of a game that is not in a folder. `path` is like "engine/page.js". Call
 * triangle_file_write as often as you like, and return 1, or 0 if there is no such file. It is
 * called on other threads than yours, except for "index.html" while the host opens, but never twice
 * at the same time.
 */
typedef int32_t (*triangle_read_fn)(void *user, const char *path, triangle_file *file);

typedef struct triangle_host_options {
  /* sizeof(triangle_host_options), so that newer versions can add fields at the end. */
  uint32_t size;
  uint32_t flags;
  /* The folder of the exported game, or null if `read` gives the files. */
  const char *folder;
  triangle_read_fn read;
  /* Told what the game does. Can be null. */
  triangle_event_fn on_event;
  /* Handed to `on_event` and `read`. */
  void *user;
  /* Of the window. Null for the name of the game. */
  const char *title;
  /*
   * Saved games stay with this name, so never change it: "com.example.my-game". Null for the title.
   * Two programs that run at once need different ones.
   */
  const char *id;
  /* What Game.state begins with, as a JSON object. Null for nothing. */
  const char *state;
  /* "webgpu", "webgl2" or "auto". Null for the game's own setting. */
  const char *renderer;
  /* Of the inside of the window. 0 for 1280 x 720. */
  int32_t width;
  int32_t height;
  /*
   * Shows the game in this window of yours instead of a new one: an HWND, a GtkWindow * or an
   * NSWindow *. Your program then runs the event loop, and doesn't call triangle_host_run.
   */
  void *window;
} triangle_host_options;

/* Such as 10000 for 1.0.0. */
TRIANGLE_API uint32_t triangle_host_version(void);
/* What went wrong in the last call on this thread. */
TRIANGLE_API const char *triangle_host_error(void);

/* Opens a window and begins to load the game. On an error, `*host` is null. */
TRIANGLE_API int32_t triangle_host_open(const triangle_host_options *options, triangle_host **host);
/* Runs the event loop until the window is closed. */
TRIANGLE_API int32_t triangle_host_run(triangle_host *host);
/* Closes the window, so that triangle_host_run returns. */
TRIANGLE_API int32_t triangle_host_close(triangle_host *host);
/* Frees everything. Null is fine. Don't call it in `on_event`. */
TRIANGLE_API void triangle_host_free(triangle_host *host);

/* These can be called right after opening. The game does them once it is loaded. */

/* Lets the game begin or go on. */
TRIANGLE_API int32_t triangle_host_start(triangle_host *host);
TRIANGLE_API int32_t triangle_host_pause(triangle_host *host);
/* Begins again with the first scene. */
TRIANGLE_API int32_t triangle_host_restart(triangle_host *host);
/* Scripts hear it with Host.on(name, ...). `data` is JSON, or null for nothing. */
TRIANGLE_API int32_t triangle_host_send(triangle_host *host, const char *name, const char *data);
/* Puts the values of a JSON object into Game.state, beside those that it has. */
TRIANGLE_API int32_t triangle_host_set_state(triangle_host *host, const char *state);
/* Asks for Game.state. TRIANGLE_EVENT_STATE brings it. */
TRIANGLE_API int32_t triangle_host_get_state(triangle_host *host);

/*
 * The size of the inside of the window. The game keeps its shape and fills it as far as it can. In a
 * window of your own, call it on Windows when that window changes. Other systems do it by themselves.
 */
TRIANGLE_API int32_t triangle_host_resize(triangle_host *host, int32_t width, int32_t height);
TRIANGLE_API int32_t triangle_host_set_title(triangle_host *host, const char *title);
/*
 * The native window: HWND, GtkWindow * or NSWindow *. Null once it is closed. Only for the thread
 * of the host.
 */
TRIANGLE_API void *triangle_host_window(triangle_host *host);

/* For a triangle_read_fn. Adds a copy of the bytes to the file. */
TRIANGLE_API int32_t triangle_file_write(triangle_file *file, const void *data, size_t size);

#ifdef __cplusplus
}
#endif

#endif
