#ifndef _WIN32
/* C17 alone hides what is not in the C standard. */
#define _POSIX_C_SOURCE 200809L
#define _DARWIN_C_SOURCE
#include "platform.h"

#include <arpa/inet.h>
#include <errno.h>
#include <fcntl.h>
#include <netinet/in.h>
#include <poll.h>
#include <stdio.h>
#include <stdlib.h>
#include <sys/socket.h>
#include <sys/stat.h>
#include <time.h>
#include <unistd.h>

void mutex_init(mutex_t *mutex) { pthread_mutex_init(mutex, NULL); }
void mutex_free(mutex_t *mutex) { pthread_mutex_destroy(mutex); }
void mutex_lock(mutex_t *mutex) { pthread_mutex_lock(mutex); }
void mutex_unlock(mutex_t *mutex) { pthread_mutex_unlock(mutex); }

void signal_init(signal_t *signal) { pthread_cond_init(signal, NULL); }
void signal_free(signal_t *signal) { pthread_cond_destroy(signal); }
void signal_wait(signal_t *signal, mutex_t *mutex) { pthread_cond_wait(signal, mutex); }
void signal_all(signal_t *signal) { pthread_cond_broadcast(signal); }

typedef struct call {
  void (*run)(void *);
  void *arg;
} call;

static void *run_call(void *data) {
  call todo = *(call *)data;
  free(data);
  todo.run(todo.arg);
  return NULL;
}

bool thread_start(thread_t *thread, void (*run)(void *), void *arg) {
  call *todo = malloc(sizeof *todo);
  if (todo == NULL) return false;
  *todo = (call){run, arg};
  if (pthread_create(thread, NULL, run_call, todo) == 0) return true;
  free(todo);
  return false;
}

void thread_join(thread_t thread) { pthread_join(thread, NULL); }

bool thread_start_free(void (*run)(void *), void *arg) {
  thread_t thread;
  return thread_start(&thread, run, arg) && pthread_detach(thread) == 0;
}

void thread_sleep(int milliseconds) {
  struct timespec time = {.tv_sec = milliseconds / 1000, .tv_nsec = milliseconds % 1000 * 1000000L};
  nanosleep(&time, NULL);
}

bool random_bytes(void *to, size_t size) {
  FILE *file = fopen("/dev/urandom", "rb");
  if (file == NULL) return false;
  bool good = fread(to, 1, size, file) == size;
  fclose(file);
  return good;
}

int file_read(const char *path, buffer *to) {
  int file = open(path, O_RDONLY | O_CLOEXEC);
  if (file < 0) return errno == ENOENT || errno == ENOTDIR ? 0 : -1;
  struct stat about;
  if (fstat(file, &about) != 0 || !S_ISREG(about.st_mode)) {
    close(file);
    return 0;
  }
  char block[1 << 16];
  ssize_t got;
  while ((got = read(file, block, sizeof block)) > 0 || (got < 0 && errno == EINTR)) {
    if (got > 0) buffer_add(to, block, (size_t)got);
  }
  close(file);
  return got < 0 || to->failed ? -1 : 1;
}

bool sockets_open(void) { return true; }
void sockets_close(void) {}

static struct sockaddr_in address_of(uint16_t port) {
  struct sockaddr_in address = {0};
  address.sin_family = AF_INET;
  address.sin_port = htons(port);
  address.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
  return address;
}

/* Programs that this one starts must not get the socket. */
static socket_t prepare(socket_t socket) {
  if (socket < 0) return NO_SOCKET;
  fcntl(socket, F_SETFD, FD_CLOEXEC);
#ifdef SO_NOSIGPIPE
  int on = 1;
  setsockopt(socket, SOL_SOCKET, SO_NOSIGPIPE, &on, sizeof on);
#endif
  return socket;
}

socket_t socket_listen(uint16_t port) {
  socket_t listener = prepare(socket(AF_INET, SOCK_STREAM, 0));
  if (listener == NO_SOCKET) return NO_SOCKET;
  /* Otherwise the port stays taken for a while after the game was closed. */
  int on = 1;
  setsockopt(listener, SOL_SOCKET, SO_REUSEADDR, &on, sizeof on);
  struct sockaddr_in address = address_of(port);
  if (bind(listener, (struct sockaddr *)&address, sizeof address) == 0 && listen(listener, 64) == 0) return listener;
  close(listener);
  return NO_SOCKET;
}

uint16_t socket_port(socket_t socket) {
  struct sockaddr_in address;
  socklen_t size = sizeof address;
  return getsockname(socket, (struct sockaddr *)&address, &size) == 0 ? ntohs(address.sin_port) : 0;
}

socket_t socket_accept(socket_t listener) {
  socket_t client;
  do client = accept(listener, NULL, NULL);
  while (client < 0 && (errno == EINTR || errno == ECONNABORTED));
  return prepare(client);
}

socket_t socket_connect(uint16_t port) {
  socket_t client = prepare(socket(AF_INET, SOCK_STREAM, 0));
  if (client == NO_SOCKET) return NO_SOCKET;
  struct sockaddr_in address = address_of(port);
  if (connect(client, (struct sockaddr *)&address, sizeof address) == 0) return client;
  close(client);
  return NO_SOCKET;
}

#ifndef MSG_NOSIGNAL
#define MSG_NOSIGNAL 0
#endif

bool socket_send(socket_t socket, const void *data, size_t size) {
  for (const char *at = data; size > 0;) {
    ssize_t sent = send(socket, at, size, MSG_NOSIGNAL);
    if (sent < 0 && errno == EINTR) continue;
    if (sent <= 0) return false;
    at += sent;
    size -= (size_t)sent;
  }
  return true;
}

ptrdiff_t socket_receive(socket_t socket, void *to, size_t room, int timeout) {
  struct pollfd wanted = {.fd = socket, .events = POLLIN};
  int ready;
  do ready = poll(&wanted, 1, timeout);
  while (ready < 0 && errno == EINTR);
  return ready <= 0 ? -1 : (ptrdiff_t)recv(socket, to, room, 0);
}

void socket_shut(socket_t socket) { shutdown(socket, SHUT_RDWR); }
void socket_close(socket_t socket) { close(socket); }
#else
typedef int triangle_not_for_this_system;
#endif
