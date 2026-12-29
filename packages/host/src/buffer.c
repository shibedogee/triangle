#include "buffer.h"

#include <stdint.h>
#include <stdlib.h>
#include <string.h>

static bool make_room(buffer *of, size_t more) {
  if (of->failed || more > SIZE_MAX / 2 - of->size) return !(of->failed = true);
  size_t needed = of->size + more;
  if (needed <= of->room) return true;
  size_t room = of->room < 64 ? 64 : of->room;
  while (room < needed) room *= 2;
  char *data = realloc(of->data, room);
  if (data == NULL) return !(of->failed = true);
  of->data = data;
  of->room = room;
  return true;
}

bool buffer_add(buffer *to, const void *data, size_t size) {
  if (!make_room(to, size)) return false;
  if (size > 0) memcpy(to->data + to->size, data, size);
  to->size += size;
  return true;
}

bool buffer_add_text(buffer *to, const char *text) { return buffer_add(to, text, strlen(text)); }

const char *buffer_text(buffer *of) {
  if (!make_room(of, 1)) return NULL;
  of->data[of->size] = 0;
  return of->data;
}

void buffer_free(buffer *of) {
  free(of->data);
  *of = (buffer){0};
}

char *copy_text(const char *text) {
  if (text == NULL) return NULL;
  size_t size = strlen(text) + 1;
  char *copy = malloc(size);
  return copy == NULL ? NULL : memcpy(copy, text, size);
}
