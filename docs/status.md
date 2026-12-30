# Status on 2026-12-30

The engine has everything that Incline, the script API, describes. The visual editor has all 13 sheets of
its design: `Start Triangle.cmd` on Windows and `npm start` elsewhere open it, and a copy to try is at a private address. This page is meant to be enough to go on at any time.

| Part | State |
|---|---|
| `games/first-playable` | Playable by keyboard and touch, with music and five sounds. Switches renderer while it runs. |
| `packages/engine/src/render` | PixiJS 8.24.0 behind our own `Renderer` interface. Sprites, triangle meshes, blend modes, groups, masks, lights that use normal maps, 14 effects, shaders of the game, picture effects, one view per camera. |
| `packages/engine/src/physics` | Bodies, shapes that change, polygons with dents, contacts, hits, triggers, one-way platforms, six kinds of joints, by script or in a scene, rays and other queries, movers, water, wind, explosions. |
| `packages/engine/src/audio` | zvuk 2.0.1 behind our own `AudioSystem` interface. Buses that lead to each other or to the master, with a pan, their own levels left and right, and six kinds of effects that scripts can change at any time, a limiter of our own on everything, ducking, music that can change on the beat, sounds at a place or a node, priorities, songs of several tracks that start on the same sample and stay together, with a clock that follows what is heard, regions of clips that are played by name and follow each other on the exact sample, with events, clips that fade in and out by themselves, and long ones that are read while they play. Without Web Audio the game is silent. |
| `packages/engine/src/runtime` | Scene tree, scripts, prefabs, assets, scenes with transitions, timers, tweens, states, pause, saves, settings, input actions with the exact moment of each press, mouse, fingers and gamepads, songs that count their beats and play sounds on them, bindings that players can change, clicks and drags on nodes, a user interface of 12 kinds of elements, cameras, pictures that keep their shape or take that of the screen, pixel art that is drawn on whole pixels and scaled by whole numbers, cameras that draw on textures, sound emitters, drawing by script, parallax, debug lines, text, sprite animation, timelines with keys for any property that fade into each other, characters made of separate pictures that are drawn as one, paths and nodes that follow them, skew, particles that the graphics card can move, trails, tilemaps (own files and Tiled), lights with shadows (points, cones, and directional like the sun), movers, path finding over navigation meshes, grids and points, with ways that a crowd shares. `game.reloadScripts` puts new code into a running game. |
| `packages/scripts` | Makes one JavaScript module out of the TypeScript, JavaScript, CoffeeScript and Dart of a game, with esbuild and the compilers of CoffeeScript and Dart. Gives scripts the names of Incline without an import. Runs in Node, and in the editor with `esbuild-wasm`. |
| `packages/editor` | The visual editor. See below. |
| `packages/importers` | Imports Aseprite files (`.aseprite`, `.ase`): a picture with all frames, animations from the tags, parts from the slices, a normal map from a layer called "normal map", and tilesets. Imports LDtk projects (`.ldtk`): a prefab for each level, scenes, tile maps with automatic tiles, what is solid, entities with their fields, backgrounds, parallax, and levels in files of their own. |
| `packages/host` | Runs an exported game in a native window: a C library, a package for Go, and an example in Python that needs only a browser, and no native code. See `docs/embedding.md`. |
| `packages/export` | Exports a game as one HTML file, a zip or a folder: `npm run export -- <project folder> --out <path>`, and with `--preset <name>` like the Export window. With `--target windows-x64` or `linux-x64` it makes a program. Checks all files first. |
| `packages/native` | Native games: `include/triangle_native.h` for runtimes, the library behind it in C, and Triangle's own runtime with SDL3, wgpu and V8, as one program each for Windows and Linux on x86-64. See its README. |
| `packages/codecs` | Encoders for Ogg Vorbis, lossless WebP and Brotli as WebAssembly, for the Export window. `build.sh` makes them, and the built files are committed. No game has them in it. |
| `games/hosted` | A small example that talks to the page or program around it. The tests of embedding use it. |
| `games/four-languages` | A small example with one script in each language, which import each other. |
| `packages/box2d` | `erincatto/box2d` at 1b7aa84, with and without SIMD. The built files are committed. |
| `packages/shaders` | Makes the GLSL for WebGL2 out of WGSL, and WGSL out of GLSL that was written by hand, with naga. `npm run shaders` rebuilds the engine's own. |
| `packages/dart` | Dart 3.14.5: gets the development compiler and the language server from Dart, and has the compiler for exports, which is committed. |
| `packages/incline` | The script API. `types` describes all of it, and `npm run typecheck` compares that with the engine. `dart` is the same for Dart, generated. Its README has the differences between the four languages. |

Triangle is under MIT-0 (`LICENSE`).

## Working on it

- `npm start` installs what is missing and opens the editor (see "Starting the editor" below). By hand:
  `npm ci --ignore-scripts`, then `npm run editor`, `npm run dev` for the game and `npm run check` for all tests. The
  browser tests need Chrome at `/usr/bin/google-chrome`, or its path in `CHROME_PATH`.
- `npm run test:host` tests `packages/host`. It isn't a part of `npm run check`, since it needs a C++
  compiler and the web view of the system: `packages/host/README.md` has the names of the packages.
- `docs/architecture.md` has the parts, the conventions and the decisions with their reasons.
- The repository is kept as one file, `triangle.bundle`. The `README.md` beside it says how to save.
- The sounds of the game are made by `games/first-playable/sounds/make.mjs`, so they are our own.
- The game is hosted at a private address. claude.ai refuses files
  that end in `.triangle` and `.scene`. So after `npm run build`, rename `project.triangle` and
  `scenes/level_01.scene` in `dist` to `.json`, and change both names in `project.json` and in
  `assets/index-*.js`.

## Starting the editor

`start.mjs` does all of it, for `npm start` and for `Start Triangle.cmd`: it gets the packages when they are missing or don't fit, such as after an
update or a move, builds the engine for the preview, starts Vite and opens the browser. What stops it is said in words, and Enter tries again. The
start file for Windows adds what needs no Node: it says when it is still inside the zip, and offers to install Node (winget, or the download page).

- Node 22.18 is the oldest that runs `.ts` files by itself. 22.12.0 and 22.17.1 were tried and fail.
- Tried on Linux from an extracted zip in "My Games & Tools": the first start, a second one while the first runs, a moved folder, another
  lock file, half of the packages missing, another program or another Triangle at the address, no internet, and an error in the engine.
- `Start Triangle.cmd` was tried under Wine, with a stand-in for winget: inside the zip, without Node, with Node 20, and each answer to its
  question. Wine has no links to folders, so `npm ci` can't finish there. It was never tried on a real Windows or with the real winget, nor
  `npm start` on a Mac.
- npm 12 warns about packages with an install script. esbuild is the only one, and works without it, so `allowScripts` in `package.json` says no.
- The small project in `AGENTS.md` is checked by `packages/editor/test/guide.test.ts`, which exports it, and its scripts by `shipped.test.ts`.

## The installer

Its program isn't in this repository, only what it reads from here: see "The installers get `main`" in `architecture.md`. `packages/editor/test/installer.test.ts` checks that.

- Linux on x86-64: tried with the real downloads, in a path with spaces and "&", from the window and without one. Installing, a folder with other files in it, going on after
  a cancel in the middle of the packages, no internet, closing the window halfway, installing again while the editor runs, uninstalling with a file of one's own in
  the folder, and "Open Triangle" in the same terminal. The installed editor played "Platformer". The window without tabs was tried with Chrome.
- The newest Triangle from GitHub: an update to the real `main`, a zip with one changed file, and no answer from GitHub, all on Linux. That GitHub gives each of the addresses
  without a sign-in was looked at one by one.
- Windows: tried on a real PC with Edge as its window and Firefox as the usual browser, up to a running editor. Edge often starts itself anew and
  ends its first process, as if no window came. That was only tried under Wine, with a stand-in for Edge that also can't close its page: the installer opens
  no second page, and ends that Edge. Also under Wine: the shortcuts, opening Triangle with its own Node.js, the list of programs, and uninstalling.
- When Triangle is installed, the installer's own window closes at once with "Open Triangle", and by itself after 10 seconds. A tab stays open. Tried on Linux with
  Edge and Chrome. "Open Triangle" wasn't tried with Edge on Windows since it closes the window. Uninstalling also deletes the Dart and the runtimes of native games that all copies share.
- Mac: only built, and its signature read. Never run. Linux on ARM64: the installer itself ran in an emulator, up to starting Node.js.
- The warnings of Windows and macOS about programs without a signature are described from what Microsoft and Apple write.
- Known gaps: uninstalling on Windows leaves a copy of the uninstaller in the folder for temporary files, since a program can't delete itself there. A proxy is only used
  if it is in `HTTPS_PROXY`. The entry in the applications menu of Linux needs a desktop that knows a terminal to open.

## What was tested

- `npm run check` in headless Chrome 159 with software rendering, on both renderers. `tests/editor.spec.ts`
  drives the built editor: change, undo, save and open again; a new script in each language; scripts in each language without an import, the log for one that imports anyway, completion of every name in an empty script, and `**` comments as tooltips in the inspector; CoffeeScript that is colored, completed, explained, checked and formatted; autosave, also with two windows; play and take over a changed script; mistakes
  in scripts; painted tiles that are solid; polygons that fit the outline of tiles and of a picture, with a ball that lies on them; an image that is sliced, and frames that are chosen, dragged, copied, given a length and deleted; import settings of an image, which make it smooth, hold it at its feet, or make a font or a tileset of it; normal maps of sprites and tilesets, the height of a light, and directional light; a light with shadows that says that nothing blocks it, and adds occluders; particles on the graphics card; a shader graph on both renderers; a path that is drawn and followed, and skew by dragging; a navigation mesh that is baked around walls, and baked again after they have moved, with a node that chases another one over it; the "Pathfinding" template; an animation
  that is recorded in the scene, changed on the timeline and played by the game; loose pictures
  that are attached to each other, get their joints and are posed; the hand of a character that is dragged with its arm, and "Little Buddy" thrown through his room; the "Rhythm" template played by a script that presses at the exact moments, the timing test with one that taps 120 ms late, and the tempo changes of a clip; regions of a sound that are marked, moved, renamed, trimmed along and repeated, and a sound that is clicked several times while it still loads; files of Aseprite and LDtk that are
  dropped, played and imported again; values of nodes; the exported page.
- The developer played it without sound in Firefox on a real graphics card: steady on both renderers, which
  looked the same.
- With sound, the built game ran in Firefox 162 on Linux with WebGL2 and a virtual sound card. All six
  clips played, and the recording had sound in it. The developer has heard it on a real computer.

- What a song plays was recorded in Chrome 159 and in Firefox 146.0.1 after every command: start, pause, going elsewhere,
  repeating, and speeds from 0.7 to 1.3. Its tracks were never a sample apart. They were less than a sample away from where the
  song says it is. At other speeds than 1, Firefox is 0.4 ms early. The "Rhythm" template and the timing test were played
  in both. How exact it is with real speakers and headphones was never measured.
- `packages/host` on Linux: a game in a window of its own and in one of another program, with GTK 3 and
  GTK 4, as C++20 and C++11, from C and Go (and by hand from Python), with WebGL2 and software rendering. Saved games are still there
  in the next run. The parts without a window also ran with checks for wrong memory use and for threads.
- For Windows, `packages/host` and the Go example build with MinGW, and the parts without a window work under Wine.
  The developer ran a Go program with `games/hosted` on Windows: the game drew with WebGPU in WebView2, and its messages arrived.

- Pixel art and camera textures: `tests/render/targets.spec.ts` and `tests/scene/pixel-art.spec.ts` compare pixels on both
  renderers. `tests/pixel-art.spec.ts` turns the switch in the settings, puts a camera on a texture, shows it on a sprite and in
  the interface, renames it, and plays the "Pixel art" template on both.
- Views smaller than the game's resolution: `tests/scene/small.spec.ts` measures eleven lines of one pixel at six sizes, with both
  texture filters and on both renderers. From the full size on, pictures with text, light, effects and pixel art were the same
  to the last bit as before this was added.
- Pictures that aren't shown for minutes: `tests/render/renderer.spec.ts` moves the clock and draws 2,000 frames without them, for images,
  pixels, normal maps and the textures of cameras. Once, PixiJS also threw away all that it may after every single frame, and the tests in
  `tests/render` and `tests/scene` still passed. Games that were exported before this was fixed, on 2026-12-30, have to be exported again.
- One HTML file with a sound of 30 MB (a `.flac`), 42 MB in all: opened from the disk in Chrome 159 and Firefox 146.0.1 with WebGL2, it
  started after 2 to 4 seconds and played the sound.
- Sounds of 0.7, 21 and 27 MB (`.flac`) in Firefox 146.0.1: heard in the editor, in one HTML file of 68 MB, and in the editor again after
  exports as HTML and as ZIP. `tests/failures.spec.ts` plays a sound that isn't listed, one from the wrong folder and one that can't be read:
  the editor's console says why nothing is heard, and solves the first two with a click.

- Native games: the first playable game and "Platformer", with a gamepad too, ran on the developer's own Windows computer with a real graphics card. Everything else
  ran only on drivers without one, on Linux and under Wine: `tests/games.ts` compares pictures with Chrome's (the same in "Platformer" and the first playable game, 0.26 % of the
  pixels in "Menu", which are edges of letters), and `tests/sounds.ts` the mixer and each effect. Vulkan and OpenGL, windows of X11 and Wayland, a gamepad with
  rumble and a screen with two fingers (both made up by a program), a text field, saved games after a restart, and a graphics card that is lost were tried by hand.
  `tests/native-export.spec.ts` does the Export window with a made-up runtime.

Never tested: native games on Linux with a real graphics card or a real gamepad, on touch screens, and what Windows says about a downloaded one; `packages/host` with Visual Studio's compiler or on macOS; Safari and phones, and the touch buttons on a touch screen.
The code was never reviewed as a whole.

For version 1.0, the 11 templates of that time were made, changed, undone, saved, opened again, played, exported and run on WebGL2, and
six of them exported and run on WebGPU too. Seven were changed 60 times at random: undoing all of it gave back the first files, and
doing it again the last ones. In Firefox 146.0.1, eight were looked at on WebGPU.

## The editor

It runs in the browser without a server of its own. Projects are kept in the browser (IndexedDB), or in a
folder on the disk where the browser allows that (Chromium). The design is linked below.

All sheets of the design are there, with the icons and the sign of its sheet 14, GLSL by hand as on sheet 16, and the question before Dart is downloaded as on sheet 17. Sheets 21 to 28 were drawn after the editor: 21 the Timeline tab, 22 the Animation tab, onion skin, navigation meshes, the lighting of a scene and the tempo of a clip. Tried in Chrome:

- The top bar and the status bar, menus and messages after sheets 1 and 10 (`src/bars.tsx`, `src/notes.tsx`): what was saved when, mistakes
  and warnings, what the last run of a game was like, what an empty place offers, and files that changed on the disk (`src/disk.ts`).
- Scene, after sheet 1: make a project from a template, look around, select and move nodes, undo, save, open again, the
  inspector with the fields of scripts. The box of a part turns it off without
  taking it away, which scene files keep as `off`. The arrows and corners of the Select tool move and resize.
- Play, after sheet 6 (`src/play`): the running nodes with what each is doing, values that are watched the next time too, one node with what is different from the scene and can be kept in it,
  the size of the screen, both graphics APIs, the console, how long the last frames took and why one took longer, what the game holds in memory, and what it has loaded.
  "Outline" hides the green and amber line around the game, and is remembered.
  "Open in tab" plays a debug build beside the editor. `tests/play.spec.ts` goes through it. Known gaps: only Chrome and Edge tell how much memory scripts take, and that is counted for the whole page
  from the start of the game on; "Network" shows files of the game and requests to other places, but no WebSockets, and what the browser spends on mixing sound isn't in the times.
- Script, after sheet 2: completion, help, errors, outline, formatting and exposed fields, in all four languages, and finding and renaming across them. Mistakes stand beside their line, "Quick fix" solves them, and
  two scripts can be open side by side. "Build output" lists each build. A script in TypeScript or CoffeeScript can be turned into JavaScript, and one in JavaScript into
  TypeScript, but nothing can be turned into CoffeeScript or Dart. The `types` folder shows what Incline has. Dart has its own compiler and language server (`tests/dart.spec.ts`). Incline is there without an import, and comments that begin with `**` describe what is below them, also in the inspector.
  JavaScript and CoffeeScript get warnings for what looks wrong, and errors only for what certainly fails (`src/scripts/marks.ts`).
  The scripts of all templates have no marks, also with their TypeScript turned into JavaScript. What a script gets through
  a parameter that nothing in the project gives, or from a page, isn't known, so nothing is marked there.
- Physics, after sheet 3 (`src/panels/physics.tsx`): the list of bodies, where three or more that only differ in their number are one row, the table of what collides, shapes with handles or by numbers,
  joints, and a simulation that runs the bodies of the scene without its scripts (`src/scene/simulation.ts`). Contacts, bounds, joints and bodies that sleep are drawn over the picture (`src/scene/physics-overlay.ts`).
  `tests/physics-sheet.spec.ts` goes through it. While the simulation has moved the bodies, nodes can't be dragged, only shapes. Known gaps: joints are changed by numbers and not in the picture, movers stay
  where they are, since scripts move them, and the points of contacts are worked out from the outlines for showing them, so they aren't always the exact ones that Box2D uses.
- Audio, after sheet 4: clips with their lengths and buses, playing through the mixer of the project from any place, with a line that is dragged along the sound or put somewhere with a click, what plays now, fades, how a clip is loaded and exported, a mixer with faders and with meters for left and right, which show the running game too, and the tempo of a clip with its changes, which can be heard along with it; regions, which are marked above the sound wave, with a name, a color and an event, and a note with a fix when one would click or pause as it repeats. Assets: files, slicing, details.
- Assets, below the scene and as a sheet: one folder at a time, from the project's top folder on, with folders first and the path to go back. Files and
  folders are dragged onto a folder or a part of the path, new files land in the folder that is open, and a search covers all
  folders (`src/panels/files.tsx`, sheet 19). `tests/assets.spec.ts` goes through it. A move writes the new path into scenes, prefabs, sheets, the
  project and scripts. Dragging with a real mouse was tried in Firefox 146.0.1 too. Known gaps: paths that scripts put together aren't
  changed, an empty folder is gone when the project is opened again, and only one file or folder is dragged at a time.
- Shaders, after sheets 12 and 16: a shader is for sprites or for the whole picture, and is tried on a sprite in the first scene or on that scene. The graph with a picture for each node, WGSL and GLSL, and text, which says that it has no graph and offers a new one. The preview has the graphics API of the project, or both
  side by side if that is "Automatic". Projects for WebGL2 only can have GLSL by hand. What WebGPU can't run of it is archived when the
  project is switched, and comes back (`src/shader/by-hand.ts` and `switching.ts`). `tests/shaders.spec.ts` goes through it.
- Settings, after sheet 8: what is changed holds once it is saved, with a dot at each section that has changes, undo, and a search that also knows other
  words (`src/settings`, `src/project/draft.ts`). Among them are anti-aliasing, the most sprites per batch, a cap for the frame rate, the languages that new scripts are
  offered in, and relaxed checks for TypeScript. General, Physics, Audio, Export defaults and Version control are on
  sheet 23. `tests/settings.spec.ts` goes through it.
- Git: a project in a folder that has a repository itself shows its branch and what isn't committed in the status bar, the settings and the list of projects (`src/project/git.ts`).
  `packages/editor/test/git.test.ts` compares that with git. Known gaps: a repository in a folder above isn't found, since a page only sees the folder that was chosen, and
  neither are submodules, a global `.gitignore`, and filters such as Git LFS.
- Credits, after sheet 13: who made what is in the editor and in games, with each license, from the installed packages (`packages/editor/credits.ts`).
  Its group "Code copied into the engine" is left out, since no such code is in there.
- Export, after sheet 9 of the design: presets, which `project.triangle` keeps, where it goes, the graphics API, the page, what is made
  smaller, the steps of an export with Cancel, the checks before it with a way out of each, and what takes up the room
  (`src/panels/export.tsx`, `src/exporting`). `tests/export-window.spec.ts` uses each control and looks at the game that comes out. In Chrome 159 and
  Firefox 146.0.1, a game with atlases and WebP drew the same picture, pixel by pixel, as one without, and its sounds were as long.
  Known gaps: only Chrome, Edge and the like let a page write to a place that someone chose, so other browsers have no "Browse…" and no folder.
  "Show the folder" works for the Downloads folder where the editor runs on the same computer. It was tried on Linux with a stand-in for the
  file manager, and never on Windows or a Mac. Safari was never tried. The command line leaves pictures and sounds as they are.
- The shape of the picture: Forced or Adaptive in the settings, with drawings of what other screens show. "Screen" in the
  toolbar of the scene and "Viewport size" in that of Play try one of them (`src/project/aspect.ts`).
- Failures: each message has a change that solves it with one click, or goes to where it is (`src/remedies.ts`). A scene, or
  the project's own file, that can't be read is repaired or shown at its line. `tests/failures.spec.ts` goes through them, and
  `packages/editor/test/remedies.test.ts` through each kind of mistake. A browser that stops saving
  was only imitated, and a folder that the browser asks for again wasn't tried.
- Long messages and names: cut and shortened where they are shown, tried with a name of 388,360 letters in JavaScript, TypeScript
  and CoffeeScript. Two slow places in the compilers are changed for that when the editor is built (`longLines` in its `vite.config.ts`).
- Where the browser doesn't have the graphics API that a project insists on, the scene and Play offer "Switch to Automatic"
  (`src/project/graphics.ts`). An exported game names the one that it needs.

Also tried in Chrome: animations from a sheet, timelines, paths, painting tiles, prefabs, dropping an image into the scene,
zip out and in, a folder (the browser's private one stood in for a real one), dragging a collider's handles,
renaming in scripts, hot reload, and WebGPU as the renderer of the scene and of Play.

Tried in Firefox 162 on Linux, with WebGL2: make a project, move, save, play, the console, script mistakes, a
shader graph, export, and the Physics, Audio and Assets sheets. The shader preview was also
tried there on WebGPU with a software driver, and in Firefox 146.0.1.

The developer used it in Firefox on WebGPU, with a real graphics card, and exported a game with it.

In Firefox 146.0.1 with WebGPU on a software driver, the pictures of `tests/render/normals.ts` are the same as
in Chrome, particles on the graphics card look the same as the others (`tests/render/particles.ts`), and the
"Lights" and "Fireworks" templates draw and play. In "Little Buddy" a hand was dragged to pose him, and
he was picked up, swung, thrown against a wall, and got up. With the Bones tool, his hand was taken off,
attached again, given another joint and posed.

There too, an image was sliced into frames by the guess and by dragging a cut. Four of them became an animation: two were
chosen, made longer and dragged to the end, and deleting all of them asked first. The game played it.

There too, polygons were fitted to the ball and the metal tiles of "Lights", and the ball fell onto the tiles and lay still.

In Firefox 146.0.1, on WebGPU and WebGL2, the "Menu" template was made adaptive, and shown and played on the screen shapes
"Super ultrawide" and "Tablet". Only the editor's own shapes were tried, no real ultrawide screen and no phone.

When their scripts were put into four languages, all templates were played before and after with the same input and the same random
numbers, without a browser, and every node was the same in every frame. "Pixel art", where only comments changed, wasn't compared. All of
them were then played in Chrome with WebGL2 and in Firefox 146.0.1 with WebGPU, and no script had a mistake.

In Firefox 146.0.1 the "Four languages" template played on WebGPU and WebGL2. Its script in Dart got a mistake, which was put
right with the click that the editor offers, and a name was completed. The check of the Export sheet built it for the web.
Opening another sheet or playing right after a project opened could freeze the page there on WebGPU. In 18 tries since the
fix (`webGpuBackend.ts`) it no longer did. That was with a software driver, not on a real graphics card.

Also in Firefox 146.0.1 with WebGPU: a file of Aseprite, and "Typical_2D_platformer_example" of LDtk's samples, were
dropped into the scene and played. In Chrome, "WorldMap_GridVania_layout" too, with 17 levels.
The "Menu" template was played there too: its slider, its button into the game, and the one back.
So was "Pathfinding": its mesh was baked again, and the hero went to a click behind two walls, with the ways shown.
There too, on both graphics APIs, two shaders were written in GLSL. The project was switched to "Automatic", which kept one with
the same picture on WebGPU and archived the other, then to "WebGPU only", and back to "WebGL2 only", which brought it back.

A project from before v1.0, in which elements were a part of other nodes, is converted when it is opened
(`src/project/convert.ts`): scenes, prefabs, timelines and scripts. Tried with projects made for the tests, not with a
large one of someone else. So is one whose draw orders have fractions (`src/project/convert-draw-order.ts`): they are whole
numbers from -32768 to 32767 now, called "Draw order" in the editor and `z` in scripts (`tests/draw-order.spec.ts`).

The Projects page (`src/launcher`, sheets 7, 27 and 28) has the menu on the left, which the credits share, and the form for a new project on the right. It shows
the eight projects that were edited last, and the others under "See all", with a search and sorting. A new project can go into a folder of this computer in Chrome
and Edge. It has any resolution: scenes that were laid out for another one are fitted with the zoom of their cameras. A project whose folder is gone
says so, as soon as the browser lets the page look, and can be found again or taken off the list. A `.triangle` file that is dropped leads to the dialog for its folder. Known gaps: browsers only
tell the name of a folder, not its path, and changes that aren't in git yet are not counted. "Templates", "Learn" and "Editor preferences" are on sheets 24 to 26.
 Several can be chosen to rename them by a pattern, sort them into categories with colors, or delete them. Deleted
ones can be restored for 30 days. Each project has a picture of its first scene: made at the start, 10 seconds after the last change
but at most once a minute, once an hour at the latest while there are changes, and before the project is closed. Someone's own
picture, cut to size on the page, takes its place until it is taken away. Tried in Chrome and Firefox 146.0.1 (`tests/projects.spec.ts`).
33 projects that the editor from before had made were opened with this one: all of their 309 files stayed as they were.

Never tried: Safari, a screen to touch, and a large project.

Changes are saved by themselves (`src/autosave.ts`): after 0.7 seconds without a change, and at once when the
page is hidden, closed or loaded again. A switch in the editor's preferences turns it off. Three things to know:

- A running game takes over scripts on Ctrl+S only, not on each autosave, since they are half typed then.
- If a project is open in two windows, the second one saves only on Ctrl+S, because its files get old.
- For a folder on the disk, the browser can still ask when the page is closed right after a change: writing
  there takes longer than a page that is closing has. What the browser keeps itself is safe at once. Tried in
  Chrome and Firefox by loading, leaving and closing the page right after a change.

A new project asks for the language of new scripts, as on the sheet, and keeps it in `scripting.language` of `project.triangle`. Every new script can still be in
any of the four. The templates are examples of all of them: with two to four scripts, each has
a language of its own; with more, all four are there; and those with one script are spread evenly. Every script says at its top what it
is, and what `**` comments describe shows in the script editor and the inspector. `packages/editor/test/shipped.test.ts` checks both.
"Menu", "Pathfinding", "Physics toy", "Rhythm" and "Four languages" have a script in Dart, so they ask before they get
Dart's 40 MB (`usesDart` in `templates.ts`). The timing test stays in TypeScript, because it can be added to projects without Dart. The "Lights"
template shows normal maps: its lamp follows the pointer, and the wheel changes its height. Its moon is a
directional light, and its metal tiles are solid, so whatever gets a body can lie on them. Both lights have
shadows, and the stone and the tiles cast them. While the lamp is over the stone, its light stays in there and the wall gets dark. "Menu" is made of elements of the user interface, with two scripts that extend their classes. "Physics toy" has a seesaw on a joint that is in the scene. "Fireworks" has thousands of particles on the graphics card, and more with each click. The "Motion"
template has a lift on a path, a gate on a timeline and grass that leans, without any script. "Little Buddy"
is a character of 15 parts, made from nine pictures. He stands, walks and waves by a timeline, and the player can pick him up by any
part and throw him: his arms and legs dangle on joints until he lies still and gets up. The template draws
its pictures itself, and its script `buddy.ts` shows how to go from an animation to physics and back.

The copy to try is private. To make it anew, run
`npm run editor:build` and then `/mnt/project-files/editor-online/make.mjs`, which adds what claude.ai's
pages need: a description, and saving files through the viewer. The page has to declare `downloads`.

"Pathfinding" has a hero who walks to the click, a crowd of chicks that shares one map of ways to him, a guard who
wanders about until he sees the hero, and a gate that opens a shorter way. Its
baked mesh is in `src/project/pathfinding/baked.json`; after a change of its walls, `BAKE=1 npx vitest run packages/editor/test/pathfinding.test.ts` writes it again.

In "Rhythm", Pip sings along to his radio. Its song, its pictures and its notes are made by `src/project/rhythm`. The notes are
in `songs/pip-on-the-wire.json`, and can be changed by hand. The timing test is a scene of its own, which
"New timing test" in the File menu adds to any project.

A shader that was made as a graph is a plain `.wgsl` file with the graph in a comment at its end. The
engine doesn't know about graphs. A joint between two nodes of a scene is written at one of them, in `joints` of its `body`.
The single HTML file that the export makes has the licenses of third parties in a comment at its end. The editor makes such
a file by default, and the command line a folder, which `packages/host` and `embed.js` need.

What the editor builds on:

- `triangle/files` checks and reads every kind of game file, and lists what each uses.
- `exposedOptions` in `runtime/expose.ts` gives the fields of a script for the inspector.
- `buildScripts` in `packages/scripts` compiles scripts, and `game.reloadScripts` puts them into a
  running game. In the editor, `incline` is a module that hands on the engine of the page.
- `exportGame` in `packages/export` gets all files through a `FileSource`, so that it can run in a
  browser too, which the Export sheet does.

Speed of Dart: 5,000 nodes whose script moves and turns them took 4.4 ms per frame in Node, and 2 to 3.7 ms in JavaScript.

Help with scripts starts with the page: in Chrome, names in a script had their colors 0.2 to 0.3 seconds after the Script sheet was opened, where it took 1.4 to 2.3 before.
It takes some 100 MB of memory from the start, and 200 MB more where Dart is on the computer.

Known gaps of Dart:

- Dart needs the internet once for each of its versions, for 40 MB from its server. Later it works without, also in other copies of Triangle on the computer. Until then, a project with a script in Dart can be opened and
  edited, but not played, and the inspector shows no fields of any script in it, because all scripts are built together.
- One script in Dart with an error stops the build of all scripts, so the game goes on with what was built before.
- Other languages don't see functions, values, classes that aren't nodes, and named parameters of scripts in Dart.
- A class in Dart can't extend one in JavaScript, TypeScript or CoffeeScript that itself extends one in Dart.
- What the script editor marks for misspelled names of nodes, actions and files (`marks.ts`) isn't there for Dart, whose server doesn't know them. That also goes for regions of sounds.
- Never tried: Safari, and the real copy of the editor on claude.ai. A local copy of claude.ai's viewer refuses
  `dart/sdk.tar` and `dart/dart2js_platform.dill` ("unsupported media type"). Dart then doesn't start, so "Four languages",
  "Menu", "Pathfinding", "Physics toy" and "Rhythm" can't play there. The other templates need neither file.

Known gaps of the Projects page:

- The picture shows the first scene as its camera sees it before the game runs. What scripts make isn't in it, and neither are
  particles, so "Fireworks" looks almost empty.
- Categories and pictures are in the browser's list, not in the files of the project. A zip doesn't take them along.
- A project in a folder on the disk gets its first picture when it is opened, since the browser asks before the folder can be read.
  Folders were not tried with a real one.
- Renaming a project without an "Id for saved games" loses its saved games, as in Settings.
- A project that is open in another window can't be renamed from the list.

Known gaps of the import from Aseprite and LDtk:

- The project doesn't follow the original files. After a change there, drop the file again: it asks, and keeps what was added here.
- Entities whose picture is one of the icons that come with LDtk have no picture, since these icons aren't
  in the file. They are nodes with their fields.
- Tiles that reach over the edge of a level are cut off in LDtk, and not here.
- Clearing a cell of an IntGrid layer, by script or in the editor, takes away what is solid there, but not
  the picture, which is in the node `Tiles`. LDtk's automatic rules don't run here.
- The eraser doesn't take away the tiles that lie on top of each other.

Known gaps of shapes that fit:

- "Fit" looks at the picture as it is then. After the image or the tiles have changed, it has to be clicked again.
- Polygons and chains take the place of others of their kind with the same settings, also of those drawn by hand. Undo
  brings them back.
- Only sprites and tile maps have an outline. For texts, drawings and prefabs, shapes are as large as their box.
- What an image shows less than a tenth of its opacity counts as empty, and specks and holes under a tenth of its
  size are left out.

Known gaps of finding a way:

- Characters don't walk around each other. With bodies they push each other aside, and squeeze past at corners.
- A way stays on one mesh. Ladders, jumps and doors between two meshes need `NavPoints` or a script.
- A mesh has no ground that is slower to cross, which grids and points have.
- The editor sees that walls have changed in the scene that is open. It doesn't bake scenes that aren't open, also not for an export.
- A mesh in a prefab is baked from the walls of the prefab, not from those around it in a scene.

Known gaps of the animation editor:

- All frames of an animation come from one image. Frames that are files of their own, such as `walk1.png` and
  `walk2.png`, have to be put into one image first.
- "Manual" makes named parts of the frames and takes the grid away. If a scene or prefab shows a frame
  by its number, the grid stays. Numbers in scripts and in keys of timelines aren't looked for.
- Renaming or deleting an animation changes the nodes that start with it, in all scenes and prefabs. Scripts aren't looked through.
- Copied frames can only be pasted into animations of the same image.

Known gaps of the import settings of images:

- "Wrap" matters for shaders, and for smooth images that repeat over a sprite. Sprites never show what is beyond the edges.
- "Atlas" and "Compression" say what an export may do with the image. Its preset still has to pack atlases and compress textures.
- The place of a frame can only be typed for those that are cut by hand. The grid says it for the others.
- A bitmap font that is made of an image has letters that are all as wide as a cell.
- "Changed on disk … reimported" is only there for a folder that is open in the editor, which only Chrome and Edge can do.

Known gaps of songs:

- Notes are written by hand, as a list of beats. The editor has no sheet for them, and doesn't import those of other games.
- Browsers don't tell which speakers or headphones are used. So `Audio.offset` is one number, and has to be set
  again after a change.
- `speed` changes the pitch too.
- The clips are loaded as a whole and unpacked, about 20 MB of memory for a minute in stereo.

Known gaps of the mixer and of streamed clips:

- "Mute" and "Solo" are only for listening in the editor, also to the running game, and are forgotten when the project is closed.
- A fader ends at +6 dB. What gets too loud by that is turned down by the limiter at the end, for all buses together.
- A clip that is read while it plays (`stream`) begins some hundredths of a second less exactly, and browsers leave a short gap where it
  repeats. It was tested in Chrome, not in Firefox or Safari. Clips with regions, and songs of `Audio.playSynced`, are unpacked as a whole in any case.

Known gaps of regions:

- A region is a time in the clip. If the file is exchanged for another, or changed outside of the editor, it stays at that time.
- Whether a region repeats without a jump is judged by three things: the wave around the seam, silence, and how loud it is before and after. A melody
  that breaks off isn't noticed. "Hear it" plays the seam.
- Renaming a region changes the audio emitters in all scenes and prefabs. Scripts aren't looked through, but the script editor marks the
  old name in them, except in Dart.
- Sounds of clips with regions are played by our own code in place of zvuk (`source.ts`), and all of the clip is unpacked for that.

Known gaps of timelines and paths:

- The editor lists what can be animated about each part. Anything else needs its name, with "Another property…".
- Events of a timeline aren't heard and methods aren't called while the editor plays an animation, only in the game.
- A part of an image that was chosen as a rectangle can't be a key, only named slices.
- Keys go from one to the next with an easing curve. There are no handles for free curves between them.
- A timeline plays one animation at a time. It fades from one to the next, but can't play one on top of
  another, such as waving while walking. A second timeline on another node can do that, for parts that
  the first one leaves alone.
- The editor doesn't show fades, only the game does.

Known gaps of characters:

- Each part is a picture of its own that doesn't bend. Bending one picture was put off until after v1.0.
- Posing turns two bones at a time, and there are no limits for how far a joint turns.
- What makes a character limp is a script, also when its joints are in the scene.
- The Bones tool attaches parts within one layer. Texts, drawings, lights and prefabs can be attached too, but
  only plain pictures can have their joint moved without moving with it.

Known gaps of pixel art and camera textures:

- Lights, shadows and trails are drawn as finely as the screen allows, not in pixels of the game.
- What is turned, skewed or scaled by a part has its place on the grid, but its pixels lie across it. So do those of a camera
  whose zoom isn't a whole number, such as a small map: draw signs for it on a layer of its own.
- Fonts of letters without pixels (all but `.fnt`) stay smooth. The "Pixel art" template has a tiny font that can be copied.
- The user interface isn't on textures. If two cameras draw on textures with the same name, only the last one is seen.
- A camera that is zoomed out leaves out rows of pixels with the `nearest` filter, and so does the scene view of the editor below 100 %.
  Only the picture of a game as a whole is made smaller without that.
- A small view costs a bit more than the full size now, instead of less: in Chrome's software renderer, 23 to 48 ms for a frame on WebGPU
  from half the size on, where the full size takes 15. On a real graphics card it was never measured.
- Whole-number scaling was never seen on a real screen with a display scale such as 150 %, where the browser may round.

Known gaps in the engine:

- In a native window, `Device.openUrl` does nothing, and there is no WebGPU on Linux. A program can have
  one window at a time that `packages/host` opens itself.
- Sprites and tilesets have normal maps; text, shapes and particles don't. A shader of the project that
  moves a picture doesn't move its normals.
- Texts, drawings and particles have no outline, so an occluder on them needs its own points or a body. A picture that a
  script makes counts as solid all over. If a script adds an occluder to a picture that nothing else had one for, its
  shadow comes a few frames later, because the picture has to be read first.
- GLSL by hand that hands a `sampler2D` to a function, or uses `isnan`, `isinf` or `outerProduct`, can't be translated for WebGPU,
  because naga doesn't read that.
- An atlas of the export saves files and room, but no draw calls, since the game cuts the pictures out of it again. Which
  graphics card can show a picture is only known by its size, and no feature of the engine needs WebGPU.
- When a node gets another name in the editor, cameras, paths and the like that name it follow, but not fields of scripts. The
  game then doesn't start and says so, with a button that solves it.
- The hosted game is the first version. It wasn't published again after the engine grew.
- Native games have no program for macOS or ARM64. Their letters aren't shaped, which Arabic and the scripts of India need, and emoji have no colors.
  They can't read WebP, AVIF, AAC, Opus and WOFF. The editor makes others of the pictures and sounds, but fonts have to be TTF or OTF.
  Sounds that a web game streams are read as a whole. Older versions of V8 stay in the folder for caches.
  They have no dialogs of the system for opening or saving a file, and Incline has no call for it, so scripts that do it with a page's `document` can't there.
- Triangle's runtime can only be downloaded once its two files are at the release that `packages/native/published.json` names.

## Found elsewhere

| What | Where |
|---|---|
| Design of the editor, 20 sheets, with the shader editor and the icons that the developer approved | a private page |
| Report on JavaScript modules to reuse | a private page |
| Script editor and language support: findings and working probes | `/mnt/project-files/editor` |
| Audio check: libraries, measurements, all effects | `/mnt/project-files/audio/js-mixer/README.md` |
| Loud sounds before and after our limiter, as sound files | `/mnt/project-files/audio/loud-sounds/` |
| Speed of scripts and engines, why JavaScript | `/mnt/project-files/benchmarks` |

Rules for third-party code: MIT, Apache-2.0 or more permissive, no fees. PixiJS's dependencies are
approved, and so is code from Excalibur if the editor's credits name it. Canvas 2D is left out on purpose.
