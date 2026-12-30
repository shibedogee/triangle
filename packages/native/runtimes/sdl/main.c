/*
 * The runtime that comes with Triangle: a window, input and sound with SDL3, graphics with wgpu, and JavaScript with
 * V8. The game is inside of the program, or the file `game.pack` beside it, and so is V8.
 *
 *   program [--game file] [--graphics vulkan|opengl]
 *
 * License: MIT-0
 */
#include "runtime.h"

#include <SDL3/SDL_main.h>
#include <stdio.h>

#if defined(SDL_PLATFORM_WINDOWS)
#define V8_LIBRARY "ClearScriptV8.win-x64.dll"
#else
#define V8_LIBRARY "ClearScriptV8.linux-x64.so"
#endif

static const volatile TriangleInside inside = TRIANGLE_INSIDE;
static SDL_Window *window;
static TriangleGame *game;
static SDL_IOStream *log_file;
static double period = 1000.0 / 60, last_frame, started;
static bool is_over, is_told, starts_again;

void write_line(TriangleLevel level, const char *text) {
  static const char *const names[] = {"debug", "info", "warning", "problem", "fatal"};
  fprintf(level >= TRIANGLE_WARNING ? stderr : stdout, "%s\n", text);
  if (log_file == NULL) return;
  SDL_IOprintf(log_file, "%10.3f  %-7s  %s\n", (triangle_now() - started) / 1000, names[level], text);
  SDL_FlushIO(log_file);
}

/* The player has to know why the game doesn't go on, once. One that was already running can start again right away. */
static void tell(const char *text) {
  if (is_told) return;
  is_told = true;
  write_line(TRIANGLE_FATAL, text);
  SDL_SetWindowFullscreen(window, false);
  static const SDL_MessageBoxButtonData buttons[] = {
      {.flags = SDL_MESSAGEBOX_BUTTON_RETURNKEY_DEFAULT, .buttonID = 1, .text = "Start again"},
      {.flags = SDL_MESSAGEBOX_BUTTON_ESCAPEKEY_DEFAULT, .buttonID = 0, .text = "Close"}};
  bool can_start = game != NULL;
  SDL_MessageBoxData box = {.flags = SDL_MESSAGEBOX_ERROR, .window = window, .title = window == NULL ? "Triangle" : SDL_GetWindowTitle(window),
                            .message = text, .numbuttons = can_start ? 2 : 1, .buttons = can_start ? buttons : buttons + 1};
  int button = 0;
  if (SDL_ShowMessageBox(&box, &button)) starts_again = button == 1;
}

static void on_log(void *user, TriangleLevel level, const char *text) {
  (void)user;
  if (level != TRIANGLE_FATAL) {
    write_line(level, text);
    return;
  }
  is_over = true;
  tell(text);
}

/* A file of the game, which has to be freed, or NULL. */
static void *read_file(const TriangleFiles *files, const char *path, size_t *size) {
  int64_t length = triangle_read_file(files, path, NULL, 0);
  void *bytes = length > 0 ? SDL_malloc((size_t)length) : NULL;
  if (bytes != NULL && triangle_read_file(files, path, bytes, (size_t)length) != length) SDL_free(bytes), bytes = NULL;
  *size = bytes == NULL ? 0 : (size_t)length;
  return bytes;
}

static void set_icon(const TriangleFiles *files) {
  size_t size;
  void *bytes = read_file(files, "triangle/icon.png", &size);
  SDL_Surface *icon = bytes == NULL ? NULL : SDL_LoadPNG_IO(SDL_IOFromConstMem(bytes, size), true);
  if (icon != NULL) SDL_SetWindowIcon(window, icon);
  SDL_DestroySurface(icon);
  SDL_free(bytes);
}

/* Whoever gets the program alone finds the licenses of what is in it beside the saved games. */
static void write_notices(const TriangleFiles *files, const char *folder) {
  char path[2048];
  SDL_PathInfo there;
  SDL_snprintf(path, sizeof path, "%sTHIRD-PARTY-NOTICES.txt", folder);
  int64_t length = triangle_read_file(files, "triangle/THIRD-PARTY-NOTICES.txt", NULL, 0);
  if (length <= 0 || (SDL_GetPathInfo(path, &there) && there.size == (Uint64)length)) return;
  size_t size;
  void *bytes = read_file(files, "triangle/THIRD-PARTY-NOTICES.txt", &size);
  if (bytes != NULL && !SDL_SaveFile(path, bytes, size)) write_line(TRIANGLE_WARNING, SDL_GetError());
  SDL_free(bytes);
}

/* As large as the game is made for, or smaller where the screen is. */
static SDL_Window *make_window(const TriangleGameInfo *info) {
  SDL_DisplayID display = SDL_GetPrimaryDisplay();
  float scale = SDL_GetDisplayContentScale(display);
  SDL_Rect room = {0, 0, 1280, 720};
  SDL_GetDisplayUsableBounds(display, &room);
  float width = (float)info->width * scale, height = (float)info->height * scale;
  float fit = SDL_min(1, SDL_min((float)room.w * 0.95f / width, (float)room.h * 0.9f / height));
  SDL_Window *made = SDL_CreateWindow(info->title, (int)(width * fit), (int)(height * fit), SDL_WINDOW_RESIZABLE | SDL_WINDOW_HIGH_PIXEL_DENSITY | SDL_WINDOW_HIDDEN);
  if (made != NULL) SDL_SetWindowMinimumSize(made, 160, 120);
  return made;
}

/*
 * The moment that the picture is for. Pictures come at the pace of the screen, but the program hears of that a
 * little earlier or later each time, and things that move evenly would shake.
 */
static double next_moment(void) {
  double now = triangle_now(), steps = SDL_round((now - last_frame) / period);
  if (steps < 1) {
    /* Nothing holds the program back, so it waits by itself. */
    SDL_DelayPrecise((Uint64)((last_frame + period - now) * 1e6));
    steps = 1;
    now = triangle_now();
  }
  double expected = last_frame + steps * period, late = now - expected;
  bool is_even = steps <= 4 && late > -0.4 * period && late < 0.4 * period;
  return last_frame = is_even ? expected + late * 0.05 : now;
}

static void run_frame(void) {
  if (is_over) return;
  window_gamepads(game);
  if (!triangle_frame(game, next_moment())) is_over = true;
}

/* While the player pulls at the edge of the window, Windows keeps the program in there, and the game goes on from here. */
static bool SDLCALL while_resizing(void *user, SDL_Event *event) {
  (void)user;
  if (event->type != SDL_EVENT_WINDOW_EXPOSED || event->window.data1 != 1 || game == NULL || !SDL_IsMainThread()) return true;
  SDL_Event size = {.window = {.type = SDL_EVENT_WINDOW_PIXEL_SIZE_CHANGED, .timestamp = event->common.timestamp}};
  window_event(game, &size);
  run_frame();
  return true;
}

static void find_pace(void) {
  const SDL_DisplayMode *mode = SDL_GetCurrentDisplayMode(SDL_GetDisplayForWindow(window));
  period = 1000.0 / (mode != NULL && mode->refresh_rate >= 20 ? mode->refresh_rate : 60);
}

static void loop(void) {
  while (!is_over && !window_ends()) {
    SDL_Event event;
    while (SDL_PollEvent(&event)) {
      if (event.type == SDL_EVENT_WINDOW_DISPLAY_CHANGED || event.type == SDL_EVENT_DISPLAY_CURRENT_MODE_CHANGED) find_pace();
      if (!window_event(game, &event)) {
        /* What a game does when it is put away, such as saving, it also does before it ends. */
        SDL_HideWindow(window);
        triangle_event(game, &(TriangleEvent){.size = sizeof(TriangleEvent), .kind = TRIANGLE_EVENT_VISIBLE, .time = triangle_now()});
        run_frame();
        return;
      }
    }
    if (!window_visible()) SDL_Delay(50);
    run_frame();
  }
}

/* "de-DE,en", as the player ordered them. */
static void find_languages(char *text, size_t size) {
  int count = 0;
  SDL_Locale **locales = SDL_GetPreferredLocales(&count);
  text[0] = 0;
  for (int i = 0; i < count; i++) {
    if (i > 0) SDL_strlcat(text, ",", size);
    SDL_strlcat(text, locales[i]->language, size);
    if (locales[i]->country == NULL) continue;
    SDL_strlcat(text, "-", size);
    SDL_strlcat(text, locales[i]->country, size);
  }
  SDL_free(locales);
}

static const char *option(int count, char **values, const char *name) {
  for (int i = 1; i + 1 < count; i++) {
    if (SDL_strcmp(values[i], name) == 0) return values[i + 1];
  }
  return NULL;
}

/* Where V8's library is, which only loads from a file of its own. */
static bool find_library(const char *saves, char *path, size_t size) {
  if (inside.parts == 0) return SDL_snprintf(path, size, "%s%s", SDL_GetBasePath(), V8_LIBRARY), true;
  char cache[2048];
#if defined(SDL_PLATFORM_WINDOWS)
  const char *place = SDL_getenv("LOCALAPPDATA");
  SDL_snprintf(cache, sizeof cache, "%s/Triangle", place != NULL ? place : "");
#else
  const char *place = SDL_getenv("XDG_CACHE_HOME"), *home = SDL_getenv("HOME");
  if (place != NULL && place[0] == '/') SDL_snprintf(cache, sizeof cache, "%s/triangle", place);
  else SDL_snprintf(cache, sizeof cache, "%s/.cache/triangle", home != NULL ? home : "");
  place = home;
#endif
  const TriangleFiles *parts = triangle_disk_files(triangle_program(), inside.parts, "");
  if (parts == NULL) return false;
  const char *folder = place == NULL ? NULL : triangle_unpack(parts, cache);
  /* The folder for saved games is one that this program can write too. */
  if (folder == NULL) folder = triangle_unpack(parts, saves);
  triangle_free_files(parts);
  if (folder != NULL) SDL_snprintf(path, size, "%s/%s", folder, V8_LIBRARY);
  return folder != NULL;
}

/* False after the player was told what is wrong. */
static bool start(int count, char **values) {
  char path[2048], library[2048], saves[2048] = "", languages[256];
  const char *wanted = option(count, values, "--game");
  uint64_t place = wanted == NULL ? inside.game : 0;
  if (wanted != NULL) SDL_strlcpy(path, wanted, sizeof path);
  else if (place != 0) SDL_strlcpy(path, triangle_program(), sizeof path);
  else SDL_snprintf(path, sizeof path, "%sgame.pack", SDL_GetBasePath());

  TriangleGameInfo info = {.size = sizeof info};
  const TriangleFiles *files = triangle_disk_files(path, place, "");
  if (files == NULL || !triangle_read_info(files, &info)) return tell(triangle_error()), false;
  triangle_free_files(files);
  char *folder = SDL_GetPrefPath(NULL, info.id[0] != 0 ? info.id : "triangle-game");
  if (folder == NULL) return tell(SDL_GetError()), false;
  SDL_strlcpy(saves, folder, sizeof saves);
  SDL_free(folder);
  char path_beside[2048];
  SDL_snprintf(path_beside, sizeof path_beside, "%slog.txt", saves);
  log_file = SDL_IOFromFile(path_beside, "w");
  char notes[2048];
  SDL_strlcpy(notes, saves, sizeof notes);
  SDL_strlcat(saves, "saves", sizeof saves);
  files = triangle_disk_files(path, place, saves);
  if (files != NULL) write_notices(files, notes);
  if (files == NULL || !find_library(saves, library, sizeof library)) return tell(triangle_error()), false;

  window = make_window(&info);
  if (window == NULL) return tell(SDL_GetError()), false;
  set_icon(files);
  if (info.fullscreen) SDL_SetWindowFullscreen(window, true);
  const TriangleGraphics *graphics = graphics_open(window, option(count, values, "--graphics"));
  if (graphics == NULL) return tell("This computer has no graphics driver for Vulkan or OpenGL that works. A newer one may help."), false;
  const TriangleScripts *scripts = triangle_v8(library);
  if (scripts == NULL) return tell(triangle_error()), false;

  int width = 0, height = 0;
  SDL_ShowWindow(window);
  SDL_SyncWindow(window);
  SDL_GetWindowSizeInPixels(window, &width, &height);
  find_languages(languages, sizeof languages);
  find_pace();
  static TriangleRuntime runtime;
  runtime = (TriangleRuntime){.size = sizeof runtime, .version = TRIANGLE_NATIVE_VERSION, .scripts = scripts, .graphics = graphics, .window = window_open(window, info.fullscreen_key),
                              .files = files, .find_font = fonts_find, .log = on_log, .width = (uint32_t)width, .height = (uint32_t)height,
                              .pixel_ratio = SDL_GetWindowDisplayScale(window), .sound_rate = sound_open(), .languages = languages};
  game = triangle_open(&runtime);
  if (game == NULL) return tell(triangle_error()), false;
  sound_start(game);
  return true;
}

int main(int count, char **values) {
  started = triangle_now();
  SDL_SetHint(SDL_HINT_TOUCH_MOUSE_EVENTS, "0");
  SDL_SetHint(SDL_HINT_MOUSE_TOUCH_EVENTS, "0");
  if (!SDL_Init(SDL_INIT_VIDEO | SDL_INIT_GAMEPAD)) {
    tell(SDL_GetError());
    return 1;
  }
  bool is_started = start(count, values);
  if (is_started) {
    SDL_AddEventWatch(while_resizing, NULL);
    loop();
    SDL_RemoveEventWatch(while_resizing, NULL);
  }
  sound_close();
  if (game != NULL) triangle_close(game);
  window_close();
  graphics_close();
  SDL_DestroyWindow(window);
  SDL_Quit();
  if (starts_again) {
    values[0] = (char *)triangle_program();
    SDL_DestroyProcess(SDL_CreateProcess((const char *const *)values, false));
  }
  return is_started && !is_told ? 0 : 1;
}
