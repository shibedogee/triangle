/// Incline, the script API of Triangle. Scripts in Dart have it without importing it.
///
/// This file is made by `packages/incline/make-dart.ts` out of the definitions in `packages/incline/types`, so don't change it.
library;

// ignore_for_file: non_constant_identifier_names, unused_element, library_private_types_in_public_api, annotate_overrides

import 'dart:async';
import 'dart:js_interop';
import 'dart:js_interop_unsafe';
import 'dart:typed_data';

import 'src/bridge.dart';

// The other languages have these as Math.
export 'dart:math' show acos, asin, atan, atan2, cos, exp, log, max, min, pi, pow, sin, sqrt, tan;

export 'src/bridge.dart' show Scripted, InclineError;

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

/// Tells the engine's side about the classes of nodes that are there. The program calls it.
void nodeTypes() {
  known('Node2D', () => Node2D());
  known('Label', () => Label());
  known('Button', () => Button());
  known('Picture', () => Picture());
  known('Panel', () => Panel());
  known('Row', () => Row());
  known('Column', () => Column());
  known('Grid', () => Grid());
  known('ScrollArea', () => ScrollArea());
  known('Toggle', () => Toggle());
  known('Slider', () => Slider());
  known('ProgressBar', () => ProgressBar());
  known('TextInput', () => TextInput());
}

/// What everything in a scene has. There are two kinds of nodes: a `Node2D` is in the world, and the elements of the
/// user interface, such as `Button` and `Label`, are on the screen in front of it. Scripts extend one of those, not this.
///
/// A script sets what every node has, such as `z`, in its constructor: `Player() { z = 5; }`. What the scene says about the
/// node replaces it. `position`, `scale` and the parts can only be set from `onReady` on.
///
/// A script that throws doesn't stop the game: the error is reported and the other nodes go on.
abstract class SceneNode extends Scripted {
  /// Makes a node that isn't in the scene yet. `parent.add(node)` puts it there.
  SceneNode([super.name]);

  _SceneNodeJs get _sceneNode => _SceneNodeJs._(js);

  /// Called once, when all nodes of the scene exist. Nodes below this one come first. What the scene
  /// uses is loaded by then, so `await Assets.load(…)` is only for files that a script picks itself.
  ///
  /// It can be `async`, as all hooks can, but the game doesn't wait for it: `onUpdate` begins with the
  /// next frame, also while `onReady` still waits for something.
  void onReady() => inherited('onReady');

  /// Called before each picture. `dt` is the time since the last one, in seconds.
  void onUpdate(double dt) => inherited('onUpdate', dt.toJS);

  /// Called before each physics step. `dt` is always 1/60 s. It rests with physics while the game
  /// is paused, also with `runsWhenPaused`.
  void onFixedUpdate(double dt) => inherited('onFixedUpdate', dt.toJS);

  /// Called when the node is destroyed or its scene ends, if `onReady` was called. Nodes below
  /// this one come first. The body and the parent can still be used here.
  void onDestroy() => inherited('onDestroy');

  /// Called instead of `onReady` when the script was changed while the game plays in the editor. Fields that the game has
  /// changed keep their values, except those that hold functions or objects of the old code. The listeners, timers and
  /// tweens of the old code have ended, and so has what it gave to `own`. By default this calls `onReady`, which starts
  /// them again.
  void onHotReload() => inherited('onHotReload');

  /// Doesn't have to be unique. It must not contain `/`.
  String get name => _sceneNode._name;
  set name(String value) => _sceneNode._name = value;

  /// Labels for finding and telling apart nodes.
  Set<String> get tags => Tags(js['tags'] as JSObject);

  /// Whether the node has this tag.
  bool hasTag(String tag) => _sceneNode._hasTag(tag);

  /// Values that the scene file gives this node, such as the fields of an entity from LDtk. Scripts can change them and
  /// add their own: `properties['isOpen'] = true`. A script that has fields of its own for the scene uses `@expose`.
  Map<String, dynamic> get properties => Values(js['properties'] as JSObject);

  /// False from the call to `destroy()` on.
  bool get alive => _sceneNode._alive;

  /// Radians, clockwise on screen, relative to the parent.
  double get rotation => _sceneNode._rotation;
  set rotation(num value) => _sceneNode._rotation = value;

  /// Scales the picture and the nodes below. The shapes of bodies keep their size.
  LivePoint get scale => _sceneNode._scale;

  /// Leans the picture and the nodes below over: radians by which the y axis is turned further than
  /// the x axis. A positive one moves the top to the right. The shapes of bodies stay as they are.
  double get skew => _sceneNode._skew;
  set skew(num value) => _sceneNode._skew = value;

  /// A hidden node hides the nodes below it too. Scripts and bodies go on.
  bool get visible => _sceneNode._visible;
  set visible(bool value) => _sceneNode._visible = value;

  /// Fades the node and everything below it as one picture. 0 is invisible, 1 is solid.
  double get opacity => _sceneNode._opacity;
  set opacity(num value) => _sceneNode._opacity = value;

  /// Higher is drawn later. It is added to the z of the parent, or to that of the node's own layer.
  /// At equal z, a node is drawn after its parent and its earlier siblings.
  ///
  /// It is always a whole number from -32768 to 32767. Others are rounded, and stop at these limits.
  int get z => _sceneNode._z;
  set z(int value) => _sceneNode._z = value;

  /// False stops `onUpdate`, `onFixedUpdate`, timers and tweens here and below. It stays visible.
  bool get enabled => _sceneNode._enabled;
  set enabled(bool value) => _sceneNode._enabled = value;

  /// True lets this node and those below go on while the game is paused, as a pause menu must.
  bool get runsWhenPaused => _sceneNode._runsWhenPaused;
  set runsWhenPaused(bool value) => _sceneNode._runsWhenPaused = value;

  /// Calls the function once, after this many seconds, unless the node is destroyed before.
  Timer after(num seconds, void Function() callback) => _sceneNode._after(seconds, callback.toJS);

  /// Calls the function every so many seconds, for as long as the node exists.
  Timer every(num seconds, void Function() callback) => _sceneNode._every(seconds, callback.toJS);

  /// `await wait(2)` goes on after two seconds of play. If the node is destroyed before that,
  /// the code after it never runs.
  Future<void> wait(num seconds) => _sceneNode._wait(seconds).toDart;

  /// `await nextFrame()` goes on in the next frame. Ends with the node, as `wait` does.
  Future<void> nextFrame() => _sceneNode._nextFrame().toDart;

  /// Changes numbers smoothly: `tween(position, {'x': 5}, duration: 0.3)`, or `tween(this, {'opacity': 0})` for what every node has.
  ///
  /// - [duration]: Seconds. Default 0.3.
  /// - [delay]: Seconds to wait first. Default 0.
  /// - [ease]: Default `quadOut`.
  /// - [repeat]: How many times to do it again. `double.infinity` never ends. Default 0.
  /// - [yoyo]: Goes back on every second time. Default false.
  Tween tween(Object target, Map<String, num> values, {num? duration, num? delay, Ease? ease, num? repeat, bool? yoyo}) =>
      js.callMethod<Tween>('tween'.toJS, toAny(target), toAny(values), tweenOptions(duration: duration, delay: delay, ease: ease, repeat: repeat, yoyo: yoyo));

  /// Ends something together with this node: a listener, a tween, a sound, another node.
  /// `own(Events.on('coin', …))`. Returns what it was given.
  T own<T extends Object>(T thing) {
    js.callMethod<JSAny?>('own'.toJS, toAny(thing));
    return thing;
  }

  /// The scene that the node is in. Throws in a constructor, where there is none yet.
  Scene get scene => _sceneNode._scene;

  /// The node above, or null at the top.
  SceneNode? get parent => switch (_sceneNode._parent) { null => null, final it => wrap<SceneNode>(it) };

  /// A copy of the list, so nodes can be added and destroyed while going through it.
  List<SceneNode> get children => [for (final each in _sceneNode._children.toDart) wrap<SceneNode>(each)];

  /// Puts a node below this one, taking it from its present parent if it has one. Its position,
  /// rotation, scale and skew stay the same numbers, now relative to this node. If this node is in a
  /// scene and the other wasn't, its `onReady` runs before `add` returns.
  T add<T extends SceneNode>(T child) {
    js.callMethod<JSAny?>('add'.toJS, child.js);
    return child;
  }

  /// Finds a node below this one, or returns null. A name is looked for on all levels, and the nodes below a node come before its next
  /// sibling. A path such as `Door/Handle` starts at this node's children.
  ///
  /// `<Label>` says what is expected: a class of the user interface, or that of a script in Dart or in a file that this one imports. For a node
  /// of another kind it throws an error that says what it is.
  T? find<T extends SceneNode>(String nameOrPath) => findIn<T>(js, nameOrPath);

  /// All nodes below this one that fit, in the order of the scene tree. `findAll<Enemy>()` finds those with a script or of a class.
  ///
  /// - [tag]: Has this tag.
  /// - [component]: Has this part.
  List<T> findAll<T extends SceneNode>({String? tag, ComponentName? component}) => findAllIn<T>(js, tag, component?.name);

  /// Destroys the node, its body and all nodes below it. From now on `alive` is false, no more
  /// `onUpdate` or `onFixedUpdate` is called on them, and `find` doesn't find them. They leave the
  /// scene, with `onDestroy`, when all nodes have had their turn.
  void destroy() => _sceneNode._destroy();

  /// Whether the node has this part.
  bool has(ComponentName component) => js.callMethod<JSBoolean>('has'.toJS, component.name.toJS).toDart;

  /// Gives the node a part, in place of the one of that kind that it has: `final body = addComponent(BodyDef(shapes: [.circle(radius: 1)]))`.
  /// An element of the user interface can only have a timeline.
  Part addComponent<Part extends JSObject>(PartDef<Part> def) => js.callMethod<JSObject>('addComponent'.toJS, def.component.name.toJS, def.js) as Part;

  /// Takes a part away. Does nothing if the node doesn't have it.
  void removeComponent(ComponentName component) => js.callMethod<JSAny?>('removeComponent'.toJS, component.name.toJS);

  /// Plays animations that change properties of this node and of others.
  Timeline get timeline => _sceneNode._timeline;

  @override
  String toString() => '${called(runtimeType)} "$name"';
}

extension type _SceneNodeJs._(JSObject _) implements JSObject {
  @JS('name')
  external String get _name;
  @JS('name')
  external set _name(String value);
  @JS('hasTag')
  external bool _hasTag(String tag);
  @JS('alive')
  external bool get _alive;
  @JS('rotation')
  external double get _rotation;
  @JS('rotation')
  external set _rotation(num value);
  @JS('scale')
  external LivePoint get _scale;
  @JS('skew')
  external double get _skew;
  @JS('skew')
  external set _skew(num value);
  @JS('visible')
  external bool get _visible;
  @JS('visible')
  external set _visible(bool value);
  @JS('opacity')
  external double get _opacity;
  @JS('opacity')
  external set _opacity(num value);
  @JS('z')
  external int get _z;
  @JS('z')
  external set _z(int value);
  @JS('enabled')
  external bool get _enabled;
  @JS('enabled')
  external set _enabled(bool value);
  @JS('runsWhenPaused')
  external bool get _runsWhenPaused;
  @JS('runsWhenPaused')
  external set _runsWhenPaused(bool value);
  @JS('after')
  external Timer _after(num seconds, JSFunction callback);
  @JS('every')
  external Timer _every(num seconds, JSFunction callback);
  @JS('wait')
  external JSPromise _wait(num seconds);
  @JS('nextFrame')
  external JSPromise _nextFrame();
  @JS('scene')
  external Scene get _scene;
  @JS('parent')
  external JSObject? get _parent;
  @JS('children')
  external JSArray<JSObject> get _children;
  @JS('destroy')
  external void _destroy();
  @JS('timeline')
  external Timeline get _timeline;
}

/// One thing in the world. The script of a node is the first public class of its file that extends this one, or that
/// of an element of the user interface, such as `Button`, and the node in the scene is an instance of it.
///
/// The parts of a node, such as `sprite` and `body`, are properties. Reading one that the node doesn't have throws an
/// error that names it. `has` checks first.
class Node2D extends SceneNode {
  /// Makes one that isn't in the scene yet. `parent.add(node)` puts it there.
  Node2D([super.name]);

  _Node2DJs get _node2D => _Node2DJs._(js);

  /// Meters from the parent. Moving a node takes its body along at once, without colliding.
  LivePoint get position => _node2D._position;

  /// Where the node is in the world, as a new point that doesn't follow the node.
  Vec2 get worldPosition => _node2D._worldPosition;

  /// The rotation in the world, in radians.
  double get worldRotation => _node2D._worldRotation;

  /// Puts the node at a place in the world, whatever its parent is.
  void setWorldPosition(num x, num y) => _node2D._setWorldPosition(x, y);

  /// Turns the node so that its right side points to a place in the world.
  void lookAt(num x, num y) => _node2D._lookAt(x, y);

  /// Changes a point in the world into one relative to this node.
  Vec2 toLocal(num x, num y) => _node2D._toLocal(x, y);

  /// Changes a point relative to this node into one in the world.
  Vec2 toWorld(num x, num y) => _node2D._toWorld(x, y);

  /// The drawing layer, or null to be on the one of the parent.
  String? get layer => _node2D._layer;
  set layer(String? value) => _node2D._layer = value;

  /// Keeps the node and everything below it together, for a character that is made of parts: nothing
  /// else is drawn between them. Among others, only the z and the place of this node count. The z of
  /// those below puts them in order among themselves. Default false.
  bool get drawsAsOne => _node2D._drawsAsOne;
  set drawsAsOne(bool value) => _node2D._drawsAsOne = value;

  /// Changes how the node and everything below it look, such as a glow. The first runs first.
  EffectList get effects => _node2D._effects;

  /// Draws this node and those below only where the picture of another node is. Effects come after
  /// it, so a glow can go beyond the mask.
  Node2D? get mask => switch (_node2D._mask) { null => null, final it => wrap<Node2D>(it) };
  set mask(Node2D? value) => _node2D._mask = switch (value) { null => null, final it => it.js };

  /// The node above, or null at the top.
  Node2D? get parent => switch (_node2D._parent) { null => null, final it => wrap<Node2D>(it) };

  /// A copy of the list, so nodes can be added and destroyed while going through it.
  List<Node2D> get children => [for (final each in _node2D._children.toDart) wrap<Node2D>(each)];

  /// The node's image.
  Sprite get sprite => _node2D._sprite;

  /// The node's text.
  Text get text => _node2D._text;

  /// The lines and shapes that scripts draw at the node.
  Drawing get drawing => _node2D._drawing;

  /// Plays the animations of the node's sprite.
  Animator get animator => _node2D._animator;

  /// The node's physics body. Bodies exist from `onReady` on.
  Body get body => _node2D._body;

  /// Moves a character along the ground and walls.
  Mover get mover => _node2D._mover;

  /// The node's camera.
  Camera get camera => _node2D._camera;

  /// The sound at the node. For sounds without a place, use `Audio`.
  AudioEmitter get audio => _node2D._audio;

  /// The node's particles.
  Particles get particles => _node2D._particles;

  /// The ribbon behind the node.
  Trail get trail => _node2D._trail;

  /// The node's grid of tiles.
  Tilemap get tilemap => _node2D._tilemap;

  /// How the node moves against the camera.
  Parallax get parallax => _node2D._parallax;

  /// The node's light.
  Light get light => _node2D._light;

  /// What casts the node's shadow.
  Occluder get occluder => _node2D._occluder;

  /// The line that others can follow.
  Path get path => _node2D._path;

  /// Takes the node along a path.
  Follower get follower => _node2D._follower;

  /// Clicks, touches and drags on the node.
  PointerArea get pointer => _node2D._pointer;

  /// The area to walk in, for characters that find their way.
  NavMesh get navmesh => _node2D._navmesh;

  /// Finds the node's way to a place.
  Agent get agent => _node2D._agent;
}

extension type _Node2DJs._(JSObject _) implements JSObject {
  @JS('position')
  external LivePoint get _position;
  @JS('worldPosition')
  external Vec2 get _worldPosition;
  @JS('worldRotation')
  external double get _worldRotation;
  @JS('setWorldPosition')
  external void _setWorldPosition(num x, num y);
  @JS('lookAt')
  external void _lookAt(num x, num y);
  @JS('toLocal')
  external Vec2 _toLocal(num x, num y);
  @JS('toWorld')
  external Vec2 _toWorld(num x, num y);
  @JS('layer')
  external String? get _layer;
  @JS('layer')
  external set _layer(String? value);
  @JS('drawsAsOne')
  external bool get _drawsAsOne;
  @JS('drawsAsOne')
  external set _drawsAsOne(bool value);
  @JS('effects')
  external EffectList get _effects;
  @JS('mask')
  external JSObject? get _mask;
  @JS('mask')
  external set _mask(JSObject? value);
  @JS('parent')
  external JSObject? get _parent;
  @JS('children')
  external JSArray<JSObject> get _children;
  @JS('sprite')
  external Sprite get _sprite;
  @JS('text')
  external Text get _text;
  @JS('drawing')
  external Drawing get _drawing;
  @JS('animator')
  external Animator get _animator;
  @JS('body')
  external Body get _body;
  @JS('mover')
  external Mover get _mover;
  @JS('camera')
  external Camera get _camera;
  @JS('audio')
  external AudioEmitter get _audio;
  @JS('particles')
  external Particles get _particles;
  @JS('trail')
  external Trail get _trail;
  @JS('tilemap')
  external Tilemap get _tilemap;
  @JS('parallax')
  external Parallax get _parallax;
  @JS('light')
  external Light get _light;
  @JS('occluder')
  external Occluder get _occluder;
  @JS('path')
  external Path get _path;
  @JS('follower')
  external Follower get _follower;
  @JS('pointer')
  external PointerArea get _pointer;
  @JS('navmesh')
  external NavMesh get _navmesh;
  @JS('agent')
  external Agent get _agent;
}

/// What to do in one state of a `StateMachine`. All of it can be left out.
extension type StateDef._(JSObject _) implements JSObject {
  /// - [enter]: Called when the state begins. `from` is the state before, or null at the start.
  /// - [update]: Called by `machine.update(dt)` while the state lasts.
  /// - [exit]: Called when the state ends.
  factory StateDef({void Function(String? from)? enter, void Function(double dt)? update, void Function(String to)? exit}) =>
      StateDef._(toObject({if (enter != null) 'enter': enter.toJS, if (update != null) 'update': update.toJS, if (exit != null) 'exit': exit.toJS}));
}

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

/// A running scene. A node's own is `scene`.
extension type Scene._(JSObject _) implements JSObject {
  /// The scene's name.
  external String get name;

  /// The file it was loaded from.
  external String get path;

  /// The node that all others are below.
  Node2D get root => wrap<Node2D>(_root);

  /// The scene's physics world. `Physics` is the one of the scene that is running.
  external PhysicsWorld get physics;

  /// What `Scenes.load` was given for this scene, or null.
  dynamic get data => fromAny(_data);

  /// Finds a node by its name, or by its path from the top of the scene, or returns null. `<Label>` says what is expected: a class of the
  /// user interface or that of a script. See `SceneNode.find`.
  T? find<T extends SceneNode>(String nameOrPath) => findIn<T>(this, nameOrPath);

  /// All nodes of the scene that fit, in the order of the scene tree. `findAll<Enemy>()` finds those with a script or of a class.
  ///
  /// - [tag]: Has this tag.
  /// - [component]: Has this part.
  List<T> findAll<T extends SceneNode>({String? tag, ComponentName? component}) => findAllIn<T>(this, tag, component?.name);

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

  /// Loads everything that these prefabs and descriptions use.
  Future<void> preload(List<Object> what) => callMethodVarArgs<JSPromise>('preload'.toJS, [for (final each in what) toAny(each)]).toDart;

  @JS('root')
  external JSObject get _root;
  @JS('data')
  external JSAny? get _data;
}

/// How one scene turns into the next.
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

/// Goes from scene to scene.
final Scenes = ScenesApi._(engine['Scenes'] as JSObject);

/// What [Scenes] can do.
extension type ScenesApi._(JSObject _) implements JSObject {
  /// The scene that is running, without those laid on top of it.
  external Scene get current;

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

  /// Starts the present scene again from its file. The settings are those of [load].
  Future<Scene> reload({Transition? transition, Object? data, List<SceneNode>? keep}) => _reload(_options(transition, data, keep)).toDart;

  @JS('reload')
  external JSPromise<Scene> _reload(JSObject options);

  /// Lays a scene on top, such as a menu. The one below goes on, unless the game is paused.
  ///
  /// - [data]: Anything that the new scene needs to know. It reads `scene.data`.
  Future<Scene> open(String path, {Object? data}) {
    final it = JSObject();
    if (data != null) it['data'] = toAny(data);
    return _open(path, it).toDart;
  }

  /// Takes away a scene that was laid on top.
  external void close(Scene scene);

  /// Loads a scene's files, so that `load` is quick later. `onProgress` is given 0 to 1.
  Future<void> preload(String path, [void Function(double progress)? onProgress]) {
    if (onProgress == null) return _preload(path).toDart;
    return _preload(path, onProgress.toJS).toDart;
  }

  /// Called when a scene has taken the place of another and its nodes are ready.
  void Function() onChange(void Function(Scene scene) listener) => callable(_onChange(listener.toJS));

  @JS('open')
  external JSPromise<Scene> _open(String path, [JSObject settings]);
  @JS('preload')
  external JSPromise _preload(String path, [JSFunction onProgress]);
  @JS('onChange')
  external JSFunction _onChange(JSFunction listener);
}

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

/// The running game.
final Game = GameApi._(engine['Game'] as JSObject);

/// What [Game] can do.
extension type GameApi._(JSObject _) implements JSObject {
  /// The name from the project settings.
  external String get name;

  /// The version from the project settings.
  external String get version;

  /// Values that stay from scene to scene until the game ends or starts again: `Game.state['coins'] = 3`.
  Map<String, dynamic> get state => Values(_state);

  @JS('state')
  external JSObject get _state;

  /// Whether the game is paused.
  external bool get paused;

  /// Stops time: physics, timers, tweens, animations, and the hooks of all nodes without
  /// `runsWhenPaused`. The picture and the music stay.
  external void pause();

  /// Goes on after a pause.
  external void resume();

  /// Puts `state` back to how it began, which is empty, and loads the start scene again.
  Future<void> restart() => _restart().toDart;

  /// Called when the game is paused or goes on.
  void Function() onPauseChange(void Function(bool paused) listener) => callable(_onPauseChange(listener.toJS));

  @JS('restart')
  external JSPromise _restart();
  @JS('onPauseChange')
  external JSFunction _onPauseChange(JSFunction listener);
}

/// Something that happens later, from `after` or `every`.
extension type Timer._(JSObject _) implements JSObject {
  /// Seconds until it happens next.
  external double get remaining;

  /// False once it has happened for the last time or was stopped.
  external bool get active;

  /// While true, the time that remains stays the same.
  external bool get paused;
  external set paused(bool value);

  /// Ends it.
  external void stop();
}

/// The game's clock. It stands still while the game is paused and follows `Time.scale`. Nodes have
/// their own `after`, `every`, `wait` and `nextFrame`, which end with the node. Prefer those.
final Time = TimeApi._(engine['Time'] as JSObject);

/// What [Time] can do.
extension type TimeApi._(JSObject _) implements JSObject {
  /// Seconds of play since the game started.
  external double get now;

  /// Seconds since the last frame. Inside a physics step, the length of the step.
  external double get delta;

  /// Seconds on the exact clock of the player's device, on which `Input.events` have their times. It goes on during a
  /// frame, a pause and a freeze. It doesn't start at 0, so only the difference of two times means something.
  external double get clock;

  /// Seconds between physics steps: always 1/60.
  external double get step;

  /// Counts the frames.
  external int get frame;

  /// Frames per second, averaged over half a second.
  external double get fps;

  /// 1 is normal, 0.5 half as fast. Animations, tweens and physics follow it. Sound doesn't.
  external double get scale;
  external set scale(num value);

  /// Stops play for a moment, so that a hit feels heavy. A second one doesn't add to the first.
  external void freeze(num seconds);

  /// Calls the function once, after this many seconds.
  Timer after(num seconds, void Function() callback) => _after(seconds, callback.toJS);

  /// Calls the function again and again. The first time is after `seconds`.
  Timer every(num seconds, void Function() callback) => _every(seconds, callback.toJS);

  /// `await Time.wait(2)` goes on after two seconds of play.
  Future<void> wait(num seconds) => _wait(seconds).toDart;

  /// `await Time.nextFrame()` goes on in the next frame.
  Future<void> nextFrame() => _nextFrame().toDart;

  @JS('after')
  external Timer _after(num seconds, JSFunction callback);
  @JS('every')
  external Timer _every(num seconds, JSFunction callback);
  @JS('wait')
  external JSPromise _wait(num seconds);
  @JS('nextFrame')
  external JSPromise _nextFrame();
}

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

/// Events for the whole game, by name, for scripts that don't know each other. Listeners stay when
/// the scene changes, so let the node take care of them: `own(Events.on('coin', …))`.
final Events = EventsApi._(engine['Events'] as JSObject);

/// What [Events] can do.
extension type EventsApi._(JSObject _) implements JSObject {
  /// Calls the listener each time the event is sent.
  @JS('on')
  external JSFunction _on(String name, JSFunction listener);
  @JS('once')
  external JSFunction _once(String name, JSFunction listener);
  @JS('emit')
  external void _emit(String name, [JSAny? value]);

  void Function() on(String name, void Function(dynamic value) listener) => callable(_on(name, ((JSAny? value) => listener(fromAny(value))).toJS));

  /// Calls the listener the next time only.
  void Function() once(String name, void Function(dynamic value) listener) => callable(_once(name, ((JSAny? value) => listener(fromAny(value))).toJS));

  /// Sends an event.
  void emit(String name, [Object? value]) => _emit(name, toAny(value));
}

/// What the game runs in, when something embeds it: a web page, or a program in Go, C, Python or any other language.
/// `docs/embedding.md` describes that side.
///
///     Host.send('score', {'points': 5});
///     own(Host.on('difficulty', (level) { speed = level * 2; }));
///
/// Whatever is sent goes through JSON: numbers, texts, lists and maps arrive as they were, and nodes can't be sent.
final Host = HostApi._(engine['Host'] as JSObject);

/// What [Host] can do.
extension type HostApi._(JSObject _) implements JSObject {
  /// False for a game that just runs in a page of its own. `send` does nothing then.
  external bool get connected;

  /// Tells the page or program something.
  void send(String name, [Object? data]) => _send(name, toAny(data));

  @JS('send')
  external void _send(String name, JSAny? data);

  /// Calls the listener each time the page or program sends a message with this name. A message that
  /// nobody listens to is lost, so listen in `onReady`.
  void Function() on(String name, void Function(dynamic data) listener) => callable(_on(name, ((JSAny? data) => listener(fromAny(data))).toJS));

  /// Calls the listener the next time only.
  void Function() once(String name, void Function(dynamic data) listener) => callable(_once(name, ((JSAny? data) => listener(fromAny(data))).toJS));

  @JS('on')
  external JSFunction _on(String name, JSFunction listener);
  @JS('once')
  external JSFunction _once(String name, JSFunction listener);
}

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

/// The mouse, a finger or a pen.
extension type Pointer._(JSObject _) implements JSObject {
  /// Stays the same from touching the screen to letting go.
  external int get id;

  /// What it is.
  PointerKind get kind => PointerKind.values.byName(_kind);

  /// Pixels of the game's resolution, from the left. In the frame in which a button went down or was let go, `x` and `y`
  /// are where that happened, even if the pointer has moved on since. The next frame has the rest of the way.
  external double get x;

  /// Pixels of the game's resolution, from the top.
  external double get y;

  /// Where it is in the world, for the current camera.
  external Vec2 get world;

  /// How far it has moved since the last frame, in pixels.
  external Vec2 get moved;

  /// Whether a button is held or the screen is touched.
  external bool get down;

  /// True in the frame in which it went down.
  external bool get pressed;

  /// True in the frame in which it was let go.
  external bool get released;

  /// Which button went down last: 0 is left, 1 middle, 2 right.
  external int get button;

  /// False for a mouse that has left the picture.
  external bool get inside;

  /// When it went down or was let go last, in seconds as `Time.clock` counts them. For `song.timeOf(pointer)`.
  external double get time;

  @JS('kind')
  external String get _kind;
}

/// A gamepad with the standard layout.
extension type Gamepad._(JSObject _) implements JSObject {
  /// 0 for the first one.
  external int get index;

  /// The name that the browser gives it.
  external String get name;

  /// A stick, -1 to 1. 0 and 1 are x and y of the left one, 2 and 3 of the right one.
  external double axis(int index);

  /// Whether a button is held.
  external bool down(int button);

  /// True in the frame in which the button went down.
  external bool pressed(int button);

  /// How far a button is pressed, 0 to 1. Only the triggers, 6 and 7, know anything between.
  external double value(int button);

  /// Shakes it, if it can. Both strengths are 0 to 1.
  external void rumble(num seconds, [num strong, num weak]);
}

/// A button that went down or was let go.
extension type ButtonEvent._(JSObject _) implements JSObject {
  /// The name of the action.
  external String get button;

  /// True when it went down, false when it was let go.
  external bool get down;

  /// When the player did it, in seconds as `Time.clock` counts them. More exact than the frame that hears of it.
  external double get time;
}

/// The player's input. Actions such as `jump` are set up in the project settings, so that keys,
/// touch and gamepads all work without extra code.
///
/// A click on an element of the user interface doesn't also set off an action. While an element has
/// the focus, it keeps the keys and buttons that move the focus and choose.
final Input = InputApi._(engine['Input'] as JSObject);

/// What [Input] can do.
extension type InputApi._(JSObject _) implements JSObject {
  /// -1 to 1. The keys count as all or nothing, a stick as anything between.
  external double axis(String name);

  /// Two axes as a direction, at most 1 long, so that walking diagonally isn't faster.
  external Vec2 vector(String horizontal, String vertical);

  /// True while the button is held.
  external bool down(String name);

  /// True in the one frame after the button went down. In `onFixedUpdate` and contact listeners it
  /// is true in exactly one physics step instead, however many steps a frame has.
  external bool pressed(String name);

  /// Like `pressed`, for when the button is let go.
  external bool released(String name);

  /// Seconds that the button has been held, or 0. In the frame of letting go, how long it was.
  external double heldFor(String name);

  /// Every press and release of these buttons since the last frame, in order, with the moment in which it was done. `Input.pressed` only knows
  /// the frame. Without names, those of all buttons.
  List<ButtonEvent> events([String? a, String? b, String? c, String? d, String? e, String? f]) => eventsOf([?a, ?b, ?c, ?d, ?e, ?f]);

  /// The same for a list of names.
  List<ButtonEvent> eventsOf(List<String> names) => listOf(callMethodVarArgs('events'.toJS, [for (final name in names) name.toJS]));

  /// Does as if the player used an action, such as from your own touch buttons. -1 to 1.
  external void setVirtual(String name, num value);

  /// Whether a key is held, by its `KeyboardEvent.code`. Prefer actions: players can change them.
  external bool keyDown(String code);

  /// True in the frame in which the key went down.
  external bool keyPressed(String code);

  /// The mouse, or the first finger.
  external Pointer get pointer;

  /// The mouse and all fingers that touch the screen.
  List<Pointer> get pointers => _pointers.toDart;

  /// How far the wheel was turned in this frame, in pixels. Positive is down. The page scrolls with
  /// the wheel until a script has read this once.
  external double get wheel;

  /// The gamepads that are connected.
  List<Gamepad> get gamepads => _gamepads.toDart;

  /// What the player used last, to show the right hints.
  InputDevice get device => InputDevice.values.byName(_device);

  /// Called when the player goes on with something else.
  void Function() onDeviceChange(void Function(InputDevice device) listener) => callable(_onDeviceChange(((String device) => listener(InputDevice.values.byName(device))).toJS));

  /// What a button is bound to now.
  List<Binding> bindings(String name) => _bindings(name).toDart;

  /// What an axis is bound to now.
  AxisBindings axisBindings(String name) {
    final found = _axisBindings(name);
    return (negative: listOf(found['negative']), positive: listOf(found['positive']), analog: listOf(found['analog']));
  }

  @JS('axisBindings')
  external JSObject _axisBindings(String name);

  /// Changes a button and remembers it for the next visit.
  void bind(String name, List<Binding> bindings) => _bind(name, bindings.toJS);

  /// Changes an axis and remembers it for the next visit.
  void bindAxis(String name, {List<Binding> negative = const [], List<Binding> positive = const [], List<Binding> analog = const []}) =>
      _bindAxis(name, toObject({'negative': negative.toJS, 'positive': positive.toJS, 'analog': analog.toJS}));

  @JS('bindAxis')
  external void _bindAxis(String name, JSObject bindings);

  /// Goes back to the project settings, for one action or for all.
  external void resetBindings([String name]);

  /// Waits for the next key or button, for a settings menu. Escape gives null.
  Future<Binding?> nextBinding() => _nextBinding().toDart;

  /// What to call a binding in a menu, in English, such as `W` or `Left mouse button`.
  external String nameOf(Binding binding);

  /// How the mouse looks: a CSS cursor such as `crosshair`, or `none`.
  external String get cursor;
  external set cursor(String value);

  @JS('pointers')
  external JSArray<Pointer> get _pointers;
  @JS('gamepads')
  external JSArray<Gamepad> get _gamepads;
  @JS('device')
  external String get _device;
  @JS('onDeviceChange')
  external JSFunction _onDeviceChange(JSFunction listener);
  @JS('bindings')
  external JSArray<Binding> _bindings(String name);
  @JS('bind')
  external void _bind(String name, JSArray<Binding> bindings);
  @JS('nextBinding')
  external JSPromise<Binding?> _nextBinding();
}

/// Which part of a node reacts to the pointer.
final class PointerAreaDef extends PartDef<PointerArea> {
  /// Which part of a node reacts to the pointer.
  ///
  /// - [area]: The node's picture, its body, or a rectangle in meters around it. Default `sprite`.
  /// - [draggable]: Lets the player drag the node. Default false.
  /// - [cursor]: Default `pointer`, a hand.
  PointerAreaDef({Object? area, bool? draggable, String? cursor}) : super(ComponentName.pointer, JSObject()) {
    final it = js;
    if (area != null) it['area'] = toAny(area);
    if (draggable != null) it['draggable'] = draggable.toJS;
    if (cursor != null) it['cursor'] = cursor.toJS;
  }
}

/// Clicks, touches and drags on a node. The node that is drawn last gets them, and only that one.
/// An element of the user interface in front of it comes first.
extension type PointerArea._(JSObject _) implements JSObject {
  /// False lets the pointer through to what is behind.
  external bool get enabled;
  external set enabled(bool value);

  /// Lets the player drag the node. A body is pulled and not teleported.
  external bool get draggable;
  external set draggable(bool value);

  /// How the mouse looks over it: a CSS cursor.
  external String get cursor;
  external set cursor(String value);

  /// Whether a pointer is over it.
  external bool get hovered;

  /// Whether it is being dragged.
  external bool get dragging;

  /// Called when a finger or the left button is pressed on it and let go there.
  void Function() onClick(void Function(Pointer pointer) listener) => callable(_onClick(listener.toJS));

  /// Called when a button or finger goes down on it.
  void Function() onDown(void Function(Pointer pointer) listener) => callable(_onDown(listener.toJS));

  /// Called when the button or finger is let go, wherever that is.
  void Function() onUp(void Function(Pointer pointer) listener) => callable(_onUp(listener.toJS));

  /// Called when the pointer comes over it.
  void Function() onEnter(void Function(Pointer pointer) listener) => callable(_onEnter(listener.toJS));

  /// Called when the pointer leaves it.
  void Function() onLeave(void Function(Pointer pointer) listener) => callable(_onLeave(listener.toJS));

  /// Called at the end of a drag.
  void Function() onDrop(void Function(Pointer pointer) listener) => callable(_onDrop(listener.toJS));

  @JS('onClick')
  external JSFunction _onClick(JSFunction listener);
  @JS('onDown')
  external JSFunction _onDown(JSFunction listener);
  @JS('onUp')
  external JSFunction _onUp(JSFunction listener);
  @JS('onEnter')
  external JSFunction _onEnter(JSFunction listener);
  @JS('onLeave')
  external JSFunction _onLeave(JSFunction listener);
  @JS('onDrop')
  external JSFunction _onDrop(JSFunction listener);
}

/// The form of a shape. Sizes and offsets are in meters, relative to the body.
extension type ShapeGeometry._(JSObject _) implements JSObject {
  factory ShapeGeometry.box({required num width, required num height}) {
    final it = JSObject();
    it['kind'] = 'box'.toJS;
    it['width'] = width.toJS;
    it['height'] = height.toJS;
    return ShapeGeometry._(it);
  }

  factory ShapeGeometry.circle({required num radius}) {
    final it = JSObject();
    it['kind'] = 'circle'.toJS;
    it['radius'] = radius.toJS;
    return ShapeGeometry._(it);
  }

  factory ShapeGeometry.capsule({required num radius, required num height}) {
    final it = JSObject();
    it['kind'] = 'capsule'.toJS;
    it['radius'] = radius.toJS;
    it['height'] = height.toJS;
    return ShapeGeometry._(it);
  }

  factory ShapeGeometry.polygon({required List<(num, num)> points}) {
    final it = JSObject();
    it['kind'] = 'polygon'.toJS;
    it['points'] = [for (final each in points) toPair(each)].toJS;
    return ShapeGeometry._(it);
  }

  factory ShapeGeometry.chain({required List<(num, num)> points, bool? loop}) {
    final it = JSObject();
    it['kind'] = 'chain'.toJS;
    it['points'] = [for (final each in points) toPair(each)].toJS;
    if (loop != null) it['loop'] = loop.toJS;
    return ShapeGeometry._(it);
  }
}

/// A shape of a body: its form and what it is made of.
extension type ShapeDef._(JSObject _) implements JSObject {
  /// - [offset]: Center of the shape. Default [0, 0].
  /// - [angle]: Radians. Default 0.
  /// - [density]: kg/m². Default 1.
  /// - [friction]: Default 0.4.
  /// - [bounce]: 0 is no bounce, 1 a full one. Default 0.
  /// - [rollingResistance]: Slows down rolling. 0 to 1, default 0.
  /// - [surfaceSpeed]: Moves what touches it, like a conveyor belt, in m/s. Default 0. Above 0 goes clockwise around the shape: to the right on its top.
  /// - [trigger]: Reports overlaps and lets everything pass through. Default false.
  /// - [oneWay]: Can be jumped through from below and stood on from above. Not for triggers. Default false.
  /// - [category]: Collision category. Default "Default".
  /// - [collidesWith]: Categories this shape touches. Default all. Both shapes must accept each other.
  factory ShapeDef.box({required num width, required num height, (num, num)? offset, num? angle, num? density, num? friction, num? bounce, num? rollingResistance, num? surfaceSpeed, bool? trigger, bool? oneWay, String? category, List<String>? collidesWith}) {
    final it = JSObject();
    it['kind'] = 'box'.toJS;
    it['width'] = width.toJS;
    it['height'] = height.toJS;
    if (offset != null) it['offset'] = toPair(offset);
    if (angle != null) it['angle'] = angle.toJS;
    if (density != null) it['density'] = density.toJS;
    if (friction != null) it['friction'] = friction.toJS;
    if (bounce != null) it['bounce'] = bounce.toJS;
    if (rollingResistance != null) it['rollingResistance'] = rollingResistance.toJS;
    if (surfaceSpeed != null) it['surfaceSpeed'] = surfaceSpeed.toJS;
    if (trigger != null) it['trigger'] = trigger.toJS;
    if (oneWay != null) it['oneWay'] = oneWay.toJS;
    if (category != null) it['category'] = category.toJS;
    if (collidesWith != null) it['collidesWith'] = [for (final each in collidesWith) each.toJS].toJS;
    return ShapeDef._(it);
  }

  /// - [offset]: Center of the shape. Default [0, 0].
  /// - [angle]: Radians. Default 0.
  /// - [density]: kg/m². Default 1.
  /// - [friction]: Default 0.4.
  /// - [bounce]: 0 is no bounce, 1 a full one. Default 0.
  /// - [rollingResistance]: Slows down rolling. 0 to 1, default 0.
  /// - [surfaceSpeed]: Moves what touches it, like a conveyor belt, in m/s. Default 0. Above 0 goes clockwise around the shape: to the right on its top.
  /// - [trigger]: Reports overlaps and lets everything pass through. Default false.
  /// - [oneWay]: Can be jumped through from below and stood on from above. Not for triggers. Default false.
  /// - [category]: Collision category. Default "Default".
  /// - [collidesWith]: Categories this shape touches. Default all. Both shapes must accept each other.
  factory ShapeDef.circle({required num radius, (num, num)? offset, num? angle, num? density, num? friction, num? bounce, num? rollingResistance, num? surfaceSpeed, bool? trigger, bool? oneWay, String? category, List<String>? collidesWith}) {
    final it = JSObject();
    it['kind'] = 'circle'.toJS;
    it['radius'] = radius.toJS;
    if (offset != null) it['offset'] = toPair(offset);
    if (angle != null) it['angle'] = angle.toJS;
    if (density != null) it['density'] = density.toJS;
    if (friction != null) it['friction'] = friction.toJS;
    if (bounce != null) it['bounce'] = bounce.toJS;
    if (rollingResistance != null) it['rollingResistance'] = rollingResistance.toJS;
    if (surfaceSpeed != null) it['surfaceSpeed'] = surfaceSpeed.toJS;
    if (trigger != null) it['trigger'] = trigger.toJS;
    if (oneWay != null) it['oneWay'] = oneWay.toJS;
    if (category != null) it['category'] = category.toJS;
    if (collidesWith != null) it['collidesWith'] = [for (final each in collidesWith) each.toJS].toJS;
    return ShapeDef._(it);
  }

  /// - [offset]: Center of the shape. Default [0, 0].
  /// - [angle]: Radians. Default 0.
  /// - [density]: kg/m². Default 1.
  /// - [friction]: Default 0.4.
  /// - [bounce]: 0 is no bounce, 1 a full one. Default 0.
  /// - [rollingResistance]: Slows down rolling. 0 to 1, default 0.
  /// - [surfaceSpeed]: Moves what touches it, like a conveyor belt, in m/s. Default 0. Above 0 goes clockwise around the shape: to the right on its top.
  /// - [trigger]: Reports overlaps and lets everything pass through. Default false.
  /// - [oneWay]: Can be jumped through from below and stood on from above. Not for triggers. Default false.
  /// - [category]: Collision category. Default "Default".
  /// - [collidesWith]: Categories this shape touches. Default all. Both shapes must accept each other.
  factory ShapeDef.capsule({required num radius, required num height, (num, num)? offset, num? angle, num? density, num? friction, num? bounce, num? rollingResistance, num? surfaceSpeed, bool? trigger, bool? oneWay, String? category, List<String>? collidesWith}) {
    final it = JSObject();
    it['kind'] = 'capsule'.toJS;
    it['radius'] = radius.toJS;
    it['height'] = height.toJS;
    if (offset != null) it['offset'] = toPair(offset);
    if (angle != null) it['angle'] = angle.toJS;
    if (density != null) it['density'] = density.toJS;
    if (friction != null) it['friction'] = friction.toJS;
    if (bounce != null) it['bounce'] = bounce.toJS;
    if (rollingResistance != null) it['rollingResistance'] = rollingResistance.toJS;
    if (surfaceSpeed != null) it['surfaceSpeed'] = surfaceSpeed.toJS;
    if (trigger != null) it['trigger'] = trigger.toJS;
    if (oneWay != null) it['oneWay'] = oneWay.toJS;
    if (category != null) it['category'] = category.toJS;
    if (collidesWith != null) it['collidesWith'] = [for (final each in collidesWith) each.toJS].toJS;
    return ShapeDef._(it);
  }

  /// - [offset]: Center of the shape. Default [0, 0].
  /// - [angle]: Radians. Default 0.
  /// - [density]: kg/m². Default 1.
  /// - [friction]: Default 0.4.
  /// - [bounce]: 0 is no bounce, 1 a full one. Default 0.
  /// - [rollingResistance]: Slows down rolling. 0 to 1, default 0.
  /// - [surfaceSpeed]: Moves what touches it, like a conveyor belt, in m/s. Default 0. Above 0 goes clockwise around the shape: to the right on its top.
  /// - [trigger]: Reports overlaps and lets everything pass through. Default false.
  /// - [oneWay]: Can be jumped through from below and stood on from above. Not for triggers. Default false.
  /// - [category]: Collision category. Default "Default".
  /// - [collidesWith]: Categories this shape touches. Default all. Both shapes must accept each other.
  factory ShapeDef.polygon({required List<(num, num)> points, (num, num)? offset, num? angle, num? density, num? friction, num? bounce, num? rollingResistance, num? surfaceSpeed, bool? trigger, bool? oneWay, String? category, List<String>? collidesWith}) {
    final it = JSObject();
    it['kind'] = 'polygon'.toJS;
    it['points'] = [for (final each in points) toPair(each)].toJS;
    if (offset != null) it['offset'] = toPair(offset);
    if (angle != null) it['angle'] = angle.toJS;
    if (density != null) it['density'] = density.toJS;
    if (friction != null) it['friction'] = friction.toJS;
    if (bounce != null) it['bounce'] = bounce.toJS;
    if (rollingResistance != null) it['rollingResistance'] = rollingResistance.toJS;
    if (surfaceSpeed != null) it['surfaceSpeed'] = surfaceSpeed.toJS;
    if (trigger != null) it['trigger'] = trigger.toJS;
    if (oneWay != null) it['oneWay'] = oneWay.toJS;
    if (category != null) it['category'] = category.toJS;
    if (collidesWith != null) it['collidesWith'] = [for (final each in collidesWith) each.toJS].toJS;
    return ShapeDef._(it);
  }

  /// - [offset]: Center of the shape. Default [0, 0].
  /// - [angle]: Radians. Default 0.
  /// - [density]: kg/m². Default 1.
  /// - [friction]: Default 0.4.
  /// - [bounce]: 0 is no bounce, 1 a full one. Default 0.
  /// - [rollingResistance]: Slows down rolling. 0 to 1, default 0.
  /// - [surfaceSpeed]: Moves what touches it, like a conveyor belt, in m/s. Default 0. Above 0 goes clockwise around the shape: to the right on its top.
  /// - [trigger]: Reports overlaps and lets everything pass through. Default false.
  /// - [oneWay]: Can be jumped through from below and stood on from above. Not for triggers. Default false.
  /// - [category]: Collision category. Default "Default".
  /// - [collidesWith]: Categories this shape touches. Default all. Both shapes must accept each other.
  factory ShapeDef.chain({required List<(num, num)> points, bool? loop, (num, num)? offset, num? angle, num? density, num? friction, num? bounce, num? rollingResistance, num? surfaceSpeed, bool? trigger, bool? oneWay, String? category, List<String>? collidesWith}) {
    final it = JSObject();
    it['kind'] = 'chain'.toJS;
    it['points'] = [for (final each in points) toPair(each)].toJS;
    if (loop != null) it['loop'] = loop.toJS;
    if (offset != null) it['offset'] = toPair(offset);
    if (angle != null) it['angle'] = angle.toJS;
    if (density != null) it['density'] = density.toJS;
    if (friction != null) it['friction'] = friction.toJS;
    if (bounce != null) it['bounce'] = bounce.toJS;
    if (rollingResistance != null) it['rollingResistance'] = rollingResistance.toJS;
    if (surfaceSpeed != null) it['surfaceSpeed'] = surfaceSpeed.toJS;
    if (trigger != null) it['trigger'] = trigger.toJS;
    if (oneWay != null) it['oneWay'] = oneWay.toJS;
    if (category != null) it['category'] = category.toJS;
    if (collidesWith != null) it['collidesWith'] = [for (final each in collidesWith) each.toJS].toJS;
    return ShapeDef._(it);
  }
}

/// What a body is made from.
final class BodyDef extends PartDef<Body> {
  /// What a body is made from.
  ///
  /// - [type]: Default `dynamic`.
  /// - [shapes]: At least one.
  /// - [fixedRotation]: Keeps the body from turning. Default false.
  /// - [bullet]: Extra checks so that a small fast body can't pass through a moving one. Default false.
  /// - [gravityScale]: 0 floats, 2 falls twice as strongly. Default 1.
  /// - [linearDamping]: Slows down movement, as air does. Default 0.
  /// - [angularDamping]: Slows down turning. Default 0.
  /// - [canSleep]: Lets a body that rests stop being computed until something touches it. Default true.
  /// - [joints]: What holds it, as `Physics.join` does.
  BodyDef({BodyType? type, required List<ShapeDef> shapes, bool? fixedRotation, bool? bullet, num? gravityScale, num? linearDamping, num? angularDamping, bool? canSleep, List<BodyJointDef>? joints}) : super(ComponentName.body, JSObject()) {
    final it = js;
    if (type != null) it['type'] = type.name.toJS;
    it['shapes'] = shapes.toJS;
    if (fixedRotation != null) it['fixedRotation'] = fixedRotation.toJS;
    if (bullet != null) it['bullet'] = bullet.toJS;
    if (gravityScale != null) it['gravityScale'] = gravityScale.toJS;
    if (linearDamping != null) it['linearDamping'] = linearDamping.toJS;
    if (angularDamping != null) it['angularDamping'] = angularDamping.toJS;
    if (canSleep != null) it['canSleep'] = canSleep.toJS;
    if (joints != null) it['joints'] = joints.toJS;
  }
}

/// One shape of a body in the running game. Changes count from the next physics step on.
extension type Shape._(JSObject _) implements JSObject {
  /// The body it belongs to.
  external Body get body;

  /// Its form.
  ShapeKind get kind => ShapeKind.values.byName(_kind);

  /// Whether it lets everything through. Can't be changed later.
  external bool get trigger;

  /// Whether it lets things through from below. Can't be changed later.
  external bool get oneWay;

  /// 0 is ice.
  external double get friction;
  external set friction(num value);

  /// 0 is no bounce, 1 a full one.
  external double get bounce;
  external set bounce(num value);

  /// kg/m². Changes the mass of the body.
  external double get density;
  external set density(num value);

  /// In m/s, like a conveyor belt. Above 0 goes to the right on the top.
  external double get surfaceSpeed;
  external set surfaceSpeed(num value);

  /// The shape's collision category.
  external String get category;
  external set category(String value);

  /// The categories it touches, or null for all.
  List<String>? get collidesWith => switch (_collidesWith) { null => null, final it => [for (final each in it.toDart) each.toDart] };
  set collidesWith(List<String>? value) => _collidesWith = switch (value) { null => null, final it => [for (final each in it) each.toJS].toJS };

  /// The points around it, in meters from the body, to draw it. The last point is the first again,
  /// except for a chain without `loop`.
  List<Vec2> get outline => _outline.toDart;

  /// Whether a point in the world is inside. A chain has no inside.
  external bool contains(num x, num y);

  /// The point of the shape that is nearest to a place in the world.
  external Vec2 nearest(num x, num y);

  /// Takes the shape off its body.
  external void destroy();

  @JS('kind')
  external String get _kind;
  @JS('collidesWith')
  external JSArray<JSString>? get _collidesWith;
  @JS('collidesWith')
  external set _collidesWith(JSArray<JSString>? value);
  @JS('outline')
  external JSArray<Vec2> get _outline;
}

/// Two bodies that touch, seen from one of them.
extension type Contact._(JSObject _) implements JSObject {
  /// The node that was touched.
  Node2D get other => wrap<Node2D>(_other);

  /// The body that was touched.
  external Body get otherBody;

  /// Index into `shapes` of this body, or -1 if the shape is gone already.
  external int get shape;

  /// Index into `shapes` of the other body, or -1 if the shape is gone already.
  external int get otherShape;

  /// Unit vector from this body towards the other: (0, 1) means that it stands on the other one.
  /// (0, 0) for triggers and when a contact ends.
  external Vec2 get normal;

  /// Whether one of the two shapes is a trigger.
  external bool get isTrigger;

  @JS('other')
  external JSObject get _other;
}

/// How hard two bodies hit each other.
extension type Hit._(JSObject _) implements Contact, JSObject {
  /// Where, in the world.
  external Vec2 get point;

  /// How fast they came together, in m/s.
  external double get speed;
}

/// A body in the physics world. It moves its node.
extension type Body._(JSObject _) implements JSObject {
  /// The node that the body belongs to.
  Node2D get owner => wrap<Node2D>(_owner);

  /// How it moves.
  BodyType get type => BodyType.values.byName(_type);
  set type(BodyType value) => _type = value.name;

  /// False after `destroy()`. A destroyed body ignores every call.
  external bool get alive;

  /// Its shapes, in the order of the definition.
  List<Shape> get shapes => _shapes.toDart;

  /// Adds a shape.
  external Shape addShape(ShapeDef def);

  /// Those that hold it: first the ones of its definition, in their order.
  List<Joint> get joints => _joints.toDart;

  /// Center in the world. Setting `x` or `y` teleports the body.
  external Vec2 get position;

  /// Radians. Setting it teleports the body.
  external double get rotation;
  external set rotation(num value);

  /// m/s. `body.velocity.x = 5` works and wakes the body.
  external Vec2 get velocity;

  /// Radians per second.
  external double get angularVelocity;
  external set angularVelocity(num value);

  /// How fast a point of the body moves, turning included. The point is in the world.
  external Vec2 velocityAt(num x, num y);

  /// Moves the body at once. It is not drawn sliding between the two places.
  external void teleport(num x, num y, [num rotation]);

  /// Sets the velocity that brings the body to a place by the next step. For lifts and doors:
  /// unlike a teleport, it pushes and carries what it touches.
  external void moveTo(num x, num y, [num rotation]);

  /// kg, from the shapes and their density.
  external double get mass;

  /// The point it turns around, in the world.
  external Vec2 get centerOfMass;

  /// 0 floats, 2 falls twice as strongly.
  external double get gravityScale;
  external set gravityScale(num value);

  /// Slows down movement, as air does.
  external double get linearDamping;
  external set linearDamping(num value);

  /// Slows down turning.
  external double get angularDamping;
  external set angularDamping(num value);

  /// Keeps the body from turning.
  external bool get fixedRotation;
  external set fixedRotation(bool value);

  /// Extra checks so that a small fast body can't pass through a moving one.
  external bool get bullet;
  external set bullet(bool value);

  /// False while the body rests and isn't computed.
  external bool get awake;
  external set awake(bool value);

  /// False takes the body out of the world without destroying it. The node then goes along with the
  /// one above it, and scripts and timelines can move it. A character can go limp this way: the
  /// bodies of its arms and legs are in the world only as long as it does.
  external bool get enabled;
  external set enabled(bool value);

  /// Newtons at the center of mass, for the next step. Call it in `onFixedUpdate`.
  external void applyForce(num x, num y);

  /// A force at a point in the world, which can also turn the body.
  external void applyForceAt(num x, num y, num pointX, num pointY);

  /// Newton seconds at the center of mass: changes the velocity at once by impulse / mass.
  external void applyImpulse(num x, num y);

  /// An impulse at a point in the world, which can also turn the body.
  external void applyImpulseAt(num x, num y, num pointX, num pointY);

  /// Newton meters, for the next step. Positive turns clockwise on screen.
  external void applyTorque(num torque);

  /// Changes the angular velocity at once.
  external void applyAngularImpulse(num impulse);

  /// Lets the body float for the next step. `surfaceY` is the height of the water. A body with a
  /// lower density than `density` swims. `flowX` is the speed of the water.
  external void applyBuoyancy(num surfaceY, num density, [num flowX]);

  /// Blows on the body for the next step. The wind is in m/s.
  external void applyWind(num x, num y, [num drag, num lift]);

  /// The nodes that it touches now, triggers included.
  List<Node2D> get touching => [for (final each in _touching.toDart) wrap<Node2D>(each)];

  /// The rectangle around all shapes, in the world.
  external Rect get bounds;

  /// Called when this body starts touching another.
  void Function() onContact(void Function(Node2D other, Contact contact) listener) => callable(_onContact(((JSObject other, Contact contact) => listener(wrap<Node2D>(other), contact)).toJS));

  /// Called when it stops touching, also when the other body is destroyed.
  void Function() onContactEnd(void Function(Node2D other, Contact contact) listener) => callable(_onContactEnd(((JSObject other, Contact contact) => listener(wrap<Node2D>(other), contact)).toJS));

  /// Called when it hits another faster than `Physics.hitSpeed`, for sounds and damage.
  void Function() onHit(void Function(Node2D other, Hit hit) listener) => callable(_onHit(((JSObject other, Hit hit) => listener(wrap<Node2D>(other), hit)).toJS));

  /// Takes the body out of the world. The node stays.
  external void destroy();

  @JS('owner')
  external JSObject get _owner;
  @JS('type')
  external String get _type;
  @JS('type')
  external set _type(String value);
  @JS('shapes')
  external JSArray<Shape> get _shapes;
  @JS('joints')
  external JSArray<Joint> get _joints;
  @JS('touching')
  external JSArray<JSObject> get _touching;
  @JS('onContact')
  external JSFunction _onContact(JSFunction listener);
  @JS('onContactEnd')
  external JSFunction _onContactEnd(JSFunction listener);
  @JS('onHit')
  external JSFunction _onHit(JSFunction listener);
}

/// What a `Mover` is made from.
final class MoverDef extends PartDef<Mover> {
  /// What a `Mover` is made from.
  ///
  /// - [radius]: Meters. Default 0.4.
  /// - [height]: Full height in meters, round ends included. Default 1.6.
  /// - [maxSlope]: The steepest ground it can stand on, in radians. Default 0.8, which is about 45°.
  /// - [snap]: How far it is pulled down to stay on the ground when walking downhill. Default 0.1 m.
  /// - [collidesWith]: Categories that stop it. Default all.
  MoverDef({num? radius, num? height, num? maxSlope, num? snap, List<String>? collidesWith}) : super(ComponentName.mover, JSObject()) {
    final it = js;
    if (radius != null) it['radius'] = radius.toJS;
    if (height != null) it['height'] = height.toJS;
    if (maxSlope != null) it['maxSlope'] = maxSlope.toJS;
    if (snap != null) it['snap'] = snap.toJS;
    if (collidesWith != null) it['collidesWith'] = [for (final each in collidesWith) each.toJS].toJS;
  }
}

/// Moves a character that goes exactly where the script says and is only stopped by walls, slopes and ground. Forces
/// and other bodies don't push it. For a character that is pushed, use a `Body`.
///
///     @override
///     void onFixedUpdate(double dt) {
///       velocity.y += 25 * dt;
///       if (mover.grounded && Input.pressed('jump')) velocity.y = -9;
///       mover.move(velocity, dt);
///     }
extension type Mover._(JSObject _) implements JSObject {
  /// Moves by `velocity * dt` and slides along what is in the way. `velocity` is changed to what
  /// is left of it, so it becomes 0 against a wall. Call it in `onFixedUpdate`.
  external void move(Vec2 velocity, num dt);

  /// Whether it stood on something after the last move.
  external bool get grounded;

  /// Whether it touched a wall.
  external bool get onWall;

  /// Whether it touched a ceiling.
  external bool get onCeiling;

  /// The node it stands on, or null. It is carried along by moving ground.
  Node2D? get ground => switch (_ground) { null => null, final it => wrap<Node2D>(it) };

  /// Points straight out of the ground, or (0, 0) in the air.
  external Vec2 get groundNormal;

  /// Drops down through a one-way platform that it stands on.
  external void dropThrough();

  @JS('ground')
  external JSObject? get _ground;
}

/// Where a ray or a moved shape hit something.
extension type RayHit._(JSObject _) implements JSObject {
  /// The node that was hit.
  Node2D get other => wrap<Node2D>(_other);

  /// The body that was hit.
  external Body get body;

  /// Index into `shapes` of that body.
  external int get shape;

  /// Where, in the world.
  external double get x;

  /// Where, in the world.
  external double get y;

  /// Unit vector out of the surface that was hit. (0, 0) if a moved shape starts inside it.
  external Vec2 get normal;

  /// Meters from the start.
  external double get distance;

  @JS('other')
  external JSObject get _other;
}

/// A spring in a joint. Without one the joint is stiff.
extension type Spring._(JSObject _) implements JSObject {
  /// Makes one.
  factory Spring({required num hertz, num? damping}) {
    final it = JSObject();
    it['hertz'] = hertz.toJS;
    if (damping != null) it['damping'] = damping.toJS;
    return Spring._(it);
  }

  /// How often it swings per second. Higher is stiffer.
  external double get hertz;

  /// 0 swings for ever, 1 comes to rest without swinging. Default 0.5.
  external double? get damping;
}

/// A connection between two bodies.
///
/// A motor and `value` say how `b` moves as seen from `a`, or how `a` moves in the world if there is
/// no `b`. A motor that is strong enough pushes past the limits.
///
/// - `revolute`: a hinge. Limits are in radians, from -3.1 to 3.1, and the motor in radians per
///   second.
/// - `distance`: a rod, rope or spring between two points.
/// - `prismatic`: slides along a line, such as a lift.
/// - `weld`: holds two bodies together, or bends a little with a spring.
/// - `wheel`: a wheel with suspension along a line.
/// - `mouse`: pulls a point of `a` to a place that a script moves, for dragging things.
extension type JointDef._(JSObject _) implements JSObject {
  /// - [a]: One node with a body.
  /// - [b]: The other node with a body. Null ties `a` to the world.
  /// - [anchorA]: Where the joint holds `a`. Default its center.
  /// - [anchorB]: Where the joint holds `b`. Default the same place in the world as `anchorA`, and for a `distance` joint the center of `b`. Without `b` it is a place in the world, which a `distance` joint has to give.
  /// - [collide]: Whether the two bodies collide with each other. Default false.
  /// - [breakForce]: The joint breaks when it has to hold more than this many newtons. Default never.
  factory JointDef.revolute({required Node2D a, required Node2D? b, Vec2? anchorA, Vec2? anchorB, bool? collide, num? breakForce, (num, num)? limits, Motor? motor, Spring? spring}) {
    final it = JSObject();
    it['kind'] = 'revolute'.toJS;
    it['a'] = a.js;
    it['b'] = b == null ? null : b.js;
    if (anchorA != null) it['anchorA'] = anchorA;
    if (anchorB != null) it['anchorB'] = anchorB;
    if (collide != null) it['collide'] = collide.toJS;
    if (breakForce != null) it['breakForce'] = breakForce.toJS;
    if (limits != null) it['limits'] = toPair(limits);
    if (motor != null) it['motor'] = motor;
    if (spring != null) it['spring'] = spring;
    return JointDef._(it);
  }

  /// - [a]: One node with a body.
  /// - [b]: The other node with a body. Null ties `a` to the world.
  /// - [anchorA]: Where the joint holds `a`. Default its center.
  /// - [anchorB]: Where the joint holds `b`. Default the same place in the world as `anchorA`, and for a `distance` joint the center of `b`. Without `b` it is a place in the world, which a `distance` joint has to give.
  /// - [collide]: Whether the two bodies collide with each other. Default false.
  /// - [breakForce]: The joint breaks when it has to hold more than this many newtons. Default never.
  /// - [length]: Default the distance at the start.
  /// - [limits]: A rope is `[0, length]`.
  factory JointDef.distance({required Node2D a, required Node2D? b, Vec2? anchorA, Vec2? anchorB, bool? collide, num? breakForce, num? length, (num, num)? limits, Spring? spring}) {
    final it = JSObject();
    it['kind'] = 'distance'.toJS;
    it['a'] = a.js;
    it['b'] = b == null ? null : b.js;
    if (anchorA != null) it['anchorA'] = anchorA;
    if (anchorB != null) it['anchorB'] = anchorB;
    if (collide != null) it['collide'] = collide.toJS;
    if (breakForce != null) it['breakForce'] = breakForce.toJS;
    if (length != null) it['length'] = length.toJS;
    if (limits != null) it['limits'] = toPair(limits);
    if (spring != null) it['spring'] = spring;
    return JointDef._(it);
  }

  /// - [a]: One node with a body.
  /// - [b]: The other node with a body. Null ties `a` to the world.
  /// - [anchorA]: Where the joint holds `a`. Default its center.
  /// - [anchorB]: Where the joint holds `b`. Default the same place in the world as `anchorA`, and for a `distance` joint the center of `b`. Without `b` it is a place in the world, which a `distance` joint has to give.
  /// - [collide]: Whether the two bodies collide with each other. Default false.
  /// - [breakForce]: The joint breaks when it has to hold more than this many newtons. Default never.
  /// - [axis]: Direction of the line, relative to `a`.
  factory JointDef.prismatic({required Node2D a, required Node2D? b, Vec2? anchorA, Vec2? anchorB, bool? collide, num? breakForce, required Vec2 axis, (num, num)? limits, Motor? motor, Spring? spring}) {
    final it = JSObject();
    it['kind'] = 'prismatic'.toJS;
    it['a'] = a.js;
    it['b'] = b == null ? null : b.js;
    if (anchorA != null) it['anchorA'] = anchorA;
    if (anchorB != null) it['anchorB'] = anchorB;
    if (collide != null) it['collide'] = collide.toJS;
    if (breakForce != null) it['breakForce'] = breakForce.toJS;
    it['axis'] = axis;
    if (limits != null) it['limits'] = toPair(limits);
    if (motor != null) it['motor'] = motor;
    if (spring != null) it['spring'] = spring;
    return JointDef._(it);
  }

  /// - [a]: One node with a body.
  /// - [b]: The other node with a body. Null ties `a` to the world.
  /// - [anchorA]: Where the joint holds `a`. Default its center.
  /// - [anchorB]: Where the joint holds `b`. Default the same place in the world as `anchorA`, and for a `distance` joint the center of `b`. Without `b` it is a place in the world, which a `distance` joint has to give.
  /// - [collide]: Whether the two bodies collide with each other. Default false.
  /// - [breakForce]: The joint breaks when it has to hold more than this many newtons. Default never.
  factory JointDef.weld({required Node2D a, required Node2D? b, Vec2? anchorA, Vec2? anchorB, bool? collide, num? breakForce, Spring? spring}) {
    final it = JSObject();
    it['kind'] = 'weld'.toJS;
    it['a'] = a.js;
    it['b'] = b == null ? null : b.js;
    if (anchorA != null) it['anchorA'] = anchorA;
    if (anchorB != null) it['anchorB'] = anchorB;
    if (collide != null) it['collide'] = collide.toJS;
    if (breakForce != null) it['breakForce'] = breakForce.toJS;
    if (spring != null) it['spring'] = spring;
    return JointDef._(it);
  }

  /// - [a]: One node with a body.
  /// - [b]: The other node with a body. Null ties `a` to the world.
  /// - [anchorA]: Where the joint holds `a`. Default its center.
  /// - [anchorB]: Where the joint holds `b`. Default the same place in the world as `anchorA`, and for a `distance` joint the center of `b`. Without `b` it is a place in the world, which a `distance` joint has to give.
  /// - [collide]: Whether the two bodies collide with each other. Default false.
  /// - [breakForce]: The joint breaks when it has to hold more than this many newtons. Default never.
  /// - [axis]: Direction of the suspension, relative to `a`. Default straight up.
  factory JointDef.wheel({required Node2D a, required Node2D? b, Vec2? anchorA, Vec2? anchorB, bool? collide, num? breakForce, Vec2? axis, (num, num)? limits, Motor? motor, Spring? spring}) {
    final it = JSObject();
    it['kind'] = 'wheel'.toJS;
    it['a'] = a.js;
    it['b'] = b == null ? null : b.js;
    if (anchorA != null) it['anchorA'] = anchorA;
    if (anchorB != null) it['anchorB'] = anchorB;
    if (collide != null) it['collide'] = collide.toJS;
    if (breakForce != null) it['breakForce'] = breakForce.toJS;
    if (axis != null) it['axis'] = axis;
    if (limits != null) it['limits'] = toPair(limits);
    if (motor != null) it['motor'] = motor;
    if (spring != null) it['spring'] = spring;
    return JointDef._(it);
  }

  /// - [a]: One node with a body.
  /// - [b]: The other node with a body. Null ties `a` to the world.
  /// - [anchorA]: Where the joint holds `a`. Default its center.
  /// - [anchorB]: Where the joint holds `b`. Default the same place in the world as `anchorA`, and for a `distance` joint the center of `b`. Without `b` it is a place in the world, which a `distance` joint has to give.
  /// - [collide]: Whether the two bodies collide with each other. Default false.
  /// - [breakForce]: The joint breaks when it has to hold more than this many newtons. Default never.
  /// - [target]: Where to pull it, in the world.
  /// - [maxForce]: The strongest pull in newtons. Default 100 times the weight of the body.
  factory JointDef.mouse({required Node2D a, required Node2D? b, Vec2? anchorA, Vec2? anchorB, bool? collide, num? breakForce, required Vec2 target, num? maxForce, Spring? spring}) {
    final it = JSObject();
    it['kind'] = 'mouse'.toJS;
    it['a'] = a.js;
    it['b'] = b == null ? null : b.js;
    if (anchorA != null) it['anchorA'] = anchorA;
    if (anchorB != null) it['anchorB'] = anchorB;
    if (collide != null) it['collide'] = collide.toJS;
    if (breakForce != null) it['breakForce'] = breakForce.toJS;
    it['target'] = target;
    if (maxForce != null) it['maxForce'] = maxForce.toJS;
    if (spring != null) it['spring'] = spring;
    return JointDef._(it);
  }
}

/// A joint in a scene or prefab, at the body that it holds. It is what `Physics.join` takes, with the
/// name of a node for `b`. `body.joints` has it in the running game.
extension type BodyJointDef._(JSObject _) implements JSObject {
  /// - [b]: The name of the other node with a body, looked for from this one on. Without it, the world holds the node.
  /// - [anchorA]: Where the joint holds this node, in meters from it. Default its center.
  /// - [anchorB]: Where the joint holds `b`, in meters from it. Default the same place in the world as `anchorA`, and for a `distance` joint the center of `b`. Without `b` it is a place in the world, in meters from where this node starts, which a `distance` joint has to give.
  /// - [collide]: Whether the two bodies collide with each other. Default false.
  /// - [breakForce]: The joint breaks when it has to hold more than this many newtons. Default never.
  factory BodyJointDef.revolute({String? b, (num, num)? anchorA, (num, num)? anchorB, bool? collide, num? breakForce, (num, num)? limits, Motor? motor, Spring? spring}) {
    final it = JSObject();
    it['kind'] = 'revolute'.toJS;
    if (b != null) it['b'] = b.toJS;
    if (anchorA != null) it['anchorA'] = toPair(anchorA);
    if (anchorB != null) it['anchorB'] = toPair(anchorB);
    if (collide != null) it['collide'] = collide.toJS;
    if (breakForce != null) it['breakForce'] = breakForce.toJS;
    if (limits != null) it['limits'] = toPair(limits);
    if (motor != null) it['motor'] = motor;
    if (spring != null) it['spring'] = spring;
    return BodyJointDef._(it);
  }

  /// - [b]: The name of the other node with a body, looked for from this one on. Without it, the world holds the node.
  /// - [anchorA]: Where the joint holds this node, in meters from it. Default its center.
  /// - [anchorB]: Where the joint holds `b`, in meters from it. Default the same place in the world as `anchorA`, and for a `distance` joint the center of `b`. Without `b` it is a place in the world, in meters from where this node starts, which a `distance` joint has to give.
  /// - [collide]: Whether the two bodies collide with each other. Default false.
  /// - [breakForce]: The joint breaks when it has to hold more than this many newtons. Default never.
  /// - [length]: Default the distance at the start.
  /// - [limits]: A rope is `[0, length]`.
  factory BodyJointDef.distance({String? b, (num, num)? anchorA, (num, num)? anchorB, bool? collide, num? breakForce, num? length, (num, num)? limits, Spring? spring}) {
    final it = JSObject();
    it['kind'] = 'distance'.toJS;
    if (b != null) it['b'] = b.toJS;
    if (anchorA != null) it['anchorA'] = toPair(anchorA);
    if (anchorB != null) it['anchorB'] = toPair(anchorB);
    if (collide != null) it['collide'] = collide.toJS;
    if (breakForce != null) it['breakForce'] = breakForce.toJS;
    if (length != null) it['length'] = length.toJS;
    if (limits != null) it['limits'] = toPair(limits);
    if (spring != null) it['spring'] = spring;
    return BodyJointDef._(it);
  }

  /// - [b]: The name of the other node with a body, looked for from this one on. Without it, the world holds the node.
  /// - [anchorA]: Where the joint holds this node, in meters from it. Default its center.
  /// - [anchorB]: Where the joint holds `b`, in meters from it. Default the same place in the world as `anchorA`, and for a `distance` joint the center of `b`. Without `b` it is a place in the world, in meters from where this node starts, which a `distance` joint has to give.
  /// - [collide]: Whether the two bodies collide with each other. Default false.
  /// - [breakForce]: The joint breaks when it has to hold more than this many newtons. Default never.
  /// - [axis]: Direction of the line, as seen from the node.
  factory BodyJointDef.prismatic({String? b, (num, num)? anchorA, (num, num)? anchorB, bool? collide, num? breakForce, required (num, num) axis, (num, num)? limits, Motor? motor, Spring? spring}) {
    final it = JSObject();
    it['kind'] = 'prismatic'.toJS;
    if (b != null) it['b'] = b.toJS;
    if (anchorA != null) it['anchorA'] = toPair(anchorA);
    if (anchorB != null) it['anchorB'] = toPair(anchorB);
    if (collide != null) it['collide'] = collide.toJS;
    if (breakForce != null) it['breakForce'] = breakForce.toJS;
    it['axis'] = toPair(axis);
    if (limits != null) it['limits'] = toPair(limits);
    if (motor != null) it['motor'] = motor;
    if (spring != null) it['spring'] = spring;
    return BodyJointDef._(it);
  }

  /// - [b]: The name of the other node with a body, looked for from this one on. Without it, the world holds the node.
  /// - [anchorA]: Where the joint holds this node, in meters from it. Default its center.
  /// - [anchorB]: Where the joint holds `b`, in meters from it. Default the same place in the world as `anchorA`, and for a `distance` joint the center of `b`. Without `b` it is a place in the world, in meters from where this node starts, which a `distance` joint has to give.
  /// - [collide]: Whether the two bodies collide with each other. Default false.
  /// - [breakForce]: The joint breaks when it has to hold more than this many newtons. Default never.
  factory BodyJointDef.weld({String? b, (num, num)? anchorA, (num, num)? anchorB, bool? collide, num? breakForce, Spring? spring}) {
    final it = JSObject();
    it['kind'] = 'weld'.toJS;
    if (b != null) it['b'] = b.toJS;
    if (anchorA != null) it['anchorA'] = toPair(anchorA);
    if (anchorB != null) it['anchorB'] = toPair(anchorB);
    if (collide != null) it['collide'] = collide.toJS;
    if (breakForce != null) it['breakForce'] = breakForce.toJS;
    if (spring != null) it['spring'] = spring;
    return BodyJointDef._(it);
  }

  /// - [b]: The name of the other node with a body, looked for from this one on. Without it, the world holds the node.
  /// - [anchorA]: Where the joint holds this node, in meters from it. Default its center.
  /// - [anchorB]: Where the joint holds `b`, in meters from it. Default the same place in the world as `anchorA`, and for a `distance` joint the center of `b`. Without `b` it is a place in the world, in meters from where this node starts, which a `distance` joint has to give.
  /// - [collide]: Whether the two bodies collide with each other. Default false.
  /// - [breakForce]: The joint breaks when it has to hold more than this many newtons. Default never.
  /// - [axis]: Direction of the suspension, as seen from the node. Default straight up.
  factory BodyJointDef.wheel({String? b, (num, num)? anchorA, (num, num)? anchorB, bool? collide, num? breakForce, (num, num)? axis, (num, num)? limits, Motor? motor, Spring? spring}) {
    final it = JSObject();
    it['kind'] = 'wheel'.toJS;
    if (b != null) it['b'] = b.toJS;
    if (anchorA != null) it['anchorA'] = toPair(anchorA);
    if (anchorB != null) it['anchorB'] = toPair(anchorB);
    if (collide != null) it['collide'] = collide.toJS;
    if (breakForce != null) it['breakForce'] = breakForce.toJS;
    if (axis != null) it['axis'] = toPair(axis);
    if (limits != null) it['limits'] = toPair(limits);
    if (motor != null) it['motor'] = motor;
    if (spring != null) it['spring'] = spring;
    return BodyJointDef._(it);
  }

  /// - [b]: The name of the other node with a body, looked for from this one on. Without it, the world holds the node.
  /// - [anchorA]: Where the joint holds this node, in meters from it. Default its center.
  /// - [anchorB]: Where the joint holds `b`, in meters from it. Default the same place in the world as `anchorA`, and for a `distance` joint the center of `b`. Without `b` it is a place in the world, in meters from where this node starts, which a `distance` joint has to give.
  /// - [collide]: Whether the two bodies collide with each other. Default false.
  /// - [breakForce]: The joint breaks when it has to hold more than this many newtons. Default never.
  /// - [target]: Where to pull it, in meters from where the node starts. Default there.
  /// - [maxForce]: The strongest pull in newtons. Default 100 times the weight of the body.
  factory BodyJointDef.mouse({String? b, (num, num)? anchorA, (num, num)? anchorB, bool? collide, num? breakForce, (num, num)? target, num? maxForce, Spring? spring}) {
    final it = JSObject();
    it['kind'] = 'mouse'.toJS;
    if (b != null) it['b'] = b.toJS;
    if (anchorA != null) it['anchorA'] = toPair(anchorA);
    if (anchorB != null) it['anchorB'] = toPair(anchorB);
    if (collide != null) it['collide'] = collide.toJS;
    if (breakForce != null) it['breakForce'] = breakForce.toJS;
    if (target != null) it['target'] = toPair(target);
    if (maxForce != null) it['maxForce'] = maxForce.toJS;
    if (spring != null) it['spring'] = spring;
    return BodyJointDef._(it);
  }
}

/// A joint in the running game.
extension type Joint._(JSObject _) implements JSObject {
  /// What kind of joint it is.
  JointKind get kind => JointKind.values.byName(_kind);

  /// One node.
  Node2D get a => wrap<Node2D>(_a);

  /// The other node, or null for the world.
  Node2D? get b => switch (_b) { null => null, final it => wrap<Node2D>(it) };

  /// False once it is broken or destroyed, also because one of the bodies is gone or went to
  /// another scene.
  external bool get alive;

  /// Where it is now: the angle of a hinge, the length of a rod, the way along a line. Angles and
  /// ways are 0 at the start.
  external double get value;

  /// Newtons that it had to hold in the last step.
  external double get force;

  /// Where it holds `a` and `b` now, in the world, such as to draw a rope between them.
  (double, double) get ends => fromPair(_ends);

  /// The speed of the motor. Setting it on a joint without a motor throws an error.
  external double get motorSpeed;
  external set motorSpeed(num value);

  /// The smallest and largest `value`, or null.
  (double, double)? get limits => switch (_limits) { null => null, final it => fromPair(it) };
  set limits((num, num)? value) => _limits = switch (value) { null => null, final it => toPair(it) };

  /// The length of a `distance` joint without a load. Other kinds don't use it.
  external double get length;
  external set length(num value);

  /// Moves the target of a `mouse` joint. Other kinds don't use it.
  external void setTarget(num x, num y);

  /// Called when it breaks because of `breakForce`.
  void Function() onBreak(void Function() listener) => callable(_onBreak(listener.toJS));

  /// Takes the joint away.
  external void destroy();

  @JS('kind')
  external String get _kind;
  @JS('a')
  external JSObject get _a;
  @JS('b')
  external JSObject? get _b;
  @JS('ends')
  external JSArray<JSNumber> get _ends;
  @JS('limits')
  external JSArray<JSNumber>? get _limits;
  @JS('limits')
  external set _limits(JSArray<JSNumber>? value);
  @JS('onBreak')
  external JSFunction _onBreak(JSFunction listener);
}

/// The physics of one scene.
extension type PhysicsWorld._(JSObject _) implements JSObject {
  /// m/s². Positive y pulls down. Can be changed while the game runs.
  external Vec2 get gravity;

  /// Stops physics and `onFixedUpdate` while the rest of the game goes on.
  external bool get paused;
  external set paused(bool value);

  /// How fast bodies have to hit each other for `onHit`, in m/s. Default 1.
  external double get hitSpeed;
  external set hitSpeed(num value);

  /// The nearest solid shape on the line between two points, or null. Shapes that the line starts in
  /// don't count.
  ///
  /// - [collidesWith]: Only shapes of these categories. Default all.
  /// - [ignore]: Leaves out the body of this node, mostly the one that asks.
  /// - [triggers]: Also finds triggers. Default false.
  RayHit? raycast(num fromX, num fromY, num toX, num toY, {List<String>? collidesWith, Node2D? ignore, bool? triggers}) {
    final it = JSObject();
    if (collidesWith != null) it['collidesWith'] = [for (final each in collidesWith) each.toJS].toJS;
    if (ignore != null) it['ignore'] = ignore.js;
    if (triggers != null) it['triggers'] = triggers.toJS;
    return _raycast(fromX, fromY, toX, toY, it);
  }

  /// Everything on the line, the nearest first.
  ///
  /// - [collidesWith]: Only shapes of these categories. Default all.
  /// - [ignore]: Leaves out the body of this node, mostly the one that asks.
  /// - [triggers]: Also finds triggers. Default false.
  List<RayHit> raycastAll(num fromX, num fromY, num toX, num toY, {List<String>? collidesWith, Node2D? ignore, bool? triggers}) {
    final it = JSObject();
    if (collidesWith != null) it['collidesWith'] = [for (final each in collidesWith) each.toJS].toJS;
    if (ignore != null) it['ignore'] = ignore.js;
    if (triggers != null) it['triggers'] = triggers.toJS;
    return _raycastAll(fromX, fromY, toX, toY, it).toDart;
  }

  /// Moves a circle, capsule, box or polygon along a line and returns the first hit, or null. What it
  /// touches at the start is hit at the distance 0.
  ///
  /// - [collidesWith]: Only shapes of these categories. Default all.
  /// - [ignore]: Leaves out the body of this node, mostly the one that asks.
  /// - [triggers]: Also finds triggers. Default false.
  RayHit? castShape(ShapeDef shape, num fromX, num fromY, num toX, num toY, {List<String>? collidesWith, Node2D? ignore, bool? triggers}) {
    final it = JSObject();
    if (collidesWith != null) it['collidesWith'] = [for (final each in collidesWith) each.toJS].toJS;
    if (ignore != null) it['ignore'] = ignore.js;
    if (triggers != null) it['triggers'] = triggers.toJS;
    return _castShape(shape, fromX, fromY, toX, toY, it);
  }

  /// The nodes whose bodies are at a point. The ground of a tilemap is made of chains, which have no
  /// inside: ask the tilemap itself which tile is there.
  ///
  /// - [collidesWith]: Only shapes of these categories. Default all.
  /// - [ignore]: Leaves out the body of this node, mostly the one that asks.
  /// - [triggers]: Also finds triggers. Default false.
  List<Node2D> nodesAt(num x, num y, {List<String>? collidesWith, Node2D? ignore, bool? triggers}) {
    final it = JSObject();
    if (collidesWith != null) it['collidesWith'] = [for (final each in collidesWith) each.toJS].toJS;
    if (ignore != null) it['ignore'] = ignore.js;
    if (triggers != null) it['triggers'] = triggers.toJS;
    return [for (final each in _nodesAt(x, y, it).toDart) wrap<Node2D>(each)];
  }

  /// The nodes whose bodies touch a circle.
  ///
  /// - [collidesWith]: Only shapes of these categories. Default all.
  /// - [ignore]: Leaves out the body of this node, mostly the one that asks.
  /// - [triggers]: Also finds triggers. Default false.
  List<Node2D> nodesInCircle(num x, num y, num radius, {List<String>? collidesWith, Node2D? ignore, bool? triggers}) {
    final it = JSObject();
    if (collidesWith != null) it['collidesWith'] = [for (final each in collidesWith) each.toJS].toJS;
    if (ignore != null) it['ignore'] = ignore.js;
    if (triggers != null) it['triggers'] = triggers.toJS;
    return [for (final each in _nodesInCircle(x, y, radius, it).toDart) wrap<Node2D>(each)];
  }

  /// The nodes whose bodies touch a rectangle. `x` and `y` are its center.
  ///
  /// - [collidesWith]: Only shapes of these categories. Default all.
  /// - [ignore]: Leaves out the body of this node, mostly the one that asks.
  /// - [triggers]: Also finds triggers. Default false.
  List<Node2D> nodesInBox(num x, num y, num width, num height, {List<String>? collidesWith, Node2D? ignore, bool? triggers}) {
    final it = JSObject();
    if (collidesWith != null) it['collidesWith'] = [for (final each in collidesWith) each.toJS].toJS;
    if (ignore != null) it['ignore'] = ignore.js;
    if (triggers != null) it['triggers'] = triggers.toJS;
    return [for (final each in _nodesInBox(x, y, width, height, it).toDart) wrap<Node2D>(each)];
  }

  /// Connects two bodies. The joint ends with either of them.
  external Joint join(JointDef def);

  /// Pushes everything near a point away from it.
  ///
  /// - [position]: The middle, in the world.
  /// - [radius]: Bodies this near get the full push.
  /// - [falloff]: How much farther out the push fades to nothing. Default 0.
  /// - [impulse]: Newton seconds per meter of the side that faces the explosion. Negative pulls.
  /// - [collidesWith]: Categories that are pushed. Default all.
  void explode({required Vec2 position, required num radius, num? falloff, required num impulse, List<String>? collidesWith}) {
    final it = JSObject();
    it['position'] = position;
    it['radius'] = radius.toJS;
    if (falloff != null) it['falloff'] = falloff.toJS;
    it['impulse'] = impulse.toJS;
    if (collidesWith != null) it['collidesWith'] = [for (final each in collidesWith) each.toJS].toJS;
    _explode(it);
  }

  @JS('raycast')
  external RayHit? _raycast(num fromX, num fromY, num toX, num toY, [JSObject settings]);
  @JS('raycastAll')
  external JSArray<RayHit> _raycastAll(num fromX, num fromY, num toX, num toY, [JSObject settings]);
  @JS('castShape')
  external RayHit? _castShape(ShapeDef shape, num fromX, num fromY, num toX, num toY, [JSObject settings]);
  @JS('nodesAt')
  external JSArray<JSObject> _nodesAt(num x, num y, [JSObject settings]);
  @JS('nodesInCircle')
  external JSArray<JSObject> _nodesInCircle(num x, num y, num radius, [JSObject settings]);
  @JS('nodesInBox')
  external JSArray<JSObject> _nodesInBox(num x, num y, num width, num height, [JSObject settings]);
  @JS('explode')
  external void _explode([JSObject settings]);
}

/// An image that is ready to be drawn. `Assets.texture(path)` returns it.
extension type Texture._(JSObject _) implements JSObject {
  /// Pixels.
  external int get width;

  /// Pixels.
  external int get height;
}

/// A pixel rectangle inside a texture.
extension type Frame._(JSObject _) implements JSObject {
  /// Left edge.
  external double get x;

  /// Top edge.
  external double get y;

  /// Pixels.
  external double get width;

  /// Pixels.
  external double get height;
}

/// Pixels at each side of an image.
extension type Edges._(JSObject _) implements JSObject {
  /// Makes one.
  factory Edges({required num left, required num top, required num right, required num bottom}) {
    final it = JSObject();
    it['left'] = left.toJS;
    it['top'] = top.toJS;
    it['right'] = right.toJS;
    it['bottom'] = bottom.toJS;
    return Edges._(it);
  }

  /// From the left.
  external double get left;

  /// From the top.
  external double get top;

  /// From the right.
  external double get right;

  /// From the bottom.
  external double get bottom;
}

/// What a sprite is made from.
final class SpriteDef extends PartDef<Sprite> {
  /// What a sprite is made from.
  ///
  /// - [texture]: Path of the image.
  /// - [frame]: The part of the image to show: pixels, or the name of a slice. Default all of it. The slices are in the `.sheet` file beside the image. One can have edges and an anchor, for example from Aseprite.
  /// - [size]: Width and height in meters. By default the size in pixels / `pixelsPerMeter`.
  /// - [anchor]: The point of the image that sits at the node, 0 to 1. By default the one of the slice or of the image, which its `.sheet` file has, or [0.5, 0.5].
  /// - [flipX]: Default false.
  /// - [flipY]: Default false.
  /// - [tint]: `#RRGGBB`. Default white, which leaves the image as it is.
  /// - [alpha]: 0 to 1. Default 1.
  /// - [blend]: Default `normal`.
  /// - [fit]: Default `stretch`.
  /// - [edges]: The corners for `nineSlice` and `nineTile`. By default those of the slice.
  /// - [normalMap]: An image whose colors say which way the surface faces, for lights: red is right, green is up and blue is ahead. It is laid out like the texture, and can have another size. Without one, light falls on the sprite evenly.
  SpriteDef({required String texture, Object? frame, (num, num)? size, (num, num)? anchor, bool? flipX, bool? flipY, String? tint, num? alpha, BlendMode? blend, SpriteFit? fit, Edges? edges, String? normalMap}) : super(ComponentName.sprite, JSObject()) {
    final it = js;
    it['texture'] = texture.toJS;
    if (frame != null) it['frame'] = toAny(frame);
    if (size != null) it['size'] = toPair(size);
    if (anchor != null) it['anchor'] = toPair(anchor);
    if (flipX != null) it['flipX'] = flipX.toJS;
    if (flipY != null) it['flipY'] = flipY.toJS;
    if (tint != null) it['tint'] = tint.toJS;
    if (alpha != null) it['alpha'] = alpha.toJS;
    if (blend != null) it['blend'] = blend.name.toJS;
    if (fit != null) it['fit'] = fit.name.toJS;
    if (edges != null) it['edges'] = edges;
    if (normalMap != null) it['normalMap'] = normalMap.toJS;
  }
}

/// The image that a node shows, at the node's place.
extension type Sprite._(JSObject _) implements JSObject {
  /// Multiplied with the picture. White, `0xffffff`, leaves it as it is.
  external int get tint;
  external set tint(int value);

  /// 0 is invisible, 1 is solid. It doesn't pass on to the nodes below; `node.opacity` does.
  external double get alpha;
  external set alpha(num value);

  /// How it is mixed with what is behind it.
  BlendMode get blend => BlendMode.values.byName(_blend);
  set blend(BlendMode value) => _blend = value.name;

  /// The whole image.
  external Texture get texture;
  external set texture(Texture value);

  /// The part to show, or null for all of it. It can be set to the name of a slice from the asset
  /// editor. An `Animator` changes it. That leaves `edges` and `anchor` as they are.
  dynamic get frame => fromAny(_frame);
  set frame(Object? value) => _frame = toAny(value);

  /// Meters, before the scale of the node. Until it is set, it comes from the pixels of the frame
  /// or texture and the project's `pixelsPerMeter`, and changes along with them.
  external double get width;
  external set width(num value);

  /// Like `width`.
  external double get height;
  external set height(num value);

  /// The point of the image that sits at the node, 0 to 1. (0.5, 0.5) is the center.
  external Vec2 get anchor;

  /// Mirrors it left to right.
  external bool get flipX;
  external set flipX(bool value);

  /// Mirrors it top to bottom.
  external bool get flipY;
  external set flipY(bool value);

  /// How the image fills `width` and `height`.
  SpriteFit get fit => SpriteFit.values.byName(_fit);
  set fit(SpriteFit value) => _fit = value.name;

  /// The corners for `nineSlice` and `nineTile`.
  external Edges? get edges;
  external set edges(Edges? value);

  /// Moves the image inside a sprite with the fit `tile`, in meters.
  external Vec2 get tileOffset;

  /// An image whose colors say which way the surface faces, for lights: red is right, green is up and
  /// blue is ahead. It is laid out like the texture, and turns and flips along with the sprite. Null
  /// lets light fall on the sprite evenly.
  external Texture? get normalMap;
  external set normalMap(Texture? value);

  @JS('blend')
  external String get _blend;
  @JS('blend')
  external set _blend(String value);
  @JS('frame')
  external JSAny? get _frame;
  @JS('frame')
  external set _frame(JSAny? value);
  @JS('fit')
  external String get _fit;
  @JS('fit')
  external set _fit(String value);
}

/// What text is made from.
final class TextDef extends PartDef<Text> {
  /// What text is made from.
  ///
  /// - [text]: The words. `\n` starts a new line.
  /// - [font]: Path of a font, or of a bitmap font. Default the project's font.
  /// - [size]: Height of a line in meters. Default 0.5.
  /// - [color]: `#RRGGBB`. Default white.
  /// - [align]: Default `center`.
  /// - [wrap]: Lines longer than this many meters go on in the next one. Default never.
  /// - [outline]: A line around the letters: its color, `#RRGGBB`, and its width in meters. Bitmap fonts have none.
  /// - [visibleLetters]: Shows only so many letters. Default all.
  TextDef({required String text, String? font, num? size, String? color, TextAlign? align, num? wrap, TextOutlineDef? outline, int? visibleLetters}) : super(ComponentName.text, JSObject()) {
    final it = js;
    it['text'] = text.toJS;
    if (font != null) it['font'] = font.toJS;
    if (size != null) it['size'] = size.toJS;
    if (color != null) it['color'] = color.toJS;
    if (align != null) it['align'] = align.name.toJS;
    if (wrap != null) it['wrap'] = wrap.toJS;
    if (outline != null) it['outline'] = outline;
    if (visibleLetters != null) it['visibleLetters'] = visibleLetters.toJS;
  }
}

/// Text in the world, with its middle at the height of the node. For text on the screen, use a
/// `label` of the user interface.
extension type Text._(JSObject _) implements JSObject {
  /// Multiplied with the picture. White, `0xffffff`, leaves it as it is.
  external int get tint;
  external set tint(int value);

  /// 0 is invisible, 1 is solid. It doesn't pass on to the nodes below; `node.opacity` does.
  external double get alpha;
  external set alpha(num value);

  /// How it is mixed with what is behind it.
  BlendMode get blend => BlendMode.values.byName(_blend);
  set blend(BlendMode value) => _blend = value.name;

  /// The words.
  external String get text;
  external set text(String value);

  /// Path of the font.
  external String get font;
  external set font(String value);

  /// Height of a line in meters.
  external double get size;
  external set size(num value);

  /// The color of the letters.
  external int get color;
  external set color(int value);

  /// `left` begins at the node, `right` ends there, and `center` has its middle there.
  TextAlign get align => TextAlign.values.byName(_align);
  set align(TextAlign value) => _align = value.name;

  /// Lines longer than this many meters go on in the next one. Null is never.
  external double? get wrap;
  external set wrap(num? value);

  /// Shows only so many letters, for text that appears bit by bit. Null shows all.
  external int? get visibleLetters;
  external set visibleLetters(int? value);

  /// How many letters it has, for `visibleLetters`.
  external int get letterCount;

  /// A line around the letters, or null. Bitmap fonts have none.
  external TextOutline? get outline;
  external set outline(TextOutline? value);

  /// How wide the text is now, in meters.
  external double get width;

  /// How high the text is now, in meters.
  external double get height;

  @JS('blend')
  external String get _blend;
  @JS('blend')
  external set _blend(String value);
  @JS('align')
  external String get _align;
  @JS('align')
  external set _align(String value);
}

/// What a drawing is made from. A script draws the rest.
final class DrawingDef extends PartDef<Drawing> {
  /// What a drawing is made from. A script draws the rest.
  ///
  /// - [alpha]: 0 to 1. Default 1.
  /// - [blend]: Default `normal`.
  DrawingDef({num? alpha, BlendMode? blend}) : super(ComponentName.drawing, JSObject()) {
    final it = js;
    if (alpha != null) it['alpha'] = alpha.toJS;
    if (blend != null) it['blend'] = blend.name.toJS;
  }
}

/// Lines and shapes at the node, in meters. They stay until `clear`, so draw again only when
/// something changes. Every call returns the drawing, so calls can follow each other.
extension type Drawing._(JSObject _) implements JSObject {
  /// Multiplied with the picture. White, `0xffffff`, leaves it as it is.
  external int get tint;
  external set tint(int value);

  /// 0 is invisible, 1 is solid. It doesn't pass on to the nodes below; `node.opacity` does.
  external double get alpha;
  external set alpha(num value);

  /// How it is mixed with what is behind it.
  BlendMode get blend => BlendMode.values.byName(_blend);
  set blend(BlendMode value) => _blend = value.name;

  /// Takes everything away.
  external Drawing clear();

  /// A line through these points.
  ///
  /// - [fill]: Color of the inside.
  /// - [fillAlpha]: 0 to 1. Default 1.
  /// - [stroke]: Color of the line.
  /// - [lineWidth]: Meters. Default 0.05.
  Drawing line(List<Vec2> points, {int? fill, num? fillAlpha, int? stroke, num? lineWidth}) {
    final it = JSObject();
    if (fill != null) it['fill'] = fill.toJS;
    if (fillAlpha != null) it['fillAlpha'] = fillAlpha.toJS;
    if (stroke != null) it['stroke'] = stroke.toJS;
    if (lineWidth != null) it['lineWidth'] = lineWidth.toJS;
    return _line(points.toJS, it);
  }

  /// A rectangle. `x` and `y` are the top left corner.
  ///
  /// - [fill]: Color of the inside.
  /// - [fillAlpha]: 0 to 1. Default 1.
  /// - [stroke]: Color of the line.
  /// - [lineWidth]: Meters. Default 0.05.
  /// - [corner]:
  Drawing rect(num x, num y, num width, num height, {int? fill, num? fillAlpha, int? stroke, num? lineWidth, num? corner}) {
    final it = JSObject();
    if (fill != null) it['fill'] = fill.toJS;
    if (fillAlpha != null) it['fillAlpha'] = fillAlpha.toJS;
    if (stroke != null) it['stroke'] = stroke.toJS;
    if (lineWidth != null) it['lineWidth'] = lineWidth.toJS;
    if (corner != null) it['corner'] = corner.toJS;
    return _rect(x, y, width, height, it);
  }

  /// A circle.
  ///
  /// - [fill]: Color of the inside.
  /// - [fillAlpha]: 0 to 1. Default 1.
  /// - [stroke]: Color of the line.
  /// - [lineWidth]: Meters. Default 0.05.
  Drawing circle(num x, num y, num radius, {int? fill, num? fillAlpha, int? stroke, num? lineWidth}) {
    final it = JSObject();
    if (fill != null) it['fill'] = fill.toJS;
    if (fillAlpha != null) it['fillAlpha'] = fillAlpha.toJS;
    if (stroke != null) it['stroke'] = stroke.toJS;
    if (lineWidth != null) it['lineWidth'] = lineWidth.toJS;
    return _circle(x, y, radius, it);
  }

  /// Part of a ring, from one angle clockwise to another.
  ///
  /// - [fill]: Color of the inside.
  /// - [fillAlpha]: 0 to 1. Default 1.
  /// - [stroke]: Color of the line.
  /// - [lineWidth]: Meters. Default 0.05.
  Drawing arc(num x, num y, num radius, num from, num to, {int? fill, num? fillAlpha, int? stroke, num? lineWidth}) {
    final it = JSObject();
    if (fill != null) it['fill'] = fill.toJS;
    if (fillAlpha != null) it['fillAlpha'] = fillAlpha.toJS;
    if (stroke != null) it['stroke'] = stroke.toJS;
    if (lineWidth != null) it['lineWidth'] = lineWidth.toJS;
    return _arc(x, y, radius, from, to, it);
  }

  /// A closed shape through these points.
  ///
  /// - [fill]: Color of the inside.
  /// - [fillAlpha]: 0 to 1. Default 1.
  /// - [stroke]: Color of the line.
  /// - [lineWidth]: Meters. Default 0.05.
  Drawing polygon(List<Vec2> points, {int? fill, num? fillAlpha, int? stroke, num? lineWidth}) {
    final it = JSObject();
    if (fill != null) it['fill'] = fill.toJS;
    if (fillAlpha != null) it['fillAlpha'] = fillAlpha.toJS;
    if (stroke != null) it['stroke'] = stroke.toJS;
    if (lineWidth != null) it['lineWidth'] = lineWidth.toJS;
    return _polygon(points.toJS, it);
  }

  @JS('blend')
  external String get _blend;
  @JS('blend')
  external set _blend(String value);
  @JS('line')
  external Drawing _line(JSArray<Vec2> points, [JSObject settings]);
  @JS('rect')
  external Drawing _rect(num x, num y, num width, num height, [JSObject settings]);
  @JS('circle')
  external Drawing _circle(num x, num y, num radius, [JSObject settings]);
  @JS('arc')
  external Drawing _arc(num x, num y, num radius, num from, num to, [JSObject settings]);
  @JS('polygon')
  external Drawing _polygon(JSArray<Vec2> points, [JSObject settings]);
}

/// What a trail is made from.
final class TrailDef extends PartDef<Trail> {
  /// What a trail is made from.
  ///
  /// - [lifetime]: How many seconds a point of the trail lasts. Default 0.5.
  /// - [width]: Meters, from the newest to the oldest point. Default [0.2, 0].
  /// - [color]: Colors from the newest to the oldest point. Default white.
  /// - [alpha]: From the newest to the oldest point, 0 to 1. Default [1, 0].
  /// - [texture]: An image that is stretched along the trail, its left side at the newest point.
  /// - [blend]: Default `normal`.
  TrailDef({num? lifetime, List<num>? width, List<String>? color, List<num>? alpha, String? texture, BlendMode? blend}) : super(ComponentName.trail, JSObject()) {
    final it = js;
    if (lifetime != null) it['lifetime'] = lifetime.toJS;
    if (width != null) it['width'] = toNumbers(width);
    if (color != null) it['color'] = [for (final each in color) each.toJS].toJS;
    if (alpha != null) it['alpha'] = toNumbers(alpha);
    if (texture != null) it['texture'] = texture.toJS;
    if (blend != null) it['blend'] = blend.name.toJS;
  }
}

/// A ribbon that follows the node, such as the swing of a sword or smoke.
extension type Trail._(JSObject _) implements JSObject {
  /// False stops adding to it. What is there fades out.
  external bool get active;
  external set active(bool value);

  /// How many seconds a point lasts.
  external double get lifetime;
  external set lifetime(num value);

  /// Meters, from the newest to the oldest point.
  List<double> get width => fromRamp(_width);
  set width(List<num> value) => _width = toNumbers(value);

  /// From the newest to the oldest point.
  List<int> get color => [for (final each in listed<JSNumber>(_color)) each.toDartInt];
  set color(List<int> value) => _color = [for (final each in value) each.toJS].toJS;

  /// From the newest to the oldest point, 0 to 1.
  List<double> get alpha => fromRamp(_alpha);
  set alpha(List<num> value) => _alpha = toNumbers(value);

  /// How it is mixed with what is behind it.
  BlendMode get blend => BlendMode.values.byName(_blend);
  set blend(BlendMode value) => _blend = value.name;

  /// Takes the whole trail away, for example before a teleport.
  external void clear();

  @JS('width')
  external JSAny get _width;
  @JS('width')
  external set _width(JSAny value);
  @JS('color')
  external JSAny get _color;
  @JS('color')
  external set _color(JSAny value);
  @JS('alpha')
  external JSAny get _alpha;
  @JS('alpha')
  external set _alpha(JSAny value);
  @JS('blend')
  external String get _blend;
  @JS('blend')
  external set _blend(String value);
}

/// How a background layer moves.
final class ParallaxDef extends PartDef<Parallax> {
  /// How a background layer moves.
  ///
  /// - [factor]: 1 moves with the world, 0 stays with the camera. 0.5 looks far away. Default [0.5, 0.5].
  /// - [repeat]: Repeats the picture without end, sideways, up and down, or both. Default `none`.
  /// - [drift]: Moves on its own, in m/s, such as clouds. Default [0, 0].
  ParallaxDef({(num, num)? factor, ParallaxRepeat? repeat, (num, num)? drift}) : super(ComponentName.parallax, JSObject()) {
    final it = js;
    if (factor != null) it['factor'] = toPair(factor);
    if (repeat != null) it['repeat'] = repeat.name.toJS;
    if (drift != null) it['drift'] = toPair(drift);
  }
}

/// Moves a node and those below it against the camera, to look farther away or nearer.
extension type Parallax._(JSObject _) implements JSObject {
  /// 1 moves with the world, 0 stays with the camera. More than 1 is in front.
  external Vec2 get factor;

  /// Repeats the picture without end.
  ParallaxRepeat get repeat => ParallaxRepeat.values.byName(_repeat);
  set repeat(ParallaxRepeat value) => _repeat = value.name;

  /// Moves on its own, in m/s.
  external Vec2 get drift;

  @JS('repeat')
  external String get _repeat;
  @JS('repeat')
  external set _repeat(String value);
}

/// A drawing layer from the project settings.
extension type Layer._(JSObject _) implements JSObject {
  /// The layer's name.
  external String get name;

  /// Nodes on the layer start at this z, which is a whole number like theirs.
  external int get z;

  /// Hides everything on the layer.
  external bool get visible;
  external set visible(bool value);

  /// `z` draws in the order of the scene tree. `y` draws nodes that are lower on the screen later,
  /// for games seen from above. Each node counts by itself there, so give a character that is made of
  /// parts `drawsAsOne`.
  SortBy get sortBy => SortBy.values.byName(_sortBy);
  set sortBy(SortBy value) => _sortBy = value.name;

  /// Changes how the whole layer looks.
  external EffectList get effects;

  @JS('sortBy')
  external String get _sortBy;
  @JS('sortBy')
  external set _sortBy(String value);
}

/// How the game is drawn.
final Graphics = GraphicsApi._(engine['Graphics'] as JSObject);

/// What [Graphics] can do.
extension type GraphicsApi._(JSObject _) implements JSObject {
  /// What draws the game in this browser.
  GraphicsBackend get backend => GraphicsBackend.values.byName(_backend);

  /// Whether this browser and graphics API can do something.
  bool supports(GraphicsFeature feature) => _supports(feature.name);

  /// The color behind everything.
  external int get background;
  external set background(int value);

  /// How many pixels of an image make a meter. It is set in the project settings.
  external double get pixelsPerMeter;

  /// A layer from the project settings. Throws if there is none with this name.
  external Layer layer(String name);

  /// All layers, the ones at the back first.
  List<Layer> get layers => _layers.toDart;

  /// Takes a picture of the game, as the bytes of a PNG file.
  Future<Uint8List> screenshot() async {
    final blob = await _screenshot().toDart;
    return (await blob.callMethod<JSPromise<JSArrayBuffer>>('arrayBuffer'.toJS).toDart).toDart.asUint8List();
  }

  @JS('screenshot')
  external JSPromise<JSObject> _screenshot();

  /// Makes a texture that a camera can draw on, in whole pixels:
  /// `node.camera.texture = Graphics.createCameraTexture(160, 90)`.
  external Texture createCameraTexture(int width, int height);

  /// Draws a node and those below it into a new texture, for example for a map or a photo.
  Future<Texture> capture(Node2D node, [Rect? area]) {
    if (area == null) return _capture(node.js).toDart;
    return _capture(node.js, area).toDart;
  }

  @JS('backend')
  external String get _backend;
  @JS('supports')
  external bool _supports(String feature);
  @JS('layers')
  external JSArray<Layer> get _layers;
  @JS('capture')
  external JSPromise<Texture> _capture(JSObject node, [Rect area]);
}

/// Changes how something looks after it is drawn. All settings can be changed at any time.
extension type Effect._(JSObject _) implements JSObject {

  /// False turns it off without taking it away.
  external bool get enabled;
  external set enabled(bool value);
}

/// The effects of a node, a layer or a camera. The first runs first.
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

/// Makes the edges soft.
extension type BlurEffect._(JSObject _) implements Effect, JSObject {
  /// Meters.
  external double get radius;
  external set radius(num value);
}

/// Shines around the edges.
extension type GlowEffect._(JSObject _) implements Effect, JSObject {
  /// The color of the glow.
  external int get color;
  external set color(int value);

  /// Meters.
  external double get radius;
  external set radius(num value);

  /// 1 is normal.
  external double get strength;
  external set strength(num value);
}

/// A line around the picture.
extension type OutlineEffect._(JSObject _) implements Effect, JSObject {
  /// The color of the line.
  external int get color;
  external set color(int value);

  /// Meters.
  external double get width;
  external set width(num value);
}

/// A shadow behind the picture.
extension type DropShadowEffect._(JSObject _) implements Effect, JSObject {
  /// The color of the shadow.
  external int get color;
  external set color(int value);

  /// To the right, in meters.
  external double get x;
  external set x(num value);

  /// Down, in meters.
  external double get y;
  external set y(num value);

  /// 0 to 1.
  external double get alpha;
  external set alpha(num value);
}

/// Changes all colors. 1 leaves each setting as it is, except `hue`.
extension type ColorEffect._(JSObject _) implements Effect, JSObject {
  /// 0 is black.
  external double get brightness;
  external set brightness(num value);

  /// 0 is gray.
  external double get contrast;
  external set contrast(num value);

  /// 0 is black and white.
  external double get saturation;
  external set saturation(num value);

  /// Turns the colors around the color wheel, in radians.
  external double get hue;
  external set hue(num value);
}

/// Covers the picture with one color, such as a white flash when something is hit.
extension type FlashEffect._(JSObject _) implements Effect, JSObject {
  /// The color.
  external int get color;
  external set color(int value);

  /// 0 to 1.
  external double get amount;
  external set amount(num value);
}

/// Makes the picture vanish or appear in pieces.
extension type DissolveEffect._(JSObject _) implements Effect, JSObject {
  /// 0 shows all of it, 1 none.
  external double get amount;
  external set amount(num value);

  /// The color of the edge that is vanishing.
  external int get edgeColor;
  external set edgeColor(int value);
}

/// Lets the brightest parts shine over the rest.
extension type BloomEffect._(JSObject _) implements Effect, JSObject {
  /// How bright something must be, 0 to 1.
  external double get threshold;
  external set threshold(num value);

  /// 1 is normal.
  external double get strength;
  external set strength(num value);
}

/// An effect with a single setting.
extension type AmountEffect._(JSObject _) implements Effect, JSObject {
  /// How strong it is. 0 has no effect.
  external double get amount;
  external set amount(num value);
}

/// Makes the ready-made effects: `effects.add(Effects.outline(color: 0xffffff))`.
final Effects = EffectsApi._(engine['Effects'] as JSObject);

/// What [Effects] can do.
extension type EffectsApi._(JSObject _) implements JSObject {
  /// Makes the edges soft.
  ///
  /// - [radius]: Meters.
  /// - [enabled]: False turns it off without taking it away.
  BlurEffect blur({num? radius, bool? enabled}) {
    final it = JSObject();
    if (radius != null) it['radius'] = radius.toJS;
    if (enabled != null) it['enabled'] = enabled.toJS;
    return _blur(it);
  }

  /// Shines around the edges.
  ///
  /// - [color]: The color of the glow.
  /// - [radius]: Meters.
  /// - [strength]: 1 is normal.
  /// - [enabled]: False turns it off without taking it away.
  GlowEffect glow({int? color, num? radius, num? strength, bool? enabled}) {
    final it = JSObject();
    if (color != null) it['color'] = color.toJS;
    if (radius != null) it['radius'] = radius.toJS;
    if (strength != null) it['strength'] = strength.toJS;
    if (enabled != null) it['enabled'] = enabled.toJS;
    return _glow(it);
  }

  /// Draws a line around the picture.
  ///
  /// - [color]: The color of the line.
  /// - [width]: Meters.
  /// - [enabled]: False turns it off without taking it away.
  OutlineEffect outline({int? color, num? width, bool? enabled}) {
    final it = JSObject();
    if (color != null) it['color'] = color.toJS;
    if (width != null) it['width'] = width.toJS;
    if (enabled != null) it['enabled'] = enabled.toJS;
    return _outline(it);
  }

  /// Draws a shadow behind the picture.
  ///
  /// - [color]: The color of the shadow.
  /// - [x]: To the right, in meters.
  /// - [y]: Down, in meters.
  /// - [alpha]: 0 to 1.
  /// - [enabled]: False turns it off without taking it away.
  DropShadowEffect dropShadow({int? color, num? x, num? y, num? alpha, bool? enabled}) {
    final it = JSObject();
    if (color != null) it['color'] = color.toJS;
    if (x != null) it['x'] = x.toJS;
    if (y != null) it['y'] = y.toJS;
    if (alpha != null) it['alpha'] = alpha.toJS;
    if (enabled != null) it['enabled'] = enabled.toJS;
    return _dropShadow(it);
  }

  /// Changes brightness, contrast, saturation and hue.
  ///
  /// - [brightness]: 0 is black.
  /// - [contrast]: 0 is gray.
  /// - [saturation]: 0 is black and white.
  /// - [hue]: Turns the colors around the color wheel, in radians.
  /// - [enabled]: False turns it off without taking it away.
  ColorEffect color({num? brightness, num? contrast, num? saturation, num? hue, bool? enabled}) {
    final it = JSObject();
    if (brightness != null) it['brightness'] = brightness.toJS;
    if (contrast != null) it['contrast'] = contrast.toJS;
    if (saturation != null) it['saturation'] = saturation.toJS;
    if (hue != null) it['hue'] = hue.toJS;
    if (enabled != null) it['enabled'] = enabled.toJS;
    return _color(it);
  }

  /// Covers the picture with one color.
  ///
  /// - [color]: The color.
  /// - [amount]: 0 to 1.
  /// - [enabled]: False turns it off without taking it away.
  FlashEffect flash({int? color, num? amount, bool? enabled}) {
    final it = JSObject();
    if (color != null) it['color'] = color.toJS;
    if (amount != null) it['amount'] = amount.toJS;
    if (enabled != null) it['enabled'] = enabled.toJS;
    return _flash(it);
  }

  /// Makes the picture vanish in pieces.
  ///
  /// - [amount]: 0 shows all of it, 1 none.
  /// - [edgeColor]: The color of the edge that is vanishing.
  /// - [enabled]: False turns it off without taking it away.
  DissolveEffect dissolve({num? amount, int? edgeColor, bool? enabled}) {
    final it = JSObject();
    if (amount != null) it['amount'] = amount.toJS;
    if (edgeColor != null) it['edgeColor'] = edgeColor.toJS;
    if (enabled != null) it['enabled'] = enabled.toJS;
    return _dissolve(it);
  }

  /// Lets bright parts shine. Mostly for a camera.
  ///
  /// - [threshold]: How bright something must be, 0 to 1.
  /// - [strength]: 1 is normal.
  /// - [enabled]: False turns it off without taking it away.
  BloomEffect bloom({num? threshold, num? strength, bool? enabled}) {
    final it = JSObject();
    if (threshold != null) it['threshold'] = threshold.toJS;
    if (strength != null) it['strength'] = strength.toJS;
    if (enabled != null) it['enabled'] = enabled.toJS;
    return _bloom(it);
  }

  /// Makes large pixels. `amount` is their size in meters.
  ///
  /// - [amount]: How strong it is. 0 has no effect.
  /// - [enabled]: False turns it off without taking it away.
  AmountEffect pixelate({num? amount, bool? enabled}) {
    final it = JSObject();
    if (amount != null) it['amount'] = amount.toJS;
    if (enabled != null) it['enabled'] = enabled.toJS;
    return _pixelate(it);
  }

  /// Bends the picture in moving waves, such as under water.
  ///
  /// - [amount]: How strong it is. 0 has no effect.
  /// - [enabled]: False turns it off without taking it away.
  AmountEffect wave({num? amount, bool? enabled}) {
    final it = JSObject();
    if (amount != null) it['amount'] = amount.toJS;
    if (enabled != null) it['enabled'] = enabled.toJS;
    return _wave(it);
  }

  /// Bends the top to and fro, such as grass in the wind.
  ///
  /// - [amount]: How strong it is. 0 has no effect.
  /// - [enabled]: False turns it off without taking it away.
  AmountEffect sway({num? amount, bool? enabled}) {
    final it = JSObject();
    if (amount != null) it['amount'] = amount.toJS;
    if (enabled != null) it['enabled'] = enabled.toJS;
    return _sway(it);
  }

  /// Darkens the corners. Mostly for a camera.
  ///
  /// - [amount]: How strong it is. 0 has no effect.
  /// - [enabled]: False turns it off without taking it away.
  AmountEffect vignette({num? amount, bool? enabled}) {
    final it = JSObject();
    if (amount != null) it['amount'] = amount.toJS;
    if (enabled != null) it['enabled'] = enabled.toJS;
    return _vignette(it);
  }

  /// Draws the lines of an old screen. Mostly for a camera.
  ///
  /// - [amount]: How strong it is. 0 has no effect.
  /// - [enabled]: False turns it off without taking it away.
  AmountEffect scanlines({num? amount, bool? enabled}) {
    final it = JSObject();
    if (amount != null) it['amount'] = amount.toJS;
    if (enabled != null) it['enabled'] = enabled.toJS;
    return _scanlines(it);
  }

  /// Moves red and blue apart at the edges. Mostly for a camera.
  ///
  /// - [amount]: How strong it is. 0 has no effect.
  /// - [enabled]: False turns it off without taking it away.
  AmountEffect chromaticAberration({num? amount, bool? enabled}) {
    final it = JSObject();
    if (amount != null) it['amount'] = amount.toJS;
    if (enabled != null) it['enabled'] = enabled.toJS;
    return _chromaticAberration(it);
  }

  @JS('blur')
  external BlurEffect _blur([JSObject settings]);
  @JS('glow')
  external GlowEffect _glow([JSObject settings]);
  @JS('outline')
  external OutlineEffect _outline([JSObject settings]);
  @JS('dropShadow')
  external DropShadowEffect _dropShadow([JSObject settings]);
  @JS('color')
  external ColorEffect _color([JSObject settings]);
  @JS('flash')
  external FlashEffect _flash([JSObject settings]);
  @JS('dissolve')
  external DissolveEffect _dissolve([JSObject settings]);
  @JS('bloom')
  external BloomEffect _bloom([JSObject settings]);
  @JS('pixelate')
  external AmountEffect _pixelate([JSObject settings]);
  @JS('wave')
  external AmountEffect _wave([JSObject settings]);
  @JS('sway')
  external AmountEffect _sway([JSObject settings]);
  @JS('vignette')
  external AmountEffect _vignette([JSObject settings]);
  @JS('scanlines')
  external AmountEffect _scanlines([JSObject settings]);
  @JS('chromaticAberration')
  external AmountEffect _chromaticAberration([JSObject settings]);
}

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

/// What a light is made from.
final class LightDef extends PartDef<Light> {
  /// What a light is made from.
  ///
  /// - [kind]: `point` shines all around, `cone` to the right side of the node. `directional` is like the sun: it shines on everything, wherever the node is, and goes to its right side. Default `point`.
  /// - [color]: `#RRGGBB`. Default white.
  /// - [intensity]: Default 1.
  /// - [radius]: How far it reaches, in meters. Directional light has no end. Default 5.
  /// - [angle]: The width of a cone in radians. Default 0.8.
  /// - [shadows]: Whether occluders cast shadows in it. Default false, because shadows cost time.
  /// - [height]: Meters in front of the picture. It matters for sprites with a normal map. For directional light, how many meters it comes nearer with each meter that it goes sideways. Default 1.
  LightDef({LightKind? kind, String? color, num? intensity, num? radius, num? angle, bool? shadows, num? height}) : super(ComponentName.light, JSObject()) {
    final it = js;
    if (kind != null) it['kind'] = kind.name.toJS;
    if (color != null) it['color'] = color.toJS;
    if (intensity != null) it['intensity'] = intensity.toJS;
    if (radius != null) it['radius'] = radius.toJS;
    if (angle != null) it['angle'] = angle.toJS;
    if (shadows != null) it['shadows'] = shadows.toJS;
    if (height != null) it['height'] = height.toJS;
  }
}

/// Lights up the world around the node, or all of it if the light is directional. It only shows where
/// `Lighting.ambient` is dark.
extension type Light._(JSObject _) implements JSObject {
  /// The form of the light.
  LightKind get kind => LightKind.values.byName(_kind);
  set kind(LightKind value) => _kind = value.name;

  /// The color of the light.
  external int get color;
  external set color(int value);

  /// 0 is off, 1 is normal.
  external double get intensity;
  external set intensity(num value);

  /// How far it reaches, in meters. Directional light has no end.
  external double get radius;
  external set radius(num value);

  /// The width of a cone in radians.
  external double get angle;
  external set angle(num value);

  /// Whether occluders cast shadows in it.
  external bool get shadows;
  external set shadows(bool value);

  /// Meters in front of the picture. It matters for sprites with a normal map: the lower the light,
  /// the more every bump shows. For directional light, how many meters it comes nearer with each
  /// meter that it goes sideways: 0 comes from the side, 1 at an angle of 45 degrees, and a large
  /// number from the front.
  external double get height;
  external set height(num value);

  @JS('kind')
  external String get _kind;
  @JS('kind')
  external set _kind(String value);
}

/// What an occluder is made from.
final class OccluderDef extends PartDef<Occluder> {
  /// What an occluder is made from.
  ///
  /// - [points]: The outline in meters around the node. By default the shapes of its body and its solid tiles. A node with neither has the outline of its sprite.
  OccluderDef({List<Vec2>? points}) : super(ComponentName.occluder, JSObject()) {
    final it = js;
    if (points != null) it['points'] = points.toJS;
  }
}

/// Casts a shadow in lights that have shadows turned on, in the shape of the node's body or solid tiles. A
/// node with neither casts that of its sprite, as far as its image can be seen.
extension type Occluder._(JSObject _) implements JSObject {
  /// False casts none.
  external bool get enabled;
  external set enabled(bool value);
}

/// The light of the running scene.
final Lighting = LightingApi._(engine['Lighting'] as JSObject);

/// What [Lighting] can do.
extension type LightingApi._(JSObject _) implements JSObject {
  /// False draws everything at full brightness, as if there were no lights. Default false.
  external bool get enabled;
  external set enabled(bool value);

  /// The color of the light that is everywhere. Black is a dark cave.
  external int get ambient;
  external set ambient(int value);
}

/// A texture that a camera draws on instead of the screen.
extension type CameraTextureDef._(JSObject _) implements JSObject {
  /// Makes one.
  factory CameraTextureDef({required String name, required int width, required int height, num? fps, bool? transparent}) {
    final it = JSObject();
    it['name'] = name.toJS;
    it['width'] = width.toJS;
    it['height'] = height.toJS;
    if (fps != null) it['fps'] = fps.toJS;
    if (transparent != null) it['transparent'] = transparent.toJS;
    return CameraTextureDef._(it);
  }

  /// Everything that shows an image can show it, as `camera:` and this name: `Assets.texture('camera:map')`.
  /// It can't have a dot, a slash or a colon.
  external String get name;

  /// Pixels, at most 4096.
  external int get width;

  /// Pixels, at most 4096.
  external int get height;

  /// How often it is drawn in a second. 0 is only once. Default as often as the game itself.
  external double? get fps;

  /// Leaves out the background color. Default false.
  external bool? get transparent;
}

/// What a camera is made from.
final class CameraDef extends PartDef<Camera> {
  /// What a camera is made from.
  ///
  /// - [zoom]: Default 1.
  /// - [follow]: Name or path of the node to keep in the center. A path starts at the top of the scene.
  /// - [smoothing]: Seconds. Default 0: no delay.
  /// - [limits]: The part of the world that the picture stays inside, in meters.
  /// - [deadZone]: Meters in which the followed node can move before the camera does. Default [0, 0].
  /// - [layers]: The layers that it shows. Default all.
  /// - [texture]: Draws on a texture instead of the screen.
  CameraDef({num? zoom, String? follow, num? smoothing, Rect? limits, (num, num)? deadZone, List<String>? layers, CameraTextureDef? texture}) : super(ComponentName.camera, JSObject()) {
    final it = js;
    if (zoom != null) it['zoom'] = zoom.toJS;
    if (follow != null) it['follow'] = follow.toJS;
    if (smoothing != null) it['smoothing'] = smoothing.toJS;
    if (limits != null) it['limits'] = limits;
    if (deadZone != null) it['deadZone'] = toPair(deadZone);
    if (layers != null) it['layers'] = [for (final each in layers) each.toJS].toJS;
    if (texture != null) it['texture'] = texture;
  }
}

/// Shows the world around its node. The first camera in the scene is used unless another one is
/// made current. Without a camera, the picture shows the world around (0, 0).
extension type Camera._(JSObject _) implements JSObject {
  /// Whether this camera makes the picture now.
  external bool get current;

  /// Uses this camera from now on.
  external void makeCurrent();

  /// The node to keep in the center. The camera's own node is moved along.
  Node2D? get follow => switch (_follow) { null => null, final it => wrap<Node2D>(it) };
  set follow(Node2D? value) => _follow = switch (value) { null => null, final it => it.js };

  /// How slowly the camera follows, in seconds: the time it takes to cover about two thirds of the
  /// way to a node that stands still. 0 keeps the node in the center all the time.
  external double get smoothing;
  external set smoothing(num value);

  /// Meters in which the followed node can move before the camera does.
  external Vec2 get deadZone;

  /// Shows a place this many seconds ahead of a moving node. Default 0.
  external double get lookAhead;
  external set lookAhead(num value);

  /// Moves the picture away from the node, in meters.
  external Vec2 get offset;

  /// The picture stays inside this part of the world.
  external Rect? get limits;
  external set limits(Rect? value);

  /// 2 shows everything twice as large, so half as many meters.
  external double get zoom;
  external set zoom(num value);

  /// Changes the zoom smoothly. The promise is done when it has arrived.
  Future<void> zoomTo(num zoom, num duration, [Ease? ease]) {
    if (ease == null) return _zoomTo(zoom, duration).toDart;
    return _zoomTo(zoom, duration, ease).toDart;
  }

  /// Shakes the picture. Several shakes add up.
  ///
  /// - [strength]: How far, in meters. Default 0.2.
  /// - [duration]: Seconds. It gets weaker towards the end. Default 0.3.
  /// - [frequency]: Shakes per second. Default 25.
  void shake({num? strength, num? duration, num? frequency}) {
    final it = JSObject();
    if (strength != null) it['strength'] = strength.toJS;
    if (duration != null) it['duration'] = duration.toJS;
    if (frequency != null) it['frequency'] = frequency.toJS;
    _shake(it);
  }

  /// Covers the picture with a color, bit by bit. The promise is done when it is covered.
  Future<void> fadeOut(num duration, [int? color]) {
    if (color == null) return _fadeOut(duration).toDart;
    return _fadeOut(duration, color).toDart;
  }

  /// Uncovers the picture again.
  Future<void> fadeIn(num duration) => _fadeIn(duration).toDart;

  /// The part of the world in the picture now, in meters. A turned camera shows a bit less.
  external Rect get view;

  /// Whether any part of a node's picture or body is in view.
  bool sees(Node2D node) => _sees(node.js);

  /// Where a point of the game's picture is in the world. Pixels of the game's resolution.
  external Vec2 toWorld(num screenX, num screenY);

  /// Where a point in the world is in the game's picture.
  external Vec2 toScreen(num x, num y);

  /// The layers that this camera draws, or null for all.
  List<String>? get layers => switch (_layers) { null => null, final it => [for (final each in it.toDart) each.toDart] };
  set layers(List<String>? value) => _layers = switch (value) { null => null, final it => [for (final each in it) each.toJS].toJS };

  /// The part of the screen to fill, each number 0 to 1. Null is all of it. Two cameras with
  /// different parts make a split screen, and both have to be `split`.
  external Rect? get viewport;
  external set viewport(Rect? value);

  /// Draws this camera as well as the current one, for a split screen or a small map.
  external bool get split;
  external set split(bool value);

  /// Changes how the whole picture looks.
  external EffectList get effects;

  /// A texture to draw on instead of the screen, or null. It comes from the scene, or from
  /// `Graphics.createCameraTexture`. Such a camera is never the one of the screen. It draws only while something
  /// in the picture shows the texture. If it sees that itself, it shows the last picture there.
  external Texture? get texture;
  external set texture(Texture? value);

  /// How often the texture is drawn, in times per second. Null is as often as the game itself, 0 only once.
  external double? get textureFps;
  external set textureFps(num? value);

  /// Leaves the background color out of the texture, so that what is behind it can be seen.
  external bool get transparent;
  external set transparent(bool value);

  /// Draws the texture again in the next picture that shows it, whatever `textureFps` is.
  external void refreshTexture();

  @JS('follow')
  external JSObject? get _follow;
  @JS('follow')
  external set _follow(JSObject? value);
  @JS('zoomTo')
  external JSPromise _zoomTo(num zoom, num duration, [Ease ease]);
  @JS('shake')
  external void _shake([JSObject settings]);
  @JS('fadeOut')
  external JSPromise _fadeOut(num duration, [int color]);
  @JS('fadeIn')
  external JSPromise _fadeIn(num duration);
  @JS('sees')
  external bool _sees(JSObject node);
  @JS('layers')
  external JSArray<JSString>? get _layers;
  @JS('layers')
  external set _layers(JSArray<JSString>? value);
}

/// Something that happens at a frame of an animation.
extension type AnimationEvent._(JSObject _) implements JSObject {
  /// Makes one.
  factory AnimationEvent({required int frame, String? play, String? call, String? event}) {
    final it = JSObject();
    it['frame'] = frame.toJS;
    if (play != null) it['play'] = play.toJS;
    if (call != null) it['call'] = call.toJS;
    if (event != null) it['event'] = event.toJS;
    return AnimationEvent._(it);
  }

  /// Index into the animation's own frames, starting at 0.
  external int get frame;

  /// Plays this sound.
  external String? get play;

  /// Calls the method of this name on the node's script.
  external String? get call;

  /// Tells the listeners of `onEvent`.
  external String? get event;
}

/// A row of pictures.
extension type AnimationDef._(JSObject _) implements JSObject {
  /// Makes one.
  factory AnimationDef({required List<Object> frames, num? fps, List<num>? durations, LoopMode? loop, List<AnimationEvent>? events}) {
    final it = JSObject();
    it['frames'] = [for (final each in frames) toAny(each)].toJS;
    if (fps != null) it['fps'] = fps.toJS;
    if (durations != null) it['durations'] = [for (final each in durations) each.toJS].toJS;
    if (loop != null) it['loop'] = loop.js;
    if (events != null) it['events'] = events.toJS;
    return AnimationDef._(it);
  }

  /// Pictures of the sheet: their numbers, the names of slices, or pixel rectangles.
  List<dynamic> get frames => [for (final each in _frames.toDart) fromAny(each)];

  /// Pictures per second. Default 10.
  external double? get fps;

  /// Seconds for each frame, instead of `fps`.
  List<double>? get durations => switch (_durations) { null => null, final it => [for (final each in it.toDart) each.toDartDouble] };

  /// `pingPong` goes forth and back. Default true.
  LoopMode? get loop => switch (_loop) { null => null, final it => LoopMode.of(it) };

  /// What happens along the way.
  List<AnimationEvent>? get events => switch (_events) { null => null, final it => it.toDart };

  @JS('frames')
  external JSArray<JSAny?> get _frames;
  @JS('durations')
  external JSArray<JSNumber>? get _durations;
  @JS('loop')
  external JSAny? get _loop;
  @JS('events')
  external JSArray<AnimationEvent>? get _events;
}

/// What an animator is made from.
final class AnimatorDef extends PartDef<Animator> {
  /// What an animator is made from.
  ///
  /// - [source]: An animation file from the asset editor. By default the one of the sprite's image.
  /// - [animations]: Animations beside those of the file.
  /// - [autoplay]: The animation to start with.
  AnimatorDef({String? source, Map<String, AnimationDef>? animations, String? autoplay}) : super(ComponentName.animator, JSObject()) {
    final it = js;
    if (source != null) it['source'] = source.toJS;
    if (animations != null) it['animations'] = toObject({for (final MapEntry(:key, :value) in animations.entries) key: value});
    if (autoplay != null) it['autoplay'] = autoplay.toJS;
  }
}

/// Plays the animations of the node's sprite.
extension type Animator._(JSObject _) implements JSObject {
  /// Plays an animation. Does nothing if it is playing already, so it can be called in every
  /// frame. The promise is done when it ends, and also when another one takes its place.
  ///
  /// - [restart]: Starts from the beginning even if it is playing already. Default false.
  /// - [speed]: 2 is twice as fast, and -1 goes backwards. Default 1.
  /// - [from]: The frame to begin with. Default 0.
  /// - [next]: Plays this one after it.
  Future<void> play(String name, {bool? restart, num? speed, num? from, String? next}) {
    final it = JSObject();
    if (restart != null) it['restart'] = restart.toJS;
    if (speed != null) it['speed'] = speed.toJS;
    if (from != null) it['from'] = from.toJS;
    if (next != null) it['next'] = next.toJS;
    return _play(name, it).toDart;
  }

  /// Stops at the present frame.
  external void pause();

  /// Goes on after `pause`.
  external void resume();

  /// Ends the animation and shows its first frame.
  external void stop();

  /// Whether something is playing.
  external bool get playing;

  /// The name of the animation that is playing or played last, or null.
  external String? get current;

  /// Which of its frames is shown.
  external int get frame;
  external set frame(int value);

  /// For all animations of this node. 2 is twice as fast.
  external double get speed;
  external set speed(num value);

  /// The names of all animations.
  List<String> get names => [for (final each in _names.toDart) each.toDart];

  /// Adds an animation, or replaces the one with that name.
  ///
  /// - [frames]: Pictures of the sheet: their numbers, the names of slices, or pixel rectangles.
  /// - [fps]: Pictures per second. Default 10.
  /// - [durations]: Seconds for each frame, instead of `fps`.
  /// - [loop]: `pingPong` goes forth and back. Default true.
  /// - [events]: What happens along the way.
  void define(String name, {required List<Object> frames, num? fps, List<num>? durations, LoopMode? loop, List<AnimationEvent>? events}) {
    final it = JSObject();
    it['frames'] = [for (final each in frames) toAny(each)].toJS;
    if (fps != null) it['fps'] = fps.toJS;
    if (durations != null) it['durations'] = [for (final each in durations) each.toJS].toJS;
    if (loop != null) it['loop'] = loop.js;
    if (events != null) it['events'] = events.toJS;
    _define(name, it);
  }

  /// Called when an animation comes to its end. One that loops never does.
  void Function() onFinish(void Function(String name) listener) => callable(_onFinish(listener.toJS));

  /// Called at the frames that have an `event`.
  void Function() onEvent(void Function(String event, String animation) listener) => callable(_onEvent(listener.toJS));

  @JS('play')
  external JSPromise _play(String name, [JSObject settings]);
  @JS('names')
  external JSArray<JSString> get _names;
  @JS('define')
  external void _define(String name, [JSObject settings]);
  @JS('onFinish')
  external JSFunction _onFinish(JSFunction listener);
  @JS('onEvent')
  external JSFunction _onEvent(JSFunction listener);
}

/// What a property is at one moment.
extension type TimelineKey._(JSObject _) implements JSObject {
  /// Makes one.
  factory TimelineKey({required num time, required Object? value, Ease? ease}) {
    final it = JSObject();
    it['time'] = time.toJS;
    it['value'] = toAny(value);
    if (ease != null) it['ease'] = ease;
    return TimelineKey._(it);
  }

  /// Seconds from the start.
  external double get time;

  /// Rotations are in radians, and more than a full turn is possible.
  dynamic get value => fromAny(_value);

  /// How it goes on from here to the next key. `hold` stays as it is until then. Default `linear`.
  external Ease? get ease;

  @JS('value')
  external JSAny? get _value;
}

/// One property of one node over time.
extension type TimelineTrack._(JSObject _) implements JSObject {
  /// Makes one.
  factory TimelineTrack({String? node, required String property, required List<TimelineKey> keys}) {
    final it = JSObject();
    if (node != null) it['node'] = node.toJS;
    it['property'] = property.toJS;
    it['keys'] = keys.toJS;
    return TimelineTrack._(it);
  }

  /// The node by its name, or by its place below this one as in `Body/Arm`. If nothing below this
  /// node fits, it is looked for below the parent, and so on. By default this node.
  external String? get node;

  /// Such as `position`, `rotation`, `sprite.tint` or the name of a field of the script, as scripts
  /// write it after the node.
  external String get property;

  /// In the order of their times.
  List<TimelineKey> get keys => _keys.toDart;

  @JS('keys')
  external JSArray<TimelineKey> get _keys;
}

/// Something that happens at a moment of an animation.
extension type TimelineEvent._(JSObject _) implements JSObject {
  /// Makes one.
  factory TimelineEvent({required num time, String? play, String? call, String? event}) {
    final it = JSObject();
    it['time'] = time.toJS;
    if (play != null) it['play'] = play.toJS;
    if (call != null) it['call'] = call.toJS;
    if (event != null) it['event'] = event.toJS;
    return TimelineEvent._(it);
  }

  /// Seconds from the start.
  external double get time;

  /// Plays this sound.
  external String? get play;

  /// Calls the method of this name on the node's script.
  external String? get call;

  /// Tells the listeners of `onEvent`.
  external String? get event;
}

/// Properties that change together.
extension type TimelineAnimation._(JSObject _) implements JSObject {
  /// Makes one.
  factory TimelineAnimation({required List<TimelineTrack> tracks, num? duration, LoopMode? loop, List<TimelineEvent>? events}) {
    final it = JSObject();
    it['tracks'] = tracks.toJS;
    if (duration != null) it['duration'] = duration.toJS;
    if (loop != null) it['loop'] = loop.js;
    if (events != null) it['events'] = events.toJS;
    return TimelineAnimation._(it);
  }

  List<TimelineTrack> get tracks => _tracks.toDart;

  /// Seconds. By default the time of the last key or event.
  external double? get duration;

  /// `pingPong` goes forth and back. Default false.
  LoopMode? get loop => switch (_loop) { null => null, final it => LoopMode.of(it) };

  /// What happens along the way.
  List<TimelineEvent>? get events => switch (_events) { null => null, final it => it.toDart };

  @JS('tracks')
  external JSArray<TimelineTrack> get _tracks;
  @JS('loop')
  external JSAny? get _loop;
  @JS('events')
  external JSArray<TimelineEvent>? get _events;
}

/// What a timeline is made from.
final class TimelineDef extends PartDef<Timeline> {
  /// What a timeline is made from.
  ///
  /// - [animations]:
  /// - [autoplay]: The animation to start with.
  /// - [fade]: Seconds in which one animation goes over to the next, unless `play` says otherwise. Default 0.
  TimelineDef({Map<String, TimelineAnimation>? animations, String? autoplay, num? fade}) : super(ComponentName.timeline, JSObject()) {
    final it = js;
    if (animations != null) it['animations'] = toObject({for (final MapEntry(:key, :value) in animations.entries) key: value});
    if (autoplay != null) it['autoplay'] = autoplay.toJS;
    if (fade != null) it['fade'] = fade.toJS;
  }
}

/// Plays animations that change properties of this node and of others over time, such as a door that
/// opens. The pictures of a sprite are for the `Animator`.
///
/// Where it changes the place of a body that isn't static, the body is moved by its velocity, so it
/// pushes what is in its way and carries what stands on it. One whose `enabled` is false is only put
/// there.
extension type Timeline._(JSObject _) implements JSObject {
  /// Puts everything where the animation starts, and goes on from there. Does nothing if it is
  /// playing already, so it can be called in every frame. The promise is done when it ends, and also
  /// when another one takes its place. What an animation has changed stays that way after it, unless
  /// the next one has a `fade`.
  ///
  /// - [restart]: Starts from the beginning even if it is playing already. Default false.
  /// - [speed]: 2 is twice as fast, and -1 goes backwards. Default 1.
  /// - [from]: The second to begin with. Default the start, or the end if it goes backwards.
  /// - [next]: Plays this one after it, with the same fade.
  /// - [fade]: Seconds in which it goes over from how things are now, while it plays already. What only the animations before it have changed goes back to how it was before them. Default the `fade` of the timeline.
  Future<void> play(String name, {bool? restart, num? speed, num? from, String? next, num? fade}) {
    final it = JSObject();
    if (restart != null) it['restart'] = restart.toJS;
    if (speed != null) it['speed'] = speed.toJS;
    if (from != null) it['from'] = from.toJS;
    if (next != null) it['next'] = next.toJS;
    if (fade != null) it['fade'] = fade.toJS;
    return _play(name, it).toDart;
  }

  /// Stops where it is.
  external void pause();

  /// Goes on after `pause`.
  external void resume();

  /// Ends the animation and puts everything back to where it starts.
  external void stop();

  /// Whether something is playing.
  external bool get playing;

  /// The name of the animation that is playing or played last, or null.
  external String? get current;

  /// Seconds from the start of the animation. Setting it puts everything there at once.
  external double get time;
  external set time(num value);

  /// Seconds that the animation takes that is playing or played last.
  external double get duration;

  /// For all animations of this node. 2 is twice as fast.
  external double get speed;
  external set speed(num value);

  /// Seconds in which one animation goes over to the next, unless `play` says otherwise.
  external double get fade;
  external set fade(num value);

  /// The names of all animations.
  List<String> get names => [for (final each in _names.toDart) each.toDart];

  /// Adds an animation, or replaces the one with that name.
  ///
  /// - [tracks]:
  /// - [duration]: Seconds. By default the time of the last key or event.
  /// - [loop]: `pingPong` goes forth and back. Default false.
  /// - [events]: What happens along the way.
  void define(String name, {required List<TimelineTrack> tracks, num? duration, LoopMode? loop, List<TimelineEvent>? events}) {
    final it = JSObject();
    it['tracks'] = tracks.toJS;
    if (duration != null) it['duration'] = duration.toJS;
    if (loop != null) it['loop'] = loop.js;
    if (events != null) it['events'] = events.toJS;
    _define(name, it);
  }

  /// Called when an animation comes to its end. One that loops never does.
  void Function() onFinish(void Function(String name) listener) => callable(_onFinish(listener.toJS));

  /// Called at the times that have an `event`.
  void Function() onEvent(void Function(String event, String animation) listener) => callable(_onEvent(listener.toJS));

  @JS('play')
  external JSPromise _play(String name, [JSObject settings]);
  @JS('names')
  external JSArray<JSString> get _names;
  @JS('define')
  external void _define(String name, [JSObject settings]);
  @JS('onFinish')
  external JSFunction _onFinish(JSFunction listener);
  @JS('onEvent')
  external JSFunction _onEvent(JSFunction listener);
}

/// One step of a sequence: a change, a pause, a call, or several steps at the same time.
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

/// A change that is under way.
extension type Tween._(JSObject _) implements JSObject {
  /// False once it has ended or was stopped.
  external bool get active;

  /// 0 at the start, 1 at the end.
  external double get progress;

  /// While true, it stands still.
  external bool get paused;
  external set paused(bool value);

  /// Ends it where it is.
  external void stop();

  /// Goes to the end at once.
  external void finish();

  /// Done when the tween ends or is stopped: `await tween(…).finished`.
  Future<void> get finished => _finished.toDart;

  /// Called after each change.
  void Function() onUpdate(void Function(double progress) listener) => callable(_onUpdate(listener.toJS));

  @JS('finished')
  external JSPromise get _finished;
  @JS('onUpdate')
  external JSFunction _onUpdate(JSFunction listener);
}

/// Changes numbers smoothly. `node.tween` does the same and ends with the node, so prefer it.
/// Properties called `tint` and `color`, or ending in `Color`, are mixed as colors.
final Tweens = TweensApi._(engine['Tweens'] as JSObject);

/// What [Tweens] can do.
extension type TweensApi._(JSObject _) implements JSObject {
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

  /// Counts from one number to another and hands each one to `onValue`.
  ///
  /// - [duration]: Seconds. Default 0.3.
  /// - [delay]: Seconds to wait first. Default 0.
  /// - [ease]: Default `quadOut`.
  /// - [repeat]: How many times to do it again. `Infinity` never ends. Default 0.
  /// - [yoyo]: Goes back on every second time. Default false.
  Tween count(num from, num to, void Function(double value) onValue, {num? duration, num? delay, Ease? ease, num? repeat, bool? yoyo}) {
    final it = JSObject();
    if (duration != null) it['duration'] = duration.toJS;
    if (delay != null) it['delay'] = delay.toJS;
    if (ease != null) it['ease'] = ease;
    if (repeat != null) it['repeat'] = repeat.toJS;
    if (yoyo != null) it['yoyo'] = yoyo.toJS;
    return _count(from, to, onValue.toJS, it);
  }

  /// Does one step after the other: `Tweens.sequence([TweenStep.to(…), TweenStep.wait(1)])`. [repeat] says how many times to do it again.
  Tween sequence(List<TweenStep> steps, {num repeat = 0}) => _sequence(steps.toJS, toObject({'repeat': repeat.toJS}));

  @JS('sequence')
  external Tween _sequence(JSArray<JSAny> steps, JSObject options);

  /// Stops all tweens that change this object.
  void stopAll(Object target) => _stopAll(toAny(target) as JSObject);

  @JS('count')
  external Tween _count(num from, num to, JSFunction onValue, [JSObject settings]);
  @JS('stopAll')
  external void _stopAll(JSObject target);
}

/// Where new particles appear, in meters around the node.
extension type EmitterShape._(JSObject _) implements JSObject {
  factory EmitterShape.point() {
    final it = JSObject();
    it['kind'] = 'point'.toJS;
    return EmitterShape._(it);
  }

  factory EmitterShape.circle({required num radius, bool? edgeOnly}) {
    final it = JSObject();
    it['kind'] = 'circle'.toJS;
    it['radius'] = radius.toJS;
    if (edgeOnly != null) it['edgeOnly'] = edgeOnly.toJS;
    return EmitterShape._(it);
  }

  factory EmitterShape.box({required num width, required num height}) {
    final it = JSObject();
    it['kind'] = 'box'.toJS;
    it['width'] = width.toJS;
    it['height'] = height.toJS;
    return EmitterShape._(it);
  }
}

/// What particles are made from. A `Ramp` goes over the life of each particle.
final class ParticlesDef extends PartDef<Particles> {
  /// What particles are made from. A `Ramp` goes over the life of each particle.
  ///
  /// - [texture]: One image, or several to choose from. Default a soft dot.
  /// - [active]: Whether it sends out particles from the start. Default true.
  /// - [rate]: Particles per second. Default 20.
  /// - [burst]: Sends out this many at once at the start. Default 0.
  /// - [max]: The most that exist at a time: up to 100,000, or 1,000,000 with `gpu`. Default 500.
  /// - [gpu]: Whether the graphics card moves the particles, which makes many of them cheap: only new ones take time in the game itself. They look the same. A change of `acceleration` by a script costs more, and a ramp with more than 16 values is drawn a bit coarser. Default false.
  /// - [duration]: Seconds that it sends out particles. Default no end.
  /// - [destroyWhenDone]: Destroys the node when the last particle is gone, for explosions. Default false.
  /// - [shape]: Default a point.
  /// - [lifetime]: Seconds that each particle lives. Default 1.
  /// - [speed]: m/s at the start. Default 1.
  /// - [angle]: Radians, from the right side of the node. The default, [0, 2π], is every direction.
  /// - [acceleration]: m/s², such as [0, 9.81] to fall. Default [0, 0].
  /// - [spin]: Radians per second. Default 0.
  /// - [size]: Meters over the life. Default 0.2.
  /// - [color]: `#RRGGBB` over the life. Default white.
  /// - [alpha]: 0 to 1 over the life. Default [1, 0].
  /// - [blend]: Default `normal`. Use `add` for fire and sparks.
  /// - [space]: Whether particles stay behind or move with the node. Default `world`.
  ParticlesDef({List<String>? texture, bool? active, num? rate, int? burst, int? max, bool? gpu, num? duration, bool? destroyWhenDone, EmitterShape? shape, (num, num)? lifetime, (num, num)? speed, (num, num)? angle, (num, num)? acceleration, (num, num)? spin, List<num>? size, List<String>? color, List<num>? alpha, BlendMode? blend, ParticleSpace? space}) : super(ComponentName.particles, JSObject()) {
    final it = js;
    if (texture != null) it['texture'] = [for (final each in texture) each.toJS].toJS;
    if (active != null) it['active'] = active.toJS;
    if (rate != null) it['rate'] = rate.toJS;
    if (burst != null) it['burst'] = burst.toJS;
    if (max != null) it['max'] = max.toJS;
    if (gpu != null) it['gpu'] = gpu.toJS;
    if (duration != null) it['duration'] = duration.toJS;
    if (destroyWhenDone != null) it['destroyWhenDone'] = destroyWhenDone.toJS;
    if (shape != null) it['shape'] = shape;
    if (lifetime != null) it['lifetime'] = toPair(lifetime);
    if (speed != null) it['speed'] = toPair(speed);
    if (angle != null) it['angle'] = toPair(angle);
    if (acceleration != null) it['acceleration'] = toPair(acceleration);
    if (spin != null) it['spin'] = toPair(spin);
    if (size != null) it['size'] = toNumbers(size);
    if (color != null) it['color'] = [for (final each in color) each.toJS].toJS;
    if (alpha != null) it['alpha'] = toNumbers(alpha);
    if (blend != null) it['blend'] = blend.name.toJS;
    if (space != null) it['space'] = space.name.toJS;
  }
}

/// Sends out many small pictures: dust, sparks, rain.
extension type Particles._(JSObject _) implements JSObject {
  /// False stops new ones. Those that exist live on.
  external bool get active;
  external set active(bool value);

  /// Particles per second.
  external double get rate;
  external set rate(num value);

  /// m/s at the start.
  (double, double) get speed => fromSpread(_speed);
  set speed((num, num) value) => _speed = toPair(value);

  /// Radians, from the right side of the node.
  (double, double) get angle => fromSpread(_angle);
  set angle((num, num) value) => _angle = toPair(value);

  /// Radians per second.
  (double, double) get spin => fromSpread(_spin);
  set spin((num, num) value) => _spin = toPair(value);

  /// m/s², such as (0, 9.81) to fall.
  external Vec2 get acceleration;

  /// Where new particles appear.
  external EmitterShape get shape;
  external set shape(EmitterShape value);

  /// Seconds that each particle lives.
  (double, double) get lifetime => fromSpread(_lifetime);
  set lifetime((num, num) value) => _lifetime = toPair(value);

  /// Meters over the life.
  List<double> get size => fromRamp(_size);
  set size(List<num> value) => _size = toNumbers(value);

  /// Over the life.
  List<int> get color => [for (final each in listed<JSNumber>(_color)) each.toDartInt];
  set color(List<int> value) => _color = [for (final each in value) each.toJS].toJS;

  /// 0 to 1 over the life.
  List<double> get alpha => fromRamp(_alpha);
  set alpha(List<num> value) => _alpha = toNumbers(value);

  /// How they are mixed with what is behind them.
  BlendMode get blend => BlendMode.values.byName(_blend);
  set blend(BlendMode value) => _blend = value.name;

  /// How many exist now.
  external int get count;

  /// Sends out this many at once, also while it isn't active.
  external void burst(int count);

  /// Takes all particles away at once.
  external void clear();

  /// Called when `duration` is over and the last particle is gone.
  void Function() onFinish(void Function() listener) => callable(_onFinish(listener.toJS));

  @JS('speed')
  external JSAny get _speed;
  @JS('speed')
  external set _speed(JSAny value);
  @JS('angle')
  external JSAny get _angle;
  @JS('angle')
  external set _angle(JSAny value);
  @JS('spin')
  external JSAny get _spin;
  @JS('spin')
  external set _spin(JSAny value);
  @JS('lifetime')
  external JSAny get _lifetime;
  @JS('lifetime')
  external set _lifetime(JSAny value);
  @JS('size')
  external JSAny get _size;
  @JS('size')
  external set _size(JSAny value);
  @JS('color')
  external JSAny get _color;
  @JS('color')
  external set _color(JSAny value);
  @JS('alpha')
  external JSAny get _alpha;
  @JS('alpha')
  external set _alpha(JSAny value);
  @JS('blend')
  external String get _blend;
  @JS('blend')
  external set _blend(String value);
  @JS('onFinish')
  external JSFunction _onFinish(JSFunction listener);
}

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

/// What a path is made from.
final class PathDef extends PartDef<Path> {
  /// What a path is made from.
  ///
  /// - [points]: In meters from the node.
  /// - [closed]: Goes from the last point back to the first. Default false.
  PathDef({required List<PathPoint> points, bool? closed}) : super(ComponentName.path, JSObject()) {
    final it = js;
    it['points'] = points.toJS;
    if (closed != null) it['closed'] = closed.toJS;
  }
}

/// A line through points, straight or curved, such as the way of a guard. It can't be seen. Nodes with
/// a `Follower` go along it, and scripts can ask it for places.
extension type Path._(JSObject _) implements JSObject {
  /// In meters from the node. To change the path, set another list.
  List<PathPoint> get points => _points.toDart;
  set points(List<PathPoint> value) => _points = value.toJS;

  /// Goes from the last point back to the first.
  external bool get closed;
  external set closed(bool value);

  /// Meters from the start to the end, or once around, before the scale of the node.
  external double get length;

  /// The place in the world at so many meters from the start.
  external Vec2 pointAt(num distance);

  /// Which way the path goes there, in the world, in radians.
  external double angleAt(num distance);

  /// How many meters from the start the place is that is nearest to a point in the world.
  external double nearest(num x, num y);

  /// Points along the path in meters from the node, for `drawing.line`.
  List<Vec2> outline() => _outline().toDart;

  @JS('points')
  external JSArray<PathPoint> get _points;
  @JS('points')
  external set _points(JSArray<PathPoint> value);
  @JS('outline')
  external JSArray<Vec2> _outline();
}

/// What a follower is made from.
final class FollowerDef extends PartDef<Follower> {
  /// What a follower is made from.
  ///
  /// - [path]: The node with the path, by its name, or by its place in the scene as in `Level/Track`. Of several the nearest one in the scene tree counts, so each copy of a prefab finds its own. By default the parent.
  /// - [speed]: m/s along the path. Below 0 it goes backwards. 0 leaves it to a script or a timeline. Default 2.
  /// - [progress]: Where it starts, from 0 to 1. Default 0.
  /// - [loop]: At the end it starts over, goes back (`pingPong`) or stays there (false). Default true.
  /// - [rotate]: Turns the node the way the path goes. Default false.
  /// - [active]: Default true.
  FollowerDef({String? path, num? speed, num? progress, LoopMode? loop, bool? rotate, bool? active}) : super(ComponentName.follower, JSObject()) {
    final it = js;
    if (path != null) it['path'] = path.toJS;
    if (speed != null) it['speed'] = speed.toJS;
    if (progress != null) it['progress'] = progress.toJS;
    if (loop != null) it['loop'] = loop.js;
    if (rotate != null) it['rotate'] = rotate.toJS;
    if (active != null) it['active'] = active.toJS;
  }
}

/// Takes its node along the path of another one. A body that isn't static is moved by its velocity,
/// so it pushes what is in its way and carries what stands on it.
extension type Follower._(JSObject _) implements JSObject {
  /// The node with the path, or null. A new one is followed from its start.
  Node2D? get path => switch (_path) { null => null, final it => wrap<Node2D>(it) };
  set path(Node2D? value) => _path = switch (value) { null => null, final it => it.js };

  /// m/s along the path. Below 0 it goes backwards.
  external double get speed;
  external set speed(num value);

  /// Goes on along the path. While it is false, the node can be moved by other means.
  external bool get active;
  external set active(bool value);

  /// Turns the node the way the path goes.
  external bool get rotate;
  external set rotate(bool value);

  /// What it does at the end: starts over, goes back (`pingPong`) or stays there (false).
  LoopMode get loop => LoopMode.of(_loop);
  set loop(LoopMode value) => _loop = value.js;

  /// Meters from the start of the path. The node goes there with the next picture or step.
  external double get distance;
  external set distance(num value);

  /// How far it is, from 0 to 1.
  external double get progress;
  external set progress(num value);

  /// Called when it comes to the end. With a `loop` it never does.
  void Function() onFinish(void Function() listener) => callable(_onFinish(listener.toJS));

  @JS('path')
  external JSObject? get _path;
  @JS('path')
  external set _path(JSObject? value);
  @JS('loop')
  external JSAny get _loop;
  @JS('loop')
  external set _loop(JSAny value);
  @JS('onFinish')
  external JSFunction _onFinish(JSFunction listener);
}

/// A place in the grid. Both can be negative.
extension type Cell._(JSObject _) implements JSObject {
  /// Makes one.
  factory Cell({required int column, required int row}) {
    final it = JSObject();
    it['column'] = column.toJS;
    it['row'] = row.toJS;
    return Cell._(it);
  }

  /// Counts to the right.
  external int get column;

  /// Counts down.
  external int get row;
}

/// A tile of a tileset.
extension type Tile._(JSObject _) implements JSObject {
  /// Its number in the tileset, starting at 0. Further tilesets of a map go on counting.
  external int get id;

  /// Whether bodies collide with it.
  external bool get solid;

  /// Whether it can be jumped through from below and stood on from above.
  external bool get oneWay;

  /// The terrain it belongs to, or null.
  external String? get terrain;

  /// Values that were given to it in the asset editor, in Tiled or in LDtk.
  dynamic get properties => fromAny(_properties);

  @JS('properties')
  external JSAny? get _properties;
}

/// How a tile is placed: first mirrored, then turned.
extension type TilePlacement._(JSObject _) implements JSObject {
  /// Mirrors it left to right.
  external bool? get flipX;

  /// Mirrors it top to bottom.
  external bool? get flipY;

  /// Turns it clockwise, by 0 to 3 quarters.
  external int? get turns;
}

/// What a tilemap is made from.
final class TilemapDef extends PartDef<Tilemap> {
  /// What a tilemap is made from.
  ///
  /// - [map]: The map file, from the editor or from Tiled.
  /// - [layer]: Which layer of a map from Tiled. Default the first one with tiles.
  /// - [tileset]: The tiles, for a map that a script fills. Lights use the normal map that the file names.
  /// - [tileSize]: Width and height of a tile in meters. Default from its pixels and `pixelsPerMeter`.
  /// - [shape]: Default that of the map file, or `square`. Hexagons point up, and every second row, starting with row 1, is shifted to the right.
  /// - [collides]: Whether solid tiles get a static body, which is `node.body`. Default true.
  /// - [category]: The collision category of solid tiles. Default "Default".
  /// - [collidesWith]: Categories that solid tiles touch. Default all.
  /// - [friction]: Of solid tiles. Default 0.4.
  /// - [bounce]: Of solid tiles. 0 is no bounce, 1 a full one. Default 0.
  /// - [tint]: `#RRGGBB`. Default white, which leaves the tiles as they are.
  /// - [alpha]: 0 to 1. Default 1.
  /// - [blend]: Default `normal`.
  TilemapDef({String? map, String? layer, String? tileset, (num, num)? tileSize, TileShape? shape, bool? collides, String? category, List<String>? collidesWith, num? friction, num? bounce, String? tint, num? alpha, BlendMode? blend}) : super(ComponentName.tilemap, JSObject()) {
    final it = js;
    if (map != null) it['map'] = map.toJS;
    if (layer != null) it['layer'] = layer.toJS;
    if (tileset != null) it['tileset'] = tileset.toJS;
    if (tileSize != null) it['tileSize'] = toPair(tileSize);
    if (shape != null) it['shape'] = shape.name.toJS;
    if (collides != null) it['collides'] = collides.toJS;
    if (category != null) it['category'] = category.toJS;
    if (collidesWith != null) it['collidesWith'] = [for (final each in collidesWith) each.toJS].toJS;
    if (friction != null) it['friction'] = friction.toJS;
    if (bounce != null) it['bounce'] = bounce.toJS;
    if (tint != null) it['tint'] = tint.toJS;
    if (alpha != null) it['alpha'] = alpha.toJS;
    if (blend != null) it['blend'] = blend.name.toJS;
  }
}

/// A grid of tiles. The node is at the top left corner of the cell (0, 0), and in an isometric map
/// at its upper corner. Its colliders follow when tiles change, at the next physics step. Lights use the
/// normal map of the tileset, if it has one.
///
/// A map that was imported from LDtk can have further tiles that lie on top of each other or beside the
/// grid. They are only seen: nothing collides with them, and `get`, `area` and `forEach` don't know them.
/// `bounds` includes them, and `clear` takes them away too.
extension type Tilemap._(JSObject _) implements JSObject {
  /// The form of the grid.
  TileShape get shape => TileShape.values.byName(_shape);

  /// Width and height of a tile in meters.
  external Vec2 get tileSize;

  /// The smallest part of the grid that holds all tiles, counted in cells.
  external Rect get area;

  /// Around all tiles, in meters from the node, or null if the map is empty.
  external Rect? get bounds;

  /// Multiplied with the tiles. White, `0xffffff`, leaves them as they are.
  external int get tint;
  external set tint(int value);

  /// 0 is invisible, 1 is solid.
  external double get alpha;
  external set alpha(num value);

  /// How it is mixed with what is behind it.
  BlendMode get blend => BlendMode.values.byName(_blend);
  set blend(BlendMode value) => _blend = value.name;

  /// The tile in a cell, or null if it is empty.
  external Tile? get(int column, int row);

  /// Puts a tile in a cell. Null empties it.
  ///
  /// - [flipX]: Mirrors it left to right.
  /// - [flipY]: Mirrors it top to bottom.
  /// - [turns]: Turns it clockwise, by 0 to 3 quarters.
  void set(int column, int row, int? tile, {bool? flipX, bool? flipY, int? turns}) {
    final it = JSObject();
    if (flipX != null) it['flipX'] = flipX.toJS;
    if (flipY != null) it['flipY'] = flipY.toJS;
    if (turns != null) it['turns'] = turns.toJS;
    _set(column, row, tile, it);
  }

  /// Puts the same tile in all cells of a rectangle.
  external void fill(Rect area, int? tile);

  /// Puts a terrain in these cells and picks the edges and corners that fit, there and around
  /// them. Null takes the terrain away.
  void paint(List<Cell> cells, String? terrain) => _paint(cells.toJS, terrain);

  /// Empties the whole map.
  external void clear();

  /// The cell at a point in the world.
  external Cell cellAt(num x, num y);

  /// The middle of a cell in the world.
  external Vec2 centerOf(int column, int row);

  /// The cells next to one: 4 for squares, 6 for hexagons.
  List<Cell> neighbors(int column, int row) => _neighbors(column, row).toDart;

  /// Calls the function for every cell that isn't empty.
  void forEach(void Function(Tile tile, int column, int row) visit) => _forEach(visit.toJS);

  /// Called after a cell has changed.
  void Function() onChange(void Function(int column, int row, Tile? tile) listener) => callable(_onChange(listener.toJS));

  @JS('shape')
  external String get _shape;
  @JS('blend')
  external String get _blend;
  @JS('blend')
  external set _blend(String value);
  @JS('set')
  external void _set(int column, int row, int? tile, [JSObject settings]);
  @JS('paint')
  external void _paint(JSArray<Cell> cells, String? terrain);
  @JS('neighbors')
  external JSArray<Cell> _neighbors(int column, int row);
  @JS('forEach')
  external void _forEach(JSFunction visit);
  @JS('onChange')
  external JSFunction _onChange(JSFunction listener);
}

/// What every map of where characters can go has: a `NavGrid`, `NavPoints` and a `NavMesh`.
extension type NavMap._(JSObject _) implements JSObject {
  /// Another number whenever the map has changed, so that you know when to look for a way again.
  external int get changes;

  /// The shortest way from one place to another as points in the world, or null if there is none. The
  /// first point is the start and the last one the end. This is A*.
  ///
  /// - [diagonal]: Whether to go diagonally. Only for grids. Default true, but never through the corner of a wall.
  /// - [nearest]: Without a way, goes as near as possible instead of returning null. Default false.
  /// - [smooth]: Leaves out points that aren't needed to get around a corner. Only for grids. Default true.
  List<Vec2>? findPath(num fromX, num fromY, num toX, num toY, {bool? diagonal, bool? nearest, bool? smooth}) {
    final it = JSObject();
    if (diagonal != null) it['diagonal'] = diagonal.toJS;
    if (nearest != null) it['nearest'] = nearest.toJS;
    if (smooth != null) it['smooth'] = smooth.toJS;
    return switch (_findPath(fromX, fromY, toX, toY, it)) { null => null, final it => it.toDart };
  }

  /// The ways from everywhere to one place, which a whole crowd can share, for example with
  /// `agent.follow`. This is Dijkstra's algorithm. Keep the result instead of asking each time.
  ///
  /// - [diagonal]: Whether to go diagonally. Only for grids. Default true, but never through the corner of a wall.
  /// - [nearest]: Without a way, goes as near as possible instead of returning null. Default false.
  /// - [smooth]: Leaves out points that aren't needed to get around a corner. Only for grids. Default true.
  RouteMap routesTo(num x, num y, {bool? diagonal, bool? nearest, bool? smooth}) {
    final it = JSObject();
    if (diagonal != null) it['diagonal'] = diagonal.toJS;
    if (nearest != null) it['nearest'] = nearest.toJS;
    if (smooth != null) it['smooth'] = smooth.toJS;
    return _routesTo(x, y, it);
  }

  @JS('findPath')
  external JSArray<Vec2>? _findPath(num fromX, num fromY, num toX, num toY, [JSObject settings]);
  @JS('routesTo')
  external RouteMap _routesTo(num x, num y, [JSObject settings]);
}

/// The ways from everywhere on a map to one goal, or to the nearest of several. They are worked out once
/// when they are first needed, and again after the goals or the map have changed. Then each question is
/// answered at almost no cost, however many characters ask.
extension type RouteMap._(JSObject _) implements JSObject {
  /// Where the ways lead. Everyone goes to the goal that is nearest by the way. Set a new list to change them.
  List<Vec2> get goals => _goals.toDart;
  set goals(List<Vec2> value) => _goals = value.toJS;

  /// Another number whenever the goals or the map have changed.
  external int get changes;

  /// How long the way is from a place in the world, in meters. What is slow to cross counts for more.
  /// Infinity if there is no way.
  external double distanceFrom(num x, num y);

  /// The way from a place in the world, with that place first and the goal last. Null if there is none.
  List<Vec2>? pathFrom(num x, num y) => switch (_pathFrom(x, y)) { null => null, final it => it.toDart };

  @JS('goals')
  external JSArray<Vec2> get _goals;
  @JS('goals')
  external set _goals(JSArray<Vec2> value);
  @JS('pathFrom')
  external JSArray<Vec2>? _pathFrom(num x, num y);
}

/// A map of square or hexagonal cells, such as the tiles of a tilemap.
extension type NavGrid._(JSObject _) implements NavMap, JSObject {
  /// Whether a place in the world can be walked on.
  external bool isOpen(num x, num y);

  /// Closes or opens the cell at a place in the world, for example for a door.
  external void setOpen(num x, num y, bool open);

  /// Makes the cell at a place slower to cross. 1 is normal, and 3 is worth a detour.
  external void setCost(num x, num y, num cost);

  /// Looks at the static bodies again. What `setOpen` and `setCost` have said stays.
  external void refresh([Rect area]);

  /// Whether nothing is in the way on the straight line of cells between two places. Both ends don't
  /// count, so a character can stand in a closed cell. It is the same in both directions.
  external bool canSee(num fromX, num fromY, num toX, num toY);

  /// The middles of the cells on the straight line between two places, with both. This is Bresenham's line.
  List<Vec2> lineOfCells(num fromX, num fromY, num toX, num toY) => _lineOfCells(fromX, fromY, toX, toY).toDart;

  @JS('lineOfCells')
  external JSArray<Vec2> _lineOfCells(num fromX, num fromY, num toX, num toY);
}

/// A map of your own points and the lines between them, such as rooms and doors, streets, or platforms
/// and ladders. Ways only lead along the lines.
extension type NavPoints._(JSObject _) implements NavMap, JSObject {
  /// The names of all points.
  List<Object> get ids => [for (final each in _ids.toDart) fromAny(each) as Object];

  /// Whether there is a point with this name.
  bool has(Object id) => _has(toAny(id)!);

  /// Adds a point at a place in the world. `cost` is as in `setCost`.
  void add(Object id, num x, num y, [num? cost]) {
    if (cost == null) {
      _add(toAny(id)!, x, y);
      return;
    }
    _add(toAny(id)!, x, y, cost);
  }

  /// Takes a point out, with its connections.
  void remove(Object id) => _remove(toAny(id)!);

  /// The place of a point in the world.
  Vec2 placeOf(Object id) => _placeOf(toAny(id)!);

  /// Puts a point somewhere else. It keeps its connections.
  void moveTo(Object id, num x, num y) => _moveTo(toAny(id)!, x, y);

  /// Closes or opens a point, for example for a door. No way leads over a closed one.
  void setOpen(Object id, bool open) => _setOpen(toAny(id)!, open);

  /// Whether ways can lead over a point.
  bool isOpen(Object id) => _isOpen(toAny(id)!);

  /// Makes the ways to and from a point slower. 1 is normal, and 3 is worth a detour.
  void setCost(Object id, num cost) => _setCost(toAny(id)!, cost);

  /// Connects two points, in both directions unless `oneWay` says otherwise.
  ///
  /// - [oneWay]: Only from the first point to the second, such as a ledge to jump down from. Default false.
  /// - [cost]: How slow it is: 1 is normal, and 3 is worth a detour. Default 1.
  void connect(Object from, Object to, {bool? oneWay, num? cost}) {
    final it = JSObject();
    if (oneWay != null) it['oneWay'] = oneWay.toJS;
    if (cost != null) it['cost'] = cost.toJS;
    _connect(toAny(from)!, toAny(to)!, it);
  }

  /// Takes the connection between two points away, in both directions.
  void disconnect(Object from, Object to) => _disconnect(toAny(from)!, toAny(to)!);

  /// The points that a point leads to.
  List<Object> connectionsOf(Object id) => [for (final each in _connectionsOf(toAny(id)!).toDart) fromAny(each) as Object];

  /// The open point that is nearest to a place in the world, or null if there is none.
  Object? nearest(num x, num y) => switch (_nearest(x, y)) { null => null, final it => fromAny(it) as Object };

  /// The names of the points from one to another by the shortest way, with both, or null without a way.
  List<Object>? findRoute(Object from, Object to) => switch (_findRoute(toAny(from)!, toAny(to)!)) { null => null, final it => [for (final each in it.toDart) fromAny(each) as Object] };

  @JS('ids')
  external JSArray<JSAny> get _ids;
  @JS('has')
  external bool _has(JSAny id);
  @JS('add')
  external void _add(JSAny id, num x, num y, [num cost]);
  @JS('remove')
  external void _remove(JSAny id);
  @JS('placeOf')
  external Vec2 _placeOf(JSAny id);
  @JS('moveTo')
  external void _moveTo(JSAny id, num x, num y);
  @JS('setOpen')
  external void _setOpen(JSAny id, bool open);
  @JS('isOpen')
  external bool _isOpen(JSAny id);
  @JS('setCost')
  external void _setCost(JSAny id, num cost);
  @JS('connect')
  external void _connect(JSAny from, JSAny to, [JSObject settings]);
  @JS('disconnect')
  external void _disconnect(JSAny from, JSAny to);
  @JS('connectionsOf')
  external JSArray<JSAny> _connectionsOf(JSAny id);
  @JS('nearest')
  external JSAny? _nearest(num x, num y);
  @JS('findRoute')
  external JSArray<JSAny>? _findRoute(JSAny from, JSAny to);
}

/// A mesh as the editor keeps it in the file.
extension type BakedMesh._(JSObject _) implements JSObject {
  /// The corners of all polygons, in meters from the node.
  List<(double, double)> get points => [for (final each in _points.toDart) fromPair(each)];

  /// Convex polygons, as the numbers of their corners.
  List<List<int>> get polygons => [for (final each in _polygons.toDart) [for (final each in each.toDart) each.toDartInt]];

  /// Stands for everything that it was baked from, so that the editor sees when that has changed.
  external String? get from;

  @JS('points')
  external JSArray<JSArray<JSNumber>> get _points;
  @JS('polygons')
  external JSArray<JSArray<JSNumber>> get _polygons;
}

/// What a navigation mesh is made from.
final class NavMeshDef extends PartDef<NavMesh> {
  /// What a navigation mesh is made from.
  ///
  /// - [area]: The corners of the area to walk in, in meters from the node.
  /// - [clearance]: Keeps ways this many meters away from walls and from the edge of the area. Default 0.3.
  /// - [blockedBy]: Shapes of these categories are in the way. Only those of static bodies count. Default all.
  /// - [baked]: The mesh that the editor has made. Without it, the game makes one when it first needs it.
  NavMeshDef({required List<(num, num)> area, num? clearance, List<String>? blockedBy, BakedMesh? baked}) : super(ComponentName.navmesh, JSObject()) {
    final it = js;
    it['area'] = [for (final each in area) toPair(each)].toJS;
    if (clearance != null) it['clearance'] = clearance.toJS;
    if (blockedBy != null) it['blockedBy'] = [for (final each in blockedBy) each.toJS].toJS;
    if (baked != null) it['baked'] = baked;
  }
}

/// An area to walk in, without what is in the way: static bodies and solid tiles, but no triggers and
/// nothing that lets characters through from one side. It is made of a few large polygons, so ways over
/// it are found quickly, and they are straight in every direction.
///
/// The editor bakes it, so nothing has to be worked out when the game starts. It doesn't notice by itself
/// when walls change while the game runs: call `bake`.
extension type NavMesh._(JSObject _) implements NavMap, JSObject {
  /// The corners of the area to walk in, in meters from the node. Another one counts from the next `bake`.
  List<(double, double)> get area => [for (final each in _area.toDart) fromPair(each)];
  set area(List<(num, num)> value) => _area = [for (final each in value) toPair(each)].toJS;

  /// Keeps ways this many meters away from walls. Another value counts from the next `bake`.
  external double get clearance;
  external set clearance(num value);

  /// Shapes of these categories are in the way, or null for all. Counts from the next `bake`.
  List<String>? get blockedBy => switch (_blockedBy) { null => null, final it => [for (final each in it.toDart) each.toDart] };
  set blockedBy(List<String>? value) => _blockedBy = switch (value) { null => null, final it => [for (final each in it) each.toJS].toJS };

  /// Makes the mesh again from the static bodies that are there now, such as after a wall has fallen.
  external void bake();

  /// The convex polygons that it is made of, in meters from the node, for example to draw them.
  List<List<Vec2>> get polygons => [for (final each in _polygons.toDart) each.toDart];

  /// Whether a place in the world is on the mesh.
  external bool isOpen(num x, num y);

  /// The place on the mesh that is nearest to one in the world, or null if the mesh is empty.
  external Vec2? nearest(num x, num y);

  /// Any place on the mesh, for characters that wander about. Null if the mesh is empty.
  external Vec2? randomPlace();

  @JS('area')
  external JSArray<JSArray<JSNumber>> get _area;
  @JS('area')
  external set _area(JSArray<JSArray<JSNumber>> value);
  @JS('blockedBy')
  external JSArray<JSString>? get _blockedBy;
  @JS('blockedBy')
  external set _blockedBy(JSArray<JSString>? value);
  @JS('polygons')
  external JSArray<JSArray<Vec2>> get _polygons;
}

/// Makes maps for finding a way.
final Navigation = NavigationApi._(engine['Navigation'] as JSObject);

/// What [Navigation] can do.
extension type NavigationApi._(JSObject _) implements JSObject {
  /// Makes a map from the static bodies of the running scene.
  ///
  /// - [area]: The part of the world to cover.
  /// - [cellSize]: Meters per cell. Smaller is more exact and slower.
  /// - [blockedBy]: Bodies of these categories are in the way. Only static ones count. Default all.
  /// - [clearance]: Keeps paths this many meters away from walls. Default 0.
  NavGrid createGrid({required Rect area, required num cellSize, List<String>? blockedBy, num? clearance}) {
    final it = JSObject();
    it['area'] = area;
    it['cellSize'] = cellSize.toJS;
    if (blockedBy != null) it['blockedBy'] = [for (final each in blockedBy) each.toJS].toJS;
    if (clearance != null) it['clearance'] = clearance.toJS;
    return _createGrid(it);
  }

  /// Makes a map from a tilemap. Solid tiles are in the way. It follows when tiles change.
  external NavGrid fromTilemap(Tilemap tilemap);

  /// Makes an empty map for your own points.
  external NavPoints createPoints();

  @JS('createGrid')
  external NavGrid _createGrid([JSObject settings]);
}

/// What an agent is made from.
final class AgentDef extends PartDef<Agent> {
  /// What an agent is made from.
  ///
  /// - [speed]: m/s. Default 3.
  /// - [arriveDistance]: How near is near enough, in meters. Default 0.1.
  /// - [chase]: The node that it goes after from the start, by its name, or by its place in the scene as in `Level/Player`.
  AgentDef({num? speed, num? arriveDistance, String? chase}) : super(ComponentName.agent, JSObject()) {
    final it = js;
    if (speed != null) it['speed'] = speed.toJS;
    if (arriveDistance != null) it['arriveDistance'] = arriveDistance.toJS;
    if (chase != null) it['chase'] = chase.toJS;
  }
}

/// Walks its node to a place by itself, around what is in the way. With a `Mover` or a body it
/// moves that, otherwise the node.
extension type Agent._(JSObject _) implements JSObject {
  /// The map that it uses: a grid, points or a navigation mesh. If it is null, it takes the navigation
  /// mesh of the scene that it stands on or that is nearest. Without one it goes straight ahead.
  external NavMap? get map;
  external set map(NavMap? value);

  /// m/s.
  external double get speed;
  external set speed(num value);

  /// How near is near enough, in meters.
  external double get arriveDistance;
  external set arriveDistance(num value);

  /// Goes to a place. The promise gives true on arrival, false if it can't or was sent elsewhere. When the
  /// map changes on the way, it looks for another way.
  Future<bool> goTo(num x, num y) => _goTo(x, y).toDart.then((it) => it.toDart);

  /// Goes after a node, and looks for a new way as it moves. Goes on until `stop`, `goTo` or `follow`.
  void chase(Node2D target) => _chase(target.js);

  /// Goes where these routes lead, like everyone else who shares them. When their goals move, or it is
  /// pushed away from there, it sets out again. Goes on until `stop`, `goTo` or `chase`.
  external void follow(RouteMap routes);

  /// Stays where it is.
  external void stop();

  /// Whether it is on its way.
  external bool get moving;

  /// The points it still has to pass.
  List<Vec2> get path => _path.toDart;

  /// Called when it arrives. When it chases a node, each time it catches up with it.
  void Function() onArrive(void Function() listener) => callable(_onArrive(listener.toJS));

  @JS('goTo')
  external JSPromise<JSBoolean> _goTo(num x, num y);
  @JS('chase')
  external void _chase(JSObject target);
  @JS('path')
  external JSArray<Vec2> get _path;
  @JS('onArrive')
  external JSFunction _onArrive(JSFunction listener);
}

/// A part of a clip without a name, in seconds from the start of the clip.
extension type RegionSpan._(JSObject _) implements JSObject {
  /// Makes one.
  factory RegionSpan({required num from, required num to}) {
    final it = JSObject();
    it['from'] = from.toJS;
    it['to'] = to.toJS;
    return RegionSpan._(it);
  }

  /// Where it begins.
  external double get from;

  /// Where it ends.
  external double get to;
}

/// A sound that is playing.
extension type Voice._(JSObject _) implements JSObject {
  /// The clip that it plays.
  external String get clip;

  /// The bus that it plays on.
  external Bus get bus;

  /// False when it has ended, was stopped, or never got a place on a full bus.
  external bool get playing;

  /// Seconds since the start of the clip.
  external double get time;

  /// Length of the clip in seconds.
  external double get duration;

  /// The region that is heard, or null if all of the clip plays, or a part without a name.
  external String? get region;

  /// Goes on with another region of the clip, or a part such as `{ from: 2, to: 3.5 }`. That works for clips that have
  /// regions, and for sounds that were started with one.
  ///
  /// - [when]: Default `now`. For `beat` and `bar`, the clip needs a tempo in the Audio sheet.
  /// - [loop]: Whether the new region repeats. Default as the sound did before.
  void goTo(Object? region, {RegionStart? when, bool? loop}) {
    final it = JSObject();
    if (when != null) it['when'] = when.name.toJS;
    if (loop != null) it['loop'] = loop.toJS;
    _goTo(toAny(region), it);
  }

  /// While true, it stands still.
  external bool get paused;
  external set paused(bool value);

  /// 0 to 1.
  external double get volume;
  external set volume(num value);

  /// 2 is an octave higher and twice as fast.
  external double get pitch;
  external set pitch(num value);

  /// -1 is left, 1 is right.
  external double get pan;
  external set pan(num value);

  /// Goes to another volume within this many seconds.
  external void fadeTo(num volume, num seconds);

  /// Ends it, and fades it out first if seconds are given.
  external void stop([num fadeSeconds]);

  /// Done when it ends or is stopped.
  Future<void> get finished => _finished.toDart;

  @JS('goTo')
  external void _goTo(JSAny? region, [JSObject settings]);
  @JS('finished')
  external JSPromise get _finished;
}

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

/// A channel of the mixer. All buses lead to the master.
extension type Bus._(JSObject _) implements JSObject {
  /// Its name.
  external String get name;

  /// 0 to 2. 1 leaves the sound as it is. The mixer shows it in decibels: 0.5 is about -6 dB, and 2 about +6 dB.
  external double get volume;
  external set volume(num value);

  /// Silences it and keeps the volume.
  external bool get muted;
  external set muted(bool value);

  /// -1 is left, 1 is right.
  external double get pan;
  external set pan(num value);

  /// Goes to another volume within this many seconds.
  external void fadeTo(num volume, num seconds);

  /// How loud it is now, 0 to 1. For meters and mouths that move.
  external double get level;

  /// The most sounds at a time.
  external int get maxVoices;
  external set maxVoices(int value);

  /// The effects from the mixer and from scripts. The first runs first.
  List<AudioEffect> get effects => _effects.toDart;

  /// Adds an effect after those that the bus has. What isn't given gets its usual value.
  AudioEffect addEffect(AudioEffectKind kind, {num? cutoff, num? size, num? mix, num? time, num? feedback, num? threshold, num? ratio, num? ceiling}) =>
      _addEffect(kind.name, numbers({'cutoff': cutoff, 'size': size, 'mix': mix, 'time': time, 'feedback': feedback, 'threshold': threshold, 'ratio': ratio, 'ceiling': ceiling}));

  @JS('addEffect')
  external AudioEffect _addEffect(String kind, JSObject settings);

  /// Takes an effect away.
  external void removeEffect(AudioEffect effect);

  @JS('effects')
  external JSArray<AudioEffect> get _effects;
}

/// The bus that all others lead to. A limiter at its end keeps loud sounds from crackling.
extension type MasterBus._(JSObject _) implements Bus, JSObject {
  /// The limiter doesn't let the game get louder than this, in decibels from -40 to 0. Default -1.
  external double get ceiling;
  external set ceiling(num value);

  /// By how many decibels the limiter turns the sound down now. 0 while there is no need to.
  external double get reduction;
}

/// Where a song changes its tempo: at a beat, or at a time in seconds.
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

/// How fast a song is, and where its beats are.
extension type Tempo._(JSObject _) implements JSObject {
  /// Makes one.
  factory Tempo({required num bpm, int? beatsPerBar, num? firstBeat, List<TempoChange>? changes}) {
    final it = JSObject();
    it['bpm'] = bpm.toJS;
    if (beatsPerBar != null) it['beatsPerBar'] = beatsPerBar.toJS;
    if (firstBeat != null) it['firstBeat'] = firstBeat.toJS;
    if (changes != null) it['changes'] = changes.toJS;
    return Tempo._(it);
  }

  /// Beats per minute.
  external double get bpm;

  /// Default 4.
  external int? get beatsPerBar;

  /// Seconds until the first beat of the first bar, which is beat 0. Default 0.
  external double? get firstBeat;

  /// Where the song gets faster or slower, in the order of the song.
  List<TempoChange>? get changes => switch (_changes) { null => null, final it => it.toDart };

  @JS('changes')
  external JSArray<TempoChange>? get _changes;
}

/// A clip that plays together with others, with settings of its own.
extension type SyncedTrackDef._(JSObject _) implements JSObject {
  /// Makes one.
  factory SyncedTrackDef({required String clip, String? name, String? bus, num? volume, num? pan, bool? muted}) {
    final it = JSObject();
    it['clip'] = clip.toJS;
    if (name != null) it['name'] = name.toJS;
    if (bus != null) it['bus'] = bus.toJS;
    if (volume != null) it['volume'] = volume.toJS;
    if (pan != null) it['pan'] = pan.toJS;
    if (muted != null) it['muted'] = muted.toJS;
    return SyncedTrackDef._(it);
  }

  /// The sound.
  external String get clip;

  /// What to call it in `song.track(name)`. Default the name of the file without its ending.
  external String? get name;

  /// Default that of the song.
  external String? get bus;

  /// 0 to 1. Default 1.
  external double? get volume;

  /// -1 is left, 1 is right. Default 0.
  external double? get pan;

  /// Plays along without being heard. Default false.
  external bool? get muted;
}

/// One track of a song.
extension type SyncedTrack._(JSObject _) implements JSObject {
  /// The clip that it plays.
  external String get clip;

  /// What `song.track(name)` finds it by.
  external String get name;

  /// The bus that it plays on.
  external Bus get bus;

  /// 0 to 1.
  external double get volume;
  external set volume(num value);

  /// Silences it. It goes on with the others, so it is at the right place when it is heard again.
  external bool get muted;
  external set muted(bool value);

  /// -1 is left, 1 is right.
  external double get pan;
  external set pan(num value);

  /// Goes to another volume within this many seconds.
  external void fadeTo(num volume, num seconds);
}

/// Clips that play as one, from `Audio.playSynced`. They start, pause, repeat and change their speed on the same
/// sample of the sound, so they can't drift apart.
///
/// Its clock follows the sound and not the frames: `time` and `beat` are what the player hears right now. Place notes
/// by them in every frame, instead of adding up `Time.delta`.
extension type Song._(JSObject _) implements JSObject {
  /// Its tracks, in the order in which they were given.
  List<SyncedTrack> get tracks => _tracks.toDart;

  /// The track with this name, or with this clip. Throws if there is none.
  external SyncedTrack track(String name);

  /// Done when all clips are loaded. The song starts then, unless it is paused.
  Future<void> get loaded => _loaded.toDart;

  /// False once it has ended or was stopped. It is over then: play it again with `Audio.playSynced`.
  external bool get playing;

  /// Done when it ends or is stopped.
  Future<void> get finished => _finished.toDart;

  /// Seconds of the longest clip. 0 until all are loaded.
  external double get duration;

  /// Seconds into the song that the player hears now. Negative before the start. Setting it goes there.
  external double get time;
  external set time(num value);

  /// While true, it stands still. `Game.pause()` doesn't do that by itself.
  external bool get paused;
  external set paused(bool value);

  /// 2 is twice as fast and an octave higher. From 0.1 to 8.
  external double get speed;
  external set speed(num value);

  /// Whether it begins again at its end.
  external bool get loop;
  external set loop(bool value);

  /// The region that is heard, or null if all of the song plays, or a part without a name.
  external String? get region;

  /// Goes on with another region of its clips, or a part such as `{ from: 2, to: 30 }`. All tracks go along.
  ///
  /// - [when]: Default `now`. For `beat` and `bar`, the clip needs a tempo in the Audio sheet.
  /// - [loop]: Whether the new region repeats. Default as the sound did before.
  void goTo(Object? region, {RegionStart? when, bool? loop}) {
    final it = JSObject();
    if (when != null) it['when'] = when.name.toJS;
    if (loop != null) it['loop'] = loop.toJS;
    _goTo(toAny(region), it);
  }

  /// 0 to 1, for all tracks.
  external double get volume;
  external set volume(num value);

  /// Goes to another volume within this many seconds.
  external void fadeTo(num volume, num seconds);

  /// Ends it, and fades it out first if seconds are given.
  external void stop([num fadeSeconds]);

  /// The beat that the player hears now, with its fraction: 4.5 is halfway from beat 4 to beat 5. The first is 0.
  external double get beat;

  /// The bar that the player hears now, with its fraction. The first is 0.
  external double get bar;

  /// Beats per minute at this place of the song. `speed` doesn't change it.
  external double get bpm;

  /// Seconds into the song at which a beat is.
  external double beatToTime(num beat);

  /// The beat, with its fraction, at so many seconds into the song.
  external double timeToBeat(num time);

  /// Called in the frame in which a beat is heard, and once for each beat even if a frame was slow. With
  /// `every` 0.5 also on the half beats, with 2 on every other beat.
  void Function() onBeat(void Function(double beat) listener, [num? every]) {
    if (every == null) return callable(_onBeat(listener.toJS));
    return callable(_onBeat(listener.toJS, every));
  }

  /// Called in the frame in which a bar begins.
  void Function() onBar(void Function(int bar) listener) => callable(_onBar(listener.toJS));

  /// Where in the song the player was at the moment of a press, which `Input.events` gives.
  double timeOf(ButtonEvent event) => _timeOf(event);

  @JS('timeOf')
  external double _timeOf(JSObject event);

  /// Plays a sound at an exact time of the song. Ask for it 0.1 seconds ahead or more. It plays once. What it returns
  /// calls it off.
  void Function() playAt(num time, String clip, {String? bus, num? volume, num? pitch, num? pan, num? fadeIn, num? from}) {
    final it = numbers({'volume': volume, 'pitch': pitch, 'pan': pan, 'fadeIn': fadeIn, 'from': from});
    if (bus != null) it['bus'] = bus.toJS;
    return callable(_playAt(time, clip, it));
  }

  @JS('playAt')
  external JSFunction _playAt(num time, String clip, JSObject options);

  @JS('tracks')
  external JSArray<SyncedTrack> get _tracks;
  @JS('loaded')
  external JSPromise get _loaded;
  @JS('finished')
  external JSPromise get _finished;
  @JS('goTo')
  external void _goTo(JSAny? region, [JSObject settings]);
  @JS('onBeat')
  external JSFunction _onBeat(JSFunction listener, [num every]);
  @JS('onBar')
  external JSFunction _onBar(JSFunction listener);
}

/// Sounds and the mixer. Browsers allow no sound before the first click or key press. What is
/// played before that is left out, except loops and music, which start then. In a browser that can't
/// play sound at all, everything here still works and stays silent.
///
/// A clip that doesn't exist is reported as a warning and plays nothing. It doesn't stop the script.
final Audio = AudioApi._(engine['Audio'] as JSObject);

/// What [Audio] can do.
extension type AudioApi._(JSObject _) implements JSObject {
  /// Starts a clip on the mixer and returns the voice, so it can be stopped or faded later.
  ///
  /// - [bus]: Mixer bus. Default the one that the project gives the clip, or else "SFX".
  /// - [volume]: 0 to 1. Default 1.
  /// - [pitch]: 2 is an octave higher and twice as fast. Default 1.
  /// - [pan]: -1 is left, 1 is right. Default 0. It isn't used together with `at`.
  /// - [loop]: Repeat until stopped. Default false.
  /// - [region]: Plays only this region of the clip, or a part such as `{ from: 2, to: 3.5 }`. `loop` repeats just that.
  /// - [fadeIn]: Seconds to go from silence to `volume`. Default 0.
  /// - [delay]: Seconds to wait first. Default 0.
  /// - [when]: The exact moment to start at, in seconds as `Audio.time` counts them, such as `Audio.time + 0.5`. If it is over, the sound starts at once. For a place in a song there is `song.playAt`.
  /// - [from]: Seconds into the clip to start from. Default 0, or where the region begins.
  /// - [vary]: Changes volume and pitch by up to this much at random, so that steps don't sound the same.
  /// - [priority]: When a bus is full, higher ones push out lower ones, and the oldest of equal ones. Default 0.
  /// - [at]: Plays it at a place in the world, or at a node and follows it. Far away it is quieter.
  /// - [minDistance]: Up to this many meters away it has its full volume. Default 2.
  /// - [maxDistance]: From this many meters on it can't be heard. Default 20.
  Voice play(String clip, {String? bus, num? volume, num? pitch, num? pan, bool? loop, Object? region, num? fadeIn, num? delay, num? when, num? from, Vary? vary, num? priority, Object? at, num? minDistance, num? maxDistance}) {
    final it = JSObject();
    if (bus != null) it['bus'] = bus.toJS;
    if (volume != null) it['volume'] = volume.toJS;
    if (pitch != null) it['pitch'] = pitch.toJS;
    if (pan != null) it['pan'] = pan.toJS;
    if (loop != null) it['loop'] = loop.toJS;
    if (region != null) it['region'] = toAny(region);
    if (fadeIn != null) it['fadeIn'] = fadeIn.toJS;
    if (delay != null) it['delay'] = delay.toJS;
    if (when != null) it['when'] = when.toJS;
    if (from != null) it['from'] = from.toJS;
    if (vary != null) it['vary'] = vary;
    if (priority != null) it['priority'] = priority.toJS;
    if (at != null) it['at'] = toAny(at);
    if (minDistance != null) it['minDistance'] = minDistance.toJS;
    if (maxDistance != null) it['maxDistance'] = maxDistance.toJS;
    return _play(clip, it);
  }

  /// Plays a clip once, for sounds that need no more care.
  external void playOneShot(String clip, [num volume]);

  /// Plays music on the bus "Music", in place of what plays there. Null fades it out.
  ///
  /// - [fade]: Seconds in which the old music fades out and the new one in. Default 1.
  /// - [volume]: 0 to 1. Default 1.
  /// - [loop]: Default true.
  /// - [region]: Plays only this region of the clip, or a part such as `{ from: 2, to: 30 }`.
  /// - [when]: When to change: at once, or on the next beat or bar of the old music. For that, the project says how fast that music is: `"bpm": 120` at its clip. Default `now`.
  Voice? playMusic(String? clip, {num? fade, num? volume, bool? loop, Object? region, MusicStart? when}) {
    final it = JSObject();
    if (fade != null) it['fade'] = fade.toJS;
    if (volume != null) it['volume'] = volume.toJS;
    if (loop != null) it['loop'] = loop.toJS;
    if (region != null) it['region'] = toAny(region);
    if (when != null) it['when'] = when.name.toJS;
    return _playMusic(clip, it);
  }

  /// Plays several clips as one song. They wait for each other to load and then start on the same sample. A
  /// track is a clip, or a clip with settings of its own.
  ///
  /// - [bus]: The mixer bus of the tracks that name none. Default "Music".
  /// - [volume]: 0 to 1. Default 1.
  /// - [speed]: 2 is twice as fast and an octave higher. From 0.1 to 8. Default 1.
  /// - [loop]: Repeat until stopped. A shorter track waits for the longest one. Default false.
  /// - [region]: Plays only this region, or a part such as `{ from: 2, to: 30 }`. `loop` repeats just that. The first of the clips that has a region of this name says where it is, and all tracks go along.
  /// - [fadeIn]: Seconds to go from silence to `volume`. Default 0.
  /// - [delay]: Seconds of silence first, in which `time` counts up to 0. For a "3, 2, 1". Default 0.
  /// - [from]: Seconds into the song to start from. Default 0, or where the region begins.
  /// - [paused]: Waits until `paused` is set to false. Default false.
  /// - [tempo]: Default the one that the project gives the first clip that has one.
  Song playSynced(List<Object> tracks, {String? bus, num? volume, num? speed, bool? loop, Object? region, num? fadeIn, num? delay, num? from, bool? paused, Tempo? tempo}) {
    final it = JSObject();
    if (bus != null) it['bus'] = bus.toJS;
    if (volume != null) it['volume'] = volume.toJS;
    if (speed != null) it['speed'] = speed.toJS;
    if (loop != null) it['loop'] = loop.toJS;
    if (region != null) it['region'] = toAny(region);
    if (fadeIn != null) it['fadeIn'] = fadeIn.toJS;
    if (delay != null) it['delay'] = delay.toJS;
    if (from != null) it['from'] = from.toJS;
    if (paused != null) it['paused'] = paused.toJS;
    if (tempo != null) it['tempo'] = tempo;
    return _playSynced([for (final each in tracks) toAny(each)].toJS, it);
  }

  /// Seconds on the exact clock of the sound, for `when` in `Audio.play`. What starts now is heard `latency` later.
  external double get time;

  /// Seconds that sound takes from the game to the ear, as far as the browser knows, and `offset`.
  external double get latency;

  /// How many seconds later than the browser says the player hears the sound, as with some wireless headphones. Songs count
  /// with it. It is remembered for the next visit. Default 0.
  external double get offset;
  external set offset(num value);

  /// Pauses all sounds, or those on one bus. Sounds that start later play.
  external void pauseAll([String bus]);

  /// Goes on with what `pauseAll` has paused.
  external void resumeAll([String bus]);

  /// Stops all sounds, or those on one bus.
  external void stopAll([String bus]);

  /// What is playing now, without the songs of `playSynced`.
  List<Voice> get playing => _playing.toDart;

  /// A bus of the mixer, or the master as "Master". Throws if there is none with this name.
  external Bus bus(String name);

  /// Everything goes through this one. No sound plays on it directly, so it has no `maxVoices`.
  external MasterBus get master;

  /// Whose place counts for sounds in the world. Null is the camera.
  Node2D? get listener => switch (_listener) { null => null, final it => wrap<Node2D>(it) };
  set listener(Node2D? value) => _listener = switch (value) { null => null, final it => it.js };

  /// Whether the browser allows sound yet.
  external bool get unlocked;

  /// Called when the browser allows sound, or at once if it does already.
  void Function() onUnlock(void Function() listener) => callable(_onUnlock(listener.toJS));

  @JS('play')
  external Voice _play(String clip, [JSObject settings]);
  @JS('playMusic')
  external Voice? _playMusic(String? clip, [JSObject settings]);
  @JS('playSynced')
  external Song _playSynced(JSArray<JSAny?> tracks, [JSObject settings]);
  @JS('playing')
  external JSArray<Voice> get _playing;
  @JS('listener')
  external JSObject? get _listener;
  @JS('listener')
  external set _listener(JSObject? value);
  @JS('onUnlock')
  external JSFunction _onUnlock(JSFunction listener);
}

/// What the sound at a node is made from.
final class AudioEmitterDef extends PartDef<AudioEmitter> {
  /// What the sound at a node is made from.
  ///
  /// - [clip]: The sound.
  /// - [region]: Plays only this region of it.
  /// - [bus]: Default the one that the project gives the clip, or else "SFX".
  /// - [volume]: 0 to 1. Default 1.
  /// - [pitch]: Default 1.
  /// - [loop]: Default false.
  /// - [autoplay]: Starts with the node. Default false.
  /// - [spatial]: Gets quieter with distance. Default true.
  /// - [minDistance]: Up to this many meters away it has its full volume. Default 2.
  /// - [maxDistance]: From this many meters on it can't be heard. Default 20.
  AudioEmitterDef({required String clip, String? region, String? bus, num? volume, num? pitch, bool? loop, bool? autoplay, bool? spatial, num? minDistance, num? maxDistance}) : super(ComponentName.audio, JSObject()) {
    final it = js;
    it['clip'] = clip.toJS;
    if (region != null) it['region'] = region.toJS;
    if (bus != null) it['bus'] = bus.toJS;
    if (volume != null) it['volume'] = volume.toJS;
    if (pitch != null) it['pitch'] = pitch.toJS;
    if (loop != null) it['loop'] = loop.toJS;
    if (autoplay != null) it['autoplay'] = autoplay.toJS;
    if (spatial != null) it['spatial'] = spatial.toJS;
    if (minDistance != null) it['minDistance'] = minDistance.toJS;
    if (maxDistance != null) it['maxDistance'] = maxDistance.toJS;
  }
}

/// A sound at the place of its node. It stops when the node is destroyed.
extension type AudioEmitter._(JSObject _) implements JSObject {
  /// What the next `play()` plays.
  external String get clip;
  external set clip(String value);

  /// Which region of it the next `play()` plays. Null is all of the clip.
  external String? get region;
  external set region(String? value);

  /// 0 to 1.
  external double get volume;
  external set volume(num value);

  /// 2 is an octave higher and twice as fast.
  external double get pitch;
  external set pitch(num value);

  /// Whether the next `play()` repeats it until it is stopped.
  external bool get loop;
  external set loop(bool value);

  /// Whether it is playing.
  external bool get playing;

  /// Plays it from the start. What it played before is stopped.
  external Voice play();

  /// Ends it, and fades it out first if seconds are given.
  external void stop([num fadeSeconds]);
}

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
abstract class UiElement extends SceneNode {
  /// Makes one that isn't in the scene yet. `parent.add(node)` puts it there.
  UiElement([super.name]);

  _UiElementJs get _uiElement => _UiElementJs._(js);

  /// What it holds on to.
  UiAnchor get anchor => UiAnchor.values.byName(_uiElement._anchor);
  set anchor(UiAnchor value) => _uiElement._anchor = value.name;

  /// Pixels to the right of the anchor.
  double get x => _uiElement._x;
  set x(num value) => _uiElement._x = value;

  /// Pixels below the anchor.
  double get y => _uiElement._y;
  set y(num value) => _uiElement._y = value;

  /// Pixels. Null is as large as what is in it.
  double? get width => _uiElement._width;
  set width(num? value) => _uiElement._width = value;

  /// Pixels. Null is as large as what is in it.
  double? get height => _uiElement._height;
  set height(num? value) => _uiElement._height = value;

  /// Pixels between the edge and what is in it.
  double get padding => _uiElement._padding;
  set padding(num value) => _uiElement._padding = value;

  /// A color or an image, which has to be loaded. Null is nothing.
  dynamic get background => fromAny(_uiElement._background);
  set background(Object? value) => _uiElement._background = toAny(value);

  /// How many pixels at each side of a background image are kept as they are. Null is a third of it.
  double? get edge => _uiElement._edge;
  set edge(num? value) => _uiElement._edge = value;

  /// Rounds the corners of a background color, in pixels.
  double get corner => _uiElement._corner;
  set corner(num value) => _uiElement._corner = value;

  /// Where it was on the screen in the last picture.
  Rect get bounds => _uiElement._bounds;

  /// False makes it gray and ignores clicks, here and below. Scripts and timers go on.
  bool get enabled => _uiElement._enabled;
  set enabled(bool value) => _uiElement._enabled = value;

  /// Whether the pointer is over it.
  bool get hovered => _uiElement._hovered;

  /// Whether keys and the gamepad go to it.
  bool get focused => _uiElement._focused;

  /// Sends keys and the gamepad to it.
  void focus() => _uiElement._focus();

  /// A method to write: called when it is clicked, tapped, or chosen with a key or the gamepad. An
  /// element that does nothing with the pointer, such as a label, lets it through to what is behind,
  /// unless its script has this method or somebody listens to `clicked`.
  void onClick() => inherited('onClick');

  /// For other scripts: `button.clicked.on(() => …)`. After `onClick`.
  Signal<void> get clicked => Signal<void>.of(_uiElement._clicked);
}

extension type _UiElementJs._(JSObject _) implements JSObject {
  @JS('anchor')
  external String get _anchor;
  @JS('anchor')
  external set _anchor(String value);
  @JS('x')
  external double get _x;
  @JS('x')
  external set _x(num value);
  @JS('y')
  external double get _y;
  @JS('y')
  external set _y(num value);
  @JS('width')
  external double? get _width;
  @JS('width')
  external set _width(num? value);
  @JS('height')
  external double? get _height;
  @JS('height')
  external set _height(num? value);
  @JS('padding')
  external double get _padding;
  @JS('padding')
  external set _padding(num value);
  @JS('background')
  external JSAny? get _background;
  @JS('background')
  external set _background(JSAny? value);
  @JS('edge')
  external double? get _edge;
  @JS('edge')
  external set _edge(num? value);
  @JS('corner')
  external double get _corner;
  @JS('corner')
  external set _corner(num value);
  @JS('bounds')
  external Rect get _bounds;
  @JS('enabled')
  external bool get _enabled;
  @JS('enabled')
  external set _enabled(bool value);
  @JS('hovered')
  external bool get _hovered;
  @JS('focused')
  external bool get _focused;
  @JS('focus')
  external void _focus();
  @JS('clicked')
  external JSObject get _clicked;
}

/// Text.
class Label extends UiElement {
  /// Makes one that isn't in the scene yet. `parent.add(node)` puts it there.
  Label([super.name]);

  _LabelJs get _label => _LabelJs._(js);

  /// The words.
  String get text => _label._text;
  set text(String value) => _label._text = value;

  /// The file of the font. It has to be loaded.
  String get font => _label._font;
  set font(String value) => _label._font = value;

  /// Height of a line in pixels.
  double get fontSize => _label._fontSize;
  set fontSize(num value) => _label._fontSize = value;

  /// The color of the words.
  int get color => _label._color;
  set color(int value) => _label._color = value;

  /// Where the words are.
  TextAlign get align => TextAlign.values.byName(_label._align);
  set align(TextAlign value) => _label._align = value.name;
}

extension type _LabelJs._(JSObject _) implements JSObject {
  @JS('text')
  external String get _text;
  @JS('text')
  external set _text(String value);
  @JS('font')
  external String get _font;
  @JS('font')
  external set _font(String value);
  @JS('fontSize')
  external double get _fontSize;
  @JS('fontSize')
  external set _fontSize(num value);
  @JS('color')
  external int get _color;
  @JS('color')
  external set _color(int value);
  @JS('align')
  external String get _align;
  @JS('align')
  external set _align(String value);
}

/// Can be clicked. It holds its words, or the elements below it.
class Button extends UiElement {
  /// Makes one that isn't in the scene yet. `parent.add(node)` puts it there.
  Button([super.name]);

  _ButtonJs get _button => _ButtonJs._(js);

  /// The words.
  String get text => _button._text;
  set text(String value) => _button._text = value;

  /// The file of the font. It has to be loaded.
  String get font => _button._font;
  set font(String value) => _button._font = value;

  /// Height of a line in pixels.
  double get fontSize => _button._fontSize;
  set fontSize(num value) => _button._fontSize = value;

  /// The color of the words.
  int get color => _button._color;
  set color(int value) => _button._color = value;

  /// Where the words are.
  TextAlign get align => TextAlign.values.byName(_button._align);
  set align(TextAlign value) => _button._align = value.name;

  /// Whether it has the focus when it appears.
  bool get autofocus => _button._autofocus;
  set autofocus(bool value) => _button._autofocus = value;
}

extension type _ButtonJs._(JSObject _) implements JSObject {
  @JS('text')
  external String get _text;
  @JS('text')
  external set _text(String value);
  @JS('font')
  external String get _font;
  @JS('font')
  external set _font(String value);
  @JS('fontSize')
  external double get _fontSize;
  @JS('fontSize')
  external set _fontSize(num value);
  @JS('color')
  external int get _color;
  @JS('color')
  external set _color(int value);
  @JS('align')
  external String get _align;
  @JS('align')
  external set _align(String value);
  @JS('autofocus')
  external bool get _autofocus;
  @JS('autofocus')
  external set _autofocus(bool value);
}

/// An image.
class Picture extends UiElement {
  /// Makes one that isn't in the scene yet. `parent.add(node)` puts it there.
  Picture([super.name]);

  _PictureJs get _picture => _PictureJs._(js);

  /// The file of the image. It has to be loaded.
  String? get texture => _picture._texture;
  set texture(String? value) => _picture._texture = value;
}

extension type _PictureJs._(JSObject _) implements JSObject {
  @JS('texture')
  external String? get _texture;
  @JS('texture')
  external set _texture(String? value);
}

/// A box with a color or an image, for what is below it.
class Panel extends UiElement {
  /// Makes one that isn't in the scene yet. `parent.add(node)` puts it there.
  Panel([super.name]);
}

/// Puts the elements below side by side.
class Row extends UiElement {
  /// Makes one that isn't in the scene yet. `parent.add(node)` puts it there.
  Row([super.name]);

  _RowJs get _row => _RowJs._(js);

  /// Pixels between them.
  double get gap => _row._gap;
  set gap(num value) => _row._gap = value;
}

extension type _RowJs._(JSObject _) implements JSObject {
  @JS('gap')
  external double get _gap;
  @JS('gap')
  external set _gap(num value);
}

/// Puts the elements below one under the other.
class Column extends UiElement {
  /// Makes one that isn't in the scene yet. `parent.add(node)` puts it there.
  Column([super.name]);

  _ColumnJs get _column => _ColumnJs._(js);

  /// Pixels between them.
  double get gap => _column._gap;
  set gap(num value) => _column._gap = value;
}

extension type _ColumnJs._(JSObject _) implements JSObject {
  @JS('gap')
  external double get _gap;
  @JS('gap')
  external set _gap(num value);
}

/// Puts the elements below in rows and columns.
class Grid extends UiElement {
  /// Makes one that isn't in the scene yet. `parent.add(node)` puts it there.
  Grid([super.name]);

  _GridJs get _grid => _GridJs._(js);

  /// Pixels between them.
  double get gap => _grid._gap;
  set gap(num value) => _grid._gap = value;

  /// How many are side by side.
  int get columns => _grid._columns;
  set columns(int value) => _grid._columns = value;
}

extension type _GridJs._(JSObject _) implements JSObject {
  @JS('gap')
  external double get _gap;
  @JS('gap')
  external set _gap(num value);
  @JS('columns')
  external int get _columns;
  @JS('columns')
  external set _columns(int value);
}

/// Shows a part of what is below, which can be scrolled.
class ScrollArea extends UiElement {
  /// Makes one that isn't in the scene yet. `parent.add(node)` puts it there.
  ScrollArea([super.name]);

  _ScrollAreaJs get _scrollArea => _ScrollAreaJs._(js);

  /// The color of its bar.
  int get color => _scrollArea._color;
  set color(int value) => _scrollArea._color = value;

  /// How far it is scrolled to the right, in pixels. It stops at the ends.
  double get scrollX => _scrollArea._scrollX;
  set scrollX(num value) => _scrollArea._scrollX = value;

  /// How far it is scrolled down, in pixels. It stops at the ends.
  double get scrollY => _scrollArea._scrollY;
  set scrollY(num value) => _scrollArea._scrollY = value;
}

extension type _ScrollAreaJs._(JSObject _) implements JSObject {
  @JS('color')
  external int get _color;
  @JS('color')
  external set _color(int value);
  @JS('scrollX')
  external double get _scrollX;
  @JS('scrollX')
  external set _scrollX(num value);
  @JS('scrollY')
  external double get _scrollY;
  @JS('scrollY')
  external set _scrollY(num value);
}

/// Is on or off.
class Toggle extends UiElement {
  /// Makes one that isn't in the scene yet. `parent.add(node)` puts it there.
  Toggle([super.name]);

  _ToggleJs get _toggle => _ToggleJs._(js);

  /// Whether it is on.
  bool get checked => _toggle._checked;
  set checked(bool value) => _toggle._checked = value;

  /// The words beside its box.
  String get text => _toggle._text;
  set text(String value) => _toggle._text = value;

  /// The file of the font. It has to be loaded.
  String get font => _toggle._font;
  set font(String value) => _toggle._font = value;

  /// Height of a line in pixels. The box is as high.
  double get fontSize => _toggle._fontSize;
  set fontSize(num value) => _toggle._fontSize = value;

  /// The color of the words.
  int get color => _toggle._color;
  set color(int value) => _toggle._color = value;

  /// Pixels between the box and the words.
  double get gap => _toggle._gap;
  set gap(num value) => _toggle._gap = value;

  /// Whether it has the focus when it appears.
  bool get autofocus => _toggle._autofocus;
  set autofocus(bool value) => _toggle._autofocus = value;

  /// A method to write: called when the player switches it. Not when a script does.
  void onChange() => inherited('onChange');

  /// For other scripts: `toggle.changed.on((toggle) => …)`.
  Signal<Toggle> get changed => Signal<Toggle>.of(_toggle._changed);
}

extension type _ToggleJs._(JSObject _) implements JSObject {
  @JS('checked')
  external bool get _checked;
  @JS('checked')
  external set _checked(bool value);
  @JS('text')
  external String get _text;
  @JS('text')
  external set _text(String value);
  @JS('font')
  external String get _font;
  @JS('font')
  external set _font(String value);
  @JS('fontSize')
  external double get _fontSize;
  @JS('fontSize')
  external set _fontSize(num value);
  @JS('color')
  external int get _color;
  @JS('color')
  external set _color(int value);
  @JS('gap')
  external double get _gap;
  @JS('gap')
  external set _gap(num value);
  @JS('autofocus')
  external bool get _autofocus;
  @JS('autofocus')
  external set _autofocus(bool value);
  @JS('changed')
  external JSObject get _changed;
}

/// Chooses a number by dragging.
class Slider extends UiElement {
  /// Makes one that isn't in the scene yet. `parent.add(node)` puts it there.
  Slider([super.name]);

  _SliderJs get _slider => _SliderJs._(js);

  /// The number. It stays between `min` and `max`.
  double get value => _slider._value;
  set value(num value) => _slider._value = value;

  /// The smallest value.
  double get min => _slider._min;
  set min(num value) => _slider._min = value;

  /// The largest value.
  double get max => _slider._max;
  set max(num value) => _slider._max = value;

  /// It goes from one multiple of this to the next. 0 is any number.
  double get stepSize => _slider._stepSize;
  set stepSize(num value) => _slider._stepSize = value;

  /// The color of the part up to the value.
  int get color => _slider._color;
  set color(int value) => _slider._color = value;

  /// Whether it has the focus when it appears.
  bool get autofocus => _slider._autofocus;
  set autofocus(bool value) => _slider._autofocus = value;

  /// A method to write: called when the player moves it. Not when a script does.
  void onChange() => inherited('onChange');

  /// For other scripts: `slider.changed.on((slider) => …)`.
  Signal<Slider> get changed => Signal<Slider>.of(_slider._changed);
}

extension type _SliderJs._(JSObject _) implements JSObject {
  @JS('value')
  external double get _value;
  @JS('value')
  external set _value(num value);
  @JS('min')
  external double get _min;
  @JS('min')
  external set _min(num value);
  @JS('max')
  external double get _max;
  @JS('max')
  external set _max(num value);
  @JS('stepSize')
  external double get _stepSize;
  @JS('stepSize')
  external set _stepSize(num value);
  @JS('color')
  external int get _color;
  @JS('color')
  external set _color(int value);
  @JS('autofocus')
  external bool get _autofocus;
  @JS('autofocus')
  external set _autofocus(bool value);
  @JS('changed')
  external JSObject get _changed;
}

/// Shows a number as a bar.
class ProgressBar extends UiElement {
  /// Makes one that isn't in the scene yet. `parent.add(node)` puts it there.
  ProgressBar([super.name]);

  _ProgressBarJs get _progressBar => _ProgressBarJs._(js);

  /// The number. It stays between `min` and `max`.
  double get value => _progressBar._value;
  set value(num value) => _progressBar._value = value;

  /// Where the bar is empty.
  double get min => _progressBar._min;
  set min(num value) => _progressBar._min = value;

  /// Where the bar is full.
  double get max => _progressBar._max;
  set max(num value) => _progressBar._max = value;

  /// The color of the bar.
  int get color => _progressBar._color;
  set color(int value) => _progressBar._color = value;
}

extension type _ProgressBarJs._(JSObject _) implements JSObject {
  @JS('value')
  external double get _value;
  @JS('value')
  external set _value(num value);
  @JS('min')
  external double get _min;
  @JS('min')
  external set _min(num value);
  @JS('max')
  external double get _max;
  @JS('max')
  external set _max(num value);
  @JS('color')
  external int get _color;
  @JS('color')
  external set _color(int value);
}

/// One line to type in.
class TextInput extends UiElement {
  /// Makes one that isn't in the scene yet. `parent.add(node)` puts it there.
  TextInput([super.name]);

  _TextInputJs get _textInput => _TextInputJs._(js);

  /// What was typed.
  String get text => _textInput._text;
  set text(String value) => _textInput._text = value;

  /// What it shows while it is empty.
  String get placeholder => _textInput._placeholder;
  set placeholder(String value) => _textInput._placeholder = value;

  /// How many letters fit in it.
  int get maxLength => _textInput._maxLength;
  set maxLength(int value) => _textInput._maxLength = value;

  /// The file of the font. It has to be loaded.
  String get font => _textInput._font;
  set font(String value) => _textInput._font = value;

  /// Height of the line in pixels.
  double get fontSize => _textInput._fontSize;
  set fontSize(num value) => _textInput._fontSize = value;

  /// The color of the words.
  int get color => _textInput._color;
  set color(int value) => _textInput._color = value;

  /// Whether it has the focus when it appears.
  bool get autofocus => _textInput._autofocus;
  set autofocus(bool value) => _textInput._autofocus = value;

  /// A method to write: called when the player changes the text. Not when a script does.
  void onChange() => inherited('onChange');

  /// A method to write: called when Enter is pressed in it.
  void onSubmit(String text) => inherited('onSubmit', text.toJS);

  /// For other scripts: `input.changed.on((input) => …)`.
  Signal<TextInput> get changed => Signal<TextInput>.of(_textInput._changed);

  /// For other scripts: `input.submitted.on((text) => …)`.
  Signal<String> get submitted => Signal<String>.of(_textInput._submitted);
}

extension type _TextInputJs._(JSObject _) implements JSObject {
  @JS('text')
  external String get _text;
  @JS('text')
  external set _text(String value);
  @JS('placeholder')
  external String get _placeholder;
  @JS('placeholder')
  external set _placeholder(String value);
  @JS('maxLength')
  external int get _maxLength;
  @JS('maxLength')
  external set _maxLength(int value);
  @JS('font')
  external String get _font;
  @JS('font')
  external set _font(String value);
  @JS('fontSize')
  external double get _fontSize;
  @JS('fontSize')
  external set _fontSize(num value);
  @JS('color')
  external int get _color;
  @JS('color')
  external set _color(int value);
  @JS('autofocus')
  external bool get _autofocus;
  @JS('autofocus')
  external set _autofocus(bool value);
  @JS('changed')
  external JSObject get _changed;
  @JS('submitted')
  external JSObject get _submitted;
}

/// The user interface as a whole.
final Ui = UiApi._(engine['Ui'] as JSObject);

/// What [Ui] can do.
extension type UiApi._(JSObject _) implements JSObject {
  /// The element that has the focus, or null.
  UiElement? get focused => switch (_focused) { null => null, final it => wrap<UiElement>(it) };

  /// Takes the focus away, so that the game gets all keys again.
  external void blur();

  /// Whether arrow keys and the gamepad move the focus from element to element. Default true. The
  /// focus goes to the nearest element in that direction. As long as nothing has the focus, only keys
  /// and buttons that no action uses give it to an element. Of clicks, only one on a `TextInput`
  /// does.
  external bool get navigation;
  external set navigation(bool value);

  /// Makes everything larger or smaller, for players who need it. Default 1.
  external double get scale;
  external set scale(num value);

  /// Whether the pointer is over an element, so that a click there doesn't also shoot.
  external bool get pointerOver;

  @JS('focused')
  external JSObject? get _focused;
}

/// Pixels for `Assets.createTexture`.
extension type PixelSource._(JSObject _) implements JSObject {
  /// - [data]: Red, green, blue and alpha of each pixel, 0 to 255, row by row from the top left.
  factory PixelSource({required int width, required int height, required Uint8List data}) => PixelSource._(toObject({'width': width.toJS, 'height': height.toJS, 'data': data.toJS}));
}

/// The files of the project. What a scene uses is loaded with it, so this is only for files that a
/// script picks itself.
final Assets = AssetsApi._(engine['Assets'] as JSObject);

/// What [Assets] can do.
extension type AssetsApi._(JSObject _) implements JSObject {
  /// Loads files of any kind. `onProgress` is given 0 to 1. The error names all that failed.
  Future<void> load(List<String> paths, [void Function(double progress)? onProgress]) => (onProgress == null ? _load(texts(paths)) : _load(texts(paths), onProgress.toJS)).toDart;

  @JS('load')
  external JSPromise _load(JSArray<JSString> paths, [JSFunction onProgress]);

  /// Whether a file is loaded.
  external bool has(String path);

  /// An image that is loaded, or `camera:` and a name for what a camera draws on its texture. Throws if there
  /// is none.
  external Texture texture(String path);

  /// What is in a JSON file. Everything is a number, a text, a `bool`, null, a `List` or a `Map<String, dynamic>`.
  dynamic json(String path) => fromAny(_json(path));

  @JS('json')
  external JSAny? _json(String path);

  /// What is in a text file that is loaded.
  external String text(String path);

  /// The bytes of a file that is loaded.
  Uint8List bytes(String path) => _bytes(path).toDart;

  /// Makes an image from pixels, for example for a generated map.
  external Texture createTexture(PixelSource source);

  /// Frees the memory of files. Those that the scene still uses are freed after it.
  void release(List<String> paths) => _release([for (final each in paths) each.toJS].toJS);

  @JS('bytes')
  external JSUint8Array _bytes(String path);
  @JS('release')
  external void _release(JSAny paths);
}

/// A saved game, without what is in it.
extension type SaveInfo._(JSObject _) implements JSObject {
  /// The name it was saved under.
  external String get slot;

  /// When it was saved.
  DateTime get savedAt => fromDate(_savedAt);

  /// The version of the game that saved it.
  external String get version;

  @JS('savedAt')
  external JSObject get _savedAt;
}

/// Keeps things in the player's browser. Anything that `structuredClone` copies can be saved:
/// plain objects, lists, maps and dates, but no nodes. Players lose it when they clear the data of
/// the site. Each game has its own, also when several are on the same site.
final Save = SaveApi._(engine['Save'] as JSObject);

/// What [Save] can do.
extension type SaveApi._(JSObject _) implements JSObject {
  /// Saves numbers, texts, `bool`s, lists and maps of them.
  Future<void> write(String slot, Object? data) => _write(slot, toAny(data)).toDart;

  @JS('write')
  external JSPromise _write(String slot, JSAny? data);

  /// What is in a slot, or null if nothing is. Everything is a number, a text, a `bool`, null, a `List` or a `Map<String, dynamic>`.
  Future<dynamic> read(String slot) => _read(slot).toDart.then(fromAny);

  @JS('read')
  external JSPromise _read(String slot);

  /// Removes a saved game.
  Future<void> remove(String slot) => _remove(slot).toDart;

  /// All saved games, the newest first.
  Future<List<SaveInfo>> list() => _list().toDart.then((it) => it.toDart);

  /// Brings games of older versions up to date when they are read. Return the new data. Set it
  /// before the first `read`.
  set upgrade(Object? Function(dynamic data, String fromVersion)? change) => _upgrade = change == null ? null : ((JSAny? data, String fromVersion) => toAny(change(fromAny(data), fromVersion))).toJS;

  @JS('upgrade')
  external set _upgrade(JSFunction? change);

  @JS('remove')
  external JSPromise _remove(String slot);
  @JS('list')
  external JSPromise<JSArray<SaveInfo>> _list();
}

/// Small settings, such as the volume. They are there at once, without waiting.
final Settings = SettingsApi._(engine['Settings'] as JSObject);

/// What [Settings] can do.
extension type SettingsApi._(JSObject _) implements JSObject {
  /// A value that `set` has kept, or [fallback] if there is none: a number, a text or a `bool`.
  T get<T extends Object>(String name, T fallback) => fromJS<T>(_get(name, toAny(fallback)));

  @JS('get')
  external JSAny _get(String name, JSAny? fallback);

  /// Changes a setting and keeps it for the next visit.
  void set(String name, Object value) => _set(name, toAny(value));

  @JS('set')
  external void _set(String name, JSAny? value);

  /// Forgets a setting.
  external void remove(String name);
}

/// The game's picture on the page.
final Display = DisplayApi._(engine['Display'] as JSObject);

/// What [Display] can do.
extension type DisplayApi._(JSObject _) implements JSObject {
  /// Width of the picture in pixels of the game's resolution. With the aspect "Forced" in the project
  /// settings it is always that of the resolution. With "Adaptive" it depends on the player's screen,
  /// can be a fraction, and changes when the window does.
  external double get width;

  /// Height of the picture in pixels of the game's resolution. It changes as `width` does.
  external double get height;

  /// Pixels at each side that a notch or a rounded corner can cover.
  external Edges get safeArea;

  /// Called when `width`, `height` or `safeArea` change, such as when a phone is turned.
  void Function() onResize(void Function() listener) => callable(_onResize(listener.toJS));

  /// Whether the game fills the whole screen.
  external bool get fullscreen;

  /// Fills the whole screen, or ends that. Browsers allow it only from a click or key press.
  /// The promise gives whether it worked.
  Future<bool> setFullscreen(bool on) => _setFullscreen(on).toDart.then((it) => it.toDart);

  /// Which way a phone is held.
  ScreenOrientation get orientation => ScreenOrientation.values.byName(_orientation);

  /// False while the player looks at another tab. The game is paused then unless set otherwise.
  external bool get visible;

  /// Called when the player leaves the tab or comes back.
  void Function() onVisibleChange(void Function(bool visible) listener) => callable(_onVisibleChange(listener.toJS));

  @JS('onResize')
  external JSFunction _onResize(JSFunction listener);
  @JS('setFullscreen')
  external JSPromise<JSBoolean> _setFullscreen(bool on);
  @JS('orientation')
  external String get _orientation;
  @JS('onVisibleChange')
  external JSFunction _onVisibleChange(JSFunction listener);
}

/// A file that the player has chosen.
extension type PlayerFile._(JSObject _) implements JSObject {
  /// Its name with the ending, such as `level.csv`.
  external String get name;

  /// What is in it.
  Uint8List get bytes => _bytes.toDart;

  /// What is in it, as text.
  external String text();

  @JS('bytes')
  external JSUint8Array get _bytes;
}

/// The player's browser and device.
final Device = DeviceApi._(engine['Device'] as JSObject);

/// What [Device] can do.
extension type DeviceApi._(JSObject _) implements JSObject {
  /// Whether it has a touch screen.
  external bool get touch;

  /// The languages the player prefers, such as `en-US`, the best one first.
  List<String> get languages => [for (final each in _languages.toDart) each.toDart];

  /// Whether the player asked for less movement. Leave out shaking and flashing then.
  external bool get reducedMotion;

  /// Whether it is connected to the internet.
  external bool get online;

  /// Vibrates a phone, if it can.
  external void vibrate(num seconds);

  /// Opens a page in a new tab. Browsers allow it only from a click or key press.
  external void openUrl(String url);

  /// Puts text on the clipboard. The promise gives whether it worked.
  Future<bool> copyText(String text) => _copyText(text).toDart.then((it) => it.toDart);

  /// Lets the player choose a file on their computer, and gives it, or null if they choose none. `endings` are those that it
  /// may have, such as `['.csv', '.txt']`. Browsers allow it only from a click or key press.
  Future<PlayerFile?> openFile([List<String>? endings]) {
    if (endings == null) return _openFile().toDart;
    return _openFile([for (final each in endings) each.toJS].toJS).toDart;
  }

  /// Gives the player a file. Native games ask where to put it, and browsers put it with the downloads. The promise gives
  /// whether it was saved, as far as the game can know.
  Future<bool> saveFile(String name, Object? data) => _saveFile(name, toAny(data)).toDart.then((it) => it.toDart);

  @JS('languages')
  external JSArray<JSString> get _languages;
  @JS('copyText')
  external JSPromise<JSBoolean> _copyText(String text);
  @JS('openFile')
  external JSPromise<PlayerFile?> _openFile([JSArray<JSString> endings]);
  @JS('saveFile')
  external JSPromise<JSBoolean> _saveFile(String name, JSAny? data);
}

/// What the last frame took. Times are in milliseconds.
extension type GameStats._(JSObject _) implements JSObject {
  /// Frames per second, averaged over half a second.
  external double get fps;

  /// All the work of the engine and the scripts, without what the browser and the GPU do.
  external double get frameMs;

  /// Hooks, listeners, and taking nodes to their bodies.
  external double get scriptsMs;

  /// The physics steps.
  external double get physicsMs;

  /// Getting the picture ready.
  external double get renderMs;

  /// Telling the browser what to play, and from where.
  external double get audioMs;

  /// How often the GPU was told to draw. Fewer is faster.
  external int get drawCalls;

  /// Sprites in view.
  external int get sprites;

  /// Bodies in the physics world.
  external int get bodies;

  /// Pairs of shapes that touch each other.
  external int get contacts;

  /// Clips that play, those of songs too.
  external int get voices;
}

/// Helps to find out what a game does. In a release export these calls do nothing, except `error`.
/// `console.log` works too, and stays in a release export.
final Debug = DebugApi._(engine['Debug'] as JSObject);

/// What [Debug] can do.
extension type DebugApi._(JSObject _) implements JSObject {
  /// False in a release export.
  external bool get enabled;

  /// Writes to the console of the editor, with the script and line that called it.
  void log(Object? value, [Object? second, Object? third, Object? fourth]) => _write('log', [value, ?second, ?third, ?fourth]);

  void _write(String level, List<Object?> values) => callMethodVarArgs<JSAny?>(level.toJS, [for (final each in values) shown(each)]);

  /// Writes a warning.
  void warn(Object? value, [Object? second, Object? third, Object? fourth]) => _write('warn', [value, ?second, ?third, ?fourth]);

  /// Writes an error. The game goes on.
  void error(Object? value, [Object? second, Object? third, Object? fourth]) => _write('error', [value, ?second, ?third, ?fourth]);

  /// Throws an error with the message if the condition is false. It is called `assert` in the other languages, which Dart
  /// has a word of its own for.
  void check(bool condition, String message) => _check(condition, message);

  @JS('assert')
  external void _check(bool condition, String message);

  /// Shows a value in the Watch panel while the game plays.
  void Function() watch(String label, Object? Function() read) => callable(_watch(label, (() => shown(read())).toJS));

  @JS('watch')
  external JSFunction _watch(String label, JSFunction read);

  /// Draws a line in the world.
  ///
  /// - [color]: Default a bright green.
  /// - [duration]: Seconds that it stays. Default 0: one frame.
  void line(Vec2 from, Vec2 to, {int? color, num? duration}) {
    final it = JSObject();
    if (color != null) it['color'] = color.toJS;
    if (duration != null) it['duration'] = duration.toJS;
    _line(from, to, it);
  }

  /// Draws a circle in the world.
  ///
  /// - [color]: Default a bright green.
  /// - [duration]: Seconds that it stays. Default 0: one frame.
  void circle(Vec2 center, num radius, {int? color, num? duration}) {
    final it = JSObject();
    if (color != null) it['color'] = color.toJS;
    if (duration != null) it['duration'] = duration.toJS;
    _circle(center, radius, it);
  }

  /// Draws a rectangle in the world. `center` is its middle.
  ///
  /// - [color]: Default a bright green.
  /// - [duration]: Seconds that it stays. Default 0: one frame.
  void box(Vec2 center, num width, num height, {int? color, num? duration}) {
    final it = JSObject();
    if (color != null) it['color'] = color.toJS;
    if (duration != null) it['duration'] = duration.toJS;
    _box(center, width, height, it);
  }

  /// Writes text in the world.
  ///
  /// - [color]: Default a bright green.
  /// - [duration]: Seconds that it stays. Default 0: one frame.
  void text(Vec2 at, String text, {int? color, num? duration}) {
    final it = JSObject();
    if (color != null) it['color'] = color.toJS;
    if (duration != null) it['duration'] = duration.toJS;
    _text(at, text, it);
  }

  /// Shows the shapes of all bodies.
  external bool get showColliders;
  external set showColliders(bool value);

  /// Shows navigation meshes, and the ways that characters with an `agent` are going.
  external bool get showNavigation;
  external set showNavigation(bool value);

  /// What the last frame took.
  external GameStats get stats;

  /// Runs a function and shows its time in the Profiler under this name.
  T measure<T>(String label, T Function() run) {
    late T result;
    _measure(label, (() { result = run(); }).toJS);
    return result;
  }

  @JS('measure')
  external void _measure(String label, JSFunction run);

  @JS('line')
  external void _line(Vec2 from, Vec2 to, [JSObject settings]);
  @JS('circle')
  external void _circle(Vec2 center, num radius, [JSObject settings]);
  @JS('box')
  external void _box(Vec2 center, num width, num height, [JSObject settings]);
  @JS('text')
  external void _text(Vec2 at, String text, [JSObject settings]);
}

/// A point or a direction. In the world it is in meters, with x to the right and y down.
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

  /// a + b.
  static Vec2 add(Vec2 a, Vec2 b, [Vec2? out]) => out == null ? _vec2.add(a, b) : _vec2.add1(a, b, out);

  /// a - b, which is the way from b to a.
  static Vec2 subtract(Vec2 a, Vec2 b, [Vec2? out]) => out == null ? _vec2.subtract(a, b) : _vec2.subtract1(a, b, out);

  /// Makes a vector `factor` times as long.
  static Vec2 scale(Vec2 v, num factor, [Vec2? out]) => out == null ? _vec2.scale(v, factor) : _vec2.scale1(v, factor, out);

  /// How long the vector is.
  static double length(Vec2 v) => _vec2.length(v);

  /// The distance between two points.
  static double distance(Vec2 a, Vec2 b) => _vec2.distance(a, b);

  /// The same direction with length 1. (0, 0) stays (0, 0).
  static Vec2 normalize(Vec2 v, [Vec2? out]) => out == null ? _vec2.normalize(v) : _vec2.normalize1(v, out);

  /// The direction from one point to another, with length 1.
  static Vec2 direction(Vec2 from, Vec2 to, [Vec2? out]) => out == null ? _vec2.direction(from, to) : _vec2.direction1(from, to, out);

  /// The dot product: positive if both point roughly the same way, 0 at a right angle.
  static double dot(Vec2 a, Vec2 b) => _vec2.dot(a, b);

  /// The cross product: positive if b is clockwise of a on screen.
  static double cross(Vec2 a, Vec2 b) => _vec2.cross(a, b);

  /// The angle of a vector in radians. (1, 0) is 0 and (0, 1), which points down, is π / 2.
  static double angle(Vec2 v) => _vec2.angle(v);

  /// The vector with this angle. The length is 1 unless it is given.
  static Vec2 fromAngle(num angle, [num? length, Vec2? out]) => length == null ? _vec2.fromAngle(angle) : out == null ? _vec2.fromAngle1(angle, length) : _vec2.fromAngle2(angle, length, out);

  /// Turns a vector clockwise on screen.
  static Vec2 rotate(Vec2 v, num angle, [Vec2? out]) => out == null ? _vec2.rotate(v, angle) : _vec2.rotate1(v, angle, out);

  /// The point between a and b: a at 0, b at 1.
  static Vec2 lerp(Vec2 a, Vec2 b, num t, [Vec2? out]) => out == null ? _vec2.lerp(a, b, t) : _vec2.lerp1(a, b, t, out);

  /// Goes from one point towards another, by at most `step`, without passing it.
  static Vec2 moveTowards(Vec2 from, Vec2 to, num step, [Vec2? out]) => out == null ? _vec2.moveTowards(from, to, step) : _vec2.moveTowards1(from, to, step, out);

  /// Shortens a vector that is longer than `max`.
  static Vec2 limit(Vec2 v, num max, [Vec2? out]) => out == null ? _vec2.limit(v, max) : _vec2.limit1(v, max, out);

  /// Bounces a direction off a surface. `normal` has length 1 and points away from the surface.
  static Vec2 reflect(Vec2 v, Vec2 normal, [Vec2? out]) => out == null ? _vec2.reflect(v, normal) : _vec2.reflect1(v, normal, out);
}
final _vec2 = _Vec2Js._(engine['Vec2'] as JSObject);

extension type _Vec2Js._(JSObject _) implements JSObject {
  external Vec2 of(num x, num y);
  external Vec2 add(Vec2 a, Vec2 b);
  @JS('add')
  external Vec2 add1(Vec2 a, Vec2 b, Vec2 out);
  external Vec2 subtract(Vec2 a, Vec2 b);
  @JS('subtract')
  external Vec2 subtract1(Vec2 a, Vec2 b, Vec2 out);
  external Vec2 scale(Vec2 v, num factor);
  @JS('scale')
  external Vec2 scale1(Vec2 v, num factor, Vec2 out);
  external double length(Vec2 v);
  external double distance(Vec2 a, Vec2 b);
  external Vec2 normalize(Vec2 v);
  @JS('normalize')
  external Vec2 normalize1(Vec2 v, Vec2 out);
  external Vec2 direction(Vec2 from, Vec2 to);
  @JS('direction')
  external Vec2 direction1(Vec2 from, Vec2 to, Vec2 out);
  external double dot(Vec2 a, Vec2 b);
  external double cross(Vec2 a, Vec2 b);
  external double angle(Vec2 v);
  external Vec2 fromAngle(num angle);
  @JS('fromAngle')
  external Vec2 fromAngle1(num angle, num length);
  @JS('fromAngle')
  external Vec2 fromAngle2(num angle, num length, Vec2 out);
  external Vec2 rotate(Vec2 v, num angle);
  @JS('rotate')
  external Vec2 rotate1(Vec2 v, num angle, Vec2 out);
  external Vec2 lerp(Vec2 a, Vec2 b, num t);
  @JS('lerp')
  external Vec2 lerp1(Vec2 a, Vec2 b, num t, Vec2 out);
  external Vec2 moveTowards(Vec2 from, Vec2 to, num step);
  @JS('moveTowards')
  external Vec2 moveTowards1(Vec2 from, Vec2 to, num step, Vec2 out);
  external Vec2 limit(Vec2 v, num max);
  @JS('limit')
  external Vec2 limit1(Vec2 v, num max, Vec2 out);
  external Vec2 reflect(Vec2 v, Vec2 normal);
  @JS('reflect')
  external Vec2 reflect1(Vec2 v, Vec2 normal, Vec2 out);
}

/// A point that acts on its owner when it is changed, such as `node.position`.
extension type LivePoint._(JSObject _) implements Vec2, JSObject {

  /// Changes both at once.
  external void set(num x, num y);
}

/// A rectangle. `x` and `y` are the top left corner.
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

  /// Makes a rectangle around a point.
  static Rect around(num centerX, num centerY, num width, num height) => _rect.around(centerX, centerY, width, height);

  /// The point in the middle.
  static Vec2 center(Rect rect) => _rect.center(rect);

  /// Whether a point is inside or on the edge.
  static bool contains(Rect rect, num x, num y) => _rect.contains(rect, x, y);

  /// Whether two rectangles share any area.
  static bool overlaps(Rect a, Rect b) => _rect.overlaps(a, b);

  /// The area that both share, or null.
  static Rect? intersection(Rect a, Rect b) => _rect.intersection(a, b);

  /// The smallest rectangle around both.
  static Rect union(Rect a, Rect b) => _rect.union(a, b);

  /// Moves every edge outwards by `amount`, or inwards if it is negative.
  static Rect grow(Rect rect, num amount) => _rect.grow(rect, amount);

  /// The point inside the rectangle that is nearest to the given one.
  static Vec2 nearest(Rect rect, num x, num y) => _rect.nearest(rect, x, y);
}
final _rect = _RectJs._(engine['Rect'] as JSObject);

extension type _RectJs._(JSObject _) implements JSObject {
  external Rect of(num x, num y, num width, num height);
  external Rect around(num centerX, num centerY, num width, num height);
  external Vec2 center(Rect rect);
  external bool contains(Rect rect, num x, num y);
  external bool overlaps(Rect a, Rect b);
  external Rect? intersection(Rect a, Rect b);
  external Rect union(Rect a, Rect b);
  external Rect grow(Rect rect, num amount);
  external Vec2 nearest(Rect rect, num x, num y);
}

/// Calculations with numbers and angles that games need and `Math` doesn't have.
final Calc = CalcApi._(engine['Calc'] as JSObject);

/// What [Calc] can do.
extension type CalcApi._(JSObject _) implements JSObject {
  /// Keeps a number between `min` and `max`.
  external double clamp(num value, num min, num max);

  /// The number between a and b: a at 0, b at 1. Goes on past both ends.
  external double lerp(num a, num b, num t);

  /// Where a number is between a and b: 0 at a, 1 at b. The opposite of `lerp`.
  external double unlerp(num a, num b, num value);

  /// Moves a number from one range to another.
  external double remap(num value, num fromMin, num fromMax, num toMin, num toMax);

  /// Goes from one number towards another, by at most `step`, without passing it.
  external double moveTowards(num from, num to, num step);

  /// Goes smoothly towards a number, at the same speed at every frame rate. After `time` seconds
  /// about two thirds of the way is done.
  external double damp(num from, num to, num time, num dt);

  /// Goes around in a range: `wrap(370, 0, 360)` is 10.
  external double wrap(num value, num min, num max);

  /// Goes to `length` and back again as `value` grows.
  external double pingPong(num value, num length);

  /// The nearest multiple of `step`.
  external double snap(num value, num step);

  /// Degrees to radians.
  external double radians(num degrees);

  /// Radians to degrees.
  external double degrees(num radians);

  /// The shortest turn from one angle to another, between -π and π.
  external double turn(num from, num to);

  /// `lerp` for angles. It takes the shorter way around.
  external double lerpAngle(num a, num b, num t);

  /// `moveTowards` for angles. It takes the shorter way around.
  external double turnTowards(num from, num to, num step);
}

/// How a change speeds up and slows down: one of these curves, or one of your own with `Ease.of`. Where a call takes
/// an `Ease`, a dot is enough: `ease: .backOut`. As functions the curves are in `Easing`.
extension type const Ease._(JSAny _) implements JSAny {
  /// A curve of your own. It takes and returns 0 to 1.
  Ease.of(double Function(double t) curve) : this._(curve.toJS);

  /// Waits, and then changes at once. Only for the keys of a timeline.
  static Ease get hold => Ease._('hold'.toJS);

  /// Always as fast.
  static Ease get linear => Ease._('linear'.toJS);

  /// Starts slowly, very gently.
  static Ease get sineIn => Ease._('sineIn'.toJS);

  /// Ends slowly, very gently.
  static Ease get sineOut => Ease._('sineOut'.toJS);

  /// Starts and ends slowly, very gently.
  static Ease get sineInOut => Ease._('sineInOut'.toJS);

  /// Starts slowly, gently.
  static Ease get quadIn => Ease._('quadIn'.toJS);

  /// Ends slowly, gently.
  static Ease get quadOut => Ease._('quadOut'.toJS);

  /// Starts and ends slowly, gently.
  static Ease get quadInOut => Ease._('quadInOut'.toJS);

  /// Starts slowly, clearly.
  static Ease get cubicIn => Ease._('cubicIn'.toJS);

  /// Ends slowly, clearly.
  static Ease get cubicOut => Ease._('cubicOut'.toJS);

  /// Starts and ends slowly, clearly.
  static Ease get cubicInOut => Ease._('cubicInOut'.toJS);

  /// Starts slowly, strongly.
  static Ease get quartIn => Ease._('quartIn'.toJS);

  /// Ends slowly, strongly.
  static Ease get quartOut => Ease._('quartOut'.toJS);

  /// Starts and ends slowly, strongly.
  static Ease get quartInOut => Ease._('quartInOut'.toJS);

  /// Starts slowly, very strongly.
  static Ease get expoIn => Ease._('expoIn'.toJS);

  /// Ends slowly, very strongly.
  static Ease get expoOut => Ease._('expoOut'.toJS);

  /// Starts and ends slowly, very strongly.
  static Ease get expoInOut => Ease._('expoInOut'.toJS);

  /// Starts slowly, like a part of a circle.
  static Ease get circIn => Ease._('circIn'.toJS);

  /// Ends slowly, like a part of a circle.
  static Ease get circOut => Ease._('circOut'.toJS);

  /// Starts and ends slowly, like a part of a circle.
  static Ease get circInOut => Ease._('circInOut'.toJS);

  /// Starts slowly, past the end and back.
  static Ease get backIn => Ease._('backIn'.toJS);

  /// Ends slowly, past the end and back.
  static Ease get backOut => Ease._('backOut'.toJS);

  /// Starts and ends slowly, past the end and back.
  static Ease get backInOut => Ease._('backInOut'.toJS);

  /// Starts slowly, like a rubber band.
  static Ease get elasticIn => Ease._('elasticIn'.toJS);

  /// Ends slowly, like a rubber band.
  static Ease get elasticOut => Ease._('elasticOut'.toJS);

  /// Starts and ends slowly, like a rubber band.
  static Ease get elasticInOut => Ease._('elasticInOut'.toJS);

  /// Starts slowly, like a ball.
  static Ease get bounceIn => Ease._('bounceIn'.toJS);

  /// Ends slowly, like a ball.
  static Ease get bounceOut => Ease._('bounceOut'.toJS);

  /// Starts and ends slowly, like a ball.
  static Ease get bounceInOut => Ease._('bounceInOut'.toJS);
}

/// The easing curves as functions, for your own calculations.
abstract final class Easing {
  /// Always as fast.
  static double linear(num t) => _ease('linear', t);

  /// Starts slowly, very gently.
  static double sineIn(num t) => _ease('sineIn', t);

  /// Ends slowly, very gently.
  static double sineOut(num t) => _ease('sineOut', t);

  /// Starts and ends slowly, very gently.
  static double sineInOut(num t) => _ease('sineInOut', t);

  /// Starts slowly, gently.
  static double quadIn(num t) => _ease('quadIn', t);

  /// Ends slowly, gently.
  static double quadOut(num t) => _ease('quadOut', t);

  /// Starts and ends slowly, gently.
  static double quadInOut(num t) => _ease('quadInOut', t);

  /// Starts slowly, clearly.
  static double cubicIn(num t) => _ease('cubicIn', t);

  /// Ends slowly, clearly.
  static double cubicOut(num t) => _ease('cubicOut', t);

  /// Starts and ends slowly, clearly.
  static double cubicInOut(num t) => _ease('cubicInOut', t);

  /// Starts slowly, strongly.
  static double quartIn(num t) => _ease('quartIn', t);

  /// Ends slowly, strongly.
  static double quartOut(num t) => _ease('quartOut', t);

  /// Starts and ends slowly, strongly.
  static double quartInOut(num t) => _ease('quartInOut', t);

  /// Starts slowly, very strongly.
  static double expoIn(num t) => _ease('expoIn', t);

  /// Ends slowly, very strongly.
  static double expoOut(num t) => _ease('expoOut', t);

  /// Starts and ends slowly, very strongly.
  static double expoInOut(num t) => _ease('expoInOut', t);

  /// Starts slowly, like a part of a circle.
  static double circIn(num t) => _ease('circIn', t);

  /// Ends slowly, like a part of a circle.
  static double circOut(num t) => _ease('circOut', t);

  /// Starts and ends slowly, like a part of a circle.
  static double circInOut(num t) => _ease('circInOut', t);

  /// Starts slowly, past the end and back.
  static double backIn(num t) => _ease('backIn', t);

  /// Ends slowly, past the end and back.
  static double backOut(num t) => _ease('backOut', t);

  /// Starts and ends slowly, past the end and back.
  static double backInOut(num t) => _ease('backInOut', t);

  /// Starts slowly, like a rubber band.
  static double elasticIn(num t) => _ease('elasticIn', t);

  /// Ends slowly, like a rubber band.
  static double elasticOut(num t) => _ease('elasticOut', t);

  /// Starts and ends slowly, like a rubber band.
  static double elasticInOut(num t) => _ease('elasticInOut', t);

  /// Starts slowly, like a ball.
  static double bounceIn(num t) => _ease('bounceIn', t);

  /// Ends slowly, like a ball.
  static double bounceOut(num t) => _ease('bounceOut', t);

  /// Starts and ends slowly, like a ball.
  static double bounceInOut(num t) => _ease('bounceInOut', t);
}

double _ease(String name, num t) => (engine['Easing'] as JSObject).callMethod<JSNumber>(name.toJS, t.toJS).toDartDouble;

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
final _color = _ColorJs._(engine['Color'] as JSObject);

extension type _ColorJs._(JSObject _) implements JSObject {
  external int parse(String text);
  external int rgb(num red, num green, num blue);
  external int hsv(num hue, num saturation, num value);
  external int mix(int a, int b, num t);
  external String toText(int color);
}

/// A source of random numbers. The same seed always gives the same numbers.
extension type RandomSource._(JSObject _) implements JSObject {
  /// Starts over with this seed.
  external double get seed;
  external set seed(num value);

  /// From 0 up to but not including 1.
  external double next();

  /// Any number between `min` and `max`.
  external double range(num min, num max);

  /// A whole number from `min` to `max`, both included.
  int whole(int min, int max) => _int(min, max);

  /// True with this probability, 0 to 1.
  external bool chance(num probability);

  /// One item of a list. Throws if the list is empty.
  T pick<T>(List<T> items) {
    if (items.isEmpty) throw StateError('Random.pick got an empty list');
    return items[whole(0, items.length - 1)];
  }

  /// One item of a list. An item with weight 2 comes twice as often as one with weight 1.
  T weighted<T>(List<T> items, List<num> weights) => items[_weighted([for (var i = 0; i < items.length; i++) i.toJS].toJS, toNumbers(weights))];

  @JS('weighted')
  external int _weighted(JSArray<JSNumber> items, JSArray<JSNumber> weights);

  /// A new list with the same items in another order.
  List<T> shuffle<T>(List<T> items) => [for (final at in _shuffle([for (var i = 0; i < items.length; i++) i.toJS].toJS).toDart) items[at.toDartInt]];

  @JS('shuffle')
  external JSArray<JSNumber> _shuffle(JSArray<JSNumber> items);

  /// A direction with length 1.
  external Vec2 direction();

  /// A point inside a circle around (0, 0), spread evenly over its area.
  external Vec2 inCircle(num radius);

  @JS('int')
  external int _int(int min, int max);
}

/// The game's random numbers. They are different in each run unless `Random.seed` is set.
final Random = RandomApi._(engine['Random'] as JSObject);

/// What [Random] can do.
extension type RandomApi._(JSObject _) implements RandomSource, JSObject {
  /// Makes a separate source, for example so that a level is always built the same.
  external RandomSource create(num seed);
}

/// Random but smooth values, for terrain, wind or a flickering light.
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

/// /// Keeps a joint moving.
extension type Motor._(JSObject _) implements JSObject {
  /// Makes one.
  factory Motor({required num speed, required num maxTorque}) {
    final it = JSObject();
    it['speed'] = speed.toJS;
    it['maxTorque'] = maxTorque.toJS;
    return Motor._(it);
  }

  external double get speed;

  external double get maxTorque;
}

/// /// A line around the letters. The color is a text such as `#FF8800`.
extension type TextOutlineDef._(JSObject _) implements JSObject {
  /// Makes one.
  factory TextOutlineDef({required String color, required num width}) {
    final it = JSObject();
    it['color'] = color.toJS;
    it['width'] = width.toJS;
    return TextOutlineDef._(it);
  }

  external String get color;

  external double get width;
}

/// /// A line around the letters.
extension type TextOutline._(JSObject _) implements JSObject {
  /// Makes one.
  factory TextOutline({required int color, required num width}) {
    final it = JSObject();
    it['color'] = color.toJS;
    it['width'] = width.toJS;
    return TextOutline._(it);
  }

  external int get color;

  external double get width;
}

/// /// Changes each sound a little.
extension type Vary._(JSObject _) implements JSObject {
  /// Makes one.
  factory Vary({num? volume, num? pitch}) {
    final it = JSObject();
    if (volume != null) it['volume'] = volume.toJS;
    if (pitch != null) it['pitch'] = pitch.toJS;
    return Vary._(it);
  }

  external double? get volume;

  external double? get pitch;
}

/// The kinds of effect.
enum AudioEffectKind { lowPass, highPass, reverb, delay, compressor, limiter }

/// How a picture is mixed with what is behind it. `add` makes light, `multiply` makes shade and
/// `screen` is a softer `add`.
enum BlendMode { normal, add, multiply, screen, overlay, erase }

/// `static` never moves, `kinematic` moves only by its velocity, `dynamic` is moved by forces.
enum BodyType { static, kinematic, dynamic }

/// The words for `graphicsBackend`.
enum GraphicsBackend { webgpu, webgl2 }

/// Things that only some graphics APIs or browsers can do.
enum GraphicsFeature { compute, floatTextures, msaa }

/// What the player used last. The mouse counts as part of the keyboard.
enum InputDevice { touch, keyboard, gamepad }

/// The words for `jointKind`.
enum JointKind { mouse, revolute, distance, prismatic, weld, wheel }

/// The forms of light.
enum LightKind { point, cone, directional }

/// The words for `musicStart`.
enum MusicStart { now, beat, bar }

/// What a node is: something in the world, or an element of the user interface.
enum NodeType { Node2D, Label, Button, Picture, Panel, Row, Column, Grid, ScrollArea, Toggle, Slider, ProgressBar, TextInput }

/// The words for `parallaxRepeat`.
enum ParallaxRepeat { none, x, y, both }

/// The words for `particleSpace`.
enum ParticleSpace { world, node }

/// The words for `pointerKind`.
enum PointerKind { mouse, touch, pen }

/// When a sound goes to another region: at once, on its next beat or bar, or at the end of the region that plays now. The end
/// joins the two to the sample, so nothing is heard of it.
enum RegionStart { now, beat, bar, end }

/// The words for `screenOrientation`.
enum ScreenOrientation { landscape, portrait }

/// The words for `shapeKind`.
enum ShapeKind { box, circle, capsule, polygon, chain }

/// The words for `sortBy`.
enum SortBy { y, z }

/// How an image fills a size that isn't its own.
enum SpriteFit { stretch, tile, nineSlice, nineTile }

/// Where lines of text begin or end.
enum TextAlign { left, center, right }

/// The words for `tileShape`.
enum TileShape { square, isometric, hexagonal }

/// Which part of the screen, or of the element above, an element holds on to.
enum UiAnchor { left, center, right, topLeft, top, topRight, bottomLeft, bottom, bottomRight, fill }

/// The kinds of elements, which are the names of their classes.
enum UiType { Label, Button, Picture, Panel, Row, Column, Grid, ScrollArea, Toggle, Slider, ProgressBar, TextInput }
