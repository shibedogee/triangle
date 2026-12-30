# Triangle architecture

Triangle is a 2D-only, visual-first game engine for the web. This page has the parts, the
conventions, and the decisions with their reasons. `status.md` says what works.

## Goals

- The same scene looks the same on WebGPU and on WebGL2.
- Physics is Box2D's own C code, compiled to WebAssembly.
- A game is data plus scripts: `project.triangle`, `.scene` and `.prefab` files, images, sounds,
  shaders and script files. The visual editor writes the same files that the player reads.
- Scripts are TypeScript, JavaScript, CoffeeScript or Dart, and see only Incline, which they have without importing it.

## Parts

| Folder | What it does | May import |
|---|---|---|
| `packages/box2d` | Upstream Box2D as WebAssembly, with a small C layer on top. | nothing |
| `packages/shaders` | Makes GLSL for WebGL2 out of WGSL, and WGSL out of GLSL that was written by hand, with naga. Used while building, and by the editor. | nothing |
| `packages/engine/src/render` | Draws lists of pictures, meshes, groups and effects on WebGPU or WebGL2. Knows nothing of scenes. | `math.ts` |
| `packages/engine/src/physics` | Bodies, shapes, contacts, joints and queries, on top of `packages/box2d`. Knows nothing of scenes. | `math.ts`, `outline.ts`, `packages/box2d` |
| `packages/engine/src/audio` | Plays sounds and mixes them, on top of zvuk. Knows nothing of scenes. | `math.ts`, `@schmooky/zvuk` |
| `packages/engine/src/runtime` | Scene tree, scripts, input, user interface, the game loop, and everything that nodes can have. | the `types.ts` of the other three, and their `create…` functions |
| `packages/engine/src/runtime/files` | The checks for every kind of game file, and which other files each uses. The export uses it too. | `math.ts` and the like |
| `packages/incline` | Incline, the script API: what scripts have. `names.md` lists it. `src` passes on the engine's exports, `types` describes them, and `dart` is the same for Dart. | `triangle/incline` |
| `packages/scripts` | Makes one JavaScript module out of the scripts of a game. | esbuild, CoffeeScript, what `packages/dart` gives it |
| `packages/dart` | Dart's compilers and its language server, for the editor and the command line. | `packages/scripts` |
| `packages/editor` | The visual editor, with Preact. `npm run editor` starts it, `npm run editor:build` builds it. | `triangle/files`, `triangle/editor`, `packages/scripts`, `packages/shaders`, `packages/export`, `packages/codecs` |
| `packages/export` | Checks a game and makes a folder, a zip or one HTML file of it. | `triangle/files`, `packages/scripts`, `packages/shaders` |
| `packages/codecs` | Encoders for Ogg Vorbis, WebP and Brotli as WebAssembly. The editor hands them to the export. | nothing |
| `packages/importers` | Turns files of Aseprite and LDtk into files of a project. The editor loads it when it is needed. | `triangle/files`, `aseprite-io` |
| `packages/native` | Runs an exported game without a browser: a library in C, the header for runtimes, and a runtime with SDL and wgpu. | nothing of the engine. The other half is `packages/engine/src/native` |
| `packages/host` | A C library that runs an exported game in a native window, with a package for Go. | webview, and nothing of the engine |
| `games/*` | Example games. | `triangle/player` or nothing |

The engine has these entrances: `triangle/player` starts a game, `triangle/page` is the ready-made
page of an exported game, `triangle/native` starts a game in a native runtime, `triangle/embed` puts a game into an element of any page, `triangle/files` reads game files without a browser, `triangle/incline` is what
`incline` passes on, and `triangle/editor` has what only the editor needs, such as the scene view.

`render/types.ts`, `physics/types.ts` and `audio/types.ts` are the contracts between the parts.

## Conventions

- **World units are meters**, x to the right and y **down**, as in the editor design. Gravity is
  `[0, 9.81]` and an upward jump is a negative y impulse.
- **Two separate scales.** `pixelsPerMeter` (32 by default, per project) only says how large an
  image is in the world: a 64 px image is 2 m wide. How many screen pixels a meter covers comes from
  the camera and the size of the canvas.
- **Angles are radians**, clockwise on screen, in the API and in files. The editor shows degrees.
- **Colors** are `0xRRGGBB` in the API and `"#RRGGBB"` in files. Fields of scripts for a color take both in files.
- Source is TypeScript in strict mode, imported with the `.ts` ending.

## Decisions

### PixiJS draws, behind our own interface

The developer picked PixiJS on 2026-12-28, on the condition that we take the best ideas from melonJS and
patch PixiJS's WebGPU renderer ourselves where needed. All PixiJS code is in `render/`. The rest of
the engine only sees `render/types.ts`, so another renderer could still replace it.

- `auto` tries WebGPU first and then WebGL2. The WebGPU device is requested before anything touches
  the canvas, because a canvas can't change its graphics API afterwards.
- There is no Canvas 2D fallback, on purpose. PixiJS falls back to it silently, so its renderers are
  constructed directly and never through `autoDetectRenderer`. A player whose browser has neither
  API gets a message that says so.
- The scene tree is ours. PixiJS gets one container with our own batcher and shader, which draws a
  list of sprites. Our shader keeps the neighboring frames of a sprite sheet from bleeding in.
- PixiJS throws away what wasn't drawn for a minute, and makes it again from what it was made of. The engine doesn't keep the pixels of
  its textures, so that must never happen to them: `SpriteTexture` and `CanvasTexture` turn it off, and nothing else makes textures.
- The project can ask for smoothed edges (`rendering.antialias`), which draws each point four times. In WebGL2 a texture with that needs a format with a fixed size, and
  PixiJS only has one for `bgra8unorm`. Its picture is only complete after `finishRenderPass`.
- The PixiJS version is pinned, because the custom batcher uses its internals.

### Upstream Box2D, built here

`packages/box2d` compiles an exact commit of `erincatto/box2d`'s `main` branch, unmodified. Two
builds exist: 128-bit SIMD, and a scalar one for browsers without it. Both are single-threaded, so
a game needs no special server headers. Browsers offer no AVX2 to WebAssembly. Forcing Box2D's
8-wide AVX2 path on gained 2 to 4% at 2,000 bodies, because each operation is split into two
128-bit halves, and it needs a patch, so it is left off.

The npm package `box2d3-wasm` was the alternative. Its SIMD build also has threads, which need
cross-origin isolation headers, and it carries a fork's patches.

### Polygons can have any outline

Box2D's polygons are convex, with up to 8 corners. Ours have any outline that doesn't cross itself, since that
is what one draws and what a picture has. `outline.ts` cuts it into triangles with earcut, which is there for
drawing anyway, and joins them again as long as the pieces stay convex.

- All pieces go to Box2D with the number of the one shape, so contacts, triggers and hits come once. Chains
  work the same way.
- All cuts go from corner to corner. So a flat side is never made of two pieces, at whose seam a body
  that slides along could get stuck.
- "Fit" in the editor finds the outline (`runtime/silhouette.ts`). It draws the sprite or the tiles of a node into a
  mask, from what the scene view keeps of the images, and follows the edges between pixels. So the corners of
  tiles are exact, which `d3-contour` would cut off. Then it leaves out what matters less than a hundredth of the picture.
- Each area gets a polygon of its own. One with a hole becomes two or more without, since a polygon has just one line.

### zvuk plays, our effects plug into it

The developer picked zvuk with our own effects on 2026-12-28, over a full mixer of our own. zvuk is young
and has one maintainer, so its version is pinned and none of its objects leave `audio/`.

- The project file lists the clips and the buses (`audio` in `project-file.ts`). Buses can have
  effects, and one bus can turn another one down (ducking).
- Reverb, echo and ducking are ours (`effects.ts`) and run on the browser's audio thread
  (`effects.worklet.ts`). zvuk has no echo, and its own ducking sticks while the game's thread is
  busy.
- The last thing before the speakers is our own limiter (`master.ts`), which can't be taken out. Its ceiling
  is `audio.buses.Master.ceiling` in the project file, -1 dB by default. zvuk's own is the browser's compressor. In
  recordings of 6 to 12 loud sounds at once, up to 1.2 dB too much got through in Chrome, and 0.8 dB in Firefox.
  What is above 0 dB is cut off, and crackles. It stays only as the fallback for pages without AudioWorklet, such as those
  on plain http.
- "Master" in the project file is what all buses lead to, and no bus itself. Its effects come before its volume, as on
  the buses, and the limiter after it. For that, `master.ts` uses the one private field of zvuk that we touch.
- The volume of a bus and of the master goes up to 2 (`LOUDEST` in `bus.ts`, about +6 dB). zvuk's ends at 1, so it gets half of the volume, and
  a gain of 2 behind it, or before it on the master, makes up for that.
- Each bus goes through a `Route` (`route.ts`): its pan, and then the master or another bus (`output`). A project file in which sound would
  go round in a circle, through outputs and ducking together, is an error (`leadsTo`), since browsers are silent then.
- The fades of a clip are multiplied into its samples as it is read, so they are the same in songs, regions and loops.
- A clip with `stream` is played by the browser's own player (`stream.ts`), from the bytes of its file in memory. That player goes on while the
  sound of the page stands still, so it is held together with it.
- Sound starts with the first click or key press, because browsers demand it. Music and loops wait
  for that, other sounds are left out.
- A sound that fails to load gives a warning, and so does one that a script names and that isn't on the list. The game goes on
  without it. Warnings go to `onWarning` of whoever starts the game, or else to the browser's console. The editor shows them in its
  own console, with a way out, because an export that is silent for no visible reason looks like a mistake of the export.
- MP3 and WAV play in every browser. Ogg does not in Safari before 18.4.

### Songs are exact to the sample, and their clock is what is heard

`Audio.playSynced` (`synced.ts`) goes past zvuk and uses the browser's own sources, on the inputs of zvuk's buses.

- All tracks get each command for the same block of 128 samples, about 60 ms ahead. None is ever moved alone, so nothing
  can drift apart. `tests/audio/synced.ts` records what leaves the mixer and compares it with what the song says.
- Where the song is comes from the commands and the audio clock (`playhead.ts`), never from adding up frames.
- The clock of a song is what the player hears: `heard-clock.ts` turns a moment of `performance.now()` into one of the audio
  clock. In Chrome, `getOutputTimestamp` says it to 0.15 ms. In Firefox 146 it leaves the delay of the sound card out, and
  `currentTime` goes in steps of 21 ms, so there it is worked out from the smallest difference of both clocks and the
  delays that the browser tells of. The 32 samples that our limiter looks ahead are counted too.
- Nobody tells the browser how late wireless headphones are. `Audio.offset` adds that. The timing test measures it.
- Firefox plays a sound only at speeds that make a whole number of samples a second out of it. So all browsers get the
  nearest one of those (`exactSpeed`), and none is off by milliseconds after some minutes.
- `Song` (`runtime/song.ts`) adds beats, and `playAt`, which hands a sound to the browser 0.3 s ahead for an exact moment.
  `TempoMap` (`tempo.ts`) counts beats and bars over changes of the tempo. The editor draws its lines with it.
- `Input.events` keeps each press with the time of the browser's event. Browsers have no events for gamepads, so those
  are read every 4 ms between frames once a script asks for events.
- A frame can be long enough for a press and the beginning of a drag. Then `Pointer` is where the press was for that frame, and goes
  on in the next one (`input/pointer.ts`). Or else what is under the pointer by now would be taken hold of.

### Regions are played like songs

A region is a part of a clip with a name, a color and maybe an event, in the project file (`audio.clips[…].regions`). The idea is FerretEngine's.
The code is our own.

- zvuk can only repeat all of a clip, and goes to another place with a gap. So sounds of clips that have regions are played by the sources
  that play songs (`source.ts` says which of the two plays a sound). To scripts both are a `Voice`.
- A `Playhead` is a list of sections, each with a start on the audio clock, a place in the clip and an end or a loop. "Go on with that region at the
  end of this one" adds a section, and the sources of both are handed to the browser ahead for the same sample. So
  a frame that is late can't make a gap. `tests/audio/synced.ts` records it: no sample is missing or there twice.
- In the middle of a region (`now`, `beat`, `bar`), the two go over into each other within 8 ms, so that it doesn't click.
- Events come from the same sections and the clock of what is heard (`RegionWatch` in `regions.ts`), once in each frame. A short
  region that is over within one frame still gives both events.
- Firefox 146 starts a sound 19 to 40 ms after the time it is asked for if that time is too near, and leaves out what it missed at the end.
  It tells no base latency, so where that is 0, sounds get the lead that songs have (0.06 s in place of 0.01 s). Recorded in Chrome 159 and
  Firefox 146.0.1, regions then begin, repeat and end on the sample.
- Whether a region repeats without a jump is worked out in the editor (`src/project/seam.ts`), from the unpacked clip.

### Scripts are node classes

As in the editor design: a script file's default export is a class that extends `Node2D`, and the
scene's node *is* an instance of it. `onReady`, `onUpdate(dt)` and `onFixedUpdate(dt)` are its
hooks, and `@expose` marks fields that the scene file, and later the inspector, can set. A field for a node gets it when the
node enters the scene (`links` in `node-state.ts`), since before that the other one may not exist.

The engine gets scripts through one function, `loadScript(path)`, which returns the module. Where a
bundler makes the game, it provides it. An exported game has it from `packages/scripts`, and the
editor can do the same: `buildScripts` makes one module out of all scripts, whichever language each
is written in, and `game.reloadScripts` puts new code into a game that is running.

- Everything that runs as JavaScript in the end is compiled the same way, so scripts can import and
  extend each other across languages. Types are taken out and not checked.
- What scripts import acts on the game that is running (`runtime/running.ts`), so several games can
  be on one page.
- The state of a node is in `NodeState`, apart from the class that scripts extend. A field of a
  script can't clash with it, and a reload can put a new instance in the place of the old one.
- Each listener, timer and tween knows which node and which version of its script made it
  (`Author`). That gives errors their place, and ends what old code has left behind.
- A script that throws is reported with its file, node and hook. The game goes on.

### Scripts have Incline without importing it

The developer asked for it: "Instead of calling import on Node2D, it just exists by default". It is an import that nobody has to
write, and nothing global, since Incline has names that browsers use too.

- `buildScripts` lets esbuild do it, with its `inject`: a name that a script uses and doesn't make or import itself is
  taken from a module with all names. CoffeeScript is JavaScript by then. `INCLINE_NAMES` in
  `packages/scripts/src/incline.ts` is the list, and a test compares it with the engine.
- The script editor puts a line that imports the names before the text that TypeScript gets, in `head.ts`. All
  places in `answers.ts` are counted without that line. Names that the script makes itself are left out of it.
- `needlessImport` finds imports that do nothing, for the line in the console. It looks for them in the text, since
  esbuild doesn't tell which names an import has. A mistake there would only be a line too many or too few.
- `games/first-playable` is built by Vite, which gets the scripts from `buildScripts`, too.

### CoffeeScript gets TypeScript's answers

All help with scripts starts with the page (`warmUp` in `language.ts`), since reading the types takes seconds: the worker looks at two small scripts of its own
before there is a project, and Dart's language server at one. Dart's only starts by itself if its files are on this computer. In a copy of the
editor on a web server, it waits for a project with a script in Dart. A project's scripts are looked at from when it is opened, not from when the Script sheet is.

The script editor asks TypeScript's language service in a worker (`packages/editor/src/scripts/answers.ts`), which
reads TypeScript and JavaScript. For CoffeeScript, `coffee-shadow.ts` writes the syntax tree of its compiler as
JavaScript that is made for TypeScript to understand, with the place of each word, and nothing ever runs it. The
compiler's own output, which the game runs, won't do: its fields come after the class, its loops count,
and its comments with types move.

- The compiler stops at the first mistake. `coffee.ts` leaves out that line and reads the script again, so all
  mistakes are found, and the rest of the script still has its help.
- `coffeescript.ts` colors, indents and folds without reading the whole script. Its test compares its colors
  with the compiler's own words, over a file with all of the syntax.
- The compiler passes some things on that no browser can start with, such as HTML tags or a `break` outside of
  loops. `packages/scripts/src/coffee-faults.ts` finds them, for the script editor and for a build that failed. A test
  builds a file with all of the syntax, so that the two agree.
- Which names belong to Incline is asked of TypeScript, in these three languages (`api` in `answers.ts`).
- Comments that begin with `#**` or `###**` become the `/** … */` that TypeScript knows, in `docsOf`. `fieldDocs` in
  `answers.ts` gives the inspector what they say about exposed fields. The running game knows nothing of them.
- `coffee-format.ts` moves spaces only where the compiled JavaScript stays the same.
- The editor bundles CoffeeScript's files for Node. In those that npm has for browsers, the classes have lost their
  names, which the syntax tree is made of.

### A script in Dart is two objects

A class in Dart can't extend one of JavaScript, and a scene has nodes that are JavaScript. So each node with a script in Dart is a pair: a
node of the engine, whose class is made for the script, and a Dart object that holds it. `Node2D` in Dart is a class of `packages/incline/dart` that
asks the engine's node for everything (`Scripted.js`). The engine knows nothing of Dart.

- `packages/scripts/src/dart/read.ts` reads the classes of a script without Dart, from the text: names, types, fields, parameters, comments.
  `program.ts` writes the JavaScript class for each class of a node, with a method or property for each public member, and
  what connects them, which `runtime.ts` runs. The overridden hooks and methods of one side are found from the other, so that classes can extend each other
  over any number of files. Only JavaScript that extends Dart can't be extended by Dart again: Dart would have to know it before it starts.
- Incline is imported in each script by a line that is put in front of its first import. Behind the text stands a function that tells the program about
  its classes. Places of errors are counted without both.
- Incline for Dart is generated: `packages/incline/make-dart.ts` writes `dart/lib/incline.dart` out of `types`. Settings of a call become named parameters, and
  lists of words become enums. What has no counterpart is in `dart/by-hand.dart`. An entry there that nothing needs any more is an error.
- What scripts in other languages offer is written down for Dart by `packages/editor/src/scripts/dart-view.ts`, with types that TypeScript finds.
  A build without the editor does the same (`packages/dart/src/describe.ts`).
- A script that is reloaded gets a new Dart object, and `program.ts` copies over what the game has changed, private fields included.

The compilers are Dart's own:

- Play and the script editor use what Dart makes for its web page DartPad: one worker with the development compiler (DDC) and the
  language server. The editor's server downloads it from Dart (`packages/dart/src/files.ts`), checks it, and keeps it
  in the folder for caches of whoever uses it, such as `%LOCALAPPDATA%\Triangle\dart` on Windows, with a folder for its version. All copies of Triangle on the computer
  share it, since an update can be a new folder. Each file has its SHA-256 in `files.ts` (`SUMS`). If one is missing or another, or only another version is there, Dart is downloaded again,
  and other versions are deleted after it. A new version of Dart needs its own sums there.
- That is a large download, so it never happens without a yes. `dart/state.json` tells the page where Dart is. If it is missing, whatever is about to use it
  first calls `needDart` (`dart-install.ts`), which asks. Only a POST to `dart/install` starts the download. It answers with how far it is, and closing the request stops it.
- A built editor has the files in `dart/`. If they can't be had, the build leaves them out, and the editor says so in projects with Dart.
- Exports use `dart2js`, which `packages/dart/build` has built as WebAssembly, since Dart doesn't publish it for browsers.
- The worker does one thing at a time, so a Play that is asked for goes before questions of the script editor (`compiling` in `dart.ts`).
- DDC gives a piece of code for each file. The editor keeps the pieces whose text is the same, so a change of one script is built in some 30 ms.
- One script with an error stops the whole build, since the compiler makes one program of them all.

In the script editor, `dart-answers.ts` turns the language server's answers into those that the other languages give. Good to know about that server:

- It ignores changes of files that don't end in `.dart`. So the views of other languages are called `turning.ts.dart`, and the imports in the
  text that it gets are changed to match. `Shown` counts all places over these changes.
- It answers a question for fixes with those of the whole line. They are sorted out by the error that they belong to.
- When asked for names twice, it drops the first question. So questions for names wait for each other.
- Its fixes for a misspelled name only know what the script itself has made, so `#nearest` looks among all names that can stand there.

### What a node has are parts

`runtime/parts.ts` lists the parts of a node (`sprite`, `body`, `light` …), each with a check for files
and a function that makes it. Any part with a `draw` method is drawn, and any with `step`, `tick`,
`enter` or `leave` is called at that time, so a new part needs no changes in the loop.

`off` in a scene file lists parts, and `script`, that stay in the file with their settings, but aren't made when the node is. The
editor's inspector sets it with the box of a part.

### The editor's sheets are its source

Each part of the editor follows a sheet of the design: layout, parts, words and look. The classes in `ui/style.css` stand for the ones of the
sheets. What a sheet shows and a browser can't do is listed in `status.md`, and isn't replaced by something else.

- Panels are as large as on their sheet until someone changes them, for each sheet on its own (`ROOM` in `state.ts`).
- What only one sheet can say in the status bar, it puts into `sheetStatus`.
- The pages without a project have one frame with the menu (`launcher/frame.tsx`). It lies over a project that is open when its Help menu leads there.
- What the project file keeps for the editor alone is in `export` and `scripting`. An export leaves both out.

### The project settings hold once they are saved

All other parts of the editor write into the open project at once, and save by themselves. The sheet for the settings has "Save settings" and
"Cancel", since a change there can reach far: another graphics API can put shaders away, and a layer that is gone moves nodes in all scenes.

- `Draft` keeps only what is different from the project, by its place (`project.display.width`). So what else changes in the project
  meanwhile isn't lost, and a value that goes back to how it was is no change any more. It has its own steps for undo.
- `SETTINGS` lists each setting once: its section, its name, other words for the search, its place, and what holds if the file says nothing. The
  dots, the text at the bottom, the search and "Reset section to defaults" all come from it.
- The names of layers are followed through several changes, so that nodes stay on their layer when it is saved.
- Settings that aren't the project's, such as what happens after an export, are kept in the browser, but are saved with the others.

### Play shows what the engine measures

- The engine says how long each part of a frame took, which prefabs it used for the first time in it (`debug.firsts`), how many children a node had when its
  scene began, and how many bytes its textures and sounds have (`Renderer.textureBytes`, `AudioSystem.bufferBytes`). An exported game counts none of that but the bytes, which
  only take time when someone asks. So the editor can say why one frame took longer, and which nodes are new.
- The time for sound is only what the page's own code takes. The mixing runs beside it, in the browser.
- Choosing the other graphics API gives up a start that is still under way (`signal` of `startGame`), before a script of it runs. The buttons, the top bar and the
  bar at the bottom all ask `backend` in `bars.tsx`, which is what draws the game, or what is starting.
- A line in the console and a value in the Watch list run in the same way (`play/scope.ts`): with the names of Incline, `game`, `scene` and `selected`, and each node by its own name.
- What is kept from a running game is what differs from the scene in the fields of the script, and the place only if someone has changed it in the inspector. Where the game
  has taken a node by itself is no change of the scene.

### Git is only read

The editor shows the branch and what isn't committed, without a button to commit. It reads the files in `.git` itself: the head, the index, and the
objects that the last commit needs, also out of packs. There is no git in a browser, and the libraries for it bring the whole of it along.

### An element of the user interface is a node

The developer wanted "UI Elements to be their own objects instead of components assigned under other objects". So
`SceneNode` is what every node has, and `Node2D` and the elements (`Button`, `Label` …) extend it.

- In files, `type` says what a node is, and what else can be said depends on it (`runtime/ui/settings.ts`).
  The inspector and the errors of the engine go by the same list.
- `ElementState` in `runtime/ui/element.ts` is what the engine keeps for one. The classes in `runtime/ui/elements.ts`
  only pass its settings on to scripts, for the same reason as `NodeState`.
- A script has to extend the class of its node's type. The engine says which one if it doesn't.
- Projects from before that are converted by the editor when it opens them (`packages/editor/src/project/convert.ts`), and
  never by the engine, so that the player stays small. The editor first puts a copy into the list of projects.
- CoffeeScript sets the fields of a class body on the class. The engine's properties notice that no node is
  there yet, keep the value in the class, and `runtime/script-fields.ts` gives it to each node.

### The draw order is a whole number

The developer wanted it as "a forced integer (round off any decimal points) in what would normally be an i16 range".
`asDrawOrder` in `runtime/draw-order.ts` does that, and the only two ways in go through it: `node.z`, which scripts, scenes,
tweens and timelines set, and the layers in `readProject`.

- Files with other numbers are no mistake: they are rounded, as in scripts. The editor writes only whole ones.
- What is drawn is sorted by the sum of a node, those above it and its layer. The sum has no limit, or else nodes near the
  limit would lose their order.
- A tween or a timeline keeps its own fraction and only the node rounds, so slow changes arrive.
- Projects with fractions are converted by the editor when it opens them (`project/convert-draw-order.ts`). It multiplies all draw
  orders of the project by the same number, so the picture stays as it was. If a script sets `z`, that wouldn't fit any more, so they
  are rounded instead, and the console lists them.

### A picture keeps its shape, or takes that of the screen

The developer wanted "Forced and Adaptive", with a crop limit. `runtime/aspect.ts` has all of the arithmetic, and the
settings page, the scene view and the game use the same functions.

- The project has no ratio of its own beside the resolution, so the two can't disagree. The editor finds the
  ratio from the resolution, and changes both sides of it together. So older projects keep their shape.
- `adaptive` keeps the area: on a screen that is k times as wide in shape, the picture is √k times as wide and 1/√k as high.
  From the crop limit on, the shorter side stays, and the rest is black or shows more of the world.
- The size of the picture is one object, which the camera, the input, the page and the user interface share. So a new
  shape counts for all of them at once. `followCanvasSize` works it out before the first script runs.
- The black edges are the background of the canvas, which `object-fit` leaves free. The game doesn't draw them.
- With whole numbers only (`wholeScale`), the pixels of the screen count and not only its shape: `fitPicture`. A canvas can't be
  placed exactly on them, so it fills the page as before, and the renderer draws the picture into a part of it
  (`Picture.area`) with black around. `fill` is how large that part is, and the mouse and the page's elements use it too.
  With Adaptive, the picture first grows into what is left. A screen with fewer pixels than the game shows it smaller.
- On fewer pixels than the game has, the picture is drawn in the game's resolution first, on a texture (`Picture.resolution`).
  Then each pixel of the canvas gets the average of exactly what it covers, by the effect `shrink`. Drawn at the small size at once, whole
  rows were left out, and lines of one pixel with them. The `linear` filter lost some too below half the size. The average is even: a line
  is as bright wherever it lies, so it doesn't flicker when it moves. The price is a texture as large as the game, and text that is a bit softer.
- Rounding can take a pixel off a canvas that is as large as the game. That still counts as the full size (`sizeToShrink`), or
  the whole picture would get soft for it.

### Pixel art snaps only while drawing

- `drawnMatrix` puts nodes on the grid, and nothing is written back. So physics, scripts and saves know nothing about it.
  Children start from the place of their parent on the grid, or they would tremble against it.
- A sprite whose size is odd has its middle between two pixels, so its corner is snapped and not its middle (`snapCorner`).
- The camera is the hard part: with a target that moves evenly, rounding both of them lets one step a pixel before the
  other. `PixelAxis` rounds the distance between the camera and what it follows, and never steps against the
  direction of the move.
- The grid is that of the texture for a camera that draws on one, and one pixel of the resolution for the interface.

### Cameras draw on textures before the picture

- `planTextures` looks at what the picture shows, from the views on: which textures are inside, then what the cameras of
  those show, and so on. Only these are drawn, the innermost first. So nobody has to put cameras in order.
- A texture that comes up again on its own way isn't drawn a second time, and shows its last picture. That ends every
  circle after one round. A graphics card can't read what it draws on, so a camera that sees itself draws next to it first.
- Drawing them takes no part in the time of the game: `fps` counts seconds that have passed, also for games in slow motion.
- `camera:` is a prefix that no file can have, so that every place that takes a file takes these too, without a new
  kind of setting. Loading and exporting leave these names out.
- The editor shows them where the cameras stand before the game runs. Layers that the main camera leaves out are hidden in
  the scene at first, or the signs of a small map would lie over it.

### Shaders are written once, in WGSL

The developer liked "writing WGSL and having it generate GLSL". naga does that while a game is built, for the
engine's own effects and for shaders of a game. Both are tested to give the same picture. So a shader
has to be a file and can't be put together while a game runs in WebGL2.

GLSL by hand is the exception that the developer asked for, in projects for WebGL2 only. It is translated the other way,
again by naga, if the project is for WebGPU too later on.

- It is only `apply` and its uniforms (`runtime/files/glsl-file.ts`). The engine writes the rest of the program around it, with
  the uniforms in one block as in WGSL, so both graphics APIs get the same settings at the same places. For WebGPU, `glslToWgsl`
  writes another program around the same text, because naga reads the GLSL of Vulkan, where a texture and its sampler are apart.
- A shader that is only GLSL is `a.glsl`. GLSL that takes the place of the one made from `a.wgsl` is `a.wgsl.glsl`, where that one
  would be too. The engine takes it for written by hand if the project file lists it, so the editor and the export never list what
  was made. WebGPU loads the translation, which is the same name with `.wgsl` after it.
- WGSL stays the source of everything else. The editor doesn't turn GLSL back into a graph, and it doesn't put a translation into the
  project, so nothing in it can be older than what someone wrote.
- What can't be translated is moved to `a.glsl.archived`, never deleted, and a shader without effect takes the place of one that is
  only GLSL. It has the same uniforms, since `ShaderEffect.set` throws for a setting that isn't there.
- Only the browser knows if WebGL2 takes a shader. The editor compiles it there (`packages/editor/src/shader/gl-check.ts`) before a
  game or an export gets it. The export of the command line can't, so such a mistake shows when the game runs.
- "Screen shader" is only a comment, `// Screen shader`, in the first lines of the file. The editor reads it to choose what the shader is tried on.
  The engine draws any shader on nodes, layers and cameras.

### Lights read the normals from a second picture

A light is a mesh that ends where its shadows begin, added to a map that the picture is multiplied
with. If something in a view has a normal map, the view is drawn once more, as which way everything
faces, and the lights read that (`render/lighting/module.ts`). Without a normal map nothing of this
happens, so it costs nothing.

- Directional light is a mesh too, built around what each camera sees (`runtime/daylight.ts`). All its
  corners have the same place in the texture, which tells the same shader where the light comes from.
- Shadows come from outlines that light can enter but not leave (`runtime/lighting.ts`). So a lamp in the middle of
  a ball lights the ball, and what stops light is lit itself. A mesh looks in a few directions: just before and just
  after each corner of an outline. Triangles next to each other share the exact same side (`runtime/light-rays.ts`),
  since a graphics card rounds corners to a fraction of a pixel. A sliver between two of them can turn over by that,
  and then single pixels get the light twice.
- An outline of a picture or a body is about as wide as the picture, so light would show around it as a dotted
  rim. It ends 1.5 pixels inside instead.
- An occluder is made from its own points, or else solid tiles and the shapes of the body, or else the outline of
  the sprite (`runtime/silhouettes.ts`, which uses the same search as "Fit"). A picture that a scene or prefab needs
  it for is looked at while it loads, so its shadow is there from the first frame.
- The scene view of the editor has no physics, except in the Physics sheet. So the shapes come from the definition of the body
  (`runtime/solid-shapes.ts`), and `SceneView.shadeOf` says what the inspector writes about an occluder.
- What has no normal map gets the light evenly, as before. It still covers the normals behind it.
- The faces are kept as directions in the world, so a turned camera needs no extra work. Sprites and
  tiles that are turned or mirrored turn their normals while they are drawn.
- A sprite and its normal map need two textures at once, which PixiJS's batcher doesn't know. So
  `PairBatcher` makes these batches itself, 16 textures at a time.
- Groups are drawn as surfaces too, and `onSurface` in `painter.ts` has what each effect does there.

### The GPU works out where particles are, without keeping it

An emitter with `gpu` writes each new particle once: where it starts, how fast, how it is turned, when,
and for how long. Only one steady acceleration acts on it, so the vertex shader gets everything else from
that and the time (`render/particles/module.ts`). There is nothing to compute and store between frames,
so no compute shader is needed, and WebGL2 draws the same pictures as WebGPU.

- `runtime/particle-field.ts` keeps the numbers in chunks of up to 16,384 particles. A chunk is only added
  to, so a frame sends just the new ones. When all in it are gone, it is emptied and used again. Particles
  stay in the order in which they came, as with `runtime/particle-quads.ts`, which moves them itself.
- A new `acceleration` rewrites the living ones, as if it had acted since they started. After 512 seconds
  the clock starts again, since the GPU counts with 32-bit numbers.
- Each frame of 50,000 particles took the game 11 to 19 ms without `gpu` and 0.2 ms with it, in Chrome in a
  cloud container. The work of the graphics card isn't in that.
- Chrome's software WebGPU takes about 7 µs for each particle, with any shader. So tests use few of them.

### Skew turns the y axis

`skew` leans a node over as in Godot and PixiJS: its y axis is turned by the angle, and keeps its length. So
rotation, scale and skew together can say every 2D matrix, and a node keeps its look when it gets another
parent, which rotation and scale alone can't always do. Nodes with a body have neither scale nor skew,
since shapes of Box2D can't lean.

### Paths and timelines push bodies, and don't place them

A follower or a timeline that moves a body sets its velocity in each physics step, so that it arrives where
it should be at the end of the step. A lift carries what stands on it, and crates in the way are pushed. What has no
body is placed once per frame. So the two halves of `runtime/timeline.ts` and `runtime/path.ts` are
`step`, for bodies, and `tick`, for everything else.

- Curves are cut into short lines (`curve.ts`) and measured along them, so that a follower is
  equally fast everywhere, also where the handles are long.
- A timeline knows a property by the name that scripts have for it, such as `sprite.tint`, and writes it as
  a script would. So every property works, also those that a script adds, and nothing has to be listed in the
  engine. Mistakes are reported like those of a script, and the rest goes on.
- What a value is says how it goes from key to key: numbers and pairs evenly, colors through their red,
  green and blue, and everything else at once. No track needs a type.
- Nodes are found by name when an animation begins, first below the node with the timeline. So each copy
  of a prefab animates its own.
- An `animator` shows frames of a sheet, a `timeline` changes properties, and a tween is for scripts. A timeline
  can also change `sprite.frame`.
- A fade starts from how things are now, and not from another animation that goes on underneath. So it also
  starts from what a script or physics has done, such as arms that were limp. What only earlier animations
  have changed goes back to how it was before them, unless a script has changed it since.

### Ways are found over three kinds of maps, with one search

The developer wanted what Godot 4.8 has: A*, Dijkstra's algorithm, and navigation meshes with baking. It was built from what these
do, not from Godot's code. `NavGrid`, `NavPoints` and `NavMesh` are three maps behind one interface, `NavMap`.

- `Frontier` (`nav-search.ts`) is the search itself, for A* and for Dijkstra's algorithm: a heap in typed arrays that are used
  again. Across a grid of 1,000 x 1,000 cells, a search took about 3 seconds with a list of objects, and takes well under one now.
- `RouteMap` holds the ways from everywhere to its goals. It is worked out when somebody asks, and again when `changes` of the map says so.
- `bakeMesh` (`bake-mesh.ts`) grows the walls by the clearance, cuts them out of the area, and splits the rest into convex polygons.
  Clipper2 does the first two (`clipper2-ts`, a port in TypeScript under the BSL-1.0), because it works in whole numbers, so
  that corners which should meet do meet. `earcut` makes the triangles, which PixiJS brings along anyway. They are joined as long as they stay convex.
- Ways over a mesh are the shortest there are (`mesh-paths.ts`). Godot searches from polygon to polygon and pulls the way straight
  after that, which can end on the wrong side of a wall. Here the search goes from corner to corner instead: only corners of walls
  can be where a shortest way turns, and which of them see each other is found by looking through the shared sides of polygons.
  With 1,000 walls, baking took 0.18 s, and the ways from everywhere to one place 0.21 s in Node.
- Walls are the outlines of static bodies and solid tiles (`nav-walls.ts`). The editor has no bodies, so there they come from the
  descriptions. Both give the same mesh.
- A baked mesh keeps a short text, `from`, that stands for all walls that reach into its area. The editor works it out again after each
  change, and shows the mesh in yellow if it is another one.
- Clipper2 adds about 27 KB (compressed) to each game, also to those that never bake while they run. Loading it later would
  make `bake()` something to wait for.

### A character is a node whose parts are nodes

The developer chose characters made of separate pictures for v1.0. Their bones are ordinary nodes: a hand hangs on
an arm because its node is below it, and it turns around its place, which is the joint. So scripts,
timelines, prefabs and physics needed nothing new. `drawsAsOne` marks the character, for two things:

- `draw-list.ts` sorts it among the others by its own `z` or height, and its parts only among each other.
  Without it, every node is sorted by itself, and a player would mix with their own sword. Clicks find what is in front by
  the same rule (`draw-order.ts`).
- The editor shows its bones, and the Bones tool (`scene/bone-tool.ts`) works on them.

The Bones tool has three steps, and what they write are the ordinary settings of nodes. So the game knows
nothing of the tool:

- **Attach** (`scene/attach.ts`): dragging a hand to an arm puts its node below that of the arm, where it
  is now. The outermost node gets `drawsAsOne`, or the one that physics moves. The `z` of the part is counted
  anew, so that it stays in front of the arm or behind it. Its joint goes to where the two pictures overlap,
  unless the part has an anchor of its own already.
- **Joint**: the joint is the node's own place. Moving it changes the anchor of the picture, the offsets of
  the shapes, the places of the parts below and the keys of `position` the other way, so nothing seems to move.
- **Pose** (`scene/bones.ts`) turns the last two bones so that a hand gets to where it is dragged, and writes
  only rotations. The poser makes keys of them as of everything else.

The first two are about how the character is built. So they show it at rest while an animation is open
(`poser.resting`), and a pose never gets into the file by accident.

Pictures of characters overlap, and most of them have empty corners. So a click goes to the picture that has
something to see there: `SceneView.isClear` looks it up in a small copy of the image's alpha.

A body below another node goes where physics takes it. While it is out of the world (`enabled` is false), it
is carried along like a node without a body. So a character can have bodies in its arms and legs that sleep
in its animations, and wake up when it goes limp. `little-buddy/buddy.ts` in the editor's templates does so.

### Frames of an animation stay together with what belongs to them

A `.sheet` file keeps the pictures, the lengths and the events of an animation in three lists. The animation editor
turns them into one list of steps (`stepsOf` in the editor's `project/sheet.ts`), changes that, and writes it back
(`withSteps`). So a length or an event can't end up at another frame, and `durations` never has another length than
`frames`, which the engine would refuse. If all frames are as long as each other, only `fps` is written.

- An animation has at least one frame. So deleting the last one deletes the animation, and the editor asks before.
- How an image could be cut is a guess from its pixels: the smallest size whose cuts go through nothing, or for
  tiles without space between them, the one at whose cuts the colors change most.
- The scene shows the first frame of the animation that a sprite starts with, as the game does, and says if there is none of that name.
- The file also has the import settings of the image: `type`, `filter`, `wrap`, `anchor`, `atlas` and `encode`. Only what
  differs from the usual is written. `Assets` waits for the file before it makes the texture, and makes it anew when the
  file asks for another look. `wishesFor` in `packages/export` reads what an atlas and the encoder have to leave alone.
- Frames are dragged with pointer events and not with the browser's drag and drop, which tests can't do in Firefox.

### Icons are text, and take the color of their button

The editor's icons are in its `ui/icons.ts`: each is a color and a few SVG paths on a grid of 16 × 16, so they are sharp
at every size, and nothing has to be loaded. `Icon` in `ui/icon.tsx` puts one into the page, and `drawIcon` draws the same
one on a canvas, for the marks in the scene.

- A letter before each path says what it is: `l` a line in the color of the text, `a` one in the icon's own color, and
  `L`, `f` and `w` filled shapes.
- `--tint` in the styles makes all of an icon one color. Buttons that are on, amber or red set it to the color of their
  text, since other colors are hard to see there.
- Lines are 1 wide, and their middle is on a half (7.5), or they are smeared over two pixels.
- A button with only an icon has its name in its tip, and as the name that screen readers say. `Button` does that by itself.
- The pictures of the aspect ratio settings (`ui/screens.tsx`) are worked out by the same functions as the game's picture.

### The editor shows an animation without changing the scene

While the Timeline panel is open, the scene is shown as it is at the playhead, but the document keeps the
places that the nodes really have. `state.ts` has both: `written` is the document, and `scene` is what is
shown. They differ by the `poser`, which `scene/timeline.ts` provides.

- All changes go through `editNodes`. The poser runs a change on what is shown, compares each property that
  can be animated, and makes keys of the differences. So tools, the inspector and shortcuts needn't know about
  timelines, and whatever is written to the document stays free of what the animation does.
- Without Record, only what already has a track gets keys, and other changes go to the scene. With Record,
  everything does.
- `scene/animatable.ts` lists what can be animated about each part. `test/timeline.test.ts` starts the engine
  with each entry of it, so the list can't promise something that doesn't work.

### A failure comes with what solves it

Each message about a failure has a way out: something that solves it with one click, or else a way straight to
where it is. This holds for new messages too, and the types ask for it where they can.

- The errors of the engine say more than their text (`packages/engine/src/errors.ts`). `NameError` has the wrong name
  and those that there are, `LoadError` the file and what uses it, and `FileError` the place in the file.
- `src/remedies.ts` finds what helps from that: the name that was meant, what can be added or taken out, the file
  that is nearly called the same. It tries a change on the file first, and only offers it if the file is right then.
  What it offers is found anew on the click, because files can change while a message is shown.
- All changes go through the history of the project, and the message that says so has an Undo. Scripts are built
  at once, and a running game gets them.
- `toast` doesn't compile for a failure without an action, and `attempt` offers "Try again" where nothing better is known.
  Messages about something that is still to be done stay until they are closed, others go after some seconds.
  An error that knows what helps in its own case is a `SolvableError`.
- `ui/ways.tsx` shows all of it: in messages, the console, the inspector, the scene, Export, and where a game doesn't start.
- Names and messages can have any length, and only what is shown of them is limited (`src/brief.ts`). `Long` in `ui/long.tsx`
  shortens names of more than 60 letters in the middle, cuts a message after about 400, and has "Show all" for the rest.
  Copied from there, a message is whole again. New places that show a message or a name use one of the two.
- What a message leads to is unfolded, scrolled to and lit up (`revealed`, `revealedSetting` and `revealedText` in `state.ts`).

### The editor always has the same address

Browsers keep the projects by address, so at another port the list would be empty. That is why the dev server has a `strictPort`, and why a taken port
is an error with an explanation and not the next free one. `running.json` tells a second start which folder's editor runs there: for the same folder
it only opens the browser. Only the dev server answers it, and the built editor has no such file.

`start.mjs` compares `package-lock.json` with what npm wrote down about the last install, and looks where the links of the workspaces lead, instead of
running `npm ci` each time. On Windows those links hold whole paths, so they lead to the old place after a move.

### The installers get `main`, and bring a Node of their own

The program of the installers isn't in this repository. This is what the two expect of each other:

- They install the last commit of `main`, so a new Triangle needs no new installer, and nobody gets an old one from an old download. They have one inside for when GitHub
  can't be reached, limits its answers (60 an hour for each address) or changes how it answers. It is never put over a newer one without a question.
- The README links to the files of the latest release (`releases/latest/download/…`), so each release that isn't a pre-release needs all three installers. They
  have to be on it before it is published. For a release they are built again, with its commit inside.
- GitHub has no sum for the zip of a branch, but one for each file: the repository uses SHA-256, so git's own ID of a file is the sum of its content. The
  list comes from `api.github.com` and the zip from `codeload.github.com`, and all files have to be in both. That finds a zip that is damaged, incomplete, or
  changed on the way. It doesn't help against someone who can write to `main`, or against GitHub itself, since the list would then fit too.
- `installer.json` says which Node.js this Triangle needs, with the sums and sizes from `https://nodejs.org/dist/v<version>/SHASUMS256.txt`. The installers put it beside
  Triangle, and nobody else uses it. A Node.js that is there already could be too old, be changed by another program later, or only be found in a terminal.
- They run `start.mjs --install`, which gets the packages and builds the engine, with the npm of that Node.js. The files are in `app`, and `installed.json` beside it names each of them.
  Updating and uninstalling only touch these and what Triangle itself makes, so nothing of anyone is lost that was put into the folder. Uninstalling also deletes Dart and the runtimes of native games from the folder for caches.
- An editor that runs would keep files open on Windows. It ends itself on a POST to `stop`, which other pages can't send. Then the window of `Start Triangle.cmd` closes too,
  which would wait for a key if the editor was ended from outside.

### The list of projects can be read by older editors

- What the list knows of a project (picture, category, when it was deleted) are fields of its entry that may be missing. The
  number of the browser's database stays 1: with a higher one, an editor from before that is still open somewhere, or opened again,
  would get an error in place of the projects.
- Deleting writes a time and takes nothing away. The files go 30 days later, when the list is read. If the project was opened
  after that time, for example in an older editor that shows it, it counts as restored.
- One view of the engine draws all pictures, one after the other, because browsers allow only about 16 WebGL2 contexts.

### Changes that reach other files

- Files name each other in several ways: by the whole path, from their own folder on, with `res://`, by a bare name if only one
  file has it, and in the imports of scripts. `project/references.ts` in the editor knows all of them. Moving a file
  changes the names in all files that have it, and the names in the file itself, which it gives from its folder on. This is saved
  at once and isn't a step of undo. The message after a move has "Move it back" instead.
- In scripts, a whole path in quotes is changed with the move, since it can't mean anything else. A bare name (`'hero.png'`) can, so the
  editor asks. Paths that a script puts together (`'sounds/' + name`) aren't found.
- Several files move in one step (`OpenProject.move`), so that a script and what it imports, or a whole folder, never point at each other's
  old places in between. A sheet goes with its image, and GLSL by hand with its shader.
- Folders are only what the paths of files have before the last `/` (`project/folders.ts`), in the browser, in zips and in exports. An empty
  one exists only in the open editor (`emptyFolders` in `state.ts`), until a file is in it or the project is closed.
- Layers, exposed fields and animations are named by scenes and prefabs that aren't open too. `editEverywhere` in `state.ts` changes all of
  them, and `History.together` makes one step of undo of it. Undoing such a step doesn't jump to a file.
- Scripts in the editor get a `console` of their own from the build, which writes to the browser's console and to the editor's. In an exported game it is
  the browser's.

### Files of other programs are converted when they are imported

Games read only Triangle's own files. So the engine stays small, the import can take its time, and what
came in can be changed like anything made here. To take over a new version, the file is imported again.
What the other program knows nothing about is kept then, such as the events of an animation.

`aseprite-io` (MIT) reads Aseprite's format; mixing the layers is our own code, since no module does all
19 ways of mixing. It was compared with 45 files and the pictures that Aseprite itself made of them
(`tests/data` of `alpine-alpaca/asefile`): the same, except for 1 or 2 of 255 in some of the rarer ways of
mixing. For "Hue" and "Saturation" those pictures come from an old Aseprite with a mistake, which today's
doesn't have; ours follows today's source.

LDtk's files are JSON, so `src/ldtk` reads them itself. The npm modules for LDtk only have its types, or
draw with other engines. `ldtk/format.ts` has the parts of the format that are used.

- Each level becomes a prefab, and a scene puts them where LDtk has them. A new import replaces the prefabs and
  the tile maps, and takes over what was added to the scene and what was set in the tilesets.
- LDtk has already worked out its automatic tiles, so its rules aren't needed. They can lie on top of
  each other and beside the grid, which a `.tilemap` had no place for. That is what `loose` in the file is for: `[cell, x, y, alpha]`. These
  tiles are only drawn, in one mesh above the grid.
- What is solid comes from the IntGrid values and not from the pictures. So such a layer has two maps: one with
  the values, which isn't drawn but collides, and one below it with the tiles that are seen. LDtk doesn't
  know what is solid, so the import asks, with a guess from the names.
- An entity takes the prefab with its name, if there is one. Its fields are in `Node2D.properties`, since a
  script field would need a script that knows them.
- The opacity of a layer is the `alpha` of its tilemap: LDtk fades each tile, while the opacity of a node
  fades the whole layer as one picture.

It was compared with LDtk's data for the 68 levels of the 37 projects in `app/extraFiles/samples` and `tests` of
`deepnight/ldtk`, pixel by pixel: the same, up to 1 of 255 by rounding. Entities and layers with a scaled
parallax were left out of that.

### Export is plain files

An exported game is `index.html`, the engine, one module with all scripts, and the files of the game.
All files are checked first with the same code that reads them in the game, so a mistake shows up
with its place before the game is published. `THIRD-PARTY-NOTICES.txt` is always there.

- One HTML file holds everything and opens without a server, so it is what the editor makes unless something else is chosen.
  The files of the game are in it as JSON in an element of their own, not in the code, so that the source map of a debug
  export doesn't have them a second time.
- A game for only one graphics API leaves the files of the other one out. That saves 120 KB for WebGPU and 60 KB for WebGL2, before they are compressed.
- Files that nothing names are listed, but stay in the export, since a script can put the name of a file together. Up to
  version 1.0 the editor left them out by default, and such a game waited for its files forever. Now that is a choice, with a warning.
- Pictures and sounds that an export makes smaller keep their names in the game: `packed` in its project file says which file has
  them now, and which part of it. Scripts and scenes need no change that way, also where they put a name together. The engine cuts a
  picture out of its atlas when it loads, so repeated pictures and mipmaps never show their neighbors. `cut-image.ts` turns each piece
  upside down and back for that, because Firefox up to 159 otherwise hands WebGPU the wrong part of the atlas.
- Pictures are packed only if nobody can see a difference. The pixels are read with WebGL2 as the engine loads them, since a 2D canvas
  multiplies colors with alpha and loses some of them, and each WebP file is read once more and compared. Browsers can write WebP
  themselves, but not reliably without a loss, and neither Ogg Vorbis nor Brotli, so `packages/codecs` has encoders.
- Chrome gives up to 256 samples too few of an Ogg Vorbis file. A sound gets 1024 more at its end, and `packed` has its length, to which the game
  cuts it. Loops and songs of several tracks stay together that way.
- `ExportPreset` is what the project file keeps of the Export window. `optionsOf` turns it into the options of `exportGame`, for the editor and
  the command line. What is as usual isn't written down, and what is the same as in the project isn't either, so that it follows the project.
- `exportGame` tells its steps to `onSteps` before and after each, and `signal` stops it between two of them.
- A game that doesn't pause while its page is hidden gets its frames from a worker (`runtime/steady-clock.ts`), since browsers have
  none for such a page and slow down its timers.
- The files in a zip have the date of the export. They all had 1 January 2000 at first, so that the same game gave the same
  bytes, but nothing needed that, and people saw a wrong date on their server.

### Native games keep the engine, and replace the browser

A native game runs the same engine and scripts in V8. What the browser did, a program does. Two other ways were left out:
a hidden web view would still be a browser, and no compiler turns a whole engine in JavaScript into machine code yet.

- `Platform` in `runtime/launch.ts` lists all that the engine needs of a browser. `packages/engine/src/native` fills it in with about 40
  functions in C, which only take numbers, texts and bytes. So any JavaScript engine can take V8's place.
- Scripts also get the few names of a page that games ask at their start (`native/page.ts`), since one that is missing stops the script.
  `ONLY_IN_BROWSERS` in `packages/scripts` lists the others, and an export for Windows or Linux warns where a script uses one.
- A game never gets the path of a file that the player opens or saves, only its name and bytes. So it can't look around on the disk, and
  scripts are the same as in a browser. The runtime does the reading and writing, since on some systems only it may.
- `include/triangle_native.h` is the contract with runtimes, and has only plain C. The developer wanted a runtime to be possible in any
  language, for any graphics API and any library for windows and sound. What a runtime can't replace is what would make games play or
  sound differently: physics, the mixer, and the plan of a frame.
- A frame arrives as one list of draw calls with the shaders of the web, instead of one call for each step. V8 calls C once a frame that
  way, and a runtime never has to know what was set before.
- The renderer doesn't use PixiJS, which needs a page. It plans the same batches, and `packages/native/tests/games.ts` compares the pictures with Chrome's.
  The mixer is compared with Chrome's too (`tests/sounds.ts`), effect by effect.
- V8 comes from the native library of ClearScript, which is driven from C (`src/scripts_v8.c`), so nobody has to build V8, whose own
  API is only C++. Those functions aren't documented, so `triangle_v8` only takes the version that it knows.
- The game goes into the program: `TriangleInside` is a mark that the exporter finds, and it writes there how far from the start the game is. V8
  is in the program as well. Systems only load libraries from files, so the first start unpacks it into the folder for caches.
- The exporter runs in the browser and never compiles anything: it puts files together, paints the icon over the one in the program and renames it.
- Triangle's own runtime isn't in the repository, but belongs to a release, with its SHA-256 in `published.json`. `@triangle/downloads` gets it, like
  Dart. An own runtime stays where it is: the browser keeps the folder's handle, and the project only says that it uses one.
- An engine or a script that stops the game, or a lost graphics card, reaches the player as a message with "Start again" (`Platform.onStop`).

### Other programs run the page of the game

The developer wanted the engine to run under any other language or engine. `docs/embedding.md` says how to use
it. The game always stays an exported page, so it draws and sounds the same everywhere. Native exports are
a way of their own, for games that stand alone.

- `host/session.ts` in the engine is the only code that a program talks to. A native window and a WebSocket
  are two ways to bring it the same messages (`host/channel.ts`).
- `packages/host` opens the web view of the system through webview, which is vendored. Its public header
  has only plain functions, structs and integers with a fixed size, so that every language can call it.
  It is C17, and `window.cc`, the one file that calls webview, is C++20. The developer chose both.
- Files come from a small server on 127.0.0.1, because web views limit pages from `file:` too much: no
  modules, and no saved games. A secret path keeps other programs and web sites out. The port comes
  from the `id` of the game, since browsers keep what a page saves by its address, port included.
- webview runs calls that were put off after its view is gone, if the window isn't its own. So
  `triangle_host_free` runs them before it destroys the view (`window_settle`).
- Drawing into a texture of another engine was left out of 1.0. It would need a renderer without a browser.

### Incline is checked against the engine

`packages/incline/test/agreement.ts` compares each type of the definitions with the engine's own.
The compiler does it, so nothing has to run. The definitions are written by hand all the same,
because their comments are the documentation, and because scripts should not see what is only for
the engine.

### The Physics sheet has a world of its own

`SceneView.usePhysics` gives a scene that is being edited bodies and joints, in a new Box2D world that nothing else sees
(`runtime/body-preview.ts`). They are made by the same code as in a game, so what the game refuses, the sheet refuses too, with the
same message at the node. Only physics advances there: no scripts, no timelines, no followers and no movers.

- The simulation moves nodes in the view, and never in the scene file. After an edit the world is made anew, and each body goes on from
  where it was with its speed, except where the edit has moved its node.
- A place in time is reached by simulating everything up to it, which gives the same result each time.
- Box2D's list of contacts only says which shapes touch. The points come from the two outlines (`runtime/touch-points.ts`), and
  the groups of bodies that are worked out together are counted from contacts and joints.
- A joint stands at one of its two nodes and names the other one, as `follow` and `chase` do (`runtime/body-joints.ts`). The game makes the joints of
  a scene when all its bodies are there, and those of a prefab with the prefab.

### Fixed physics steps, free frame rate

Physics always advances in steps of 1/60 s, so a game plays the same on a 60 Hz and a 144 Hz
screen. Drawing blends the last two steps. `onUpdate` runs once per frame, `onFixedUpdate` once per
step.
