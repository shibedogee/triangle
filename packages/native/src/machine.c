#define _FILE_OFFSET_BITS 64
#if !defined(_WIN32) && !defined(_GNU_SOURCE)
#define _GNU_SOURCE
#endif
#include "machine.h"

#include <stdlib.h>
#include <string.h>

#include "../include/triangle_native.h"

typedef struct Start {
  void (*work)(void *);
  void *user;
} Start;

#ifdef _WIN32

void lock_open(Lock *lock) { InitializeCriticalSection(lock); }
void lock_close(Lock *lock) { DeleteCriticalSection(lock); }
void lock_take(Lock *lock) { EnterCriticalSection(lock); }
void lock_give(Lock *lock) { LeaveCriticalSection(lock); }
void signal_open(Signal *signal) { InitializeConditionVariable(signal); }
void signal_close(Signal *signal) { (void)signal; }
void signal_all(Signal *signal) { WakeAllConditionVariable(signal); }
void signal_one(Signal *signal) { WakeConditionVariable(signal); }
void signal_wait(Signal *signal, Lock *lock, double milliseconds) {
  SleepConditionVariableCS(signal, lock, milliseconds < 0 ? INFINITE : (DWORD)milliseconds + 1);
}

static DWORD WINAPI run(void *user) {
  Start start = *(Start *)user;
  free(user);
  start.work(start.user);
  return 0;
}

bool thread_open(Thread *thread, void (*work)(void *), void *user) {
  Start *start = malloc(sizeof *start);
  if (start == NULL) return false;
  *start = (Start){work, user};
  *thread = CreateThread(NULL, 0, run, start, 0, NULL);
  if (*thread == NULL) free(start);
  return *thread != NULL;
}
void thread_join(Thread thread) {
  WaitForSingleObject(thread, INFINITE);
  CloseHandle(thread);
}
int machine_threads(void) {
  SYSTEM_INFO info;
  GetSystemInfo(&info);
  return (int)info.dwNumberOfProcessors;
}

static wchar_t *wide(const char *text) {
  int length = MultiByteToWideChar(CP_UTF8, 0, text, -1, NULL, 0);
  wchar_t *result = malloc((size_t)(length > 0 ? length : 1) * sizeof(wchar_t));
  if (result != NULL && MultiByteToWideChar(CP_UTF8, 0, text, -1, result, length) == 0) result[0] = 0;
  return result;
}
FILE *file_open(const char *path, const char *mode) {
  wchar_t *name = wide(path);
  wchar_t *how = wide(mode);
  FILE *file = name != NULL && how != NULL ? _wfopen(name, how) : NULL;
  free(name);
  free(how);
  return file;
}
bool file_seek(FILE *file, uint64_t offset) { return _fseeki64(file, (int64_t)offset, SEEK_SET) == 0; }
int64_t file_size(FILE *file) {
  if (_fseeki64(file, 0, SEEK_END) != 0) return -1;
  int64_t size = _ftelli64(file);
  return _fseeki64(file, 0, SEEK_SET) == 0 ? size : -1;
}
bool file_flush(FILE *file) {
  return fflush(file) == 0 && FlushFileBuffers((HANDLE)_get_osfhandle(_fileno(file)));
}
bool file_replace(const char *from, const char *to) {
  wchar_t *source = wide(from), *target = wide(to);
  bool done = source != NULL && target != NULL && MoveFileExW(source, target, MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH);
  free(source);
  free(target);
  return done;
}
bool file_remove(const char *path) {
  wchar_t *name = wide(path);
  bool done = name != NULL && DeleteFileW(name);
  free(name);
  return done;
}
bool folder_make(const char *path) {
  wchar_t *name = wide(path);
  if (name == NULL) return false;
  for (wchar_t *at = name; *at != 0; at++) {
    if ((*at != L'/' && *at != L'\\') || at == name) continue;
    wchar_t kept = *at;
    *at = 0;
    CreateDirectoryW(name, NULL);
    *at = kept;
  }
  bool done = CreateDirectoryW(name, NULL) || GetLastError() == ERROR_ALREADY_EXISTS;
  free(name);
  return done;
}
void folder_list(const char *path, void (*each)(void *user, const char *name), void *user) {
  size_t length = strlen(path);
  char *pattern = malloc(length + 3);
  if (pattern == NULL) return;
  memcpy(pattern, path, length);
  memcpy(pattern + length, "/*", 3);
  wchar_t *name = wide(pattern);
  free(pattern);
  WIN32_FIND_DATAW found;
  HANDLE search = name == NULL ? INVALID_HANDLE_VALUE : FindFirstFileW(name, &found);
  free(name);
  if (search == INVALID_HANDLE_VALUE) return;
  do {
    char text[MAX_PATH * 3 + 1];
    if ((found.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY) != 0) continue;
    if (WideCharToMultiByte(CP_UTF8, 0, found.cFileName, -1, text, sizeof text, NULL, NULL) > 0) each(user, text);
  } while (FindNextFileW(search, &found));
  FindClose(search);
}
char *program_path(void) {
  /* The longest that Windows has, in characters. */
  DWORD room = 32768;
  wchar_t *name = malloc(room * sizeof(wchar_t));
  char *path = NULL;
  if (name != NULL) {
    DWORD length = GetModuleFileNameW(NULL, name, room);
    int size = length > 0 && length < room ? WideCharToMultiByte(CP_UTF8, 0, name, -1, NULL, 0, NULL, NULL) : 0;
    path = size > 0 ? malloc((size_t)size) : NULL;
    if (path != NULL) WideCharToMultiByte(CP_UTF8, 0, name, -1, path, size, NULL, NULL);
  }
  free(name);
  return path;
}
uint32_t program_number(void) { return GetCurrentProcessId(); }
void *library_open(const char *path) {
  wchar_t *name = wide(path);
  if (name == NULL) return NULL;
  void *library = (void *)LoadLibraryExW(name, NULL, LOAD_WITH_ALTERED_SEARCH_PATH);
  if (library == NULL) library = (void *)LoadLibraryW(name);
  free(name);
  return library;
}
void *library_symbol(void *library, const char *name) { return (void *)GetProcAddress((HMODULE)library, name); }

double triangle_now(void) {
  static LARGE_INTEGER rate;
  LARGE_INTEGER now;
  if (rate.QuadPart == 0) QueryPerformanceFrequency(&rate);
  QueryPerformanceCounter(&now);
  return (double)now.QuadPart * 1000.0 / (double)rate.QuadPart;
}

#else

#include <dirent.h>
#include <dlfcn.h>
#include <errno.h>
#include <sys/stat.h>
#include <time.h>
#include <unistd.h>
#ifdef __APPLE__
#include <mach-o/dyld.h>
#endif

void lock_open(Lock *lock) { pthread_mutex_init(lock, NULL); }
void lock_close(Lock *lock) { pthread_mutex_destroy(lock); }
void lock_take(Lock *lock) { pthread_mutex_lock(lock); }
void lock_give(Lock *lock) { pthread_mutex_unlock(lock); }
void signal_open(Signal *signal) { pthread_cond_init(signal, NULL); }
void signal_close(Signal *signal) { pthread_cond_destroy(signal); }
void signal_all(Signal *signal) { pthread_cond_broadcast(signal); }
void signal_one(Signal *signal) { pthread_cond_signal(signal); }
void signal_wait(Signal *signal, Lock *lock, double milliseconds) {
  if (milliseconds < 0) {
    pthread_cond_wait(signal, lock);
    return;
  }
  struct timespec until;
  clock_gettime(CLOCK_REALTIME, &until);
  int64_t nanoseconds = until.tv_nsec + (int64_t)(milliseconds * 1e6);
  until.tv_sec += nanoseconds / 1000000000;
  until.tv_nsec = nanoseconds % 1000000000;
  pthread_cond_timedwait(signal, lock, &until);
}

static void *run(void *user) {
  Start start = *(Start *)user;
  free(user);
  start.work(start.user);
  return NULL;
}
bool thread_open(Thread *thread, void (*work)(void *), void *user) {
  Start *start = malloc(sizeof *start);
  if (start == NULL) return false;
  *start = (Start){work, user};
  bool open = pthread_create(thread, NULL, run, start) == 0;
  if (!open) free(start);
  return open;
}
void thread_join(Thread thread) { pthread_join(thread, NULL); }
int machine_threads(void) { return (int)sysconf(_SC_NPROCESSORS_ONLN); }

FILE *file_open(const char *path, const char *mode) { return fopen(path, mode); }
bool file_seek(FILE *file, uint64_t offset) { return fseeko(file, (off_t)offset, SEEK_SET) == 0; }
int64_t file_size(FILE *file) {
  if (fseeko(file, 0, SEEK_END) != 0) return -1;
  int64_t size = ftello(file);
  return fseeko(file, 0, SEEK_SET) == 0 ? size : -1;
}
bool file_flush(FILE *file) { return fflush(file) == 0 && fsync(fileno(file)) == 0; }
bool file_replace(const char *from, const char *to) { return rename(from, to) == 0; }
bool file_remove(const char *path) { return unlink(path) == 0; }
bool folder_make(const char *path) {
  char *name = strdup(path);
  if (name == NULL) return false;
  for (char *at = name + 1; *at != 0; at++) {
    if (*at != '/') continue;
    *at = 0;
    mkdir(name, 0755);
    *at = '/';
  }
  bool done = mkdir(name, 0755) == 0 || errno == EEXIST;
  free(name);
  return done;
}
void folder_list(const char *path, void (*each)(void *user, const char *name), void *user) {
  DIR *folder = opendir(path);
  if (folder == NULL) return;
  for (struct dirent *entry; (entry = readdir(folder)) != NULL;) each(user, entry->d_name);
  closedir(folder);
}
char *program_path(void) {
#ifdef __APPLE__
  uint32_t size = 0;
  _NSGetExecutablePath(NULL, &size);
  char *path = malloc(size);
  if (path != NULL) _NSGetExecutablePath(path, &size);
  return path;
#else
  return realpath("/proc/self/exe", NULL);
#endif
}
uint32_t program_number(void) { return (uint32_t)getpid(); }
void *library_open(const char *path) { return dlopen(path, RTLD_NOW | RTLD_LOCAL); }
void *library_symbol(void *library, const char *name) { return dlsym(library, name); }

double triangle_now(void) {
  struct timespec now;
  clock_gettime(CLOCK_MONOTONIC, &now);
  return (double)now.tv_sec * 1000.0 + (double)now.tv_nsec / 1e6;
}

#endif

void *file_read(const char *path, size_t *length) {
  FILE *file = file_open(path, "rb");
  if (file == NULL) return NULL;
  int64_t size = file_size(file);
  char *bytes = size >= 0 && (uint64_t)size < SIZE_MAX ? malloc((size_t)size + 1) : NULL;
  if (bytes != NULL && fread(bytes, 1, (size_t)size, file) != (size_t)size) {
    free(bytes);
    bytes = NULL;
  }
  fclose(file);
  if (bytes == NULL) return NULL;
  bytes[size] = 0;
  if (length != NULL) *length = (size_t)size;
  return bytes;
}
