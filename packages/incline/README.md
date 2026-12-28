# Incline, the script API of Triangle

Incline is everything of the engine that game scripts can reach. `types/` defines it, one file per
area, with a comment on every call. The script editor can use these files for completion and errors.

**This is a definition, not an implementation.** Most areas don't exist in the engine yet. The
table says which do. `tsc -p packages/incline` checks the definitions and the samples.

    import { Node2D, Input, Audio, expose } from 'incline';

## Areas

| Area | File | Main names | In the engine on 2026-12-28 |
|---|---|---|---|
| Nodes and hooks | `node` | `Node2D`, its parts such as `sprite` and `body`, `tween`, `after`, `own` | partly |
| Script fields, states | `script` | `expose`, `static exposed`, `StateMachine` | `expose` |
| Scenes, prefabs, reuse | `scene` | `Scenes`, `Scene`, `NodePool` | `Scene`, without prefabs |
| Whole game | `game` | `Game.state`, `pause`, `restart` | no |
| Time | `time` | `Time`, timers, `freeze` | no |
| Events | `events` | `Signal`, `Events` | no |
| Input | `input` | `Input` actions, pointers, gamepads, rebinding, `node.pointer` | the four action calls |
| Physics | `physics` | `Physics`, `Body`, `Mover`, joints, rays | bodies, contacts, one ray |
| Pictures, text, shapes | `graphics` | `Sprite`, `Text`, `Drawing`, `Trail`, `Parallax`, `Graphics`, layers | basic sprites |
| Effects and shaders | `effects` | `Effects`, `ShaderEffect` | no |
| Lights | `lighting` | `Light`, `Occluder`, `Lighting` | no |
| Camera | `camera` | `Camera` | follow, zoom, limits |
| Animation | `animation` | `Animator` | no |
| Tweens | `tween` | `Tweens`, `Tween` | no |
| Particles | `particles` | `Particles` | no |
| Tile maps | `tilemap` | `Tilemap` | no |
| Finding a way | `navigation` | `Navigation`, `NavGrid`, `Agent` | no |
| Sound | `audio` | `Audio`, `Voice`, `Bus`, `AudioEmitter` | no |
| User interface | `ui` | `UiElement`, `Ui` | no |
| Files | `assets` | `Assets` | partly |
| Saved games | `save` | `Save`, `Settings` | no |
| Screen and device | `display` | `Display`, `Device` | no |
| Debugging | `debug` | `Debug` | no |
| Numbers and colors | `math` | `Vec2`, `Rect`, `Calc`, `Color`, `Random`, `Noise`, `Easing` | `Vec2`, `Rect` types |
| Names of a project | `names` | `ProjectNames`, filled in by the editor | no |

## Rules that hold everywhere

- The world is in meters, x to the right and y down. Angles are radians, clockwise. Time is in
  seconds. Colors are `0xRRGGBB`. Only images, the screen and the user interface use pixels.
- `onReady`, `onUpdate` and the like on a script are methods to write. `thing.onX(listener)` on
  anything else adds a listener and returns a function that removes it.
- `this.own(…)` ends a listener, tween or voice together with the node.
- `find` returns null if there is nothing. A part such as `this.sprite` throws if it is missing,
  and `this.has('sprite')` checks.
- Calls take x and y as two numbers. Options take `{ x, y }` or `[x, y]`.
- Scripts never see objects of PixiJS, zvuk or Box2D, so each of them can be replaced.
- Shaders are files, written once in WGSL. The editor makes the GLSL, so it can't be done while the
  game runs.

## The four languages

- **TypeScript** has everything.
- **JavaScript** has everything, with `static exposed` instead of `@expose`.
- **CoffeeScript** has everything, also with `@exposed`. The checker reports fields such as
  `interval: 2` in a class body as unknown when it reads the compiled code ("Property 'interval'
  does not exist"). The script editor has to leave that message out for CoffeeScript.
- **AssemblyScript** runs as WebAssembly and gets a smaller version. **It isn't written yet.** Plan:
  - Files with functions on numbers and arrays, which other scripts import. This needs nothing
    from Incline.
  - Node scripts with the same hooks. The compiler has no closures, so listeners become methods:
    `onContact(other)`, `onContactEnd(other)`, `onEvent(name)`.
  - They reach places, tags, `find`, `destroy`, basic sprite and body values, `Mover`, input actions,
    rays, `spawn` by path, `playOneShot`, `Time`, `Random`, `Calc` and tiles.

## Notes for the engine

- Upstream Box2D (1b7aa84) has no mouse joint any more. Its motor joint with a spring can do the same.
- The audio design has one level of buses because zvuk has no bus inside a bus.
- Left out on purpose: networking (scripts can use the browser's `fetch` and `WebSocket`),
  translation of texts, bones and meshes.

## Unfinished

- The AssemblyScript version.
- An automatic check that the engine and these definitions agree.
- A CoffeeScript sample is only checked by hand, with the known message above.
