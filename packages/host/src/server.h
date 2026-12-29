/*
 * A small web server for the files of one game, only for this computer. Web views load modules,
 * WebAssembly and code for the audio thread from an address, and not from files on the disk.
 */
#ifndef TRIANGLE_SERVER_H
#define TRIANGLE_SERVER_H

#include "buffer.h"

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

typedef struct server server;

/* Returns 1, or 0 if there is no such file, or -1 if it can't be read. Called by one thread at a time. */
typedef int32_t (*server_read_fn)(void *user, const char *path, buffer *out);

/* With port 0 it takes any. Returns null if it can't, with the reason in `error`. */
server *server_start(uint16_t port, server_read_fn read, void *user, char *error, size_t error_size);
/* Ends all connections and waits until `read` isn't running any more. Null is fine. */
void server_stop(server *of);
uint16_t server_port(const server *of);
/* Such as "http://127.0.0.1:23456/3f…/". Only who knows it can get files. */
const char *server_address(const server *of);

/* The port for the games of one name. Saved games belong to an address, so it has to stay the same. */
uint16_t server_port_of(const char *name);

/* The file that a request asks for. False for anything outside the game. `key` is like "/3f…/". */
bool server_read_path(const char *target, const char *key, buffer *path);
const char *server_type_of(const char *path);

#endif
