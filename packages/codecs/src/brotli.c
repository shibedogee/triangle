// Packs a file with Brotli, as web servers send it.
#include <stdlib.h>
#include <brotli/encode.h>
#include <emscripten/emscripten.h>

static unsigned char *output;

// Quality goes from 0 to 11. `isText` helps with UTF-8. Returns the size, or 0 if it can't be made.
EMSCRIPTEN_KEEPALIVE
size_t encode(const unsigned char *data, size_t size, int quality, int isText) {
  size_t length = BrotliEncoderMaxCompressedSize(size);
  free(output);
  output = malloc(length);
  if (output == NULL) return 0;
  BrotliEncoderMode mode = isText ? BROTLI_MODE_TEXT : BROTLI_MODE_GENERIC;
  return BrotliEncoderCompress(quality, BROTLI_MAX_WINDOW_BITS, mode, size, data, &length, output) ? length : 0;
}

EMSCRIPTEN_KEEPALIVE
const unsigned char *result(void) { return output; }
