# Status: unfinished, paused on 2026-12-28

Work stopped before the first playable core was complete, because the choice of renderer and of
engine base was reopened. Read this before continuing.

| Part | State |
|---|---|
| `packages/box2d` | Written and built: upstream Box2D 1b7aa84, SIMD and scalar. Its own `test/` folder is empty. |
| `packages/engine/src/physics` | Written. Unit tests pass in Node with the real WebAssembly. **Not run in a browser yet**, and step time through this layer is not measured. Its author was stopped before a final check. |
| `packages/engine/src/runtime` | Written: scene tree, scripts, input, camera, loop, file loading. Unit tests pass against fakes. **Never run with the real renderer and physics.** Its author was stopped before a final check. |
| `packages/engine/src/render` | Finished: our own WebGPU and WebGL2 sprite renderer, **not PixiJS**. Unit and browser tests pass. |
| `games/first-playable` | Not started: only a `package.json`, so `npm run dev`, `npm run build` and `npm run check` fail. |

None of it has been reviewed as a whole, and nothing was tested on a real GPU, Firefox or Safari.

## What depends on the renderer

Only `render/` touches the GPU. The runtime sees `render/types.ts`: a list of sprites, a camera and a
background color. `tests/render/` checks through that same contract, so most of it can test another
renderer behind it.
