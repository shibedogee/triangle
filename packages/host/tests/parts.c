/* Tests of the parts that need no window: JSON, paths, ports and the web server. */
#include "../src/buffer.h"
#include "../src/json.h"
#include "../src/platform.h"
#include "../src/server.h"
#include "check.h"

#include <stdlib.h>

static const char *quoted(const char *text) {
  static buffer out;
  out.size = 0;
  json_quote(&out, text);
  return buffer_text(&out);
}

static void test_json(void) {
  CHECK_TEXT(quoted("a \"b\" \\ \n\t\x01 \x7f \xc3\xa9"), "\"a \\\"b\\\" \\\\ \\n\\t\\u0001 \\u007f \xc3\xa9\"");
  /* Broken UTF-8 becomes a replacement sign, or the web view would refuse the whole text. */
  CHECK_TEXT(quoted("a\xff\xc3"), "\"a\xef\xbf\xbd\xef\xbf\xbd\"");
  CHECK_TEXT(quoted("\xed\xa0\x80"), "\"\xef\xbf\xbd\xef\xbf\xbd\xef\xbf\xbd\"");

  const char *good[] = {"null", " {} ", "[]", "[1, -2.5e+3, \"a\\u00e9\\n\", true, false, null]",
                        "{\"a\": {\"b\": [0.1]}, \"c\": \"\xf0\x9f\x98\x80\"}", "0"};
  for (size_t i = 0; i < sizeof good / sizeof *good; i++) CHECK(json_kind(good[i]) != 0);
  const char *bad[] = {"", "{", "[1,]", "{\"a\" 1}", "{a: 1}", "01", "1.", ".5", "+1", "\"a", "\"\n\"", "\"\\x\"",
                       "tru", "1 2", "[1}", "\"\xff\"", "NaN", "'a'", "\"\\u12g4\"", "{\"a\":1,}", "]"};
  for (size_t i = 0; i < sizeof bad / sizeof *bad; i++) {
    if (json_kind(bad[i]) != 0) fprintf(stderr, "taken as JSON: %s\n", bad[i]);
    CHECK(json_kind(bad[i]) == 0);
  }
  CHECK(json_kind(" {\"a\": 1}") == '{');
  CHECK(json_kind("[{}]") == '[');
  char deep[3000];
  memset(deep, '[', sizeof deep - 1);
  deep[sizeof deep - 1] = 0;
  CHECK(json_kind(deep) == 0);

  buffer texts[3] = {0};
  CHECK(json_read_texts("[\"a\nb\"]", texts, 3) == -1);
  CHECK(json_read_texts("[\"message\",\"a\\\"\\u00e9\\ud83d\\ude00\\/\", \"{\\\"x\\\":\\\\n}\"]", texts, 3) == 3);
  CHECK_TEXT(buffer_text(&texts[0]), "message");
  CHECK_TEXT(buffer_text(&texts[1]), "a\"\xc3\xa9\xf0\x9f\x98\x80/");
  CHECK_TEXT(buffer_text(&texts[2]), "{\"x\":\\n}");
  CHECK(json_read_texts("[\"a\"]", texts, 3) == 1);
  CHECK(json_read_texts("[\"a\", 1]", texts, 3) == -1);
  CHECK(json_read_texts("[\"a\",\"b\",\"c\",\"d\"]", texts, 3) == -1);
  /* Half of a pair stands for nothing. */
  CHECK(json_read_texts("[\"\\ud83d!\"]", texts, 3) == 1);
  CHECK_TEXT(buffer_text(&texts[0]), "\xef\xbf\xbd!");
  for (int i = 0; i < 3; i++) buffer_free(&texts[i]);
}

static const char *path_of(const char *target) {
  static buffer path;
  path.size = 0;
  return server_read_path(target, "/key/", &path) ? buffer_text(&path) : NULL;
}

static void test_paths(void) {
  CHECK_TEXT(path_of("/key/"), "index.html");
  CHECK_TEXT(path_of("/key/?x=1"), "index.html");
  CHECK_TEXT(path_of("/key/game/a%20%231.png?v#h"), "game/a #1.png");
  CHECK_TEXT(path_of("/key/a..b/.x"), "a..b/.x");
  const char *bad[] = {"/", "/key", "/other/index.html", "/key/../secret", "/key/a/../../b", "/key/a/%2e%2e/b",
                       "/key/..", "/key//etc/passwd", "/key/a\\b", "/key/C:/x", "/key/a%00b", "/key/%2", "/key/%zz",
                       "/key/a/./b", "/key/a//b", "/key/a/"};
  for (size_t i = 0; i < sizeof bad / sizeof *bad; i++) {
    if (path_of(bad[i]) != NULL) fprintf(stderr, "taken as a path: %s\n", bad[i]);
    CHECK(path_of(bad[i]) == NULL);
  }
  CHECK_TEXT(server_type_of("a/b.JS"), "text/javascript; charset=utf-8");
  CHECK_TEXT(server_type_of("x.wasm"), "application/wasm");
  CHECK_TEXT(server_type_of("a.b/c"), "application/octet-stream");

  uint16_t port = server_port_of("com.example.game");
  CHECK(port == server_port_of("com.example.game") && port >= 20000 && port < 32768);
  CHECK(port != server_port_of("com.example.other"));
}

static int32_t read_file(void *user, const char *path, buffer *out) {
  ++*(int *)user;
  if (strcmp(path, "index.html") == 0) return buffer_add(out, "<p>hi</p>", 9) ? 1 : -1;
  if (strcmp(path, "big.bin") == 0) {
    static char block[1 << 16];
    memset(block, 'x', sizeof block);
    for (int i = 0; i < 64; i++) buffer_add(out, block, sizeof block);
    return 1;
  }
  return strcmp(path, "broken") == 0 ? -1 : 0;
}

/* Sends a request as it is, and returns the whole answer. */
static size_t ask(uint16_t port, const char *request, buffer *answer) {
  socket_t client = socket_connect(port);
  answer->size = 0;
  if (client == NO_SOCKET) return 0;
  socket_send(client, request, strlen(request));
  char block[4096];
  for (ptrdiff_t got; (got = socket_receive(client, block, sizeof block, 5000)) > 0;) buffer_add(answer, block, (size_t)got);
  socket_close(client);
  return answer->size;
}

static const char *status_of(uint16_t port, const char *method, const char *address, const char *path) {
  static buffer answer;
  static char status[4];
  char request[512];
  const char *key = strchr(address + strlen("http://"), '/');
  snprintf(request, sizeof request, "%s %s%s HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n", method, key, path);
  ask(port, request, &answer);
  snprintf(status, sizeof status, "%.3s", answer.size > 12 ? answer.data + 9 : "");
  return status;
}

static void test_server(void) {
  int reads = 0;
  char error[200] = "";
  uint16_t port = server_port_of("com.example.test-of-triangle-host");
  server *one = server_start(port, read_file, &reads, error, sizeof error);
  CHECK(one != NULL);
  if (one == NULL) {
    fprintf(stderr, "%s\n", error);
    return;
  }
  CHECK(server_port(one) == port);
  const char *address = server_address(one);
  char start[64];
  snprintf(start, sizeof start, "http://127.0.0.1:%d/", port);
  CHECK(strncmp(address, start, strlen(start)) == 0);
  /* Nobody else on the computer can guess the address. */
  CHECK(strlen(address) == strlen(start) + 33);

  /* Someone who says nothing doesn't keep the others waiting. */
  socket_t silent = socket_connect(port);

  buffer answer = {0};
  char request[512];
  snprintf(request, sizeof request, "GET %s HTTP/1.1\r\nHost: x\r\n\r\n", address + strlen(start) - 1);
  ask(port, request, &answer);
  const char *text = buffer_text(&answer);
  CHECK(strncmp(text, "HTTP/1.1 200 OK\r\n", 17) == 0);
  CHECK(strstr(text, "\r\nContent-Type: text/html; charset=utf-8\r\n") != NULL);
  CHECK(strstr(text, "\r\nContent-Length: 9\r\n") != NULL);
  CHECK(strstr(text, "\r\n\r\n<p>hi</p>") != NULL);

  snprintf(request, sizeof request, "HEAD %s HTTP/1.1\r\n\r\n", address + strlen(start) - 1);
  ask(port, request, &answer);
  text = buffer_text(&answer);
  CHECK(strstr(text, "\r\nContent-Length: 9\r\n") != NULL && strcmp(text + strlen(text) - 4, "\r\n\r\n") == 0);

  snprintf(request, sizeof request, "GET %sbig.bin HTTP/1.1\r\n\r\n", address + strlen(start) - 1);
  CHECK(ask(port, request, &answer) > 64 * 65536);
  CHECK_TEXT(status_of(port, "GET", address, "none.png"), "404");
  CHECK_TEXT(status_of(port, "GET", address, "broken"), "500");
  CHECK_TEXT(status_of(port, "POST", address, ""), "405");
  int before = reads;
  CHECK_TEXT(status_of(port, "GET", "http://x/", "index.html"), "404");
  CHECK_TEXT(status_of(port, "GET", address, "../x"), "404");
  CHECK(ask(port, "nonsense\r\n\r\n", &answer) > 0 && strncmp(buffer_text(&answer), "HTTP/1.1 400", 12) == 0);
  CHECK(reads == before);

  /* The port is taken, so a second one says so. With 0 it takes any. */
  CHECK(server_start(port, read_file, &reads, error, sizeof error) == NULL);
  CHECK(error[0] != 0);
  server *two = server_start(0, read_file, &reads, error, sizeof error);
  CHECK(two != NULL && server_port(two) != port && server_port(two) != 0);
  server_stop(two);

  /* Stopping doesn't wait for the silent one, and the port is free again at once. */
  server_stop(one);
  one = server_start(port, read_file, &reads, error, sizeof error);
  CHECK(one != NULL);
  server_stop(one);
  socket_close(silent);
  buffer_free(&answer);
}

int main(void) {
  test_json();
  test_paths();
  test_server();
  if (check_failures == 0) puts("All parts work");
  return check_failures == 0 ? 0 : 1;
}
