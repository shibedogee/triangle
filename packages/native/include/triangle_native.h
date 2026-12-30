/*
 * Triangle's native API.
 *
 * A Triangle game is JavaScript. The library `triangle` runs it without a browser: it has the mixer, writes
 * text, reads images and sounds, and opens the file that an export made. What depends on the machine comes from
 * a program around it, the runtime: a window, a graphics card, a loudspeaker, and an engine for JavaScript.
 *
 * So a runtime fills in a few tables of functions and calls the library in its own loop. Anything that can call
 * C can do that, whatever it uses for graphics, windows and sound. README.md goes through it step by step, and
 * runtimes/sdl is a complete one.
 *
 * What holds everywhere:
 * - Text is UTF-8 and ends with a zero byte, unless a length comes with it.
 * - Times are milliseconds on the clock of `triangle_now`.
 * - Pointers that a function gets are only good until it returns.
 * - All tables begin with `size`, which is their `sizeof`. Fields that are added later come at the end, so an
 *   older runtime goes on working with a newer library.
 * - Everything happens on the thread that called `triangle_open`, apart from `triangle_mix`, `triangle_now` and the
 *   functions of `TriangleDecoders`.
 * - Functions of a table may be NULL where that is said.
 *
 * License: MIT-0
 */
#ifndef TRIANGLE_NATIVE_H
#define TRIANGLE_NATIVE_H

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

#if defined(TRIANGLE_STATIC)
#define TRIANGLE_API
#elif defined(_WIN32)
#if defined(TRIANGLE_BUILD)
#define TRIANGLE_API __declspec(dllexport)
#else
#define TRIANGLE_API __declspec(dllimport)
#endif
#else
#define TRIANGLE_API __attribute__((visibility("default")))
#endif

/* Goes up when a runtime has to be changed to go on working. */
#define TRIANGLE_NATIVE_VERSION 1

typedef struct TriangleGame TriangleGame;

/* ---------------------------------------------------------------------------------------------- JavaScript */

typedef enum TriangleValueKind {
  TRIANGLE_NOTHING = 0,
  TRIANGLE_NUMBER = 1,
  TRIANGLE_TEXT = 2,
  /* What is in an ArrayBuffer or a view of one. It stays in its place as long as scripts have the buffer. */
  TRIANGLE_BYTES = 3,
  /* Only as a result: the text is thrown as an error. */
  TRIANGLE_ERROR = 4
} TriangleValueKind;

/* What goes from JavaScript to C and back. True and false are the numbers 1 and 0. */
typedef struct TriangleValue {
  uint32_t kind;
  /* Bytes of a text without its zero, or of bytes. */
  uint32_t length;
  union {
    double number;
    const char *text;
    void *bytes;
  } as;
} TriangleValue;

/* A function of C for scripts. `result` is TRIANGLE_NOTHING at first. A text in it is copied right after the call. */
typedef void (*TriangleFunction)(void *user, const TriangleValue *values, uint32_t count, TriangleValue *result);

/* Tells of an error that nothing has caught. `stack` can be empty. */
typedef void (*TriangleReport)(void *user, const char *message, const char *stack);

/*
 * An engine for JavaScript. The library `triangle` comes with V8, which `triangle_v8` gives. Any other can take its place.
 * It needs what ECMAScript 2024 has. With WebAssembly, physics is the same as on the web to the last digit.
 */
typedef struct TriangleScripts {
  uint32_t size;
  /* For messages, such as "V8 14.1". */
  const char *name;
  /* Given to `open`. */
  void *user;
  /* Starts it. NULL if that fails, after `report` was told why. */
  void *(*open)(void *user, TriangleReport report, void *report_user);
  /* Makes a global function. */
  bool (*provide)(void *engine, const char *name, TriangleFunction function, void *function_user);
  /* Runs a script, which isn't a module. False if it throws. */
  bool (*run)(void *engine, const char *name, const char *source, size_t length);
  /*
   * Calls a global function, and then everything that waits for a promise. False if it throws. A text in `result`
   * is good until the next call. `result` can be NULL.
   */
  bool (*call)(void *engine, const char *name, const TriangleValue *values, uint32_t count, TriangleValue *result);
  void (*close)(void *engine);
} TriangleScripts;

/* ------------------------------------------------------------------------------------------------ graphics */

/* The languages that shaders are there in. */
enum {
  TRIANGLE_WGSL = 1,
  /* GLSL ES 3.00 */
  TRIANGLE_GLSL = 2
};

typedef struct TriangleGraphicsInfo {
  uint32_t size;
  /* One of the languages above, which every program then comes in. */
  uint32_t shaders;
  /* Pixels per side. */
  uint32_t largest_texture;
  /* Uniforms begin at a multiple of this many bytes. 256 is fine everywhere. */
  uint32_t uniform_step;
  /* For messages and `Debug`, such as "Vulkan, NVIDIA GeForce RTX 3080". */
  char name[128];
} TriangleGraphicsInfo;

typedef struct TriangleTextureDef {
  uint32_t width;
  uint32_t height;
  /* Between pixels, it is smooth or takes the nearest one. */
  bool smooth;
  /* Beyond its edges, it begins again or goes on with the last pixel. */
  bool repeats;
  /* Whether passes draw on it. */
  bool drawable;
  /*
   * How many samples each pixel has while passes draw on it: 1, or 4 for smooth edges. Each pass adds to the samples
   * of those before it, and after each, the texture has their average.
   */
  uint32_t samples;
  /* RGBA, one byte each, premultiplied, top row first, without gaps. NULL leaves it empty. */
  const void *pixels;
} TriangleTextureDef;

/* What a shader reads for each corner or each instance. Its location is its index in the list. */
typedef enum TriangleFormat {
  TRIANGLE_FLOAT2 = 0,
  TRIANGLE_FLOAT4 = 1,
  /* Four bytes, 0 to 255, that the shader gets as 0 to 1. */
  TRIANGLE_COLOR = 2,
  /* Two 16-bit integers without a sign. */
  TRIANGLE_USHORT2 = 3
} TriangleFormat;

typedef struct TriangleAttribute {
  uint32_t format;
  /* Bytes from the start of the corner or instance. */
  uint32_t offset;
  bool per_instance;
  /* What GLSL calls it. */
  const char *glsl_name;
} TriangleAttribute;

/* A block of uniforms or a texture. The numbers are those in WGSL, and the name is the one in GLSL. */
typedef struct TriangleBinding {
  uint32_t group;
  uint32_t binding;
  /* Bytes of a block of uniforms, or where the sampler of a texture is. A texture without one is only loaded. */
  uint32_t more;
  const char *glsl_name;
} TriangleBinding;

#define TRIANGLE_NO_SAMPLER 0xffffffffu
#define TRIANGLE_UNIFORMS 2
#define TRIANGLE_TEXTURES 16

typedef struct TriangleProgramDef {
  /* For messages. */
  const char *name;
  /* In WGSL, both are the same text. */
  const char *vertex;
  const char *fragment;
  const char *vertex_entry;
  const char *fragment_entry;
  /* Bytes from one corner to the next, and from one instance to the next. */
  uint32_t corner_size;
  uint32_t instance_size;
  uint32_t attribute_count;
  const TriangleAttribute *attributes;
  /* At most TRIANGLE_UNIFORMS. Both shaders can read them. */
  uint32_t uniform_count;
  const TriangleBinding *uniforms;
  /* At most TRIANGLE_TEXTURES. Only the fragment shader reads them. */
  uint32_t texture_count;
  const TriangleBinding *textures;
} TriangleProgramDef;

/*
 * How a color is mixed with what is there. Colors are premultiplied. S is the new color, D the one that is
 * there, and Sa and Da are their alphas.
 */
typedef enum TriangleBlend {
  /* S + D * (1 - Sa) */
  TRIANGLE_BLEND_NORMAL = 0,
  /* S + D, and for alpha S + D * (1 - Sa) */
  TRIANGLE_BLEND_ADD = 1,
  /* S * D + D * (1 - Sa), and for alpha S + D * (1 - Sa) */
  TRIANGLE_BLEND_MULTIPLY = 2,
  /* S + D * (1 - S), and for alpha S + D * (1 - Sa) */
  TRIANGLE_BLEND_SCREEN = 3,
  /* D * (1 - Sa) */
  TRIANGLE_BLEND_ERASE = 4
} TriangleBlend;

/* One draw call. All places are bytes from the start of the frame's data. */
typedef struct TriangleDraw {
  uint32_t program;
  uint32_t blend;
  uint32_t corners;
  uint32_t instances;
  /* 32 bits each, three for a triangle. */
  uint32_t indices;
  uint32_t index_count;
  uint32_t instance_count;
  uint32_t uniforms[TRIANGLE_UNIFORMS];
  uint32_t textures[TRIANGLE_TEXTURES];
} TriangleDraw;

/*
 * Draw calls that go to the same place. In the place where shaders put corners, (-1, 1) is the top left of the
 * rectangle, for the window as for textures.
 */
typedef struct TrianglePass {
  /* A drawable texture, or 0 for the window. */
  uint32_t target;
  /* Not 0 if all of the target gets `color` first. */
  uint32_t clears;
  float color[4];
  /* The rectangle of the target to draw in, in pixels. Nothing is drawn beside it. */
  uint32_t x;
  uint32_t y;
  uint32_t width;
  uint32_t height;
  uint32_t first_draw;
  uint32_t draw_count;
} TrianglePass;

typedef struct TriangleFrame {
  /* Corners, instances, indices and uniforms. The size is a multiple of 4. */
  const void *data;
  size_t data_size;
  const TrianglePass *passes;
  uint32_t pass_count;
  const TriangleDraw *draws;
  uint32_t draw_count;
  /* Whether the window shows what was drawn on it. */
  bool shows;
  /* The samples of the window, as those of a texture. */
  uint32_t samples;
} TriangleFrame;

typedef struct TriangleGraphics {
  uint32_t size;
  void *user;
  void (*describe)(void *user, TriangleGraphicsInfo *info);
  /* The size of the window in pixels has changed. */
  void (*resize)(void *user, uint32_t width, uint32_t height);
  /* Gives a number for the texture, which isn't 0, or 0 if there is no room for it. */
  uint32_t (*create_texture)(void *user, const TriangleTextureDef *texture);
  void (*destroy_texture)(void *user, uint32_t texture);
  /* Gives a number for the program, or 0 after writing into `error` what is wrong with it. */
  uint32_t (*create_program)(void *user, const TriangleProgramDef *program, char *error, size_t error_size);
  void (*destroy_program)(void *user, uint32_t program);
  /* False if the graphics card is lost. The game then tells the player. */
  bool (*draw)(void *user, const TriangleFrame *frame);
  /* Copies a drawable texture, as `pixels` above has it. It waits until everything is drawn. */
  bool (*read_texture)(void *user, uint32_t texture, uint32_t width, uint32_t height, void *pixels);
} TriangleGraphics;

/* -------------------------------------------------------------------------------------------------- window */

typedef struct TriangleRect {
  float x;
  float y;
  float width;
  float height;
} TriangleRect;

/* What a game asks of its window. Each function can be NULL, and the game then does without. */
typedef struct TriangleWindow {
  uint32_t size;
  void *user;
  void (*set_title)(void *user, const char *title);
  /* The answer comes as TRIANGLE_EVENT_FULLSCREEN. */
  void (*set_fullscreen)(void *user, bool on);
  /* A name from CSS, such as "pointer" or "none". */
  void (*set_cursor)(void *user, const char *name);
  /* The player begins or ends typing. `place` is that of the text in the window, in pixels. */
  void (*set_typing)(void *user, bool on, const TriangleRect *place);
  bool (*copy_text)(void *user, const char *text);
  void (*open_url)(void *user, const char *url);
  /* Shakes a gamepad, or the device if `gamepad` is -1. The strengths are 0 to 1. */
  void (*rumble)(void *user, int32_t gamepad, float low, float high, float seconds);
  /* The game wants to end. */
  void (*close)(void *user);
  /*
   * Lets the player choose a file, or a place for a new one, with the dialogs of the system. The answer comes later as
   * TRIANGLE_EVENT_FILE, also if the player chooses none. False if it can't ask, and then no answer comes. The game never
   * learns where the files are, so it only reaches those that the player has picked.
   *
   * `endings` are those that the file may have, such as "csv,txt", or "" for any.
   */
  bool (*open_file)(void *user, const char *endings);
  /* `name` is what the dialog suggests. The runtime writes the file, so it keeps a copy of the bytes until the answer. */
  bool (*save_file)(void *user, const char *name, const void *bytes, size_t length);
} TriangleWindow;

/* --------------------------------------------------------------------------------------------------- files */

/* Where the game's file comes from, and where saved games go. */
typedef struct TriangleFiles {
  uint32_t size;
  void *user;
  /* Reads a part of the game's file. */
  bool (*read_game)(void *user, uint64_t offset, void *bytes, size_t length);
  /* Bytes of a saved file, or -1 if there is none. Names are letters, digits, `-`, `_` and `.`. */
  int64_t (*saved_size)(void *user, const char *name);
  bool (*load)(void *user, const char *name, void *bytes, size_t length);
  /* Either all of it is kept or what was there before, also if the power goes off. */
  bool (*save)(void *user, const char *name, const void *bytes, size_t length);
  bool (*remove)(void *user, const char *name);
  /* Calls `each` with every name. */
  void (*list)(void *user, void (*each)(void *each_user, const char *name), void *each_user);
} TriangleFiles;

/* ------------------------------------------------------------------------------- text, images and sounds */

/* Called with a file or its content. It is copied before this returns. */
typedef void (*TriangleGive)(void *give_user, const void *bytes, size_t length);

typedef struct TriangleTextStyle {
  /* The name of a font that `add_font` got, or one of the machine such as "Arial" or "sans-serif". */
  const char *family;
  /* Pixels. */
  float size;
} TriangleTextStyle;

typedef struct TriangleTextSize {
  float width;
  /* Of the font: how far it reaches above and below its line. */
  float ascent;
  float descent;
} TriangleTextSize;

/*
 * Writes text. The library's own writes left to right, one letter for each character, which is not enough
 * for Arabic, Hindi and colorful emoji. A runtime can put the text of its system here.
 */
typedef struct TriangleText {
  uint32_t size;
  void *user;
  bool (*add_font)(void *user, const char *family, const void *bytes, size_t length);
  void (*remove_font)(void *user, const char *family);
  void (*measure)(void *user, const TriangleTextStyle *style, const char *text, size_t length, TriangleTextSize *result);
  /*
   * Adds how much of each pixel the text covers, 0 to 255, to an image with one byte per pixel. The text begins at
   * `x`, and `y` is its line. With `outline`, it is a line of that width in pixels around the letters.
   */
  void (*write)(void *user, const TriangleTextStyle *style, const char *text, size_t length, float x, float y,
                float outline, uint8_t *pixels, uint32_t width, uint32_t height);
} TriangleText;

typedef struct TriangleImage {
  uint32_t width;
  uint32_t height;
  /* RGBA, one byte each, not premultiplied, top row first. */
  uint8_t *pixels;
} TriangleImage;

typedef struct TriangleSound {
  uint32_t rate;
  uint32_t channels;
  /* Samples of each channel. */
  uint32_t length;
  /* The channels take turns. */
  float *samples;
} TriangleSound;

/*
 * Reads files that the library doesn't know, and is asked before it. The library reads PNG, JPEG, GIF and BMP, and
 * Ogg Vorbis, MP3, FLAC and WAV. False leaves a file to the library. Files are read on threads of the library, several
 * at the same time, so all three functions have to work from any thread. "reads" in runtime.json tells the exporter
 * which other formats games may have then.
 */
typedef struct TriangleDecoders {
  uint32_t size;
  void *user;
  bool (*image)(void *user, const void *bytes, size_t length, TriangleImage *image);
  bool (*sound)(void *user, const void *bytes, size_t length, TriangleSound *sound);
  /* Frees the pixels or samples. */
  void (*free)(void *user, void *memory);
} TriangleDecoders;

/* ------------------------------------------------------------------------------------------------- runtime */

typedef enum TriangleLevel {
  TRIANGLE_DEBUG = 0,
  TRIANGLE_INFO = 1,
  TRIANGLE_WARNING = 2,
  TRIANGLE_PROBLEM = 3,
  /* The game can't go on. The player should see it. */
  TRIANGLE_FATAL = 4
} TriangleLevel;

/* What a game runs on. The tables have to stay where they are until `triangle_close`. */
typedef struct TriangleRuntime {
  uint32_t size;
  /* TRIANGLE_NATIVE_VERSION */
  uint32_t version;
  void *user;
  const TriangleScripts *scripts;
  const TriangleGraphics *graphics;
  /* NULL for a game without a window. */
  const TriangleWindow *window;
  const TriangleFiles *files;
  /* NULL for the library's own. */
  const TriangleText *text;
  const TriangleDecoders *decoders;
  /* Finds a font of the machine for the library's own text, and gives its file. Can be NULL. */
  bool (*find_font)(void *user, const char *family, TriangleGive give, void *give_user);
  /* Can be NULL. */
  void (*log)(void *user, TriangleLevel level, const char *text);

  /* The window, in pixels, and how many of them make one of the system's units. */
  uint32_t width;
  uint32_t height;
  float pixel_ratio;
  bool fullscreen;
  /* Samples per second that `triangle_mix` makes. 0 for no sound. */
  uint32_t sound_rate;
  /* The languages that the player understands, best first, such as "de-DE,en". Can be NULL. */
  const char *languages;
  bool touch;
  bool reduced_motion;
} TriangleRuntime;

/* Reads the game's file and starts the game. NULL if that fails, and `triangle_error` says why. */
TRIANGLE_API TriangleGame *triangle_open(const TriangleRuntime *runtime);
TRIANGLE_API const char *triangle_error(void);

/* Milliseconds since some moment, for all times that a runtime gives. Any thread may ask. */
TRIANGLE_API double triangle_now(void);

/*
 * Runs one frame and draws it, for the moment `now`. Call it once for each picture that the screen shows. False
 * when the game has ended, or could not go on.
 */
TRIANGLE_API bool triangle_frame(TriangleGame *game, double now);

/*
 * Makes the next sound: `frames` samples for the left and the right side, which take turns. Call it from the thread
 * of the sound. `heard_at` is when the player hears the first of them, as well as the runtime knows.
 */
TRIANGLE_API void triangle_mix(TriangleGame *game, float *samples, uint32_t frames, double heard_at);

/* No other function may run with the game any more, also not `triangle_mix`. */
TRIANGLE_API void triangle_close(TriangleGame *game);

/* The title of the game and its size in pixels, from the game's file, to open a window before the game. */
typedef struct TriangleGameInfo {
  uint32_t size;
  uint32_t width;
  uint32_t height;
  char id[64];
  char title[256];
  char version[32];
  /* What the developer wants: whether the window begins as large as the screen, and whether a key may change that. */
  bool fullscreen;
  bool fullscreen_key;
} TriangleGameInfo;
TRIANGLE_API bool triangle_read_info(const TriangleFiles *files, TriangleGameInfo *info);

/*
 * Copies up to `size` bytes of a file of the game, and gives how many it has, or -1 if there is none. Besides the
 * project's own files, `triangle/icon.png` is the picture for the window, if there is one, and
 * `triangle/THIRD-PARTY-NOTICES.txt` the licenses, if the game is inside of the program.
 */
TRIANGLE_API int64_t triangle_read_file(const TriangleFiles *files, const char *path, void *bytes, size_t size);

/* -------------------------------------------------------------------------------------------------- events */

typedef enum TriangleEventKind {
  /* `width`, `height` and `pixel_ratio` as they are now. */
  TRIANGLE_EVENT_RESIZE = 1,
  /* `on` */
  TRIANGLE_EVENT_FULLSCREEN = 2,
  TRIANGLE_EVENT_FOCUS = 3,
  /* `on` is false while nobody can see the window. */
  TRIANGLE_EVENT_VISIBLE = 4,
  /* `code` and `on`. Those that repeat while a key is held are left out. */
  TRIANGLE_EVENT_KEY = 5,
  /* What the player has typed: `text`. */
  TRIANGLE_EVENT_TEXT = 6,
  /* A key while the player types, also one that repeats: `code`, and `shift` and `command`. */
  TRIANGLE_EVENT_EDIT = 7,
  /* `pointer`, `code` for what it is, `x` and `y` in pixels of the window, and `buttons`. */
  TRIANGLE_EVENT_POINTER = 8,
  /* The pointer is no longer over the window. */
  TRIANGLE_EVENT_POINTER_LEAVE = 9,
  /* `y` in pixels, more is down. */
  TRIANGLE_EVENT_WHEEL = 10,
  /* `gamepad` as it is now. `on` is false when it is gone. */
  TRIANGLE_EVENT_GAMEPAD = 11,
  /* `on` is whether there is a network. */
  TRIANGLE_EVENT_ONLINE = 12,
  /*
   * The answer to `open_file` or `save_file`. `on` is false if the player chose nothing, or if the file can't be read or
   * written. For one to open, `text` is its name without the folder, and `bytes` and `length` what is in it.
   */
  TRIANGLE_EVENT_FILE = 13
} TriangleEventKind;

enum {
  TRIANGLE_MOUSE = 0,
  TRIANGLE_TOUCH = 1,
  TRIANGLE_PEN = 2
};

/* Bits of `buttons`, as in a browser. */
enum {
  TRIANGLE_BUTTON_LEFT = 1,
  TRIANGLE_BUTTON_RIGHT = 2,
  TRIANGLE_BUTTON_MIDDLE = 4,
  TRIANGLE_BUTTON_BACK = 8,
  TRIANGLE_BUTTON_FORWARD = 16
};

/*
 * A gamepad with its buttons as browsers count them: 0 to 3 are the lower, right, left and upper one, 4 and 5 the
 * shoulders, 6 and 7 the triggers, 8 and 9 back and start, 10 and 11 the sticks, 12 to 15 up, down, left and right,
 * and 16 the one in the middle.
 */
typedef struct TriangleGamepad {
  uint32_t index;
  /* The name of it. */
  const char *name;
  /* 0 to 1. */
  float buttons[17];
  /* Left stick x and y, right stick x and y, -1 to 1. More is right and down. */
  float axes[4];
} TriangleGamepad;

typedef struct TriangleEvent {
  uint32_t size;
  uint32_t kind;
  /* When it happened. */
  double time;
  uint32_t width;
  uint32_t height;
  float pixel_ratio;
  bool on;
  bool shift;
  /* Ctrl, or Command on a Mac. */
  bool command;
  /* For a key, its place on the keyboard as USB numbers it, page 7. SDL calls these scancodes. */
  uint32_t code;
  uint32_t pointer;
  float x;
  float y;
  uint32_t buttons;
  const char *text;
  const TriangleGamepad *gamepad;
  const void *bytes;
  size_t length;
} TriangleEvent;

TRIANGLE_API void triangle_event(TriangleGame *game, const TriangleEvent *event);

/* -------------------------------------------------------------------------------------- ready-made parts */

/*
 * V8 from the file at `path`, which is the native library of ClearScript. NULL if it isn't there or has another
 * version, and `triangle_error` says so. It runs games at the speed of a browser.
 */
TRIANGLE_API const TriangleScripts *triangle_v8(const char *path);

/*
 * Files as they are on a computer: the game's at `game`, from the byte `offset` on, and saved ones in the folder
 * `saves`, which is made when it is needed. Free it with `triangle_free_files`.
 */
TRIANGLE_API const TriangleFiles *triangle_disk_files(const char *game, uint64_t offset, const char *saves);
TRIANGLE_API void triangle_free_files(const TriangleFiles *files);

/* -------------------------------------------------------------------------------- everything in one program */

/*
 * A program can have everything inside of itself, so that players get a single file. For that it has this mark once,
 * as something that the compiler doesn't work out by itself. The exporter then puts the game at the end of the program
 * and writes into the mark where it begins. Without a mark, the game is the file game.pack beside the program.
 *
 * Whoever builds the runtime can put its own files in there too, such as a library or a font:
 * `node packages/native/bundle.ts game.exe v8.dll icudtl.dat`. The program takes them out with `triangle_unpack`.
 *
 *   static const volatile TriangleInside inside = TRIANGLE_INSIDE;
 *
 *   parts = triangle_disk_files(triangle_program(), inside.parts, "");
 *   folder = triangle_unpack(parts, "where programs keep what they can make again");
 *   files = triangle_disk_files(triangle_program(), inside.game, saves);
 */
typedef struct TriangleInside {
  char mark[16];
  /* The bytes of the program where the game and the runtime's own files begin, or 0 for what isn't there. */
  uint64_t game;
  uint64_t parts;
} TriangleInside;
#define TRIANGLE_INSIDE {"triangle inside", 0, 0}

/* The path of the running program, or "" if the system doesn't tell. */
TRIANGLE_API const char *triangle_program(void);

/*
 * Systems load libraries only from files of their own, so this writes the runtime's files into a folder below
 * `cache`, and gives that folder. They stay there for the next start, and games with the same runtime share them. NULL
 * if that fails, and `triangle_error` says why. The text is good until the next call.
 */
TRIANGLE_API const char *triangle_unpack(const TriangleFiles *parts, const char *cache);

#ifdef __cplusplus
}
#endif

#endif
