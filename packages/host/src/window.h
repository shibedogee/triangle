/* What the host needs of webview beside its C functions, and what only C++ can do. */
#ifndef TRIANGLE_WINDOW_H
#define TRIANGLE_WINDOW_H

#include <stddef.h>

#ifdef __cplusplus
extern "C" {
#endif

/* A `webview_t`, or null with the reason in `error`, which webview's own C function doesn't tell. */
void *window_open(int dev_tools, void *parent, char *error, size_t error_size);
/*
 * Runs what webview has put off until later. Destroying it with such calls on their way crashes in a
 * window of somebody else, whose event loop goes on.
 */
void window_settle(void *view);
/* Shows the game in a window of somebody else. 0 fills it. Only Windows needs a size. */
void window_fit(void *view, int width, int height);

#ifdef __cplusplus
}
#endif

#endif
