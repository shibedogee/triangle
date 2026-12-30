// Turns pixels into a WebP file that has exactly the same ones.
#include <webp/encode.h>
#include <emscripten/emscripten.h>

static WebPMemoryWriter writer;

// `pixels` are RGBA, 8 bits each. What is fully transparent may get another color, which nobody can see.
// Effort goes from 0 to 9. Returns the size of the file, or 0 if it can't be made.
EMSCRIPTEN_KEEPALIVE
size_t encode(const unsigned char *pixels, int width, int height, int effort) {
  WebPConfig config;
  WebPPicture picture;
  if (!WebPConfigInit(&config) || !WebPConfigLosslessPreset(&config, effort) || !WebPPictureInit(&picture)) return 0;
  picture.use_argb = 1;
  picture.width = width;
  picture.height = height;
  picture.writer = WebPMemoryWrite;
  picture.custom_ptr = &writer;
  WebPMemoryWriterClear(&writer);
  WebPMemoryWriterInit(&writer);
  int fine = WebPPictureImportRGBA(&picture, pixels, width * 4) && WebPEncode(&config, &picture);
  WebPPictureFree(&picture);
  return fine ? writer.size : 0;
}

EMSCRIPTEN_KEEPALIVE
const unsigned char *result(void) { return writer.mem; }
