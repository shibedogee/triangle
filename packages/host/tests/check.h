/* A very small test runner. */
#ifndef TRIANGLE_CHECK_H
#define TRIANGLE_CHECK_H

#include <stdio.h>
#include <string.h>

static int check_failures;

#define CHECK(condition)                                                      \
  do {                                                                        \
    if (!(condition)) {                                                       \
      fprintf(stderr, "%s:%d: %s\n", __FILE__, __LINE__, #condition);         \
      check_failures++;                                                       \
    }                                                                         \
  } while (0)

#define CHECK_TEXT(got, wanted)                                               \
  do {                                                                        \
    const char *got_ = (got);                                                 \
    if (got_ == NULL || strcmp(got_, (wanted)) != 0) {                        \
      fprintf(stderr, "%s:%d: %s is \"%s\", not \"%s\"\n", __FILE__,          \
              __LINE__, #got, got_ ? got_ : "(null)", (wanted));              \
      check_failures++;                                                       \
    }                                                                         \
  } while (0)

#endif
