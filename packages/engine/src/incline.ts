/** What the engine gives to game scripts, which import it as `incline`. */
import type * as physics from './physics/types.ts';
import type { Node2D } from './runtime/node.ts';

export type {
  AudioEffect, AudioEffectKind, Bus, GoToOptions, MasterBus, MusicOptions, RegionSpan, RegionStart, SyncedTrack, SyncedTrackDef, TempoChange, Voice,
} from './audio/types.ts';
export { Color } from './color.ts';
export { type Ease, type EaseName, Easing } from './easing.ts';
export { Calc, type Point, type Ramp, Rect, Vec2 } from './math.ts';
export { Noise } from './noise.ts';
export type { BodyType, ExplosionDef, ShapeDef, ShapeGeometry, Spring } from './physics/types.ts';
export type { BodyDef, BodyJointDef } from './runtime/files/body-file.ts';
export { Random, type RandomSource } from './random.ts';
export type { BlendMode, Frame, GraphicsFeature, PixelSource, ShaderValue, Texture } from './render/types.ts';
export type { Agent, AgentDef } from './runtime/agent.ts';
export type { Animator, AnimatorDef, PlayAnimationOptions } from './runtime/animator.ts';
export { AssetFiles as Assets } from './runtime/asset-files.ts';
export { Audio, type PlayOptions } from './runtime/audio.ts';
export type { AudioEmitter, AudioEmitterDef } from './runtime/audio-emitter.ts';
export type { Camera, CameraDef, ShakeOptions } from './runtime/camera.ts';
export type { CameraTextureDef } from './runtime/live-texture.ts';
export { Debug, type DebugStyle, type GameStats } from './runtime/debug.ts';
export { Device, Display, type PlayerFile } from './runtime/display.ts';
export type { Drawing, DrawingDef, DrawStyle } from './runtime/drawing.ts';
export { type Effect, type EffectList, Effects, ShaderEffect } from './runtime/effects.ts';
export { Events, type GameEvents } from './runtime/events.ts';
export { expose, type ExposeOptions } from './runtime/expose.ts';
export type { NodeDef, NodeType, ScriptDef } from './runtime/files/scene-file.ts';
export type { AnimationDef, AnimationEvent } from './runtime/files/sheet-file.ts';
export { Graphics, type LayerState as Layer } from './runtime/graphics.ts';
export { Host } from './runtime/host.ts';
export type { AxisBindings, Binding, BindingDef } from './runtime/input/bindings.ts';
export type { Gamepad } from './runtime/input/gamepad.ts';
export { type ButtonEvent, Input, type InputDevice } from './runtime/input/input.ts';
export type { Pointer } from './runtime/input/pointer.ts';
export { type Light, type LightDef, Lighting, type LightKind, type Occluder, type OccluderDef } from './runtime/lighting.ts';
export type { Mover, MoverDef } from './runtime/mover.ts';
export type { NavGrid } from './runtime/nav-grid.ts';
export type { NavMap, PathOptions, RouteMap } from './runtime/nav-map.ts';
export type { BakedMesh, NavMesh, NavMeshDef } from './runtime/nav-mesh.ts';
export type { ConnectOptions, NavPoints, PointId } from './runtime/nav-points.ts';
export { Navigation, type NavGridOptions } from './runtime/navigation.ts';
export { type LivePoint, Node2D, type NodeFilter, SceneNode } from './runtime/node.ts';
export { NodePool, type NodePoolOptions } from './runtime/node-pool.ts';
export type { Owned } from './runtime/node-state.ts';
export type { Parallax, ParallaxDef } from './runtime/parallax.ts';
export type { Follower, FollowerDef, Path, PathDef, PathPoint } from './runtime/path.ts';
export type { EmitterShape, Particles, ParticlesDef, Spread } from './runtime/particles.ts';
export type { PartDefs as ComponentDefs, PartName as ComponentName, Parts as Components } from './runtime/parts.ts';
export { Physics, type ScenePhysics as PhysicsWorld } from './runtime/physics.ts';
export { GameControl as Game, type GameState } from './runtime/play-state.ts';
export { Save, type SaveInfo, Settings } from './runtime/save.ts';
export type { Scene, SpawnOptions } from './runtime/scene.ts';
export { type LoadSceneOptions, Scenes } from './runtime/scenes.ts';
export type { RegionEvent, Song, SongOptions, SongSoundOptions } from './runtime/song.ts';
export type { Tempo } from './audio/tempo.ts';
export { Signal, type Unsubscribe } from './runtime/signal.ts';
export type { PointerArea, PointerAreaDef } from './runtime/pointer-area.ts';
export type { Edges, Sprite, SpriteDef, SpriteFit } from './runtime/sprite.ts';
export { type StateDef, StateMachine } from './runtime/state-machine.ts';
export type { Text, TextDef } from './runtime/text.ts';
export type { TextAlign } from './runtime/text-block.ts';
export type { Cell, Tile, Tilemap, TilemapDef, TilePlacement } from './runtime/tilemap.ts';
export type { PlayTimelineOptions, Timeline, TimelineDef } from './runtime/timeline.ts';
export type {
  TimelineAnimation,
  TimelineEvent,
  TimelineKey,
  TimelineTrack,
  TimelineValue,
} from './runtime/files/timeline-file.ts';
export { Time, type Timer } from './runtime/time.ts';
export type { Trail, TrailDef } from './runtime/trail.ts';
export type { Transition } from './runtime/transitions.ts';
export {
  Button, Column, Grid, Label, Panel, Picture, ProgressBar, Row, ScrollArea, Slider, TextInput, Toggle, UiElement,
} from './runtime/ui/elements.ts';
export type { UiAnchor, UiSettings, UiType } from './runtime/ui/settings.ts';
export { Ui } from './runtime/ui/interface.ts';
export { type Tween, type TweenOptions, Tweens, type TweenStep, type TweenValues } from './runtime/tween.ts';

// In scripts, what a body belongs to is always a node.
export type Body = physics.Body<Node2D>;
export type Contact = physics.Contact<Node2D>;
export type ContactListener = physics.ContactListener<Node2D>;
export type Hit = physics.Hit<Node2D>;
export type Joint = physics.Joint<Node2D>;
export type JointDef = physics.JointDef<Node2D>;
export type RayHit = physics.RayHit<Node2D>;
export type QueryFilter = physics.QueryFilter<Node2D>;
export type Shape = physics.Shape<Node2D>;
