# Triangle architecture

Triangle is a 2D-only, visual-first game engine for the web. This is the design of its first
playable core: sprites, physics and one script language, working together in a browser.

## Goals of this step

- The same scene looks the same on WebGPU and on WebGL2.
- Physics is Box2D's own C code, compiled to WebAssembly.
- A game is data plus scripts: `project.triangle`, `.scene` files, images and script files. The
  visual editor will later write the same files that the player reads now.

Not part of this step: the editor, audio, animation, tilemaps, joints, export, hot reload, and
scripts in JavaScript and CoffeeScript.

## Parts

| Folder | What it does | May import |
|---|---|---|
| `packages/box2d` | Upstream Box2D as WebAssembly, with a small C layer on top. | nothing |
| `packages/engine/src/render` | Draws a list of sprites on WebGPU or WebGL2. Knows nothing of scenes. | `math.ts` |
| `packages/engine/src/physics` | Bodies, shapes, contacts and rays, on top of `packages/box2d`. Knows nothing of scenes. | `math.ts`, `packages/box2d` |
| `packages/engine/src/runtime` | Scene tree, scripts, input, the game loop, and loading of game files. | the `types.ts` of the other two, and their `create…` functions |
| `packages/incline` | Incline, the script API: what scripts import. `src` passes on the engine's exports, `types` defines the full plan. | `triangle/incline` |
| `games/first-playable` | A small game that uses all of it. | `triangle/player`, and `incline` in scripts |

`render/types.ts` and `physics/types.ts` are the contracts between the parts.

## Conventions

- **World units are meters**, x to the right and y **down**, as in the editor design. Gravity is
  `[0, 9.81]` and an upward jump is a negative y impulse.
- **Two separate scales.** `pixelsPerMeter` (32 by default, per project) only says how large an
  image is in the world: a 64 px image is 2 m wide. How many screen pixels a meter covers comes from
  the camera and the size of the canvas.
- **Angles are radians**, clockwise on screen, in the API and in files. The editor shows degrees.
- **Colors** are `0xRRGGBB` in the API and `"#RRGGBB"` in files.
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
- The PixiJS version is pinned, because the custom batcher uses its internals.

### Upstream Box2D, built here

`packages/box2d` compiles an exact commit of `erincatto/box2d`'s `main` branch, unmodified. Two
builds exist: 128-bit SIMD, and a scalar one for browsers without it. Both are single-threaded, so
a game needs no special server headers. Browsers offer no AVX2 to WebAssembly. Forcing Box2D's
8-wide AVX2 path on gained 2 to 4% at 2,000 bodies, because each operation is split into two
128-bit halves, and it needs a patch, so it is left off.

The npm package `box2d3-wasm` was the alternative. Its SIMD build also has threads, which need
cross-origin isolation headers, and it carries a fork's patches.

### Scripts are node classes

As in the editor design: a script file's default export is a class that extends `Node2D`, and the
scene's node *is* an instance of it. `onReady`, `onUpdate(dt)` and `onFixedUpdate(dt)` are its
hooks, and `@expose` marks fields that the scene file, and later the inspector, can set.

The engine gets scripts through one function, `loadScript(path)`, which returns the module. Today
the bundler provides it. The editor can later provide modules it compiled itself.

Scripts are TypeScript, JavaScript or CoffeeScript, and all of them run as JavaScript.

### Fixed physics steps, free frame rate

Physics always advances in steps of 1/60 s, so a game plays the same on a 60 Hz and a 144 Hz
screen. Drawing blends the last two steps. `onUpdate` runs once per frame, `onFixedUpdate` once per
step.
