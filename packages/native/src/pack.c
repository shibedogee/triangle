/*
 * The game's file: a head of 512 bytes, then the files, and a list of them. Numbers are little-endian.
 *
 *   0  "TRIANGLE"
 *   8  u32 format, now 1
 *  12  u32 width and height of the picture
 *  20  u32 how many files
 *  24  u64 where the list is, and its bytes
 *  40  id (64), title (256) and version (32), each with a zero at its end
 * 392  u32 with bits: 1 begins in full screen, 2 has a key for it
 *
 * The list has for each file, sorted by path: u64 place, u64 bytes, u32 bytes of the path, and the path.
 */
#include "library.h"

#include <stdlib.h>
#include <string.h>

#define HEAD 512
#define MOST_FILES (1u << 20)
#define LARGEST_LIST (1u << 28)

typedef struct Entry {
  uint64_t offset;
  uint64_t size;
  const char *path;
  uint32_t length;
} Entry;

struct Pack {
  const TriangleFiles *files;
  uint8_t *list;
  Entry *entries;
  uint32_t count;
};

static uint32_t u32_at(const uint8_t *bytes) {
  return bytes[0] | (uint32_t)bytes[1] << 8 | (uint32_t)bytes[2] << 16 | (uint32_t)bytes[3] << 24;
}
static uint64_t u64_at(const uint8_t *bytes) { return u32_at(bytes) | (uint64_t)u32_at(bytes + 4) << 32; }

static bool read_head(const TriangleFiles *files, uint8_t *head, TriangleGameInfo *info) {
  if (!files->read_game(files->user, 0, head, HEAD) || memcmp(head, "TRIANGLE", 8) != 0) {
    set_error("There is no game here, or its file is damaged");
    return false;
  }
  if (u32_at(head + 8) != 1) {
    set_error("The game was made for a newer runtime (its file has format %u)", u32_at(head + 8));
    return false;
  }
  if (info != NULL) {
    info->width = u32_at(head + 12);
    info->height = u32_at(head + 16);
    memcpy(info->id, head + 40, sizeof info->id);
    memcpy(info->title, head + 104, sizeof info->title);
    memcpy(info->version, head + 360, sizeof info->version);
    info->fullscreen = (u32_at(head + 392) & 1) != 0;
    info->fullscreen_key = (u32_at(head + 392) & 2) != 0;
    info->id[sizeof info->id - 1] = info->title[sizeof info->title - 1] = info->version[sizeof info->version - 1] = 0;
  }
  return true;
}

bool triangle_read_info(const TriangleFiles *files, TriangleGameInfo *info) {
  uint8_t head[HEAD];
  return read_head(files, head, info);
}

static int compare(const char *a, size_t a_length, const char *b, size_t b_length) {
  int order = memcmp(a, b, a_length < b_length ? a_length : b_length);
  return order != 0 ? order : a_length < b_length ? -1 : a_length > b_length;
}

static bool read_list(Pack *pack, const uint8_t *head) {
  uint64_t place = u64_at(head + 24), size = u64_at(head + 32);
  pack->count = u32_at(head + 20);
  if (pack->count > MOST_FILES || size > LARGEST_LIST) return false;
  pack->list = malloc(size + 1);
  pack->entries = calloc(pack->count + 1, sizeof *pack->entries);
  if (pack->list == NULL || pack->entries == NULL) return false;
  if (!pack->files->read_game(pack->files->user, place, pack->list, size)) return false;
  uint64_t at = 0;
  for (uint32_t i = 0; i < pack->count; i++) {
    if (size - at < 20) return false;
    const uint8_t *from = pack->list + at;
    Entry *entry = &pack->entries[i];
    *entry = (Entry){u64_at(from), u64_at(from + 8), (const char *)from + 20, u32_at(from + 16)};
    if (entry->length > size - at - 20 || entry->size > SIZE_MAX / 2) return false;
    at += 20 + entry->length;
    if (i > 0 && compare(entry[-1].path, entry[-1].length, entry->path, entry->length) >= 0) return false;
  }
  return true;
}

Pack *pack_open(const TriangleFiles *files, TriangleGameInfo *info) {
  uint8_t head[HEAD];
  if (!read_head(files, head, info)) return NULL;
  Pack *pack = calloc(1, sizeof *pack);
  if (pack != NULL) {
    pack->files = files;
    if (read_list(pack, head)) return pack;
    pack_close(pack);
  }
  set_error("The game's file is damaged");
  return NULL;
}

void pack_close(Pack *pack) {
  if (pack == NULL) return;
  free(pack->list);
  free(pack->entries);
  free(pack);
}

static const Entry *find(const Pack *pack, const char *path, size_t length) {
  uint32_t low = 0, high = pack->count;
  while (low < high) {
    uint32_t middle = low + (high - low) / 2;
    int order = compare(path, length, pack->entries[middle].path, pack->entries[middle].length);
    if (order == 0) return &pack->entries[middle];
    if (order < 0) high = middle;
    else low = middle + 1;
  }
  return NULL;
}

int64_t pack_size(const Pack *pack, const char *path, size_t length) {
  const Entry *entry = find(pack, path, length);
  return entry == NULL ? -1 : (int64_t)entry->size;
}

bool pack_read(const Pack *pack, const char *path, size_t length, void *bytes, size_t size) {
  const Entry *entry = find(pack, path, length);
  return entry != NULL && size <= entry->size && pack->files->read_game(pack->files->user, entry->offset, bytes, size);
}

const char *pack_path(const Pack *pack, uint32_t index, size_t *length) {
  if (index >= pack->count) return NULL;
  *length = pack->entries[index].length;
  return pack->entries[index].path;
}

int64_t triangle_read_file(const TriangleFiles *files, const char *path, void *bytes, size_t size) {
  Pack *pack = pack_open(files, NULL);
  if (pack == NULL) return -1;
  int64_t all = pack_size(pack, path, strlen(path));
  if (all > 0 && size > 0 && !pack_read(pack, path, strlen(path), bytes, size < (size_t)all ? size : (size_t)all)) all = -1;
  pack_close(pack);
  return all;
}
