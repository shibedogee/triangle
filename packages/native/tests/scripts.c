/* Tests an engine for JavaScript: the same for each. The first argument is the path of V8's library. */
#include "../include/triangle_native.h"

#include <stdio.h>
#include <string.h>

static int failures;
static char last_error[512];
static char seen[4096];

#define CHECK(condition) \
  if (!(condition)) printf("  line %d: %s\n", __LINE__, #condition), failures++

static void report(void *user, const char *message, const char *stack) {
  (void)user;
  snprintf(last_error, sizeof last_error, "%s | %s", message, stack);
}

static void note(void *user, const TriangleValue *values, uint32_t count, TriangleValue *result) {
  (void)result;
  char *to = seen + strlen(seen);
  size_t room = sizeof seen - (size_t)(to - seen);
  if (user != NULL) to += snprintf(to, room, "%s", (const char *)user);
  for (uint32_t i = 0; i < count; i++) {
    room = sizeof seen - (size_t)(to - seen);
    switch (values[i].kind) {
      case TRIANGLE_NUMBER: to += snprintf(to, room, "%g;", values[i].as.number); break;
      case TRIANGLE_TEXT: to += snprintf(to, room, "%.*s;", (int)values[i].length, values[i].as.text); break;
      case TRIANGLE_BYTES: to += snprintf(to, room, "[%u %u];", values[i].length, values[i].length ? *(uint8_t *)values[i].as.bytes : 0); break;
      default: to += snprintf(to, room, "-;"); break;
    }
  }
}
static void add_one(void *user, const TriangleValue *values, uint32_t count, TriangleValue *result) {
  (void)user, (void)count;
  *result = (TriangleValue){.kind = TRIANGLE_NUMBER, .as.number = values[0].as.number + 1};
}
static void greet(void *user, const TriangleValue *values, uint32_t count, TriangleValue *result) {
  (void)user, (void)count, (void)values;
  static const char text[] = "Gr\xc3\xbc\xc3\x9f \xf0\x9f\x98\x80";
  *result = (TriangleValue){.kind = TRIANGLE_TEXT, .length = sizeof text - 1, .as.text = text};
}
static void refuse(void *user, const TriangleValue *values, uint32_t count, TriangleValue *result) {
  (void)user, (void)count, (void)values;
  *result = (TriangleValue){.kind = TRIANGLE_ERROR, .length = 7, .as.text = "refused"};
}
static void fill(void *user, const TriangleValue *values, uint32_t count, TriangleValue *result) {
  (void)user, (void)count, (void)result;
  memset(values[0].as.bytes, 7, values[0].length);
}
static uint8_t *kept;
static void keep(void *user, const TriangleValue *values, uint32_t count, TriangleValue *result) {
  (void)user, (void)count, (void)result;
  kept = values[0].as.bytes;
}

static bool run(const TriangleScripts *scripts, void *engine, const char *source) {
  seen[0] = last_error[0] = 0;
  return scripts->run(engine, "test.js", source, strlen(source));
}

static void test(const TriangleScripts *scripts) {
  printf("%s\n", scripts->name);
  double begin = triangle_now();
  void *engine = scripts->open(scripts->user, report, NULL);
  CHECK(engine != NULL);
  if (engine == NULL) return;
  printf("  open in %.1f ms\n", triangle_now() - begin);
  CHECK(scripts->provide(engine, "note", note, NULL));
  CHECK(scripts->provide(engine, "noteToo", note, "too "));
  CHECK(scripts->provide(engine, "addOne", add_one, NULL));
  CHECK(scripts->provide(engine, "greet", greet, NULL));
  CHECK(scripts->provide(engine, "refuse", refuse, NULL));
  CHECK(scripts->provide(engine, "fill", fill, NULL));
  CHECK(scripts->provide(engine, "keep", keep, NULL));

  CHECK(run(scripts, engine, "note(1.5, 'a\xc3\xa4\xf0\x9f\x98\x80', true, undefined, null, {}); noteToo(2);"));
  CHECK(strcmp(seen, "1.5;a\xc3\xa4\xf0\x9f\x98\x80;1;-;-;-;too 2;") == 0);
  CHECK(run(scripts, engine, "const h = greet(); note(h, h.length, addOne(41))"));
  CHECK(strcmp(seen, "Gr\xc3\xbc\xc3\x9f \xf0\x9f\x98\x80;7;42;") == 0);
  CHECK(run(scripts, engine, "const b = new Uint8Array(8); fill(b.subarray(2, 5)); note(b.join(''), b.subarray(2), b.buffer)"));
  CHECK(strcmp(seen, "00777000;[6 7];[8 0];") == 0);
  CHECK(run(scripts, engine, "try { refuse() } catch (error) { note(error instanceof Error, String(error.message)) }"));
  CHECK(strncmp(seen, "1;", 2) == 0 && strstr(seen, "refused") != NULL);

  /* Bytes stay in their place. */
  CHECK(run(scripts, engine, "globalThis.big = new ArrayBuffer(1 << 20); keep(big); for (let i = 0; i < 200; i++) new Uint8Array(1 << 18)"));
  kept[12345] = 99;
  CHECK(run(scripts, engine, "note(new Uint8Array(big)[12345])"));
  CHECK(strcmp(seen, "99;") == 0);

  /* Promises go on before `run` and `call` return. */
  CHECK(run(scripts, engine, "globalThis.later = async (n) => { await null; await null; note('late', n); }; globalThis.twice = (n) => { later(n); return 2 * n; }; globalThis.name2 = (t) => t + '\xc3\xa4'"));
  TriangleValue result;
  TriangleValue number = {.kind = TRIANGLE_NUMBER, .as.number = 21};
  CHECK(scripts->call(engine, "twice", &number, 1, &result));
  CHECK(result.kind == TRIANGLE_NUMBER && result.as.number == 42);
  CHECK(strcmp(seen, "late;21;") == 0);
  TriangleValue text = {.kind = TRIANGLE_TEXT, .length = 3, .as.text = "abc"};
  CHECK(scripts->call(engine, "name2", &text, 1, &result));
  CHECK(result.kind == TRIANGLE_TEXT && result.length == 5 && strcmp(result.as.text, "abc\xc3\xa4") == 0);

  CHECK(!run(scripts, engine, "function deep() { throw new TypeError('wrong') }\ndeep()"));
  CHECK(strstr(last_error, "wrong") != NULL && strstr(last_error, "deep") != NULL && strstr(last_error, "test.js:1") != NULL);
  CHECK(!run(scripts, engine, "note(1"));
  CHECK(strstr(last_error, "SyntaxError") != NULL);
  CHECK(!scripts->call(engine, "nobody", NULL, 0, NULL));
  CHECK(run(scripts, engine, "note(1)"));

  /* What the engine and its modules use. */
  CHECK(run(scripts, engine,
            "class A { #p = 1; static s = 3; get p() { return this.#p ?\?= 2 } static { A.t = 4 } }"
            "note(new A().p, A.s, A.t, [3, 1, 2].toSorted().join(''), [1, 2, 3].findLast((n) => n < 3), Object.hasOwn({ a: 1 }, 'a'),"
            "/(?<year>\\d+)/v.exec('x2026').groups.year, 'a-b'.replaceAll('-', '+'), Object.groupBy([1, 2], (n) => n % 2)[1].length)"));
  CHECK(strcmp(seen, "1;3;4;123;2;1;2026;a+b;1;") == 0);
  CHECK(run(scripts, engine,
            "note('e\xcc\x81'.normalize('NFC').length, '\xc3\xa9'.toUpperCase(), /\\p{L}/u.test('\xc3\xa9'), (1234.5).toFixed(1), "
            "new Date(0).toISOString())"));
  CHECK(strcmp(seen, "1;\xc3\x89;1;1234.5;1970-01-01T00:00:00.000Z;") == 0);
  CHECK(run(scripts, engine, "note(typeof WebAssembly, typeof Intl, typeof Intl === 'object' ? new Intl.Segmenter('en').segment('a\xcc\x80""b').containing(0).segment.length : 0)"));
  printf("  WebAssembly, Intl, letters: %s\n", seen);

  begin = triangle_now();
  CHECK(run(scripts, engine, "let x = 0; for (let i = 0; i < 1e6; i++) x = addOne(x); note(x)"));
  printf("  a call of C takes %.0f ns, ", triangle_now() - begin);
  begin = triangle_now();
  for (int i = 0; i < 100000; i++) scripts->call(engine, "twice2", &number, 1, NULL), i += failures > 0 ? 1 : 0;
  printf("a call of JavaScript that fails %.0f ns\n", (triangle_now() - begin) * 10);
  scripts->close(engine);

  engine = scripts->open(scripts->user, report, NULL);
  CHECK(engine != NULL && scripts->provide(engine, "note", note, NULL) && run(scripts, engine, "note(typeof addOne)"));
  CHECK(strcmp(seen, "undefined;") == 0);
  if (engine != NULL) scripts->close(engine);
}

int main(int count, char **arguments) {
  setvbuf(stdout, NULL, _IONBF, 0);
  if (count > 1) {
    const TriangleScripts *v8 = triangle_v8(arguments[1]);
    if (v8 == NULL) printf("%s\n", triangle_error()), failures++;
    else test(v8);
  }
  if (triangle_quickjs() != NULL) test(triangle_quickjs());
  printf(failures == 0 ? "ok\n" : "%d failures\n", failures);
  return failures != 0;
}
