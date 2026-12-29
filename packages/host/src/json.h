/* The little of JSON that the host needs: checking it, writing texts and reading lists of texts. */
#ifndef TRIANGLE_JSON_H
#define TRIANGLE_JSON_H

#include "buffer.h"

/* The first sign of the value, such as '{' for an object, or 0 if the text is not JSON. */
char json_kind(const char *text);

/* Adds a text in quotes, which is right in JSON and in JavaScript. Broken UTF-8 is replaced. */
void json_quote(buffer *to, const char *text);

/* Reads a list of at most `room` texts into `texts`. Returns how many there are, or -1. */
int json_read_texts(const char *text, buffer *texts, int room);

#endif
