/* Reads images and sounds on threads of its own, so that loading doesn't stop the game. */
#include "library.h"

#include <math.h>
#include <stdlib.h>
#include <string.h>

#define STBI_NO_STDIO
#define STBI_NO_HDR
#define STBI_NO_LINEAR
#define STBI_NO_PIC
#define STBI_NO_PNM
#define STBI_NO_PSD
#define STBI_NO_TGA
#define STBI_MAX_DIMENSIONS 32768
#define STB_IMAGE_STATIC
#define STB_IMAGE_IMPLEMENTATION
#define DR_WAV_NO_STDIO
#define DR_WAV_IMPLEMENTATION
#define DR_MP3_NO_STDIO
#define DR_MP3_IMPLEMENTATION
#define DR_FLAC_NO_STDIO
#define DR_FLAC_IMPLEMENTATION
#define STB_VORBIS_NO_STDIO
#define STB_VORBIS_NO_PUSHDATA_API
#if defined(__GNUC__)
#pragma GCC diagnostic push
#pragma GCC diagnostic ignored "-Wall"
#pragma GCC diagnostic ignored "-Wextra"
#pragma GCC diagnostic ignored "-Wunused-value"
#endif
#include "dr_flac.h"
#include "dr_mp3.h"
#include "dr_wav.h"
#include "stb_image.h"
#include "stb_vorbis.c"
#undef L
#undef C
#undef R
#if defined(__GNUC__)
#pragma GCC diagnostic pop
#endif

#define MOST_THREADS 4
/* Of a sound: more than a day. */
#define LONGEST UINT64_C(0xffffffff)

typedef struct Job {
  struct Job *next;
  uint32_t number;
  bool is_sound;
  bool is_done;
  const void *bytes;
  size_t length;
  Decoded result;
} Job;

struct Decoder {
  const TriangleDecoders *extra;
  uint32_t rate;
  Lock lock;
  Signal work;
  /* Those that wait and are being worked on, oldest first. */
  Job *jobs;
  Job *waiting;
  uint32_t last_number;
  bool closing;
  Thread threads[MOST_THREADS];
  int thread_count;
};

/* ------------------------------------------------------------------------------------------------ images */

static void decode_image(const Decoder *decoder, const Job *job, Decoded *result) {
  const TriangleDecoders *extra = decoder->extra;
  TriangleImage image = {0};
  if (extra != NULL && extra->image != NULL && extra->image(extra->user, job->bytes, job->length, &image)) {
    size_t size = (size_t)image.width * image.height * 4;
    result->pixels = malloc(size);
    if (result->pixels != NULL) memcpy(result->pixels, image.pixels, size);
    extra->free(extra->user, image.pixels);
    result->width = image.width;
    result->height = image.height;
  } else {
    int width = 0, height = 0, channels = 0;
    if (job->length <= INT32_MAX) result->pixels = stbi_load_from_memory(job->bytes, (int)job->length, &width, &height, &channels, 4);
    result->width = (uint32_t)width;
    result->height = (uint32_t)height;
  }
  if (result->pixels == NULL) result->error = "it is not an image that a native game can read (PNG, JPEG, GIF and BMP)";
}

/* ------------------------------------------------------------------------------------------------ sounds */

/* The samples as they are in the file, whose channels take turns. */
typedef struct Raw {
  uint32_t rate;
  uint32_t channels;
  uint64_t length;
  float *samples;
} Raw;

static bool read_vorbis(const void *bytes, size_t length, Raw *raw) {
  if (length > INT32_MAX) return false;
  int error = 0;
  stb_vorbis *file = stb_vorbis_open_memory(bytes, (int)length, &error, NULL);
  if (file == NULL) return false;
  stb_vorbis_info info = stb_vorbis_get_info(file);
  raw->rate = info.sample_rate;
  raw->channels = (uint32_t)info.channels;
  raw->length = stb_vorbis_stream_length_in_samples(file);
  raw->samples = raw->length > LONGEST ? NULL : malloc((size_t)raw->length * raw->channels * sizeof(float));
  if (raw->samples != NULL) {
    uint64_t at = 0;
    while (at < raw->length) {
      uint64_t left = (raw->length - at) * raw->channels;
      int got = stb_vorbis_get_samples_float_interleaved(file, info.channels, raw->samples + at * raw->channels, left > 1 << 20 ? 1 << 20 : (int)left);
      if (got <= 0) break;
      at += (uint64_t)got;
    }
    raw->length = at;
  }
  stb_vorbis_close(file);
  return raw->samples != NULL;
}

static bool read_raw(const uint8_t *bytes, size_t length, Raw *raw) {
  unsigned int channels = 0, rate = 0;
  if (length > 4 && memcmp(bytes, "OggS", 4) == 0) return read_vorbis(bytes, length, raw);
  if (length > 4 && memcmp(bytes, "fLaC", 4) == 0) {
    drflac_uint64 count = 0;
    raw->samples = drflac_open_memory_and_read_pcm_frames_f32(bytes, length, &channels, &rate, &count, NULL);
    raw->length = count;
  } else if (length > 12 && (memcmp(bytes, "RIFF", 4) == 0 || memcmp(bytes, "RF64", 4) == 0 || memcmp(bytes, "FORM", 4) == 0)) {
    drwav_uint64 count = 0;
    raw->samples = drwav_open_memory_and_read_pcm_frames_f32(bytes, length, &channels, &rate, &count, NULL);
    raw->length = count;
  } else {
    drmp3_config config = {0};
    drmp3_uint64 count = 0;
    raw->samples = drmp3_open_memory_and_read_pcm_frames_f32(bytes, length, &config, &count, NULL);
    channels = config.channels;
    rate = config.sampleRate;
    raw->length = count;
  }
  raw->channels = channels;
  raw->rate = rate;
  return raw->samples != NULL;
}

/* Samples on each side that a new one is made of. */
#define REACH 32
#define PHASES 512

static double window_at(double x) { return 0.42 + 0.5 * cos(M_PI * x) + 0.08 * cos(2 * M_PI * x); }

/* Brings one channel to another rate, with a windowed sinc as browsers do. */
static void resample(const float *from, uint64_t length, uint32_t step, double ratio, float *to, uint32_t count) {
  double cut = ratio > 1 ? 1 / ratio : 1;
  /* The kernel at each phase between two samples, with one more for reading between phases. */
  static const int width = 2 * REACH;
  float *table = malloc((PHASES + 1) * (size_t)width * sizeof(float));
  if (table == NULL) {
    memset(to, 0, count * sizeof(float));
    return;
  }
  /* A lower rate leaves out what it can't have, for which the kernel would have to be wider. */
  for (int phase = 0; phase <= PHASES; phase++) {
    double sum = 0;
    float *row = table + phase * width;
    for (int i = 0; i < width; i++) {
      double x = i - REACH + 1 - (double)phase / PHASES;
      double angle = M_PI * x * cut;
      double value = (fabs(angle) < 1e-9 ? 1 : sin(angle) / angle) * (fabs(x) >= REACH ? 0 : window_at(x / REACH));
      row[i] = (float)value;
      sum += value;
    }
    for (int i = 0; i < width; i++) row[i] = (float)(row[i] / sum);
  }
  for (uint32_t i = 0; i < count; i++) {
    double place = i * ratio;
    int64_t whole = (int64_t)place;
    double phase = (place - (double)whole) * PHASES;
    int row = (int)phase;
    float between = (float)(phase - row);
    const float *a = table + row * width, *b = a + width;
    float sum = 0;
    int64_t first = whole - REACH + 1;
    if (first >= 0 && first + width <= (int64_t)length) {
      const float *source = from + (uint64_t)first * step;
      for (int k = 0; k < width; k++) sum += source[(uint32_t)k * step] * (a[k] + (b[k] - a[k]) * between);
    } else {
      for (int k = 0; k < width; k++) {
        int64_t at = first + k;
        if (at >= 0 && at < (int64_t)length) sum += from[(uint64_t)at * step] * (a[k] + (b[k] - a[k]) * between);
      }
    }
    to[i] = sum;
  }
  free(table);
}

static void decode_sound(const Decoder *decoder, const Job *job, Decoded *result) {
  const TriangleDecoders *extra = decoder->extra;
  Raw raw = {0};
  TriangleSound given = {0};
  bool is_extra = extra != NULL && extra->sound != NULL && extra->sound(extra->user, job->bytes, job->length, &given);
  if (is_extra) raw = (Raw){given.rate, given.channels, given.length, given.samples};
  bool is_there = (is_extra || read_raw(job->bytes, job->length, &raw)) && raw.samples != NULL && raw.channels > 0 && raw.rate > 0;
  if (is_there) {
    /* What has more than two sides keeps its first two. */
    Sound *sound = &result->sound;
    double ratio = (double)raw.rate / decoder->rate;
    double length = raw.rate == decoder->rate ? (double)raw.length : ceil((double)raw.length / ratio);
    sound->channels = raw.channels > 1 ? 2 : 1;
    sound->length = length > (double)(LONGEST / 2) ? 0 : (uint32_t)length;
    sound->samples = sound->length == 0 ? NULL : malloc((size_t)sound->length * sound->channels * sizeof(float));
    for (uint32_t channel = 0; sound->samples != NULL && channel < sound->channels; channel++) {
      float *to = sound->samples + (size_t)channel * sound->length;
      if (raw.rate == decoder->rate) {
        for (uint32_t i = 0; i < sound->length; i++) to[i] = raw.samples[(size_t)i * raw.channels + channel];
      } else {
        resample(raw.samples + channel, raw.length, raw.channels, ratio, to, sound->length);
      }
    }
  }
  if (is_extra) extra->free(extra->user, given.samples);
  else free(raw.samples);
  if (result->sound.samples == NULL) result->error = "it is not a sound that a native game can read (Ogg Vorbis, MP3, FLAC and WAV)";
}

/* -------------------------------------------------------------------------------------------------- jobs */

static void work(void *user) {
  Decoder *decoder = user;
  lock_take(&decoder->lock);
  while (!decoder->closing) {
    Job *job = decoder->waiting;
    if (job == NULL) {
      signal_wait(&decoder->work, &decoder->lock, -1);
      continue;
    }
    decoder->waiting = job->next;
    lock_give(&decoder->lock);
    Decoded result = {0};
    if (job->is_sound) decode_sound(decoder, job, &result);
    else decode_image(decoder, job, &result);
    lock_take(&decoder->lock);
    job->result = result;
    job->is_done = true;
  }
  lock_give(&decoder->lock);
}

Decoder *decoder_open(const TriangleDecoders *extra, uint32_t rate) {
  Decoder *decoder = calloc(1, sizeof *decoder);
  if (decoder == NULL) return NULL;
  decoder->extra = extra;
  decoder->rate = rate;
  lock_open(&decoder->lock);
  signal_open(&decoder->work);
  int most = machine_threads() - 1;
  if (most > MOST_THREADS) most = MOST_THREADS;
  if (most < 1) most = 1;
  while (decoder->thread_count < most && thread_open(&decoder->threads[decoder->thread_count], work, decoder)) decoder->thread_count++;
  if (decoder->thread_count > 0) return decoder;
  decoder_close(decoder);
  return NULL;
}

static void free_result(Decoded *result) {
  free(result->pixels);
  free(result->sound.samples);
}

void decoder_close(Decoder *decoder) {
  if (decoder == NULL) return;
  lock_take(&decoder->lock);
  decoder->closing = true;
  signal_all(&decoder->work);
  lock_give(&decoder->lock);
  for (int i = 0; i < decoder->thread_count; i++) thread_join(decoder->threads[i]);
  for (Job *job = decoder->jobs, *next; job != NULL; job = next) {
    next = job->next;
    free_result(&job->result);
    free(job);
  }
  signal_close(&decoder->work);
  lock_close(&decoder->lock);
  free(decoder);
}

uint32_t decoder_start(Decoder *decoder, bool is_sound, const void *bytes, size_t length) {
  Job *job = calloc(1, sizeof *job);
  if (job == NULL) return 0;
  job->is_sound = is_sound;
  job->bytes = bytes;
  job->length = length;
  lock_take(&decoder->lock);
  uint32_t number = job->number = ++decoder->last_number;
  Job **end = &decoder->jobs;
  while (*end != NULL) end = &(*end)->next;
  *end = job;
  if (decoder->waiting == NULL) decoder->waiting = job;
  signal_one(&decoder->work);
  lock_give(&decoder->lock);
  return number;
}

bool decoder_take(Decoder *decoder, uint32_t number, Decoded *result) {
  bool is_done = false;
  lock_take(&decoder->lock);
  for (Job **at = &decoder->jobs; *at != NULL; at = &(*at)->next) {
    Job *job = *at;
    if (job->number != number) continue;
    if (job->is_done) {
      is_done = true;
      *result = job->result;
      *at = job->next;
      free(job);
    }
    break;
  }
  lock_give(&decoder->lock);
  return is_done;
}

bool unpack_bytes(const void *packed, size_t length, void *bytes, size_t size) {
  return length <= INT32_MAX && size <= INT32_MAX && stbi_zlib_decode_buffer(bytes, (int)size, packed, (int)length) == (int)size;
}
