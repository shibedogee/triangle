/// Dart's production compiler, dart2js, as a function: files in, JavaScript out.
import 'dart:async';
import 'dart:typed_data';

import 'package:compiler/compiler_api.dart' as api;
import 'package:compiler/src/diagnostics/messages.dart' show Message;
import 'package:compiler/src/io/source_file.dart' show Binary, Utf8BytesSourceFile;
import 'package:compiler/src/options.dart' show CompilerOptions;

typedef Read = Uint8List? Function(String path);
typedef Compiled = ({bool ok, String log, Map<String, String> outputs});

class Input implements api.CompilerInput {
  Input(this.files);
  final Read files;

  @override
  Future<api.Input<Uint8List>> readFromUri(Uri uri, {api.InputKind inputKind = api.InputKind.utf8}) async {
    final bytes = files(uri.path);
    if (bytes == null) throw Exception('No file $uri');
    return switch (inputKind) {
      api.InputKind.utf8 => Utf8BytesSourceFile(uri, bytes),
      api.InputKind.binary => Binary(uri, bytes),
    };
  }

  @override
  void registerUtf8ContentsForDiagnostics(Uri uri, Uint8List source) {}
}

class Sink implements api.OutputSink {
  Sink(this.done);
  final void Function(String) done;
  final buffer = StringBuffer();
  @override
  void add(String text) => buffer.write(text);
  @override
  void close() => done(buffer.toString());
}

class Nowhere implements api.BinaryOutputSink {
  @override
  void add(List<int> buffer, [int start = 0, int? end]) {}
  @override
  void close() {}
}

class Output implements api.CompilerOutput {
  final outputs = <String, String>{};
  @override
  api.OutputSink createOutputSink(String name, String extension, api.OutputType type) =>
      Sink((text) => outputs['$name.$extension'] = text);
  @override
  api.BinaryOutputSink createBinarySink(Uri uri) => Nowhere();
}

class Diagnostics implements api.CompilerDiagnostics {
  final log = StringBuffer();
  @override
  void report(Message? code, Uri? uri, int? begin, int? end, String text, api.Diagnostic kind) {
    if (kind == api.Diagnostic.verboseInfo) return;
    log.writeln('${kind.name} $uri $begin $end: $text');
  }
}

Future<Compiled> compile(Read files, String entry, List<String> flags) async {
  final options = CompilerOptions.parse(
    [
      '--entry-uri=file://$entry',
      '--out=file:///out.js',
      ...flags,
    ],
    platformBinaries: Uri.parse('file:///platform/'),
    librariesSpecificationUri: Uri.parse('file:///libraries.json'),
  )
    ..packageConfig = Uri.parse('file:///package_config.json')
    ..environment = <String, String>{}
    ..optimizationLevel = 2;
  options.setResolvedOutputUri();
  final output = Output();
  final diagnostics = Diagnostics();
  var ok = false;
  try {
    ok = (await api.compile(options, Input(files), diagnostics, output)).isSuccess;
  } catch (error, stack) {
    diagnostics.log.writeln('$error\n$stack');
  }
  return (ok: ok, log: diagnostics.log.toString(), outputs: output.outputs);
}

