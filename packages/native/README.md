# Native exports

Runs a Triangle game as a program of its own, without a browser. The editor has no native exporter built in:
it takes a **runtime folder**, puts the game into it, and the result is a program to give to players.

A runtime can be written in any language, for any graphics API and with any library for windows, input and
sound. `include/triangle_native.h` is the contract: C17, no other headers. `runtimes/sdl` is the runtime that
comes with Triangle, and a template for others.

## Make a native game

```
npm run export -- <project folder> --native <runtime folder> --target windows-x64 --out game.zip
```

The result is one program with the name of the game, and `THIRD-PARTY-NOTICES.txt` with the licenses of the engine and
of the runtime. That file has to stay with the game wherever it is given to somebody. The program has a copy of it too.

Pictures have to be PNG, JPEG, GIF or BMP, sounds Ogg Vorbis, MP3, FLAC or WAV, and fonts TTF, OTF or bitmap fonts.
The exporter names files that aren't.

Triangle's own runtime isn't in the repository, since its libraries are large. `node packages/native/runtimes/sdl/build.ts --out runtime`
builds it on Linux, for Windows and Linux. The comment at its start says what has to be installed.

What the runtime writes is in the folder that the system has for programs, under the id of the game:
`%APPDATA%` on Windows and `~/.local/share` on Linux. `saves` has the saved games and settings, and `log.txt` what went
wrong. `--graphics opengl` starts a game without Vulkan.

V8 is inside of the program, but systems only load libraries from files. So the first start writes it to
`%LOCALAPPDATA%\Triangle` or `~/.cache/triangle`, about 41 MB on Windows and 70 MB on Linux. Games with the same runtime
share it, and whoever deletes it gets it again at the next start. Programs that aren't signed and do this can look
suspicious to a virus scanner. Signing works as for any program, after the export.

## The runtime folder

`runtime.json` says what is in it. Each target has a folder with the name of its `id`:

```json
{
  "format": 1,
  "name": "Triangle", "version": "1.0.0",
  "api": 1,
  "notices": "THIRD-PARTY-NOTICES.txt",
  "reads": [],
  "targets": [
    { "id": "windows-x64", "title": "Windows", "program": "game.exe", "files": ["game.exe"], "shaders": ["wgsl"] }
  ]
}
```

- `api` is `TRIANGLE_NATIVE_VERSION` of the header that the runtime was built with.
- `notices` is a file with the licenses of what is in the programs. It becomes a part of the one beside each game.
- `reads` has the endings of formats that the runtime's own `TriangleDecoders` and `TriangleText` read, such as `webp`.
- `files` go to the players. `program` is one of them and gets the name of the game.
- `shaders` are the languages that its graphics take: `wgsl`, `glsl` or both.

## One file or several

The exporter puts the game into the program if that has a place for it: a `TriangleInside` with the mark
`TRIANGLE_INSIDE`, once. Otherwise the game is `game.pack` beside the program, and nothing else changes.

A runtime can put its own files in there too, when it is built. Name the program and the files:

```
node packages/native/bundle.ts game.exe ClearScriptV8.win-x64.dll icudtl.dat
```

The program gets them back with `triangle_unpack`, as files in a folder of your choice. `runtimes/sdl/main.c` does both.

## Who does what

| Layer | In a browser | In a native game | Can be replaced |
|---|---|---|---|
| Game, scenes, scripts, user interface | Triangle in JavaScript | the same code | no |
| JavaScript | the browser's | V8, or QuickJS | `TriangleScripts` |
| Graphics | PixiJS on WebGPU or WebGL2 | the same batches and shaders as draw calls | `TriangleGraphics` |
| Window, cursor, clipboard, rumble | the page | the runtime | `TriangleWindow` |
| Keys, pointers, gamepads | events of the page | the runtime sends events | `triangle_event` |
| Mixer and effects | Web Audio | the library's mixer | no, so that games sound the same everywhere |
| Loudspeaker | the browser's | the runtime asks for samples | `triangle_mix` |
| Letters | the browser's | the library's, or the system's | `TriangleText` |
| Reading images and sounds | the browser's | the library's, others can be added | `TriangleDecoders` |
| Saved games and the game's file | IndexedDB, the server | a folder | `TriangleFiles` |
| Physics | Box2D | Box2D, the same build in V8 | no, or games would play differently |

## A runtime in eight steps

1. Open the game's file, inside of the program or beside it: `triangle_disk_files`, and `triangle_read_info` for the title and size of the window.
2. Open a window and the graphics card, and fill in `TriangleGraphics`. It has functions for textures
   and programs, one `draw` for a whole frame, and one that reads a texture back for screenshots.
3. Fill in `TriangleWindow`. What is missing there, the game does without.
4. Take a JavaScript engine: `triangle_v8("ClearScriptV8.win-x64.dll")`, `triangle_quickjs()` or one of your own.
5. `triangle_open` with all of that in a `TriangleRuntime`.
6. In the loop: send what happened with `triangle_event`, then call `triangle_frame`. When it gives false, stop.
7. In the callback of the sound: `triangle_mix`. It is made for another thread.
8. `triangle_close`.

The library never opens a window or a device by itself. Game code only runs in `triangle_open`, `triangle_event`
and `triangle_frame`. The library reads pictures and sounds on threads of its own, so a runtime's `TriangleDecoders` are
called there, and V8 has some more to make scripts faster.

## Graphics

The engine plans a frame as it does for the web, with the same shaders. It arrives as one `TriangleFrame`:
all corners, indices and uniforms in one piece of memory, a list of passes, and a list of draw calls. There is no
state in between, so it can be handed to any API, also from another thread.

Shaders come in WGSL or in GLSL ES 3.00. `describe` says which one a runtime takes. WGSL works with wgpu and
Dawn as it is, and naga and Tint make SPIR-V, HLSL and Metal from it.

## JavaScript

`TriangleScripts` has five functions: open, provide a C function, run a script, call one, close. Scripts and
C only exchange numbers, texts and bytes.

| | Speed | Size on Windows, Linux |
|---|---|---|
| V8, through ClearScript's library | that of Chrome | 30 MB, 59 MB, and 11 MB for its data about languages |
| QuickJS | 30 to 60 times slower | 1.4 MB, part of the library |

Milliseconds of scripts and engine in a frame, with Triangle itself on a cloud server, without drawing and physics:

| Sprites, of which have a script | V8 | QuickJS |
|---|---|---|
| 200, 50 | 0.3 | 2.6 |
| 1,000, 200 | 0.4 | 12 |
| 3,000, 1,000 | 0.8 | 44 |
| 10,000, 1,000 | 1.8 | 109 |

A frame has 16.7 ms at 60 frames per second. So V8 is the default, and QuickJS is for small games that have to
be small files.
