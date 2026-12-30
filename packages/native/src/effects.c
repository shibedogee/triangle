/* Triangle's effects, the same calculations as in packages/engine/src/audio/effects.ts. */
#include "mixer.h"

#include <math.h>
#include <stdlib.h>
#include <string.h>

/* Keeps sounds that die away clear of denormal numbers, which are slow. */
#define TINY 1e-20
/* The compressor and the limiter work out one volume for this many samples, and glide in between. */
#define PIECE 32
#define LONGEST_DELAY 2

static double clean(float sample) { return (isfinite(sample) ? (double)sample : 0) + TINY; }
static double clamp(double value, double min, double max) { return fmin(max, fmax(min, value)); }

/* A piece of past sound that is written over again and again. */
typedef struct Line {
  float *buffer;
  int length;
  int at;
  double low;
} Line;

#define COMBS 8
#define PASSES 4
static const int COMB_LENGTHS[COMBS] = {1116, 1188, 1277, 1356, 1422, 1491, 1557, 1617};
static const int PASS_LENGTHS[PASSES] = {556, 441, 341, 225};
/* The right side is longer by this much, which makes the room wide. */
#define SPREAD 23
#define DAMPING 0.2

typedef struct Reverb {
  Line combs[2][COMBS];
  Line passes[2][PASSES];
  double feedback;
  double mix;
} Reverb;

typedef struct Delay {
  float *left;
  float *right;
  int size;
  int length;
  int at;
  double feedback;
  double mix;
} Delay;

typedef struct Filter {
  double b0, b1, a1, a2;
  double past[4];
} Filter;

typedef struct Compressor {
  double attack, release, threshold, ratio, level, gain;
} Compressor;

typedef struct Limiter {
  float left[PIECE];
  float right[PIECE];
  double back, ceiling, gain, peak;
} Limiter;

struct Effect {
  EffectKind kind;
  double rate;
  union {
    Reverb reverb;
    Delay delay;
    Filter filter;
    Compressor compressor;
    Limiter limiter;
  } as;
};

static bool open_line(Line *line, int length, double rate) {
  line->length = (int)floor(length * rate / 44100 + 0.5);
  line->buffer = calloc((size_t)line->length, sizeof(float));
  return line->buffer != NULL;
}

Effect *effect_open(EffectKind kind, double rate) {
  Effect *effect = calloc(1, sizeof *effect);
  if (effect == NULL) return NULL;
  effect->kind = kind;
  effect->rate = rate;
  bool is_done = true;
  if (kind == EFFECT_REVERB) {
    for (int side = 0; side < 2; side++) {
      for (int i = 0; i < COMBS; i++) is_done = open_line(&effect->as.reverb.combs[side][i], COMB_LENGTHS[i] + side * SPREAD, rate) && is_done;
      for (int i = 0; i < PASSES; i++) is_done = open_line(&effect->as.reverb.passes[side][i], PASS_LENGTHS[i] + side * SPREAD, rate) && is_done;
    }
  } else if (kind == EFFECT_DELAY) {
    Delay *delay = &effect->as.delay;
    delay->size = (int)floor(LONGEST_DELAY * rate + 0.5);
    delay->length = 1;
    delay->left = calloc((size_t)delay->size, sizeof(float));
    delay->right = calloc((size_t)delay->size, sizeof(float));
    is_done = delay->left != NULL && delay->right != NULL;
  } else if (kind == EFFECT_COMPRESSOR) {
    effect->as.compressor = (Compressor){.attack = exp(-PIECE / (0.005 * rate)), .release = exp(-PIECE / (0.15 * rate)), .ratio = 1, .level = -120, .gain = 1};
  } else if (kind == EFFECT_LIMITER) {
    effect->as.limiter = (Limiter){.back = 1 - exp(-PIECE / (0.1 * rate)), .ceiling = 1, .gain = 1};
  } else {
    effect->as.filter.b0 = 1;
  }
  if (is_done) return effect;
  effect_close(effect);
  return NULL;
}

void effect_close(Effect *effect) {
  if (effect == NULL) return;
  if (effect->kind == EFFECT_REVERB) {
    for (int side = 0; side < 2; side++) {
      for (int i = 0; i < COMBS; i++) free(effect->as.reverb.combs[side][i].buffer);
      for (int i = 0; i < PASSES; i++) free(effect->as.reverb.passes[side][i].buffer);
    }
  } else if (effect->kind == EFFECT_DELAY) {
    free(effect->as.delay.left);
    free(effect->as.delay.right);
  }
  free(effect);
}

void effect_set(Effect *effect, const double *settings) {
  switch (effect->kind) {
    case EFFECT_REVERB:
      effect->as.reverb.feedback = 0.7 + settings[0] * 0.28;
      effect->as.reverb.mix = settings[1];
      break;
    case EFFECT_DELAY:
      effect->as.delay.length = (int)clamp(floor(settings[0] * effect->rate + 0.5), 1, effect->as.delay.size);
      /* With all of it, the echo would never end. */
      effect->as.delay.feedback = fmin(settings[1], 0.95);
      effect->as.delay.mix = settings[2];
      break;
    case EFFECT_COMPRESSOR:
      effect->as.compressor.threshold = settings[0];
      effect->as.compressor.ratio = settings[1];
      break;
    case EFFECT_LIMITER:
      effect->as.limiter.ceiling = pow(10, settings[0] / 20);
      break;
    default: {
      bool is_low = effect->kind == EFFECT_LOW_PASS;
      double angle = 2 * M_PI * fmin(settings[0], effect->rate * 0.49) / effect->rate;
      double cosine = cos(angle), alpha = sin(angle) / (2 * M_SQRT1_2);
      double edge = is_low ? 1 - cosine : 1 + cosine;
      Filter *filter = &effect->as.filter;
      filter->b0 = edge / 2 / (1 + alpha);
      filter->b1 = (is_low ? edge : -edge) / (1 + alpha);
      filter->a1 = -2 * cosine / (1 + alpha);
      filter->a2 = (1 - alpha) / (1 + alpha);
    }
  }
}

static void reverb_side(Reverb *reverb, int side, const float *input, float *out) {
  float wet[MIXER_BLOCK] = {0};
  for (int k = 0; k < COMBS; k++) {
    Line *line = &reverb->combs[side][k];
    for (int i = 0; i < MIXER_BLOCK; i++) {
      double old = line->buffer[line->at];
      line->low = old + (line->low - old) * DAMPING;
      line->buffer[line->at] = (float)(input[i] + line->low * reverb->feedback);
      wet[i] = (float)(wet[i] + old);
      if (++line->at == line->length) line->at = 0;
    }
  }
  for (int k = 0; k < PASSES; k++) {
    Line *line = &reverb->passes[side][k];
    for (int i = 0; i < MIXER_BLOCK; i++) {
      double old = line->buffer[line->at], now = wet[i];
      line->buffer[line->at] = (float)(now + old * 0.5);
      wet[i] = (float)(old - now);
      if (++line->at == line->length) line->at = 0;
    }
  }
  for (int i = 0; i < MIXER_BLOCK; i++) out[i] = (float)(out[i] + ((double)wet[i] - out[i]) * reverb->mix);
}

static void delay_both(Delay *delay, float *left, float *right) {
  for (int i = 0; i < MIXER_BLOCK; i++) {
    int at = delay->at;
    int old = at >= delay->length ? at - delay->length : at - delay->length + delay->size;
    double old_left = delay->left[old], old_right = delay->right[old];
    delay->left[at] = (float)(clean(left[i]) + old_left * delay->feedback);
    delay->right[at] = (float)(clean(right[i]) + old_right * delay->feedback);
    left[i] = (float)(left[i] + old_left * delay->mix);
    right[i] = (float)(right[i] + old_right * delay->mix);
    if (++delay->at == delay->size) delay->at = 0;
  }
}

static void filter_side(Filter *filter, double *past, float *samples) {
  double one = past[0], two = past[1];
  for (int i = 0; i < MIXER_BLOCK; i++) {
    double now = clean(samples[i]);
    double out = filter->b0 * now + one;
    one = filter->b1 * now - filter->a1 * out + two;
    two = filter->b0 * now - filter->a2 * out;
    samples[i] = (float)out;
  }
  past[0] = one;
  past[1] = two;
}

static double peak_of(const float *left, const float *right) {
  double peak = 0;
  for (int i = 0; i < PIECE; i++) peak = fmax(peak, fmax(fabs(clean(left[i])), fabs(clean(right[i]))));
  return peak;
}

static void compress(Compressor *compressor, float *left, float *right) {
  for (int at = 0; at < MIXER_BLOCK; at += PIECE) {
    double level = 20 * log10(peak_of(left + at, right + at) + 1e-6);
    compressor->level = level + (compressor->level - level) * (level > compressor->level ? compressor->attack : compressor->release);
    double over = fmax(compressor->level - compressor->threshold, 0);
    double goal = pow(10, -over * (1 - 1 / compressor->ratio) / 20);
    double step = (goal - compressor->gain) / PIECE;
    for (int i = at; i < at + PIECE; i++) {
      compressor->gain += step;
      left[i] = (float)(left[i] * compressor->gain);
      right[i] = (float)(right[i] * compressor->gain);
    }
    compressor->gain = goal;
  }
}

static void limit(Limiter *limiter, float *left, float *right) {
  double ceiling = limiter->ceiling;
  for (int at = 0; at < MIXER_BLOCK; at += PIECE) {
    double next = peak_of(left + at, right + at);
    double peak = fmax(next, limiter->peak);
    double goal = fmin(limiter->gain + (1 - limiter->gain) * limiter->back, peak > ceiling ? ceiling / peak : 1);
    double step = (goal - limiter->gain) / PIECE;
    for (int i = 0; i < PIECE; i++) {
      limiter->gain += step;
      double now_left = clean(left[at + i]), now_right = clean(right[at + i]);
      /* The limits only catch rounding. */
      left[at + i] = (float)clamp(limiter->left[i] * limiter->gain, -ceiling, ceiling);
      right[at + i] = (float)clamp(limiter->right[i] * limiter->gain, -ceiling, ceiling);
      limiter->left[i] = (float)now_left;
      limiter->right[i] = (float)now_right;
    }
    limiter->gain = goal;
    limiter->peak = next;
  }
}

void effect_process(Effect *effect, float *left, float *right) {
  switch (effect->kind) {
    case EFFECT_REVERB: {
      float input[MIXER_BLOCK];
      for (int i = 0; i < MIXER_BLOCK; i++) input[i] = (float)clean((float)(((double)left[i] + right[i]) * 0.015));
      reverb_side(&effect->as.reverb, 0, input, left);
      reverb_side(&effect->as.reverb, 1, input, right);
      break;
    }
    case EFFECT_DELAY: delay_both(&effect->as.delay, left, right); break;
    case EFFECT_COMPRESSOR: compress(&effect->as.compressor, left, right); break;
    case EFFECT_LIMITER: limit(&effect->as.limiter, left, right); break;
    default:
      filter_side(&effect->as.filter, effect->as.filter.past, left);
      filter_side(&effect->as.filter, effect->as.filter.past + 2, right);
  }
}

/* -50 dB. Below that, the key counts as silent. */
#define SILENCE 0.003

void duck(Ducker *ducker, float *left, float *right, const float *key) {
  bool is_loud = false;
  for (int i = 0; key != NULL && i < MIXER_BLOCK && !is_loud; i++) is_loud = fabsf(key[i]) > SILENCE;
  double goal = is_loud ? ducker->low : 1;
  double speed = goal < ducker->gain ? ducker->attack : ducker->release;
  for (int i = 0; i < MIXER_BLOCK; i++) {
    ducker->gain += (goal - ducker->gain) * speed;
    left[i] = (float)(left[i] * ducker->gain);
    right[i] = (float)(right[i] * ducker->gain);
  }
}
