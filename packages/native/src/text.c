/* Writes text with the fonts of the game and of the machine: one letter for each character, from left to right. */
#include "library.h"

#include <math.h>
#include <stdlib.h>
#include <string.h>

#define STBTT_STATIC
#define STB_TRUETYPE_IMPLEMENTATION
#include "stb_truetype.h"

/* Where letters are looked for that a font doesn't have. */
static const char *const FALLBACKS[] = {
    "sans-serif",       "Segoe UI Symbol",    "Microsoft YaHei", "Yu Gothic",   "Malgun Gothic",
    "Noto Sans CJK SC", "Noto Sans CJK JP",   "WenQuanYi Zen Hei", "DejaVu Sans", "Noto Sans Symbols2",
};
#define FALLBACK_COUNT (sizeof FALLBACKS / sizeof FALLBACKS[0])
#define MOST_NAMES 8

typedef struct Face {
  struct Face *next;
  char *name;
  /* Whether the game has brought it along. */
  bool is_own;
  /* NULL if the machine has no such font. */
  uint8_t *bytes;
  stbtt_fontinfo info;
} Face;

typedef struct Family {
  struct Family *next;
  /* As CSS has it. */
  char *text;
  Face *faces[MOST_NAMES];
  int count;
} Family;

struct Fonts {
  const TriangleRuntime *runtime;
  Face *faces;
  Family *families;
};

static char *copy_text(const char *text, size_t length) {
  char *copy = malloc(length + 1);
  if (copy == NULL) return NULL;
  memcpy(copy, text, length);
  copy[length] = 0;
  return copy;
}

Fonts *fonts_open(const TriangleRuntime *runtime) {
  Fonts *fonts = calloc(1, sizeof *fonts);
  if (fonts != NULL) fonts->runtime = runtime;
  return fonts;
}

static void free_families(Fonts *fonts) {
  for (Family *family = fonts->families, *next; family != NULL; family = next) {
    next = family->next;
    free(family->text);
    free(family);
  }
  fonts->families = NULL;
}

static void free_face(Face *face) {
  free(face->name);
  free(face->bytes);
  free(face);
}

void fonts_close(Fonts *fonts) {
  if (fonts == NULL) return;
  free_families(fonts);
  for (Face *face = fonts->faces, *next; face != NULL; face = next) {
    next = face->next;
    free_face(face);
  }
  free(fonts);
}

/* Takes a copy of the file. */
static void fill_face(void *user, const void *bytes, size_t length) {
  Face *face = user;
  if (face->bytes != NULL || length < 12) return;
  face->bytes = malloc(length);
  if (face->bytes == NULL) return;
  memcpy(face->bytes, bytes, length);
  int offset = stbtt_GetFontOffsetForIndex(face->bytes, 0);
  if (offset >= 0 && stbtt_InitFont(&face->info, face->bytes, offset) != 0) return;
  free(face->bytes);
  face->bytes = NULL;
}

static Face *add_face(Fonts *fonts, const char *name, size_t length, bool is_own) {
  Face *face = calloc(1, sizeof *face);
  if (face == NULL) return NULL;
  face->name = copy_text(name, length);
  if (face->name == NULL) {
    free(face);
    return NULL;
  }
  face->is_own = is_own;
  face->next = fonts->faces;
  fonts->faces = face;
  return face;
}

/* The font of a name. It can be one without a file. */
static Face *face_of(Fonts *fonts, const char *name, size_t length) {
  for (Face *face = fonts->faces; face != NULL; face = face->next)
    if (strlen(face->name) == length && memcmp(face->name, name, length) == 0) return face;
  Face *face = add_face(fonts, name, length, false);
  const TriangleRuntime *runtime = fonts->runtime;
  if (face != NULL && runtime->find_font != NULL) runtime->find_font(runtime->user, face->name, fill_face, face);
  return face;
}

static const Family *family_of(Fonts *fonts, const char *text) {
  for (Family *family = fonts->families; family != NULL; family = family->next)
    if (strcmp(family->text, text) == 0) return family;
  Family *family = calloc(1, sizeof *family);
  if (family == NULL) return NULL;
  family->text = copy_text(text, strlen(text));
  for (const char *at = text; *at != 0 && family->count < MOST_NAMES;) {
    size_t length = strcspn(at, ",");
    const char *name = at, *end = at + length;
    at = *end == 0 ? end : end + 1;
    while (name < end && strchr(" \"'", *name) != NULL) name++;
    while (end > name && strchr(" \"'", end[-1]) != NULL) end--;
    Face *face = end == name ? NULL : face_of(fonts, name, (size_t)(end - name));
    if (face != NULL && face->bytes != NULL) family->faces[family->count++] = face;
  }
  if (family->count == 0) {
    for (size_t i = 0; i < FALLBACK_COUNT && family->count == 0; i++) {
      Face *face = face_of(fonts, FALLBACKS[i], strlen(FALLBACKS[i]));
      if (face != NULL && face->bytes != NULL) family->faces[family->count++] = face;
    }
  }
  family->next = fonts->families;
  fonts->families = family;
  return family;
}

/* ---------------------------------------------------------------------------------------------- letters */

/* The next character of a text in UTF-8, which is moved on. */
static uint32_t next_letter(const uint8_t **text, const uint8_t *end) {
  const uint8_t *at = *text;
  uint32_t letter = *at++;
  int more = letter >= 0xf0 ? 3 : letter >= 0xe0 ? 2 : letter >= 0xc0 ? 1 : 0;
  if (more > 0) letter &= 0x3fu >> more;
  for (; more > 0 && at < end && (*at & 0xc0) == 0x80; more--) letter = letter << 6 | (*at++ & 0x3f);
  *text = at;
  return letter;
}

/* Characters that only tell how others are written. */
static bool is_silent(uint32_t letter) {
  return letter < 0x20 || (letter >= 0x7f && letter < 0xa0) || (letter >= 0x200b && letter <= 0x200f) || (letter >= 0xfe00 && letter <= 0xfe0f) || letter == 0xfeff;
}

typedef struct Pen {
  Fonts *fonts;
  const Family *family;
  float size;
  /* What was written last. */
  const Face *face;
  int glyph;
  float scale;
  double x;
} Pen;

/* Finds the font and the glyph of a character, and moves the pen to where it begins. */
static bool take_letter(Pen *pen, uint32_t letter) {
  if (is_silent(letter)) return false;
  const Face *face = NULL;
  int glyph = 0;
  const Family *family = pen->family;
  for (int i = 0; i < family->count && glyph == 0; i++) {
    face = family->faces[i];
    glyph = stbtt_FindGlyphIndex(&face->info, (int)letter);
  }
  for (size_t i = 0; i < FALLBACK_COUNT && glyph == 0 && letter > 0x7f; i++) {
    const Face *other = face_of(pen->fonts, FALLBACKS[i], strlen(FALLBACKS[i]));
    if (other == NULL || other->bytes == NULL) continue;
    glyph = stbtt_FindGlyphIndex(&other->info, (int)letter);
    if (glyph != 0) face = other;
  }
  /* The box for a letter that no font has. */
  if (glyph == 0) face = family->faces[0];
  float scale = stbtt_ScaleForMappingEmToPixels(&face->info, pen->size);
  if (pen->face == face && pen->glyph != 0) pen->x += stbtt_GetGlyphKernAdvance(&face->info, pen->glyph, glyph) * scale;
  pen->face = face;
  pen->glyph = glyph;
  pen->scale = scale;
  return true;
}

static void pass_letter(Pen *pen) {
  int advance = 0, bearing = 0;
  stbtt_GetGlyphHMetrics(&pen->face->info, pen->glyph, &advance, &bearing);
  pen->x += advance * pen->scale;
}

/* How far the font reaches above and below its line, in whole pixels as in browsers. */
static void read_height(const Face *face, float size, TriangleTextSize *result) {
  int ascent = 0, descent = 0, gap = 0, typo_ascent = 0, typo_descent = 0;
  const stbtt_fontinfo *info = &face->info;
  stbtt_GetFontVMetrics(info, &ascent, &descent, &gap);
  if (stbtt_GetFontVMetricsOS2(info, &typo_ascent, &typo_descent, &gap) != 0) {
    uint32_t table = stbtt__find_table(info->data, (stbtt_uint32)info->fontstart, "OS/2");
    bool uses_typo = (ttUSHORT(info->data + table + 62) & 128) != 0;
    if (uses_typo || (ascent == 0 && descent == 0)) ascent = typo_ascent, descent = typo_descent;
  }
  float scale = stbtt_ScaleForMappingEmToPixels(info, size);
  result->ascent = roundf(ascent * scale);
  result->descent = roundf(-descent * scale);
}

static bool add_font(void *user, const char *name, const void *bytes, size_t length) {
  Face *face = add_face(user, name, strlen(name), true);
  if (face == NULL) return false;
  fill_face(face, bytes, length);
  free_families(user);
  if (face->bytes != NULL) return true;
  library_text.remove_font(user, name);
  return false;
}

static void remove_font(void *user, const char *name) {
  Fonts *fonts = user;
  for (Face **at = &fonts->faces; *at != NULL; at = &(*at)->next) {
    Face *face = *at;
    if (!face->is_own || strcmp(face->name, name) != 0) continue;
    *at = face->next;
    free_face(face);
    break;
  }
  free_families(fonts);
}

static void measure(void *user, const TriangleTextStyle *style, const char *text, size_t length, TriangleTextSize *result) {
  *result = (TriangleTextSize){0};
  Pen pen = {.fonts = user, .family = family_of(user, style->family), .size = style->size};
  if (pen.family == NULL || pen.family->count == 0) return;
  const uint8_t *at = (const uint8_t *)text, *end = at + length;
  while (at < end)
    if (take_letter(&pen, next_letter(&at, end))) pass_letter(&pen);
  read_height(pen.family->faces[0], style->size, result);
  result->width = (float)pen.x;
}

/* ---------------------------------------------------------------------------------------------- writing */

typedef struct Picture {
  uint8_t *pixels;
  int width;
  int height;
} Picture;

static void cover(Picture *picture, int x, int y, uint32_t amount) {
  if (x < 0 || y < 0 || x >= picture->width || y >= picture->height) return;
  uint8_t *pixel = &picture->pixels[(size_t)y * (size_t)picture->width + (size_t)x];
  *pixel = (uint8_t)(*pixel + amount - (*pixel * amount + 127) / 255);
}

static void fill_glyph(Picture *picture, const Pen *pen, float y) {
  const stbtt_fontinfo *info = &pen->face->info;
  float left = floorf((float)pen->x), top = floorf(y);
  float shift_x = (float)pen->x - left, shift_y = y - top;
  int x0, y0, x1, y1;
  stbtt_GetGlyphBitmapBoxSubpixel(info, pen->glyph, pen->scale, pen->scale, shift_x, shift_y, &x0, &y0, &x1, &y1);
  int width = x1 - x0, height = y1 - y0;
  if (width <= 0 || height <= 0) return;
  uint8_t *mask = calloc((size_t)width, (size_t)height);
  if (mask == NULL) return;
  stbtt_MakeGlyphBitmapSubpixel(info, mask, width, height, width, pen->scale, pen->scale, shift_x, shift_y, pen->glyph);
  for (int row = 0; row < height; row++)
    for (int column = 0; column < width; column++)
      if (mask[row * width + column] != 0) cover(picture, (int)left + x0 + column, (int)top + y0 + row, mask[row * width + column]);
  free(mask);
}

/* How far each pixel around a letter is from its edge. */
typedef struct Distances {
  float *squares;
  int left;
  int top;
  int width;
  int height;
  float reach;
} Distances;

static void near_line(Distances *map, float ax, float ay, float bx, float by) {
  float reach = map->reach, dx = bx - ax, dy = by - ay, length = dx * dx + dy * dy;
  int x0 = (int)floorf(fminf(ax, bx) - reach), x1 = (int)ceilf(fmaxf(ax, bx) + reach);
  int y0 = (int)floorf(fminf(ay, by) - reach), y1 = (int)ceilf(fmaxf(ay, by) + reach);
  if (x0 < map->left) x0 = map->left;
  if (y0 < map->top) y0 = map->top;
  if (x1 > map->left + map->width) x1 = map->left + map->width;
  if (y1 > map->top + map->height) y1 = map->top + map->height;
  for (int y = y0; y < y1; y++) {
    float *row = map->squares + (size_t)(y - map->top) * (size_t)map->width - map->left;
    for (int x = x0; x < x1; x++) {
      float px = (float)x + 0.5f - ax, py = (float)y + 0.5f - ay;
      float along = length > 0 ? (px * dx + py * dy) / length : 0;
      along = along < 0 ? 0 : along > 1 ? 1 : along;
      float ox = px - along * dx, oy = py - along * dy, square = ox * ox + oy * oy;
      if (square < row[x]) row[x] = square;
    }
  }
}

static void outline_glyph(Picture *picture, const Pen *pen, float y, float width) {
  const stbtt_fontinfo *info = &pen->face->info;
  stbtt_vertex *points = NULL;
  int count = stbtt_GetGlyphShape(info, pen->glyph, &points);
  int x0, y0, x1, y1;
  stbtt_GetGlyphBitmapBoxSubpixel(info, pen->glyph, pen->scale, pen->scale, (float)pen->x, y, &x0, &y0, &x1, &y1);
  float reach = width / 2 + 1;
  int margin = (int)ceilf(reach);
  Distances map = {.left = x0 - margin, .top = y0 - margin, .width = x1 - x0 + 2 * margin, .height = y1 - y0 + 2 * margin, .reach = reach};
  size_t size = (size_t)map.width * (size_t)map.height;
  if (count > 0 && x1 > x0) map.squares = malloc(size * sizeof(float));
  if (map.squares != NULL) {
    for (size_t i = 0; i < size; i++) map.squares[i] = reach * reach;
    float s = pen->scale, left = (float)pen->x, ax = 0, ay = 0;
    for (int i = 0; i < count; i++) {
      const stbtt_vertex *point = &points[i];
      float bx = left + point->x * s, by = y - point->y * s;
      float cx = left + point->cx * s, cy = y - point->cy * s, ex = left + point->cx1 * s, ey = y - point->cy1 * s;
      if (point->type == STBTT_vline) near_line(&map, ax, ay, bx, by);
      if (point->type == STBTT_vcurve || point->type == STBTT_vcubic) {
        bool is_cubic = point->type == STBTT_vcubic;
        float span = hypotf(cx - ax, cy - ay) + (is_cubic ? hypotf(ex - cx, ey - cy) + hypotf(bx - ex, by - ey) : hypotf(bx - cx, by - cy));
        int steps = 2 + (int)(sqrtf(span) * 1.5f);
        float px = ax, py = ay;
        for (int k = 1; k <= steps; k++) {
          float t = (float)k / (float)steps, u = 1 - t, qx, qy;
          if (is_cubic) {
            qx = u * u * u * ax + 3 * u * u * t * cx + 3 * u * t * t * ex + t * t * t * bx;
            qy = u * u * u * ay + 3 * u * u * t * cy + 3 * u * t * t * ey + t * t * t * by;
          } else {
            qx = u * u * ax + 2 * u * t * cx + t * t * bx;
            qy = u * u * ay + 2 * u * t * cy + t * t * by;
          }
          near_line(&map, px, py, qx, qy);
          px = qx, py = qy;
        }
      }
      ax = bx, ay = by;
    }
    for (int row = 0; row < map.height; row++)
      for (int column = 0; column < map.width; column++) {
        float amount = width / 2 + 0.5f - sqrtf(map.squares[(size_t)row * (size_t)map.width + (size_t)column]);
        if (amount > 0) cover(picture, map.left + column, map.top + row, (uint32_t)(fminf(amount, 1) * 255 + 0.5f));
      }
    free(map.squares);
  }
  stbtt_FreeShape(info, points);
}

static void write_text(void *user, const TriangleTextStyle *style, const char *text, size_t length, float x, float y, float outline, uint8_t *pixels, uint32_t width,
                       uint32_t height) {
  Pen pen = {.fonts = user, .family = family_of(user, style->family), .size = style->size, .x = x};
  if (pen.family == NULL || pen.family->count == 0) return;
  Picture picture = {pixels, (int)width, (int)height};
  const uint8_t *at = (const uint8_t *)text, *end = at + length;
  while (at < end) {
    if (!take_letter(&pen, next_letter(&at, end))) continue;
    if (outline > 0) outline_glyph(&picture, &pen, y, outline);
    else fill_glyph(&picture, &pen, y);
    pass_letter(&pen);
  }
}

const TriangleText library_text = {sizeof(TriangleText), NULL, add_font, remove_font, measure, write_text};
