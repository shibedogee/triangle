# The compiler for exported games

Dart publishes its compiler for playing and its language server ready-made for web pages (`src/files.ts` downloads them), but not
the one for production, `dart2js`. So `../dart2js` has it built out of Dart's source, which isn't changed. What it makes is
the same, byte for byte, as what the official one makes.

For a new version of Dart, with that version of its SDK installed:

    cd packages/dart/build
    git clone --depth 1 -b <version> https://github.com/dart-lang/sdk sdk
    dart pub get
    dart compile wasm -O2 --no-source-maps -o ../dart2js/dart2js.wasm bin/worker.dart
    dart run bin/trim.dart <SDK>/lib/_internal/dart2js_platform.dill ../dart2js/dart2js_platform.dill

- `trim.dart` takes the source text out of the file with Dart's libraries, which only messages about mistakes in these libraries need.
- As JavaScript instead of WebAssembly, the compiler stops with "A member with disambiguated name … was not found".
- Then change `VERSION`, `ADDRESS` and `SHA256` in `../src/files.ts` to the same version, and look whether `../LICENSE-DART.txt` and
  `../NOTICES-DART.txt` are still right. `npx vitest run packages/scripts` and `npx playwright test tests/dart.spec.ts` try both parts.
