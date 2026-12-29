#include "bridge.h"
#include "_cgo_export.h"

static void on_event(void *user, int32_t event, const char *name, const char *data) {
  triangleGoEvent((uintptr_t)user, event, (char *)name, (char *)data);
}

static int32_t on_read(void *user, const char *path, triangle_file *file) {
  return triangleGoRead((uintptr_t)user, (char *)path, file);
}

int32_t triangle_go_open(triangle_host_options *options, uintptr_t user, int reads_files, triangle_host **host) {
  options->size = sizeof *options;
  options->user = (void *)user;
  options->on_event = on_event;
  if (reads_files) options->read = on_read;
  return triangle_host_open(options, host);
}
