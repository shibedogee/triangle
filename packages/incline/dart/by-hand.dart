// The parts of Incline for Dart that are written by hand. `make-dart.ts` puts them into `lib/incline.dart`: the text
// after a line that begins with "//#" takes the place of what has that name. `Owner+` adds to it, `Name?` is a comment,
// and an empty piece leaves something out. A comment on top replaces that of `types`.

//# *
/// Says that the scene file can set a field of a script, and that the inspector shows it:
///
///     @expose double speed = 6.9;
///     @Expose(min: 0, max: 30, unit: 'N s') double jumpForce = 15;
///
/// Everything given to it has to be written out, since the editor reads it without running the script.
class Expose {
  /// - [label]: Shown instead of the field's name.
  /// - [tooltip]: Explains the field when the mouse rests on it. Without it, a comment above the field that begins with `///` or `/**` does.
  /// - [group]: Fields with the same group are shown together under this heading.
  /// - [unit]: Shown after the number, such as `m/s`.
  /// - [min]: The smallest number that can be entered.
  /// - [max]: The largest number. With [min] it makes the field a slider.
  /// - [step]: How much one click or drag changes the number.
  /// - [choices]: Offers only these values, as a list to choose from.
  /// - [type]: What the field holds, where its first value doesn't show it.
  const Expose({this.label, this.tooltip, this.group, this.unit, this.min, this.max, this.step, this.choices, this.type});

  /// Shown instead of the field's name.
  final String? label;

  /// Explains the field when the mouse rests on it.
  final String? tooltip;

  /// Fields with the same group are shown together under this heading.
  final String? group;

  /// Shown after the number, such as `m/s`.
  final String? unit;

  /// The smallest number that can be entered.
  final num? min;

  /// The largest number. With [min] it makes the field a slider.
  final num? max;

  /// How much one click or drag changes the number.
  final num? step;

  /// Offers only these values, as a list to choose from.
  final List<Object>? choices;

  /// What the field holds, where its first value doesn't show it.
  final ExposeType? type;
}

/// Says that the scene file can set a field of a script, and that the inspector shows it. `@Expose(…)` has settings.
const expose = Expose();

/// What a field holds, where its first value doesn't show it. [node] and the kinds of files start out as null, so
/// their type needs a `?`. [angle] is edited in degrees and stored in radians.
///
/// A field whose type is a class of nodes, such as `Node2D?`, needs no [node]. It holds the node itself, from `onReady` on.
/// With [node], a `String?` gets the name that the scene file has.
enum ExposeType { node, prefab, scene, texture, sound, font, animation, shader, color, angle, point, multiline }

/// A part that a node can have, by its name.
enum ComponentName { sprite, text, drawing, animator, timeline, body, mover, camera, audio, particles, trail, tilemap, parallax, light, occluder, path, follower, pointer, navmesh, agent }

/// What a part of a node is made from, such as `SpriteDef` for a `Sprite`. `node.addComponent` takes one.
abstract class PartDef<Part extends JSObject> extends Given {
  /// Scripts make one of the classes that extend this.
  PartDef(this.component, super.js);

  /// Which part it makes.
  final ComponentName component;
}

/// Whether something starts over at its end.
enum LoopMode {
  /// It ends.
  once,

  /// It starts over.
  loop,

  /// It goes back, and then starts over.
  pingPong;

  /// As the engine has it.
  JSAny get js => switch (this) { once => false.toJS, loop => true.toJS, pingPong => 'pingPong'.toJS };

  /// From what the engine has.
  static LoopMode of(JSAny value) => value.isA<JSString>() ? pingPong : (value as JSBoolean).toDart ? loop : once;
}

//# expose

//# Vec2
extension type Vec2._(JSObject _) implements JSObject {
  /// Makes a point.
  factory Vec2(num x, num y) => _vec2.of(x, y);

  /// To the right.
  external double get x;
  external set x(num value);

  /// Down.
  external double get y;
  external set y(num value);

  /// The sum, as a new point.
  Vec2 operator +(Vec2 other) => Vec2(x + other.x, y + other.y);

  /// The way from [other] to this point.
  Vec2 operator -(Vec2 other) => Vec2(x - other.x, y - other.y);

  /// A vector [factor] times as long.
  Vec2 operator *(num factor) => Vec2(x * factor, y * factor);

  /// The opposite direction.
  Vec2 operator -() => Vec2(-x, -y);

//# STATICS
}

//# Rect
extension type Rect._(JSObject _) implements JSObject {
  /// Makes a rectangle from its top left corner.
  factory Rect(num x, num y, num width, num height) => _rect.of(x, y, width, height);

  /// Left edge.
  external double get x;

  /// Top edge.
  external double get y;

  /// From left to right.
  external double get width;

  /// From top to bottom.
  external double get height;

//# STATICS
}

//# LivePoint.constructor

//# Easing
abstract final class Easing {
EASINGS
}

double _ease(String name, num t) => (engine['Easing'] as JSObject).callMethod<JSNumber>(name.toJS, t.toJS).toDartDouble;

//# Ease
/// How a change speeds up and slows down: one of these curves, or one of your own with `Ease.of`. Where a call takes
/// an `Ease`, a dot is enough: `ease: .backOut`. As functions the curves are in `Easing`.
extension type const Ease._(JSAny _) implements JSAny {
  /// A curve of your own. It takes and returns 0 to 1.
  Ease.of(double Function(double t) curve) : this._(curve.toJS);

  /// Waits, and then changes at once. Only for the keys of a timeline.
  static Ease get hold => Ease._('hold'.toJS);

EASES
}

//# TempoChange
extension type TempoChange._(JSObject _) implements JSObject {
  /// Begins at a beat, or at a time in seconds. One of the two has to be given.
  ///
  /// - [bpm]: Beats per minute from there on.
  /// - [beatsPerBar]: Begins a new bar there, with so many beats from then on.
  factory TempoChange({num? beat, num? time, required num bpm, int? beatsPerBar}) {
    final it = JSObject();
    if (beat != null) it['beat'] = beat.toJS;
    if (time != null) it['time'] = time.toJS;
    it['bpm'] = bpm.toJS;
    if (beatsPerBar != null) it['beatsPerBar'] = beatsPerBar.toJS;
    return TempoChange._(it);
  }
}

//# AudioEffect
/// An effect on a bus. Its settings can be changed at any time. Only those that fit its kind are there.
extension type AudioEffect._(JSObject _) implements JSObject {
  /// Whether it is heard.
  external bool get enabled;
  external set enabled(bool value);

  @JS('kind')
  external String get _kind;

  /// What it does.
  AudioEffectKind get kind => AudioEffectKind.values.byName(_kind);

  /// `lowPass` and `highPass`: hertz.
  external double get cutoff;
  external set cutoff(num value);

  /// `reverb`: how large the room is, 0 to 1.
  external double get size;
  external set size(num value);

  /// `reverb` and `delay`: how loud the effect is, 0 to 1.
  external double get mix;
  external set mix(num value);

  /// `delay`: seconds between the echoes.
  external double get time;
  external set time(num value);

  /// `delay`: how much of each echo comes back, 0 to 1.
  external double get feedback;
  external set feedback(num value);

  /// `compressor`: decibels from which on it turns the sound down.
  external double get threshold;
  external set threshold(num value);

  /// `compressor`: how much it turns the sound down.
  external double get ratio;
  external set ratio(num value);

  /// `limiter`: the most decibels that get through.
  external double get ceiling;
  external set ceiling(num value);
}

//# Bus.addEffect
  /// Adds an effect after those that the bus has. What isn't given gets its usual value.
  AudioEffect addEffect(AudioEffectKind kind, {num? cutoff, num? size, num? mix, num? time, num? feedback, num? threshold, num? ratio, num? ceiling}) =>
      _addEffect(kind.name, numbers({'cutoff': cutoff, 'size': size, 'mix': mix, 'time': time, 'feedback': feedback, 'threshold': threshold, 'ratio': ratio, 'ceiling': ceiling}));

  @JS('addEffect')
  external AudioEffect _addEffect(String kind, JSObject settings);

//# Song.timeOf
  /// Where in the song the player was at the moment of a press, which `Input.events` gives.
  double timeOf(ButtonEvent event) => _timeOf(event);

  @JS('timeOf')
  external double _timeOf(JSObject event);

//# Song.playAt
  /// Plays a sound at an exact time of the song. Ask for it 0.1 seconds ahead or more. It plays once. What it returns
  /// calls it off.
  void Function() playAt(num time, String clip, {String? bus, num? volume, num? pitch, num? pan, num? fadeIn, num? from}) {
    final it = numbers({'volume': volume, 'pitch': pitch, 'pan': pan, 'fadeIn': fadeIn, 'from': from});
    if (bus != null) it['bus'] = bus.toJS;
    return callable(_playAt(time, clip, it));
  }

  @JS('playAt')
  external JSFunction _playAt(num time, String clip, JSObject options);

//# Effect.constructor

//# EffectList
extension type EffectList._(JSObject _) implements JSObject {
  @JS('add')
  external void _add(Effect effect);

  /// Adds one after the others, and returns it.
  E add<E extends Effect>(E effect) {
    _add(effect);
    return effect;
  }

  /// Takes one away.
  external void remove(Effect effect);

  /// Takes all away.
  external void clear();

  /// A copy of the list.
  List<Effect> get all => listOf<Effect>(this);
}

//# ShaderEffect
/// A shader of the project, as an effect:
///
///     final fade = effects.add(ShaderEffect('shaders/fade.wgsl', {'strength': 0.5}));
///     fade.set('strength', 1);
///
/// A setting of the shader is a number, a list of numbers or a `Texture`. The script guide says how to write one.
extension type ShaderEffect._(JSObject _) implements Effect, JSObject {
  /// Makes one with values for the shader's settings. The others get what the shader says.
  factory ShaderEffect(String shader, [Map<String, Object> values = const {}]) => ShaderEffect._(make('ShaderEffect', shader.toJS, toAny(values)));

  @JS('set')
  external void _set(String name, JSAny? value);
  @JS('get')
  external JSAny _get(String name);

  /// Changes a setting.
  void set(String name, Object value) => _set(name, toAny(value));

  /// What a setting is now.
  dynamic get(String name) => fromAny(_get(name));
}

//# Signal
/// Something that others can listen to, for a class of your own:
///
///     final died = Signal<int>();
///     // … died.emit(score);
///     // elsewhere: player.died.on((score) { … });
///
/// For one without a value, write `Signal<void>()`, `emit(null)` and `on((_) { … })`.
final class Signal<T> extends Given {
  /// Makes one that nobody listens to yet.
  Signal() : this.of(make('Signal'));

  /// One that the engine has made.
  Signal.of(super.js);

  /// Calls the function each time. What it returns ends that. A node ends it with itself by `own(…)`.
  void Function() on(void Function(T value) listener) => callable(js.callMethod<JSFunction>('on'.toJS, ((JSAny? value) => listener(fromJS<T>(value))).toJS));

  /// Calls the function the next time only.
  void Function() once(void Function(T value) listener) => callable(js.callMethod<JSFunction>('once'.toJS, ((JSAny? value) => listener(fromJS<T>(value))).toJS));

  /// Waits for the next time: `final score = await player.died.next();`.
  Future<T> next() => js.callMethod<JSPromise>('next'.toJS).toDart.then(fromJS<T>);

  /// Calls all listeners.
  void emit(T value) => js.callMethod<JSAny?>('emit'.toJS, toAny(value));

  /// Takes all listeners away.
  void clear() => js.callMethod<JSAny?>('clear'.toJS);
}

//# Events.on
  @JS('on')
  external JSFunction _on(String name, JSFunction listener);
  @JS('once')
  external JSFunction _once(String name, JSFunction listener);
  @JS('emit')
  external void _emit(String name, [JSAny? value]);

  void Function() on(String name, void Function(dynamic value) listener) => callable(_on(name, ((JSAny? value) => listener(fromAny(value))).toJS));

//# Events.once
  void Function() once(String name, void Function(dynamic value) listener) => callable(_once(name, ((JSAny? value) => listener(fromAny(value))).toJS));

//# Events.emit
  void emit(String name, [Object? value]) => _emit(name, toAny(value));

//# Host.send
  void send(String name, [Object? data]) => _send(name, toAny(data));

  @JS('send')
  external void _send(String name, JSAny? data);

//# Game.state
  /// Values that stay from scene to scene until the game ends or starts again: `Game.state['coins'] = 3`.
  Map<String, dynamic> get state => Values(_state);

  @JS('state')
  external JSObject get _state;

//# Binding
/// One key, button or stick of an action.
extension type Binding._(JSObject _) implements JSObject {
  /// A key by its place on the keyboard, such as `Space` or `KeyW`.
  factory Binding.key(String code) => Binding._(toObject({'key': code.toJS}));

  /// A button of the mouse. 0 is the left one, 1 the middle and 2 the right one.
  factory Binding.mouse(int button) => Binding._(toObject({'mouse': button.toJS}));

  /// A button of a gamepad, by its number in the browser's standard layout.
  factory Binding.gamepadButton(int button) => Binding._(toObject({'gamepadButton': button.toJS}));

  /// A stick of a gamepad, by its number in the browser's standard layout.
  factory Binding.gamepadAxis(int axis) => Binding._(toObject({'gamepadAxis': axis.toJS}));

  /// A half of a touch screen.
  factory Binding.touch(TouchSide side) => Binding._(toObject({'touch': side.name.toJS}));

  /// The key, if it is one.
  external String? get key;

  /// The button of the mouse, if it is one.
  external int? get mouse;

  /// The button of a gamepad, if it is one.
  external int? get gamepadButton;

  /// The stick of a gamepad, if it is one.
  external int? get gamepadAxis;

  @JS('touch')
  external String? get _touch;

  /// The half of a touch screen, if it is one.
  TouchSide? get touch => switch (_touch) { null => null, final side => TouchSide.values.byName(side) };
}

/// A half of a touch screen.
enum TouchSide { left, right }

/// What an axis is bound to.
typedef AxisBindings = ({List<Binding> negative, List<Binding> positive, List<Binding> analog});

//# BindingDef

//# Input.axisBindings
  AxisBindings axisBindings(String name) {
    final found = _axisBindings(name);
    return (negative: listOf(found['negative']), positive: listOf(found['positive']), analog: listOf(found['analog']));
  }

  @JS('axisBindings')
  external JSObject _axisBindings(String name);

//# Input.bindAxis
  void bindAxis(String name, {List<Binding> negative = const [], List<Binding> positive = const [], List<Binding> analog = const []}) =>
      _bindAxis(name, toObject({'negative': negative.toJS, 'positive': positive.toJS, 'analog': analog.toJS}));

  @JS('bindAxis')
  external void _bindAxis(String name, JSObject bindings);

//# Input.events
  /// Every press and release of these buttons since the last frame, in order, with the moment in which it was done. `Input.pressed` only knows
  /// the frame. Without names, those of all buttons.
  List<ButtonEvent> events([String? a, String? b, String? c, String? d, String? e, String? f]) => eventsOf([?a, ?b, ?c, ?d, ?e, ?f]);

  /// The same for a list of names.
  List<ButtonEvent> eventsOf(List<String> names) => listOf(callMethodVarArgs('events'.toJS, [for (final name in names) name.toJS]));

//# PathPoint
/// A point of a path. `PathPoint(x, y)` alone is a corner. `before` and `after` are the handles of a curve, as seen
/// from the point: the line comes in from the direction of `before` and leaves towards `after`. The other languages call them `in` and `out`.
extension type PathPoint._(JSAny _) implements JSAny {
  /// Makes one, in meters from the node.
  factory PathPoint(num x, num y, {(num, num)? before, (num, num)? after}) {
    if (before == null && after == null) return PathPoint._(toPair((x, y)));
    final it = toObject({'at': toPair((x, y))});
    if (before != null) it['in'] = toPair(before);
    if (after != null) it['out'] = toPair(after);
    return PathPoint._(it);
  }

  /// Where it is, in meters from the node.
  (double, double) get at => fromPair(isA<JSArray>() ? this as JSArray<JSNumber> : (this as JSObject)['at'] as JSArray<JSNumber>);

  /// The handle towards the point before it.
  (double, double)? get before => _handle('in');

  /// The handle towards the point after it.
  (double, double)? get after => _handle('out');

  (double, double)? _handle(String name) => switch (isA<JSArray>() ? null : (this as JSObject)[name]) { null => null, final it => fromPair(it as JSArray<JSNumber>) };
}

//# PixelSource
/// Pixels for `Assets.createTexture`.
extension type PixelSource._(JSObject _) implements JSObject {
  /// - [data]: Red, green, blue and alpha of each pixel, 0 to 255, row by row from the top left.
  factory PixelSource({required int width, required int height, required Uint8List data}) => PixelSource._(toObject({'width': width.toJS, 'height': height.toJS, 'data': data.toJS}));
}

//# Assets.load
  Future<void> load(List<String> paths, [void Function(double progress)? onProgress]) => (onProgress == null ? _load(texts(paths)) : _load(texts(paths), onProgress.toJS)).toDart;

  @JS('load')
  external JSPromise _load(JSArray<JSString> paths, [JSFunction onProgress]);

//# Assets.json
  /// What is in a JSON file. Everything is a number, a text, a `bool`, null, a `List` or a `Map<String, dynamic>`.
  dynamic json(String path) => fromAny(_json(path));

  @JS('json')
  external JSAny? _json(String path);

//# Debug.log
  void log(Object? value, [Object? second, Object? third, Object? fourth]) => _write('log', [value, ?second, ?third, ?fourth]);

  void _write(String level, List<Object?> values) => callMethodVarArgs<JSAny?>(level.toJS, [for (final each in values) shown(each)]);

//# Debug.warn
  void warn(Object? value, [Object? second, Object? third, Object? fourth]) => _write('warn', [value, ?second, ?third, ?fourth]);

//# Debug.error
  void error(Object? value, [Object? second, Object? third, Object? fourth]) => _write('error', [value, ?second, ?third, ?fourth]);

//# Debug.assert
  /// Throws an error with the message if the condition is false. It is called `assert` in the other languages, which Dart
  /// has a word of its own for.
  void check(bool condition, String message) => _check(condition, message);

  @JS('assert')
  external void _check(bool condition, String message);

//# Debug.watch
  void Function() watch(String label, Object? Function() read) => callable(_watch(label, (() => shown(read())).toJS));

  @JS('watch')
  external JSFunction _watch(String label, JSFunction read);

//# Debug.measure
  T measure<T>(String label, T Function() run) {
    late T result;
    _measure(label, (() { result = run(); }).toJS);
    return result;
  }

  @JS('measure')
  external void _measure(String label, JSFunction run);

//# Graphics.screenshot
  /// Takes a picture of the game, as the bytes of a PNG file.
  Future<Uint8List> screenshot() async {
    final blob = await _screenshot().toDart;
    return (await blob.callMethod<JSPromise<JSArrayBuffer>>('arrayBuffer'.toJS).toDart).toDart.asUint8List();
  }

  @JS('screenshot')
  external JSPromise<JSObject> _screenshot();

//# Physics

//# RandomSource.pick
  T pick<T>(List<T> items) {
    if (items.isEmpty) throw StateError('Random.pick got an empty list');
    return items[whole(0, items.length - 1)];
  }

//# RandomSource.weighted
  T weighted<T>(List<T> items, List<num> weights) => items[_weighted([for (var i = 0; i < items.length; i++) i.toJS].toJS, toNumbers(weights))];

  @JS('weighted')
  external int _weighted(JSArray<JSNumber> items, JSArray<JSNumber> weights);

//# RandomSource.shuffle
  List<T> shuffle<T>(List<T> items) => [for (final at in _shuffle([for (var i = 0; i < items.length; i++) i.toJS].toJS).toDart) items[at.toDartInt]];

  @JS('shuffle')
  external JSArray<JSNumber> _shuffle(JSArray<JSNumber> items);

//# Random
final Random = RandomApi._(engine['Random'] as JSObject);

/// What [Random] can do.
extension type RandomApi._(JSObject _) implements RandomSource, JSObject {
  /// Makes a separate source, for example so that a level is always built the same.
  external RandomSource create(num seed);
}

//# Noise
extension type Noise._(JSObject _) implements JSObject {
  /// Makes a noise. The same settings always give the same values.
  ///
  /// - [seed]: Default 0.
  /// - [kind]: Default `simplex`. `cells` looks like stones or scales.
  /// - [frequency]: How many bumps there are per unit. Default 1.
  /// - [octaves]: Layers of finer and finer detail. Default 1.
  factory Noise({num? seed, NoiseKind? kind, num? frequency, int? octaves}) {
    final it = numbers({'seed': seed, 'frequency': frequency, 'octaves': octaves});
    if (kind != null) it['kind'] = kind.name.toJS;
    return Noise._(make('Noise', it));
  }

  /// The value at a point, -1 to 1.
  external double at(num x, [num y]);
}

/// What a `Noise` looks like.
enum NoiseKind { simplex, value, cells }

//# Color
/// Makes and mixes colors. A color is an `int`, `0xRRGGBB`. Transparency is a separate number wherever it is possible.
final Color = ColorApi._(engine['Color'] as JSObject);

/// What [Color] can do.
extension type ColorApi._(JSObject _) implements JSObject {
  /// Reads `#RGB`, `#RRGGBB` or a CSS name such as `tomato`.
  external int parse(String text);

  /// From red, green and blue, each 0 to 1.
  external int rgb(num red, num green, num blue);

  /// From hue, saturation and value, each 0 to 1. Hues go around: 1 is red again.
  external int hsv(num hue, num saturation, num value);

  /// The color between a and b: a at 0, b at 1.
  external int mix(int a, int b, num t);

  /// Writes a color as `#RRGGBB`.
  external String toText(int color);
}

//# Settings.get
  /// A value that `set` has kept, or [fallback] if there is none: a number, a text or a `bool`.
  T get<T extends Object>(String name, T fallback) => fromJS<T>(_get(name, toAny(fallback)));

  @JS('get')
  external JSAny _get(String name, JSAny? fallback);

//# Settings.set
  void set(String name, Object value) => _set(name, toAny(value));

  @JS('set')
  external void _set(String name, JSAny? value);

//# Save.read
  /// What is in a slot, or null if nothing is. Everything is a number, a text, a `bool`, null, a `List` or a `Map<String, dynamic>`.
  Future<dynamic> read(String slot) => _read(slot).toDart.then(fromAny);

  @JS('read')
  external JSPromise _read(String slot);

//# Save.write
  /// Saves numbers, texts, `bool`s, lists and maps of them.
  Future<void> write(String slot, Object? data) => _write(slot, toAny(data)).toDart;

  @JS('write')
  external JSPromise _write(String slot, JSAny? data);

//# Save.upgrade
  set upgrade(Object? Function(dynamic data, String fromVersion)? change) => _upgrade = change == null ? null : ((JSAny? data, String fromVersion) => toAny(change(fromAny(data), fromVersion))).toJS;

  @JS('upgrade')
  external set _upgrade(JSFunction? change);

//# StateMachine
/// Keeps track of what something is doing, such as an enemy that patrols, chases and attacks:
///
///     late final brain = StateMachine({
///       'patrol': StateDef(update: (dt) => walk(dt)),
///       'chase': StateDef(enter: (_) => Audio.play('growl.wav')),
///     }, 'patrol');
final class StateMachine extends Given {
  /// The first state begins with the first `update` or `go`.
  StateMachine(Map<String, StateDef> states, String first) : super(make('StateMachine', toObject(states), first.toJS));

  /// The state it is in.
  String get current => (js['current'] as JSString).toDart;

  /// Seconds since the state began.
  double get time => (js['time'] as JSNumber).toDartDouble;

  /// Goes to another state. Does nothing if it is in that state already.
  void go(String state) => js.callMethod<JSAny?>('go'.toJS, state.toJS);

  /// Runs the present state. Call it from `onUpdate` or `onFixedUpdate`.
  void update(num dt) => js.callMethod<JSAny?>('update'.toJS, dt.toJS);

  /// Called after each change of state.
  void Function() onChange(void Function(String state, String from) listener) => callable(js.callMethod<JSFunction>('onChange'.toJS, listener.toJS));
}

//# StateDef
extension type StateDef._(JSObject _) implements JSObject {
  /// - [enter]: Called when the state begins. `from` is the state before, or null at the start.
  /// - [update]: Called by `machine.update(dt)` while the state lasts.
  /// - [exit]: Called when the state ends.
  factory StateDef({void Function(String? from)? enter, void Function(double dt)? update, void Function(String to)? exit}) =>
      StateDef._(toObject({if (enter != null) 'enter': enter.toJS, if (update != null) 'update': update.toJS, if (exit != null) 'exit': exit.toJS}));
}

//# TweenStep
extension type TweenStep._(JSAny _) implements JSAny {
  /// Changes numbers of something smoothly, as `tween` does.
  ///
  /// - [duration]: Seconds. Default 0.3.
  /// - [delay]: Seconds to wait first. Default 0.
  /// - [ease]: Default `quadOut`.
  /// - [repeat]: How many times to do it again. `double.infinity` never ends. Default 0.
  /// - [yoyo]: Goes back on every second time. Default false.
  factory TweenStep.to(Object target, Map<String, num> to, {num? duration, num? delay, Ease? ease, num? repeat, bool? yoyo}) {
    final it = tweenOptions(duration: duration, delay: delay, ease: ease, repeat: repeat, yoyo: yoyo);
    it['target'] = toAny(target);
    it['to'] = toAny(to);
    return TweenStep._(it);
  }

  /// Waits so many seconds.
  factory TweenStep.wait(num seconds) => TweenStep._(toObject({'wait': seconds.toJS}));

  /// Calls a function.
  factory TweenStep.call(void Function() function) => TweenStep._(toObject({'call': function.toJS}));

  /// Several steps at the same time.
  factory TweenStep.together(List<TweenStep> steps) => TweenStep._(steps.toJS);
}

/// The settings of a tween, for the engine.
JSObject tweenOptions({num? duration, num? delay, Ease? ease, num? repeat, bool? yoyo}) {
  final it = numbers({'duration': duration, 'delay': delay, 'repeat': repeat});
  if (ease != null) it['ease'] = ease;
  if (yoyo != null) it['yoyo'] = yoyo.toJS;
  return it;
}

//# TweenValues

//# TweenOptions

//# Tweens.to
  /// Changes numbers of something smoothly: `Tweens.to(node.position, {'x': 5}, duration: 0.3)`.
  ///
  /// - [duration]: Seconds. Default 0.3.
  /// - [delay]: Seconds to wait first. Default 0.
  /// - [ease]: Default `quadOut`.
  /// - [repeat]: How many times to do it again. `double.infinity` never ends. Default 0.
  /// - [yoyo]: Goes back on every second time. Default false.
  Tween to(Object target, Map<String, num> values, {num? duration, num? delay, Ease? ease, num? repeat, bool? yoyo}) =>
      _to(toAny(target)!, toAny(values)!, tweenOptions(duration: duration, delay: delay, ease: ease, repeat: repeat, yoyo: yoyo));

  @JS('to')
  external Tween _to(JSAny target, JSAny values, JSObject options);

//# Tweens.sequence
  /// Does one step after the other: `Tweens.sequence([TweenStep.to(…), TweenStep.wait(1)])`. [repeat] says how many times to do it again.
  Tween sequence(List<TweenStep> steps, {num repeat = 0}) => _sequence(steps.toJS, toObject({'repeat': repeat.toJS}));

  @JS('sequence')
  external Tween _sequence(JSArray<JSAny> steps, JSObject options);

//# NodePool
/// Uses the same nodes again instead of making new ones, for things that come and go quickly, such as bullets.
/// `destroy()` on such a node gives it back to the pool.
///
/// Scripts don't have to know: `onReady` runs each time a node is taken and `onDestroy` each time it is given back.
/// Exposed fields start with their first values again. Other fields keep what they had, so set those in `onReady`.
final class NodePool<T extends SceneNode> extends Given {
  /// Makes a pool of a prefab, or of a `NodeDef`, for the present scene. It ends with the scene.
  ///
  /// - [size]: How many to make at once, before they are needed. Default 0.
  /// - [max]: The most that exist at a time. Default no limit.
  NodePool(Object what, {int? size, int? max}) : super(make('NodePool', toAny(what), numbers({'size': size, 'max': max})));

  /// A node from the pool, or null if `max` of them are in use. The settings are those of `scene.spawn`.
  T? take({SceneNode? parent, Vec2? position, num? rotation, String? name, String? layer, Map<String, Object?>? props}) =>
      switch (js.callMethod<JSObject?>('take'.toJS, spawnOptions(parent, position, rotation, name, layer, props))) { null => null, final it => wrap<T>(it) };

  /// How many are in use.
  int get used => (js['used'] as JSNumber).toDartInt;

  /// How many are waiting.
  int get free => (js['free'] as JSNumber).toDartInt;
}

/// The settings of a new node, for the engine.
JSObject spawnOptions(SceneNode? parent, Vec2? position, num? rotation, String? name, String? layer, Map<String, Object?>? props) {
  final it = JSObject();
  if (parent != null) it['parent'] = parent.js;
  if (position != null) it['position'] = position;
  if (rotation != null) it['rotation'] = rotation.toJS;
  if (name != null) it['name'] = name.toJS;
  if (layer != null) it['layer'] = layer.toJS;
  if (props != null) it['props'] = toAny(props);
  return it;
}

//# Scene.find
  /// Finds a node by its name, or by its path from the top of the scene, or returns null. `<Label>` says what is expected: a class of the
  /// user interface or that of a script. See `SceneNode.find`.
  T? find<T extends SceneNode>(String nameOrPath) => findIn<T>(this, nameOrPath);

//# Scene.findAll
  /// All nodes of the scene that fit, in the order of the scene tree. `findAll<Enemy>()` finds those with a script or of a class.
  ///
  /// - [tag]: Has this tag.
  /// - [component]: Has this part.
  List<T> findAll<T extends SceneNode>({String? tag, ComponentName? component}) => findAllIn<T>(this, tag, component?.name);

//# Scene.spawn
  /// Makes a node from a prefab or from a `NodeDef`. Its `onReady` has run when this returns, and its first `onUpdate` comes in the next frame.
  ///
  ///     scene.spawn('prefabs/Slime.prefab', position: Vec2(19, 9));
  ///
  /// Prefabs that the scene or an exposed field names are loaded with the scene. Load others with `preload` first.
  ///
  /// - [parent]: The node to put it below. Default the top of the scene.
  /// - [position]: Meters from the parent, in place of the position that the prefab gives. Not for elements of the user interface, which have `x` and `y`.
  /// - [rotation]: Radians.
  /// - [name]: Replaces the name.
  /// - [layer]: Replaces the layer.
  /// - [props]: Values for fields that the script exposes.
  T spawn<T extends SceneNode>(Object what, {SceneNode? parent, Vec2? position, num? rotation, String? name, String? layer, Map<String, Object?>? props}) =>
      wrap<T>(_spawn(toAny(what)!, spawnOptions(parent, position, rotation, name, layer, props)));

  @JS('spawn')
  external JSObject _spawn(JSAny what, JSObject options);

//# Scene.preload
  /// Loads everything that these prefabs and descriptions use.
  Future<void> preload(List<Object> what) => callMethodVarArgs<JSPromise>('preload'.toJS, [for (final each in what) toAny(each)]).toDart;

//# Transition
extension type Transition._(JSObject _) implements JSObject {
  /// - [kind]: Default `fade`. `shape` closes and opens a circle or the picture in [mask], and `pixelate` makes the pixels larger and small again.
  /// - [mask]: The picture for `shape`. The black parts change first and the white ones last.
  /// - [duration]: Seconds for all of it. Default 0.5.
  /// - [color]: The color in the middle of a fade. Default black.
  /// - [ease]: Default `linear`.
  factory Transition({TransitionKind? kind, String? mask, num? duration, int? color, Ease? ease}) {
    final it = numbers({'duration': duration, 'color': color});
    if (kind != null) it['kind'] = kind.name.toJS;
    if (mask != null) it['mask'] = mask.toJS;
    if (ease != null) it['ease'] = ease;
    return Transition._(it);
  }
}

/// How one scene turns into the next.
enum TransitionKind { none, fade, shape, pixelate }

//# Scenes.load
  /// Loads a scene and then puts it in place of the present one. The present one goes on until the new one is loaded, and stays if that fails.
  ///
  /// - [transition]: How one turns into the other: `Transition(kind: .fade)`. Default none.
  /// - [data]: Anything that the new scene needs to know. It reads `scene.data`.
  /// - [keep]: Nodes to take along into the new scene, with their fields and the nodes below them.
  Future<Scene> load(String path, {Transition? transition, Object? data, List<SceneNode>? keep}) => _load(path, _options(transition, data, keep)).toDart;

  @JS('load')
  external JSPromise<Scene> _load(String path, JSObject options);

  JSObject _options(Transition? transition, Object? data, List<SceneNode>? keep) =>
      toObject({'transition': ?transition, if (data != null) 'data': toAny(data), if (keep != null) 'keep': [for (final node in keep) node.js].toJS});

//# Scenes.reload
  /// Starts the present scene again from its file. The settings are those of [load].
  Future<Scene> reload({Transition? transition, Object? data, List<SceneNode>? keep}) => _reload(_options(transition, data, keep)).toDart;

  @JS('reload')
  external JSPromise<Scene> _reload(JSObject options);

//# SceneNode.tags
  /// Labels for finding and telling apart nodes.
  Set<String> get tags => Tags(js['tags'] as JSObject);

//# SceneNode.properties
  /// Values that the scene file gives this node, such as the fields of an entity from LDtk. Scripts can change them and
  /// add their own: `properties['isOpen'] = true`. A script that has fields of its own for the scene uses `@expose`.
  Map<String, dynamic> get properties => Values(js['properties'] as JSObject);

//# SceneNode.tween
  /// Changes numbers smoothly: `tween(position, {'x': 5}, duration: 0.3)`, or `tween(this, {'opacity': 0})` for what every node has.
  ///
  /// - [duration]: Seconds. Default 0.3.
  /// - [delay]: Seconds to wait first. Default 0.
  /// - [ease]: Default `quadOut`.
  /// - [repeat]: How many times to do it again. `double.infinity` never ends. Default 0.
  /// - [yoyo]: Goes back on every second time. Default false.
  Tween tween(Object target, Map<String, num> values, {num? duration, num? delay, Ease? ease, num? repeat, bool? yoyo}) =>
      js.callMethod<Tween>('tween'.toJS, toAny(target), toAny(values), tweenOptions(duration: duration, delay: delay, ease: ease, repeat: repeat, yoyo: yoyo));

//# SceneNode.own
  /// Ends something together with this node: a listener, a tween, a sound, another node.
  /// `own(Events.on('coin', …))`. Returns what it was given.
  T own<T extends Object>(T thing) {
    js.callMethod<JSAny?>('own'.toJS, toAny(thing));
    return thing;
  }

//# SceneNode.add
  T add<T extends SceneNode>(T child) {
    js.callMethod<JSAny?>('add'.toJS, child.js);
    return child;
  }

//# SceneNode.find
  /// Finds a node below this one, or returns null. A name is looked for on all levels, and the nodes below a node come before its next
  /// sibling. A path such as `Door/Handle` starts at this node's children.
  ///
  /// `<Label>` says what is expected: a class of the user interface, or that of a script in Dart or in a file that this one imports. For a node
  /// of another kind it throws an error that says what it is.
  T? find<T extends SceneNode>(String nameOrPath) => findIn<T>(js, nameOrPath);

//# SceneNode.findAll
  /// All nodes below this one that fit, in the order of the scene tree. `findAll<Enemy>()` finds those with a script or of a class.
  ///
  /// - [tag]: Has this tag.
  /// - [component]: Has this part.
  List<T> findAll<T extends SceneNode>({String? tag, ComponentName? component}) => findAllIn<T>(js, tag, component?.name);

//# SceneNode+
  @override
  String toString() => '${called(runtimeType)} "$name"';

//# SceneNode.has
  bool has(ComponentName component) => js.callMethod<JSBoolean>('has'.toJS, component.name.toJS).toDart;

//# SceneNode.addComponent
  /// Gives the node a part, in place of the one of that kind that it has: `final body = addComponent(BodyDef(shapes: [.circle(radius: 1)]))`.
  /// An element of the user interface can only have a timeline.
  Part addComponent<Part extends JSObject>(PartDef<Part> def) => js.callMethod<JSObject>('addComponent'.toJS, def.component.name.toJS, def.js) as Part;

//# SceneNode.removeComponent
  void removeComponent(ComponentName component) => js.callMethod<JSAny?>('removeComponent'.toJS, component.name.toJS);

//# Vary?
/// Changes each sound a little.
//# TextOutlineDef?
/// A line around the letters. The color is a text such as `#FF8800`.
//# TextOutline?
/// A line around the letters.
//# Motor?
/// Keeps a joint moving.

//# SceneNode!
/// What everything in a scene has. There are two kinds of nodes: a `Node2D` is in the world, and the elements of the
/// user interface, such as `Button` and `Label`, are on the screen in front of it. Scripts extend one of those, not this.
///
/// A script sets what every node has, such as `z`, in its constructor: `Player() { z = 5; }`. What the scene says about the
/// node replaces it. `position`, `scale` and the parts can only be set from `onReady` on.
///
/// A script that throws doesn't stop the game: the error is reported and the other nodes go on.

//# SceneNode.onHotReload!
/// Called instead of `onReady` when the script was changed while the game plays in the editor. Fields that the game has
/// changed keep their values, except those that hold functions or objects of the old code. The listeners, timers and
/// tweens of the old code have ended, and so has what it gave to `own`. By default this calls `onReady`, which starts
/// them again.

//# Node2D!
/// One thing in the world. The script of a node is the first public class of its file that extends this one, or that
/// of an element of the user interface, such as `Button`, and the node in the scene is an instance of it.
///
/// The parts of a node, such as `sprite` and `body`, are properties. Reading one that the node doesn't have throws an
/// error that names it. `has` checks first.

//# Host!
/// What the game runs in, when something embeds it: a web page, or a program in Go, C, Python or any other language.
/// `docs/embedding.md` describes that side.
///
///     Host.send('score', {'points': 5});
///     own(Host.on('difficulty', (level) { speed = level * 2; }));
///
/// Whatever is sent goes through JSON: numbers, texts, lists and maps arrive as they were, and nodes can't be sent.

//# Mover!
/// Moves a character that goes exactly where the script says and is only stopped by walls, slopes and ground. Forces
/// and other bodies don't push it. For a character that is pushed, use a `Body`.
///
///     @override
///     void onFixedUpdate(double dt) {
///       velocity.y += 25 * dt;
///       if (mover.grounded && Input.pressed('jump')) velocity.y = -9;
///       mover.move(velocity, dt);
///     }

//# Effects!
/// Makes the ready-made effects: `effects.add(Effects.outline(color: 0xffffff))`.

//# UiElement!
/// What all elements of the game's user interface have. An element is a node of its own, drawn in front of the world, and
/// doesn't move with the camera. Its places and sizes are pixels of the game's resolution, not meters. Each kind is a
/// class with the settings that fit it, and a script extends the class of its node:
///
///     class Start extends Button {
///       @override
///       void onClick() => Scenes.load('scenes/level_01.scene');
///     }
///
/// Other scripts find it like any node:
///
///     scene.find<Label>('Coins')!.text = '${Game.state['coins']} / 3';
///     scene.find<Button>('Start')!.clicked.on((_) => Scenes.load('scenes/level_01.scene'));
///
/// `Button()` makes one, and `add` puts it in the scene. Its anchor and the elements above say where it is. Its rotation
/// and scale turn and scale it around its middle. Below an element only elements are shown. Elements also react while the
/// game is paused.

//# Toggle.changed!
/// For other scripts: `toggle.changed.on((toggle) => …)`.

//# Slider.changed!
/// For other scripts: `slider.changed.on((slider) => …)`.

//# TextInput.changed!
/// For other scripts: `input.changed.on((input) => …)`.

//# Scene.data!
/// What `Scenes.load` was given for this scene, or null.
