#include "triangle_host.h"

/* Go's functions can't be handed to C, so these hand on to them. `user` is a cgo.Handle. */
int32_t triangle_go_open(triangle_host_options *options, uintptr_t user, int reads_files, triangle_host **host);
