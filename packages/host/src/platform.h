/* What differs between systems: threads, sockets, files and random numbers. */
#ifndef TRIANGLE_PLATFORM_H
#define TRIANGLE_PLATFORM_H

#include "buffer.h"

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

/* C17 has threads of its own, but macOS and older versions of Visual Studio don't. */
#ifdef _WIN32
#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#include <winsock2.h>
#include <windows.h>
typedef SOCKET socket_t;
#define NO_SOCKET INVALID_SOCKET
typedef SRWLOCK mutex_t;
typedef CONDITION_VARIABLE signal_t;
typedef HANDLE thread_t;
#else
#include <pthread.h>
typedef int socket_t;
#define NO_SOCKET (-1)
typedef pthread_mutex_t mutex_t;
typedef pthread_cond_t signal_t;
typedef pthread_t thread_t;
#endif

#ifdef _MSC_VER
#define THREAD_LOCAL __declspec(thread)
#else
#define THREAD_LOCAL _Thread_local
#endif

void mutex_init(mutex_t *mutex);
void mutex_free(mutex_t *mutex);
void mutex_lock(mutex_t *mutex);
void mutex_unlock(mutex_t *mutex);

void signal_init(signal_t *signal);
void signal_free(signal_t *signal);
void signal_wait(signal_t *signal, mutex_t *mutex);
void signal_all(signal_t *signal);

bool thread_start(thread_t *thread, void (*run)(void *), void *arg);
void thread_join(thread_t thread);
/* For a thread that nobody waits for. */
bool thread_start_free(void (*run)(void *), void *arg);

void thread_sleep(int milliseconds);

/* Numbers that nobody can guess. */
bool random_bytes(void *to, size_t size);

/* 1, or 0 if there is no such file, or -1 if it can't be read. */
int file_read(const char *path, buffer *to);

/* Sockets on this computer only, at 127.0.0.1. Call `sockets_open` before all others. */
bool sockets_open(void);
void sockets_close(void);
/* 0 takes any port. Returns NO_SOCKET if the port is taken. */
socket_t socket_listen(uint16_t port);
uint16_t socket_port(socket_t socket);
socket_t socket_accept(socket_t listener);
socket_t socket_connect(uint16_t port);
bool socket_send(socket_t socket, const void *data, size_t size);
/* How many bytes came, 0 at the end, or -1 after an error or `timeout` milliseconds. */
ptrdiff_t socket_receive(socket_t socket, void *to, size_t room, int timeout);
/* Ends what other threads do with the socket. */
void socket_shut(socket_t socket);
void socket_close(socket_t socket);

#endif
