/* Bytes that grow. All zeros is an empty one. */
#ifndef TRIANGLE_BUFFER_H
#define TRIANGLE_BUFFER_H

#include <stdbool.h>
#include <stddef.h>

typedef struct buffer {
  char *data;
  size_t size;
  size_t room;
  /* Memory ran out. Whatever is added then is left out. */
  bool failed;
} buffer;

bool buffer_add(buffer *to, const void *data, size_t size);
bool buffer_add_text(buffer *to, const char *text);
/* The content with a zero at its end, or null if memory ran out. */
const char *buffer_text(buffer *of);
void buffer_free(buffer *of);

/* A copy, or null for null and if memory ran out. */
char *copy_text(const char *text);

#endif
