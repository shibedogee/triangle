/*
 * The smallest runtime: no window, no graphics card and no loudspeaker, for tests. Its clock goes ahead by a frame
 * for each frame and doesn't wait, so the same game gives the same result each time.
 *
 *   gcc -std=c17 -D_GNU_SOURCE -DTRIANGLE_STATIC -O2 -ffp-contract=off -isystem <stb and dr_libs> -Wl,--wrap=triangle_now
 *     -o headless packages/native/tests/headless.c <all files of packages/native/src> -lm -ldl -lpthread
 *
 *   headless --game game.pack --v8 ClearScriptV8.linux-x64.so [--sound out.f32] [--events events.txt] [--rate 48000] [--seconds 60]
 *
 * Sounds go into a file, with a number for the left and one for the right side again and again. Each line of the events is
 * `<seconds> <kind> <on> <code> <x> <y> <buttons> <pointer> <shift> <command> <text>`, with the numbers of
 * `TriangleEventKind`. For a gamepad, `code` is a button that is down, and `x` and `y` are the left stick.
 */
#include "../include/triangle_native.h"

#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>

#define MOST_FRAMES 3200
#define FRAMES_PER_SECOND 60

static double now = 1000;
/* In the place of the library's own. */
double __wrap_triangle_now(void);
double __wrap_triangle_now(void) { return now; }

static uint32_t last;
static void describe(void *user, TriangleGraphicsInfo *info) {
  (void)user;
  info->shaders = TRIANGLE_WGSL;
  info->largest_texture = 8192;
  info->uniform_step = 256;
}
static void resize(void *user, uint32_t width, uint32_t height) { (void)user, (void)width, (void)height; }
static uint32_t create_texture(void *user, const TriangleTextureDef *texture) { return (void)user, (void)texture, ++last; }
static uint32_t create_program(void *user, const TriangleProgramDef *program, char *error, size_t size) { return (void)user, (void)program, (void)error, (void)size, ++last; }
static void destroy(void *user, uint32_t number) { (void)user, (void)number; }
static bool draw(void *user, const TriangleFrame *frame) { return (void)user, (void)frame, true; }
static bool read_texture(void *user, uint32_t texture, uint32_t width, uint32_t height, void *pixels) {
  (void)user, (void)texture;
  memset(pixels, 0, (size_t)width * height * 4);
  return true;
}

static bool is_over;
static void close_window(void *user) { (void)user, is_over = true; }
static void set_typing(void *user, bool on, const TriangleRect *place) { (void)user, printf("typing %d at %g %g\n", on, on ? place->x : 0, on ? place->y : 0); }
static bool copy_text(void *user, const char *text) { return (void)user, printf("copied %s\n", text), true; }
static void set_cursor(void *user, const char *name) { (void)user, printf("cursor %s\n", name); }
static void rumble(void *user, int32_t gamepad, float low, float high, float seconds) { (void)user, printf("rumble %d %g %g %g\n", gamepad, low, high, seconds); }
static void on_log(void *user, TriangleLevel level, const char *text) { (void)user, fprintf(stderr, "%d %s\n", level, text); }

static const char *option(int count, char **values, const char *name, const char *otherwise) {
  for (int i = 1; i + 1 < count; i++) {
    if (strcmp(values[i], name) == 0) return values[i + 1];
  }
  return otherwise;
}

static FILE *events;
static char line[1024];
static bool has_line;

static void next_line(void) { has_line = events != NULL && fgets(line, sizeof line, events) != NULL; }

/* Sends all events that are due. */
static void send_events(TriangleGame *game, double seconds) {
  for (; has_line; next_line()) {
    double when = 0;
    int on = 0, shift = 0, command = 0, end = 0;
    TriangleEvent event = {.size = sizeof event, .time = now, .width = 640, .height = 360, .pixel_ratio = 1};
    if (sscanf(line, "%lf %u %d %u %f %f %u %u %d %d %n", &when, &event.kind, &on, &event.code, &event.x, &event.y, &event.buttons, &event.pointer, &shift, &command, &end) < 10) continue;
    if (when > seconds) return;
    char *text = line + end;
    text[strcspn(text, "\n")] = 0;
    event.on = on, event.shift = shift, event.command = command, event.text = text;
    TriangleGamepad gamepad = {.index = 0, .name = "Test"};
    if (event.kind == TRIANGLE_EVENT_GAMEPAD) {
      if (event.code < 17) gamepad.buttons[event.code] = 1;
      gamepad.axes[0] = event.x, gamepad.axes[1] = event.y;
      event.gamepad = &gamepad;
    }
    triangle_event(game, &event);
  }
}

int main(int count, char **values) {
  const char *home = getenv("XDG_DATA_HOME");
  char saves[2048];
  snprintf(saves, sizeof saves, "%s/triangle-test/saves", home != NULL ? home : ".");
  uint32_t rate = (uint32_t)atoi(option(count, values, "--rate", "48000"));
  if (rate < 8000 || rate > MOST_FRAMES * FRAMES_PER_SECOND) return 2;
  const TriangleFiles *files = triangle_disk_files(option(count, values, "--game", "game.pack"), 0, saves);
  const TriangleScripts *scripts = files == NULL ? NULL : triangle_v8(option(count, values, "--v8", "ClearScriptV8.linux-x64.so"));
  if (scripts == NULL) return fprintf(stderr, "%s\n", triangle_error()), 1;
  static const TriangleGraphics graphics = {.size = sizeof graphics, .describe = describe, .resize = resize, .create_texture = create_texture, .destroy_texture = destroy,
                                            .create_program = create_program, .destroy_program = destroy, .draw = draw, .read_texture = read_texture};
  static const TriangleWindow window = {.size = sizeof window, .close = close_window, .set_typing = set_typing, .copy_text = copy_text, .set_cursor = set_cursor, .rumble = rumble};
  TriangleRuntime runtime = {.size = sizeof runtime, .version = TRIANGLE_NATIVE_VERSION, .scripts = scripts, .graphics = &graphics, .window = &window, .files = files,
                             .log = on_log, .width = 640, .height = 360, .pixel_ratio = 1, .sound_rate = rate, .languages = "en"};
  TriangleGame *game = triangle_open(&runtime);
  if (game == NULL) return fprintf(stderr, "%s\n", triangle_error()), 1;
  const char *sound = option(count, values, "--sound", NULL), *wanted = option(count, values, "--events", NULL);
  FILE *samples = sound == NULL ? NULL : fopen(sound, "wb");
  events = wanted == NULL ? NULL : fopen(wanted, "r");
  next_line();
  int most = atoi(option(count, values, "--seconds", "60")) * FRAMES_PER_SECOND;
  for (int frame = 0; frame < most && !is_over; frame++) {
    send_events(game, frame / (double)FRAMES_PER_SECOND);
    if (!triangle_frame(game, now)) break;
    static float mixed[MOST_FRAMES * 2];
    triangle_mix(game, mixed, rate / FRAMES_PER_SECOND, now + 20);
    if (samples != NULL) fwrite(mixed, 2 * sizeof(float), rate / FRAMES_PER_SECOND, samples);
    now += 1000.0 / FRAMES_PER_SECOND;
    /* Pictures and sounds are read on other threads, which need some time that is real. */
    nanosleep(&(struct timespec){.tv_nsec = 200000}, NULL);
  }
  if (samples != NULL) fclose(samples);
  triangle_close(game);
  triangle_free_files(files);
  return is_over ? 0 : 2;
}
