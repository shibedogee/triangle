#include "json.h"

#include <stdint.h>
#include <string.h>

/* Deeper values are refused, so that nobody can use up the stack. */
enum { MOST_LEVELS = 512 };

static const char REPLACEMENT[] = "\xef\xbf\xbd";

/* How many bytes the character at `at` has, or 0 if it is broken. */
static size_t utf8_size(const unsigned char *at) {
  if (at[0] < 0x80) return 1;
  size_t size = at[0] >= 0xc2 && at[0] < 0xe0 ? 2 : at[0] >= 0xe0 && at[0] < 0xf0 ? 3 : at[0] >= 0xf0 && at[0] < 0xf5 ? 4 : 0;
  for (size_t i = 1; i < size; i++) {
    if ((at[i] & 0xc0) != 0x80) return 0;
  }
  /* Longer than needed, halves of pairs, and beyond the last character. */
  if ((at[0] == 0xe0 && at[1] < 0xa0) || (at[0] == 0xed && at[1] >= 0xa0) || (at[0] == 0xf0 && at[1] < 0x90) ||
      (at[0] == 0xf4 && at[1] >= 0x90)) {
    return 0;
  }
  return size;
}

static void skip_space(const char **at) {
  while (**at == ' ' || **at == '\t' || **at == '\n' || **at == '\r') ++*at;
}

/* Four hexadecimal digits, or -1. */
static int32_t read_hex(const char **at) {
  int32_t value = 0;
  for (int i = 0; i < 4; i++, ++*at) {
    char c = **at;
    int digit = c >= '0' && c <= '9' ? c - '0' : c >= 'a' && c <= 'f' ? c - 'a' + 10 : c >= 'A' && c <= 'F' ? c - 'A' + 10 : -1;
    if (digit < 0) return -1;
    value = value * 16 + digit;
  }
  return value;
}

static void add_character(buffer *to, uint32_t code) {
  char bytes[4];
  size_t size;
  if (code < 0x80) {
    bytes[0] = (char)code;
    size = 1;
  } else if (code < 0x800) {
    bytes[0] = (char)(0xc0 | code >> 6);
    size = 2;
  } else if (code < 0x10000) {
    bytes[0] = (char)(0xe0 | code >> 12);
    size = 3;
  } else {
    bytes[0] = (char)(0xf0 | code >> 18);
    size = 4;
  }
  for (size_t i = 1; i < size; i++) bytes[i] = (char)(0x80 | (code >> 6 * (size - 1 - i) & 0x3f));
  buffer_add(to, bytes, size);
}

/* Reads a text with its quotes. `to` can be null, to only check it. */
static bool read_text(const char **at, buffer *to) {
  if (**at != '"') return false;
  ++*at;
  while (**at != '"') {
    if ((unsigned char)**at < 0x20) return false;
    if (**at != '\\') {
      size_t size = utf8_size((const unsigned char *)*at);
      if (size == 0) return false;
      if (to != NULL) buffer_add(to, *at, size);
      *at += size;
      continue;
    }
    ++*at;
    char kind = *(*at)++;
    if (kind == 'u') {
      int32_t code = read_hex(at);
      if (code < 0) return false;
      if (code >= 0xd800 && code < 0xdc00 && (*at)[0] == '\\' && (*at)[1] == 'u') {
        const char *second = *at + 2;
        int32_t low = read_hex(&second);
        if (low >= 0xdc00 && low < 0xe000) {
          code = 0x10000 + ((code - 0xd800) << 10) + (low - 0xdc00);
          *at = second;
        }
      }
      /* A zero would end the text early in C. */
      if (to != NULL) add_character(to, (code >= 0xd800 && code < 0xe000) || code == 0 ? 0xfffd : (uint32_t)code);
      continue;
    }
    static const char KINDS[] = "\"\\/bfnrt", SIGNS[] = "\"\\/\b\f\n\r\t";
    const char *found = kind == 0 ? NULL : strchr(KINDS, kind);
    if (found == NULL) return false;
    if (to != NULL) buffer_add(to, &SIGNS[found - KINDS], 1);
  }
  ++*at;
  return true;
}

static bool is_digit(char c) { return c >= '0' && c <= '9'; }

static bool skip_digits(const char **at) {
  if (!is_digit(**at)) return false;
  while (is_digit(**at)) ++*at;
  return true;
}

static bool skip_number(const char **at) {
  if (**at == '-') ++*at;
  if (**at == '0') ++*at;
  else if (!skip_digits(at)) return false;
  if (**at == '.' && (++*at, !skip_digits(at))) return false;
  if (**at == 'e' || **at == 'E') {
    ++*at;
    if (**at == '+' || **at == '-') ++*at;
    return skip_digits(at);
  }
  return true;
}

static bool skip_word(const char **at, const char *word) {
  size_t size = strlen(word);
  if (strncmp(*at, word, size) != 0) return false;
  *at += size;
  return true;
}

static bool skip_value(const char **at, int level);

static bool skip_parts(const char **at, int level, char end) {
  ++*at;
  skip_space(at);
  if (**at == end) return ++*at, true;
  for (;;) {
    if (end == '}') {
      skip_space(at);
      if (!read_text(at, NULL)) return false;
      skip_space(at);
      if (*(*at)++ != ':') return false;
    }
    if (!skip_value(at, level + 1)) return false;
    char sign = **at;
    if (sign == 0) return false;
    ++*at;
    if (sign == end) return true;
    if (sign != ',') return false;
  }
}

static bool skip_value(const char **at, int level) {
  if (level > MOST_LEVELS) return false;
  skip_space(at);
  bool good;
  switch (**at) {
  case '{': good = skip_parts(at, level, '}'); break;
  case '[': good = skip_parts(at, level, ']'); break;
  case '"': good = read_text(at, NULL); break;
  case 't': good = skip_word(at, "true"); break;
  case 'f': good = skip_word(at, "false"); break;
  case 'n': good = skip_word(at, "null"); break;
  default: good = skip_number(at);
  }
  skip_space(at);
  return good;
}

char json_kind(const char *text) {
  const char *at = text;
  skip_space(&at);
  char kind = *at;
  at = text;
  return skip_value(&at, 0) && *at == 0 ? kind : 0;
}

void json_quote(buffer *to, const char *text) {
  static const char HEX[] = "0123456789abcdef";
  buffer_add(to, "\"", 1);
  for (const unsigned char *at = (const unsigned char *)text; *at != 0;) {
    if (*at == '"' || *at == '\\') {
      buffer_add(to, "\\", 1);
      buffer_add(to, at++, 1);
    } else if (*at == '\n' || *at == '\t') {
      buffer_add(to, *at++ == '\n' ? "\\n" : "\\t", 2);
    } else if (*at < 0x20 || *at == 0x7f) {
      char code[6] = {'\\', 'u', '0', '0', HEX[*at >> 4], HEX[*at & 15]};
      buffer_add(to, code, sizeof code);
      at++;
    } else {
      size_t size = utf8_size(at);
      if (size == 0) buffer_add_text(to, REPLACEMENT);
      else buffer_add(to, at, size);
      at += size == 0 ? 1 : size;
    }
  }
  buffer_add(to, "\"", 1);
}

int json_read_texts(const char *text, buffer *texts, int room) {
  const char *at = text;
  skip_space(&at);
  if (*at++ != '[') return -1;
  skip_space(&at);
  if (*at == ']') return 0;
  for (int count = 0; count < room; count++) {
    texts[count].size = 0;
    skip_space(&at);
    if (!read_text(&at, &texts[count])) return -1;
    skip_space(&at);
    char sign = *at++;
    if (sign == ']') return count + 1;
    if (sign != ',') return -1;
  }
  return -1;
}
