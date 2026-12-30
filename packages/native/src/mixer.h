/*
 * The mixer: a graph of parts like that of Web Audio, worked out in blocks of 128 samples. The game's thread sends
 * commands, and the thread of the sound carries them out before its next block. Neither waits for the other.
 */
#ifndef TRIANGLE_MIXER_H
#define TRIANGLE_MIXER_H

#include "library.h"

#define MIXER_BLOCK 128

typedef struct Mixer Mixer;

/* What a command is about. The numbers are also in packages/engine/src/native/sound.ts. */
typedef enum MixerPart {
  PART_GAIN = 1,
  PART_SOURCE = 2,
  PART_PAN = 3,
  PART_METER = 4,
  PART_EFFECTS = 5
} MixerPart;

/* What a part takes from the two sides of its sound. */
typedef enum MixerSides {
  /* As it comes. A meter hears the middle of the two. */
  SIDES_ANY = 0,
  /* Sound with one channel counts as one with two that are the same. */
  SIDES_BOTH = 1,
  /* For a meter. */
  SIDES_LEFT = 2,
  SIDES_RIGHT = 3
} MixerSides;

typedef enum MixerAction {
  /* Makes a part. `number` is what later commands call it, `a` a MixerPart, `b` its MixerSides, `x` its gain, pan or speed. */
  ACTION_MAKE = 1,
  ACTION_FREE = 2,
  /* From `number` to `a`, whose input is `b`. The part 0 is the loudspeaker. */
  ACTION_CONNECT = 3,
  ACTION_DISCONNECT = 4,
  /* The gain, pan or speed is `x` from the moment `y` on. */
  ACTION_SET = 5,
  /* It goes there in a straight line until then. */
  ACTION_RAMP = 6,
  /* Forgets what was said for the moment `y` and later. */
  ACTION_CANCEL = 7,
  /* A source plays the sound `a` from the moment `x` on, beginning at the second `y`. `b` is whether it repeats. */
  ACTION_START = 8,
  /* What it repeats: from `x` to `y`, in seconds. */
  ACTION_LOOP = 9,
  ACTION_STOP = 10,
  /* The sound stands still, or goes on. */
  ACTION_SUSPEND = 11,
  ACTION_RESUME = 12,
  /* From the moment `y` on, it goes towards `x`, ever slower. `z` is how many seconds two thirds of the way take. */
  ACTION_TARGET = 13
} MixerAction;

Mixer *mixer_open(uint32_t rate);
void mixer_close(Mixer *mixer);

/* ------------------------------------------------------------------------------- for the game's thread */

/* Gives a number for the sound, which belongs to the mixer from now on. */
uint32_t mixer_add_sound(Mixer *mixer, Sound sound);
/* The samples of one channel. */
bool mixer_read_sound(Mixer *mixer, uint32_t sound, uint32_t channel, float *samples, uint32_t count);
void mixer_drop_sound(Mixer *mixer, uint32_t sound);
/* False if there is no such part. */
bool mixer_do(Mixer *mixer, MixerAction action, uint32_t number, uint32_t a, uint32_t b, double x, double y, double z);
/*
 * The effects of a part, six numbers for each: id, kind (1 low pass, 2 high pass, 3 reverb, 4 delay,
 * 5 compressor, 6 limiter), whether it is on, and three settings. `duck` is NULL or three numbers: how much is left
 * of the sound, and how fast it goes down and comes back, as a share for each sample.
 */
bool mixer_set_effects(Mixer *mixer, uint32_t number, const double *effects, uint32_t count, const double *duck);
/* Sends what was said since the last time, all at once. */
void mixer_send(Mixer *mixer);
/* The next source that has ended, or 0. */
uint32_t mixer_next_ended(Mixer *mixer);
/* The latest samples that went through a meter. */
void mixer_read_meter(Mixer *mixer, uint32_t number, float *samples, uint32_t count);
/* Seconds that were mixed. */
double mixer_time(const Mixer *mixer);
/* When a moment of the sound is heard, and how long that takes from its mixing, in milliseconds. */
void mixer_heard(const Mixer *mixer, double *seconds, double *heard_at, double *latency);

/* ------------------------------------------------------------------------------ for the sound's thread */

void mixer_mix(Mixer *mixer, float *samples, uint32_t frames, double heard_at);

/* ---------------------------------------------------------------------------------------- effects.c */

typedef struct Effect Effect;

typedef enum EffectKind {
  EFFECT_LOW_PASS = 1,
  EFFECT_HIGH_PASS = 2,
  EFFECT_REVERB = 3,
  EFFECT_DELAY = 4,
  EFFECT_COMPRESSOR = 5,
  EFFECT_LIMITER = 6
} EffectKind;

/* Numbers per effect in `mixer_set_effects`. */
#define EFFECT_NUMBERS 6

Effect *effect_open(EffectKind kind, double rate);
void effect_close(Effect *effect);
void effect_set(Effect *effect, const double *settings);
/* Changes a block in place. */
void effect_process(Effect *effect, float *left, float *right);

typedef struct Ducker {
  double low;
  double attack;
  double release;
  double gain;
} Ducker;
/* `key` is NULL when nothing plays there. */
void duck(Ducker *ducker, float *left, float *right, const float *key);

#endif
