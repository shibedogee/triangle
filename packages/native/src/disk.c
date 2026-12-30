/* Files as they are on a computer. */
#include "library.h"

#include <stdlib.h>
#include <string.h>

typedef struct Disk {
  TriangleFiles files;
  FILE *game;
  uint64_t offset;
  char *folder;
} Disk;

static bool read_game(void *user, uint64_t offset, void *bytes, size_t length) {
  Disk *disk = user;
  return file_seek(disk->game, disk->offset + offset) && fread(bytes, 1, length, disk->game) == length;
}

/* Only plain names, so that nothing gets out of the folder. */
static bool is_plain(const char *name) {
  if (name[0] == 0 || name[0] == '.' || strlen(name) > 200) return false;
  for (const char *at = name; *at != 0; at++) {
    bool is_known = (*at >= 'a' && *at <= 'z') || (*at >= 'A' && *at <= 'Z') || (*at >= '0' && *at <= '9') || strchr("-_.", *at) != NULL;
    if (!is_known) return false;
  }
  return true;
}

/* The path of a saved file, to be freed. */
static char *path_of(const Disk *disk, const char *name, const char *end) {
  if (!is_plain(name)) return NULL;
  size_t size = strlen(disk->folder) + strlen(name) + strlen(end) + 2;
  char *path = malloc(size);
  if (path != NULL) snprintf(path, size, "%s/%s%s", disk->folder, name, end);
  return path;
}

static int64_t saved_size(void *user, const char *name) {
  char *path = path_of(user, name, "");
  FILE *file = path == NULL ? NULL : file_open(path, "rb");
  int64_t size = file == NULL ? -1 : file_size(file);
  if (file != NULL) fclose(file);
  free(path);
  return size;
}

static bool load(void *user, const char *name, void *bytes, size_t length) {
  char *path = path_of(user, name, "");
  FILE *file = path == NULL ? NULL : file_open(path, "rb");
  bool done = file != NULL && fread(bytes, 1, length, file) == length;
  if (file != NULL) fclose(file);
  free(path);
  return done;
}

static bool save(void *user, const char *name, const void *bytes, size_t length) {
  Disk *disk = user;
  char *path = path_of(disk, name, ""), *fresh = path_of(disk, name, ".new");
  bool done = false;
  if (path != NULL && fresh != NULL && folder_make(disk->folder)) {
    FILE *file = file_open(fresh, "wb");
    if (file != NULL) {
      done = fwrite(bytes, 1, length, file) == length && file_flush(file);
      done = fclose(file) == 0 && done;
      if (done) done = file_replace(fresh, path);
      if (!done) file_remove(fresh);
    }
  }
  free(path);
  free(fresh);
  return done;
}

static bool remove_saved(void *user, const char *name) {
  char *path = path_of(user, name, "");
  bool done = path != NULL && file_remove(path);
  free(path);
  return done;
}

typedef struct Listing {
  void (*each)(void *each_user, const char *name);
  void *user;
} Listing;

static void list_one(void *user, const char *name) {
  Listing *listing = user;
  size_t length = strlen(name);
  bool is_unfinished = length > 4 && strcmp(name + length - 4, ".new") == 0;
  if (is_plain(name) && !is_unfinished) listing->each(listing->user, name);
}

static void list(void *user, void (*each)(void *each_user, const char *name), void *each_user) {
  Listing listing = {each, each_user};
  folder_list(((Disk *)user)->folder, list_one, &listing);
}

const TriangleFiles *triangle_disk_files(const char *game, uint64_t offset, const char *saves) {
  Disk *disk = calloc(1, sizeof *disk);
  if (disk == NULL) return NULL;
  disk->game = file_open(game, "rb");
  disk->offset = offset;
  disk->folder = malloc(strlen(saves) + 1);
  if (disk->game == NULL || disk->folder == NULL) {
    set_error("There is no file %s", game);
    triangle_free_files(&disk->files);
    return NULL;
  }
  strcpy(disk->folder, saves);
  disk->files = (TriangleFiles){sizeof(TriangleFiles), disk, read_game, saved_size, load, save, remove_saved, list};
  return &disk->files;
}

void triangle_free_files(const TriangleFiles *files) {
  Disk *disk = (Disk *)files;
  if (disk == NULL) return;
  if (disk->game != NULL) fclose(disk->game);
  free(disk->folder);
  free(disk);
}
