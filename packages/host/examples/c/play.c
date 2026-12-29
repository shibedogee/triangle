/* Shows an exported game in a window and prints what it says: play <folder> */
#include <triangle_host.h>

#include <stdio.h>

static void on_event(void *user, int32_t event, const char *name, const char *data) {
  (void)user;
  switch (event) {
  case TRIANGLE_EVENT_LOADED: printf("%s is loaded: %s\n", name, data); break;
  case TRIANGLE_EVENT_MESSAGE: printf("%s: %s\n", name, data); break;
  case TRIANGLE_EVENT_ERROR: fprintf(stderr, "%s\n", data); break;
  }
  fflush(stdout);
}

int main(int count, char **values) {
  if (count != 2) {
    fprintf(stderr, "Usage: %s <folder of an exported game>\n", values[0]);
    return 2;
  }
  triangle_host_options options = {
      .size = sizeof options,
      .folder = values[1],
      .on_event = on_event,
      .id = "triangle.example.play",
      .state = "{\"player\": \"C\"}",
  };
  triangle_host *host;
  if (triangle_host_open(&options, &host) != TRIANGLE_OK || triangle_host_run(host) != TRIANGLE_OK) {
    fprintf(stderr, "%s\n", triangle_host_error());
    return 1;
  }
  triangle_host_free(host);
  return 0;
}
