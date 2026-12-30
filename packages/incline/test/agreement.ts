/**
 * Checks that the engine has what Incline's definitions say, and nothing that they leave out.
 * `check-agreement.ts` runs it.
 *
 * A line that fails says what is wrong in its error: `missing` are members that only the definitions
 * have, `undocumented` those that only the engine has, and `different` those with another type.
 */
import type * as Defined from 'defined';
import type * as Engine from 'engine';

/** What the engine itself calls on parts of nodes. Scripts have no use for it. */
type Internal = 'enter' | 'leave' | 'step' | 'tick' | 'draw';

type Different<E, D> = {
  [K in keyof E & keyof D]: [E[K]] extends [D[K]] ? never : K;
}[keyof E & keyof D];

type Report<Missing, Undocumented, Changed> = [Missing | Undocumented | Changed] extends [never]
  ? 'agrees'
  : { missing: Missing; undocumented: Undocumented; different: Changed };

/** The engine's objects do all that the definitions promise. `Own` are members for the engine alone. */
type Has<E, D, Own extends keyof E = never> = Report<
  Exclude<keyof D, keyof E>,
  Exclude<keyof E, keyof D | Internal | Own>,
  Different<E, D>
>;

/** What scripts hand over, and names to choose from: both accept the same. */
type Same<E, D> = Report<
  [D] extends [E] ? never : 'the engine accepts less',
  [E] extends [D] ? never : 'the engine accepts more',
  Extract<Exclude<keyof E, keyof D> | Exclude<keyof D, keyof E>, string>
>;

type Check<Result extends 'agrees'> = Result;

/**
 * These only have a name in the definitions, and are compared where they are used:
 *
 * - AssetPath, AxisName, BusName, ButtonName, CategoryName, LayerName, ProjectNodes, ProjectNames,
 *   RegionName, TagName
 * - AmountEffect, BloomEffect, BlurEffect, ColorEffect, DissolveEffect, DropShadowEffect,
 *   FlashEffect, GlowEffect, OutlineEffect in `Effects`, and NoiseOptions in `Noise`
 */
export interface Types {
  Agent: Check<Has<Engine.Agent, Defined.Agent, 'link'>>;
  AgentDef: Check<Same<Engine.AgentDef, Defined.AgentDef>>;
  AnimationDef: Check<Same<Engine.AnimationDef, Defined.AnimationDef>>;
  AnimationEvent: Check<Same<Engine.AnimationEvent, Defined.AnimationEvent>>;
  Animator: Check<Has<Engine.Animator, Defined.Animator>>;
  AnimatorDef: Check<Same<Engine.AnimatorDef, Defined.AnimatorDef>>;
  AudioEffect: Check<Has<Engine.AudioEffect, Defined.AudioEffect>>;
  AudioEffectKind: Check<Same<Engine.AudioEffectKind, Defined.AudioEffectKind>>;
  AudioEmitter: Check<Has<Engine.AudioEmitter, Defined.AudioEmitter>>;
  AudioEmitterDef: Check<Same<Engine.AudioEmitterDef, Defined.AudioEmitterDef>>;
  AxisBindings: Check<Same<Engine.AxisBindings, Defined.AxisBindings>>;
  BakedMesh: Check<Same<Engine.BakedMesh, Defined.BakedMesh>>;
  Binding: Check<Same<Engine.Binding, Defined.Binding>>;
  BindingDef: Check<Same<Engine.BindingDef, Defined.BindingDef>>;
  BlendMode: Check<Same<Engine.BlendMode, Defined.BlendMode>>;
  Body: Check<Has<Engine.Body, Defined.Body, 'interpolate'>>;
  BodyDef: Check<Same<Engine.BodyDef, Defined.BodyDef>>;
  BodyJointDef: Check<Same<Engine.BodyJointDef, Defined.BodyJointDef>>;
  BodyType: Check<Same<Engine.BodyType, Defined.BodyType>>;
  Bus: Check<Has<Engine.Bus, Defined.Bus>>;
  Camera: Check<Has<Engine.Camera, Defined.Camera, 'cover' | 'drewTexture' | 'fills' | 'followName' | 'isDue' | 'lookAt' | 'lookFrom' | 'pixelsPerMeter' | 'update'>>;
  CameraDef: Check<Same<Engine.CameraDef, Defined.CameraDef>>;
  CameraTextureDef: Check<Same<Engine.CameraTextureDef, Defined.CameraTextureDef>>;
  Cell: Check<Same<Engine.Cell, Defined.Cell>>;
  Color: Check<Has<Engine.Color, Defined.Color>>;
  ComponentDefs: Check<Same<Engine.ComponentDefs, Defined.ComponentDefs>>;
  ComponentName: Check<Same<Engine.ComponentName, Defined.ComponentName>>;
  Components: Check<Has<Engine.Components, Defined.Components>>;
  ConnectOptions: Check<Same<Engine.ConnectOptions, Defined.ConnectOptions>>;
  Contact: Check<Has<Engine.Contact, Defined.Contact>>;
  ContactListener: Check<Has<Engine.ContactListener, Defined.ContactListener>>;
  DebugStyle: Check<Same<Engine.DebugStyle, Defined.DebugStyle>>;
  DrawStyle: Check<Same<Engine.DrawStyle, Defined.DrawStyle>>;
  Drawing: Check<Has<Engine.Drawing, Defined.Drawing, 'bounds' | 'mesh'>>;
  DrawingDef: Check<Same<Engine.DrawingDef, Defined.DrawingDef>>;
  Ease: Check<Same<Engine.Ease, Defined.Ease>>;
  EaseName: Check<Same<Engine.EaseName, Defined.EaseName>>;
  Edges: Check<Same<Engine.Edges, Defined.Edges>>;
  Effect: Check<Has<Engine.Effect, Defined.Effect>>;
  EffectList: Check<Has<Engine.EffectList, Defined.EffectList, 'active'>>;
  EmitterShape: Check<Same<Engine.EmitterShape, Defined.EmitterShape>>;
  ExplosionDef: Check<Same<Engine.ExplosionDef, Defined.ExplosionDef>>;
  ExposeOptions: Check<Same<Engine.ExposeOptions, Defined.ExposeOptions>>;
  Frame: Check<Same<Engine.Frame, Defined.Frame>>;
  GameEvents: Check<Has<Engine.GameEvents, Defined.GameEvents>>;
  GameState: Check<Has<Engine.GameState, Defined.GameState>>;
  GameStats: Check<Has<Engine.GameStats, Defined.GameStats>>;
  Gamepad: Check<Has<Engine.Gamepad, Defined.Gamepad, 'beginFrame' | 'busy' | 'endStep' | 'forgetChanges' | 'read' | 'releaseAll'>>;
  GraphicsFeature: Check<Same<Engine.GraphicsFeature, Defined.GraphicsFeature>>;
  GoToOptions: Check<Same<Engine.GoToOptions, Defined.GoToOptions>>;
  Hit: Check<Has<Engine.Hit, Defined.Hit>>;
  InputDevice: Check<Same<Engine.InputDevice, Defined.InputDevice>>;
  Joint: Check<Has<Engine.Joint, Defined.Joint>>;
  JointDef: Check<Same<Engine.JointDef, Defined.JointDef>>;
  Layer: Check<Has<Engine.Layer, Defined.Layer>>;
  Light: Check<Has<Engine.Light, Defined.Light, 'shine' | 'reaches'>>;
  ButtonEvent: Check<Same<Engine.ButtonEvent, Defined.ButtonEvent>>;
  LightDef: Check<Same<Engine.LightDef, Defined.LightDef>>;
  LightKind: Check<Same<Engine.LightKind, Defined.LightKind>>;
  LivePoint: Check<Has<Engine.LivePoint, Defined.LivePoint>>;
  LoadSceneOptions: Check<Same<Engine.LoadSceneOptions, Defined.LoadSceneOptions>>;
  MasterBus: Check<Has<Engine.MasterBus, Defined.MasterBus>>;
  Mover: Check<Has<Engine.Mover, Defined.Mover, 'drawnAt'>>;
  MoverDef: Check<Same<Engine.MoverDef, Defined.MoverDef>>;
  MusicOptions: Check<Same<Engine.MusicOptions, Defined.MusicOptions>>;
  NavGrid: Check<Has<Engine.NavGrid, Defined.NavGrid>>;
  NavGridOptions: Check<Same<Engine.NavGridOptions, Defined.NavGridOptions>>;
  NavMap: Check<Has<Engine.NavMap, Defined.NavMap>>;
  NavMesh: Check<Has<Engine.NavMesh, Defined.NavMesh, 'key'>>;
  NavMeshDef: Check<Same<Engine.NavMeshDef, Defined.NavMeshDef>>;
  NavPoints: Check<Has<Engine.NavPoints, Defined.NavPoints>>;
  Node2D: Check<Has<Engine.Node2D, Defined.Node2D>>;
  PlayerFile: Check<Has<Engine.PlayerFile, Defined.PlayerFile>>;
  PointId: Check<Same<Engine.PointId, Defined.PointId>>;
  RouteMap: Check<Has<Engine.RouteMap, Defined.RouteMap>>;
  SceneNode: Check<Has<Engine.SceneNode, Defined.SceneNode>>;
  NodeType: Check<Same<Engine.NodeType, Defined.NodeType>>;
  NodeDef: Check<Same<Engine.NodeDef, Defined.NodeDef>>;
  NodeFilter: Check<Same<Engine.NodeFilter, Defined.NodeFilter>>;
  NodePool: Check<Has<Engine.NodePool, Defined.NodePool, 'giveBack'>>;
  NodePoolOptions: Check<Same<Engine.NodePoolOptions, Defined.NodePoolOptions>>;
  Noise: Check<Has<Engine.Noise, Defined.Noise>>;
  Occluder: Check<Has<Engine.Occluder, Defined.Occluder, 'collect'>>;
  OccluderDef: Check<Same<Engine.OccluderDef, Defined.OccluderDef>>;
  Owned: Check<Same<Engine.Owned, Defined.Owned>>;
  Parallax: Check<Has<Engine.Parallax, Defined.Parallax, 'place'>>;
  ParallaxDef: Check<Same<Engine.ParallaxDef, Defined.ParallaxDef>>;
  Particles: Check<Has<Engine.Particles, Defined.Particles, 'bounds'>>;
  ParticlesDef: Check<Same<Engine.ParticlesDef, Defined.ParticlesDef>>;
  Follower: Check<Has<Engine.Follower, Defined.Follower, 'link' | 'settle'>>;
  FollowerDef: Check<Same<Engine.FollowerDef, Defined.FollowerDef>>;
  Path: Check<Has<Engine.Path, Defined.Path, 'curve'>>;
  PathDef: Check<Same<Engine.PathDef, Defined.PathDef>>;
  PathPoint: Check<Same<Engine.PathPoint, Defined.PathPoint>>;
  PathOptions: Check<Same<Engine.PathOptions, Defined.PathOptions>>;
  PhysicsWorld: Check<Has<Engine.PhysicsWorld, Defined.PhysicsWorld>>;
  PixelSource: Check<Same<Engine.PixelSource, Defined.PixelSource>>;
  PlayAnimationOptions: Check<Same<Engine.PlayAnimationOptions, Defined.PlayAnimationOptions>>;
  PlayOptions: Check<Same<Engine.PlayOptions, Defined.PlayOptions>>;
  Point: Check<Same<Engine.Point, Defined.Point>>;
  Pointer: Check<Has<Engine.Pointer, Defined.Pointer, 'beginFrame' | 'endStep' | 'exit' | 'forgetChanges' | 'releaseAll' | 'set'>>;
  PointerArea: Check<Has<Engine.PointerArea, Defined.PointerArea, 'begin' | 'contains' | 'end' | 'press' | 'pull' | 'release'>>;
  PointerAreaDef: Check<Same<Engine.PointerAreaDef, Defined.PointerAreaDef>>;
  QueryFilter: Check<Same<Engine.QueryFilter, Defined.QueryFilter>>;
  Ramp: Check<Same<Engine.Ramp, Defined.Ramp>>;
  RandomSource: Check<Same<Engine.RandomSource, Defined.RandomSource>>;
  RayHit: Check<Has<Engine.RayHit, Defined.RayHit>>;
  Rect: Check<Same<Engine.Rect, Defined.Rect>>;
  RegionEvent: Check<Has<Engine.RegionEvent, Defined.RegionEvent>>;
  RegionSpan: Check<Same<Engine.RegionSpan, Defined.RegionSpan>>;
  RegionStart: Check<Same<Engine.RegionStart, Defined.RegionStart>>;
  SaveInfo: Check<Has<Engine.SaveInfo, Defined.SaveInfo>>;
  Scene: Check<Has<Engine.Scene, Defined.Scene>>;
  ScriptDef: Check<Same<Engine.ScriptDef, Defined.ScriptDef>>;
  ShaderEffect: Check<Has<Engine.ShaderEffect, Defined.ShaderEffect, 'kind' | 'source' | 'values'>>;
  // What a texture has is checked below.
  ShaderValue: Check<Same<Exclude<Engine.ShaderValue, Engine.Texture>, Exclude<Defined.ShaderValue, Defined.Texture>>>;
  ShakeOptions: Check<Same<Engine.ShakeOptions, Defined.ShakeOptions>>;
  Shape: Check<Has<Engine.Shape, Defined.Shape>>;
  ShapeDef: Check<Same<Engine.ShapeDef, Defined.ShapeDef>>;
  ShapeGeometry: Check<Same<Engine.ShapeGeometry, Defined.ShapeGeometry>>;
  Signal: Check<Has<Engine.Signal<{ x: number }>, Defined.Signal<{ x: number }>, 'used'>>;
  Song: Check<Has<Engine.Song, Defined.Song, 'update'>>;
  SongOptions: Check<Same<Engine.SongOptions, Defined.SongOptions>>;
  SongSoundOptions: Check<Same<Engine.SongSoundOptions, Defined.SongSoundOptions>>;
  SyncedTrack: Check<Has<Engine.SyncedTrack, Defined.SyncedTrack>>;
  SyncedTrackDef: Check<Same<Engine.SyncedTrackDef, Defined.SyncedTrackDef>>;
  Tempo: Check<Same<Engine.Tempo, Defined.Tempo>>;
  TempoChange: Check<Same<Engine.TempoChange, Defined.TempoChange>>;
  SpawnOptions: Check<Same<Engine.SpawnOptions, Defined.SpawnOptions>>;
  Spread: Check<Same<Engine.Spread, Defined.Spread>>;
  Spring: Check<Same<Engine.Spring, Defined.Spring>>;
  Sprite: Check<Has<Engine.Sprite, Defined.Sprite, 'bounds' | 'outlines' | 'sheet'>>;
  SpriteDef: Check<Same<Engine.SpriteDef, Defined.SpriteDef>>;
  SpriteFit: Check<Same<Engine.SpriteFit, Defined.SpriteFit>>;
  StateDef: Check<Same<Engine.StateDef, Defined.StateDef>>;
  StateMachine: Check<Has<Engine.StateMachine<'a' | 'b'>, Defined.StateMachine<'a' | 'b'>>>;
  Text: Check<Has<Engine.Text, Defined.Text, 'bounds'>>;
  TextAlign: Check<Same<Engine.TextAlign, Defined.TextAlign>>;
  TextDef: Check<Same<Engine.TextDef, Defined.TextDef>>;
  Texture: Check<Has<Engine.Texture, Defined.Texture, 'destroy'>>;
  Tile: Check<Has<Engine.Tile, Defined.Tile>>;
  TilePlacement: Check<Same<Engine.TilePlacement, Defined.TilePlacement>>;
  Tilemap: Check<Has<Engine.Tilemap, Defined.Tilemap, 'category' | 'collectEdges' | 'collideAnew' | 'load' | 'owns' | 'solidOutlines' | 'toGrid'>>;
  TilemapDef: Check<Same<Engine.TilemapDef, Defined.TilemapDef>>;
  PlayTimelineOptions: Check<Same<Engine.PlayTimelineOptions, Defined.PlayTimelineOptions>>;
  Timeline: Check<Has<Engine.Timeline, Defined.Timeline>>;
  TimelineAnimation: Check<Same<Engine.TimelineAnimation, Defined.TimelineAnimation>>;
  TimelineDef: Check<Same<Engine.TimelineDef, Defined.TimelineDef>>;
  TimelineEvent: Check<Same<Engine.TimelineEvent, Defined.TimelineEvent>>;
  TimelineKey: Check<Same<Engine.TimelineKey, Defined.TimelineKey>>;
  TimelineTrack: Check<Same<Engine.TimelineTrack, Defined.TimelineTrack>>;
  TimelineValue: Check<Same<Engine.TimelineValue, Defined.TimelineValue>>;
  Timer: Check<Has<Engine.Timer, Defined.Timer>>;
  Trail: Check<Has<Engine.Trail, Defined.Trail, 'bounds'>>;
  TrailDef: Check<Same<Engine.TrailDef, Defined.TrailDef>>;
  Transition: Check<Same<Engine.Transition, Defined.Transition>>;
  Tween: Check<Has<Engine.Tween, Defined.Tween>>;
  TweenOptions: Check<Same<Engine.TweenOptions, Defined.TweenOptions>>;
  TweenStep: Check<Same<Engine.TweenStep, Defined.TweenStep>>;
  TweenValues: Check<Same<Engine.TweenValues<{ x: number }>, Defined.TweenValues<{ x: number }>>>;
  UiAnchor: Check<Same<Engine.UiAnchor, Defined.UiAnchor>>;
  UiSettings: Check<Same<Engine.UiSettings, Defined.UiSettings>>;
  UiType: Check<Same<Engine.UiType, Defined.UiType>>;
  Button: Check<Has<Engine.Button, Defined.Button>>;
  Column: Check<Has<Engine.Column, Defined.Column>>;
  Grid: Check<Has<Engine.Grid, Defined.Grid>>;
  Label: Check<Has<Engine.Label, Defined.Label>>;
  Panel: Check<Has<Engine.Panel, Defined.Panel>>;
  Picture: Check<Has<Engine.Picture, Defined.Picture>>;
  ProgressBar: Check<Has<Engine.ProgressBar, Defined.ProgressBar>>;
  Row: Check<Has<Engine.Row, Defined.Row>>;
  ScrollArea: Check<Has<Engine.ScrollArea, Defined.ScrollArea>>;
  Slider: Check<Has<Engine.Slider, Defined.Slider>>;
  TextInput: Check<Has<Engine.TextInput, Defined.TextInput>>;
  Toggle: Check<Has<Engine.Toggle, Defined.Toggle>>;
  UiElement: Check<Has<Engine.UiElement, Defined.UiElement>>;
  Unsubscribe: Check<Has<Engine.Unsubscribe, Defined.Unsubscribe>>;
  Vec2: Check<Has<Engine.Vec2, Defined.Vec2>>;
  Voice: Check<Has<Engine.Voice, Defined.Voice>>;
}

type Value<Name extends keyof typeof Engine & keyof typeof Defined> = Has<(typeof Engine)[Name], (typeof Defined)[Name]>;

export interface Values {
  Assets: Check<Value<'Assets'>>;
  Audio: Check<Value<'Audio'>>;
  Calc: Check<Value<'Calc'>>;
  Debug: Check<Value<'Debug'>>;
  Device: Check<Value<'Device'>>;
  Display: Check<Value<'Display'>>;
  Easing: Check<Value<'Easing'>>;
  Effects: Check<Value<'Effects'>>;
  Events: Check<Value<'Events'>>;
  Game: Check<Value<'Game'>>;
  Graphics: Check<Value<'Graphics'>>;
  Host: Check<Value<'Host'>>;
  Input: Check<Value<'Input'>>;
  Lighting: Check<Value<'Lighting'>>;
  Navigation: Check<Value<'Navigation'>>;
  Physics: Check<Value<'Physics'>>;
  Random: Check<Value<'Random'>>;
  Save: Check<Value<'Save'>>;
  Scenes: Check<Value<'Scenes'>>;
  Settings: Check<Value<'Settings'>>;
  Time: Check<Value<'Time'>>;
  Tweens: Check<Value<'Tweens'>>;
  Ui: Check<Value<'Ui'>>;
  Node2D: Check<Value<'Node2D'>>;
  SceneNode: Check<Value<'SceneNode'>>;
  Button: Check<Value<'Button'>>;
  Column: Check<Value<'Column'>>;
  Grid: Check<Value<'Grid'>>;
  Label: Check<Value<'Label'>>;
  Panel: Check<Value<'Panel'>>;
  Picture: Check<Value<'Picture'>>;
  ProgressBar: Check<Value<'ProgressBar'>>;
  Row: Check<Value<'Row'>>;
  ScrollArea: Check<Value<'ScrollArea'>>;
  Slider: Check<Value<'Slider'>>;
  TextInput: Check<Value<'TextInput'>>;
  Toggle: Check<Value<'Toggle'>>;
  UiElement: Check<Value<'UiElement'>>;
  Color: Check<Value<'Color'>>;
  expose: Check<Value<'expose'>>;
  // Everything that can be imported is in both.
  missing: Check<Report<Exclude<keyof typeof Defined, keyof typeof Engine>, never, never>>;
  undocumented: Check<Report<never, Exclude<keyof typeof Engine, keyof typeof Defined>, never>>;
}
