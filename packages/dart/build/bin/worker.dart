/// The compiler for a web page or a worker: `await dart2js(files, '/app/main.dart', ['--minify'])`.
import 'dart:js_interop';

import 'package:dart2js_web/core.dart';

extension type Files(JSObject _) implements JSObject {
  external JSUint8Array? get(String path);
}

extension type Result._(JSObject _) implements JSObject {
  external factory Result({bool ok, String log, JSObject outputs});
}

@JS('Map')
extension type JSMap._(JSObject _) implements JSObject {
  external JSMap();
  external void set(String key, String value);
}

@JS()
external set dart2js(JSFunction value);

@JS()
external void dart2jsReady();

Future<JSObject> run(Files files, String entry, JSArray<JSString> flags) async {
  final (:ok, :log, :outputs) = await compile((path) => files.get(path)?.toDart, entry, [for (final flag in flags.toDart) flag.toDart]);
  final map = JSMap();
  outputs.forEach((name, text) => map.set(name, text));
  return Result(ok: ok, log: log, outputs: map);
}

void main() {
  dart2js = ((Files files, String entry, JSArray<JSString> flags) => run(files, entry, flags).toJS).toJS;
  dart2jsReady();
}
