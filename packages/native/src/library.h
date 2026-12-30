/* What the parts of the library share. */
#ifndef TRIANGLE_LIBRARY_H
#define TRIANGLE_LIBRARY_H

#include "../include/triangle_native.h"
#include "machine.h"

/* Keeps a message for `triangle_error`. */
void set_error(const char *format, ...)
#if defined(__GNUC__)
    __attribute__((format(printf, 1, 2)))
#endif
    ;

static inline TriangleValue number_value(double number) {
  return (TriangleValue){.kind = TRIANGLE_NUMBER, .as.number = number};
}

/* ------------------------------------------------------------------------------ the game's file: pack.c */

typedef struct Pack Pack;

/* Reads the list of files. NULL if the file isn't a game, with an error. */
Pack *pack_open(const TriangleFiles *files, TriangleGameInfo *info);
void pack_close(Pack *pack);
/* Bytes of a file in it, or -1. */
int64_t pack_size(const Pack *pack, const char *path, size_t length);
/* The first `size` bytes of a file. */
bool pack_read(const Pack *pack, const char *path, size_t length, void *bytes, size_t size);
/* The path of the file with this number, which has no zero at its end. NULL after the last one. */
const char *pack_path(const Pack *pack, uint32_t index, size_t *length);

/* ----------------------------------------------------------------------------- images and sounds: decode.c */

typedef struct Decoder Decoder;

/* `rate` is what sounds are brought to. */
Decoder *decoder_open(const TriangleDecoders *extra, uint32_t rate);
void decoder_close(Decoder *decoder);

/* Decodes on another thread. The bytes have to stay where they are until it is done. Gives a number for the job. */
uint32_t decoder_start(Decoder *decoder, bool is_sound, const void *bytes, size_t length);

/* A sound with one or two channels, one after the other. */
typedef struct Sound {
  uint32_t channels;
  uint32_t length;
  float *samples;
} Sound;

typedef struct Decoded {
  /* NULL if it worked. */
  const char *error;
  /* Of an image. Memory from `malloc`. */
  uint32_t width;
  uint32_t height;
  uint8_t *pixels;
  Sound sound;
} Decoded;

/* False while it isn't done. Afterwards the job is gone, and what it made belongs to the caller. */
bool decoder_take(Decoder *decoder, uint32_t job, Decoded *result);

/* Unpacks what zlib has packed, if it is `size` bytes then. */
bool unpack_bytes(const void *packed, size_t length, void *bytes, size_t size);

/* ------------------------------------------------------------------------------------------------ text.c */

typedef struct Fonts Fonts;

Fonts *fonts_open(const TriangleRuntime *runtime);
void fonts_close(Fonts *fonts);
/* `user` is the Fonts. */
extern const TriangleText library_text;

#endif
