// Turns samples into an Ogg Vorbis file, with a fixed quality.
#include <math.h>
#include <stdlib.h>
#include <string.h>
#include <vorbis/vorbisenc.h>
#include <emscripten/emscripten.h>

enum { BLOCK = 4096 };

static unsigned char *output;
static size_t length, room;

static int append(const ogg_page *page) {
  size_t more = (size_t)(page->header_len + page->body_len);
  if (length + more > room) {
    size_t wanted = (length + more) * 2;
    unsigned char *larger = realloc(output, wanted);
    if (larger == NULL) return 0;
    output = larger;
    room = wanted;
  }
  memcpy(output + length, page->header, (size_t)page->header_len);
  memcpy(output + length + page->header_len, page->body, (size_t)page->body_len);
  length += more;
  return 1;
}

// `samples` has all of the first channel, then all of the next one. Quality goes from -0.1 to 1.
// Returns the size of the file, or 0 if it can't be made.
EMSCRIPTEN_KEEPALIVE
size_t encode(const float *samples, int channels, int count, int rate, float quality) {
  vorbis_info info;
  vorbis_comment comment;
  vorbis_dsp_state state;
  vorbis_block block;
  ogg_stream_state stream;
  ogg_packet packet, comments, codes;
  ogg_page page;
  int fine = 1;

  length = 0;
  vorbis_info_init(&info);
  if (vorbis_encode_init_vbr(&info, channels, rate, quality) != 0) {
    vorbis_info_clear(&info);
    return 0;
  }
  vorbis_comment_init(&comment);
  vorbis_analysis_init(&state, &info);
  vorbis_block_init(&state, &block);
  // The number only tells streams in one file apart. Always the same one gives always the same file.
  ogg_stream_init(&stream, 1);
  vorbis_analysis_headerout(&state, &comment, &packet, &comments, &codes);
  ogg_stream_packetin(&stream, &packet);
  ogg_stream_packetin(&stream, &comments);
  ogg_stream_packetin(&stream, &codes);
  while (ogg_stream_flush(&stream, &page) != 0) fine &= append(&page);

  for (int at = 0, ended = 0; !ended && fine;) {
    int part = count - at < BLOCK ? count - at : BLOCK;
    if (part > 0) {
      float **buffer = vorbis_analysis_buffer(&state, part);
      for (int channel = 0; channel < channels; channel++) {
        memcpy(buffer[channel], samples + (size_t)channel * (size_t)count + at, (size_t)part * sizeof(float));
      }
    }
    // 0 samples say that this was all.
    vorbis_analysis_wrote(&state, part);
    at += part;
    while (vorbis_analysis_blockout(&state, &block) == 1) {
      vorbis_analysis(&block, NULL);
      vorbis_bitrate_addblock(&block);
      while (vorbis_bitrate_flushpacket(&state, &packet) != 0) {
        ogg_stream_packetin(&stream, &packet);
        while (!ended && ogg_stream_pageout(&stream, &page) != 0) {
          fine &= append(&page);
          ended = ogg_page_eos(&page);
        }
      }
    }
    if (part == 0) break;
  }
  while (ogg_stream_flush(&stream, &page) != 0) fine &= append(&page);

  ogg_stream_clear(&stream);
  vorbis_block_clear(&block);
  vorbis_dsp_clear(&state);
  vorbis_comment_clear(&comment);
  vorbis_info_clear(&info);
  return fine ? length : 0;
}

EMSCRIPTEN_KEEPALIVE
const unsigned char *result(void) { return output; }
