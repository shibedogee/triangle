/*
 * The files of a runtime that are inside of its program. They are a pack like that of a game, whose id is another one
 * whenever one of the files is. Each has u64 how many bytes it has, and then these packed with zlib.
 */
#include "library.h"

#include <stdlib.h>
#include <string.h>

#define LONGEST_PATH 4096

const char *triangle_program(void) {
  static char *path;
  if (path == NULL) path = program_path();
  return path != NULL ? path : "";
}

/* Only names that stay in the folder. */
static bool stays_inside(const char *path) {
  bool begins = true;
  for (const char *at = path; *at != 0; at++) {
    if (*at == '\\' || *at == ':') return false;
    if (begins && (*at == '/' || *at == '.')) return false;
    begins = *at == '/';
  }
  return !begins;
}

static bool is_there(const char *path, uint64_t size) {
  FILE *file = file_open(path, "rb");
  if (file == NULL) return false;
  bool fits = file_size(file) == (int64_t)size;
  fclose(file);
  return fits;
}

/* Several games can start at the same time, so each writes under a name of its own first. */
static bool write_file(const char *path, const void *bytes, size_t length) {
  char fresh[LONGEST_PATH + 16], folder[LONGEST_PATH];
  snprintf(folder, sizeof folder, "%s", path);
  *strrchr(folder, '/') = 0;
  snprintf(fresh, sizeof fresh, "%s.%u", path, program_number());
  FILE *file = folder_make(folder) ? file_open(fresh, "wb") : NULL;
  if (file == NULL) return false;
  bool done = fwrite(bytes, 1, length, file) == length;
  done = fclose(file) == 0 && done && file_replace(fresh, path);
  if (!done) file_remove(fresh);
  /* Another one may have been faster and use it already. */
  return done || is_there(path, length);
}

static bool unpack_file(const Pack *pack, const char *name, size_t length, const char *path) {
  uint8_t head[8];
  int64_t packed = pack_size(pack, name, length);
  if (packed <= 8 || !pack_read(pack, name, length, head, sizeof head)) return false;
  uint64_t size = 0;
  for (int i = 7; i >= 0; i--) size = size << 8 | head[i];
  if (is_there(path, size)) return true;
  if (size == 0 || size > INT32_MAX) return false;
  uint8_t *from = malloc((size_t)packed), *bytes = malloc((size_t)size);
  bool done = from != NULL && bytes != NULL && pack_read(pack, name, length, from, (size_t)packed) &&
              unpack_bytes(from + 8, (size_t)packed - 8, bytes, (size_t)size) && write_file(path, bytes, (size_t)size);
  free(from);
  free(bytes);
  return done;
}

const char *triangle_unpack(const TriangleFiles *parts, const char *cache) {
  static char folder[LONGEST_PATH];
  TriangleGameInfo info = {.size = sizeof info};
  Pack *pack = pack_open(parts, &info);
  if (pack == NULL) return NULL;
  bool done = stays_inside(info.id) && snprintf(folder, sizeof folder, "%s/%s", cache, info.id) < (int)sizeof folder;
  if (!done) set_error("The parts of this program are damaged");
  const char *name;
  size_t length;
  for (uint32_t i = 0; done && (name = pack_path(pack, i, &length)) != NULL; i++) {
    char path[LONGEST_PATH];
    int written = snprintf(path, sizeof path, "%s/%.*s", folder, (int)length, name);
    done = written < (int)sizeof path && stays_inside(path + strlen(folder) + 1) && unpack_file(pack, name, length, path);
    if (!done) set_error("%s can't be written. The disk may be full", path);
  }
  pack_close(pack);
  return done ? folder : NULL;
}
