/// What ties Dart objects to those of the engine, and turns values into what the other side can use. Scripts don't see
/// any of this. What the engine's side does is in `packages/scripts/src/dart/runtime.ts`.
library;

import 'dart:async';
import 'dart:collection';
import 'dart:js_interop';
import 'dart:js_interop_unsafe';
import 'dart:typed_data';

import '../incline.dart';

// The engine's side

extension type _Host._(JSObject _) implements JSObject {
  /// Everything that Incline has for the other languages.
  external JSObject get incline;

  /// Says what a class can do that other languages can use or extend.
  external void script(String key, JSObject table);

  /// Says that nodes of this class of the engine, or of this one of a script in another language, get a Dart object of their own class.
  external void known(String key, JSFunction? type);

  /// Makes a node for a Dart object, of the class that belongs to the key.
  external JSObject make(String key, ExternalDartReference<Scripted> object, String? name);

  /// Remembers which Dart object belongs to a node.
  external void hold(JSObject node, ExternalDartReference<Scripted> object);

  /// The Dart object of a node, if it has one.
  external ExternalDartReference<Scripted>? objectOf(JSObject node);

  /// The key of the class of a node, or of the nearest one that is known.
  external String kindOf(JSObject node);

  /// The class that belongs to a key.
  external JSFunction? classOf(String key);

  /// Calls a method as the class has it that the Dart classes extend.
  external JSAny? inherited(JSObject node, String name, JSArray<JSAny?> values);
  external JSAny? inheritedValue(JSObject node, String name);

  external bool isNode(JSAny value);
  external bool isPlain(JSAny value);
  external bool isSignal(JSAny value);

  /// Hides a Dart object that JavaScript can only pass on.
  external JSObject box(ExternalDartReference<Object> object, String text);
  external ExternalDartReference<Object>? boxed(JSAny value);
}

late _Host _host;

/// Comes before everything else in the program. The page has put the engine's side there, for this program only.
void begin() {
  _host = globalContext['triangleDart'] as _Host;
  nodeTypes();
}

/// Everything that Incline has for the other languages.
JSObject get engine => _host.incline;

/// An error in the use of the engine. Its text is all that there is to say.
final class InclineError extends Error {
  InclineError(this.message);
  final String message;
  @override
  String toString() => message;
}

// Nodes

/// The class and the node of the Dart object that is being made for a node that is there already. The class tells it
/// apart from others that are made while the fields get their first values.
(Type, JSObject)? _next;

/// What has a node of the engine. A class of the engine can't be extended itself, since Dart has its own kind of classes.
abstract class Scripted {
  Scripted([String? name]) {
    final next = _next;
    if (next != null && next.$1 == runtimeType) {
      _next = null;
      js = next.$2;
    } else {
      final key = _keys[runtimeType];
      if (key == null) throw InclineError('The engine doesn\'t know the class ${called(runtimeType)}. Write it at the top of a file of its own');
      js = _host.make(key, toExternalReference, name);
    }
    _host.hold(js, toExternalReference);
  }

  /// The engine's own object, for `dart:js_interop`.
  late final JSObject js;

  /// Does what the class does that a script extends, if that is in another language or the engine's own.
  JSAny? inherited(String name, [JSAny? value]) => _host.inherited(js, name, [?value].toJS);
}

// Members of a class in another language that scripts in Dart extend

T above<T>(Scripted it, String name) => fromJS<T>(_host.inheritedValue(it.js, name), name);
T callAbove<T>(Scripted it, String name, List<Object?> values) => fromJS<T>(_host.inherited(it.js, name, [for (final each in values) toAny(each)].toJS), name);

// Members that a class in another language may have replaced

JSObject raw(JSObject it, String name) => it[name] as JSObject;
T read<T>(JSObject it, String name) => fromJS<T>(it[name], name);
void write(JSObject it, String name, Object? value) => it[name] = toAny(value);
T run<T>(JSObject it, String name, List<Object?> values) => fromJS<T>(it.callMethodVarArgs(name.toJS, [for (final each in _given(values)) toAny(each)]), name);

/// The name of a type as the script has it. In exported games the compiler has shortened it.
String called(Type type) => '$type'.replaceAllMapped(RegExp(r'minified:\w+'), (it) {
  for (final MapEntry(:key, :value) in _keys.entries) if ('$key' == it[0]) return value.split('#').last;
  return 'different type';
});

final _keys = <Type, String>{};
final _makers = <String, (Type, Scripted Function())>{};

/// A class of the engine, or of a script in another language. `type` finds that one.
void known<T extends SceneNode>(String key, T Function() make, [JSFunction? Function()? type]) {
  _keys[T] = key;
  _makers[key] = (T, make);
  _kinds.add(_Kind<T>());
  _host.known(key, type?.toJS);
}

/// The Dart object for a node of the engine.
T wrap<T extends SceneNode>(JSObject node) {
  final object = _objectFor(node);
  if (object is T) return object;
  throw InclineError('"${object.name}" is a ${called(object.runtimeType)}, not a ${called(T)}');
}

SceneNode _objectFor(JSObject node) {
  final known = _host.objectOf(node);
  if (known != null) return known.toDartObject as SceneNode;
  final (type, make) = _makers[_host.kindOf(node)]!;
  _next = (type, node);
  return make() as SceneNode;
}

T? findIn<T extends SceneNode>(JSObject from, String nameOrPath) => switch (from.callMethod<JSObject?>('find'.toJS, nameOrPath.toJS)) {
  null => null,
  final it => wrap<T>(it),
};

List<T> findAllIn<T extends SceneNode>(JSObject from, String? tag, String? component) {
  final filter = JSObject();
  if (tag != null) filter['tag'] = tag.toJS;
  if (component != null) filter['component'] = component.toJS;
  if (_keys[T] case final key?) filter['script'] = _host.classOf(key);
  final found = from.callMethod<JSArray<JSObject>>('findAll'.toJS, filter).toDart;
  return [
    for (final node in found)
      if (_objectFor(node) case final T it) it,
  ];
}

/// An object of the engine that a Dart class stands for.
abstract class Given {
  Given(this.js);

  /// The engine's own object, for `dart:js_interop`.
  final JSObject js;
}

// What the build writes down about each class of a script

/// Tells the engine about a class. `make` is null if it can't be made without anything, and `extended` makes one for a
/// class in another language that extends it.
void script<T extends SceneNode>(String key, T Function()? make, void Function(Members<T>) members, {(Type, Overridden Function())? extended}) {
  _keys[T] = key;
  _kinds.add(_Kind<T>());
  final table = JSObject();
  if (make != null) {
    _makers[key] = (T, make);
    table['make'] = ((JSObject node) {
      _next = (T, node);
      make();
      _next = null;
    }).toJS;
  }
  if (extended case (final type, final extend)?) {
    _keys[type] = key;
    table['extend'] = ((JSObject node) {
      _next = (type, node);
      final own = OwnMembers();
      extend().own$(own);
      _next = null;
      return own._table;
    }).toJS;
  }
  final all = Members<T>(called(T));
  members(all);
  table['get'] = all._get;
  table['set'] = all._set;
  table['call'] = all._call;
  _host.script(key, table);
}

Type _typed<T>() => T;

/// A Dart class whose members go through the engine's object, because a class in another language extends it.
abstract interface class Overridden {
  /// Lists the members as the Dart class itself has them.
  void own$(OwnMembers members);
}

/// Members of a class, for the other languages.
final class Members<T extends SceneNode> {
  Members(this._name);
  final String _name;
  final _get = JSObject(), _set = JSObject(), _call = JSObject();

  void field<V>(String name, V Function(T it) read, void Function(T it, V value) write) {
    getter(name, read);
    _set[name] = ((ExternalDartReference<Scripted> it, JSAny? value) => write(it.toDartObject as T, fromJS<V>(value, '$_name.$name'))).toJS;
  }

  void getter<V>(String name, V Function(T it) read) => _get[name] = ((ExternalDartReference<Scripted> it) => toAny(read(it.toDartObject as T))).toJS;

  void setter<V>(String name, void Function(T it, V value) write) =>
      _set[name] = ((ExternalDartReference<Scripted> it, JSAny? value) => write(it.toDartObject as T, fromJS<V>(value, '$_name.$name'))).toJS;

  void method(String name, dynamic Function(T it, Values$ values) call) =>
      _call[name] = ((ExternalDartReference<Scripted> it, JSArray<JSAny?> values) => toAny(call(it.toDartObject as T, Values$('$_name.$name', values.toDart)))).toJS;
}

/// The same for one object whose class is extended in another language.
final class OwnMembers {
  final _table = JSObject(), _get = JSObject(), _set = JSObject(), _call = JSObject();
  OwnMembers() {
    _table['get'] = _get;
    _table['set'] = _set;
    _table['call'] = _call;
  }

  void field<V>(String name, V Function() read, void Function(V value) write) {
    getter(name, read);
    _set[name] = ((JSAny? value) => write(fromJS<V>(value, name))).toJS;
  }

  void getter<V>(String name, V Function() read) => _get[name] = (() => toAny(read())).toJS;

  void setter<V>(String name, void Function(V value) write) => _set[name] = ((JSAny? value) => write(fromJS<V>(value, name))).toJS;

  void method(String name, dynamic Function(Values$ values) call) => _call[name] = ((JSArray<JSAny?> values) => toAny(call(Values$(name, values.toDart)))).toJS;
}

/// What a method was called with from another language.
final class Values$ {
  Values$(this._name, this._values);
  final String _name;
  final List<JSAny?> _values;
  int get length => _values.length;
  V at<V>(int index) => fromJS<V>(index < _values.length ? _values[index] : null, _name);
}

/// Stands for what a call has left out.
final class Missing {
  const Missing();
}

const missing = Missing();
List<Object?> _given(List<Object?> values) => values.takeWhile((each) => each is! Missing).toList();

/// Leaves out what a call hasn't given at its end, so that the other language takes its own value.
List<Object?> optional(int needed, List<Object?> values) {
  var length = values.length;
  while (length > needed && values[length - 1] == null) length--;
  return values.sublist(0, length);
}

/// A file with a script in another language.
final class Module {
  const Module(this._path);
  final String _path;
  JSObject get _module => (_host['modules'] as JSObject)[_path] as JSObject;

  T read<T>(String name) => fromJS<T>(_module[name], name);
  T call<T>(String name, List<Object?> values) => fromJS<T>(_module.callMethodVarArgs(name.toJS, [for (final each in values) toAny(each)]), name);
  JSObject make(String name, List<Object?> values) => (_module[name] as JSFunction).callAsConstructorVarArgs([for (final each in values) toAny(each)]);

  /// One of its classes. The file may not be there yet.
  JSFunction? type(String name) => switch ((_host['modules'] as JSObject)[_path]) {
    null => null,
    final JSObject it => it[name] as JSFunction?,
    _ => null,
  };
}

// Values

/// Names of an `enum`, which are texts in the other languages.
void enumeration<E extends Enum>(List<E> values) {
  if (_enums.contains(values)) return;
  _enums.add(values);
  _kinds.add(_Kind<E>());
}

final _enums = <List<Enum>>[];

/// The types that lists and maps can hold, the general ones first.
final _kinds = <_Kind<dynamic>>[
  const _Kind<Object?>(),
  const _Kind<Object>(),
  const _Kind<num?>(),
  const _Kind<num>(),
  const _Kind<double>(),
  const _Kind<int>(),
  const _Kind<String?>(),
  const _Kind<String>(),
  const _Kind<bool>(), //
  const _Kind<JSObject>(), const _Kind<List<double>>(), const _Kind<List<int>>(), const _Kind<Map<String, dynamic>>(),
];

final class _Kind<E> {
  const _Kind();

  bool isExactly(Type type) => [_typed<List<E>>(), _typed<List<E>?>(), _typed<Set<E>>(), _typed<Map<String, E>>()].contains(type);

  /// The value as a list, set or map, if `T` is one of these.
  T? collection<T>(JSAny value) {
    if (value.isA<JSArray>()) {
      if (<E>[] is T) return [for (final each in (value as JSArray<JSAny?>).toDart) fromJS<E>(each)] as T;
      if (<E>{} is T) return {for (final each in (value as JSArray<JSAny?>).toDart) fromJS<E>(each)} as T;
    } else if (<String, E>{} is T && _host.isPlain(value)) {
      return {for (final name in _namesOf(value as JSObject)) name: fromJS<E>(value[name])} as T;
    }
    return null;
  }
}

/// A value of the engine or another language as what a script wants to have. `at` says whose it is, for the error.
T fromJS<T>(JSAny? value, [String? at]) {
  if (value == null) {
    if (null is T) return null as T;
    if (Future<void>.value() case final T it) return it;
    throw InclineError('${_at(at)}nothing was given, but it has to be a ${called(T)}');
  }
  // Numbers, texts and so on are the same in both.
  final Object? plain = fromAny(value);
  if (plain is T) return plain;
  if (value.isA<JSString>()) {
    for (final values in _enums) {
      if (values.first is! T) continue;
      for (final each in values) if (each.name == plain) return each as T;
      throw InclineError('${_at(at)}"$plain" isn\'t one of ${values.map((each) => '"${each.name}"').join(', ')}');
    }
  }
  if (value is T) return value as T;
  for (final kind in _kinds)
    if (kind.isExactly(T)) return kind.collection<T>(value) ?? (throw InclineError('${_at(at)}${_describe(plain)} was given, but it has to be a ${called(T)}'));
  for (final kind in _kinds) if (kind.collection<T>(value) case final it?) return it;
  if (Future<dynamic>.value(plain) case final T it when plain is! Future) return it;
  if (plain is Future) {
    if (plain.then<void>((_) {}) case final T it) return it;
    if (plain.then<double>((it) => it as double) case final T it) return it;
    if (plain.then<String>((it) => it as String) case final T it) return it;
    if (plain.then<bool>((it) => it as bool) case final T it) return it;
  }
  throw InclineError('${_at(at)}${_describe(plain)} was given, but it has to be a ${called(T)}');
}

String _at(String? at) => at == null ? '' : '$at: ';
String _describe(Object? value) => switch (value) {
  String() => 'the text "$value"',
  num() => 'the number $value',
  bool() => '$value',
  List() => 'a list',
  Map() => 'an object',
  Function() => 'a function',
  SceneNode() => 'the node $value',
  _ => '$value',
};

/// The same where the type isn't known: numbers, texts, `bool`s, `List<dynamic>`, `Map<String, dynamic>`, nodes and functions.
/// Lists and maps are the engine's own, so changing them changes those.
dynamic fromAny(JSAny? value) {
  if (value == null) return null;
  final Object it = value;
  if (it is num || it is String || it is bool) return it;
  if (value.isA<JSArray>()) return ValueList(value as JSArray<JSAny?>);
  if (value.isA<JSFunction>()) return callable(value as JSFunction);
  if (_host.isNode(value)) return _objectFor(value as JSObject);
  if (_host.isPlain(value)) return Values(value as JSObject);
  if (_host.boxed(value) case final object?) return object.toDartObject;
  if (value.isA<JSPromise>()) return (value as JSPromise).toDart.then<dynamic>(fromAny);
  if (_host.isSignal(value)) return Signal<dynamic>.of(value as JSObject);
  return value;
}

/// Anything of a script as what the engine and the other languages can use. They can only pass on a Dart object that has no counterpart there.
JSAny? toAny(Object? value) => switch (value) {
  null => null,
  num() => value.toJS,
  String() => value.toJS,
  bool() => value.toJS,
  Scripted() => value.js,
  Given() => value.js,
  Values() => value.js,
  ValueList() => value.js,
  Tags() => value.js,
  LoopMode() => value.js,
  Enum() => value.name.toJS,
  Map() => toObject({for (final MapEntry(:key, :value) in value.entries) '$key': toAny(value)}),
  // A list is an object of JavaScript too, but what it holds may not be.
  TypedData() => value as JSObject,
  Iterable() => [for (final each in value) toAny(each)].toJS,
  JSObject() => value,
  Function() => _function(value),
  (final num x, final num y) => toPair((x, y)),
  Future() => value.then(toAny).toJS,
  _ => _host.box(value.toExternalReference, '$value'),
};

JSObject toObject(Map<String, JSAny?> values) {
  final it = JSObject();
  values.forEach((name, value) => it[name] = value);
  return it;
}

/// An object with the numbers that are given.
JSObject numbers(Map<String, num?> values) => toObject({
  for (final MapEntry(:key, :value) in values.entries)
    if (value != null) key: value.toJS,
});

JSArray<JSString> texts(List<String> values) => [for (final each in values) each.toJS].toJS;

/// For the console, which shows a Dart object by its text.
JSAny? shown(Object? value) => switch (toAny(value)) {
  null => null,
  final it => _host.boxed(it) == null ? it : '$value'.toJS,
};

/// Makes an object of a class of the engine.
JSObject make(String type, [JSAny? first, JSAny? second, JSAny? third]) => (engine[type] as JSFunction).callAsConstructorVarArgs([?first, ?second, ?third]);

/// The things of a list of the engine, or of something else that can be gone through.
List<T> listOf<T extends JSAny>(JSAny? items) => ((globalContext['Array'] as JSObject).callMethod<JSArray<T>>('from'.toJS, items)).toDart;

/// One thing, or a list of them.
List<T> listed<T extends JSAny>(JSAny value) => value.isA<JSArray>() ? (value as JSArray<T>).toDart : [value as T];

/// A function of the engine or of another language. Up to four values can be given to it.
dynamic Function([dynamic, dynamic, dynamic, dynamic]) callable(JSFunction function) =>
    ([a = missing, b = missing, c = missing, d = missing]) => fromAny(
      function.callMethodVarArgs('call'.toJS, [
        null,
        for (final each in _given([a, b, c, d])) toAny(each),
      ]),
    );

JSFunction _function(Function function) {
  bool takes(int count) => switch (count) {
    0 => function is Function(),
    1 => function is Function(Never),
    2 => function is Function(Never, Never),
    3 => function is Function(Never, Never, Never),
    _ => function is Function(Never, Never, Never, Never),
  };
  var most = 4;
  while (most > 0 && !takes(most)) most--;
  final dynamic it = function;
  return (([JSAny? a, JSAny? b, JSAny? c, JSAny? d]) {
    final values = [a, b, c, d];
    var count = most;
    while (count > 0 && values[count - 1] == null && takes(count - 1)) count--;
    return toAny(switch (count) {
      0 => it(),
      1 => it(fromAny(a)),
      2 => it(fromAny(a), fromAny(b)),
      3 => it(fromAny(a), fromAny(b), fromAny(c)),
      _ => it(fromAny(a), fromAny(b), fromAny(c), fromAny(d)),
    });
  }).toJS;
}

JSArray<JSNumber> toNumbers(List<num> values) => [for (final each in values) each.toJS].toJS;
List<double> fromRamp(JSAny value) => [for (final each in listed<JSNumber>(value)) each.toDartDouble];
JSArray<JSNumber> toPair((num, num) pair) => [pair.$1.toJS, pair.$2.toJS].toJS;
(double, double) fromPair(JSArray<JSNumber> pair) => (pair[0].toDartDouble, pair[1].toDartDouble);
(double, double) fromSpread(JSAny value) => value.isA<JSArray>() ? fromPair(value as JSArray<JSNumber>) : ((value as JSNumber).toDartDouble, value.toDartDouble);
DateTime fromDate(JSObject date) => DateTime.fromMillisecondsSinceEpoch(date.callMethod<JSNumber>('getTime'.toJS).toDartInt);
JSObject toDate(DateTime date) => (globalContext['Date'] as JSFunction).callAsConstructor(date.millisecondsSinceEpoch.toJS);

List<String> _namesOf(JSObject object) => [
  for (final each in (globalContext['Object'] as JSObject).callMethod<JSArray<JSString>>('keys'.toJS, object).toDart) each.toDart,
];

/// An object of the engine as a map.
final class Values extends MapBase<String, dynamic> {
  Values(this.js);
  final JSObject js;

  @override
  dynamic operator [](Object? key) => key is String && js.has(key) ? fromAny(js[key]) : null;
  @override
  void operator []=(String key, Object? value) => js[key] = toAny(value);
  @override
  Iterable<String> get keys => _namesOf(js);
  @override
  bool containsKey(Object? key) => key is String && js.has(key);
  @override
  dynamic remove(Object? key) {
    final value = this[key];
    if (key is String) js.delete(key.toJS);
    return value;
  }

  @override
  void clear() => keys.forEach(remove);
}

/// A list of the engine.
final class ValueList extends ListBase<dynamic> {
  ValueList(this.js);
  final JSArray<JSAny?> js;

  @override
  int get length => js.length;
  @override
  set length(int value) => js.length = value;
  @override
  dynamic operator [](int index) => index < 0 || index >= js.length ? throw RangeError.index(index, this) : fromAny(js[index]);
  @override
  void operator []=(int index, Object? value) => js[index] = toAny(value);
  @override
  void add(Object? element) => js[js.length] = toAny(element);
}

/// The tags of a node, or another set of texts of the engine.
final class Tags extends SetBase<String> {
  Tags(this.js);
  final JSObject js;

  bool _ask(String method, Object? value) => value is String && js.callMethod<JSAny?>(method.toJS, value.toJS).dartify() != false;
  Iterable<String> get _all => [for (final each in listOf<JSString>(js)) each.toDart];

  @override
  bool add(String value) => !contains(value) && _ask('add', value);
  @override
  bool contains(Object? element) => _ask('has', element);
  @override
  bool remove(Object? value) => _ask('delete', value);
  @override
  String? lookup(Object? element) => contains(element) ? element as String : null;
  @override
  Iterator<String> get iterator => _all.iterator;
  @override
  int get length => (js['size'] as JSNumber).toDartInt;
  @override
  Set<String> toSet() => {..._all};
}
