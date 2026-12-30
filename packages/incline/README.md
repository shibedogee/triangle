# Incline, the script API of Triangle

Incline is everything of the engine that game scripts can reach. The engine has all of it.
`types/` describes it, one file per area, with a comment on every call. The script editor can use
these files for completion and errors.

Scripts have all of it without importing it, in TypeScript, JavaScript, CoffeeScript and [Dart](#dart):

    export default class Coin extends Node2D {
      onReady() { Audio.play('coin.wav'); }
    }

[`names.md`](names.md) lists every name by area. The Script sheet of the editor shows it under "All names of the
engine", and its completion offers them all. [Names without an import](#names-without-an-import) has the rules.

`npm run typecheck` compares these files with the engine, in both directions: a call that only one
of them has, or that takes something else, is an error. After a change of `types`, `npm run names -w incline`
writes `names.md` again, and `npm run dart -w incline` the version for Dart, `dart/lib/incline.dart`. The samples are checked by `packages/editor/test/shipped.test.ts`.

## Areas

| Area | File | Main names |
|---|---|---|
| Nodes and hooks | `node` | `Node2D`, its parts such as `sprite` and `body`, `tween`, `after`, `own` |
| Script fields, states | `script` | `expose`, `StateMachine` |
| Scenes, prefabs, reuse | `scene` | `Scenes`, `Scene`, `NodePool` |
| Whole game | `game` | `Game.state`, `pause`, `restart` |
| Time | `time` | `Time`, timers, `freeze` |
| Events | `events` | `Signal`, `Events` |
| The page or program around the game | `host` | `Host.send`, `Host.on` |
| Input | `input` | `Input` actions, pointers, gamepads, rebinding, `node.pointer` |
| Physics | `physics` | `Physics`, `Body`, `Mover`, joints, rays |
| Pictures, text, shapes | `graphics` | `Sprite`, `Text`, `Drawing`, `Trail`, `Parallax`, `Graphics`, layers |
| Effects and shaders | `effects` | `Effects`, `ShaderEffect` |
| Lights | `lighting` | `Light`, `Occluder`, `Lighting` |
| Camera | `camera` | `Camera` |
| Animation of pictures | `animation` | `Animator` |
| Animations of any property | `timeline` | `Timeline`, `TimelineAnimation` |
| Tweens | `tween` | `Tweens`, `Tween` |
| Particles | `particles` | `Particles` |
| Paths | `path` | `Path`, `Follower` |
| Tile maps | `tilemap` | `Tilemap` |
| Finding a way | `navigation` | `NavMesh`, `NavGrid`, `NavPoints`, `RouteMap`, `Agent`, `Navigation` |
| Sound | `audio` | `Audio`, `Voice`, `Song`, `Bus`, `MasterBus`, `AudioEmitter` |
| User interface | `ui` | `Button`, `Label`, `Picture`, `Panel`, `Row`, `Column`, `Grid`, `ScrollArea`, `Toggle`, `Slider`, `ProgressBar`, `TextInput`, `Ui` |
| Files | `assets` | `Assets` |
| Saved games | `save` | `Save`, `Settings` |
| Screen and device | `display` | `Display`, `Device` |
| Debugging | `debug` | `Debug` |
| Numbers and colors | `math` | `Vec2`, `Rect`, `Calc`, `Color`, `Random`, `Noise`, `Easing` |
| Names of a project | `names` | `ProjectNames` and `ProjectNodes`, which the script editor fills in |

Lights use the normal map of a sprite (`Sprite.normalMap`), and `Light.height` says how far the light is
in front of it. In a normal map red is right, green is up and blue is ahead, as in Godot and Unity. A
script changes both in the same way in all four languages:

    lamp.light.height = 0.5
    this.sprite.normalMap = Assets.texture('sprites/wall_n.png')

A light whose `kind` is `directional` is like the sun or the moon. It shines on the whole scene, wherever
its node is, in the direction of the node's right side, so a script turns the node to turn the light. It
has no `radius`. Its `height` says how steep it comes in: 0 is from the side, 1 is at 45 degrees. With
`shadows`, whatever has an occluder casts one without end. This too is the same in all languages, but that Dart has
no quotes around the names of a fixed list: `this.sun.light.kind = .directional`.

    this.sun.light.kind = 'directional'
    this.sun.rotation += Time.delta * 0.1

An occluder needs nothing but itself: `"occluder": {}` casts a shadow of the node's body and its solid tiles, or
else of its sprite. `points` gives it another outline. Light that starts inside of an outline lights all of it and
ends there, so a lamp in a room or in a lantern stays in it. This is the same in all languages.

Effects that move or cut a picture, such as `wave` and `dissolve`, do the same to its normal map. A
shader of the project changes only the colors: light falls as if the shader wasn't there.

The tiles of a tilemap have the normal map that their tileset names, turned and mirrored as each tile is.
In a `.tileset` file it is `normalMap`, a path relative to the file, which the Tile palette of the editor
sets too. A tileset from Tiled gets one with a property called `normalMap`, best of the type `file`.
Scripts choose it with the tileset. Text and shapes have no normal maps, so light falls on them evenly.

Particles with `"gpu": true` in their scene or prefab file, or "On the graphics card" in the editor, are
moved by the graphics card, with WebGPU as well as with WebGL2. The game itself then only spends time on
new ones, so an emitter can have up to 1,000,000 at a time, instead of 100,000. They look the same, and
scripts use them in the same way in all languages. How fast it is depends on the graphics card of
the player. A script that changes `acceleration` makes the game write all living particles again, so it is
better changed now and then than in each frame. A script can read how many there are, but not where they are:

    this.particles.burst(5000)
    this.scene.find('Fountain').particles.count

A `path` is a line through points, straight or curved, and a `follower` takes its node along one. Nodes
with a kinematic body push and carry others on the way, as a lift does. A script asks a path for places
in the world, or drives a follower itself. The calls are the same in all languages:

    this.follower.speed = 0
    this.follower.progress = 0.5
    const next = track.path.pointAt(track.path.nearest(x, y) + 1)

CoffeeScript only leaves out `const` and writes `this.` as `@`, as everywhere. Dart writes `final` in place of `const`. A point is `[x, y]` for a corner, or `{ at, in, out }` with handles for a curve.

A `timeline` plays animations that change properties of its node and of others with keys at certain times,
such as a door that opens. (An `animator` shows the pictures of a sprite one after the other.) The
Timeline panel of the editor makes them, and scripts play them:

    await this.timeline.play('open')
    this.timeline.play('hit', { next: 'idle' })
    this.timeline.onEvent((event, animation) => …)

Dart has the settings without braces, `timeline.play('hit', next: 'idle')`, and functions as `(event, animation) { … }`.

- A track names a property as a script writes it after the node: `position`, `scale.x`, `sprite.tint`,
  `follower.progress`, or a field of the script such as `health`. `node` names another node, by its name
  or its place as in `Body/Arm`. What is below the node with the timeline comes first, then what is
  around it, so several copies of a prefab each move their own parts.
- Between keys, numbers, pairs `[x, y]` and colors change evenly, or as the `ease` of the first key says.
  `hold` waits, and texts, `true` and `false` always do.
- Rotations are plain numbers. From 0 to 4π is two full turns.
- With `fade`, an animation begins by going over from how everything is now, in as many seconds, so that a
  character doesn't jump from walking to standing: `this.timeline.play('idle', { fade: 0.2 })`. Rotations
  go the shorter way. What only the animations before it have changed goes back to how it was, unless a
  script has changed it since. `timeline.fade` is for all animations, and is 0 at first.
- An animation leaves everything as it is at its end, so an opened door stays open. `stop()` goes back
  to the start.
- Bodies that aren't static are moved by their velocity, so a lift carries and a press pushes. Starting
  an animation and setting `time` put them there at once.

A script can also make animations. This is where the languages look different:

    // TypeScript and JavaScript
    this.timeline.define('fade', {
      tracks: [{ property: 'opacity', keys: [{ time: 0, value: 1 }, { time: 0.5, value: 0, ease: 'quadIn' }] }],
    });

    # CoffeeScript
    @timeline.define 'fade',
      tracks: [
        property: 'opacity'
        keys: [{ time: 0, value: 1 }, { time: 0.5, value: 0, ease: 'quadIn' }]
      ]

    // Dart
    timeline.define('fade', tracks: [
      TimelineTrack(property: 'opacity', keys: [TimelineKey(time: 0, value: 1), TimelineKey(time: 0.5, value: 0, ease: .quadIn)]),
    ]);

TypeScript and Dart find a wrong `ease` or a missing `time` while you type. In JavaScript and CoffeeScript `define`
throws an error that names the key. In all of them, a misspelled property shows up in the console when the
animation is played.

A node can have values of its own in its scene or prefab file, called `properties`. The inspector shows
them as "Values", and scripts read and change them. They are the same in all languages, and a map in Dart:

    // TypeScript and JavaScript
    const { speed = 2, loot } = this.properties;
    other.properties.isOpen = true;

    # CoffeeScript
    { speed = 2, loot } = @properties
    other.properties.isOpen = true

    // Dart
    final double speed = properties['speed'] ?? 2;
    final String? loot = properties['loot'];
    other.properties['isOpen'] = true;

`exposed` fields are for what a script needs, with a kind and a range, and TypeScript and Dart know their types.
`properties` are for what a level says about its nodes, whatever script they have. TypeScript takes them
as `any` and Dart as `dynamic`, so no language finds a misspelled name there: it is `undefined`, and `null` in Dart.

### Finding a way

An `agent` walks its node somewhere, around what is in the way. It needs a map. There are three kinds, and all of
them answer the same questions, so an `agent.map` can be any of them:

| Map | Good for | Made with |
|---|---|---|
| `NavMesh` | Rooms and open ground with walls of any shape. Ways are straight in every direction. | The part `navmesh`. The editor bakes it. |
| `NavGrid` | Tile maps, and games in which characters go from cell to cell | `Navigation.createGrid`, `Navigation.fromTilemap` |
| `NavPoints` | Your own points and lines, such as doors, streets, ladders and ledges to jump from | `Navigation.createPoints` |

An `agent` without a map takes the navigation mesh that it stands on, so with a mesh in the scene nothing has to be set up:

    const arrived = await this.agent.goTo(x, y)      // false if there is no way
    this.agent.chase(this.scene.find('Player'))      // or "Chases" in the inspector, without a script
    this.scene.find('Ground').navmesh.findPath(x, y, toX, toY)

There are four ways to look, each with an algorithm of its own:

- `findPath` finds the shortest way from one place to another, with A*. A mesh pulls it straight around the corners, and so does
  a grid with `smooth`.
- `routesTo` works out the ways from everywhere to one place at once, with Dijkstra's algorithm. A crowd that goes to the
  same place shares the result, so each character more costs little. `routes.goals = [player.position]` moves the goal, and
  `routes.distanceFrom(x, y)` says how long the way is.
- `grid.canSee` says whether nothing is between two places, and `grid.lineOfCells` gives the cells between them, both along
  Bresenham's line. For exact lines past walls of any shape there is `Physics.raycast`.
- `nearest` and `randomPlace` of a mesh give places that can be walked on, for a click on a wall or for someone who wanders about.

A crowd that follows this node, in each language:

    // TypeScript
    private routes!: RouteMap;
    override onReady() {
      this.routes = this.scene.find('Ground')!.navmesh.routesTo(0, 0);
      for (const node of this.scene.findAll({ tag: 'enemy' })) node.agent.follow(this.routes);
      this.every(0.25, () => { this.routes.goals = [this.position]; });
    }

    // JavaScript
    onReady() {
      this.routes = this.scene.find('Ground').navmesh.routesTo(0, 0);
      for (const node of this.scene.findAll({ tag: 'enemy' })) node.agent.follow(this.routes);
      this.every(0.25, () => { this.routes.goals = [this.position]; });
    }

    # CoffeeScript
    onReady: ->
      @routes = @scene.find('Ground').navmesh.routesTo 0, 0
      node.agent.follow @routes for node in @scene.findAll tag: 'enemy'
      @every 0.25, => @routes.goals = [@position]

    // Dart
    late final RouteMap routes;

    @override
    void onReady() {
      routes = scene.find<Node2D>('Ground')!.navmesh.routesTo(0, 0);
      for (final node in scene.findAll<Node2D>(tag: 'enemy')) node.agent.follow(routes);
      every(0.25, () => routes.goals = [position]);
    }

The calls and what they do are the same in all languages. Only TypeScript and Dart ask for `!` after `find`, which could return null, and have
the types `NavMap`, `NavMesh`, `NavGrid`, `NavPoints` and `RouteMap` for fields and parameters. They are types and not classes, so
none of the languages can write `new NavGrid()`. Names of points can be words or numbers in all of them, and `1` and `'1'` are different points.

Good to know:

- A mesh leaves out static bodies and solid tiles. Triggers, one-way platforms and everything that moves aren't in the way.
- It doesn't notice when a wall is moved, added or destroyed while the game runs. Call `navmesh.bake()` after that: everyone who is on
  the way looks again. In the editor, a mesh turns yellow when its walls have changed, and Play bakes it again by itself.
- `clearance` keeps ways away from walls. Half the width of the character is right. For characters of very different sizes, use a mesh for each size.
- Agents don't walk around each other. With bodies they push each other aside.
- `Debug.showNavigation = true` shows meshes and the ways that everyone is going, as "Ways" in the editor does while the game plays.

### What comes from Aseprite and LDtk

The editor turns their files into Triangle's own when they are dropped into it. So there are no calls for
them, and scripts do the same as with things that were made in the editor.

From Aseprite, each tag is an animation of the `Animator`, and each slice is a part of the picture:

    this.animator.play('walk')
    this.sprite.frame = 'shield'

A slice can bring its own `edges` and `anchor`, which a sprite uses unless its scene says otherwise. The
`anchor` of a whole image, and whether it is drawn smoothly or with sharp pixels, are in the same `.sheet`
file. The Assets sheet of the editor sets them under "Import settings".

From LDtk, each level is a prefab with a node for each layer, and each entity is a node:

- It is tagged with its name and tags in LDtk: `this.scene.findAll({ tag: 'Chest' })`.
- Its fields are in `properties`. A point is `{ x, y }` in meters, in the same place as the positions of the
  nodes around it. A reference to another entity is its place in the scene, for `find`. A color is a text such as `#FF8800`, for
  `Color.parse`. A field without a value is left out. An entity that can be resized also has `width` and `height`, in meters.
- If the project has a prefab with the name of the entity, such as `Chest.prefab`, it is used for all of
  them, with its script. The script then finds the fields in `this.properties`.
- A level has its own fields in the `properties` of its node.
- The values of an IntGrid layer are the tiles of the layer's tilemap. What is seen is in a node below it, called
  `Tiles`. `get(cellX, cellY)?.properties` has the `value` and the `name` from LDtk.

For example, a door that leads to another one:

    // TypeScript and JavaScript
    const exit = this.scene.find(this.properties.leadsTo);
    if (this.scene.find('Cave/Walls').tilemap.get(4, 2)?.properties.name === 'water') this.swim();

    # CoffeeScript
    exit = @scene.find @properties.leadsTo
    @swim() if @scene.find('Cave/Walls').tilemap.get(4, 2)?.properties.name is 'water'

In TypeScript, `find` can return null, so the second line needs a `!` after `find('Cave/Walls')`.

### Characters made of separate pictures

A character is a node with a node for each part. An arm is below the body, a hand is below the arm, and
each turns around its own place, which is its joint. `drawsAsOne` on the character keeps its parts together
when they are drawn: it is sorted among the others as one, by its `z` or its height, and the `z` of its
parts only counts among them. In the editor, the Bones tool makes one: it attaches pictures to each other,
moves their joints and poses them. A script turns a part like any node. TypeScript and Dart want to be told with
`!` that the part is there:

    // TypeScript
    this.find('Body/Arm')!.rotation = 0.5;
    // JavaScript
    this.find('Body/Arm').rotation = 0.5;
    # CoffeeScript
    @find('Body/Arm').rotation = 0.5
    // Dart, where only `find<Node2D>` has the parts of a node, such as its `body`
    find('Body/Arm')!.rotation = 0.5;

For a character that goes limp, give its parts bodies whose `enabled` is false, and hold them together with
`Physics.join`. A body that is out of the world is carried along by the node above it, so animations
play as if there were none. With `enabled = true` physics takes over from there. This and `fade` are the
same in all languages.

### Joints of a scene

What is held together when a scene starts has its joints in the scene file, at the body of one of the two nodes, and the
Physics sheet makes them. They are what `Physics.join` takes, with the name of a node for `b`, which is looked for as `find` does.
Without `b` the world holds the node, and `anchorB` and `target` are meters from where the node starts.

### Regions of a sound

A region is a part of a sound with a name, such as the chorus of a song. The Audio sheet marks it: drag over the sound wave, or in the
lane above it. A sound can have any number of regions, and they can overlap. Scripts play one by its name, go from
one to another, and hear when the sound comes to one that has an event.

    // TypeScript
    export default class Music extends Node2D {
      private music!: Voice;

      override onReady() {
        this.music = this.own(Audio.play('theme.ogg', { region: 'calm', loop: true }));
        this.own(Events.on('drums', ({ entered }) => { this.find('Lights')!.visible = entered; }));
      }

      fight() {
        this.music.goTo('fight', { when: 'bar' });
      }

      win() {
        this.music.goTo('fanfare', { when: 'end', loop: false });
      }
    }

    // JavaScript: the same, without `private`, `override`, `!` and the types
    music = null;

    # CoffeeScript
    #** Plays the music of the level, and lights it.
    export default class Music extends Node2D
      onReady: ->
        @music = @own Audio.play 'theme.ogg', region: 'calm', loop: true
        @own Events.on 'drums', ({ entered }) => @find('Lights').visible = entered

      #** From the next bar on.
      fight: -> @music.goTo 'fight', when: 'bar'

      win: -> @music.goTo 'fanfare', when: 'end', loop: false

    // Dart
    class Music extends Node2D {
      late final Voice music;

      @override
      void onReady() {
        music = own(Audio.play('theme.ogg', region: 'calm', loop: true));
        own(Events.on('drums', (event) => find('Lights')!.visible = event['entered']));
      }

      void fight() => music.goTo('fight', when: .bar);

      void win() => music.goTo('fanfare', when: .end, loop: false);
    }

- **Playing.** `region` is an option of `Audio.play`, `playMusic` and `playSynced`, and of an audio emitter, where the
  inspector lists the regions of its clip. `loop` then repeats just the region. A part without a name works as well:
  `region: { from: 2, to: 3.5 }`, in seconds.
- **Going on.** `goTo` changes from one region to another without a gap: `now`, on the next `beat` or `bar`, or at the `end` of
  the region that plays. Beats and bars need a tempo in the Audio sheet. `loop` stays as it was, unless the call says otherwise.
- **Events.** The Audio sheet gives a region its event. It is sent through `Events` when the player hears the sound come into the region,
  with `entered: true`, and with `entered: false` when it leaves it. `region`, `clip` and `sound` say which it was. A
  sound also leaves its regions when it ends or is stopped, but not each time that it repeats in one. Several regions can have the same event.
- **Repeating.** A region repeats on the exact sample. If its end doesn't fit its start, that is heard as a click or a pause.
  The Audio sheet says so and offers another end.
- Trimming a sound in the editor moves its regions along. A file that is exchanged for another keeps them where they were.
- `sound.region` is the name of the region that is heard, or null.

What differs between the languages: in TypeScript, JavaScript and CoffeeScript the event is an object that can be taken apart, `({ region, entered })`.
In Dart it is a map: `event['region']`, `event['entered']`, and `event['sound'] as Voice`, or `as Song` for `playSynced`. A part
without a name is `RegionSpan(from: 2, to: 3.5)` there, and the places to go on are `RegionStart.bar`, or `.bar` for short.

### Games to a rhythm

`Audio.playSynced` plays several clips as one song. They wait for each other to load, start on the same sample, and
pause, repeat and change their speed together, so they can't drift apart. Each track can still be silenced or faded
alone, such as the voice after a miss. The song's `time` and `beat` are what the player hears in this frame. They follow
the sound and not the frames, so notes that are placed by them stay with the music, however uneven the frames are.

    // TypeScript
    export default class Stage extends Node2D {
      private song!: Song;

      override onReady() {
        this.song = this.own(Audio.playSynced(['band.ogg', { clip: 'voice.ogg', name: 'voice' }], { delay: 2 }));
        this.own(this.song.onBeat((beat) => this.nod(beat)));
        this.song.playAt(this.song.beatToTime(16), 'cheer.wav');
      }

      override onUpdate() {
        this.find('Note')!.position.y = (this.song.beatToTime(8) - this.song.time) * 10;
        for (const press of Input.events('left', 'right')) {
          if (!press.down) continue;
          const late = this.song.timeOf(press) - this.song.beatToTime(8);
          this.song.track('voice').muted = Math.abs(late) > 0.1;
          Debug.log(`${Math.round(late * 1000)} ms`);
        }
      }

      nod(beat: number) {
        this.rotation = beat % 2 === 0 ? 0.1 : -0.1;
        this.tween(this, { rotation: 0 }, { duration: 0.2 });
      }
    }

    // JavaScript: the same, without `private`, `override`, `!` and the types
    song = null;

    # CoffeeScript
    export default class Stage extends Node2D
      onReady: ->
        @song = @own Audio.playSynced ['band.ogg', { clip: 'voice.ogg', name: 'voice' }], delay: 2
        @own @song.onBeat (beat) => @nod beat
        @song.playAt @song.beatToTime(16), 'cheer.wav'

      onUpdate: ->
        @find('Note').position.y = (@song.beatToTime(8) - @song.time) * 10
        for press in Input.events 'left', 'right' when press.down
          late = @song.timeOf(press) - @song.beatToTime 8
          @song.track('voice').muted = Math.abs(late) > 0.1
          Debug.log "#{Math.round late * 1000} ms"

      nod: (beat) ->
        @rotation = if beat % 2 is 0 then 0.1 else -0.1
        @tween this, { rotation: 0 }, { duration: 0.2 }

    // Dart
    class Stage extends Node2D {
      late final Song song;

      @override
      void onReady() {
        song = own(Audio.playSynced(['band.ogg', SyncedTrackDef(clip: 'voice.ogg', name: 'voice')], delay: 2));
        own(song.onBeat(nod));
        song.playAt(song.beatToTime(16), 'cheer.wav');
      }

      @override
      void onUpdate(double dt) {
        find<Node2D>('Note')!.position.y = (song.beatToTime(8) - song.time) * 10;
        for (final press in Input.events('left', 'right')) {
          if (!press.down) continue;
          final late = song.timeOf(press) - song.beatToTime(8);
          song.track('voice').muted = late.abs() > 0.1;
          Debug.log('${(late * 1000).round()} ms');
        }
      }

      void nod(double beat) {
        rotation = beat % 2 == 0 ? 0.1 : -0.1;
        tween(this, {'rotation': 0}, duration: 0.2);
      }
    }

The calls are the same in all languages. Only TypeScript and Dart have types to write.

- **Tempo.** The Audio sheet has the beats per minute of a clip, the first beat, and where the tempo changes. The song takes
  them from its first clip that has some, or from `tempo` in the options. Beats and bars count from 0, and below 0 before
  the first one: with `delay`, `onBeat` counts in with -4, -3, -2, -1.
- **Presses.** `Input.events` has every press since the last frame with the moment in which the player did it, and `song.timeOf`
  says what they heard then. `Input.pressed` only knows the frame, which is up to 17 ms late at 60 frames a second. A gamepad
  has no events in browsers. It is read every 4 ms once a script uses `Input.events`.
- **Sounds.** `song.playAt` starts a sound on the exact sample. Ask for it 0.1 seconds ahead or more. It plays once. If its place
  is over already, it waits until the song comes by again. `when` in `Audio.play` does the same for a time of `Audio.time`.
- **Late sound.** The song counts with the delay that the browser tells of. Wireless headphones can have more, which nobody
  tells the browser. `Audio.offset` is for that, and is remembered. "New timing test" in the File menu adds a scene in
  which the player taps along with a metronome, which sets it.
- **Pause.** `song.paused = true` pauses all tracks. `Game.pause()` doesn't, as with other music. `Audio.pauseAll('Music')`
  pauses a song if one of its tracks is on that bus.
- `speed` changes the pitch too, and goes from 0.1 to 8. A shorter track that repeats waits for the longest one.
- A song that has ended or was stopped is over. Play it again with `Audio.playSynced`. It isn't in `Audio.playing`, and
  `maxVoices` doesn't count it.
- An extra limiter on one bus makes that bus 0.7 ms later than the others. The one at the end of the mixer is counted in.
- OGG and WAV fit best. MP3 files can begin with a short silence that not every browser cuts off.

The template "Rhythm" is a small game with all of this.

### The user interface

A button, a label or a slider is a node of its own, beside the nodes of the world. Each kind has only the
settings that fit it. A row, column, grid, panel or scroll area holds the elements below it.

| Class | What it is |
|---|---|
| `Label`, `Picture`, `Panel` | Words, an image, and a box with a color or an image |
| `Button`, `Toggle`, `Slider`, `TextInput` | What the player clicks, switches, drags and types in |
| `ProgressBar` | A number as a bar |
| `Row`, `Column`, `Grid` | Put the elements below them side by side, one under the other, or both |
| `ScrollArea` | Shows a part of what is below it |

A script extends the class of its node, and has its properties as its own. `onClick`, `onChange` and
`onSubmit` are methods to write there. Another script listens with `clicked`, `changed` and `submitted`:

    // TypeScript
    export default class Volume extends Slider {
      override onChange() {
        Audio.master.volume = this.value;
        this.scene.find<Label>('Percent')!.text = `${Math.round(this.value * 100)} %`;
      }
    }
    this.scene.find<Button>('Start')!.clicked.on(() => Scenes.load('scenes/level_01.scene'));

    // JavaScript
    export default class Volume extends Slider {
      onChange() {
        Audio.master.volume = this.value;
        this.scene.find('Percent').text = `${Math.round(this.value * 100)} %`;
      }
    }
    this.scene.find('Start').clicked.on(() => Scenes.load('scenes/level_01.scene'));

    # CoffeeScript
    export default class Volume extends Slider
      onChange: ->
        Audio.master.volume = @value
        @scene.find('Percent').text = "#{Math.round @value * 100} %"
    @scene.find('Start').clicked.on -> Scenes.load 'scenes/level_01.scene'

    // Dart
    class Volume extends Slider {
      @override
      void onChange() {
        Audio.master.volume = value;
        scene.find<Label>('Percent')!.text = '${(value * 100).round()} %';
      }
    }
    scene.find<Button>('Start')!.clicked.on((_) => Scenes.load('scenes/level_01.scene'));

What is different: TypeScript and Dart can be told with `<Label>` what `find` returns, and want a `!` for
"it is there". In TypeScript in the editor `<Label>` can be left out, because the editor knows the elements of the
project's scenes by name, and completes `text` and `clicked` there, in JavaScript and in CoffeeScript. In Dart, `find` without it
returns what every node has. It knows nodes with a script in
the same way, so `find('Player')` has the fields and methods of `scripts/player.js`. For an element that a
script has made, JavaScript and CoffeeScript can say it in a comment, but don't have to:

    // JavaScript
    /** @type {Label} */
    const score = this.scene.find('Score');

    # CoffeeScript
    ###* @type {Label} ###
    score = @scene.find 'Score'

- `new Button()` makes one, and `add` puts it in the scene: `this.add(new Label('Score')).text = '0'`.
- Settings can be fields of the class: `text = 'Start'`, or `text: 'Start'` in CoffeeScript. In Dart they are set in the
  constructor: `Start() { text = 'Start'; }`.
  What the scene says replaces them.
- `position`, `sprite`, `body` and the other parts are for the world. An element has `x`, `y`, `width` and
  `height` in pixels, and of the parts only a `timeline`.
- What is in the world isn't seen below an element. An element below a node of the world is on the screen all the same.
- `enabled = false` makes an element gray, and it ignores clicks. Its script goes on, unlike that of a `Node2D`.
  `visible = false` hides it.

In scene and prefab files, `type` says what a node is, and the settings have the names of the properties:

    { "name": "Start", "type": "Button", "anchor": "center", "width": 200, "text": "Start" }

## Names without an import

The build gives a script what it uses of Incline, as if the script had imported it. So these names aren't on
`window`, and nothing changes for the page around the game. The rules are the same in all languages:

- What a script makes or imports itself wins: a class called `Label`, a parameter called `Input`, or
  `import { Audio } from './audio.js'`.
- `Audio` and `Navigation` are names of the browser, too. Scripts get those of Incline, and `window.Audio` is the
  browser's (in Dart that of `package:web`, which scripts don't have). A library that is copied into the project and uses the browser's `Audio` needs that change, or can be
  imported from an `https://` address, where nothing is added.
- Other scripts of the project and modules from an `https://` address are imported by hand, as always.
- `import { Node2D } from 'incline'` still works, but isn't needed. In Dart that is `import 'package:incline/incline.dart';`. The console then says once for each script:
  "Engine classes are already imported, so this is ignored." It is no error and no warning.
- An import that gives a new name does have a use, so nothing is said about it: `import { Audio as Sound } from
  'incline'`, or `import * as incline from 'incline'`. In Dart, `as`, `show` and `hide` do that.
- Types such as `RouteMap` are there as well: in TypeScript and Dart, and in the comments of the other two languages.

Programs outside of Triangle, such as `tsc` or another code editor, don't know about this. For them, scripts can go on
importing Incline.

## Comments that describe

A comment that begins with `**` describes what is right below it: a field, a method, a function, a class or a variable.
The script editor shows it where the name is used and offered, also in a script in another language. For a field
that the inspector shows, it is the tooltip there, unless the field has a `tooltip` of its own.

    // TypeScript and JavaScript
    /** Speed in meters per second. */
    @expose speed = 5;

    # CoffeeScript
    @exposed: ['speed']
    #** Speed in meters per second.
    speed: 5

    ###**
    Hurts the player.
    @param {number} amount How much.
    ###
    hurt: (amount) -> @health -= amount

    // Dart
    /// Speed in meters per second.
    @expose double speed = 5;

    /** Hurts the player by [amount]. */
    void hurt(int amount) => health -= amount;

The differences are only in how a comment is written. CoffeeScript has `#**` for a line, also for several below each
other, and `###**` to `###` for longer texts. Its usual `###*` means the same. Dart has `///` for a line, and `/**` to `*/` as well. Tags such as
`@param` work in all but Dart, where `[amount]` in the text leads to what has that name. In JavaScript and CoffeeScript, `@param` and `@type` also say what something is, which TypeScript writes in
the code. The comments never change how a script runs.

## What the script editor marks

A red mark is an error: the script can't run, or stops there. A yellow one is a warning: it runs, but probably doesn't do
what it should. Where a name was only misspelled, both name the one that was probably meant, and one click on
"Change to …" puts it in, in the list of problems or at the mark.

| | TypeScript and Dart | JavaScript and CoffeeScript |
|---|---|---|
| Broken grammar, calling something that isn't there, `Rando.pick(…)` | error | error |
| A name that isn't there, such as `Input.down('jmp')` or `this.sprite.blend = 'ad'` | error | warning |
| A type that doesn't fit, such as `this.position.x = 'a'` or `Random.range(1, 'two')` | error | warning |
| Reading something that isn't there, such as `this.wort` | error | warning, and an error if the script stops because of it, as in `this.wort.toFixed()` |
| A name that could be anything, such as `Input.down(this.name)` | error | warning |
| A file or node that isn't in the project but is nearly called like another, a missing sound or picture | warning | warning |
| A method or field that nothing uses and that is nearly called like one of Incline, such as `onReday() {}` | warning | warning |
| What JavaScript does without harm: `Input.down('right') - Input.down('left')`, `label.text = 5`, a list with different things in it, a node that gets a field of its own | error | no mark |

Names of actions, layers, blend modes and the like can also come from somewhere else in the script. The editor follows
variables, fields, lists, objects, loops and functions to the names in them, in all but Dart. So these have no
mark, and with `'rigth'` in place of `'right'` they do:

    // TypeScript and JavaScript
    const KEYS = ['left', 'right'];
    if (Input.down(KEYS[this.lane])) this.jump();

    # CoffeeScript
    KEYS = ['left', 'right']
    @jump() if Input.down KEYS[@lane]

What is different: in TypeScript, a type that is written, as in `key: string`, counts more than the names in it, so
`Input.down(this.key)` is an error there. Write no type, or `key: ButtonName`. In the other two languages a type in a
comment is only for the editor, so a mistake in it is a warning.

Dart has errors of its own, from its own compiler. Names that stand in quotes, such as those of actions, nodes and layers, are any text
for it, so it has no mark for `Input.down('rigth')`. Names of a fixed list have no quotes, and are checked: `sprite.blend = .add`.

The marks never stop the game from starting. Only a script with broken grammar can't be built, and one in Dart with any error.

## The shape of the picture

The project settings say what a game does on a screen of another shape than its resolution:

- **Forced** keeps the shape, with black edges. `Display.width` and `height` are always those of the resolution.
- **Adaptive** takes the shape of the screen, and shows about the same amount of the world on each. A wider
  screen sees more at the sides and less above and below. No edge loses more than the crop limit. Past it
  there are black edges, or with "Extend" more of the world.

Where the game gets fewer pixels than its resolution has, as in a small window, it is drawn in its resolution and then made
smaller. So lines that are one pixel thick get fainter, but none is lost.

With Adaptive, `Display.width`, `Display.height` and `camera.view` depend on the player's screen, and change with
the window or when a phone is turned. They are known in `onReady` already. Elements of the user interface
hold on to the edges by themselves. A script that counts on the size asks for it when it needs it, or listens:

    // TypeScript and JavaScript: a panel that covers half of the picture
    export default class Side extends Panel {
      onReady() {
        this.own(Display.onResize(() => this.fit()));
        this.fit();
      }
      fit() {
        this.width = Display.width / 2;
      }
    }

    # CoffeeScript
    export default class Side extends Panel
      onReady: ->
        @own Display.onResize => @fit()
        @fit()
      fit: ->
        @width = Display.width / 2

    // Dart
    class Side extends Panel {
      @override
      void onReady() {
        own(Display.onResize(fit));
        fit();
      }

      void fit() => width = Display.width / 2;
    }

The calls are the same in all languages. CoffeeScript needs the fat arrow `=>`, or the listener doesn't know
`@fit`. In TypeScript `override` can stand before `onReady`. Scripts can't change the project's settings.

### Pixel art

"Pixel art" in the project settings is one switch with three parts. Each can also be set by itself:

| Part | In `project.triangle` | What it does |
|---|---|---|
| Texture filter: nearest | `rendering.textureFilter` | Pixels stay sharp. This is the usual setting. |
| Whole pixels | `rendering.snapToPixels` | Everything is drawn on a grid of the game's pixels: nodes, cameras, particles, bitmap fonts and the interface. |
| Whole numbers | `display.wholeScale` | Each pixel of the game is 1, 2, 3 or more pixels of the screen. With Forced, the rest is black. With Adaptive it shows more of the world, as far as the crop limit allows. |

The switch itself is `rendering.pixelArt`. It goes with a small resolution, such as 320 × 180.

Only what is drawn is on the grid. `position`, `body.velocity`, `camera.view` and the like are as exact as always, so
scripts and physics don't change. A script never has to round a position:

    // TypeScript and JavaScript
    this.position.x += 0.3 * dt;

    # CoffeeScript
    @position.x += 0.3 * dt

Things that are turned, or scaled by a number that isn't whole, still have their place on the grid, but their pixels
lie across it. The same holds for a camera whose `zoom` isn't whole. Light and trails are not on the grid.

## Cameras that draw on textures

A camera can draw on a texture instead of the screen: a small map, the screen of a security camera, a mirror. In the
inspector it is "Draws on: A texture". In a scene file it is

    { "name": "MapCamera", "camera": { "zoom": 0.125, "layers": ["Walls", "Map"], "texture": { "name": "Map", "width": 80, "height": 48, "fps": 15 } } }

Everything that shows an image can show it, under the name `camera:Map`: sprites, `Picture` and backgrounds in the user
interface, particles, and textures of shaders. `width` and `height` are pixels. At zoom 1, the texture shows as many
meters as `pixelsPerMeter` makes of them. `fps` says how often it is drawn, by default as often as the game, and with 0
only once. `transparent` leaves out the background color. `layers` says what the camera sees. What is on no layer is
only seen by cameras that show all. To keep the signs of a map out of the game, the main camera needs its `layers` too.

A camera draws only while something in the picture shows its texture, so one that nobody looks at costs nothing.
Cameras can see each other's textures, and their own. Where that goes in a circle, one of them shows the picture of the
frame before, so it always ends. The user interface is not on these textures. The texture is empty until it is
drawn for the first time.

    // TypeScript and JavaScript: switches a monitor to another camera
    export default class Monitor extends Node2D {
      onUpdate() {
        if (Input.pressed('switch')) this.sprite.texture = Assets.texture('camera:Garden');
      }
    }

    # CoffeeScript
    export default class Monitor extends Node2D
      onUpdate: ->
        @sprite.texture = Assets.texture 'camera:Garden' if Input.pressed 'switch'

A script can make one without a scene file, and draw it when it wants to:

    // TypeScript and JavaScript
    const { camera } = this.scene.find('Eye');
    camera.texture = Graphics.createCameraTexture(160, 90);
    camera.textureFps = 0;
    this.sprite.texture = camera.texture;
    // Later, for a new picture:
    camera.refreshTexture();

    # CoffeeScript
    { camera } = @scene.find 'Eye'
    camera.texture = Graphics.createCameraTexture 160, 90
    camera.textureFps = 0
    @sprite.texture = camera.texture
    camera.refreshTexture()

    // Dart
    final camera = scene.find<Node2D>('Eye')!.camera;
    camera.texture = Graphics.createCameraTexture(160, 90);
    camera.textureFps = 0;
    sprite.texture = camera.texture!;
    camera.refreshTexture();

The calls are the same in all languages. In TypeScript and Dart, `find` can be null, so it needs a `!` behind it. The script
editor offers the names of the textures in the scenes.

## Shaders in GLSL

A project whose graphics are "WebGL2 only" can have shaders that are written in GLSL by hand: new ones, whose files
end in `.glsl`, or the GLSL that the editor made from a graph or from WGSL, with "Edit the GLSL". Scripts use both like
any other shader. One that began as `glow.wgsl` keeps that name for them. "Back to the graph" goes on with the graph, and
archives the GLSL. A shader that was written as text from the start has no graph.

    // shaders/glow.glsl
    uniform float strength; // = 0.5 [0, 1]
    uniform vec3 tint; // = #FFD24A
    uniform sampler2D ramp;

    vec4 apply(vec4 color, vec2 uv) {
      return vec4(mix(color.rgb, texture(ramp, uv).rgb * tint, strength), color.a);
    }

    # in a script
    @effects.add new ShaderEffect 'shaders/glow.glsl', { strength: 1, ramp: Assets.texture 'ramp.png' }

- There is no `main`. `apply` gets the color of a pixel and returns its new one, and `picture(uv)` and `pictureSize()` do
  the same as in WGSL.
- The settings are uniforms: `float`, `vec2`, `vec3`, `vec4` or `sampler2D`, each by itself, without blocks or arrays. The
  comment after one gives its usual value and its range. One called `time` counts the seconds.
- When the project is switched to "Automatic" or "WebGPU only", the editor translates each of them to WGSL. If that
  works, WebGL2 goes on with what you wrote, and WebGPU gets the translation. If not, the file is archived: it gets
  `.archived` after its name, and the GLSL that is made from its WGSL takes its place. A shader that is only GLSL then
  leaves the picture as it is, with the same settings, so that scripts go on. The editor lists all of that before it
  switches, with the lines that WebGPU can't run, and brings the archived files back when the project is for WebGL2 only again.
- WebGPU can't run a function that takes a `sampler2D`: use the texture by its name in the function. `isnan`, `isinf`
  and `outerProduct` don't work there either.

This is the same in all four languages.

## Rules that hold everywhere

- The world is in meters, x to the right and y down. Angles are radians, clockwise. Time is in
  seconds. Colors are `0xRRGGBB`. Only images, the screen and the user interface use pixels.
- `onReady`, `onUpdate`, `onClick` and the like on a script are methods to write. `thing.onX(listener)` on
  anything else adds a listener and returns a function that removes it.
- `this.own(…)` ends a listener, tween or voice together with the node.
- `z` is the draw order, "Draw order" in the inspector: higher is drawn later, so in front. It is a whole number from
  -32768 to 32767. Any other number is rounded and stops at these limits, also from a tween or a timeline, so
  `this.z += 0.4` changes nothing. The sum of a node with those above it and its layer has no limit.
- Hooks can wait for something, but the game doesn't wait for them. See [Hooks that wait](#hooks-that-wait).
- `find` returns null if there is nothing. A part such as `this.sprite` throws if it is missing,
  and `this.has('sprite')` checks.
- Calls take x and y as two numbers. Options take `{ x, y }` or `[x, y]`.
- Scripts never see objects of PixiJS, zvuk or Box2D, so each of them can be replaced.
- Shaders are files, written once in WGSL. The editor makes the GLSL, so it can't be done while the
  game runs. A project for WebGL2 only can have shaders in GLSL too, see "Shaders in GLSL".
- Incline is there without an import. Scripts can import other scripts of the project, its `.json` files, and modules
  from an `https://` address. They can't import npm packages by name.

### Hooks that wait

Each hook can be `async` and use `await`. The game goes on in the meantime:

- `onUpdate`, `onContact` and the others are called while `onReady` still waits. If they need what it
  waits for, they have to check that it is there.
- The nodes above don't wait either: their `onReady` runs right after the first `await` of this one, in the same frame.
- What a scene uses is loaded before `onReady`, also the prefabs, images, sounds, fonts and shaders in exposed fields.
  `await Assets.load(…)` is only for files that a script picks by itself.
- `await this.wait(1)` and `await this.nextFrame()` end with the node: if it is destroyed, the code after them
  never runs. After any other `await`, such as that of `Assets.load`, look at `this.alive`.
- An error after an `await` is reported like any other, with the script, the hook and the line. That needs the
  promise: an `async` method that a hook calls without `await` or `return` is on its own. The console of the editor shows its error with
  the line, but not from which node it came.

      // TypeScript. JavaScript is the same without `private`, `override` and the types
      export default class Boss extends Node2D {
        private isReady = false;

        override async onReady() {
          await Assets.load('music/boss.ogg');
          if (!this.alive) return;
          this.own(Audio.play('music/boss.ogg', { loop: true }));
          this.isReady = true;
        }

        override onUpdate(dt: number) {
          if (this.isReady) this.rotation += dt;
        }
      }

      # CoffeeScript has no word for it: `await` in a method is enough
      export default class Boss extends Node2D
        #** Whether the music is loaded.
        isReady: false

        onReady: ->
          await Assets.load 'music/boss.ogg'
          return unless @alive
          @own Audio.play 'music/boss.ogg', loop: true
          @isReady = true

        onUpdate: (dt) -> @rotation += dt if @isReady

      // Dart: the method returns a Future, and `async` stands behind its ()
      class Boss extends Node2D {
        bool isReady = false;

        @override
        Future<void> onReady() async {
          await Assets.load(['music/boss.ogg']);
          if (!alive) return;
          own(Audio.play('music/boss.ogg', loop: true));
          isReady = true;
        }

        @override
        void onUpdate(double dt) {
          if (isReady) rotation += dt;
        }
      }

## The four languages

A game can mix TypeScript (`.ts`), JavaScript (`.js`), CoffeeScript (`.coffee`) and Dart (`.dart`), and a script can
import or extend one in another language. All of them run as JavaScript, with the
same calls. `games/four-languages` is a small game with a script in each.

Dart is the one that differs most, so it has [a part of its own](#dart). What is different between the other three:

| | TypeScript | JavaScript | CoffeeScript |
|---|---|---|---|
| Fields for the inspector | `@expose speed = 5`, or `static exposed` | the same | `@exposed: ['speed']` and `speed: 5`. It has no decorators. |
| Settings of such a field | `@expose({ min: 0, max: 9 }) speed = 5` | the same | `@exposed: { speed: { min: 0, max: 9 } }` |
| A field for a node | `@expose({ type: 'node' }) target: Node2D \| null = null` | `@expose({ type: 'node' }) target = null` | `@exposed: { target: { type: 'node' } }` and `target: null` |
| Changing what every node has, such as `visible` or `z`, in the class body | `visible = false` | the same | `visible: false` |
| Saying what `find` returns | `find<Label>('Coins')` | With `/** @type {Label} */` before the variable, if you like | With `###* @type {Label} ###` before the variable, if you like |
| Private fields, `#hits` | yes | yes | No: `#` starts a comment. |
| `get` and `set` in a class | yes | yes | No. It can use those of the engine and of other scripts. |
| Types | Written in the script. Building only takes them out. | From comments (`/** @type … */`), if you like | From comments (`###* @type … ###`), if you like |
| What may be null, such as the result of `find` | The script editor wants a check or a `!` | It doesn't ask | It doesn't ask |
| Comments that describe what is below them | `/** … */` | the same | `#** …`, `###** … ###` or `###* … ###` |
| `await this.wait(1)` | in a method marked `async` | the same | In any method: `await @wait 1` |

The same in these three, though it may look otherwise:

- All names of Incline are there without an import.
- Messages with `Host`: what is sent goes through JSON in each of them, so a `Vec2` or a `Date` arrives as a
  plain object or a text. In CoffeeScript: `@own Host.on 'kick', ({x, y}) => @body.applyImpulse x, y`.
- Each node has its own lists and objects, also those that a CoffeeScript class body makes with
  `items: []`. CoffeeScript alone would share them between all nodes, so the engine copies them.
- `import Enemy from './enemy'` finds the file with any of the four endings.
- The inspector goes by the first value of a field and by `type` in its settings, not by a type that
  is written in TypeScript. `target: Node2D | null = null` shows nothing useful without
  `@expose({ type: 'node' })`.
- A field for a node holds the node itself, from `onReady` on: `this.target?.position.x`. The scene file has the name or the path
  (`"props": { "target": "House/Door" }`), and what is near is found first, so each instance of a prefab finds its own. A name that
  isn't there is an error when the scene starts. A field that starts with a text (`target = ''`) gets the name instead.
- A field for a color (`@expose({ type: 'color' }) tint = 0xffd342`) holds a number. The scene file can say `"#FFD342"` or the number.
- Building a game doesn't stop at type errors. The script editor finds them. In JavaScript and
  CoffeeScript it is less strict. See "What the script editor marks".
- The parameters of hooks need no types: the script editor knows that the `dt` of `onUpdate` is a number.

Good to know for CoffeeScript:

- Use `=>` for functions that you hand over, such as `@every 2, => @shoot()`, so that `@` is still
  the node in them.
- In a class body, `speed: 5` makes a field. `speed = 5` only makes a variable, which `@speed`
  doesn't find.
- Types go into comments that begin with stars, `###* … ###` or `#** …`. TypeScript reads them, so the script editor does too:

      ###* @type {Enemy | null} ###
      target: null

      #** @param {number} amount
      hurt: (amount) -> @health -= amount

- Write a space after `<`. CoffeeScript reads `a <b` as the start of an HTML tag (JSX), which scripts can't have in
  any language. The script editor and the build say so.
- The script editor does the same for all languages: colors, also for the names of Incline, completion, help, errors, fixes,
  renaming, finding uses and formatting. A script in CoffeeScript can only be formatted when it has no mistake in its
  grammar, because spaces mean something there. `tsc` can't read CoffeeScript, so outside the editor nothing checks it.

The same three lines in each language:

    // TypeScript and JavaScript
    export default class Coin extends Node2D {
      @expose({ min: 1 }) worth = 1;
      onReady() { this.body.onContact(() => Events.emit('coin', this.worth)); }
    }

    # CoffeeScript
    export default class Coin extends Node2D
      @exposed: { worth: { min: 1 } }
      worth: 1
      onReady: -> @body.onContact => Events.emit 'coin', @worth

    // Dart
    class Coin extends Node2D {
      @Expose(min: 1) int worth = 1;
      @override
      void onReady() => body.onContact((other, contact) => Events.emit('coin', worth));
    }

### Dart

Dart is checked and built by its own compiler, which only projects with a script in Dart load. The first of them downloads 40 MB from Dart's
server, once for each version of Dart. If that fails, "Try again" is in the message and in the Script sheet.

What is different from TypeScript:

| | TypeScript | Dart |
|---|---|---|
| The class of the script | `export default class Coin extends Node2D` | The first class for a node in the file that isn't `abstract` and whose name doesn't begin with `_`. There is no `export`. |
| Hooks | `onReady()`, or `override onReady()` | `@override void onReady()` |
| Fields for the inspector | `@expose speed = 5`, `@expose({ min: 0, max: 9 }) speed = 5` | `@expose double speed = 5;`, `@Expose(min: 0, max: 9) double speed = 5;` |
| A list to choose from | `@expose({ choices: ['calm', 'wild'] }) mood = 'calm'` | `enum Mood { calm, wild }` and `@expose Mood mood = .calm;` |
| A node that is chosen in the inspector | `@expose({ type: 'node' }) target: Node2D \| null = null` | `@expose Node2D? target;`. The type says it all, also `Label?` or a script's own class. `@Expose(type: .node) String?` gets the name. |
| A file that is chosen there | `@expose({ type: 'prefab' }) what: string \| null = null` | `@Expose(type: .prefab) String? what;` |
| Changing what every node has in the class | `visible = false` | In the constructor: `Coin() { visible = false; }`. A field of that name is an error. |
| Settings of a call | `Scenes.load('a.scene', { data: 1 })` | `Scenes.load('a.scene', data: 1)` |
| Names of a fixed list | `sprite.blend = 'add'`, `{ ease: 'backOut' }` | `sprite.blend = .add`, `ease: .backOut` |
| Points | `[1, 2]` or `{ x: 1, y: 2 }` | `Vec2(1, 2)`, or `(1, 2)` for a size, a range and the like. `+`, `-` and `*` work with `Vec2`. |
| `Math.sin(x)`, `Math.PI` | the same | `sin(x)`, `pi`, without an import |
| What is remembered between scenes | `Game.state.coins += 1` | `Game.state['coins'] += 1`, and `properties['speed']` |
| `tween(this, { rotation: 0 }, { duration: 1 })` | the same | `tween(this, {'rotation': 0}, duration: 1)` |
| Waiting | `await this.wait(1)` in an `async` method | `await wait(1);` in a method with `async` behind its `()` |
| `this` | has to be written | Can be left out. |
| Numbers | one kind | `int` and `double`. Incline takes both. What it gives is a `double`, but for what is counted. `z` is an `int`, so `z = 2.5` is an error there, and is written `z = 2.5.round()`. |
| `console.log`, `Debug.log` | the same | `print` and `Debug.log` |

Scripts in other languages:

- `import 'enemy.ts';` gives a script in Dart all that the file exports: the class, also under its own name if it is the default export, functions and
  values. Dart knows the types of TypeScript, and those that JavaScript and CoffeeScript have in comments. What it can't
  know is `dynamic`. The path has its ending, and no `./`.
- `class Boss extends Enemy` works in both directions, over any number of files. Only one way is closed: a class in Dart can't extend one in
  another language that itself extends one in Dart. The build says so.
- The others import a script in Dart like any other: `import Enemy, { Mood } from './enemy.dart'`. They see classes that are nodes, with their fields and methods, and
  enums, whose values are texts there: `enemy.mood = 'wild'`.
- They don't see functions, values and other classes of a file in Dart, nor parameters with names, `hurt({int by = 1})`. Those that go by their place, `hurt([int by = 1])`, work.
- A value from another language that doesn't fit the type in Dart is an error with the name of the field, at the moment when it is given.

Good to know for Dart:

- Every error has to be put right before the game runs, not only broken grammar. If one script in Dart has an error, the
  game keeps running with what was built before, and doesn't start anew.
- Everything of Incline is there without an import, and so is `dart:math`. Other libraries of Dart, such as `dart:async`, are imported by hand. Packages from
  pub.dev can't be used.
- A constructor can't ask for anything, since the scene makes the node.
- `await` works in hooks as well: `Future<void> onReady() async { … }`. See [Hooks that wait](#hooks-that-wait).
- `Signal<int>` is a class, so `final died = Signal<int>();` makes one. One without a value is `Signal<void>()`, with `emit(null)` and `on((_) { … })`.
- The script editor has Dart's own language server: completion, help, errors with fixes, renaming and uses over all languages, formatting in the usual style of Dart.
- An exported game has the license of Dart in `THIRD-PARTY-NOTICES.txt`, and is about 20 KB larger.

## New code in a running game

`game.reloadScripts(…)` of the engine, for the editor, gives all nodes the new code of their scripts:

- Fields that the game has changed keep their values. Fields that still have their first value get
  the new one.
- Private `#fields`, and fields that hold functions or objects such as a `StateMachine`, start anew.
- The listeners, timers, tweens and waits of the old code end, and so does what it gave to `own`.
- Then `onHotReload` is called, which calls `onReady` unless the script says otherwise. A script
  whose `onReady` spawns nodes should write its own.

## What changed while the engine was built

The first version of these files was a plan, from 2026-12-28. Building it on 2026-12-29 changed this.

Renamed or different:

- `Tilemap.area` is the part of the grid with tiles, in cells. It was called `bounds`, which now is
  in meters, as in the other parts.
- `onHotReload` runs after a reload as planned, but fields with objects of the old code start anew.
- A chain shape needs 2 points, or 3 for a loop, and not 4.
- `surfaceSpeed` above 0 goes to the right on the top of a shape.
- A `distance` joint holds the center of `b` unless `anchorB` says otherwise.
- An `Agent` works without a map and then goes straight ahead.
- A field in a class body such as `visible = false` sets the property of the node. In plain
  JavaScript it would hide it.

Changed before v1.0:

- Dart is the fourth language. See [Dart](#dart).
- JavaScript and CoffeeScript have no marks for what can be understood as right, warnings for what looks wrong, and errors
  only for what certainly fails. TypeScript is as strict as before, but follows names such as `Input.down(KEYS[i])`, too.
- `ProjectElements` is called `ProjectNodes`, since the editor now also writes nodes with scripts into it. This only matters to
  files of types that were written by hand.
- Scripts have all names without importing them, in all three languages. Scripts that import them go on working.
- `Agent.grid` is now `Agent.map`, since it can also be a navigation mesh or your own points. If it is null, the agent takes the
  navigation mesh of the scene. Before, it went straight ahead. Scripts that set `agent.grid` have to say `agent.map`.
- An agent on the way looks for another way when the map changes or when it is pushed aside.
- Elements of the user interface are nodes of their own. They were a part called `ui` of other nodes:
  `node.ui.text` is now `node.text`, `node.ui.onClick(…)` is `node.clicked.on(…)`, and `UiDef` and `UiKind` are gone.
  `image` is called `Picture`, `progress` is `ProgressBar`, `input` is `TextInput` and `scroll` is `ScrollArea`. The
  editor converts a project when it opens it, scripts in all three languages included, and keeps a copy of how it was.
- `SceneNode` is what a `Node2D` and an element have in common, such as `name`, `visible`, `find` and the hooks.
- In a class body of CoffeeScript, `visible: false` works. Before, the script failed when it was loaded.
- A shape of the kind `polygon` can have dents and any number of points. It had to be convex, with up to 8. In queries
  it still has to be. This is the same in TypeScript, JavaScript and CoffeeScript.
- An occluder on a node without a body or solid tiles casts a shadow of its sprite. Before, it cast none.
  This is the same in TypeScript, JavaScript and CoffeeScript.
- `Audio.master` can have effects. Before, `addEffect` threw an error there. What the project file says about the bus
  "Master" now counts for it, and `Audio.bus('Master')` is the same as `Audio.master`. No sound can play on it
  directly. This is the same in TypeScript, JavaScript and CoffeeScript.

- `z`, the draw order of nodes and layers, is a whole number from -32768 to 32767. It could be any number. The editor
  converts projects with fractions when it opens them. In TypeScript, JavaScript and CoffeeScript, any other number is
  rounded. In Dart it is an `int`.

New:

- Regions of sounds: `region` and `goTo`, and events when a sound comes to one. See [Regions of a sound](#regions-of-a-sound). The same calls
  in all four languages. Only what the event brings looks different in Dart.
- `Audio.master.ceiling`, how loud the game can get, and `Audio.master.reduction`, how much the limiter takes off now.
  The same in all three languages.
- `Host`: messages between scripts and the page or program that embeds the game. `Game.state` can begin
  with values from there.
- Nodes in files: `enabled`, `runsWhenPaused`, `skew`, `drawsAsOne`, and `off` for parts that the game leaves out, as `"off": ["body"]`.
- `node.properties`: values from the scene file, which scripts can change. The same in all three languages.
- Slices of a sheet can have `edges` and an `anchor`, which sprites use by default. An image can have an `anchor`, a `filter` and a `wrap` for all its sprites.
- Tile maps from LDtk can have tiles on top of each other. They are only seen. See the notes at `Tilemap`.
- `node.drawsAsOne`, for characters made of several pictures.
- `node.skew` leans a node over, in radians. It is the same in all three languages.
- `Path` and `Follower`, for lines that nodes go along.
- `NavMesh`, `NavPoints` and `RouteMap`; `canSee`, `lineOfCells`, `routesTo` and `changes` of a `NavGrid`; `follow` and `chase` in files
  of an `Agent`; `Debug.showNavigation`; `Shape.oneWay`. They are the same in all three languages.
- `Timeline`, for animations of any property of any node, with `fade` from one to the next.
- A body whose `enabled` is false goes along with the node above it. Before, it stayed where it was.
- Physics: `Shape.outline`, and `ignore: null` in a query.
- Tile maps: `Tile.oneWay`, the layer of a Tiled map, category, friction, bounce, tint, alpha and blend.
- Particles: `burst` in files, and `spin`, `acceleration`, `shape` and `blend` for scripts.
- Text: `letterCount`, `outline`, and `visibleLetters` in files. `Trail.blend`.
- Input: `Input.nameOf(binding)`, `Gamepad.pressed` and `value`, `Pointer.inside`, `PointerArea.cursor`,
  and keys as plain texts in `bind`: `Input.bind('jump', ['Space'])`.
- User interface: `Ui.blur()`, and `columns`, `placeholder`, `maxLength`, `edge`, `corner`, `stepSize`, `checked`,
  `autofocus`, `padding`, `gap`, `align`, `font`, `scrollX` and `scrollY`.
- Exposed fields of the type `'shader'`, which loads the shader with the scene.
- Settings of a shader can have a usual value and a range, in a comment: `strength: f32, // = 0.5 [0, 1]`.
  A `ShaderEffect` begins with these values. This is the same in TypeScript, JavaScript and CoffeeScript.

Added with pixel art and camera textures, the same in all three languages:

- `CameraDef.texture` and `CameraDef.layers` in files. `Camera.texture`, `textureFps`, `transparent` and `refreshTexture()`.
- `Graphics.createCameraTexture(width, height)`, and the names `camera:…` for `Assets.texture` and wherever a file is named.
- The project settings `rendering.pixelArt`, `rendering.snapToPixels` and `display.wholeScale`.

Added with joints in scene files, the same in all four languages: `joints` of a `BodyDef` (`BodyJointDef`), `body.joints` and `joint.ends`,
the two places that a joint holds in the world.

Added with the pan of buses, the same in all four languages: `Bus.pan`. In the project file, a bus has `pan` and `output`, and a clip has `fadeIn`,
`fadeOut`, `stream` and `encode`.

Changed with louder buses, the same in all four languages: `Bus.volume`, that of `Audio.master` too, goes up to 2, which is about +6 dB. Before, it ended at 1.
`Bus.level` still ends at 1.

Added with GLSL by hand, the same in all four languages: `ShaderEffect` and exposed fields of the type `'shader'` take
files that end in `.glsl`.

## Notes for the engine

- Upstream Box2D (1b7aa84) has no mouse joint any more. Its motor joint with a spring does the same.
- Left out on purpose: networking (scripts can use the browser's `fetch` and `WebSocket`),
  translation of texts, and pictures that bend with bones.
- `test/agreement.ts` compares each type and value. A new one that isn't listed there is an error too.
- The samples aren't checked by `tsc`, which doesn't know names without an import, but by
  `packages/editor/test/shipped.test.ts`, with what the script editor uses. So are the scripts of the templates and
  example games. `packages/scripts/test` runs scripts in all languages. The examples in Dart on this page are built by the same test.
- `make-dart.ts` writes Incline for Dart out of `types`. What has no counterpart there is written by hand, in `dart/by-hand.dart`.
  The build of any script in Dart checks all of it.
