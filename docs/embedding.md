# Running a game inside something else

Export the game to a folder first: `npm run export -- games/hosted --out build/hosted`. Then there are three ways,
and scripts talk to all of them in the same way, with `Host.send` and `Host.on` of Incline:

| Where the game goes | How | What it needs |
|---|---|---|
| A part of a web page | `embed.js` of the exported game | a web server |
| A window of a program in C, C++, Go, Rust, C#, Python … | `packages/host`, a C library | the web view that the system has |
| A normal browser, controlled by a program in any language | a web server with a WebSocket | nothing native |

`games/hosted` is the example that all three use. It can't draw into a texture of another engine.

## In a web page

    <div id="game"></div>
    <script type="module">
      import { loadGame } from './hosted/embed.js';

      const game = await loadGame(document.querySelector('#game'), {
        state: { player: 'Ada' },
        onMessage: (name, data) => console.log(name, data),
      });
      game.send('kick', { x: 5, y: -3 });
    </script>

The game is as wide as the element, and follows it when that changes. If the element has a height, the
game keeps to that too. The game gets keys only while it has the focus, which a click gives it.

| Option | Meaning |
|---|---|
| `state` | What `Game.state` begins with, also after a restart. |
| `paused` | `true` shows the first picture and waits for `game.resume()`. |
| `onMessage(name, data)` | Hears `Host.send`. |
| `onProgress(done)` | From 0 to 1 while it loads. |
| `onError(error)` | Errors in scripts. By default they go to the console. |
| `onWarning(warning)` | Why a sound can't be heard, such as a file that the browser can't read. By default that goes to the console. |
| `onEnd()` | After `game.destroy()`. |
| `renderer` | `'webgpu'`, `'webgl2'` or `'auto'`, in place of the project's own setting. An export for one of them only has that one. |
| `keys` | `'page'` gives the game all keys of the page. |

`loadGame` fails if the game can't start. The `game` that it returns has `pause()`, `resume()`,
`restart()`, `send(name, data)`, `state`, `name`, `version` and `destroy()`. Several games can be on a page.

A project that is built with a bundler gets the same from `embedGame` in `triangle/embed`.

## In a native window

`packages/host` has a library for C and everything that can call C, and a package for Go. Its README
says how to build both. In C:

    #include <triangle_host.h>

    static void on_event(void *user, int32_t event, const char *name, const char *data) {
      if (event == TRIANGLE_EVENT_MESSAGE) printf("%s: %s\n", name, data);
    }

    triangle_host_options options = {
        .size = sizeof options,
        .folder = "build/hosted",
        .id = "com.example.hosted",
        .on_event = on_event,
    };
    triangle_host *host;
    if (triangle_host_open(&options, &host) != TRIANGLE_OK) return fail(triangle_host_error());
    triangle_host_send(host, "kick", "{\"x\": 5}");
    triangle_host_run(host); /* until the window is closed */
    triangle_host_free(host);

`include/triangle_host.h` describes every function. In Go, with the files inside the program:

    //go:embed all:hosted
    var files embed.FS

    func main() {
        game, _ := fs.Sub(files, "hosted")
        host, err := triangle.Open(triangle.Options{
            Files: game,
            ID:    "com.example.hosted",
            OnMessage: func(name string, data json.RawMessage) { log.Println(name, string(data)) },
        })
        if err != nil {
            log.Fatal(err)
        }
        defer host.Free()
        host.Send("kick", map[string]any{"x": 5})
        if err := host.Run(); err != nil {
            log.Fatal(err)
        }
    }

- **Choose an `id` and keep it.** The web view keeps saved games by address, and the address comes from the
  `id`. Another `id` begins without them. If the same program runs twice, the second one gets another
  address, and an error that isn't fatal says so.
- The files are served on 127.0.0.1 only, under a secret path that is new each time.
- To put the game into a window that your program has already, hand that over as `window`. Your program then
  runs the event loop, and doesn't call `triangle_host_run`.
- One program can have only one window that the library opens itself at a time.
- `Device.openUrl` does nothing in such a window. Send a message, and let the program open the address.

| System | Web view | Draws with |
|---|---|---|
| Linux | WebKitGTK, with GTK 3 or GTK 4 | WebGL2. It has no WebGPU. |
| Windows | WebView2, which is a part of Windows 11 | WebGPU, or WebGL2 where Edge has no WebGPU |
| macOS | WebKit | WebGL2, and maybe WebGPU. Not tried. |

Linux has automatic tests in a real window. On Windows, the developer ran the Go example with `games/hosted`, built with
MinGW: it drew with WebGPU, and its messages arrived. **Visual Studio's compiler and macOS were never tried.**

## In a browser, from any language

Serve the exported folder, or the single HTML file, and take WebSockets on the same address. Then open
`http://127.0.0.1:<port>/?host=/host`, where `/host` is the path of the WebSocket. It can also be a whole
address such as `ws://127.0.0.1:9000/`, but only on the computer that the page came from.

`packages/host/examples/python/browser_host.py` does all of it with Python's standard library.

- Take a WebSocket only if its `Origin` is your own address, and answer only if `Host` is. Otherwise any web
  site that is open in the same browser can talk to your program.
- Keep the port the same, because the browser keeps saved games by address.
- Browsers want `text/javascript` for `.js`, and `application/wasm` for `.wasm`.

## The messages

The C library and the WebSocket use the same messages. On a WebSocket each is a text with JSON:
`{"type": "message", "name": "kick", "data": {"x": 5}}`.

| From the page | `data` | When |
|---|---|---|
| `ready` | `{"protocol": 1}` | First. The program has to answer with `load`. |
| `progress` | `0` to `1` | While it loads. |
| `loaded` | `{"version": "1.0", "renderer": "webgl2"}` | The game is there. `name` is that of the game. |
| `message` | anything | A script called `Host.send(name, data)`. |
| `state` | `Game.state` | The answer to `getState`. |
| `error` | `{"message": "…", "fatal": false}` | If `fatal` is true, there will be no game. |

| From the program | `data` | What it does |
|---|---|---|
| `load` | `{"state": {…}, "renderer": "auto", "paused": false}`, all optional | Lets the game load. |
| `start`, `pause` | | Time and sound go on, or stop. |
| `restart` | | Begins again with the first scene and the first state. |
| `message` | anything | `Host.on(name, …)` hears it. |
| `setState` | an object | Puts its values into `Game.state`. |
| `getState` | | Asks for `state`. |
| `resize` | `{"width": 640, "height": 360}` | The size in the page. Without data, the game fills it. |
| `stop` | | Ends the game. |

What is sent before the game is loaded waits for it. A type that the game doesn't know gives an `error` that
isn't fatal. The number of the protocol goes up when old programs can't talk to new games any more.

A message that arrives from outside can hold anything. A script that uses it for something important should
check it first.
