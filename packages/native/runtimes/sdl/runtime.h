/* The parts of the runtime. main.c has the window and puts them together. License: MIT-0 */
#ifndef RUNTIME_H
#define RUNTIME_H

#include <SDL3/SDL.h>

#include "triangle_native.h"

/* graphics.c: draws with wgpu, on Vulkan or OpenGL. `wanted` is "vulkan", "opengl" or NULL for the best one. */
const TriangleGraphics *graphics_open(SDL_Window *window, const char *wanted);
void graphics_close(void);

/* sound.c: plays what the game's mixer makes. */
uint32_t sound_open(void);
void sound_start(TriangleGame *game);
void sound_close(void);

/* fonts.c: finds the fonts of the machine. */
bool fonts_find(void *user, const char *family, TriangleGive give, void *give_user);

/* events.c: tells the game what the player does, and has what the game asks of the window. */
/* `fullscreen_key` is whether F11 fills the screen. */
const TriangleWindow *window_open(SDL_Window *window, bool fullscreen_key);
/* False when the player wants to close the window. */
bool window_event(TriangleGame *game, const SDL_Event *event);
void window_gamepads(TriangleGame *game);
/* Whether the player can see it, and whether the game wants to end. */
bool window_visible(void);
bool window_ends(void);
void window_close(void);

/* Writes a line where problems are looked for. */
void write_line(TriangleLevel level, const char *text);

#endif
