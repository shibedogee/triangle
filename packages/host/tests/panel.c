/* Shows an exported games/hosted inside a window that belongs to the program. Only for GTK. */
#include "triangle_host.h"

#include "check.h"

#include <gtk/gtk.h>
#include <stdbool.h>

typedef struct seen {
  bool loaded;
  bool hit;
} seen;

static void on_event(void *user, int32_t event, const char *name, const char *data) {
  seen *so_far = user;
  if (event == TRIANGLE_EVENT_LOADED) so_far->loaded = true;
  if (event == TRIANGLE_EVENT_MESSAGE && strcmp(name, "hit") == 0) so_far->hit = true;
  if (event == TRIANGLE_EVENT_ERROR) {
    fprintf(stderr, "%s\n", data);
    check_failures++;
  }
}

int main(int count, char **values) {
  if (count != 2) return 2;
#if GTK_MAJOR_VERSION >= 4
  gtk_init();
  GtkWidget *window = gtk_window_new();
#else
  gtk_init(NULL, NULL);
  GtkWidget *window = gtk_window_new(GTK_WINDOW_TOPLEVEL);
#endif
  gtk_window_set_default_size(GTK_WINDOW(window), 480, 270);
  g_object_ref(window);
  seen so_far = {0};
  triangle_host_options options = {
      .size = sizeof options, .folder = values[1], .on_event = on_event, .user = &so_far, .id = "triangle.test.panel", .window = window};
  triangle_host *host;
  CHECK(triangle_host_open(&options, &host) == TRIANGLE_OK);
  if (check_failures > 0) return 1;
#if GTK_MAJOR_VERSION >= 4
  gtk_window_present(GTK_WINDOW(window));
#else
  gtk_widget_show_all(window);
#endif
  CHECK(triangle_host_window(host) == window);
  CHECK(triangle_host_run(host) == TRIANGLE_ERROR_ARGUMENT);
  while (!so_far.hit && check_failures == 0) g_main_context_iteration(NULL, TRUE);
  CHECK(so_far.loaded);
  /* A message that is still on its way when the host goes must not reach it any more. */
  CHECK(triangle_host_pause(host) == TRIANGLE_OK);
  triangle_host_free(host);
  for (int i = 0; i < 50; i++) g_main_context_iteration(NULL, FALSE);
  /* The window is still there, and can take another game. */
  CHECK(triangle_host_open(&options, &host) == TRIANGLE_OK);
  so_far.hit = false;
  while (!so_far.hit && check_failures == 0) g_main_context_iteration(NULL, TRUE);
  triangle_host_free(host);
  if (check_failures == 0) puts("The panel works");
  return check_failures == 0 ? 0 : 1;
}
