# Every name of Incline

Scripts in all four languages have all of these without importing them. A name that a script
makes or imports itself wins. Where the browser has something with the same name, such as `Audio`, scripts get the
one of Incline, and `window.Audio` is the browser's. In Dart a few are written in another way: the script guide lists what is different there.

Completion (Ctrl+Space) offers them too, with the same help. The files that are named here have all the details.

## Nodes and hooks (`node.d.ts`)

- `SceneNode`: What everything in a scene has.
  Has `onReady`, `onUpdate`, `onFixedUpdate`, `onDestroy`, `onHotReload`, `name`, `tags`, `hasTag`, `properties`, `alive`, `rotation`, `scale`, `skew`, `visible`, `opacity`, `z`, `enabled`, `runsWhenPaused`, `after`, `every`, `wait`, `nextFrame`, `tween`, `own`, `scene`, `parent`, `children`, `add`, `find`, `findAll`, `destroy`, `has`, `addComponent`, `removeComponent`, `timeline`, `exposed`.
- `Node2D`: One thing in the world.
  Has `position`, `worldPosition`, `worldRotation`, `setWorldPosition`, `lookAt`, `toLocal`, `toWorld`, `layer`, `drawsAsOne`, `effects`, `mask`, `parent`, `children`, `sprite`, `text`, `drawing`, `animator`, `body`, `mover`, `camera`, `audio`, `particles`, `trail`, `tilemap`, `parallax`, `light`, `occluder`, `path`, `follower`, `pointer`, `navmesh`, `agent`.

Only types, for TypeScript and for comments:

- `Components`: The parts that a node in the world can have, by name.
- `ComponentDefs`: What each part is made from, in scene files and in `addComponent`.
- `ComponentName`: The name of a part, such as `sprite` or `body`.
- `NodeFilter`: Which nodes `findAll` returns.

## Script fields, states (`script.d.ts`)

- `expose`: Lets the scene file set a field of a script, and the inspector show it.
- `StateMachine`: Keeps track of what something is doing, such as an enemy that patrols, chases and attacks.
  Has `current`, `time`, `go`, `update`, `onChange`.

Only types, for TypeScript and for comments:

- `ExposeOptions`: How the inspector shows a field, and what it allows.
- `StateDef`: What to do in one state of a `StateMachine`.

## Scenes, prefabs, reuse (`scene.d.ts`)

- `Scenes`: Goes from scene to scene.
  Has `current`, `load`, `reload`, `open`, `close`, `preload`, `onChange`.
- `NodePool`: Uses the same nodes again instead of making new ones, for things that come and go quickly, such as bullets.
  Has `take`, `used`, `free`.

Only types, for TypeScript and for comments:

- `ScriptDef`: The script of a node in a scene file.
- `NodeType`: What a node is: something in the world, or an element of the user interface.
- `NodeDef`: One node with the nodes below it, as scene and prefab files describe it.
- `SpawnOptions`: Where and how to put a new node.
- `Scene`: A running scene.
- `Transition`: How one scene turns into the next.
- `LoadSceneOptions`: How to load a scene.
- `NodePoolOptions`: Settings of a `NodePool`.

## Whole game (`game.d.ts`)

- `Game`: The running game.
  Has `name`, `version`, `state`, `paused`, `pause`, `resume`, `restart`, `onPauseChange`.

Only types, for TypeScript and for comments:

- `GameState`: What the whole game remembers, such as coins and lives.

## Time (`time.d.ts`)

- `Time`: The game's clock.
  Has `now`, `delta`, `clock`, `step`, `frame`, `fps`, `scale`, `freeze`, `after`, `every`, `wait`, `nextFrame`.

Only types, for TypeScript and for comments:

- `Timer`: Something that happens later, from `after` or `every`.

## Events (`events.d.ts`)

- `Signal`: An event that a script offers to others.
  Has `on`, `once`, `next`, `emit`, `clear`.
- `Events`: Events for the whole game, by name, for scripts that don't know each other.
  Has `on`, `once`, `emit`.

Only types, for TypeScript and for comments:

- `Unsubscribe`: Stops a listener.
- `Owned`: Something with an end, which a node can take care of with `node.own(…)`.
- `GameEvents`: The events that a project sends through `Events`, each with the type of its value.

## The page or program around the game (`host.d.ts`)

- `Host`: What the game runs in, when something embeds it: a web page, or a program in Go, C, Python or any other language.
  Has `connected`, `send`, `on`, `once`.

## Input (`input.d.ts`)

- `Input`: The player's input.
  Has `axis`, `vector`, `down`, `pressed`, `released`, `heldFor`, `events`, `setVirtual`, `keyDown`, `keyPressed`, `pointer`, `pointers`, `wheel`, `gamepads`, `device`, `onDeviceChange`, `bindings`, `axisBindings`, `bind`, `bindAxis`, `resetBindings`, `nextBinding`, `nameOf`, `cursor`.

Only types, for TypeScript and for comments:

- `Binding`: What makes an action happen.
- `BindingDef`: A binding as it can be written down.
- `AxisBindings`: The bindings of an axis: to -1, to 1, and those that give any value between.
- `Pointer`: The mouse, a finger or a pen.
- `Gamepad`: A gamepad with the standard layout.
- `ButtonEvent`: A button that went down or was let go.
- `InputDevice`: What the player used last.
- `PointerAreaDef`: Which part of a node reacts to the pointer.
- `PointerArea`: Clicks, touches and drags on a node.

## Physics (`physics.d.ts`)

- `Physics`: The physics of the scene that is running, the same as `Scenes.current.physics`.

Only types, for TypeScript and for comments:

- `BodyType`: `static` never moves, `kinematic` moves only by its velocity, `dynamic` is moved by forces.
- `ShapeGeometry`: The form of a shape.
- `ShapeDef`: A shape of a body: its form and what it is made of.
- `BodyDef`: What a body is made from.
- `Shape`: One shape of a body in the running game.
- `Contact`: Two bodies that touch, seen from one of them.
- `ContactListener`: Called when bodies start or stop touching.
- `Hit`: How hard two bodies hit each other.
- `Body`: A body in the physics world.
- `MoverDef`: What a `Mover` is made from.
- `Mover`: Moves a character that goes exactly where the script says and is only stopped by walls, slopes and ground.
- `QueryFilter`: Which shapes a question to the physics world is about.
- `RayHit`: Where a ray or a moved shape hit something.
- `Spring`: A spring in a joint.
- `JointDef`: A connection between two bodies.
- `BodyJointDef`: A joint in a scene or prefab, at the body that it holds.
- `Joint`: A joint in the running game.
- `ExplosionDef`: How an explosion pushes bodies.
- `PhysicsWorld`: The physics of one scene.

## Pictures, text, shapes (`graphics.d.ts`)

- `Graphics`: How the game is drawn.
  Has `backend`, `supports`, `background`, `pixelsPerMeter`, `layer`, `layers`, `screenshot`, `createCameraTexture`, `capture`.

Only types, for TypeScript and for comments:

- `Texture`: An image that is ready to be drawn.
- `Frame`: A pixel rectangle inside a texture.
- `BlendMode`: How a picture is mixed with what is behind it.
- `SpriteFit`: How an image fills a size that isn't its own.
- `Edges`: Pixels at each side of an image.
- `SpriteDef`: What a sprite is made from.
- `Sprite`: The image that a node shows, at the node's place.
- `TextAlign`: Where lines of text begin or end.
- `TextDef`: What text is made from.
- `Text`: Text in the world, with its middle at the height of the node.
- `DrawStyle`: How a shape is filled and outlined.
- `DrawingDef`: What a drawing is made from.
- `Drawing`: Lines and shapes at the node, in meters.
- `TrailDef`: What a trail is made from.
- `Trail`: A ribbon that follows the node, such as the swing of a sword or smoke.
- `ParallaxDef`: How a background layer moves.
- `Parallax`: Moves a node and those below it against the camera, to look farther away or nearer.
- `Layer`: A drawing layer from the project settings.
- `GraphicsFeature`: Things that only some graphics APIs or browsers can do.

## Effects and shaders (`effects.d.ts`)

- `Effects`: Makes the ready-made effects: `this.effects.add(Effects.outline({ color: 0xffffff }))`.
  Has `blur`, `glow`, `outline`, `dropShadow`, `color`, `flash`, `dissolve`, `bloom`, `pixelate`, `wave`, `sway`, `vignette`, `scanlines`, `chromaticAberration`.
- `ShaderEffect`: Your own effect, from a shader file of the project.
  Has `enabled`, `set`, `get`.

Only types, for TypeScript and for comments:

- `Effect`: Changes how something looks after it is drawn.
- `EffectList`: The effects of a node, a layer or a camera.
- `BlurEffect`: Makes the edges soft.
- `GlowEffect`: Shines around the edges.
- `OutlineEffect`: A line around the picture.
- `DropShadowEffect`: A shadow behind the picture.
- `ColorEffect`: Changes all colors.
- `FlashEffect`: Covers the picture with one color, such as a white flash when something is hit.
- `DissolveEffect`: Makes the picture vanish or appear in pieces.
- `BloomEffect`: Lets the brightest parts shine over the rest.
- `AmountEffect`: An effect with a single setting.
- `ShaderValue`: A value for a shader: a number, a color, up to four numbers, or an image.

## Lights (`lighting.d.ts`)

- `Lighting`: The light of the running scene.
  Has `enabled`, `ambient`.

Only types, for TypeScript and for comments:

- `LightKind`: The forms of light.
- `LightDef`: What a light is made from.
- `Light`: Lights up the world around the node, or all of it if the light is directional.
- `OccluderDef`: What an occluder is made from.
- `Occluder`: Casts a shadow in lights that have shadows turned on, in the shape of the node's body or solid tiles.

## Camera (`camera.d.ts`)

Only types, for TypeScript and for comments:

- `CameraTextureDef`: A texture that a camera draws on instead of the screen.
- `CameraDef`: What a camera is made from.
- `ShakeOptions`: How to shake the camera.
- `Camera`: Shows the world around its node.

## Animation of pictures (`animation.d.ts`)

Only types, for TypeScript and for comments:

- `AnimationEvent`: Something that happens at a frame of an animation.
- `AnimationDef`: A row of pictures.
- `AnimatorDef`: What an animator is made from.
- `PlayAnimationOptions`: How to play an animation.
- `Animator`: Plays the animations of the node's sprite.

## Animations of any property (`timeline.d.ts`)

Only types, for TypeScript and for comments:

- `TimelineValue`: What a property can be at a key.
- `TimelineKey`: What a property is at one moment.
- `TimelineTrack`: One property of one node over time.
- `TimelineEvent`: Something that happens at a moment of an animation.
- `TimelineAnimation`: Properties that change together.
- `TimelineDef`: What a timeline is made from.
- `PlayTimelineOptions`: How to play an animation of a timeline.
- `Timeline`: Plays animations that change properties of this node and of others over time, such as a door that opens.

## Tweens (`tween.d.ts`)

- `Tweens`: Changes numbers smoothly.
  Has `to`, `count`, `sequence`, `stopAll`.

Only types, for TypeScript and for comments:

- `TweenValues`: The numbers of an object and what they should become.
- `TweenOptions`: How to get there.
- `TweenStep`: One step of a sequence: a change, a pause, a call, or several steps at the same time.
- `Tween`: A change that is under way.

## Particles (`particles.d.ts`)

Only types, for TypeScript and for comments:

- `Spread`: One number for all, or a different one between two for each.
- `EmitterShape`: Where new particles appear, in meters around the node.
- `ParticlesDef`: What particles are made from.
- `Particles`: Sends out many small pictures: dust, sparks, rain.

## Paths (`path.d.ts`)

Only types, for TypeScript and for comments:

- `PathPoint`: A point of a path.
- `PathDef`: What a path is made from.
- `Path`: A line through points, straight or curved, such as the way of a guard.
- `FollowerDef`: What a follower is made from.
- `Follower`: Takes its node along the path of another one.

## Tile maps (`tilemap.d.ts`)

Only types, for TypeScript and for comments:

- `Cell`: A place in the grid.
- `Tile`: A tile of a tileset.
- `TilePlacement`: How a tile is placed: first mirrored, then turned.
- `TilemapDef`: What a tilemap is made from.
- `Tilemap`: A grid of tiles.

## Finding a way (`navigation.d.ts`)

- `Navigation`: Makes maps for finding a way.
  Has `createGrid`, `fromTilemap`, `createPoints`.

Only types, for TypeScript and for comments:

- `NavGridOptions`: What a `NavGrid` is made from.
- `PathOptions`: How to look for a path.
- `NavMap`: What every map of where characters can go has: a `NavGrid`, `NavPoints` and a `NavMesh`.
- `RouteMap`: The ways from everywhere on a map to one goal, or to the nearest of several.
- `NavGrid`: A map of square or hexagonal cells, such as the tiles of a tilemap.
- `PointId`: What a point of `NavPoints` is called: a word or a number of your own.
- `ConnectOptions`: How two points are connected.
- `NavPoints`: A map of your own points and the lines between them, such as rooms and doors, streets, or platforms and ladders.
- `BakedMesh`: A mesh as the editor keeps it in the file.
- `NavMeshDef`: What a navigation mesh is made from.
- `NavMesh`: An area to walk in, without what is in the way: static bodies and solid tiles, but no triggers and nothing that lets characters through from one side.
- `AgentDef`: What an agent is made from.
- `Agent`: Walks its node to a place by itself, around what is in the way.

## Sound (`audio.d.ts`)

- `Audio`: Sounds and the mixer.
  Has `play`, `playOneShot`, `playMusic`, `playSynced`, `time`, `latency`, `offset`, `pauseAll`, `resumeAll`, `stopAll`, `playing`, `bus`, `master`, `listener`, `unlocked`, `onUnlock`.

Only types, for TypeScript and for comments:

- `RegionSpan`: A part of a clip without a name, in seconds from the start of the clip.
- `RegionStart`: When a sound goes to another region: at once, on its next beat or bar, or at the end of the region that plays now.
- `GoToOptions`: How to go to another region.
- `RegionEvent`: What the event of a region tells.
- `PlayOptions`: How to play a sound.
- `Voice`: A sound that is playing.
- `AudioEffect`: An effect on a bus.
- `AudioEffectKind`: The kinds of effect.
- `Bus`: A channel of the mixer.
- `MasterBus`: The bus that all others lead to.
- `MusicOptions`: How to change the music.
- `TempoChange`: Where a song changes its tempo: at a beat, or at a time in seconds.
- `Tempo`: How fast a song is, and where its beats are.
- `SyncedTrackDef`: A clip that plays together with others, with settings of its own.
- `SongOptions`: How to play a song.
- `SyncedTrack`: One track of a song.
- `SongSoundOptions`: How to play a sound at a place in a song.
- `Song`: Clips that play as one, from `Audio.playSynced`.
- `AudioEmitterDef`: What the sound at a node is made from.
- `AudioEmitter`: A sound at the place of its node.

## User interface (`ui.d.ts`)

- `UiElement`: What all elements of the game's user interface have.
  Has `anchor`, `x`, `y`, `width`, `height`, `padding`, `background`, `edge`, `corner`, `bounds`, `enabled`, `hovered`, `focused`, `focus`, `onClick`, `clicked`.
- `Label`: Text.
  Has `text`, `font`, `fontSize`, `color`, `align`.
- `Button`: Can be clicked.
  Has `text`, `font`, `fontSize`, `color`, `align`, `autofocus`.
- `Picture`: An image.
  Has `texture`.
- `Panel`: A box with a color or an image, for what is below it.
- `Row`: Puts the elements below side by side.
  Has `gap`.
- `Column`: Puts the elements below one under the other.
  Has `gap`.
- `Grid`: Puts the elements below in rows and columns.
  Has `gap`, `columns`.
- `ScrollArea`: Shows a part of what is below, which can be scrolled.
  Has `color`, `scrollX`, `scrollY`.
- `Toggle`: Is on or off.
  Has `checked`, `text`, `font`, `fontSize`, `color`, `gap`, `autofocus`, `onChange`, `changed`.
- `Slider`: Chooses a number by dragging.
  Has `value`, `min`, `max`, `stepSize`, `color`, `autofocus`, `onChange`, `changed`.
- `ProgressBar`: Shows a number as a bar.
  Has `value`, `min`, `max`, `color`.
- `TextInput`: One line to type in.
  Has `text`, `placeholder`, `maxLength`, `font`, `fontSize`, `color`, `autofocus`, `onChange`, `onSubmit`, `changed`, `submitted`.
- `Ui`: The user interface as a whole.
  Has `focused`, `blur`, `navigation`, `scale`, `pointerOver`.

Only types, for TypeScript and for comments:

- `UiType`: The kinds of elements, which are the names of their classes.
- `UiAnchor`: Which part of the screen, or of the element above, an element holds on to.
- `UiSettings`: What a scene file can say about an element, beside what it can say about every node.

## Files (`assets.d.ts`)

- `Assets`: The files of the project.
  Has `load`, `has`, `texture`, `json`, `text`, `bytes`, `createTexture`, `release`.

Only types, for TypeScript and for comments:

- `PixelSource`: Raw pixels: red, green, blue and alpha, one byte each, the top row first.

## Saved games (`save.d.ts`)

- `Save`: Keeps things in the player's browser.
  Has `write`, `read`, `remove`, `list`, `upgrade`.
- `Settings`: Small settings, such as the volume.
  Has `get`, `set`, `remove`.

Only types, for TypeScript and for comments:

- `SaveInfo`: A saved game, without what is in it.

## Screen and device (`display.d.ts`)

- `Display`: The game's picture on the page.
  Has `width`, `height`, `safeArea`, `onResize`, `fullscreen`, `setFullscreen`, `orientation`, `visible`, `onVisibleChange`.
- `Device`: The player's browser and device.
  Has `touch`, `languages`, `reducedMotion`, `online`, `vibrate`, `openUrl`, `copyText`, `openFile`, `saveFile`.

Only types, for TypeScript and for comments:

- `PlayerFile`: A file that the player has chosen.

## Debugging (`debug.d.ts`)

- `Debug`: Helps to find out what a game does.
  Has `enabled`, `log`, `warn`, `error`, `assert`, `watch`, `line`, `circle`, `box`, `text`, `showColliders`, `showNavigation`, `stats`, `measure`.

Only types, for TypeScript and for comments:

- `DebugStyle`: How to draw a help line.
- `GameStats`: What the last frame took.

## Numbers and colors (`math.d.ts`)

- `Vec2`: Calculations with points.
  Has `of`, `add`, `subtract`, `scale`, `length`, `distance`, `normalize`, `direction`, `dot`, `cross`, `angle`, `fromAngle`, `rotate`, `lerp`, `moveTowards`, `limit`, `reflect`.
- `Rect`: Calculations with rectangles.
  Has `of`, `around`, `center`, `contains`, `overlaps`, `intersection`, `union`, `grow`, `nearest`.
- `Calc`: Calculations with numbers and angles that games need and `Math` doesn't have.
  Has `clamp`, `lerp`, `unlerp`, `remap`, `moveTowards`, `damp`, `wrap`, `pingPong`, `snap`, `radians`, `degrees`, `turn`, `lerpAngle`, `turnTowards`.
- `Easing`: The easing curves as functions, for your own calculations.
- `Color`: Makes and mixes colors.
  Has `parse`, `rgb`, `hsv`, `mix`, `toText`.
- `Random`: The game's random numbers.
- `Noise`: Random but smooth values, for terrain, wind or a flickering light.
  Has `at`.

Only types, for TypeScript and for comments:

- `Point`: A point given in options, as `{ x: 1, y: 2 }` or `[1, 2]`.
- `LivePoint`: A point that acts on its owner when it is changed, such as `node.position`.
- `EaseName`: The names of the built-in easing curves.
- `Ease`: How a change speeds up and slows down: a name, or a function that takes and returns 0 to 1.
- `Ramp`: One value, or several that are spread evenly over a span, such as the life of a particle.
- `RandomSource`: A source of random numbers.
- `NoiseOptions`: Settings of a `Noise`.

## Names of a project (`names.d.ts`)

Only types, for TypeScript and for comments:

- `ProjectNames`: The names that one project defines.
- `ProjectNodes`: The nodes in the scenes and prefabs of one project that have a class of their own, by name: elements of the user interface, and nodes with a script.
- `ButtonName`: An input action of the kind "button" from the project settings.
- `AxisName`: An input action of the kind "axis" from the project settings.
- `LayerName`: A drawing layer from the project settings.
- `CategoryName`: A collision category from the project settings.
- `BusName`: A bus of the audio mixer.
- `RegionName`: A region of a sound from the Audio sheet.
- `TagName`: A tag.
- `AssetPath`: A file of the project, starting at the project folder: `sprites/player.png`.
