<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/triangle-dark.svg">
    <img src="docs/images/triangle-light.svg" alt="Triangle" width="360">
  </picture>
</p>

<p align="center">A 2D game engine with a visual editor that runs in your browser. The games that you make are web pages.</p>

![The editor with a scene that has a lamp, moonlight and shadows](docs/images/editor.webp)

## Start

**On Windows**

1. Download Triangle: the newest version is under [Releases](../../releases), as "Source code (zip)".
2. Right-click the zip and choose "Extract All…".
3. Double-click **Start Triangle** in the new folder.

Triangle needs [Node.js](https://nodejs.org/en/download) 22.18 or newer. If it isn't there, the window that opens offers to install it.
Windows may ask first whether to run the file, because it comes from the internet.

**On a Mac or on Linux**, install Node.js 22.18 or newer, extract the zip, and run this in its folder:

    npm start

Either way, the editor opens in your browser at <http://localhost:5180>, and runs until you close the window that it was started from. The
first start needs the internet, to get the packages that Triangle is built on. Later ones don't.

Good to know:

- **Your projects are in the browser**, not in Triangle's folder. Another browser doesn't show them, and clearing the data of the page deletes
  them. "File > Download project as zip" makes a copy. In Chrome and Edge, a project can also be in a folder on your computer.
- **To update**, extract the new version into a folder of its own and start it there. It has the same address, so your projects are there too.
- **The folder can be moved or renamed.** The next start puts right what has to change.
- Scripts in Dart need a download of 40 MB, once. The editor asks before it, when you open a project with such a script or make the first
  one. The other languages need nothing.

## Your first game

1. Choose a template on the Projects page, such as "Platformer", and click "Create project".
2. Press **Play**. Then change something in the scene or in a script, and play again.
3. **Export** makes a page that you can put on any web server, or one HTML file that runs by itself.

## What it has

- **A visual editor** for scenes, physics, sound, animations, timelines, tiles, particles and shader graphs, with a script editor that completes,
  explains and checks what you write.
- **Four script languages** in one game: TypeScript, JavaScript, CoffeeScript and Dart.
- **WebGPU and WebGL2.** A game looks the same on both, and takes the one that the player's browser has.
- **Physics by Box2D**, as WebAssembly.
- **Lights** with shadows and normal maps, effects, cameras that draw on textures, and a mode for pixel art.
- **Sound** with a mixer, music that changes on the beat, regions of a sound that call scripts, and exact timing for rhythm games.
- **Path finding, saved games**, and a user interface for mouse, touch, keys and gamepads.
- **Imports** from Aseprite, LDtk and Tiled.

This is one script in each language. The inspector shows `speed` as a field, with the comment above it as its help.

TypeScript, and JavaScript without the `: number`:

```ts
/** Turns round and round. */
export default class Spin extends Node2D {
  /** Radians per second. */
  @expose speed = 1;

  onUpdate(dt: number) {
    this.rotation += this.speed * dt;
  }
}
```

CoffeeScript:

```coffee
#** Turns round and round.
export default class Spin extends Node2D
  @exposed: ['speed']
  #** Radians per second.
  speed: 1

  onUpdate: (dt) ->
    @rotation += @speed * dt
```

Dart:

```dart
/// Turns round and round.
class Spin extends Node2D {
  /// Radians per second.
  @expose
  double speed = 1;

  @override
  void onUpdate(double dt) {
    rotation += speed * dt;
  }
}
```

Triangle was tried in Chrome and Firefox on a computer. Safari and phones were never tested.

## Read more

| | |
|---|---|
| [Script guide](packages/incline/README.md) | Incline, the script API, and what differs between the languages |
| [All names](packages/incline/names.md) | Everything that scripts can use, by area |
| [Guide for AI agents](AGENTS.md) | For AI that builds games with Triangle: a small project, what is there already, common mistakes |
| [Embedding](docs/embedding.md) | A game inside a web page, or in a window of a program in another language |
| [Architecture](docs/architecture.md) | The parts of the engine, and why they are as they are |
| [Status](docs/status.md) | What works, what was tried, and the known gaps |

## Working on Triangle

    npm ci --ignore-scripts
    npm run editor      # the editor, as "npm start", but without opening the browser
    npm run check       # type checks and all tests, which need Chrome
    npm run export -- path/of/a/game --out game.html

## License

Triangle is under [MIT-0](LICENSE): do with it what you like, without naming anyone. The packages that it uses have licenses of their own. The editor
lists them under "Help > Credits", and each exported game comes with the ones that it needs.
