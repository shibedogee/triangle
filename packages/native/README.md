# Native exports

Runs a Triangle game as a program of its own, without a browser. The exporter takes a **runtime folder**, puts the
game into its program, and the result is what players get. There is a runtime that comes with Triangle, and
everyone can make another.

A runtime can be written in any language, for any graphics API and with any library for windows, input and
sound. `include/triangle_native.h` is the contract: C17, no other headers. `runtimes/sdl` is the runtime that
comes with Triangle, and a template for others.

## Make a native game

In the editor, choose "Windows" or "Linux" in the Export window. The first time, it offers to download Triangle's runtime.
"Own runtime…" there takes the folder of another one. The command line does the same:

```
npm run export -- <project folder> --target windows-x64 --out game.zip
npm run export -- <project folder> --target windows-x64 --native <runtime folder> --out game.zip
```

The result is one program with the name of the game, and `THIRD-PARTY-NOTICES.txt` with the licenses of the engine and
of the runtime. That file has to stay with the game wherever it is given to somebody. The program has a copy of it too.

Pictures have to be PNG, JPEG, GIF or BMP, sounds Ogg Vorbis, MP3, FLAC or WAV, and fonts TTF, OTF or bitmap fonts.
The exporter names files that aren't.

Scripts run without a page. Of what browsers have, native games know `matchMedia` for the pointer, less motion and the size of the window, an
empty `location`, `URLSearchParams`, `fetch` for the files of the game, `console` and timers. The rest isn't there, such as `document`. The exporter
names each script that uses such a name without asking for it first, as in `typeof document !== 'undefined'`. `Device.openFile` and
`Device.saveFile` let the player choose a file with the dialogs of the system, as they do with those of a browser on the web.

Letters are drawn without shaping, so Arabic and the scripts of India come out wrong, and emoji have no colors.

What the runtime writes is in the folder that the system has for programs, under the id of the game:
`%APPDATA%` on Windows and `~/.local/share` on Linux. `saves` has the saved games and settings, and `log.txt` what went
wrong. `--graphics opengl` starts a game without Vulkan.

V8 is inside of the program, but systems only load libraries from files. So the first start writes it to
`%LOCALAPPDATA%\Triangle` or `~/.cache/triangle`, about 41 MB on Windows and 70 MB on Linux. Games with the same runtime
share it, and whoever deletes it gets it again at the next start. Those of older runtimes stay until somebody deletes them.

Programs that aren't signed and unpack something can look suspicious to a virus scanner, and Windows asks before it
starts one that comes from the internet. Signing works as for any program, after the export.

If the game can't go on, such as after a crash of the graphics driver, the player reads why and can start it again
right there.

## Triangle's own runtime

It isn't in the repository, since its libraries are large. It belongs to each release as `triangle-runtime-windows-x64.zip`
and `triangle-runtime-linux-x64.zip`, and `published.json` has the version, sizes and SHA-256 of both. The editor and the command line
download it once for all copies of Triangle, into `Triangle/runtime` in the system's folder for caches.

`node packages/native/runtimes/sdl/build.ts --out runtime --zips release` builds it on Linux, for Windows and Linux. The comment at
its start says what has to be installed. `--zips` also makes the files for a release and writes `published.json` and `NOTICES.txt`, which the
credits in the editor show. The files at the release have to be exactly these, or the editor refuses them.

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

- The `id` of a target begins with its system, such as `windows` in `windows-x64`, or `linux`, `macos` and so on. The editor
  goes by that when it looks for the program of a preset.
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

Besides the game's own files, the exporter puts two into it that a runtime can read with `triangle_read_file`:
`triangle/icon.png`, and `triangle/THIRD-PARTY-NOTICES.txt` if there is only the program. An `.exe` that has an icon gets
that of the game painted over it, in each size.

## Who does what

| Layer | In a browser | In a native game | Can be replaced |
|---|---|---|---|
| Game, scenes, scripts, user interface | Triangle in JavaScript | the same code | no |
| JavaScript | the browser's | V8 | `TriangleScripts` |
| Graphics | PixiJS on WebGPU or WebGL2 | the same batches and shaders as draw calls | `TriangleGraphics` |
| Window, cursor, clipboard, rumble, dialogs for files | the page | the runtime | `TriangleWindow` |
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
4. Take a JavaScript engine: `triangle_v8("ClearScriptV8.win-x64.dll")` or one of your own.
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
C only exchange numbers, texts and bytes. The library has them for V8. QuickJS was only measured, for those who want to
make very small programs with it:

| | Speed | Size on Windows, Linux |
|---|---|---|
| V8, through ClearScript's library | that of Chrome | 30 MB, 59 MB, and 11 MB for its data about languages |
| QuickJS | 10 to 60 times slower | 1.4 MB |

Milliseconds of scripts and engine in a frame, with Triangle itself on a cloud server, without drawing and physics:

| Sprites, of which have a script | V8 | QuickJS |
|---|---|---|
| 200, 50 | 0.3 | 2.6 |
| 1,000, 200 | 0.4 | 12 |
| 3,000, 1,000 | 0.8 | 44 |
| 10,000, 1,000 | 1.8 | 109 |

A frame has 16.7 ms at 60 frames per second.
