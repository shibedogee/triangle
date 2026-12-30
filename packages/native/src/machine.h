/* What Windows and the other systems call by different names. */
#ifndef TRIANGLE_MACHINE_H
#define TRIANGLE_MACHINE_H

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>
#include <stdio.h>

#ifdef _WIN32
#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#include <windows.h>
#include <io.h>
typedef CRITICAL_SECTION Lock;
typedef CONDITION_VARIABLE Signal;
typedef HANDLE Thread;
#else
#include <pthread.h>
typedef pthread_mutex_t Lock;
typedef pthread_cond_t Signal;
typedef pthread_t Thread;
#endif

void lock_open(Lock *lock);
void lock_close(Lock *lock);
void lock_take(Lock *lock);
void lock_give(Lock *lock);

void signal_open(Signal *signal);
void signal_close(Signal *signal);
void signal_all(Signal *signal);
void signal_one(Signal *signal);
/* Waits at most so many milliseconds, or for good with a negative number. */
void signal_wait(Signal *signal, Lock *lock, double milliseconds);

bool thread_open(Thread *thread, void (*work)(void *), void *user);
void thread_join(Thread thread);
/* How many threads can run at the same time. */
int machine_threads(void);

/* Files with names in UTF-8. */
FILE *file_open(const char *path, const char *mode);
bool file_seek(FILE *file, uint64_t offset);
int64_t file_size(FILE *file);
/* Puts what was written on the disk itself. */
bool file_flush(FILE *file);
/* Puts a file in the place of another one, at once. */
bool file_replace(const char *from, const char *to);
bool file_remove(const char *path);
/* Makes a folder with all that are above it. True if it is there. */
bool folder_make(const char *path);
/* The names of the files in it. */
void folder_list(const char *path, void (*each)(void *user, const char *name), void *user);
/* Everything in a file with a zero byte after it, or NULL. */
void *file_read(const char *path, size_t *length);

/* The path of the running program, to be freed, or NULL. */
char *program_path(void);
/* A number that no other running program has. */
uint32_t program_number(void);

void *library_open(const char *path);
void *library_symbol(void *library, const char *name);

#endif
