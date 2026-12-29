# triangle-host

Runs an exported Triangle game in a native window, from any language that can call C. It opens the web view
that the system has, serves the files of the game and passes messages, so a program doesn't carry a
browser: on Linux the library has 130 KB. `docs/embedding.md` explains how to use it, and the way
without any native code.

| Folder | What is in it |
|---|---|
| `include/triangle_host.h` | All functions, with comments. C17, and any C++. |
| `src` | The library. C17, except for `window.cc`, which calls webview and is C++20. |
| `go` | The package for Go. It builds the same sources, so nothing else has to be installed. |
| `examples` | Small programs in C, Go and Python. `browser_host.py` needs no native code. |
| `third_party/webview` | webview, unmodified. |

## C and others

    cmake -B build && cmake --build build && cmake --install build

| System | Needs |
|---|---|
| Linux | `libgtk-3-dev` and `libwebkit2gtk-4.1-dev`. For GTK 4: `libwebkitgtk-6.0-dev` and `-DTRIANGLE_HOST_GTK=4` |
| Windows | Visual Studio or MinGW. CMake downloads the header of WebView2. |
| macOS | Xcode's command line tools |

`-DBUILD_SHARED_LIBS=OFF` makes a static library. A program that uses that one needs
`TRIANGLE_HOST_STATIC` defined, which CMake does by itself for `triangle::triangle-host`. If a compiler has
no C++20, `-DTRIANGLE_HOST_CXX_STANDARD=11` works too.

## Go

In the `go.mod` of your program:

    require triangle-host v0.0.0
    replace triangle-host => <path to triangle>/packages/host

Then `import triangle "triangle-host/go"`. It needs cgo and what the table above says for your system, but
not CMake. For Windows, run `go run triangle-host/go/webview2` once, which gets the header of WebView2.
A program for Windows opens a console beside its window, which shows what it prints. To leave the console out:
`go build -ldflags "-H windowsgui"`. In C with MinGW it is `-mwindows`.
`go run ./examples/go <folder>` shows a game.

## Tests

`npm run test:host` in the root builds the library and tests it, with `games/hosted` in a window. It also
tests the package for Go if Go is installed. Without a screen it needs `xvfb-run`.

## License

MIT-0. A program with this library in it has to come with `THIRD-PARTY-NOTICES.txt`, for webview (MIT) and,
on Windows, the header of WebView2 (BSD-3-Clause).
