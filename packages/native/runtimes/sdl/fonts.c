/* Finds the fonts of the machine by the names that games use in a browser. License: MIT-0 */
#include "runtime.h"

static bool give_file(const char *path, TriangleGive give, void *give_user) {
  size_t length = 0;
  void *bytes = SDL_LoadFile(path, &length);
  if (bytes == NULL) return false;
  give(give_user, bytes, length);
  SDL_free(bytes);
  return true;
}

#if defined(SDL_PLATFORM_WINDOWS)
#define WIN32_LEAN_AND_MEAN
#include <windows.h>

/* The registry has names such as "Arial (TrueType)" and "Cambria & Cambria Math (TrueType)", with the file of each. */
static bool find_file(HKEY root, const char *family, wchar_t *file, DWORD room) {
  HKEY fonts;
  if (RegOpenKeyExW(root, L"SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\Fonts", 0, KEY_READ, &fonts) != ERROR_SUCCESS) return false;
  bool found = false;
  size_t length = SDL_strlen(family);
  for (DWORD i = 0; !found; i++) {
    wchar_t name[256];
    DWORD name_room = SDL_arraysize(name), size = room - sizeof(wchar_t), type = 0;
    LSTATUS status = RegEnumValueW(fonts, i, name, &name_room, NULL, &type, (BYTE *)file, &size);
    if (status == ERROR_MORE_DATA) continue;
    if (status != ERROR_SUCCESS) break;
    file[size / sizeof(wchar_t)] = 0;
    char text[768];
    if (type != REG_SZ || WideCharToMultiByte(CP_UTF8, 0, name, -1, text, sizeof text, NULL, NULL) == 0) continue;
    if (SDL_strncasecmp(text, family, length) != 0) continue;
    const char *rest = text + length;
    found = *rest == 0 || SDL_strncmp(rest, " (", 2) == 0 || SDL_strncmp(rest, " & ", 3) == 0 || SDL_strncmp(rest, " Regular", 8) == 0;
  }
  RegCloseKey(fonts);
  return found;
}

bool fonts_find(void *user, const char *family, TriangleGive give, void *give_user) {
  (void)user;
  static const char *const names[][2] = {{"sans-serif", "Arial"}, {"serif", "Times New Roman"}, {"monospace", "Consolas"}, {"system-ui", "Segoe UI"},
                                         {"ui-sans-serif", "Segoe UI"}, {"ui-monospace", "Consolas"}, {"cursive", "Comic Sans MS"}, {"fantasy", "Impact"},
                                         {"Helvetica", "Arial"}, {"Times", "Times New Roman"}, {"Courier", "Courier New"}};
  for (size_t i = 0; i < SDL_arraysize(names); i++) {
    if (SDL_strcasecmp(family, names[i][0]) == 0) family = names[i][1];
  }
  wchar_t file[MAX_PATH], path[2 * MAX_PATH];
  if (!find_file(HKEY_LOCAL_MACHINE, family, file, sizeof file) && !find_file(HKEY_CURRENT_USER, family, file, sizeof file)) return false;
  if (wcschr(file, L'\\') != NULL) {
    lstrcpynW(path, file, SDL_arraysize(path));
  } else {
    UINT length = GetWindowsDirectoryW(path, MAX_PATH);
    if (length == 0 || length >= MAX_PATH) return false;
    lstrcatW(path, L"\\Fonts\\");
    lstrcatW(path, file);
  }
  char text[6 * MAX_PATH];
  return WideCharToMultiByte(CP_UTF8, 0, path, -1, text, sizeof text, NULL, NULL) != 0 && give_file(text, give, give_user);
}

#else

/* Fontconfig is on every desktop with Linux. It is looked for when a game needs it, so that others run without it. */
typedef struct FcPattern FcPattern;
typedef struct FcConfig FcConfig;

static struct {
  bool is_tried;
  FcConfig *config;
  FcPattern *(*parse)(const unsigned char *);
  int (*substitute)(FcConfig *, FcPattern *, int);
  void (*defaults)(FcPattern *);
  FcPattern *(*match)(FcConfig *, FcPattern *, int *);
  int (*text)(const FcPattern *, const char *, int, unsigned char **);
  void (*destroy)(FcPattern *);
} fc;

static bool open_fontconfig(void) {
  if (fc.is_tried) return fc.config != NULL;
  fc.is_tried = true;
  SDL_SharedObject *library = SDL_LoadObject("libfontconfig.so.1");
  if (library == NULL) return false;
  FcConfig *(*load)(void) = (FcConfig * (*)(void)) SDL_LoadFunction(library, "FcInitLoadConfigAndFonts");
  fc.parse = (FcPattern * (*)(const unsigned char *)) SDL_LoadFunction(library, "FcNameParse");
  fc.substitute = (int (*)(FcConfig *, FcPattern *, int))SDL_LoadFunction(library, "FcConfigSubstitute");
  fc.defaults = (void (*)(FcPattern *))SDL_LoadFunction(library, "FcDefaultSubstitute");
  fc.match = (FcPattern * (*)(FcConfig *, FcPattern *, int *)) SDL_LoadFunction(library, "FcFontMatch");
  fc.text = (int (*)(const FcPattern *, const char *, int, unsigned char **))SDL_LoadFunction(library, "FcPatternGetString");
  fc.destroy = (void (*)(FcPattern *))SDL_LoadFunction(library, "FcPatternDestroy");
  if (load == NULL || fc.parse == NULL || fc.substitute == NULL || fc.defaults == NULL || fc.match == NULL || fc.text == NULL || fc.destroy == NULL) return false;
  fc.config = load();
  return fc.config != NULL;
}

static bool is_generic(const char *family) {
  static const char *const names[] = {"sans-serif", "serif", "monospace", "system-ui", "ui-sans-serif", "ui-serif", "ui-monospace", "cursive", "fantasy",
                                      /* These have stand-ins of the same width, which browsers take too. */
                                      "Arial", "Helvetica", "Times New Roman", "Times", "Courier New", "Courier"};
  for (size_t i = 0; i < SDL_arraysize(names); i++) {
    if (SDL_strcasecmp(family, names[i]) == 0) return true;
  }
  return false;
}

bool fonts_find(void *user, const char *family, TriangleGive give, void *give_user) {
  (void)user;
  if (!open_fontconfig()) return false;
  /* As in Chrome, so that text is as wide as in the web version of the game. */
  if (SDL_strcasecmp(family, "sans-serif") == 0) family = "Arial";
  if (SDL_strcasecmp(family, "serif") == 0) family = "Times New Roman";
  /* Signs that mean something in a pattern get a backslash. */
  unsigned char name[512];
  size_t length = 0;
  for (const char *from = family; *from != 0 && length < sizeof name - 2; from++) {
    if (SDL_strchr("\\-:,", *from) != NULL) name[length++] = '\\';
    name[length++] = (unsigned char)*from;
  }
  name[length] = 0;
  FcPattern *wanted = fc.parse(name);
  if (wanted == NULL) return false;
  fc.substitute(fc.config, wanted, 0);
  fc.defaults(wanted);
  int result = 0;
  FcPattern *found = fc.match(fc.config, wanted, &result);
  fc.destroy(wanted);
  if (found == NULL) return false;
  /* It always finds something. Another font only counts for names that stand for any font of a kind. */
  bool fits = is_generic(family);
  unsigned char *text = NULL;
  for (int i = 0; !fits && fc.text(found, "family", i, &text) == 0; i++) fits = SDL_strcasecmp((const char *)text, family) == 0;
  bool given = fits && fc.text(found, "file", 0, &text) == 0 && give_file((const char *)text, give, give_user);
  fc.destroy(found);
  return given;
}

#endif
