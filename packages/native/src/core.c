/* A game, and what its scripts can call. packages/engine/src/native/calls.ts has the other side. */
#include "library.h"
#include "mixer.h"

#include <math.h>
#include <stdarg.h>
#include <stdlib.h>
#include <string.h>

/* Without a loudspeaker, sound is mixed all the same, so that what waits for its end goes on. */
#define SILENT_RATE 48000
/* Seconds of silent sound that are made up for after a break. */
#define MOST_SILENCE 0.25

struct TriangleGame {
  TriangleRuntime runtime;
  void *engine;
  Pack *pack;
  Decoder *decoder;
  Mixer *mixer;
  Fonts *fonts;
  TriangleText text;
  bool is_silent;
  double silent_from;
  double silent_frames;
  bool has_ended;
  /* What was decoded last, until the scripts have taken it. */
  uint8_t *pixels;
  size_t pixels_size;
  /* The last text for a result. */
  char *answer;
  /* The file that the player has opened, while the scripts are told about it. */
  const void *file;
  size_t file_size;
};

static char last_error[1024];

void set_error(const char *format, ...) {
  va_list values;
  va_start(values, format);
  vsnprintf(last_error, sizeof last_error, format, values);
  va_end(values);
}

const char *triangle_error(void) { return last_error; }

static void write_log(TriangleGame *game, TriangleLevel level, const char *text) {
  if (game->runtime.log != NULL) game->runtime.log(game->runtime.user, level, text);
}

static void report(void *user, const char *message, const char *stack) {
  bool has_stack = stack != NULL && stack[0] != 0;
  size_t size = strlen(message) + (has_stack ? strlen(stack) : 0) + 2;
  char *text = malloc(size);
  /* Most stacks begin with the message. */
  bool is_twice = has_stack && strstr(stack, message) != NULL;
  if (text != NULL) snprintf(text, size, "%s%s%s", is_twice ? "" : message, has_stack && !is_twice ? "\n" : "", has_stack ? stack : "");
  set_error("%s", text != NULL ? text : message);
  write_log(user, TRIANGLE_PROBLEM, text != NULL ? text : message);
  free(text);
}

/* ------------------------------------------------------------------------------------ values from scripts */

typedef const TriangleValue *Values;

#define CALL(name) static void name(void *user, Values values, uint32_t count, TriangleValue *result)
#define GAME TriangleGame *game = user; (void)game, (void)values, (void)count, (void)result

static double number_at(Values values, uint32_t count, uint32_t at) { return at < count && values[at].kind == TRIANGLE_NUMBER ? values[at].as.number : 0; }

static uint32_t whole_at(Values values, uint32_t count, uint32_t at) {
  double number = number_at(values, count, at);
  return number >= 0 && number <= UINT32_MAX ? (uint32_t)number : 0;
}

/* "" if it is something else. */
static const char *text_at(Values values, uint32_t count, uint32_t at) { return at < count && values[at].kind == TRIANGLE_TEXT ? values[at].as.text : ""; }

/* NULL if there are fewer bytes than that. */
static void *bytes_at(Values values, uint32_t count, uint32_t at, uint64_t least) {
  return at < count && values[at].kind == TRIANGLE_BYTES && values[at].length >= least ? values[at].as.bytes : NULL;
}

static uint32_t length_at(Values values, uint32_t count, uint32_t at) { return at < count ? values[at].length : 0; }

static void give_error(TriangleValue *result, const char *text) { *result = (TriangleValue){.kind = TRIANGLE_ERROR, .length = (uint32_t)strlen(text), .as.text = text}; }
static void give_text(TriangleValue *result, const char *text) { *result = (TriangleValue){.kind = TRIANGLE_TEXT, .length = (uint32_t)strlen(text), .as.text = text}; }

/* ----------------------------------------------------------------------------------------------- the machine */

/* level, text */
CALL(call_log) {
  GAME;
  write_log(game, (TriangleLevel)whole_at(values, count, 0), text_at(values, count, 1));
}

CALL(call_now) {
  GAME;
  *result = number_value(triangle_now());
}

/* What scripts ask once, when they start. */
CALL(call_ask) {
  GAME;
  const char *what = text_at(values, count, 0);
  const TriangleRuntime *runtime = &game->runtime;
  if (strcmp(what, "width") == 0) *result = number_value(runtime->width);
  else if (strcmp(what, "height") == 0) *result = number_value(runtime->height);
  else if (strcmp(what, "pixelRatio") == 0) *result = number_value(runtime->pixel_ratio);
  else if (strcmp(what, "fullscreen") == 0) *result = number_value(runtime->fullscreen);
  else if (strcmp(what, "touch") == 0) *result = number_value(runtime->touch);
  else if (strcmp(what, "reducedMotion") == 0) *result = number_value(runtime->reduced_motion);
  else if (strcmp(what, "soundRate") == 0) *result = number_value(runtime->sound_rate);
  else if (strcmp(what, "languages") == 0) give_text(result, runtime->languages == NULL ? "en" : runtime->languages);
}

/* ----------------------------------------------------------------------------------------------------- files */

/* path */
CALL(call_file_size) {
  GAME;
  *result = number_value((double)pack_size(game->pack, text_at(values, count, 0), length_at(values, count, 0)));
}

/* path, bytes */
CALL(call_read_file) {
  GAME;
  void *bytes = bytes_at(values, count, 1, 0);
  if (count < 2 || !pack_read(game->pack, text_at(values, count, 0), length_at(values, count, 0), bytes, length_at(values, count, 1)))
    give_error(result, "The game's file is damaged");
}

/* name */
CALL(call_saved_size) {
  GAME;
  const TriangleFiles *files = game->runtime.files;
  *result = number_value((double)files->saved_size(files->user, text_at(values, count, 0)));
}

/* name, bytes */
CALL(call_load) {
  GAME;
  const TriangleFiles *files = game->runtime.files;
  *result = number_value(files->load(files->user, text_at(values, count, 0), bytes_at(values, count, 1, 0), length_at(values, count, 1)));
}

/* name, bytes */
CALL(call_save) {
  GAME;
  const TriangleFiles *files = game->runtime.files;
  *result = number_value(files->save(files->user, text_at(values, count, 0), bytes_at(values, count, 1, 0), length_at(values, count, 1)));
}

/* name */
CALL(call_remove) {
  GAME;
  const TriangleFiles *files = game->runtime.files;
  *result = number_value(files->remove(files->user, text_at(values, count, 0)));
}

static void add_name(void *user, const char *name) {
  char **list = user;
  size_t before = *list == NULL ? 0 : strlen(*list), length = strlen(name);
  char *longer = realloc(*list, before + length + 2);
  if (longer == NULL) return;
  if (before > 0) longer[before++] = '\n';
  memcpy(longer + before, name, length + 1);
  *list = longer;
}

/* Gives the names of all saved files, one in each line. */
CALL(call_list) {
  GAME;
  const TriangleFiles *files = game->runtime.files;
  free(game->answer);
  game->answer = NULL;
  files->list(files->user, add_name, &game->answer);
  give_text(result, game->answer == NULL ? "" : game->answer);
}

/* ------------------------------------------------------------------------------------- images and sounds */

/* whether it is a sound, bytes. Gives the number of the job. The bytes have to be kept until it is done. */
CALL(call_decode) {
  GAME;
  const void *bytes = bytes_at(values, count, 1, 0);
  uint32_t job = decoder_start(game->decoder, whole_at(values, count, 0) != 0, bytes, length_at(values, count, 1));
  if (job == 0) give_error(result, "There is not enough memory");
  else *result = number_value(job);
}

/*
 * job, Float64Array for three numbers. Gives 0 while it isn't done, then 1. For an image, the numbers are its width
 * and height, and `take_pixels` has to come next. For a sound, they are its number, length and channels.
 */
CALL(call_decoded) {
  GAME;
  double *numbers = bytes_at(values, count, 1, 3 * sizeof(double));
  Decoded decoded = {0};
  *result = number_value(0);
  if (numbers == NULL || !decoder_take(game->decoder, whole_at(values, count, 0), &decoded)) return;
  if (decoded.error != NULL) {
    give_error(result, decoded.error);
    return;
  }
  *result = number_value(1);
  if (decoded.pixels == NULL) {
    numbers[0] = mixer_add_sound(game->mixer, decoded.sound);
    numbers[1] = decoded.sound.length;
    numbers[2] = decoded.sound.channels;
    if (numbers[0] == 0) give_error(result, "There is not enough memory");
    return;
  }
  numbers[0] = decoded.width;
  numbers[1] = decoded.height;
  free(game->pixels);
  game->pixels = decoded.pixels;
  game->pixels_size = (size_t)decoded.width * decoded.height * 4;
}

/* bytes */
CALL(call_take_pixels) {
  GAME;
  void *bytes = bytes_at(values, count, 0, game->pixels_size);
  if (bytes != NULL && game->pixels != NULL) memcpy(bytes, game->pixels, game->pixels_size);
  else give_error(result, "There is no image to take");
  free(game->pixels);
  game->pixels = NULL;
}

/* ------------------------------------------------------------------------------------------------------ text */

/* family, bytes */
CALL(call_add_font) {
  GAME;
  *result = number_value(game->text.add_font(game->text.user, text_at(values, count, 0), bytes_at(values, count, 1, 0), length_at(values, count, 1)));
}

/* family */
CALL(call_remove_font) {
  GAME;
  game->text.remove_font(game->text.user, text_at(values, count, 0));
}

/* family, size, text, Float64Array for width, ascent and descent */
CALL(call_measure_text) {
  GAME;
  double *numbers = bytes_at(values, count, 3, 3 * sizeof(double));
  if (numbers == NULL) return;
  TriangleTextStyle style = {text_at(values, count, 0), (float)number_at(values, count, 1)};
  TriangleTextSize size = {0};
  game->text.measure(game->text.user, &style, text_at(values, count, 2), length_at(values, count, 2), &size);
  numbers[0] = size.width;
  numbers[1] = size.ascent;
  numbers[2] = size.descent;
}

/* family, size, text, x, y, width of the outline or 0, color 0xRRGGBB, pixels in RGBA, width, height */
CALL(call_write_text) {
  GAME;
  uint32_t width = whole_at(values, count, 8), height = whole_at(values, count, 9), color = whole_at(values, count, 6);
  uint8_t *pixels = bytes_at(values, count, 7, (uint64_t)width * height * 4);
  size_t size = (size_t)width * height;
  uint8_t *covered = pixels == NULL || size == 0 ? NULL : calloc(size, 1);
  if (covered == NULL) return;
  TriangleTextStyle style = {text_at(values, count, 0), (float)number_at(values, count, 1)};
  game->text.write(game->text.user, &style, text_at(values, count, 2), length_at(values, count, 2), (float)number_at(values, count, 3), (float)number_at(values, count, 4),
                   (float)number_at(values, count, 5), covered, width, height);
  double channels[3] = {color >> 16 & 255, color >> 8 & 255, color & 255};
  /* The pixels aren't premultiplied. */
  for (size_t i = 0; i < size; i++) {
    if (covered[i] == 0) continue;
    uint8_t *pixel = pixels + 4 * i;
    double alpha = covered[i] / 255.0, below = pixel[3] / 255.0 * (1 - alpha), whole = alpha + below;
    for (int c = 0; c < 3; c++) pixel[c] = (uint8_t)((channels[c] * alpha + pixel[c] * below) / whole + 0.5);
    pixel[3] = (uint8_t)(whole * 255 + 0.5);
  }
  free(covered);
}

/* -------------------------------------------------------------------------------------------------- graphics */

/* Float64Array for the language of shaders, the largest texture and the step of uniforms. Gives the name. */
CALL(call_graphics) {
  GAME;
  const TriangleGraphics *graphics = game->runtime.graphics;
  double *numbers = bytes_at(values, count, 0, 3 * sizeof(double));
  TriangleGraphicsInfo info = {.size = sizeof info, .shaders = TRIANGLE_WGSL, .largest_texture = 4096, .uniform_step = 256};
  graphics->describe(graphics->user, &info);
  info.name[sizeof info.name - 1] = 0;
  if (numbers != NULL) {
    numbers[0] = info.shaders;
    numbers[1] = info.largest_texture;
    numbers[2] = info.uniform_step;
  }
  free(game->answer);
  game->answer = strdup(info.name);
  give_text(result, game->answer == NULL ? "" : game->answer);
}

enum { TEXTURE_SMOOTH = 1, TEXTURE_DRAWABLE = 2, TEXTURE_STRAIGHT = 4, TEXTURE_REPEATS = 8, TEXTURE_FINE = 16 };

/* width, height, what holds of it, pixels or nothing. TEXTURE_STRAIGHT: they aren't premultiplied yet. */
CALL(call_make_texture) {
  GAME;
  const TriangleGraphics *graphics = game->runtime.graphics;
  uint32_t width = whole_at(values, count, 0), height = whole_at(values, count, 1), flags = whole_at(values, count, 2);
  uint64_t size = (uint64_t)width * height * 4;
  const uint8_t *pixels = bytes_at(values, count, 3, size);
  uint8_t *changed = NULL;
  if (pixels != NULL && (flags & TEXTURE_STRAIGHT) != 0) {
    changed = malloc(size);
    if (changed == NULL) {
      give_error(result, "There is not enough memory");
      return;
    }
    for (uint64_t i = 0; i < size; i += 4) {
      uint32_t alpha = pixels[i + 3];
      for (int c = 0; c < 3; c++) changed[i + c] = (uint8_t)((pixels[i + c] * alpha + 127) / 255);
      changed[i + 3] = (uint8_t)alpha;
    }
  }
  TriangleTextureDef def = {.width = width, .height = height, .smooth = (flags & TEXTURE_SMOOTH) != 0, .repeats = (flags & TEXTURE_REPEATS) != 0,
                            .drawable = (flags & TEXTURE_DRAWABLE) != 0, .samples = (flags & TEXTURE_FINE) != 0 ? 4 : 1,
                            .pixels = changed != NULL ? changed : pixels};
  *result = number_value(graphics->create_texture(graphics->user, &def));
  free(changed);
}

/* texture */
CALL(call_free_texture) {
  GAME;
  game->runtime.graphics->destroy_texture(game->runtime.graphics->user, whole_at(values, count, 0));
}

/*
 * name, vertex, fragment, vertex entry, fragment entry, numbers, names of GLSL, one in each line.
 * The numbers are a Uint32Array: corner size, instance size, how many attributes, uniforms and textures, then
 * format, offset and 1 if per instance for each attribute, and group, binding and more for each of the others.
 */
CALL(call_make_program) {
  GAME;
  const TriangleGraphics *graphics = game->runtime.graphics;
  const uint32_t *numbers = bytes_at(values, count, 5, 5 * sizeof(uint32_t));
  static char error[2048];
  if (numbers == NULL || count < 7) return;
  uint32_t attributes = numbers[2], uniforms = numbers[3], textures = numbers[4], all = attributes + uniforms + textures;
  if (attributes > 16 || uniforms > TRIANGLE_UNIFORMS || textures > TRIANGLE_TEXTURES || length_at(values, count, 5) < (5 + 3 * all) * sizeof(uint32_t)) {
    give_error(result, "The program has too many parts");
    return;
  }
  TriangleAttribute attribute[16];
  TriangleBinding uniform[TRIANGLE_UNIFORMS], texture[TRIANGLE_TEXTURES];
  char *names = strdup(text_at(values, count, 6)), *name = names;
  if (names == NULL) return;
  for (uint32_t i = 0; i < all; i++) {
    const uint32_t *from = numbers + 5 + 3 * i;
    char *end = name + strcspn(name, "\n");
    char *next = *end == 0 ? end : end + 1;
    *end = 0;
    if (i < attributes) attribute[i] = (TriangleAttribute){from[0], from[1], from[2] != 0, name};
    else if (i < attributes + uniforms) uniform[i - attributes] = (TriangleBinding){from[0], from[1], from[2], name};
    else texture[i - attributes - uniforms] = (TriangleBinding){from[0], from[1], from[2], name};
    name = next;
  }
  TriangleProgramDef def = {
      .name = text_at(values, count, 0),
      .vertex = text_at(values, count, 1),
      .fragment = text_at(values, count, 2),
      .vertex_entry = text_at(values, count, 3),
      .fragment_entry = text_at(values, count, 4),
      .corner_size = numbers[0],
      .instance_size = numbers[1],
      .attribute_count = attributes,
      .attributes = attribute,
      .uniform_count = uniforms,
      .uniforms = uniform,
      .texture_count = textures,
      .textures = texture,
  };
  error[0] = 0;
  uint32_t program = graphics->create_program(graphics->user, &def, error, sizeof error);
  if (program == 0) give_error(result, error[0] == 0 ? "The graphics card doesn't take a shader" : error);
  else *result = number_value(program);
  free(names);
}

/* program */
CALL(call_free_program) {
  GAME;
  game->runtime.graphics->destroy_program(game->runtime.graphics->user, whole_at(values, count, 0));
}

/* data, its bytes, passes, how many, draws, how many, whether the window shows it. Gives 0 if the graphics card is lost. */
CALL(call_draw) {
  GAME;
  const TriangleGraphics *graphics = game->runtime.graphics;
  TriangleFrame frame = {
      .data = bytes_at(values, count, 0, whole_at(values, count, 1)),
      .data_size = whole_at(values, count, 1),
      .pass_count = whole_at(values, count, 3),
      .draw_count = whole_at(values, count, 5),
      .shows = whole_at(values, count, 6) != 0,
      .samples = whole_at(values, count, 7),
  };
  frame.passes = bytes_at(values, count, 2, (uint64_t)frame.pass_count * sizeof(TrianglePass));
  frame.draws = bytes_at(values, count, 4, (uint64_t)frame.draw_count * sizeof(TriangleDraw));
  if ((frame.data == NULL && frame.data_size > 0) || (frame.passes == NULL && frame.pass_count > 0) || (frame.draws == NULL && frame.draw_count > 0)) {
    give_error(result, "The frame isn't complete");
    return;
  }
  *result = number_value(graphics->draw(graphics->user, &frame));
}

/* texture, width, height, bytes */
CALL(call_read_texture) {
  GAME;
  const TriangleGraphics *graphics = game->runtime.graphics;
  uint32_t width = whole_at(values, count, 1), height = whole_at(values, count, 2);
  void *pixels = bytes_at(values, count, 3, (uint64_t)width * height * 4);
  *result = number_value(pixels != NULL && graphics->read_texture(graphics->user, whole_at(values, count, 0), width, height, pixels));
}

/* ---------------------------------------------------------------------------------------------------- window */

#define WINDOW(function) \
  const TriangleWindow *window = game->runtime.window; \
  if (window == NULL || window->function == NULL) return

CALL(call_title) {
  GAME;
  WINDOW(set_title);
  window->set_title(window->user, text_at(values, count, 0));
}

CALL(call_fullscreen) {
  GAME;
  WINDOW(set_fullscreen);
  window->set_fullscreen(window->user, whole_at(values, count, 0) != 0);
}

CALL(call_cursor) {
  GAME;
  WINDOW(set_cursor);
  window->set_cursor(window->user, text_at(values, count, 0));
}

/* on, x, y, width, height */
CALL(call_typing) {
  GAME;
  WINDOW(set_typing);
  TriangleRect place = {(float)number_at(values, count, 1), (float)number_at(values, count, 2), (float)number_at(values, count, 3), (float)number_at(values, count, 4)};
  window->set_typing(window->user, whole_at(values, count, 0) != 0, &place);
}

CALL(call_copy) {
  GAME;
  WINDOW(copy_text);
  *result = number_value(window->copy_text(window->user, text_at(values, count, 0)));
}

/* Only what belongs into a browser, so that a game can't start programs. */
CALL(call_open_url) {
  GAME;
  WINDOW(open_url);
  const char *url = text_at(values, count, 0);
  bool is_safe = strncmp(url, "https://", 8) == 0 || strncmp(url, "http://", 7) == 0 || strncmp(url, "mailto:", 7) == 0;
  if (is_safe) window->open_url(window->user, url);
}

/* gamepad or -1, low, high, seconds */
CALL(call_rumble) {
  GAME;
  WINDOW(rumble);
  window->rumble(window->user, (int32_t)number_at(values, count, 0), (float)number_at(values, count, 1), (float)number_at(values, count, 2), (float)number_at(values, count, 3));
}

/* Whether the runtime was built with this field and has filled it in. */
#define CAN(window, function) \
  (window != NULL && window->size >= offsetof(TriangleWindow, function) + sizeof window->function && window->function != NULL)

/* endings with commas between them. Gives whether the player is asked. */
CALL(call_open_file) {
  GAME;
  const TriangleWindow *window = game->runtime.window;
  if (CAN(window, open_file)) *result = number_value(window->open_file(window->user, text_at(values, count, 0)));
}

/* name, bytes. Gives whether the player is asked. */
CALL(call_save_file) {
  GAME;
  const TriangleWindow *window = game->runtime.window;
  if (CAN(window, save_file)) *result = number_value(window->save_file(window->user, text_at(values, count, 0), bytes_at(values, count, 1, 0), length_at(values, count, 1)));
}

/* bytes, as many as the event has told */
CALL(call_take_file) {
  GAME;
  void *bytes = bytes_at(values, count, 0, game->file_size);
  if (bytes != NULL && game->file != NULL) memcpy(bytes, game->file, game->file_size);
}

CALL(call_close) {
  GAME;
  game->has_ended = true;
  WINDOW(close);
  window->close(window->user);
}

/* ----------------------------------------------------------------------------------------------------- sound */

/* action, number, a, b, x, y, z, as `mixer_do` has them */
CALL(call_sound) {
  GAME;
  double x = number_at(values, count, 4), y = number_at(values, count, 5), z = number_at(values, count, 6);
  if (!isfinite(x) || !isfinite(y) || !isfinite(z)) return;
  *result = number_value(mixer_do(game->mixer, (MixerAction)whole_at(values, count, 0), whole_at(values, count, 1), whole_at(values, count, 2), whole_at(values, count, 3), x, y, z));
}

/* number, Float64Array with the effects, how many, Float64Array with the ducking or nothing */
CALL(call_effects) {
  GAME;
  uint32_t effects = whole_at(values, count, 2);
  const double *numbers = bytes_at(values, count, 1, (uint64_t)effects * EFFECT_NUMBERS * sizeof(double));
  if (numbers == NULL && effects > 0) return;
  mixer_set_effects(game->mixer, whole_at(values, count, 0), numbers, effects, bytes_at(values, count, 3, 3 * sizeof(double)));
}

/* number, Float32Array */
CALL(call_meter) {
  GAME;
  float *samples = bytes_at(values, count, 1, 0);
  if (samples != NULL) mixer_read_meter(game->mixer, whole_at(values, count, 0), samples, length_at(values, count, 1) / sizeof(float));
}

CALL(call_sound_time) {
  GAME;
  *result = number_value(mixer_time(game->mixer));
}

/* Float64Array for the second of the sound, when it is heard, and how long that takes in milliseconds */
CALL(call_heard) {
  GAME;
  double *numbers = bytes_at(values, count, 0, 3 * sizeof(double));
  if (numbers != NULL) mixer_heard(game->mixer, numbers, numbers + 1, numbers + 2);
}

/* The number of the next source that has ended, or 0. */
CALL(call_next_ended) {
  GAME;
  *result = number_value(mixer_next_ended(game->mixer));
}

/* channels, length, Float32Array with one channel after the other. Gives the number of the sound. */
CALL(call_make_sound) {
  GAME;
  Sound sound = {whole_at(values, count, 0), whole_at(values, count, 1), NULL};
  size_t size = (size_t)sound.channels * sound.length * sizeof(float);
  const void *samples = bytes_at(values, count, 2, size);
  if (samples == NULL || size == 0 || sound.channels > 2) return;
  sound.samples = malloc(size);
  if (sound.samples == NULL) return;
  memcpy(sound.samples, samples, size);
  *result = number_value(mixer_add_sound(game->mixer, sound));
}

/* sound, channel, Float32Array */
CALL(call_read_sound) {
  GAME;
  float *samples = bytes_at(values, count, 2, 0);
  if (samples != NULL) mixer_read_sound(game->mixer, whole_at(values, count, 0), whole_at(values, count, 1), samples, length_at(values, count, 2) / sizeof(float));
}

/* sound */
CALL(call_free_sound) {
  GAME;
  mixer_drop_sound(game->mixer, whole_at(values, count, 0));
}

static const struct {
  const char *name;
  TriangleFunction function;
} CALLS[] = {
    {"nativeLog", call_log},
    {"nativeNow", call_now},
    {"nativeAsk", call_ask},
    {"nativeFileSize", call_file_size},
    {"nativeReadFile", call_read_file},
    {"nativeSavedSize", call_saved_size},
    {"nativeLoad", call_load},
    {"nativeSave", call_save},
    {"nativeRemove", call_remove},
    {"nativeList", call_list},
    {"nativeDecode", call_decode},
    {"nativeDecoded", call_decoded},
    {"nativeTakePixels", call_take_pixels},
    {"nativeAddFont", call_add_font},
    {"nativeRemoveFont", call_remove_font},
    {"nativeMeasureText", call_measure_text},
    {"nativeWriteText", call_write_text},
    {"nativeGraphics", call_graphics},
    {"nativeMakeTexture", call_make_texture},
    {"nativeFreeTexture", call_free_texture},
    {"nativeMakeProgram", call_make_program},
    {"nativeFreeProgram", call_free_program},
    {"nativeDraw", call_draw},
    {"nativeReadTexture", call_read_texture},
    {"nativeTitle", call_title},
    {"nativeFullscreen", call_fullscreen},
    {"nativeCursor", call_cursor},
    {"nativeTyping", call_typing},
    {"nativeCopy", call_copy},
    {"nativeOpenUrl", call_open_url},
    {"nativeRumble", call_rumble},
    {"nativeOpenFile", call_open_file},
    {"nativeSaveFile", call_save_file},
    {"nativeTakeFile", call_take_file},
    {"nativeClose", call_close},
    {"nativeSound", call_sound},
    {"nativeEffects", call_effects},
    {"nativeMeter", call_meter},
    {"nativeSoundTime", call_sound_time},
    {"nativeHeard", call_heard},
    {"nativeNextEnded", call_next_ended},
    {"nativeMakeSound", call_make_sound},
    {"nativeReadSound", call_read_sound},
    {"nativeFreeSound", call_free_sound},
};

/* --------------------------------------------------------------------------------------------------- the game */

static bool is_complete(const TriangleRuntime *runtime) {
  if (runtime->size < sizeof(TriangleRuntime) || runtime->version != TRIANGLE_NATIVE_VERSION) {
    set_error("The runtime was built for version %u of Triangle's native API, and the library has %d", runtime->version, TRIANGLE_NATIVE_VERSION);
    return false;
  }
  const char *missing = runtime->scripts == NULL ? "an engine for JavaScript" : runtime->graphics == NULL ? "graphics" : runtime->files == NULL ? "files" : NULL;
  if (missing != NULL) set_error("The runtime has no %s", missing);
  return missing == NULL;
}

static bool start(TriangleGame *game) {
  const TriangleRuntime *runtime = &game->runtime;
  const TriangleScripts *scripts = runtime->scripts;
  game->pack = pack_open(runtime->files, NULL);
  if (game->pack == NULL) return false;
  static const char MAIN[] = "game.js";
  int64_t size = pack_size(game->pack, MAIN, sizeof MAIN - 1);
  char *source = size < 0 ? NULL : malloc((size_t)size + 1);
  if (source == NULL || !pack_read(game->pack, MAIN, sizeof MAIN - 1, source, (size_t)size)) {
    free(source);
    set_error("The game's file has no scripts");
    return false;
  }
  source[size] = 0;
  uint32_t rate = runtime->sound_rate;
  game->is_silent = rate == 0;
  if (game->is_silent) rate = SILENT_RATE;
  game->decoder = decoder_open(runtime->decoders, rate);
  game->mixer = mixer_open(rate);
  game->fonts = fonts_open(&game->runtime);
  game->text = runtime->text != NULL ? *runtime->text : library_text;
  if (runtime->text == NULL) game->text.user = game->fonts;
  bool is_started = false;
  if (game->decoder == NULL || game->mixer == NULL || game->fonts == NULL) set_error("There is not enough memory");
  else is_started = (game->engine = scripts->open(scripts->user, report, game)) != NULL;
  for (size_t i = 0; is_started && i < sizeof CALLS / sizeof CALLS[0]; i++) {
    is_started = scripts->provide(game->engine, CALLS[i].name, CALLS[i].function, game);
    if (!is_started) set_error("%s doesn't take the function %s", scripts->name, CALLS[i].name);
  }
  is_started = is_started && scripts->run(game->engine, MAIN, source, (size_t)size);
  free(source);
  return is_started;
}

TriangleGame *triangle_open(const TriangleRuntime *runtime) {
  if (!is_complete(runtime)) return NULL;
  TriangleGame *game = calloc(1, sizeof *game);
  if (game == NULL) {
    set_error("There is not enough memory");
    return NULL;
  }
  game->runtime = *runtime;
  game->silent_from = triangle_now();
  if (start(game)) return game;
  triangle_close(game);
  return NULL;
}

void triangle_close(TriangleGame *game) {
  if (game == NULL) return;
  if (game->engine != NULL) game->runtime.scripts->close(game->engine);
  decoder_close(game->decoder);
  mixer_close(game->mixer);
  fonts_close(game->fonts);
  pack_close(game->pack);
  free(game->pixels);
  free(game->answer);
  free(game);
}

static void mix_silence(TriangleGame *game, double now) {
  double passed = (now - game->silent_from) / 1000;
  game->silent_from = now;
  game->silent_frames += fmin(fmax(passed, 0), MOST_SILENCE) * SILENT_RATE;
  float samples[2 * MIXER_BLOCK];
  for (; game->silent_frames >= MIXER_BLOCK; game->silent_frames -= MIXER_BLOCK) mixer_mix(game->mixer, samples, MIXER_BLOCK, now);
}

bool triangle_frame(TriangleGame *game, double now) {
  if (game->has_ended) return false;
  if (game->is_silent) mix_silence(game, now);
  TriangleValue value = number_value(now);
  game->runtime.scripts->call(game->engine, "triangleFrame", &value, 1, NULL);
  mixer_send(game->mixer);
  return !game->has_ended;
}

void triangle_mix(TriangleGame *game, float *samples, uint32_t frames, double heard_at) {
  if (game->is_silent) memset(samples, 0, (size_t)frames * 2 * sizeof(float));
  else mixer_mix(game->mixer, samples, frames, heard_at);
}

void triangle_event(TriangleGame *game, const TriangleEvent *event) {
  if (game->has_ended) return;
  const TriangleScripts *scripts = game->runtime.scripts;
  if (event->kind == TRIANGLE_EVENT_RESIZE) {
    const TriangleGraphics *graphics = game->runtime.graphics;
    if (graphics->resize != NULL) graphics->resize(graphics->user, event->width, event->height);
  }
  if (event->kind == TRIANGLE_EVENT_GAMEPAD) {
    const TriangleGamepad *gamepad = event->gamepad;
    if (gamepad == NULL) return;
    /* index, whether it is there, name, buttons, axes */
    TriangleValue values[3 + 17 + 4] = {number_value(gamepad->index), number_value(event->on)};
    give_text(&values[2], gamepad->name == NULL ? "" : gamepad->name);
    for (int i = 0; i < 17; i++) values[3 + i] = number_value(gamepad->buttons[i]);
    for (int i = 0; i < 4; i++) values[20 + i] = number_value(gamepad->axes[i]);
    scripts->call(game->engine, "triangleGamepad", values, 24, NULL);
  } else {
    bool has_file = event->kind == TRIANGLE_EVENT_FILE && event->bytes != NULL;
    game->file = has_file ? event->bytes : NULL;
    game->file_size = has_file ? event->length : 0;
    /* kind, time, on, code, x, y, width, height, pixel ratio, pointer, buttons, shift, command, text, bytes of a file */
    TriangleValue values[15] = {
        number_value(event->kind),   number_value(event->time),    number_value(event->on),     number_value(event->code),        number_value(event->x),
        number_value(event->y),      number_value(event->width),   number_value(event->height), number_value(event->pixel_ratio), number_value(event->pointer),
        number_value(event->buttons), number_value(event->shift), number_value(event->command),
    };
    give_text(&values[13], event->text == NULL ? "" : event->text);
    values[14] = number_value((double)game->file_size);
    scripts->call(game->engine, "triangleEvent", values, 15, NULL);
    game->file = NULL;
  }
  mixer_send(game->mixer);
}
