/*
 * V8, through the native library of ClearScript.
 *
 * V8 has no interface for C and nobody offers it ready-made for one. Microsoft builds it for ClearScript, as a
 * library whose functions are plain C. They are made for ClearScript's own half in .NET, whose part this file
 * plays: it gives the library a table of functions to call back, one for each SLOT_. That contract can
 * change with every version, so only the one that this was written for is taken.
 */
#include "library.h"
#include "machine.h"

#include <math.h>
#include <stdlib.h>
#include <string.h>

#define VERSION "7.5.1.1"
#define NAME "V8 (ClearScript " VERSION ")"

/* V8SplitProxyManaged.h of ClearScript has these in the same order. */
enum {
  SLOT_ScheduleForwardingException, SLOT_ScheduleInvalidOperationException,
  SLOT_ScheduleScriptEngineException, SLOT_ScheduleScriptInterruptedException, SLOT_InvokeHostAction,
  SLOT_InvokeHostActionWithArg, SLOT_ProcessArrayBufferOrViewData, SLOT_ProcessArrayBufferOrViewDataWithArg,
  SLOT_ProcessCpuProfile, SLOT_CreateV8ObjectCache, SLOT_CacheV8Object, SLOT_GetCachedV8Object,
  SLOT_GetAllCachedV8Objects, SLOT_RemoveV8ObjectCacheEntry, SLOT_CreateDebugAgent, SLOT_SendDebugMessage,
  SLOT_DestroyDebugAgent, SLOT_GetMaxScriptCacheSize, SLOT_GetMaxModuleCacheSize, SLOT_AddRefHostObject,
  SLOT_ReleaseHostObject, SLOT_GetHostObjectInvocability, SLOT_GetHostObjectNamedProperty,
  SLOT_SetHostObjectNamedProperty, SLOT_DeleteHostObjectNamedProperty, SLOT_GetHostObjectPropertyNames,
  SLOT_GetHostObjectIndexedProperty, SLOT_SetHostObjectIndexedProperty, SLOT_DeleteHostObjectIndexedProperty,
  SLOT_GetHostObjectPropertyIndices, SLOT_InvokeHostObject, SLOT_InvokeHostObjectMethod,
  SLOT_GetHostObjectEnumerator, SLOT_GetHostObjectAsyncEnumerator, SLOT_DisposeHostObject,
  SLOT_AsyncDisposeHostObject, SLOT_GetFastHostObjectNamedProperty, SLOT_SetFastHostObjectNamedProperty,
  SLOT_QueryFastHostObjectNamedProperty, SLOT_DeleteFastHostObjectNamedProperty,
  SLOT_GetFastHostObjectPropertyNames, SLOT_GetFastHostObjectIndexedProperty,
  SLOT_SetFastHostObjectIndexedProperty, SLOT_QueryFastHostObjectIndexedProperty,
  SLOT_DeleteFastHostObjectIndexedProperty, SLOT_GetFastHostObjectPropertyIndices, SLOT_InvokeFastHostObject,
  SLOT_GetFastHostObjectEnumerator, SLOT_GetFastHostObjectAsyncEnumerator, SLOT_DisposeFastHostObject,
  SLOT_AsyncDisposeFastHostObject, SLOT_QueueNativeCallback, SLOT_CreateNativeCallbackTimer,
  SLOT_ChangeNativeCallbackTimer, SLOT_DestroyNativeCallbackTimer, SLOT_LoadModule, SLOT_CreateModuleContext,
  SLOT_WriteBytesToStream, SLOT_GetGlobalFlags, SLOT_GetDefaultStackSize, SLOT_InvokePromiseHook,
  SLOT_InvokePromiseRejectionCallback,
  SLOTS
};

enum { WIRE_NONEXISTENT, WIRE_UNDEFINED, WIRE_NULL_VALUE, WIRE_BOOLEAN, WIRE_NUMBER, WIRE_STRING, WIRE_DATE_TIME, WIRE_BIG_INT, WIRE_V8_OBJECT, WIRE_HOST_OBJECT };
enum { SUBTYPE_FUNCTION = 1, SUBTYPE_ARRAY_BUFFER = 5 };
enum { FLAG_FAST = 1 };

/* A value on its way in or out. */
typedef struct Wire {
  uint8_t type;
  uint8_t subtype;
  uint16_t flags;
  int32_t length;
  union {
    int32_t integer;
    double number;
    const uint16_t *text;
    void *object;
  } as;
} Wire;

typedef struct Function {
  TriangleFunction call;
  void *user;
  /* What V8 made of it, which it asks for again. */
  void *cached;
  struct Function *next;
} Function;

/* Something that V8 wants to have done by another thread, now or at a time. */
typedef struct Job {
  void *callback;
  double due;
  /* Milliseconds, or less than 0 for once. */
  double period;
  bool is_timer;
  bool cancelled;
  /* How many threads are in its callback. */
  int running;
  struct Job *next;
} Job;

typedef struct Engine {
  void *isolate;
  void *context;
  TriangleReport report;
  void *report_user;
  Function *functions;
  /* Set by an error in what runs now. */
  bool failed;
  /* What `call` gave last. */
  char *text;
  size_t text_room;
  void *arguments;
  void *result;
} Engine;

/* What a call into V8 has to do while it is locked. */
typedef struct Work {
  Engine *engine;
  const char *name;
  const char *source;
  size_t length;
  TriangleFunction function;
  void *function_user;
  const TriangleValue *values;
  uint32_t count;
  TriangleValue *result;
} Work;

/* The functions of the library that this file calls. */
#define FUNCTIONS(X)                                                                                                     \
  X(const uint16_t *, V8SplitProxyNative_GetVersion, (void))                                                             \
  X(void **, V8SplitProxyManaged_SetMethodTable, (void **))                                                              \
  X(void, V8Environment_InitializeICU, (const char *, uint32_t))                                                         \
  X(void *, Memory_Allocate, (size_t))                                                                                   \
  X(void *, StdString_New, (const uint16_t *, int32_t))                                                                  \
  X(const uint16_t *, StdString_GetValue, (const void *, int32_t *))                                                     \
  X(void, StdString_Delete, (void *))                                                                                    \
  X(void *, StdV8ValueArray_New, (int32_t))                                                                              \
  X(void, StdV8ValueArray_SetElementCount, (void *, int32_t))                                                            \
  X(void *, StdV8ValueArray_GetData, (void *))                                                                           \
  X(void, StdV8ValueArray_Delete, (void *))                                                                              \
  X(void *, V8Value_New, (void))                                                                                         \
  X(void, V8Value_SetUndefined, (void *))                                                                                \
  X(void, V8Value_SetNumber, (void *, double))                                                                           \
  X(void, V8Value_SetString, (void *, const uint16_t *, int32_t))                                                        \
  X(void, V8Value_SetHostObject, (void *, void *, uint8_t, uint16_t))                                                    \
  X(void, V8Value_Decode, (const void *, Wire *))                                                                        \
  X(void, V8Value_Delete, (void *))                                                                                      \
  X(void *, V8Isolate_Create, (const void *, int32_t, int32_t, double, uint64_t, int32_t, int32_t))                      \
  X(void *, V8Isolate_CreateContext, (const void *, void *, const void *, int32_t, int32_t))                             \
  X(void, V8Context_InvokeWithLockWithArg, (const void *, void *, void *))                                               \
  X(void, V8Context_GetRootItem, (const void *, void *))                                                                 \
  X(void, V8Context_AddGlobalItem, (const void *, const void *, const void *, int8_t))                                   \
  X(void, V8Context_ExecuteCode, (const void *, void *, void *, uint64_t, int32_t, void *, const void *, int8_t, void *)) \
  X(void, V8Object_InvokeMethod, (const void *, const void *, const void *, void *))                                     \
  X(void, V8Object_InvokeWithArrayBufferOrViewData, (const void *, void *))                                              \
  X(void, V8Object_GetArrayBufferOrViewInfo, (const void *, void *, uint64_t *, uint64_t *, uint64_t *))                 \
  X(void, NativeCallback_Invoke, (const void *))                                                                         \
  X(void, V8Entity_Release, (void *))                                                                                    \
  X(void, V8Entity_DestroyHandle, (void *))                                                                              \
  X(void, HostException_Schedule, (void *, void *))

#define DECLARE(result, name, parameters) static result(*name) parameters;
FUNCTIONS(DECLARE)

/* The library is there once for a program, and so is what it calls back. */
static struct {
  void *library;
  void *slots[SLOTS];
  Engine *engine;
  Lock lock;
  Signal changed;
  Job *jobs;
  Thread threads[4];
  int thread_count;
  int idle;
  bool closing;
} v8;

/* ---------------------------------------------------------------------------------------------------- text */

/* UTF-8 to UTF-16. `out` has room for one unit for each byte. */
static int32_t widen(const char *text, size_t length, uint16_t *out) {
  const uint8_t *in = (const uint8_t *)text;
  const uint8_t *end = in + length;
  uint16_t *to = out;
  while (in < end) {
    uint32_t code = *in++;
    if (code >= 0x80) {
      int more = code >= 0xf0 ? 3 : code >= 0xe0 ? 2 : code >= 0xc0 ? 1 : 0;
      code = more == 0 ? 0xfffd : code & (0x3fu >> more);
      for (; more > 0; more--) {
        if (in == end || (*in & 0xc0) != 0x80) {
          code = 0xfffd;
          break;
        }
        code = code << 6 | (*in++ & 0x3f);
      }
    }
    if (code >= 0x10000) {
      *to++ = (uint16_t)(0xd800 + ((code - 0x10000) >> 10));
      *to++ = (uint16_t)(0xdc00 + ((code - 0x10000) & 0x3ff));
    } else {
      *to++ = (uint16_t)code;
    }
  }
  return (int32_t)(to - out);
}

/* UTF-16 to UTF-8 with a zero at the end. `out` has room for 3 bytes for each unit and the zero. */
static size_t narrow(const uint16_t *text, int32_t length, char *out) {
  char *to = out;
  for (int32_t i = 0; i < length; i++) {
    uint32_t code = text[i];
    if (code < 0x80) {
      *to++ = (char)code;
      continue;
    }
    if (code >= 0xd800 && code < 0xe000) {
      bool pair = code < 0xdc00 && i + 1 < length && (text[i + 1] & 0xfc00) == 0xdc00;
      code = pair ? 0x10000 + ((code - 0xd800) << 10) + (text[++i] - 0xdc00u) : 0xfffd;
    }
    if (code < 0x800) {
      *to++ = (char)(0xc0 | code >> 6);
    } else {
      if (code < 0x10000) {
        *to++ = (char)(0xe0 | code >> 12);
      } else {
        *to++ = (char)(0xf0 | code >> 18);
        *to++ = (char)(0x80 | (code >> 12 & 0x3f));
      }
      *to++ = (char)(0x80 | (code >> 6 & 0x3f));
    }
    *to++ = (char)(0x80 | (code & 0x3f));
  }
  *to = 0;
  return (size_t)(to - out);
}

static void *new_string(const char *text, size_t length) {
  uint16_t few[256] = {0};
  uint16_t *units = length <= 256 ? few : malloc(length * sizeof *units);
  if (units == NULL) return StdString_New(few, 0);
  void *string = StdString_New(units, widen(text, length, units));
  if (units != few) free(units);
  return string;
}

static char *copy_string(const void *string) {
  int32_t length = 0;
  const uint16_t *units = StdString_GetValue(string, &length);
  char *text = malloc((size_t)length * 3 + 1);
  if (text != NULL) narrow(units, length, text);
  return text;
}

/* ---------------------------------------------------------------------------------- what V8 has others do */

static Job *next_job(double now, double *wait) {
  Job *best = NULL;
  *wait = -1;
  for (Job *job = v8.jobs; job != NULL; job = job->next) {
    /* Nothing is due without an end. What is running can only be thrown away afterwards. */
    if (isinf(job->due) || (job->cancelled && job->running > 0)) continue;
    if (best == NULL || job->due < best->due) best = job;
  }
  if (best == NULL) return NULL;
  if (best->due > now) {
    *wait = best->due - now;
    return NULL;
  }
  Job **at = &v8.jobs;
  while (*at != best) at = &(*at)->next;
  *at = best->next;
  return best;
}

static void add_job(Job *job) {
  /* At the end, so that those for the same moment keep their order. */
  Job **at = &v8.jobs;
  while (*at != NULL) at = &(*at)->next;
  job->next = NULL;
  *at = job;
}

static void free_job(Job *job) {
  V8Entity_DestroyHandle(job->callback);
  free(job);
}

static void work(void *user) {
  (void)user;
  /* Each thread has a table of its own. */
  V8SplitProxyManaged_SetMethodTable(v8.slots);
  lock_take(&v8.lock);
  while (!v8.closing) {
    double wait;
    Job *job = next_job(triangle_now(), &wait);
    if (job == NULL) {
      signal_wait(&v8.changed, &v8.lock, wait);
      continue;
    }
    if (!job->is_timer) {
      lock_give(&v8.lock);
      NativeCallback_Invoke(job->callback);
      free_job(job);
      lock_take(&v8.lock);
      continue;
    }
    if (job->cancelled) {
      lock_give(&v8.lock);
      free_job(job);
      lock_take(&v8.lock);
      continue;
    }
    /* It stays in the list, because V8 can still change or end it, also from inside of the call. */
    job->due = job->period > 0 ? triangle_now() + job->period : INFINITY;
    add_job(job);
    job->running++;
    lock_give(&v8.lock);
    NativeCallback_Invoke(job->callback);
    lock_take(&v8.lock);
    job->running--;
  }
  lock_give(&v8.lock);
}

static Job *new_job(void *callback, double delay, double period, bool is_timer) {
  Job *job = calloc(1, sizeof *job);
  if (job == NULL) return NULL;
  *job = (Job){.callback = callback, .due = triangle_now() + delay, .period = period, .is_timer = is_timer};
  lock_take(&v8.lock);
  add_job(job);
  signal_one(&v8.changed);
  lock_give(&v8.lock);
  return job;
}

static void on_queue(void *callback) { new_job(callback, 0, -1, false); }
static void *on_timer(int32_t delay, int32_t period, void *callback) {
  return new_job(callback, delay < 0 ? INFINITY : delay, period, true);
}
static int8_t on_change_timer(void *timer, int32_t delay, int32_t period) {
  Job *job = timer;
  lock_take(&v8.lock);
  job->due = delay < 0 ? INFINITY : triangle_now() + delay;
  job->period = period;
  signal_one(&v8.changed);
  lock_give(&v8.lock);
  return 1;
}
static void on_end_timer(void *timer) {
  Job *job = timer;
  if (job == NULL) return;
  lock_take(&v8.lock);
  job->cancelled = true;
  job->due = 0;
  signal_one(&v8.changed);
  lock_give(&v8.lock);
}

/* --------------------------------------------------------------------------------------------- calls to C */

/* Reads a value that a script has given. A text has to be freed. */
static TriangleValue read_value(const Wire *wire, char **text) {
  TriangleValue value = {.kind = TRIANGLE_NOTHING};
  switch (wire->type) {
    case WIRE_BOOLEAN:
      return number_value(wire->as.integer != 0);
    case WIRE_NUMBER:
      return number_value(wire->as.number);
    case WIRE_STRING:
      *text = malloc((size_t)wire->length * 3 + 1);
      if (*text == NULL) return value;
      value.kind = TRIANGLE_TEXT;
      value.length = (uint32_t)narrow(wire->as.text, wire->length, *text);
      value.as.text = *text;
      return value;
    case WIRE_V8_OBJECT:
      if (wire->subtype < SUBTYPE_ARRAY_BUFFER) return value;
      {
        void *data = NULL;
        uint64_t offset = 0;
        uint64_t size = 0;
        uint64_t length = 0;
        void *buffer = V8Value_New();
        V8Object_GetArrayBufferOrViewInfo(wire->as.object, buffer, &offset, &size, &length);
        V8Value_Delete(buffer);
        V8Object_InvokeWithArrayBufferOrViewData(wire->as.object, &data);
        value.kind = TRIANGLE_BYTES;
        value.length = (uint32_t)size;
        value.as.bytes = data;
      }
      return value;
    default:
      return value;
  }
}

static void on_call(void *object, int8_t as_constructor, int32_t count, const Wire *given, Wire *result) {
  (void)as_constructor;
  const Function *function = object;
  TriangleValue values[16];
  char *texts[16];
  if (count > 16) count = 16;
  for (int32_t i = 0; i < count; i++) {
    texts[i] = NULL;
    values[i] = read_value(&given[i], &texts[i]);
  }
  TriangleValue answer = {.kind = TRIANGLE_NOTHING};
  function->call(function->user, values, (uint32_t)count, &answer);
  *result = (Wire){.type = WIRE_UNDEFINED};
  if (answer.kind == TRIANGLE_NUMBER) {
    result->type = WIRE_NUMBER;
    result->as.number = answer.as.number;
  } else if (answer.kind == TRIANGLE_TEXT) {
    uint16_t *units = Memory_Allocate((size_t)answer.length * sizeof *units + sizeof *units);
    result->type = WIRE_STRING;
    result->length = widen(answer.as.text, answer.length, units);
    result->as.text = units;
  } else if (answer.kind == TRIANGLE_ERROR) {
    void *message = new_string(answer.as.text, answer.length);
    void *nothing = V8Value_New();
    HostException_Schedule(message, nothing);
    StdString_Delete(message);
    V8Value_Delete(nothing);
  }
  for (int32_t i = 0; i < count; i++) free(texts[i]);
}

/* ------------------------------------------------------------------------------------ the rest of the table */

static void on_nothing(void) {}
static uint32_t on_zero(void) { return 0; }
static uint32_t on_cache_size(void) { return 16; }
static void on_message(const void *message) {
  char *text = copy_string(message);
  v8.engine->failed = true;
  v8.engine->report(v8.engine->report_user, text != NULL ? text : "", "");
  free(text);
}
static void on_error(const void *name, const void *message, const void *stack, int8_t is_fatal, int8_t started,
                     const void *exception, const void *inner) {
  (void)name, (void)is_fatal, (void)started, (void)exception, (void)inner;
  char *text = copy_string(message);
  char *trace = copy_string(stack);
  v8.engine->failed = true;
  v8.engine->report(v8.engine->report_user, text != NULL ? text : "", trace != NULL ? trace : "");
  free(text);
  free(trace);
}
static void on_action(void (*action)(void *), void *user) { action(user); }
static void on_data(void *data, void *to) { *(void **)to = data; }
static void *on_new_cache(void) { return &v8; }
static void on_keep(void *cache, void *object, void *made) {
  (void)cache;
  ((Function *)object)->cached = made;
}
static void *on_kept(void *cache, void *object) {
  (void)cache;
  return ((Function *)object)->cached;
}
static int8_t on_drop(void *cache, void *object) {
  (void)cache;
  Function *function = object;
  int8_t had = function->cached != NULL;
  function->cached = NULL;
  return had;
}
static void *on_hold(void *object) { return object; }
static int32_t on_invocability(void *object) {
  (void)object;
  return 1;
}
static void on_property(void *object, const void *name, Wire *value, int8_t *cacheable) {
  (void)object, (void)name;
  *value = (Wire){.type = WIRE_NONEXISTENT};
  *cacheable = 1;
}

static void fill_table(void) {
  for (int i = 0; i < SLOTS; i++) v8.slots[i] = (void *)on_nothing;
  v8.slots[SLOT_ScheduleInvalidOperationException] = (void *)on_message;
  v8.slots[SLOT_ScheduleScriptEngineException] = (void *)on_error;
  v8.slots[SLOT_ScheduleScriptInterruptedException] = (void *)on_error;
  v8.slots[SLOT_InvokeHostActionWithArg] = (void *)on_action;
  v8.slots[SLOT_ProcessArrayBufferOrViewData] = (void *)on_data;
  v8.slots[SLOT_CreateV8ObjectCache] = (void *)on_new_cache;
  v8.slots[SLOT_CacheV8Object] = (void *)on_keep;
  v8.slots[SLOT_GetCachedV8Object] = (void *)on_kept;
  v8.slots[SLOT_RemoveV8ObjectCacheEntry] = (void *)on_drop;
  v8.slots[SLOT_GetMaxScriptCacheSize] = (void *)on_cache_size;
  v8.slots[SLOT_GetMaxModuleCacheSize] = (void *)on_cache_size;
  v8.slots[SLOT_AddRefHostObject] = (void *)on_hold;
  v8.slots[SLOT_GetHostObjectInvocability] = (void *)on_invocability;
  v8.slots[SLOT_GetFastHostObjectNamedProperty] = (void *)on_property;
  v8.slots[SLOT_QueryFastHostObjectNamedProperty] = (void *)on_zero;
  v8.slots[SLOT_QueryFastHostObjectIndexedProperty] = (void *)on_zero;
  v8.slots[SLOT_InvokeFastHostObject] = (void *)on_call;
  v8.slots[SLOT_QueueNativeCallback] = (void *)on_queue;
  v8.slots[SLOT_CreateNativeCallbackTimer] = (void *)on_timer;
  v8.slots[SLOT_ChangeNativeCallbackTimer] = (void *)on_change_timer;
  v8.slots[SLOT_DestroyNativeCallbackTimer] = (void *)on_end_timer;
  v8.slots[SLOT_GetGlobalFlags] = (void *)on_zero;
  v8.slots[SLOT_GetDefaultStackSize] = (void *)on_zero;
}

/* ----------------------------------------------------------------------------------------------- the engine */

static bool locked(Engine *engine, void (*action)(void *), Work *what) {
  what->engine = engine;
  engine->failed = false;
  V8Context_InvokeWithLockWithArg(engine->context, (void *)action, what);
  return !engine->failed;
}

static void engine_close(void *user) {
  Engine *engine = user;
  if (engine->context != NULL) {
    V8Value_Delete(engine->result);
    StdV8ValueArray_Delete(engine->arguments);
    V8Entity_Release(engine->context);
    V8Entity_DestroyHandle(engine->context);
  }
  if (engine->isolate != NULL) {
    V8Entity_Release(engine->isolate);
    V8Entity_DestroyHandle(engine->isolate);
  }
  lock_take(&v8.lock);
  v8.closing = true;
  signal_all(&v8.changed);
  lock_give(&v8.lock);
  for (int i = 0; i < v8.thread_count; i++) thread_join(v8.threads[i]);
  v8.thread_count = 0;
  while (v8.jobs != NULL) {
    Job *job = v8.jobs;
    v8.jobs = job->next;
    free_job(job);
  }
  for (Function *function = engine->functions; function != NULL;) {
    Function *next = function->next;
    free(function);
    function = next;
  }
  free(engine->text);
  free(engine);
  v8.engine = NULL;
}

static void *engine_open(void *user, TriangleReport report, void *report_user) {
  (void)user;
  if (v8.engine != NULL) {
    report(report_user, "V8 can only run one game at a time", "");
    return NULL;
  }
  Engine *engine = calloc(1, sizeof *engine);
  if (engine == NULL) return NULL;
  engine->report = report;
  engine->report_user = report_user;
  v8.engine = engine;
  v8.closing = false;
  V8SplitProxyManaged_SetMethodTable(v8.slots);
  /* They compile scripts and clean up. More of them don't make a game faster. */
  int count = machine_threads() - 1;
  count = count < 1 ? 1 : count > 4 ? 4 : count;
  while (v8.thread_count < count && thread_open(&v8.threads[v8.thread_count], work, NULL)) v8.thread_count++;
  void *name = new_string("game", 4);
  engine->isolate = V8Isolate_Create(name, -1, -1, 0, UINT64_MAX, 0, 0);
  if (engine->isolate != NULL) engine->context = V8Isolate_CreateContext(engine->isolate, engine, name, 0, 0);
  StdString_Delete(name);
  if (engine->context == NULL) {
    engine_close(engine);
    return NULL;
  }
  engine->result = V8Value_New();
  engine->arguments = StdV8ValueArray_New(0);
  return engine;
}

static void do_provide(void *user) {
  Work *what = user;
  Function *function = calloc(1, sizeof *function);
  if (function == NULL) return;
  *function = (Function){what->function, what->function_user, NULL, what->engine->functions};
  what->engine->functions = function;
  void *value = V8Value_New();
  void *name = new_string(what->name, strlen(what->name));
  V8Value_SetHostObject(value, function, SUBTYPE_FUNCTION, FLAG_FAST);
  V8Context_AddGlobalItem(what->engine->context, name, value, 0);
  StdString_Delete(name);
  V8Value_Delete(value);
}
static bool engine_provide(void *engine, const char *name, TriangleFunction function, void *function_user) {
  Work what = {.name = name, .function = function, .function_user = function_user};
  return locked(engine, do_provide, &what);
}

static void do_run(void *user) {
  Work *what = user;
  static uint64_t id;
  void *name = new_string(what->name, strlen(what->name));
  void *map = new_string("", 0);
  void *code = new_string(what->source, what->length);
  V8Context_ExecuteCode(what->engine->context, name, map, ++id, 0, NULL, code, 0, what->engine->result);
  V8Value_SetUndefined(what->engine->result);
  StdString_Delete(name);
  StdString_Delete(map);
  StdString_Delete(code);
}
static bool engine_run(void *engine, const char *name, const char *source, size_t length) {
  Work what = {.name = name, .source = source, .length = length};
  return locked(engine, do_run, &what);
}

static void do_call(void *user) {
  Work *what = user;
  Engine *engine = what->engine;
  Wire global;
  void *root = V8Value_New();
  V8Context_GetRootItem(engine->context, root);
  V8Value_Decode(root, &global);
  StdV8ValueArray_SetElementCount(engine->arguments, (int32_t)what->count);
  char *data = StdV8ValueArray_GetData(engine->arguments);
  for (uint32_t i = 0; i < what->count; i++) {
    const TriangleValue *value = &what->values[i];
    /* A value of V8 has 16 bytes, as here. */
    void *to = data + 16 * (size_t)i;
    if (value->kind == TRIANGLE_NUMBER) {
      V8Value_SetNumber(to, value->as.number);
    } else if (value->kind == TRIANGLE_TEXT) {
      uint16_t *units = malloc(((size_t)value->length + 1) * sizeof *units);
      if (units != NULL) V8Value_SetString(to, units, widen(value->as.text, value->length, units));
      free(units);
    } else {
      V8Value_SetUndefined(to);
    }
  }
  void *name = new_string(what->name, strlen(what->name));
  V8Object_InvokeMethod(global.as.object, name, engine->arguments, engine->result);
  StdString_Delete(name);
  V8Entity_DestroyHandle(global.as.object);
  V8Value_Delete(root);
  if (what->result != NULL && !engine->failed) {
    Wire wire;
    V8Value_Decode(engine->result, &wire);
    if (wire.type == WIRE_NUMBER) {
      *what->result = number_value(wire.as.number);
    } else if (wire.type == WIRE_BOOLEAN) {
      *what->result = number_value(wire.as.integer != 0);
    } else if (wire.type == WIRE_STRING) {
      size_t room = (size_t)wire.length * 3 + 1;
      if (room > engine->text_room) {
        free(engine->text);
        engine->text = malloc(room);
        engine->text_room = engine->text != NULL ? room : 0;
      }
      if (engine->text != NULL) {
        what->result->kind = TRIANGLE_TEXT;
        what->result->length = (uint32_t)narrow(wire.as.text, wire.length, engine->text);
        what->result->as.text = engine->text;
      }
    } else if (wire.type == WIRE_V8_OBJECT) {
      V8Entity_DestroyHandle(wire.as.object);
    }
  }
  V8Value_SetUndefined(engine->result);
}
static bool engine_call(void *engine, const char *name, const TriangleValue *values, uint32_t count, TriangleValue *result) {
  Work what = {.name = name, .values = values, .count = count, .result = result};
  if (result != NULL) *result = (TriangleValue){.kind = TRIANGLE_NOTHING};
  return locked(engine, do_call, &what);
}

static const TriangleScripts scripts = {
    .size = sizeof(TriangleScripts),
    .name = NAME,
    .open = engine_open,
    .provide = engine_provide,
    .run = engine_run,
    .call = engine_call,
    .close = engine_close,
};

/* What V8 knows about languages is in a file beside it. Without that, `Intl` and `normalize` throw errors. */
static void load_languages(const char *path) {
  const char *slash = strrchr(path, '/');
  const char *back = strrchr(path, '\\');
  if (back > slash) slash = back;
  size_t folder = slash == NULL ? 0 : (size_t)(slash - path) + 1;
  char *name = malloc(folder + sizeof "icudtl.dat");
  if (name == NULL) return;
  memcpy(name, path, folder);
  strcpy(name + folder, "icudtl.dat");
  size_t length = 0;
  char *data = file_read(name, &length);
  free(name);
  if (data == NULL) return;
  V8Environment_InitializeICU(data, (uint32_t)length);
  free(data);
}

const TriangleScripts *triangle_v8(const char *path) {
  if (v8.library != NULL) return &scripts;
  void *library = library_open(path);
  if (library == NULL) {
    set_error("V8 isn't there, or the system can't load it: %s", path);
    return NULL;
  }
#define LOAD(result, name, parameters)                                                  \
  name = (result(*) parameters)library_symbol(library, #name);                          \
  if (name == NULL) {                                                                   \
    set_error("%s isn't the library of ClearScript " VERSION ": it has no " #name, path); \
    return NULL;                                                                        \
  }
  FUNCTIONS(LOAD)
  char version[32] = "";
  const uint16_t *found = V8SplitProxyNative_GetVersion();
  for (int i = 0; i < 31 && found[i] != 0; i++) version[i] = (char)found[i], version[i + 1] = 0;
  if (strcmp(version, VERSION) != 0) {
    set_error("%s is from ClearScript %s, but this needs " VERSION, path, version);
    return NULL;
  }
  lock_open(&v8.lock);
  signal_open(&v8.changed);
  fill_table();
  load_languages(path);
  v8.library = library;
  return &scripts;
}
