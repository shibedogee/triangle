/* Plays the game's mixer on the loudspeaker that the system uses, also when the player changes it. License: MIT-0 */
#include "runtime.h"

#define CHUNK 512

static SDL_AudioStream *stream;
static SDL_AtomicInt is_playing;
static TriangleGame *playing;
static uint32_t rate;
/* What the device keeps before the player hears it. */
static int device_frames;

static void SDLCALL more_sound(void *user, SDL_AudioStream *to, int needed, int total) {
  (void)user, (void)total;
  static float samples[CHUNK * 2];
  double queued = SDL_GetAudioStreamQueued(to) / (double)sizeof(float[2]);
  double heard_at = triangle_now() + (queued + device_frames) * 1000 / rate;
  for (int frames = needed / (int)sizeof(float[2]); frames > 0; frames -= CHUNK) {
    int count = frames < CHUNK ? frames : CHUNK;
    if (SDL_GetAtomicInt(&is_playing)) triangle_mix(playing, samples, (uint32_t)count, heard_at);
    else SDL_memset(samples, 0, sizeof samples);
    SDL_PutAudioStreamData(to, samples, count * (int)sizeof(float[2]));
    heard_at += count * 1000.0 / rate;
  }
}

static bool open_device(void) {
  if (!SDL_InitSubSystem(SDL_INIT_AUDIO)) return false;
  SDL_AudioSpec device = {0};
  rate = 48000;
  if (SDL_GetAudioDeviceFormat(SDL_AUDIO_DEVICE_DEFAULT_PLAYBACK, &device, NULL) && device.freq >= 22050 && device.freq <= 192000) rate = (uint32_t)device.freq;
  SDL_AudioSpec wanted = {.format = SDL_AUDIO_F32, .channels = 2, .freq = (int)rate};
  stream = SDL_OpenAudioDeviceStream(SDL_AUDIO_DEVICE_DEFAULT_PLAYBACK, &wanted, more_sound, NULL);
  if (stream == NULL) {
    SDL_QuitSubSystem(SDL_INIT_AUDIO);
    return false;
  }
  SDL_GetAudioDeviceFormat(SDL_GetAudioStreamDevice(stream), &device, &device_frames);
  if (device.freq > 0) device_frames = (int)((Sint64)device_frames * rate / device.freq);
  return true;
}

uint32_t sound_open(void) {
  /* Short enough for games, and long enough for a busy computer. */
  SDL_SetHint(SDL_HINT_AUDIO_DEVICE_SAMPLE_FRAMES, "512");
  if (open_device()) return rate;
  write_line(TRIANGLE_WARNING, SDL_GetError());
  /* Without a loudspeaker, music still goes on in time, for games that wait for it. */
  SDL_SetHint(SDL_HINT_AUDIO_DRIVER, "dummy");
  return open_device() ? rate : 0;
}

void sound_start(TriangleGame *game) {
  if (stream == NULL) return;
  playing = game;
  SDL_SetAtomicInt(&is_playing, 1);
  SDL_ResumeAudioStreamDevice(stream);
}

void sound_close(void) {
  if (stream == NULL) return;
  /* It comes back when `more_sound` isn't running any more. */
  SDL_DestroyAudioStream(stream);
  stream = NULL;
}
