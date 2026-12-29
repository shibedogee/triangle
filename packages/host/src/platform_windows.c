#ifdef _WIN32
#define _CRT_RAND_S
#include "platform.h"

#include <process.h>
#include <stdio.h>
#include <stdlib.h>
#include <ws2tcpip.h>

void mutex_init(mutex_t *mutex) { InitializeSRWLock(mutex); }
void mutex_free(mutex_t *mutex) { (void)mutex; }
void mutex_lock(mutex_t *mutex) { AcquireSRWLockExclusive(mutex); }
void mutex_unlock(mutex_t *mutex) { ReleaseSRWLockExclusive(mutex); }

void signal_init(signal_t *signal) { InitializeConditionVariable(signal); }
void signal_free(signal_t *signal) { (void)signal; }
void signal_wait(signal_t *signal, mutex_t *mutex) { SleepConditionVariableSRW(signal, mutex, INFINITE, 0); }
void signal_all(signal_t *signal) { WakeAllConditionVariable(signal); }

typedef struct call {
  void (*run)(void *);
  void *arg;
} call;

static unsigned __stdcall run_call(void *data) {
  call todo = *(call *)data;
  free(data);
  todo.run(todo.arg);
  return 0;
}

bool thread_start(thread_t *thread, void (*run)(void *), void *arg) {
  call *todo = malloc(sizeof *todo);
  if (todo == NULL) return false;
  *todo = (call){run, arg};
  *thread = (HANDLE)_beginthreadex(NULL, 0, run_call, todo, 0, NULL);
  if (*thread != NULL) return true;
  free(todo);
  return false;
}

void thread_join(thread_t thread) {
  WaitForSingleObject(thread, INFINITE);
  CloseHandle(thread);
}

bool thread_start_free(void (*run)(void *), void *arg) {
  thread_t thread;
  return thread_start(&thread, run, arg) && CloseHandle(thread);
}

void thread_sleep(int milliseconds) { Sleep((DWORD)milliseconds); }

bool random_bytes(void *to, size_t size) {
  for (size_t i = 0; i < size; i++) {
    unsigned int value;
    if (rand_s(&value) != 0) return false;
    ((unsigned char *)to)[i] = (unsigned char)(value >> 8);
  }
  return true;
}

int file_read(const char *path, buffer *to) {
  int size = MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, path, -1, NULL, 0);
  wchar_t *wide = size > 0 ? malloc((size_t)size * sizeof *wide) : NULL;
  if (wide == NULL) return size > 0 ? -1 : 0;
  MultiByteToWideChar(CP_UTF8, 0, path, -1, wide, size);
  DWORD about = GetFileAttributesW(wide);
  bool there = about != INVALID_FILE_ATTRIBUTES && !(about & FILE_ATTRIBUTE_DIRECTORY);
  FILE *file = there ? _wfopen(wide, L"rb") : NULL;
  free(wide);
  if (file == NULL) return there ? -1 : 0;
  char block[1 << 14];
  for (size_t got; (got = fread(block, 1, sizeof block, file)) > 0;) buffer_add(to, block, got);
  bool failed = ferror(file) || to->failed;
  fclose(file);
  return failed ? -1 : 1;
}

bool sockets_open(void) {
  WSADATA about;
  return WSAStartup(MAKEWORD(2, 2), &about) == 0;
}
void sockets_close(void) { WSACleanup(); }

static struct sockaddr_in address_of(uint16_t port) {
  struct sockaddr_in address = {0};
  address.sin_family = AF_INET;
  address.sin_port = htons(port);
  address.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
  return address;
}

static socket_t prepare(socket_t socket) {
  if (socket != NO_SOCKET) SetHandleInformation((HANDLE)socket, HANDLE_FLAG_INHERIT, 0);
  return socket;
}

socket_t socket_listen(uint16_t port) {
  socket_t listener = prepare(socket(AF_INET, SOCK_STREAM, 0));
  if (listener == NO_SOCKET) return NO_SOCKET;
  /* Without it, another program could take over the port while the game runs. */
  BOOL on = TRUE;
  setsockopt(listener, SOL_SOCKET, SO_EXCLUSIVEADDRUSE, (const char *)&on, sizeof on);
  struct sockaddr_in address = address_of(port);
  if (bind(listener, (struct sockaddr *)&address, sizeof address) == 0 && listen(listener, 64) == 0) return listener;
  closesocket(listener);
  return NO_SOCKET;
}

uint16_t socket_port(socket_t socket) {
  struct sockaddr_in address;
  int size = sizeof address;
  return getsockname(socket, (struct sockaddr *)&address, &size) == 0 ? ntohs(address.sin_port) : 0;
}

socket_t socket_accept(socket_t listener) { return prepare(accept(listener, NULL, NULL)); }

socket_t socket_connect(uint16_t port) {
  socket_t client = prepare(socket(AF_INET, SOCK_STREAM, 0));
  if (client == NO_SOCKET) return NO_SOCKET;
  struct sockaddr_in address = address_of(port);
  if (connect(client, (struct sockaddr *)&address, sizeof address) == 0) return client;
  closesocket(client);
  return NO_SOCKET;
}

bool socket_send(socket_t socket, const void *data, size_t size) {
  for (const char *at = data; size > 0;) {
    int sent = send(socket, at, size > 1 << 20 ? 1 << 20 : (int)size, 0);
    if (sent <= 0) return false;
    at += sent;
    size -= (size_t)sent;
  }
  return true;
}

ptrdiff_t socket_receive(socket_t socket, void *to, size_t room, int timeout) {
  WSAPOLLFD wanted = {.fd = socket, .events = POLLRDNORM};
  if (WSAPoll(&wanted, 1, timeout) <= 0) return -1;
  int got = recv(socket, to, room > 1 << 20 ? 1 << 20 : (int)room, 0);
  return got == SOCKET_ERROR ? -1 : got;
}

void socket_shut(socket_t socket) { shutdown(socket, SD_BOTH); }
void socket_close(socket_t socket) { closesocket(socket); }
#else
typedef int triangle_not_for_this_system;
#endif
