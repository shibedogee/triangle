#include "server.h"

#include "platform.h"

#include <stdio.h>
#include <stdlib.h>
#include <string.h>

enum { MOST_CLIENTS = 32, MOST_HEADER = 16 * 1024, PATIENCE = 10 * 1000 };

struct server {
  socket_t listener;
  uint16_t port;
  char key[40];
  char address[80];
  server_read_fn read;
  void *user;
  thread_t thread;
  /* Held while `read` runs. */
  mutex_t reading;
  /* For all below. */
  mutex_t mutex;
  signal_t changed;
  bool stopping;
  int count;
  socket_t clients[MOST_CLIENTS];
};

typedef struct client {
  server *of;
  int place;
} client;

uint16_t server_port_of(const char *name) {
  uint32_t hash = 2166136261u;
  for (const unsigned char *at = (const unsigned char *)name; *at != 0; at++) hash = (hash ^ *at) * 16777619u;
  /* Below the ports that systems give out by themselves, and without those that browsers refuse. */
  return (uint16_t)(20000 + hash % 12768);
}

static int hex_of(char c) {
  return c >= '0' && c <= '9' ? c - '0' : c >= 'a' && c <= 'f' ? c - 'a' + 10 : c >= 'A' && c <= 'F' ? c - 'A' + 10 : -1;
}

bool server_read_path(const char *target, const char *key, buffer *path) {
  size_t key_size = strlen(key);
  if (strncmp(target, key, key_size) != 0) return false;
  for (const char *at = target + key_size; *at != 0 && *at != '?' && *at != '#'; at++) {
    char c = *at;
    if (c == '%') {
      int high = hex_of(at[1]);
      int low = high < 0 ? -1 : hex_of(at[2]);
      if (low < 0) return false;
      c = (char)(high * 16 + low);
      at += 2;
    }
    /* A colon could mean another drive on Windows. */
    if ((unsigned char)c < 0x20 || c == '\\' || c == ':') return false;
    buffer_add(path, &c, 1);
  }
  if (path->size == 0) return buffer_add_text(path, "index.html");
  const char *text = buffer_text(path);
  if (text == NULL) return false;
  for (const char *part = text;; part++) {
    size_t size = strcspn(part, "/");
    if (size == 0 || (part[0] == '.' && (size == 1 || (size == 2 && part[1] == '.')))) return false;
    part += size;
    if (*part == 0) return true;
  }
}

const char *server_type_of(const char *path) {
  static const char *const TYPES[][2] = {
      {"html", "text/html; charset=utf-8"}, {"js", "text/javascript; charset=utf-8"}, {"mjs", "text/javascript; charset=utf-8"},
      {"css", "text/css; charset=utf-8"},   {"json", "application/json"},             {"map", "application/json"},
      {"wasm", "application/wasm"},         {"txt", "text/plain; charset=utf-8"},     {"png", "image/png"},
      {"jpg", "image/jpeg"},                {"jpeg", "image/jpeg"},                   {"webp", "image/webp"},
      {"gif", "image/gif"},                 {"avif", "image/avif"},                   {"svg", "image/svg+xml"},
      {"mp3", "audio/mpeg"},                {"wav", "audio/wav"},                     {"ogg", "audio/ogg"},
      {"m4a", "audio/mp4"},                 {"ttf", "font/ttf"},                      {"otf", "font/otf"},
      {"woff", "font/woff"},                {"woff2", "font/woff2"},
  };
  const char *dot = strrchr(path, '.');
  if (dot != NULL && strchr(dot, '/') == NULL) {
    for (size_t i = 0; i < sizeof TYPES / sizeof *TYPES; i++) {
      const char *a = dot + 1, *b = TYPES[i][0];
      while (*a != 0 && (*a | 0x20) == (*b | 0x20)) a++, b++;
      if (*a == 0 && *b == 0) return TYPES[i][1];
    }
  }
  return "application/octet-stream";
}

static void answer(socket_t to, const char *status, const char *type, const buffer *body, bool with_body) {
  char header[512];
  int size = snprintf(header, sizeof header,
                      "HTTP/1.1 %s\r\nContent-Type: %s\r\nContent-Length: %zu\r\nCache-Control: no-store\r\n"
                      "X-Content-Type-Options: nosniff\r\nReferrer-Policy: no-referrer\r\nConnection: close\r\n\r\n",
                      status, type, body->size);
  if (socket_send(to, header, (size_t)size) && with_body) socket_send(to, body->data, body->size);
}

/* Reads up to the empty line after the header. */
static bool read_header(socket_t from, buffer *header) {
  char block[2048];
  while (header->size < MOST_HEADER) {
    ptrdiff_t got = socket_receive(from, block, sizeof block, PATIENCE);
    if (got <= 0 || !buffer_add(header, block, (size_t)got)) return false;
    if (strstr(buffer_text(header), "\r\n\r\n") != NULL) return true;
  }
  return false;
}

static void serve(server *of, socket_t to) {
  buffer header = {0}, path = {0}, body = {0};
  if (read_header(to, &header)) {
    char *line = header.data;
    line[strcspn(line, "\r\n")] = 0;
    char *target = strchr(line, ' ');
    char *version = target == NULL ? NULL : strchr(target + 1, ' ');
    const char *plain = "text/plain; charset=utf-8";
    if (version == NULL || strncmp(version + 1, "HTTP/1.", 7) != 0) {
      answer(to, "400 Bad Request", plain, &body, false);
    } else {
      *target++ = 0;
      *version = 0;
      bool head = strcmp(line, "HEAD") == 0;
      if (!head && strcmp(line, "GET") != 0) {
        answer(to, "405 Method Not Allowed", plain, &body, false);
      } else if (!server_read_path(target, of->key, &path)) {
        answer(to, "404 Not Found", plain, &body, false);
      } else {
        const char *name = buffer_text(&path);
        mutex_lock(&of->reading);
        int32_t found = name == NULL ? -1 : of->read(of->user, name, &body);
        mutex_unlock(&of->reading);
        if (found > 0 && !body.failed) {
          answer(to, "200 OK", server_type_of(name), &body, !head);
        } else {
          body.size = 0;
          answer(to, found == 0 ? "404 Not Found" : "500 Internal Server Error", plain, &body, false);
        }
      }
    }
  }
  buffer_free(&header);
  buffer_free(&path);
  buffer_free(&body);
}

static void run_client(void *data) {
  client one = *(client *)data;
  free(data);
  server *of = one.of;
  socket_t connection = of->clients[one.place];
  serve(of, connection);
  socket_shut(connection);
  mutex_lock(&of->mutex);
  socket_close(connection);
  of->clients[one.place] = NO_SOCKET;
  of->count--;
  signal_all(&of->changed);
  mutex_unlock(&of->mutex);
}

static void run_server(void *data) {
  server *of = data;
  for (;;) {
    socket_t connection = socket_accept(of->listener);
    /* The program may have too many files open. That can pass. */
    if (connection == NO_SOCKET) thread_sleep(50);
    mutex_lock(&of->mutex);
    while (of->count == MOST_CLIENTS && !of->stopping) signal_wait(&of->changed, &of->mutex);
    if (of->stopping) {
      mutex_unlock(&of->mutex);
      if (connection != NO_SOCKET) socket_close(connection);
      return;
    }
    client *one = connection == NO_SOCKET ? NULL : malloc(sizeof *one);
    if (one != NULL) {
      int place = 0;
      while (of->clients[place] != NO_SOCKET) place++;
      *one = (client){of, place};
      of->clients[place] = connection;
      of->count++;
      if (thread_start_free(run_client, one)) {
        connection = NO_SOCKET;
      } else {
        of->clients[place] = NO_SOCKET;
        of->count--;
        free(one);
      }
    }
    mutex_unlock(&of->mutex);
    if (connection != NO_SOCKET) socket_close(connection);
  }
}

server *server_start(uint16_t port, server_read_fn read, void *user, char *error, size_t error_size) {
  unsigned char secret[16];
  server *of = calloc(1, sizeof *of);
  if (of == NULL || !sockets_open()) {
    snprintf(error, error_size, "The system has no memory or no network left");
    free(of);
    return NULL;
  }
  of->listener = socket_listen(port);
  if (of->listener == NO_SOCKET || !random_bytes(secret, sizeof secret)) {
    snprintf(error, error_size, "Port %u of this computer is taken", (unsigned)port);
    if (of->listener != NO_SOCKET) socket_close(of->listener);
    sockets_close();
    free(of);
    return NULL;
  }
  of->port = socket_port(of->listener);
  of->read = read;
  of->user = user;
  of->key[0] = '/';
  for (size_t i = 0; i < sizeof secret; i++) snprintf(of->key + 1 + 2 * i, 3, "%02x", secret[i]);
  of->key[33] = '/';
  snprintf(of->address, sizeof of->address, "http://127.0.0.1:%u%s", (unsigned)of->port, of->key);
  for (int i = 0; i < MOST_CLIENTS; i++) of->clients[i] = NO_SOCKET;
  mutex_init(&of->reading);
  mutex_init(&of->mutex);
  signal_init(&of->changed);
  if (thread_start(&of->thread, run_server, of)) return of;
  snprintf(error, error_size, "The system has no threads left");
  socket_close(of->listener);
  sockets_close();
  free(of);
  return NULL;
}

void server_stop(server *of) {
  if (of == NULL) return;
  mutex_lock(&of->mutex);
  of->stopping = true;
  for (int i = 0; i < MOST_CLIENTS; i++) {
    if (of->clients[i] != NO_SOCKET) socket_shut(of->clients[i]);
  }
  signal_all(&of->changed);
  mutex_unlock(&of->mutex);
  /* Wakes the thread, which waits for someone to connect. */
  socket_t last = socket_connect(of->port);
  if (last == NO_SOCKET) socket_shut(of->listener);
  thread_join(of->thread);
  if (last != NO_SOCKET) socket_close(last);
  mutex_lock(&of->mutex);
  while (of->count > 0) signal_wait(&of->changed, &of->mutex);
  mutex_unlock(&of->mutex);
  socket_close(of->listener);
  mutex_free(&of->reading);
  mutex_free(&of->mutex);
  signal_free(&of->changed);
  sockets_close();
  free(of);
}

uint16_t server_port(const server *of) { return of->port; }
const char *server_address(const server *of) { return of->address; }
