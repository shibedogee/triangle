#include "mixer.h"

#include <math.h>
#include <stdatomic.h>
#include <stdlib.h>
#include <string.h>

#define MOST_EVENTS 64
#define METER_SIZE 4096
/* Moments that are this many samples apart are the same. */
#define SAME 1e-4

/* What the sound's thread no longer needs. It gives it back, because freeing memory can take long. */
typedef enum WasteKind { WASTE_COMMAND, WASTE_LINK, WASTE_PART, WASTE_EFFECTS } WasteKind;
typedef struct Waste {
  struct Waste *next;
  WasteKind kind;
} Waste;

typedef struct Clip {
  Sound sound;
  /* Sources that play it. */
  uint32_t users;
  bool is_dropped;
} Clip;

typedef struct Part Part;

typedef struct Link {
  Waste waste;
  Part *from;
  Part *to;
  uint32_t input;
  struct Link *next_input;
  struct Link *next_output;
} Link;

typedef enum EventKind { EVENT_SET, EVENT_RAMP, EVENT_TARGET } EventKind;
typedef struct Event {
  EventKind kind;
  double time;
  double value;
  double slowness;
} Event;

/* A gain, pan or speed that changes over time. */
typedef struct Param {
  /* The last thing that has happened to it, and where it was then. */
  bool has_begun;
  double since;
  double from;
  /* Where it goes ever slower, unless `slowness` is 0. */
  double goal;
  double slowness;
  /* What is still to come. */
  Event events[MOST_EVENTS];
  int count;
} Param;

typedef struct EffectSet {
  Waste waste;
  Ducker duck;
  bool ducks;
  uint32_t count;
  struct {
    double id;
    Effect *effect;
    bool is_on;
    /* No longer in the next set. */
    bool is_dropped;
    double settings[3];
  } entries[];
} EffectSet;

struct Part {
  Waste waste;
  MixerPart kind;
  MixerSides sides;
  uint32_t number;
  Param param;
  Link *inputs[2];
  Link *outputs;
  uint64_t block;
  uint32_t channels;
  float out[2][MIXER_BLOCK];

  /* Of a source. */
  Clip *clip;
  double start;
  double stop;
  double offset;
  double loop_from;
  double loop_to;
  double place;
  bool loops;
  bool has_begun;
  Part *next_ended;

  /* Of a meter. */
  float *heard;
  atomic_uint heard_at;

  /* Of effects. `latest` is the one that the game's thread has made last. */
  EffectSet *effects;
  EffectSet *latest;

  /* Sources that play, and meters: they go on also when nobody listens. */
  Part *next_running;
  bool is_running;
};

typedef struct Command {
  Waste waste;
  struct Command *next;
  MixerAction action;
  Part *part;
  Part *to;
  uint32_t b;
  Link *link;
  Clip *clip;
  EffectSet *effects;
  double x;
  double y;
  double z;
} Command;

struct Mixer {
  double rate;

  /* The game's thread. The latest command comes first. */
  Command *said;
  Command *said_first;
  Part **parts;
  uint32_t part_count;
  Clip **clips;
  uint32_t clip_count;
  uint32_t *ended_numbers;
  uint32_t ended_count;
  uint32_t ended_size;

  /* Between the two. */
  _Atomic(Command *) sent;
  _Atomic(Waste *) waste;
  _Atomic(Part *) ended;
  atomic_ullong mixed;
  atomic_uint heard_sequence;
  double heard_seconds;
  double heard_at;
  double heard_latency;

  /* The sound's thread. */
  Part speaker;
  Part *running;
  uint64_t block;
  bool is_suspended;
  float rest[MIXER_BLOCK * 2];
  uint32_t rest_count;
};

/* ------------------------------------------------------------------------------------------ the game's thread */

Mixer *mixer_open(uint32_t rate) {
  Mixer *mixer = calloc(1, sizeof *mixer);
  if (mixer == NULL) return NULL;
  mixer->rate = rate;
  mixer->speaker.kind = PART_GAIN;
  mixer->speaker.param.from = 1;
  return mixer;
}

static void release_clip(Mixer *mixer, Clip *clip) {
  if (clip == NULL || !clip->is_dropped || clip->users > 0) return;
  for (uint32_t i = 0; i < mixer->clip_count; i++)
    if (mixer->clips[i] == clip) mixer->clips[i] = NULL;
  free(clip->sound.samples);
  free(clip);
}

static void free_effects(EffectSet *set, bool all) {
  if (set == NULL) return;
  for (uint32_t i = 0; i < set->count; i++)
    if (all || set->entries[i].is_dropped) effect_close(set->entries[i].effect);
  free(set);
}

static void free_waste(Mixer *mixer, Waste *waste) {
  for (Waste *next; waste != NULL; waste = next) {
    next = waste->next;
    if (waste->kind == WASTE_PART) {
      Part *part = (Part *)waste;
      if (part->clip != NULL) part->clip->users--;
      release_clip(mixer, part->clip);
      free_effects(part->effects, true);
      free(part->heard);
    }
    if (waste->kind == WASTE_EFFECTS) free_effects((EffectSet *)waste, false);
    else free(waste);
  }
}

static bool grow(void **list, uint32_t *size, uint32_t needed, size_t each) {
  if (needed <= *size) return true;
  uint32_t more = needed + needed / 2 + 16;
  void *grown = realloc(*list, more * each);
  if (grown == NULL) return false;
  memset((char *)grown + *size * each, 0, (more - *size) * each);
  *list = grown;
  *size = more;
  return true;
}

static void collect(Mixer *mixer) {
  /* A part is among the ended ones before it is waste, so this order misses none. */
  Waste *waste = atomic_exchange(&mixer->waste, NULL);
  uint32_t first = mixer->ended_count;
  for (Part *part = atomic_exchange(&mixer->ended, NULL); part != NULL; part = part->next_ended)
    if (grow((void **)&mixer->ended_numbers, &mixer->ended_size, mixer->ended_count + 1, sizeof(uint32_t))) mixer->ended_numbers[mixer->ended_count++] = part->number;
  for (uint32_t low = first, high = mixer->ended_count; low + 1 < high; low++) {
    uint32_t kept = mixer->ended_numbers[low];
    mixer->ended_numbers[low] = mixer->ended_numbers[--high];
    mixer->ended_numbers[high] = kept;
  }
  free_waste(mixer, waste);
}

uint32_t mixer_next_ended(Mixer *mixer) {
  collect(mixer);
  if (mixer->ended_count == 0) return 0;
  uint32_t number = mixer->ended_numbers[0];
  memmove(mixer->ended_numbers, mixer->ended_numbers + 1, --mixer->ended_count * sizeof(uint32_t));
  return number;
}

uint32_t mixer_add_sound(Mixer *mixer, Sound sound) {
  uint32_t at = 0;
  while (at < mixer->clip_count && mixer->clips[at] != NULL) at++;
  Clip *clip = calloc(1, sizeof *clip);
  if (clip == NULL || !grow((void **)&mixer->clips, &mixer->clip_count, at + 1, sizeof(Clip *))) {
    free(clip);
    free(sound.samples);
    return 0;
  }
  clip->sound = sound;
  mixer->clips[at] = clip;
  return at + 1;
}

static Clip *clip_of(const Mixer *mixer, uint32_t number) {
  Clip *clip = number == 0 || number > mixer->clip_count ? NULL : mixer->clips[number - 1];
  return clip == NULL || clip->is_dropped ? NULL : clip;
}

bool mixer_read_sound(Mixer *mixer, uint32_t number, uint32_t channel, float *samples, uint32_t count) {
  const Clip *clip = clip_of(mixer, number);
  if (clip == NULL || channel >= clip->sound.channels || count > clip->sound.length) return false;
  memcpy(samples, clip->sound.samples + (size_t)channel * clip->sound.length, count * sizeof(float));
  return true;
}

void mixer_drop_sound(Mixer *mixer, uint32_t number) {
  Clip *clip = clip_of(mixer, number);
  if (clip == NULL) return;
  clip->is_dropped = true;
  release_clip(mixer, clip);
}

static Part *part_of(Mixer *mixer, uint32_t number) { return number == 0 || number > mixer->part_count ? NULL : mixer->parts[number - 1]; }

static Part *make_part(Mixer *mixer, uint32_t number, MixerPart kind, MixerSides sides, double value) {
  if (number == 0 || number > 1u << 24 || part_of(mixer, number) != NULL) return NULL;
  if (!grow((void **)&mixer->parts, &mixer->part_count, number, sizeof(Part *))) return NULL;
  Part *part = calloc(1, sizeof *part);
  if (part == NULL) return NULL;
  part->waste.kind = WASTE_PART;
  part->kind = kind;
  part->sides = sides;
  part->number = number;
  part->param.from = value;
  part->stop = INFINITY;
  if (kind == PART_METER) part->heard = calloc(METER_SIZE, sizeof(float));
  if (kind == PART_METER && part->heard == NULL) {
    free(part);
    return NULL;
  }
  mixer->parts[number - 1] = part;
  return part;
}

static bool say(Mixer *mixer, Command command) {
  Command *said = malloc(sizeof *said);
  if (said == NULL) return false;
  *said = command;
  said->waste.kind = WASTE_COMMAND;
  said->next = mixer->said;
  if (mixer->said == NULL) mixer->said_first = said;
  mixer->said = said;
  return true;
}

bool mixer_do(Mixer *mixer, MixerAction action, uint32_t number, uint32_t a, uint32_t b, double x, double y, double z) {
  Command command = {.action = action, .b = b, .x = x, .y = y, .z = z};
  if (action == ACTION_SUSPEND || action == ACTION_RESUME) return say(mixer, command);
  Part *part = command.part = action == ACTION_MAKE ? make_part(mixer, number, (MixerPart)a, (MixerSides)b, x) : part_of(mixer, number);
  if (part == NULL) return false;
  switch (action) {
    case ACTION_FREE:
      mixer->parts[number - 1] = NULL;
      break;
    case ACTION_CONNECT:
    case ACTION_DISCONNECT:
      command.to = a == 0 ? &mixer->speaker : part_of(mixer, a);
      if (command.to == NULL || b > 1) return false;
      if (action == ACTION_DISCONNECT) break;
      command.link = malloc(sizeof *command.link);
      if (command.link == NULL) return false;
      *command.link = (Link){.waste.kind = WASTE_LINK, .from = part, .to = command.to, .input = b};
      break;
    case ACTION_START:
      command.clip = clip_of(mixer, a);
      if (part->kind != PART_SOURCE || part->clip != NULL || command.clip == NULL) return false;
      part->clip = command.clip;
      command.clip->users++;
      break;
    default: break;
  }
  return say(mixer, command);
}

bool mixer_set_effects(Mixer *mixer, uint32_t number, const double *effects, uint32_t count, const double *duck_settings) {
  Part *part = part_of(mixer, number);
  if (part == NULL || part->kind != PART_EFFECTS || count > 1024) return false;
  EffectSet *before = part->latest;
  EffectSet *set = calloc(1, sizeof *set + count * sizeof set->entries[0]);
  if (set == NULL) return false;
  set->waste.kind = WASTE_EFFECTS;
  if (duck_settings != NULL) {
    set->ducks = true;
    set->duck = (Ducker){duck_settings[0], duck_settings[1], duck_settings[2], 1};
  }
  if (before != NULL)
    for (uint32_t i = 0; i < before->count; i++) before->entries[i].is_dropped = true;
  for (uint32_t i = 0; i < count; i++) {
    const double *from = effects + i * EFFECT_NUMBERS;
    Effect *effect = NULL;
    for (uint32_t k = 0; before != NULL && k < before->count; k++) {
      if (before->entries[k].id != from[0] || !before->entries[k].is_dropped) continue;
      effect = before->entries[k].effect;
      before->entries[k].is_dropped = false;
    }
    if (effect == NULL) effect = effect_open((EffectKind)from[1], mixer->rate);
    if (effect == NULL) continue;
    set->entries[set->count].id = from[0];
    set->entries[set->count].effect = effect;
    set->entries[set->count].is_on = from[2] != 0;
    memcpy(set->entries[set->count].settings, from + 3, 3 * sizeof(double));
    set->count++;
  }
  part->latest = set;
  return say(mixer, (Command){.action = 0, .part = part, .effects = set});
}

void mixer_send(Mixer *mixer) {
  collect(mixer);
  if (mixer->said == NULL) return;
  Command *before = atomic_load(&mixer->sent);
  do mixer->said_first->next = before;
  while (!atomic_compare_exchange_weak(&mixer->sent, &before, mixer->said));
  mixer->said = mixer->said_first = NULL;
}

void mixer_read_meter(Mixer *mixer, uint32_t number, float *samples, uint32_t count) {
  Part *part = part_of(mixer, number);
  memset(samples, 0, count * sizeof(float));
  if (part == NULL || part->kind != PART_METER || count > METER_SIZE - 2 * MIXER_BLOCK) return;
  uint32_t end = atomic_load_explicit(&part->heard_at, memory_order_acquire);
  for (uint32_t i = 0; i < count; i++) samples[i] = part->heard[(end - count + i) % METER_SIZE];
}

double mixer_time(const Mixer *mixer) { return (double)atomic_load(&((Mixer *)mixer)->mixed) / mixer->rate; }

void mixer_heard(const Mixer *constant, double *seconds, double *heard_at, double *latency) {
  Mixer *mixer = (Mixer *)constant;
  uint32_t before, after;
  do {
    before = atomic_load(&mixer->heard_sequence);
    *seconds = mixer->heard_seconds;
    *heard_at = mixer->heard_at;
    *latency = mixer->heard_latency;
    atomic_thread_fence(memory_order_acquire);
    after = atomic_load(&mixer->heard_sequence);
  } while (before != after || (before & 1) != 0);
}

/* ----------------------------------------------------------------------------------------- the sound's thread */

static void waste(Mixer *mixer, Waste *what) {
  what->next = atomic_load(&mixer->waste);
  while (!atomic_compare_exchange_weak(&mixer->waste, &what->next, what)) {
  }
}

/* How it is at a moment, if nothing else happens to it. */
static double value_of(const Param *param, double time) {
  if (param->slowness > 0) return param->goal + (param->from - param->goal) * exp(-fmax(time - param->since, 0) / param->slowness);
  return param->from;
}

static double value_at(Param *param, double time) {
  while (param->count > 0 && param->events[0].time <= time) {
    Event event = param->events[0];
    double before = value_of(param, event.time);
    param->has_begun = true;
    param->since = event.time;
    param->from = event.kind == EVENT_TARGET ? before : event.value;
    param->goal = event.value;
    param->slowness = event.kind == EVENT_TARGET ? event.slowness : 0;
    memmove(param->events, param->events + 1, (size_t)--param->count * sizeof(Event));
  }
  const Event *next = &param->events[0];
  if (param->count > 0 && next->kind == EVENT_RAMP && next->time > param->since) {
    double from = param->slowness > 0 ? value_of(param, time) : param->from;
    return from + (next->value - from) * fmax(time - param->since, 0) / (next->time - param->since);
  }
  return value_of(param, time);
}

static bool is_steady(const Param *param) { return param->count == 0 && param->slowness == 0; }

static void add_event(Param *param, Event event, double now) {
  double current = value_at(param, now);
  if (event.kind == EVENT_RAMP && param->count == 0 && !param->has_begun) {
    param->has_begun = true;
    param->since = now;
    param->from = current;
  }
  if (param->count == MOST_EVENTS) memmove(param->events, param->events + 1, (size_t)--param->count * sizeof(Event));
  int at = param->count++;
  for (; at > 0 && param->events[at - 1].time > event.time; at--) param->events[at] = param->events[at - 1];
  param->events[at] = event;
}

static void cancel(Param *param, double from, double now) {
  double current = value_at(param, now);
  int kept = 0;
  while (kept < param->count && param->events[kept].time < from) kept++;
  param->count = kept;
  if (kept > 0 || param->since < from) return;
  param->has_begun = false;
  param->from = current;
  param->slowness = 0;
}

static void cut_link(Mixer *mixer, Link *link) {
  for (Link **at = &link->to->inputs[link->input]; *at != NULL; at = &(*at)->next_input)
    if (*at == link) {
      *at = link->next_input;
      break;
    }
  for (Link **at = &link->from->outputs; *at != NULL; at = &(*at)->next_output)
    if (*at == link) {
      *at = link->next_output;
      break;
    }
  waste(mixer, &link->waste);
}

static void set_running(Mixer *mixer, Part *part, bool is_running) {
  if (part->is_running == is_running) return;
  part->is_running = is_running;
  if (is_running) {
    part->next_running = mixer->running;
    mixer->running = part;
    return;
  }
  for (Part **at = &mixer->running; *at != NULL; at = &(*at)->next_running)
    if (*at == part) {
      *at = part->next_running;
      break;
    }
}

static void obey(Mixer *mixer, Command *command) {
  Part *part = command->part;
  double now = (double)atomic_load_explicit(&mixer->mixed, memory_order_relaxed) / mixer->rate;
  switch (command->action) {
    case ACTION_MAKE:
      if (part->kind == PART_METER) set_running(mixer, part, true);
      break;
    case ACTION_FREE:
      set_running(mixer, part, false);
      while (part->inputs[0] != NULL) cut_link(mixer, part->inputs[0]);
      while (part->inputs[1] != NULL) cut_link(mixer, part->inputs[1]);
      while (part->outputs != NULL) cut_link(mixer, part->outputs);
      waste(mixer, &part->waste);
      break;
    case ACTION_CONNECT:
    case ACTION_DISCONNECT: {
      Link *link = part->outputs;
      while (link != NULL && (link->to != command->to || link->input != command->b)) link = link->next_output;
      if (command->action == ACTION_DISCONNECT) {
        if (link != NULL) cut_link(mixer, link);
      } else if (link != NULL) {
        waste(mixer, &command->link->waste);
      } else {
        link = command->link;
        link->next_output = part->outputs;
        part->outputs = link;
        /* At the end, so that the order in which sounds are added up stays the same. */
        Link **at = &link->to->inputs[link->input];
        while (*at != NULL) at = &(*at)->next_input;
        *at = link;
      }
      break;
    }
    case ACTION_SET: add_event(&part->param, (Event){EVENT_SET, command->y, command->x, 0}, now); break;
    case ACTION_RAMP: add_event(&part->param, (Event){EVENT_RAMP, command->y, command->x, 0}, now); break;
    case ACTION_TARGET: add_event(&part->param, (Event){EVENT_TARGET, command->y, command->x, command->z}, now); break;
    case ACTION_CANCEL: cancel(&part->param, command->y, now); break;
    case ACTION_START:
      part->start = fmax(command->x, now) * mixer->rate;
      part->offset = command->y * mixer->rate;
      part->loops = command->b != 0;
      set_running(mixer, part, true);
      break;
    case ACTION_LOOP:
      part->loop_from = command->x * mixer->rate;
      part->loop_to = command->y * mixer->rate;
      break;
    case ACTION_STOP: part->stop = fmax(command->x, now) * mixer->rate; break;
    case ACTION_SUSPEND: mixer->is_suspended = true; break;
    case ACTION_RESUME: mixer->is_suspended = false; break;
    default: {
      EffectSet *before = part->effects;
      if (before != NULL && command->effects->ducks) command->effects->duck.gain = before->duck.gain;
      part->effects = command->effects;
      for (uint32_t i = 0; i < part->effects->count; i++) effect_set(part->effects->entries[i].effect, part->effects->entries[i].settings);
      if (before != NULL) waste(mixer, &before->waste);
    }
  }
}

static void listen(Mixer *mixer) {
  Command *latest = atomic_exchange(&mixer->sent, NULL), *first = NULL;
  for (Command *next; latest != NULL; latest = next) {
    next = latest->next;
    latest->next = first;
    first = latest;
  }
  for (Command *command = first, *next; command != NULL; command = next) {
    next = command->next;
    obey(mixer, command);
    waste(mixer, &command->waste);
  }
}

static void render(Mixer *mixer, Part *part, double time);

/* Adds up what comes into a part. Gives the number of channels, 0 if nothing is connected. */
static uint32_t take_input(Mixer *mixer, Part *part, uint32_t input, double time, float *left, float *right) {
  uint32_t channels = 0;
  for (const Link *link = part->inputs[input]; link != NULL; link = link->next_input) {
    render(mixer, link->from, time);
    if (link->from->channels > channels) channels = link->from->channels;
  }
  if (channels == 0) return 0;
  memset(left, 0, MIXER_BLOCK * sizeof(float));
  memset(right, 0, MIXER_BLOCK * sizeof(float));
  for (const Link *link = part->inputs[input]; link != NULL; link = link->next_input) {
    const Part *from = link->from;
    if (from->channels == 0) continue;
    const float *second = from->out[from->channels - 1];
    for (int i = 0; i < MIXER_BLOCK; i++) left[i] += from->out[0][i];
    for (int i = 0; i < MIXER_BLOCK; i++) right[i] += second[i];
  }
  return channels;
}

static void end_source(Mixer *mixer, Part *part) {
  set_running(mixer, part, false);
  part->next_ended = atomic_load(&mixer->ended);
  while (!atomic_compare_exchange_weak(&mixer->ended, &part->next_ended, part)) {
  }
}

static void play_source(Mixer *mixer, Part *part, double time) {
  part->channels = 0;
  if (!part->is_running) return;
  const Sound *sound = &part->clip->sound;
  double frame = (double)atomic_load_explicit(&mixer->mixed, memory_order_relaxed);
  double first = fmax(ceil(part->start - SAME) - frame, 0), last = fmin(ceil(part->stop - SAME) - frame, MIXER_BLOCK);
  bool is_over = last < MIXER_BLOCK;
  if (first < last) {
    double speed = value_at(&part->param, time);
    double from = fmax(part->loop_from, 0), to = part->loop_to > part->loop_from ? fmin(part->loop_to, sound->length) : sound->length;
    if (to <= from) from = 0, to = sound->length;
    if (!part->has_begun) {
      part->has_begun = true;
      double late = frame + first - part->start;
      part->place = part->offset + (fabs(late) <= SAME ? 0 : late * speed);
    }
    part->channels = sound->channels;
    memset(part->out, 0, sizeof part->out);
    double place = part->place, round = to - from;
    const float *data[2] = {sound->samples, sound->samples + (size_t)(sound->channels - 1) * sound->length};
    for (int i = (int)first; i < (int)last; i++) {
      if (part->loops) {
        if (place >= to) place = from + fmod(place - from, round);
      } else if (place >= sound->length) {
        is_over = true;
        break;
      }
      uint32_t at = (uint32_t)place;
      double between = place - at;
      uint32_t next = at + 1;
      if (part->loops ? next >= to : next >= sound->length) next = part->loops ? (uint32_t)from : at;
      for (uint32_t channel = 0; channel < sound->channels; channel++) {
        double one = data[channel][at];
        part->out[channel][i] = between == 0 ? (float)one : (float)(one + (data[channel][next] - one) * between);
      }
      place += speed;
    }
    part->place = place;
    if (!part->loops && place >= sound->length) is_over = true;
  }
  if (is_over) end_source(mixer, part);
}

static void render(Mixer *mixer, Part *part, double time) {
  if (part->block == mixer->block) return;
  part->block = mixer->block;
  float *left = part->out[0], *right = part->out[1];
  switch (part->kind) {
    case PART_SOURCE: play_source(mixer, part, time); break;
    case PART_GAIN: {
      part->channels = take_input(mixer, part, 0, time, left, right);
      Param *param = &part->param;
      double gain = value_at(param, time);
      if (is_steady(param)) {
        if (gain == 1 || part->channels == 0) break;
        for (int i = 0; i < MIXER_BLOCK; i++) left[i] = (float)(left[i] * gain), right[i] = (float)(right[i] * gain);
        break;
      }
      for (int i = 0; i < MIXER_BLOCK; i++) {
        gain = value_at(param, time + i / mixer->rate);
        if (part->channels > 0) left[i] = (float)(left[i] * gain), right[i] = (float)(right[i] * gain);
      }
      break;
    }
    case PART_PAN: {
      uint32_t channels = part->channels = take_input(mixer, part, 0, time, left, right);
      if (channels == 1 && part->sides == SIDES_BOTH) channels = 2;
      Param *param = &part->param;
      double pan = value_at(param, time), near_gain = 0, far_gain = 0;
      bool steady = is_steady(param);
      if (channels > 0) part->channels = 2;
      for (int i = 0; i < MIXER_BLOCK; i++) {
        if (i == 0 || !steady) {
          pan = fmin(fmax(steady ? pan : value_at(param, time + i / mixer->rate), -1), 1);
          double way = channels == 1 ? (pan + 1) / 2 : pan <= 0 ? pan + 1 : pan;
          near_gain = cos(way * M_PI / 2);
          far_gain = sin(way * M_PI / 2);
        }
        if (channels == 0) continue;
        double l = left[i], r = right[i];
        if (channels == 1) left[i] = (float)(l * near_gain), right[i] = (float)(l * far_gain);
        else if (pan <= 0) left[i] = (float)(l + r * near_gain), right[i] = (float)(r * far_gain);
        else left[i] = (float)(l * near_gain), right[i] = (float)(r + l * far_gain);
      }
      break;
    }
    case PART_METER: {
      uint32_t channels = take_input(mixer, part, 0, time, left, right);
      uint32_t at = atomic_load_explicit(&part->heard_at, memory_order_relaxed);
      for (int i = 0; i < MIXER_BLOCK; i++) {
        float sample = part->sides == SIDES_LEFT ? left[i] : part->sides == SIDES_RIGHT ? right[i] : (left[i] + right[i]) * 0.5f;
        part->heard[(at + (uint32_t)i) % METER_SIZE] = channels == 0 ? 0 : sample;
      }
      atomic_store_explicit(&part->heard_at, at + MIXER_BLOCK, memory_order_release);
      part->channels = 0;
      break;
    }
    case PART_EFFECTS: {
      EffectSet *set = part->effects;
      float key[2][MIXER_BLOCK];
      bool has_key = set != NULL && set->ducks && take_input(mixer, part, 1, time, key[0], key[1]) > 0;
      if (take_input(mixer, part, 0, time, left, right) == 0) memset(part->out, 0, sizeof part->out);
      part->channels = 2;
      if (set == NULL) break;
      for (uint32_t i = 0; i < set->count; i++)
        if (set->entries[i].is_on) effect_process(set->entries[i].effect, left, right);
      if (set->ducks) duck(&set->duck, left, right, has_key ? key[0] : NULL);
      break;
    }
  }
}

static void mix_block(Mixer *mixer, float *samples) {
  uint64_t mixed = atomic_load_explicit(&mixer->mixed, memory_order_relaxed);
  double time = (double)mixed / mixer->rate;
  mixer->block++;
  render(mixer, &mixer->speaker, time);
  for (Part *part = mixer->running, *next; part != NULL; part = next) {
    next = part->next_running;
    render(mixer, part, time);
  }
  const Part *speaker = &mixer->speaker;
  for (int i = 0; i < MIXER_BLOCK; i++) {
    samples[2 * i] = speaker->channels == 0 ? 0 : fminf(fmaxf(speaker->out[0][i], -1), 1);
    samples[2 * i + 1] = speaker->channels == 0 ? 0 : fminf(fmaxf(speaker->out[1][i], -1), 1);
  }
  atomic_store(&mixer->mixed, mixed + MIXER_BLOCK);
}

void mixer_mix(Mixer *mixer, float *samples, uint32_t frames, double heard_at) {
  listen(mixer);
  if (mixer->is_suspended) {
    memset(samples, 0, (size_t)frames * 2 * sizeof(float));
    return;
  }
  atomic_fetch_add(&mixer->heard_sequence, 1);
  atomic_thread_fence(memory_order_release);
  mixer->heard_seconds = ((double)atomic_load(&mixer->mixed) - mixer->rest_count) / mixer->rate;
  mixer->heard_at = heard_at;
  mixer->heard_latency = fmax(heard_at - triangle_now(), 0);
  atomic_fetch_add(&mixer->heard_sequence, 1);
  while (frames > 0) {
    if (mixer->rest_count == 0) {
      listen(mixer);
      if (frames >= MIXER_BLOCK) {
        mix_block(mixer, samples);
        samples += 2 * MIXER_BLOCK;
        frames -= MIXER_BLOCK;
        continue;
      }
      mix_block(mixer, mixer->rest);
      mixer->rest_count = MIXER_BLOCK;
    }
    uint32_t count = frames < mixer->rest_count ? frames : mixer->rest_count;
    memcpy(samples, mixer->rest + 2 * (MIXER_BLOCK - mixer->rest_count), count * 2 * sizeof(float));
    mixer->rest_count -= count;
    samples += 2 * count;
    frames -= count;
  }
}

void mixer_close(Mixer *mixer) {
  if (mixer == NULL) return;
  for (uint32_t i = 0; i < mixer->part_count; i++)
    if (mixer->parts[i] != NULL) mixer_do(mixer, ACTION_FREE, i + 1, 0, 0, 0, 0, 0);
  mixer_send(mixer);
  listen(mixer);
  collect(mixer);
  for (uint32_t i = 0; i < mixer->clip_count; i++) mixer_drop_sound(mixer, i + 1);
  free(mixer->parts);
  free(mixer->clips);
  free(mixer->ended_numbers);
  free(mixer);
}
