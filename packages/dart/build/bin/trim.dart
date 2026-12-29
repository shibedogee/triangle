/// Takes the source text out of the platform file, which only error messages inside Dart's own libraries need.
import 'dart:io';
import 'dart:typed_data';
import 'package:kernel/kernel.dart';
void main(List<String> args) async {
  final component = loadComponentFromBinary(args[0]);
  component.uriToSource.updateAll((uri, source) => Source(source.lineStarts, Uint8List(0), source.importUri, source.fileUri));
  await writeComponentToBinary(component, args[1]);
}
