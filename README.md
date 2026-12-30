<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/triangle-dark.svg">
    <img src="docs/images/triangle-light.svg" alt="Triangle" width="360">
  </picture>
</p>

<p align="center">A 2D game engine with a visual editor that runs in your browser. The games that you make are web pages, or programs for Windows and Linux.</p>

![The editor with a scene that has a lamp, moonlight and shadows](docs/images/editor.webp)

## Install

Download the installer for your system, and open it. It gets the newest Triangle and what that needs, about 150 MB, and changes nothing else on your
computer. It needs no administrator.

| System | File | How to open it |
|---|---|---|
| Windows 10 or 11 | [Install-Triangle-Windows.exe](../../releases/latest/download/Install-Triangle-Windows.exe) | Double-click it. |
| macOS 13.5 or newer | [Install-Triangle-Mac.zip](../../releases/latest/download/Install-Triangle-Mac.zip) | Double-click it, and then **Install Triangle**, which comes out of it. |
| Linux, on x86-64 or ARM64 | [Install-Triangle-Linux.sh](../../releases/latest/download/Install-Triangle-Linux.sh) | In a terminal: `sh Install-Triangle-Linux.sh` |

<p align="center"><img src="docs/images/installer.webp" alt="The installer, with what it gets and where Triangle will be" width="560"></p>

**Windows and macOS will warn you.** The installers aren't signed, because a signature costs money each year, so your system says that it doesn't know
who made them:

- On Windows, "Windows protected your PC" comes up. Choose **More info** and then **Run anyway**. If Smart App Control is on, it blocks the installer
  and has no such button. Then take [the way without the installer](#without-the-installer).
- On a Mac, the first try says that Apple couldn't check the app. Close that, go to **System Settings > Privacy & Security**, scroll down, choose
  **Open Anyway**, and open the app again.

After that, **Triangle** is in the Start menu on Windows, in the Applications folder of your home folder on a Mac, and in the applications menu on
Linux. The editor opens in your browser at <http://localhost:5180>, and runs until you close the window that opens with it.

Good to know:

- **Your projects are in the browser**, not in Triangle's folder. Another browser doesn't show them, and clearing the data of the page deletes
  them. "File > Download project as zip" makes a copy. In Chrome and Edge, a project can also be in a folder on your computer.
- **To update**, open the installer again. It always gets the newest version, and your projects stay as they are. If something in Triangle's folder is
  broken, that repairs it too.
- **To uninstall**, open the installer again and choose "Uninstall", or use the list of apps in the settings of Windows. That leaves your projects in the
  browser, and any file in Triangle's folder that isn't from Triangle.
- Scripts in Dart need a download of 40 MB, once. The editor asks before it, when you open a project with such a script or make the first
  one. Updates of Triangle keep it, and only download it again when they need another version of Dart. The other languages need nothing.

### Without the installer

1. Install [Node.js](https://nodejs.org/en/download) 22.18 or newer. On Windows, the next steps offer that by themselves.
2. Download [Triangle as a zip](../../archive/refs/heads/main.zip) and extract it: on Windows, right-click it and choose "Extract All…".
3. On Windows, double-click **Start Triangle** in the new folder. On a Mac or on Linux, run `npm start` in it.

The first start needs the internet, to get the packages that Triangle is built on. Later ones don't. The folder can be moved or renamed, since the next
start puts right what has to change. To update, extract the new version into a folder of its own: it has the same address, so your projects are there too.

## Your first game

1. Choose a template on the Projects page, such as "Platformer", and click "Create project".
2. Press **Play**. Then change something in the scene or in a script, and play again.
3. **Export** makes one HTML file that runs by itself: open it in a browser, or give it to somebody else. A zip is for web servers, and for sites that host games.
   With "Windows" or "Linux" as the preset, it makes a program that needs no browser. That takes a download of about 25 MB, once.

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

Triangle was tried in Chrome and Firefox on a computer. Safari and phones were never tested. The programs that it exports were tried on Windows, and on
Linux without a real graphics card.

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

The engine was made using LLM (A.I.) assistance and is therefore [MIT-0](LICENSE) for any to take as they please. The packages the engine itself uses
still require their own attributions.

The editor lists those packages with their licenses under "Help > Credits", and each exported game comes with the ones that it needs, so keep that list with your
game. The installers have none of them inside, but get Node.js and the packages from where these are published. They are written
in Go, whose library is in them under [its own license](docs/installer-license.txt).
