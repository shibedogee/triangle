/* What the player does goes to the game, and what the game asks of its window comes from here. License: MIT-0 */
#include "runtime.h"

#define PADS 8
#define FINGERS 16
/* What browsers scroll by for one notch of a wheel. */
#define NOTCH 100
/* Bytes of a file that the player opens. */
#define LARGEST_FILE (1u << 30)

static SDL_Window *window;
static bool is_visible = true, ends = false, is_typing = false, has_key = false;
static SDL_Cursor *cursors[SDL_SYSTEM_CURSOR_COUNT];
static struct {
  SDL_Gamepad *pad;
  SDL_JoystickID id;
  TriangleGamepad state;
} pads[PADS];
static SDL_FingerID fingers[FINGERS];
static uint32_t buttons;

/* ------------------------------------------------------------------------------ what the game asks for */

static void set_title(void *user, const char *title) {
  (void)user;
  SDL_SetWindowTitle(window, title);
}

static void set_fullscreen(void *user, bool on) {
  (void)user;
  SDL_SetWindowFullscreen(window, on);
}

static void set_cursor(void *user, const char *name) {
  (void)user;
  static const struct {
    const char *name;
    SDL_SystemCursor cursor;
  } names[] = {{"pointer", SDL_SYSTEM_CURSOR_POINTER},       {"text", SDL_SYSTEM_CURSOR_TEXT},
               {"wait", SDL_SYSTEM_CURSOR_WAIT},             {"progress", SDL_SYSTEM_CURSOR_PROGRESS},
               {"crosshair", SDL_SYSTEM_CURSOR_CROSSHAIR},   {"move", SDL_SYSTEM_CURSOR_MOVE},
               {"grab", SDL_SYSTEM_CURSOR_POINTER},          {"grabbing", SDL_SYSTEM_CURSOR_MOVE},
               {"not-allowed", SDL_SYSTEM_CURSOR_NOT_ALLOWED}, {"ew-resize", SDL_SYSTEM_CURSOR_EW_RESIZE},
               {"ns-resize", SDL_SYSTEM_CURSOR_NS_RESIZE},   {"nwse-resize", SDL_SYSTEM_CURSOR_NWSE_RESIZE},
               {"nesw-resize", SDL_SYSTEM_CURSOR_NESW_RESIZE}};
  if (SDL_strcmp(name, "none") == 0) {
    SDL_HideCursor();
    return;
  }
  SDL_SystemCursor cursor = SDL_SYSTEM_CURSOR_DEFAULT;
  for (size_t i = 0; i < SDL_arraysize(names); i++) {
    if (SDL_strcmp(name, names[i].name) == 0) cursor = names[i].cursor;
  }
  if (cursors[cursor] == NULL) cursors[cursor] = SDL_CreateSystemCursor(cursor);
  SDL_SetCursor(cursors[cursor]);
  SDL_ShowCursor();
}

static void set_typing(void *user, bool on, const TriangleRect *place) {
  (void)user;
  float density = SDL_GetWindowPixelDensity(window);
  if (on && place->width > 0) {
    SDL_Rect area = {(int)(place->x / density), (int)(place->y / density), (int)(place->width / density), (int)(place->height / density)};
    SDL_SetTextInputArea(window, &area, 0);
  }
  if (on == is_typing) return;
  is_typing = on;
  if (on) SDL_StartTextInput(window);
  else SDL_StopTextInput(window);
}

static bool copy_text(void *user, const char *text) {
  (void)user;
  return SDL_SetClipboardText(text);
}

/* Only what a browser would open from a page, and no files or programs. */
static void open_url(void *user, const char *url) {
  (void)user;
  if (SDL_strncmp(url, "https://", 8) == 0 || SDL_strncmp(url, "http://", 7) == 0 || SDL_strncmp(url, "mailto:", 7) == 0) SDL_OpenURL(url);
}

static void rumble(void *user, int32_t gamepad, float low, float high, float seconds) {
  (void)user;
  if (gamepad < 0 || gamepad >= PADS || pads[gamepad].pad == NULL) return;
  SDL_RumbleGamepad(pads[gamepad].pad, (Uint16)(SDL_clamp(low, 0, 1) * 65535), (Uint16)(SDL_clamp(high, 0, 1) * 65535), (Uint32)(SDL_clamp(seconds, 0, 60) * 1000));
}

/* What the player is asked in a dialog. There is one at a time. */
static struct {
  bool is_open;
  /* What to save, or NULL for a file to open. */
  void *bytes;
  size_t length;
  /* "*.csv, *.txt" for the player, and "csv;txt" for SDL. */
  char title[256];
  char endings[256];
  SDL_DialogFileFilter filter;
  /* The answer. */
  char *path;
  char problem[256];
} question;
static Uint32 answered;

/* SDL calls this on a thread of its own on some systems, so the answer goes through the loop. */
static void SDLCALL take_answer(void *user, const char *const *files, int filter) {
  (void)user, (void)filter;
  if (files == NULL) SDL_strlcpy(question.problem, SDL_GetError(), sizeof question.problem);
  else if (files[0] != NULL) question.path = SDL_strdup(files[0]);
  SDL_PushEvent(&(SDL_Event){.user = {.type = answered}});
}

/* False if a dialog is open already. */
static bool begin_question(void) {
  if (question.is_open) return false;
  if (answered == 0) answered = SDL_RegisterEvents(1);
  SDL_memset(&question, 0, sizeof question);
  question.is_open = true;
  /* The dialog gets the moment in which the button is let go. */
  buttons = 0;
  SDL_CaptureMouse(false);
  return true;
}

static bool open_file(void *user, const char *endings) {
  (void)user;
  if (!begin_question()) return false;
  SDL_strlcpy(question.endings, endings, sizeof question.endings);
  SDL_strlcpy(question.title, "*.", sizeof question.title);
  for (char *c = question.endings; *c != 0; c++) {
    char letter[] = {*c, 0};
    SDL_strlcat(question.title, *c == ',' ? ", *." : letter, sizeof question.title);
    if (*c == ',') *c = ';';
  }
  question.filter = (SDL_DialogFileFilter){.name = question.title, .pattern = question.endings};
  SDL_ShowOpenFileDialog(take_answer, NULL, window, &question.filter, endings[0] != 0 ? 1 : 0, NULL, false);
  return true;
}

static bool save_file(void *user, const char *name, const void *bytes, size_t length) {
  (void)user;
  if (!begin_question()) return false;
  question.bytes = SDL_malloc(length + 1);
  if (question.bytes == NULL) return question.is_open = false;
  if (length > 0) SDL_memcpy(question.bytes, bytes, length);
  question.length = length;
  SDL_ShowSaveFileDialog(take_answer, NULL, window, NULL, 0, name);
  return true;
}

static void end_game(void *user) {
  (void)user;
  ends = true;
}

const TriangleWindow *window_open(SDL_Window *of, bool fullscreen_key) {
  static const TriangleWindow table = {.size = sizeof table, .set_title = set_title, .set_fullscreen = set_fullscreen, .set_cursor = set_cursor,
                                       .set_typing = set_typing, .copy_text = copy_text, .open_url = open_url, .rumble = rumble, .close = end_game,
                                       .open_file = open_file, .save_file = save_file};
  window = of;
  has_key = fullscreen_key;
  return &table;
}

bool window_visible(void) { return is_visible; }
bool window_ends(void) { return ends; }

void window_close(void) {
  for (size_t i = 0; i < SDL_arraysize(cursors); i++) SDL_DestroyCursor(cursors[i]);
  for (size_t i = 0; i < PADS; i++) {
    if (pads[i].pad != NULL) SDL_CloseGamepad(pads[i].pad);
  }
}

/* ---------------------------------------------------------------------------------- what the player does */

/* SDL counts from its own start. */
static double time_of(Uint64 timestamp) { return triangle_now() - (double)(SDL_GetTicksNS() - timestamp) / 1e6; }

static void send(TriangleGame *game, TriangleEvent event, Uint64 timestamp) {
  event.size = sizeof event;
  event.time = time_of(timestamp);
  triangle_event(game, &event);
}

static void send_size(TriangleGame *game, Uint64 timestamp) {
  int width = 0, height = 0;
  SDL_GetWindowSizeInPixels(window, &width, &height);
  send(game, (TriangleEvent){.kind = TRIANGLE_EVENT_RESIZE, .width = (uint32_t)width, .height = (uint32_t)height, .pixel_ratio = SDL_GetWindowDisplayScale(window)}, timestamp);
}

static void show(TriangleGame *game, bool on, Uint64 timestamp) {
  if (on == is_visible) return;
  is_visible = on;
  send(game, (TriangleEvent){.kind = TRIANGLE_EVENT_VISIBLE, .on = on}, timestamp);
}

static void press_key(TriangleGame *game, const SDL_KeyboardEvent *key) {
  /* Full screen, as in browsers. */
  if (has_key && key->scancode == SDL_SCANCODE_F11) {
    if (key->down && !key->repeat) SDL_SetWindowFullscreen(window, (SDL_GetWindowFlags(window) & SDL_WINDOW_FULLSCREEN) == 0);
    return;
  }
  if (!key->repeat) send(game, (TriangleEvent){.kind = TRIANGLE_EVENT_KEY, .code = key->scancode, .on = key->down}, key->timestamp);
  if (!key->down || !is_typing) return;
#if defined(SDL_PLATFORM_APPLE)
  bool command = (key->mod & SDL_KMOD_GUI) != 0;
#else
  bool command = (key->mod & SDL_KMOD_CTRL) != 0 && (key->mod & SDL_KMOD_ALT) == 0;
#endif
  /* These are about letters and not about places on the keyboard, so they follow its language. */
  SDL_Scancode code = key->scancode;
  if (command && key->key >= SDLK_A && key->key <= SDLK_Z) code = (SDL_Scancode)(SDL_SCANCODE_A + (key->key - SDLK_A));
  if (command && code == SDL_SCANCODE_V) {
    char *text = SDL_GetClipboardText();
    if (text != NULL && *text != 0) send(game, (TriangleEvent){.kind = TRIANGLE_EVENT_TEXT, .text = text}, key->timestamp);
    SDL_free(text);
    return;
  }
  send(game, (TriangleEvent){.kind = TRIANGLE_EVENT_EDIT, .code = code, .shift = (key->mod & SDL_KMOD_SHIFT) != 0, .command = command}, key->timestamp);
}

/* As they were when each event happened, since a click can begin and end between two frames. */
static void press_button(uint8_t button, bool is_down) {
  static const uint32_t bits[] = {0, TRIANGLE_BUTTON_LEFT, TRIANGLE_BUTTON_MIDDLE, TRIANGLE_BUTTON_RIGHT, TRIANGLE_BUTTON_BACK, TRIANGLE_BUTTON_FORWARD};
  if (button >= SDL_arraysize(bits)) return;
  buttons = is_down ? buttons | bits[button] : buttons & ~bits[button];
}

static void move_mouse(TriangleGame *game, float x, float y, Uint64 timestamp) {
  float density = SDL_GetWindowPixelDensity(window);
  send(game, (TriangleEvent){.kind = TRIANGLE_EVENT_POINTER, .code = TRIANGLE_MOUSE, .x = x * density, .y = y * density, .buttons = buttons}, timestamp);
}

static void touch(TriangleGame *game, const SDL_TouchFingerEvent *finger, bool is_down) {
  uint32_t place = 0;
  while (place < FINGERS && fingers[place] != finger->fingerID) place++;
  if (place == FINGERS) {
    for (place = 0; place < FINGERS && fingers[place] != 0; place++) {}
    if (place == FINGERS || !is_down) return;
    fingers[place] = finger->fingerID;
  }
  int width = 0, height = 0;
  SDL_GetWindowSizeInPixels(window, &width, &height);
  TriangleEvent event = {.kind = TRIANGLE_EVENT_POINTER, .code = TRIANGLE_TOUCH, .pointer = place + 1, .x = finger->x * (float)width,
                         .y = finger->y * (float)height, .buttons = is_down ? TRIANGLE_BUTTON_LEFT : 0};
  send(game, event, finger->timestamp);
  if (is_down) return;
  event.kind = TRIANGLE_EVENT_POINTER_LEAVE;
  send(game, event, finger->timestamp);
  fingers[place] = 0;
}

static void plug_in(SDL_JoystickID id) {
  for (uint32_t i = 0; i < PADS; i++) {
    if (pads[i].pad != NULL && pads[i].id == id) return;
  }
  for (uint32_t i = 0; i < PADS; i++) {
    if (pads[i].pad != NULL) continue;
    pads[i].pad = SDL_OpenGamepad(id);
    pads[i].id = id;
    /* Not what a gamepad can have, so that it is told of right away. */
    pads[i].state = (TriangleGamepad){.index = i, .axes = {2}};
    return;
  }
}

static void unplug(TriangleGame *game, SDL_JoystickID id, Uint64 timestamp) {
  for (uint32_t i = 0; i < PADS; i++) {
    if (pads[i].pad == NULL || pads[i].id != id) continue;
    SDL_CloseGamepad(pads[i].pad);
    pads[i].pad = NULL;
    pads[i].state = (TriangleGamepad){.index = i, .name = ""};
    send(game, (TriangleEvent){.kind = TRIANGLE_EVENT_GAMEPAD, .gamepad = &pads[i].state}, timestamp);
  }
}

static float axis_of(SDL_Gamepad *pad, SDL_GamepadAxis axis) {
  float value = (float)SDL_GetGamepadAxis(pad, axis) / 32767;
  return value < -1 ? -1 : value;
}

/* The order of browsers. The triggers are axes for SDL and buttons there. */
static void read_pad(SDL_Gamepad *pad, TriangleGamepad *state) {
  static const SDL_GamepadButton order[17] = {
      SDL_GAMEPAD_BUTTON_SOUTH, SDL_GAMEPAD_BUTTON_EAST, SDL_GAMEPAD_BUTTON_WEST, SDL_GAMEPAD_BUTTON_NORTH, SDL_GAMEPAD_BUTTON_LEFT_SHOULDER,
      SDL_GAMEPAD_BUTTON_RIGHT_SHOULDER, SDL_GAMEPAD_BUTTON_INVALID, SDL_GAMEPAD_BUTTON_INVALID, SDL_GAMEPAD_BUTTON_BACK, SDL_GAMEPAD_BUTTON_START,
      SDL_GAMEPAD_BUTTON_LEFT_STICK, SDL_GAMEPAD_BUTTON_RIGHT_STICK, SDL_GAMEPAD_BUTTON_DPAD_UP, SDL_GAMEPAD_BUTTON_DPAD_DOWN,
      SDL_GAMEPAD_BUTTON_DPAD_LEFT, SDL_GAMEPAD_BUTTON_DPAD_RIGHT, SDL_GAMEPAD_BUTTON_GUIDE};
  for (int i = 0; i < 17; i++) state->buttons[i] = order[i] != SDL_GAMEPAD_BUTTON_INVALID && SDL_GetGamepadButton(pad, order[i]) ? 1 : 0;
  state->buttons[6] = axis_of(pad, SDL_GAMEPAD_AXIS_LEFT_TRIGGER);
  state->buttons[7] = axis_of(pad, SDL_GAMEPAD_AXIS_RIGHT_TRIGGER);
  state->axes[0] = axis_of(pad, SDL_GAMEPAD_AXIS_LEFTX);
  state->axes[1] = axis_of(pad, SDL_GAMEPAD_AXIS_LEFTY);
  state->axes[2] = axis_of(pad, SDL_GAMEPAD_AXIS_RIGHTX);
  state->axes[3] = axis_of(pad, SDL_GAMEPAD_AXIS_RIGHTY);
}

void window_gamepads(TriangleGame *game) {
  for (uint32_t i = 0; i < PADS; i++) {
    if (pads[i].pad == NULL) continue;
    TriangleGamepad now = {.index = i};
    read_pad(pads[i].pad, &now);
    if (SDL_memcmp(now.buttons, pads[i].state.buttons, sizeof now.buttons) == 0 && SDL_memcmp(now.axes, pads[i].state.axes, sizeof now.axes) == 0) continue;
    now.name = SDL_GetGamepadName(pads[i].pad);
    if (now.name == NULL) now.name = "Gamepad";
    pads[i].state = now;
    send(game, (TriangleEvent){.kind = TRIANGLE_EVENT_GAMEPAD, .on = true, .gamepad = &now}, SDL_GetTicksNS());
  }
}

/* The name without the folder. */
static const char *name_of(const char *path) {
  const char *name = path;
  for (const char *c = path; *c != 0; c++) {
    if (*c == '/' || (*c == '\\' && SDL_strcmp(SDL_GetPlatform(), "Windows") == 0)) name = c + 1;
  }
  return name;
}

/* The player has closed a dialog. */
static void answer(TriangleGame *game, Uint64 at) {
  TriangleEvent event = {.kind = TRIANGLE_EVENT_FILE};
  char *path = question.path;
  void *content = NULL;
  SDL_PathInfo info;
  if (path != NULL && question.bytes != NULL) event.on = SDL_SaveFile(path, question.bytes, question.length);
  else if (path != NULL && SDL_GetPathInfo(path, &info) && info.size > LARGEST_FILE) SDL_SetError("%s is too large", name_of(path));
  else if (path != NULL) {
    event.bytes = content = SDL_LoadFile(path, &event.length);
    event.text = name_of(path);
    event.on = content != NULL;
  }
  if (path != NULL && !event.on) write_line(TRIANGLE_WARNING, SDL_GetError());
  if (question.problem[0] != 0) write_line(TRIANGLE_WARNING, question.problem);
  SDL_free(question.bytes);
  /* The game may ask for another file right away. */
  question.is_open = false;
  send(game, event, at);
  SDL_free(content);
  SDL_free(path);
}

bool window_event(TriangleGame *game, const SDL_Event *event) {
  Uint64 at = event->common.timestamp;
  if (answered != 0 && event->type == answered) return answer(game, at), true;
  switch (event->type) {
    case SDL_EVENT_QUIT:
    case SDL_EVENT_WINDOW_CLOSE_REQUESTED:
      return false;
    case SDL_EVENT_WINDOW_PIXEL_SIZE_CHANGED:
    case SDL_EVENT_WINDOW_DISPLAY_SCALE_CHANGED:
      send_size(game, at);
      break;
    case SDL_EVENT_WINDOW_ENTER_FULLSCREEN:
    case SDL_EVENT_WINDOW_LEAVE_FULLSCREEN:
      send(game, (TriangleEvent){.kind = TRIANGLE_EVENT_FULLSCREEN, .on = event->type == SDL_EVENT_WINDOW_ENTER_FULLSCREEN}, at);
      break;
    case SDL_EVENT_WINDOW_FOCUS_GAINED:
    case SDL_EVENT_WINDOW_FOCUS_LOST:
      send(game, (TriangleEvent){.kind = TRIANGLE_EVENT_FOCUS, .on = event->type == SDL_EVENT_WINDOW_FOCUS_GAINED}, at);
      break;
    case SDL_EVENT_WINDOW_MINIMIZED:
    case SDL_EVENT_WINDOW_HIDDEN:
    case SDL_EVENT_WINDOW_OCCLUDED:
      show(game, false, at);
      break;
    case SDL_EVENT_WINDOW_RESTORED:
    case SDL_EVENT_WINDOW_SHOWN:
    case SDL_EVENT_WINDOW_MAXIMIZED:
    case SDL_EVENT_WINDOW_EXPOSED:
      show(game, true, at);
      break;
    case SDL_EVENT_WINDOW_MOUSE_LEAVE:
      send(game, (TriangleEvent){.kind = TRIANGLE_EVENT_POINTER_LEAVE}, at);
      break;
    case SDL_EVENT_KEY_DOWN:
    case SDL_EVENT_KEY_UP:
      press_key(game, &event->key);
      break;
    case SDL_EVENT_TEXT_INPUT:
      send(game, (TriangleEvent){.kind = TRIANGLE_EVENT_TEXT, .text = event->text.text}, at);
      break;
    case SDL_EVENT_MOUSE_MOTION:
      move_mouse(game, event->motion.x, event->motion.y, at);
      break;
    case SDL_EVENT_MOUSE_BUTTON_DOWN:
    case SDL_EVENT_MOUSE_BUTTON_UP:
      /* A button that is held goes on beside the window, as in a browser. */
      press_button(event->button.button, event->button.down);
      SDL_CaptureMouse(buttons != 0);
      move_mouse(game, event->button.x, event->button.y, at);
      break;
    case SDL_EVENT_MOUSE_WHEEL:
      send(game, (TriangleEvent){.kind = TRIANGLE_EVENT_WHEEL, .y = -event->wheel.y * NOTCH}, at);
      break;
    case SDL_EVENT_FINGER_DOWN:
    case SDL_EVENT_FINGER_MOTION:
      touch(game, &event->tfinger, true);
      break;
    case SDL_EVENT_FINGER_UP:
    case SDL_EVENT_FINGER_CANCELED:
      touch(game, &event->tfinger, false);
      break;
    case SDL_EVENT_GAMEPAD_ADDED:
      plug_in(event->gdevice.which);
      break;
    case SDL_EVENT_GAMEPAD_REMOVED:
      unplug(game, event->gdevice.which, at);
      break;
    default:
      break;
  }
  return true;
}
