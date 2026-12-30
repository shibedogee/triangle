# Guide for AI agents

How to build a game with Triangle. Whoever asked you for it opens the result in Triangle's visual editor, so what counts is
the project and not only that the game runs: **everything that is there when a scene starts is a node in a scene file.** Scripts
only say how nodes behave. To work on the engine itself, go to [the end](#working-on-the-engine).

## Steps

1. Make a folder of its own for the game, outside of Triangle's. It has a `project.triangle` and the files that the game uses,
   as in the example below, and nothing else: no `package.json`, no HTML page, no bundler. `games/four-languages` is such a project.
2. Build each scene in its `.scene` file. What occurs more than once is a `.prefab`. Give the nodes names that a person understands.
3. Give a script to each thing that does something, and `@expose` the numbers that somebody may want to change.
4. Check it: `npm run export -- "/full/path/of/the/game" --debug --out "/full/path/of/the/game/build/game.html"`, in Triangle's folder.
   That lists mistakes in all files, but no wrong types and no misspelled names in scripts. Only the script editor marks those.
   With the installer, Triangle's folder is `app` in `%LOCALAPPDATA%\Programs\Triangle` on Windows, in `~/Library/Application Support/Triangle` on a Mac
   and in `~/.local/share/Triangle` on Linux, and `node` beside it has a Node.js for where there is no other.
5. Play it: open `game.html` in a browser, go through all of it, and read the console. Errors in scripts don't stop the game, they show up there.
6. Tell the person what is missing or was never tried. They open the game with "Open folder…" or by dropping the folder onto the Projects page.

## A small project

`project.triangle`

```json
{
  "format": 1,
  "name": "Coins",
  "startScene": "scenes/main.scene",
  "display": { "width": 1280, "height": 720, "background": "#1A2233" },
  "world": { "pixelsPerMeter": 32, "gravity": [0, 0] },
  "layers": [{ "name": "World", "z": 0 }, { "name": "Entities", "z": 10 }],
  "audio": { "clips": { "sounds/coin.wav": {} } },
  "input": {
    "actions": {
      "move_x": { "kind": "axis", "negative": ["KeyA", "ArrowLeft"], "positive": ["KeyD", "ArrowRight"], "analog": [{ "gamepadAxis": 0 }] },
      "move_y": { "kind": "axis", "negative": ["KeyW", "ArrowUp"], "positive": ["KeyS", "ArrowDown"], "analog": [{ "gamepadAxis": 1 }] }
    }
  }
}
```

`scenes/main.scene`

```json
{
  "format": 1,
  "name": "Main",
  "nodes": [
    { "name": "Camera", "camera": { "follow": "Player", "smoothing": 0.15 } },
    { "name": "Wall", "layer": "World", "position": [0, 5], "sprite": { "texture": "sprites/crate.png", "size": [20, 1], "fit": "tile" },
      "body": { "type": "static", "shapes": [{ "kind": "box", "width": 20, "height": 1 }] } },
    { "name": "Coins", "children": [
      { "name": "Coin 1", "prefab": "prefabs/coin.prefab", "position": [4, 2] },
      { "name": "Coin 2", "prefab": "prefabs/coin.prefab", "position": [6, 2], "script": { "file": "scripts/coin.coffee", "props": { "worth": 5 } } }
    ] },
    { "name": "Player", "tags": ["player"], "layer": "Entities", "sprite": { "texture": "sprites/ball.png" },
      "body": { "fixedRotation": true, "shapes": [{ "kind": "circle", "radius": 0.6 }] }, "script": { "file": "scripts/player.ts", "props": { "speed": 8 } } },
    { "name": "Score", "type": "Label", "anchor": "top", "y": 16, "text": "0", "fontSize": 32 }
  ]
}
```

`prefabs/coin.prefab`

```json
{
  "format": 1,
  "node": {
    "name": "Coin", "layer": "Entities", "sprite": { "texture": "sprites/coin.png" },
    "body": { "type": "static", "shapes": [{ "kind": "circle", "radius": 0.4, "trigger": true }] }, "script": { "file": "scripts/coin.coffee" }
  }
}
```

`scripts/coin.coffee`

```coffee
#** A coin that the player collects by touching it.
export default class Coin extends Node2D
  @exposed: ['worth']
  #** How many points it gives.
  worth: 1

  onReady: ->
    @body.onContact (other) => @collect() if other.hasTag 'player'

  #** Counts the coin and takes it away.
  collect: ->
    Game.state.coins = (Game.state.coins ? 0) + @worth
    @scene.find('Score').text = "#{Game.state.coins}"
    Audio.play 'sounds/coin.wav'
    @destroy()
```

`scripts/player.ts`

```ts
/** Walks in eight directions. */
export default class Player extends Node2D {
  /** Meters per second. */
  @expose({ min: 0, max: 20 }) speed = 6;

  override onFixedUpdate() {
    this.body.velocity.x = Input.axis('move_x') * this.speed;
    this.body.velocity.y = Input.axis('move_y') * this.speed;
  }
}
```

## What is there already

Look here before you write something yourself. [`names.md`](packages/incline/names.md) lists every name, the
[script guide](packages/incline/README.md) explains them in four languages, and `packages/incline/types/*.d.ts` have each call with its settings.
What scene files can say is there too: `NodeDef` in `scene.d.ts`, and a `…Def` for each part, such as `SpriteDef` and `BodyDef`.

| For | Use |
|---|---|
| Text, also in a pixel font | `text` in the world or a `Label` on the screen, with a `.ttf`, `.woff2` or bitmap `.fnt` as `font`. Never one sprite for each letter. |
| Menus, buttons, bars, score | Nodes with a `type`: `Button`, `Label`, `Panel`, `Row`, `Column`, `Slider`, `ProgressBar` and more, in pixels. Keys and gamepads work in them. |
| Showing things only inside a box | Put them below one node, and set `mask` of that one node in a script. Then nothing can stick out. |
| What is in front of what | `layers` of the project, and `z` in them, as whole numbers |
| Moving, fading, waiting | `timeline` in the scene, `this.tween`, `await this.wait(1)`, `this.every` |
| Pictures in a row | `animator`, with animations in a `.sheet` beside the image |
| Many short-lived things | `this.scene.spawn` with a prefab, and `NodePool` for bullets |
| Touching and hitting | Shapes with `trigger`, `category` and `collidesWith`, and `onContact`, `onHit`, `Physics.raycast` |
| Hinges, ropes, wheels | `joints` in the `body` of one of the two nodes, with the name of the other one as `b`, or `Physics.join` in a script |
| Characters | `mover` or a body, `agent` with `navmesh` to find a way, `StateMachine` for what they are doing |
| Levels | `tilemap`, `path`, `parallax`, `light`, `particles`, and one scene for each level with `Scenes.load` |
| Keeping values | `Game.state` from scene to scene, `Save` and `Settings` from day to day |
| Music that things happen to | `Audio.playSynced`, `song.onBeat`, and regions of a sound |

## Common mistakes

- **One script that makes everything.** The editor then shows an empty scene, and there is nothing to arrange. Scripts spawn only what comes while the game runs.
- **Pixels for meters.** The world is in meters, x to the right and y down. Angles are radians, clockwise. A picture of 32 pixels is 1 m wide at 32 `pixelsPerMeter`. Only the user interface is in pixels.
- **`scale` on a node with a body.** That is an error. Set the `size` of the sprite and of the shape.
- **Looking for nodes by names in the code.** `@expose({ type: 'node' }) target: Node2D | null = null` lets the scene say which one: `"props": { "target": "Door" }`. The field holds the node in `onReady`.
- **A sound that isn't listed.** Scripts can only play what is in `audio.clips` of `project.triangle`.
- **Speeds that depend on the frame rate.** Multiply by `dt` in `onUpdate`. Set velocities and forces in `onFixedUpdate`.
- **Loading what is loaded.** What a scene, its prefabs and exposed fields name is there in `onReady`. `Assets.load` is only for files that a script picks by itself.
- **Listeners that stay.** Give those of `Events`, `Host` and other nodes to `this.own(…)`, so that they end with the node.
- **Values that are read and then ignored.** When you rebuild a game or read its data, list everything it does first: repeats, waits, each button of each menu. Build it or say that it is missing.
- **Imports.** Incline's names are there without one. There are no npm packages, and no PixiJS or Box2D in scripts.
- **CoffeeScript.** `speed: 5` makes a field, `speed = 5` doesn't. Functions that you hand over need `=>`.
- **Bare comments.** One that begins with `**` describes what is below it, in the script editor and the inspector: `/** … */`, and `#** …` in CoffeeScript. Dart has `///`. Describe each class and each exposed field that way.

## Working on the engine

- [`docs/architecture.md`](docs/architecture.md) has the parts, the conventions and the reasons, [`docs/status.md`](docs/status.md) what works, what was tried and the known gaps. Update them with the change.
- `main` only gets what is finished: the installers that people have already take it from there, so `start.mjs --install` and
  `installer.json` have to stay what older installers expect.
- `npm run check` runs all tests. A change of a call in Incline goes into `packages/incline`: `types`, `README.md` with what differs between the languages, and the generated files.
- Templates have scripts in all four languages, with `**` comments on classes and fields.
- Files and commits have no personal information: no names, no paths of someone's computer, no links to chats or sessions.
