/** What a new project starts with. */
import { kindOf, type NodeDef, type ProjectFile, type SceneFile, type ScriptLanguage } from 'triangle/files';
import { formatJson } from './format.ts';
import buddyScript from './little-buddy/buddy.ts?raw';
import { pictures as buddyPictures } from './little-buddy/pictures.ts';
import { nodes as buddyRoom } from './little-buddy/scene.ts';
import crowdScript from './pathfinding/crowd.ts?raw';
import gateScript from './pathfinding/gate.dart?raw';
import guardScript from './pathfinding/guard.coffee?raw';
import heroScript from './pathfinding/hero.js?raw';
import { CHICK, nodes as pathfindingRoom } from './pathfinding/scene.ts';
import { pixelArt } from './pixel-art/index.ts';
import { encode, PROJECT_FILE } from './project.ts';
import { rhythm } from './rhythm/index.ts';
import type { Bytes } from './store.ts';

export interface NewProject {
  readonly name: string;
  readonly renderer: 'auto' | 'webgpu' | 'webgl2';
  readonly width: number;
  readonly height: number;
}

/** What is asked for beside that, and doesn't change what a template makes. */
export interface ProjectChoices extends NewProject {
  /** That of new scripts. */
  readonly language: ScriptLanguage;
  readonly hasGitignore: boolean;
}

export interface Template {
  readonly id: string;
  readonly name: string;
  readonly about: string;
  /** Whether it has a script in Dart, which has to be downloaded once. */
  readonly usesDart?: boolean;
  /** The resolution that it is made for, in pixels. Default 1280 × 720. */
  readonly size?: readonly [width: number, height: number];
  /** Whether it makes itself for any resolution. Others are fitted to it afterwards. */
  readonly fits?: boolean;
  readonly make: (options: NewProject) => Promise<Map<string, Bytes>>;
}

const GO_TO = `/** A button that goes to another scene. */
export default class GoTo extends Button {
  /** The scene that it goes to. */
  @expose({ type: 'scene' }) target = 'scenes/game.scene';

  onClick() {
    Scenes.load(this.target, { transition: 'fade' });
  }
}
`;

const VOLUME = `/// A slider for how loud the game is.
class Volume extends Slider {
  @override
  void onReady() {
    value = Audio.master.volume;
    show();
  }

  @override
  void onChange() {
    Audio.master.volume = value;
    show();
  }

  /// Writes the volume beside the slider.
  void show() {
    scene.find<Label>('Percent')!.text = '\${(value * 100).round()} %';
  }
}
`;

const SPIN = `#** Turns round and round.
export default class Spin extends Node2D
  @exposed: ['speed']
  #** Radians per second.
  speed: 1

  onUpdate: (dt) ->
    @rotation += @speed * dt
`;

const TOPDOWN = `/** Walks in eight directions. */
export default class Player extends Node2D {
  /** m/s. */
  @expose({ min: 0, max: 20, unit: 'm/s' }) speed = 6;

  override onFixedUpdate() {
    const x = Input.axis('move_x');
    const y = Input.axis('move_y');
    // Walking diagonally is not faster.
    const length = Math.max(Math.hypot(x, y), 1);
    this.body.velocity.x = (x / length) * this.speed;
    this.body.velocity.y = (y / length) * this.speed;
  }
}
`;

const TOY = `/// Drops a crate or a ball wherever you click.
class Dropper extends Node2D {
  /// One of the two things that it drops.
  @Expose(type: .prefab)
  String crate = 'prefabs/crate.prefab';

  /// The other one.
  @Expose(type: .prefab)
  String ball = 'prefabs/ball.prefab';

  @override
  void onUpdate(double dt) {
    if (!Input.pressed('drop')) return;
    final thing = Random.chance(0.5) ? crate : ball;
    scene.spawn(thing, position: Input.pointer.world);
  }
}
`;

const FIREWORK = `/** Bursts at the pointer with each click, and writes how many particles there are. */
export default class Firework extends Node2D {
  /** How many a click sends out. */
  @expose({ min: 0, max: 50000, step: 1000 }) amount = 5000;

  onUpdate() {
    if (Input.pressed('launch')) {
      const { x, y } = Input.pointer.world;
      this.position.x = x;
      this.position.y = y;
      this.particles.burst(this.amount);
    }
    const all = this.particles.count + this.scene.find('Fountain').particles.count;
    this.scene.find('Count').text.text = \`\${all.toLocaleString()} particles. Click for more.\`;
  }
}
`;

const LAMP = `#** Carries its light to the pointer. The wheel moves it closer to the wall or further away.
export default class Lamp extends Node2D
  @exposed: { speed: { min: 0, max: 1 } }
  #** How fast it follows, from 0 to 1.
  speed: 0.2
  #** Where it goes, or null until the pointer moves.
  goal: null

  onUpdate: ->
    @light.height = Calc.clamp @light.height - Input.wheel / 500, 0.2, 5
    { moved, world } = Input.pointer
    @goal = { x: world.x, y: world.y } if moved.x isnt 0 or moved.y isnt 0
    return if @goal is null
    @position.x += (@goal.x - @position.x) * @speed
    @position.y += (@goal.y - @position.y) * @speed
`;

async function picture(width: number, height: number, draw: (context: OffscreenCanvasRenderingContext2D) => void): Promise<Bytes> {
  const canvas = new OffscreenCanvas(width, height);
  const context = canvas.getContext('2d')!;
  draw(context);
  return new Uint8Array(await (await canvas.convertToBlob({ type: 'image/png' })).arrayBuffer());
}

const box = (width: number, height: number, fill: string, edge: string, size = 4): Promise<Bytes> =>
  picture(width, height, (context) => {
    context.fillStyle = edge;
    context.fillRect(0, 0, width, height);
    context.fillStyle = fill;
    context.fillRect(size, size, width - 2 * size, height - 2 * size);
  });

/** A round picture, with a line to its right side if it `points` somewhere. */
const disc = (size: number, fill: string, edge: string, points = true): Promise<Bytes> =>
  picture(size, size, (context) => {
    for (const [color, radius] of [[edge, size / 2], [fill, size / 2 - 3]] as const) {
      context.fillStyle = color;
      context.beginPath();
      context.arc(size / 2, size / 2, radius, 0, 2 * Math.PI);
      context.fill();
    }
    if (!points) return;
    context.fillStyle = edge;
    context.fillRect(size / 2 + 2, size / 2 - 2, size / 2 - 4, 4);
  });

type Rgb = readonly [red: number, green: number, blue: number];

/**
 * A square image and its normal map, from how far each of its places stands out, in pixels. Null is
 * empty. Red of a normal map is right, green is up and blue is ahead.
 */
async function relief(size: number, heightAt: (x: number, y: number) => number | null, colorAt: (height: number) => Rgb): Promise<readonly [image: Bytes, normals: Bytes]> {
  const image = new ImageData(size, size);
  const normals = new ImageData(size, size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const height = heightAt(x, y);
      if (height === null) continue;
      const near = (dx: number, dy: number): number => heightAt(x + dx, y + dy) ?? height;
      const slope = [(near(-1, 0) - near(1, 0)) / 2, (near(0, 1) - near(0, -1)) / 2, 1] as const;
      const length = Math.hypot(...slope);
      const at = 4 * (y * size + x);
      image.data.set([...colorAt(height), 255], at);
      normals.data.set([...slope.map((each) => Math.round((each / length) * 127 + 128)), 255], at);
    }
  }
  const save = (data: ImageData): Promise<Bytes> => picture(size, size, (context) => context.putImageData(data, 0, 0));
  return [await save(image), await save(normals)];
}

/** Two rows of bricks, which go on at each side. */
const bricks = (): ReturnType<typeof relief> =>
  relief(64, (x, y) => {
    const row = Math.floor((y + 64) / 32) % 2;
    const inX = (x + 64 + row * 32) % 64;
    const inY = (y + 64) % 32;
    return Math.min(inX, 63 - inX, inY, 31 - inY, 4);
  }, (height) => (height < 2 ? [92, 88, 96] : [168, 96, 78]));

const stone = (): ReturnType<typeof relief> =>
  relief(128, (x, y) => {
    const left = 63 ** 2 - (x - 63.5) ** 2 - (y - 63.5) ** 2;
    return left < 0 ? null : Math.sqrt(left) + Math.sin(x / 7 + 2 * Math.sin(y / 9)) * Math.sin(y / 8 + 2 * Math.sin(x / 11));
  }, () => [176, 180, 190]);

/** Four tiles for walls of metal: smooth, with a knob, with a pipe that goes across, and pointed. */
const plates = (): ReturnType<typeof relief> =>
  relief(128, (x, y) => {
    const [inX, inY] = [(x + 128) % 64, (y + 128) % 64];
    const rim = Math.min(inX, 63 - inX, inY, 63 - inY);
    const [fromMiddleX, fromMiddleY] = [inX - 31.5, inY - 31.5];
    const tile = ((x + 128) % 128 < 64 ? 0 : 1) + ((y + 128) % 128 < 64 ? 0 : 2);
    const shape = [0, Math.sqrt(Math.max(20 ** 2 - fromMiddleX ** 2 - fromMiddleY ** 2, 0)), Math.sqrt(Math.max(16 ** 2 - fromMiddleY ** 2, 0)), rim * 0.8][tile]!;
    return Math.max(tile === 2 ? Math.min(inY, 63 - inY, 4) : Math.min(rim, 4), shape);
  }, (height) => (height < 2 ? [58, 66, 78] : [128, 142, 156]));
/** The tile with the pipe, turned so that it goes up. */
const PIPE_UP = 0x20000000 + 3;

const LAYERS = [{ name: 'Background', z: 0 }, { name: 'World', z: 10 }, { name: 'Entities', z: 20 }, { name: 'UI', z: 30 }];

function projectFile(options: NewProject, more: Partial<ProjectFile> = {}): ProjectFile {
  const { name, renderer, width, height } = options;
  return {
    format: 1, name, version: '1.0', startScene: 'scenes/main.scene',
    display: { width, height, background: '#1A2233' }, rendering: { renderer, textureFilter: height <= 400 ? 'nearest' : 'linear' },
    world: { pixelsPerMeter: height <= 400 ? 16 : 32, gravity: [0, 9.81] }, layers: LAYERS, ...more,
  };
}

const files = (project: ProjectFile, scene: SceneFile, more: Readonly<Record<string, Bytes | string | object>> = {}): Map<string, Bytes> => {
  const all = { [PROJECT_FILE]: project, 'scenes/main.scene': scene, ...more };
  return new Map(Object.entries(all).map(([path, data]) => [
    path, data instanceof Uint8Array ? (data as Bytes) : encode(typeof data === 'string' ? data : formatJson(data)),
  ]));
};

const axis = (negative: string[], positive: string[], gamepadAxis: number) => ({ kind: 'axis' as const, negative, positive, analog: [{ gamepadAxis }] });

export const base64ToBytes = (text: string): Bytes => Uint8Array.from(atob(text), (letter) => letter.charCodeAt(0));

async function example(name: string, options: NewProject): Promise<Map<string, Bytes>> {
  const response = await fetch(new URL(`examples/${name}.json`, document.baseURI));
  if (!response.ok) throw new Error(`The example could not be loaded: ${response.status}`);
  const packed = (await response.json()) as Record<string, string>;
  const all = new Map(Object.entries(packed).map(([path, data]) => [path, base64ToBytes(data)]));
  const project = JSON.parse(new TextDecoder().decode(all.get(PROJECT_FILE)!)) as ProjectFile;
  const changed = { ...project, name: options.name, rendering: { ...project.rendering, renderer: options.renderer } };
  return all.set(PROJECT_FILE, encode(formatJson(changed)));
}

export const USUAL_SIZE = [1280, 720] as const;

/** Those of elements that are in pixels of the game. */
const IN_PIXELS = ['x', 'y', 'width', 'height', 'gap', 'padding', 'corner', 'fontSize'];

/** Shows the same on a picture with more or fewer pixels: cameras zoom, and elements are larger or smaller. */
function fittedNode(node: NodeDef, by: number): NodeDef {
  const { camera, type, children } = node;
  const fields = type === undefined ? [] : Object.entries(node).filter(([name, value]) => IN_PIXELS.includes(name) && typeof value === 'number');
  return {
    ...node, ...Object.fromEntries(fields.map(([name, value]) => [name, Math.round((value as number) * by) || Math.sign(value as number)])),
    ...(camera !== undefined && camera.texture === undefined && { camera: { ...camera, zoom: (camera.zoom ?? 1) * by } }),
    ...(children !== undefined && { children: children.map((each) => fittedNode(each, by)) }),
  } as NodeDef;
}

/** The files of a new project. */
export async function filesOf(template: Template, { language, hasGitignore, ...options }: ProjectChoices): Promise<Map<string, Bytes>> {
  const [width, height] = template.size ?? USUAL_SIZE;
  const { fits = false } = template;
  const made = await template.make(fits ? options : { ...options, width, height });
  const read = <T>(path: string): T => JSON.parse(new TextDecoder().decode(made.get(path)!)) as T;
  const isOther = !fits && (options.width !== width || options.height !== height);
  const project = read<ProjectFile>(PROJECT_FILE);
  made.set(PROJECT_FILE, encode(formatJson({ ...project, ...(isOther && { display: { ...project.display, width: options.width, height: options.height } }), scripting: { language } } satisfies ProjectFile)));
  if (isOther) {
    const by = Math.min(options.width / width, options.height / height);
    for (const path of made.keys()) {
      if (kindOf(path) !== 'scene') continue;
      const scene = read<SceneFile>(path);
      made.set(path, encode(formatJson({ ...scene, nodes: scene.nodes.map((node) => fittedNode(node, by)) })));
    }
  }
  if (hasGitignore) made.set('.gitignore', encode('build/\ndist/\n'));
  return made;
}

export const TEMPLATES: readonly Template[] = [
  {
    id: 'empty', name: 'Empty', about: 'One blank scene', fits: true,
    make: async (options) => files(projectFile(options), { format: 1, name: 'Main', nodes: [{ name: 'MainCamera', camera: {} }] }),
  },
  { id: 'platformer', name: 'Platformer', about: 'Player, tiles, camera', make: (options) => example('first-playable', options) },
  {
    id: 'menu', name: 'Menu', about: 'Buttons, a slider and a way into the game', usesDart: true, fits: true,
    make: async (options) => {
      const size = (pixels: number): number => Math.max(Math.round((pixels * options.height) / 720), 1);
      return files(
        projectFile(options),
        {
          format: 1, name: 'Menu',
          nodes: [
            { name: 'MainCamera', camera: {} },
            {
              name: 'Menu', type: 'Column', anchor: 'center', gap: size(20), padding: size(36), background: '#101826', corner: size(16),
              children: [
                { name: 'Title', type: 'Label', anchor: 'center', text: options.name, fontSize: size(52), color: '#F2CC5B' },
                { name: 'Start', type: 'Button', anchor: 'fill', text: 'Start', fontSize: size(28), background: '#2F6FED', autofocus: true, script: { file: 'scripts/go-to.js', props: { target: 'scenes/game.scene' } } },
                {
                  name: 'Volume', type: 'Row', gap: size(14),
                  children: [
                    { name: 'Words', type: 'Label', anchor: 'center', text: 'Volume', fontSize: size(24) },
                    { name: 'Slider', type: 'Slider', anchor: 'center', width: size(220), height: size(24), value: 1, color: '#F2CC5B', script: { file: 'scripts/volume.dart' } },
                    { name: 'Percent', type: 'Label', anchor: 'center', width: size(72), text: '100 %', align: 'right', fontSize: size(24) },
                  ],
                },
              ],
            },
          ],
        },
        {
          'scenes/game.scene': {
            format: 1, name: 'Game',
            nodes: [
              { name: 'MainCamera', camera: {} },
              { name: 'Box', layer: 'Entities', sprite: { texture: 'sprites/box.png', size: [3, 3] }, script: { file: 'scripts/spin.coffee' } },
              { name: 'Back', type: 'Button', x: size(20), y: size(20), text: 'Back to the menu', fontSize: size(22), script: { file: 'scripts/go-to.js', props: { target: 'scenes/main.scene' } } },
            ],
          } satisfies SceneFile,
          'scripts/go-to.js': GO_TO, 'scripts/volume.dart': VOLUME, 'scripts/spin.coffee': SPIN,
          'sprites/box.png': await box(64, 64, '#4CC9F0', '#23708a', 4),
        },
      );
    },
  },
  {
    id: 'topdown', name: 'Top-down', about: 'Eight-way movement',
    make: async (options) => {
      const wall = (name: string, x: number, y: number, width: number, height: number) => ({
        name, position: [x, y] as const, layer: 'World', sprite: { texture: 'sprites/wall.png', size: [width, height] as const, fit: 'tile' as const },
        body: { type: 'static' as const, shapes: [{ kind: 'box' as const, width, height }] },
      });
      return files(
        projectFile(options, {
          world: { pixelsPerMeter: 32, gravity: [0, 0] }, layers: LAYERS.map((each) => (each.name === 'Entities' ? { ...each, sortBy: 'y' as const } : each)),
          input: { actions: { move_x: axis(['KeyA', 'ArrowLeft'], ['KeyD', 'ArrowRight'], 0), move_y: axis(['KeyW', 'ArrowUp'], ['KeyS', 'ArrowDown'], 1) } },
        }),
        {
          format: 1, name: 'Main',
          nodes: [
            { name: 'MainCamera', camera: { follow: 'Player', smoothing: 0.15 } },
            { name: 'Floor', layer: 'Background', sprite: { texture: 'sprites/floor.png', size: [40, 24], fit: 'tile' } },
            { name: 'Walls', children: [wall('Top', 0, -12, 42, 2), wall('Bottom', 0, 12, 42, 2), wall('Left', -20, 0, 2, 24), wall('Right', 20, 0, 2, 24), wall('Pillar', 6, 2, 2, 4), wall('Pillar 2', -7, -3, 4, 2)] },
            { name: 'Player', layer: 'Entities', sprite: { texture: 'sprites/player.png' }, body: { fixedRotation: true, shapes: [{ kind: 'circle', radius: 0.45 }] }, script: { file: 'scripts/player.ts' } },
          ],
        },
        {
          'scripts/player.ts': TOPDOWN,
          'sprites/player.png': await disc(32, '#E97B5A', '#7a3a26'),
          'sprites/wall.png': await box(64, 64, '#5A4A3A', '#3d3228'),
          'sprites/floor.png': await box(64, 64, '#2F4A45', '#2a423e', 1),
        },
      );
    },
  },
  {
    id: 'pixel-art', name: 'Pixel art', about: 'A museum with a small map and a security screen', size: [320, 180],
    make: async (options) => {
      const { project, scene, files: more } = await pixelArt(options.renderer);
      return files(projectFile(options, project), scene, more);
    },
  },
  {
    id: 'pathfinding', name: 'Pathfinding', about: 'A crowd, a guard and a gate, with ways around the walls', usesDart: true,
    make: async (options) => files(
      projectFile(options, {
        world: { pixelsPerMeter: 32, gravity: [0, 0] },
        input: { actions: { go: { kind: 'button', bindings: [{ mouse: 0 }] }, gate: { kind: 'button', bindings: ['Space'] } } },
      }),
      { format: 1, name: 'Main', nodes: pathfindingRoom },
      {
        'scripts/hero.js': heroScript, 'scripts/crowd.ts': crowdScript, 'scripts/gate.dart': gateScript, 'scripts/guard.coffee': guardScript,
        'prefabs/chick.prefab': { format: 1, name: 'Chick', node: CHICK },
        'sprites/floor.png': await box(64, 64, '#2F4A45', '#2a423e', 1), 'sprites/wall.png': await box(64, 64, '#5A4A3A', '#3d3228'),
        'sprites/gate.png': await box(16, 16, '#C9A227', '#7d6416', 2), 'sprites/pillar.png': await disc(96, '#5A4A3A', '#3d3228', false),
        'sprites/hero.png': await disc(64, '#4CC9F0', '#23708a'), 'sprites/guard.png': await disc(64, '#E97B5A', '#7a3a26', false),
        'sprites/chick.png': await disc(32, '#F2CC5B', '#a07f22', false), 'sprites/flag.png': await disc(32, '#4CC9F055', '#4CC9F055', false),
      },
    ),
  },
  {
    id: 'toy', name: 'Physics toy', about: 'Bodies and joints', usesDart: true,
    make: async (options) =>
      files(
        projectFile(options, { input: { actions: { drop: { kind: 'button', bindings: [{ mouse: 0 }, 'Space'] } } } }),
        {
          format: 1, name: 'Main',
          nodes: [
            { name: 'MainCamera', camera: {} },
            { name: 'Ground', position: [0, 9], layer: 'World', sprite: { texture: 'sprites/ground.png', size: [36, 1.5], fit: 'tile' }, body: { type: 'static', shapes: [{ kind: 'box', width: 36, height: 1.5 }] } },
            { name: 'Ramp', position: [-8, 2], rotation: 0.35, layer: 'World', sprite: { texture: 'sprites/ground.png', size: [10, 0.5], fit: 'tile' }, body: { type: 'static', shapes: [{ kind: 'box', width: 10, height: 0.5 }] } },
            { name: 'Seesaw', position: [7, 6.5], layer: 'World', sprite: { texture: 'sprites/ground.png', size: [8, 0.4], fit: 'tile' }, body: { shapes: [{ kind: 'box', width: 8, height: 0.4 }], joints: [{ kind: 'revolute', b: 'Pivot', limits: [-0.3491, 0.3491] }] } },
            { name: 'Pivot', position: [7, 7.45], layer: 'World', sprite: { texture: 'sprites/ball.png', size: [1.5, 1.5] }, body: { type: 'static', shapes: [{ kind: 'circle', radius: 0.75 }] } },
            { name: 'Dropper', script: { file: 'scripts/dropper.dart' } },
            { name: 'Crate', position: [-10, -4], prefab: 'prefabs/crate.prefab' }, { name: 'Ball', position: [-9, -7], prefab: 'prefabs/ball.prefab' },
          ],
        },
        {
          'scripts/dropper.dart': TOY,
          'prefabs/crate.prefab': { format: 1, name: 'Crate', node: { name: 'Crate', layer: 'Entities', sprite: { texture: 'sprites/crate.png' }, body: { shapes: [{ kind: 'box', width: 1, height: 1, friction: 0.6 }] } } },
          'prefabs/ball.prefab': { format: 1, name: 'Ball', node: { name: 'Ball', layer: 'Entities', sprite: { texture: 'sprites/ball.png' }, body: { shapes: [{ kind: 'circle', radius: 0.5, bounce: 0.6 }] } } },
          'sprites/crate.png': await box(32, 32, '#B98A54', '#7d5a33', 3), 'sprites/ball.png': await disc(32, '#4CC9F0', '#23708a'), 'sprites/ground.png': await box(32, 32, '#5E8F55', '#4d7745', 2),
        },
      ),
  },
  {
    id: 'lights', name: 'Lights', about: 'A lamp at the pointer, moonlight, shadows, and normal maps',
    make: async (options) => {
      const [wall, wallNormals] = await bricks();
      const [ball, ballNormals] = await stone();
      const [plate, plateNormals] = await plates();
      return files(
        projectFile(options),
        {
          format: 1, name: 'Main', lighting: { ambient: '#20263C' },
          nodes: [
            { name: 'MainCamera', camera: {} },
            { name: 'Wall', layer: 'Background', sprite: { texture: 'sprites/bricks.png', normalMap: 'sprites/bricks_n.png', size: [60, 40], fit: 'tile' } },
            { name: 'Stone', layer: 'World', sprite: { texture: 'sprites/stone.png', normalMap: 'sprites/stone_n.png' }, occluder: {} },
            { name: 'Plates', position: [-12, 3], layer: 'World', tilemap: { map: 'tiles/plates.tilemap' }, occluder: {} },
            { name: 'Lamp', position: [-5, -1], light: { color: '#FFD9A0', intensity: 1.5, radius: 14, height: 2, shadows: true }, script: { file: 'scripts/lamp.coffee' } },
            { name: 'Moon', position: [12, -8], rotation: 2.2, light: { kind: 'directional', color: '#8FB4FF', intensity: 0.4, height: 0.6, shadows: true } },
          ],
        },
        {
          'scripts/lamp.coffee': LAMP,
          'sprites/bricks.png': wall, 'sprites/bricks_n.png': wallNormals, 'sprites/stone.png': ball, 'sprites/stone_n.png': ballNormals,
          'sprites/plates.png': plate, 'sprites/plates_n.png': plateNormals,
          'tiles/plates.tileset': { format: 1, image: '../sprites/plates.png', normalMap: '../sprites/plates_n.png', grid: { width: 64, height: 64 }, tiles: { 0: { solid: true }, 1: { solid: true }, 2: { solid: true }, 3: { solid: true } } },
          'tiles/plates.tilemap': {
            format: 1, tileset: 'plates.tileset', tileSize: [2, 2],
            chunks: [{ column: 0, row: 0, width: 12, cells: [4, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 4, PIPE_UP, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, PIPE_UP, 2, 3, 3, 1, 4, 3, 3, 4, 1, 3, 3, 2] }],
          },
        },
      );
    },
  },
  {
    id: 'motion', name: 'Motion', about: 'A lift on a path, a gate on a timeline, and grass that leans',
    make: async (options) => {
      const block = (name: string, x: number, y: number, width: number, height: number) => ({
        name, position: [x, y] as const, layer: 'World', sprite: { texture: 'sprites/ground.png', size: [width, height] as const, fit: 'tile' as const },
        body: { type: 'static' as const, shapes: [{ kind: 'box' as const, width, height }] },
      });
      const crate = (name: string, x: number, y: number) => ({ name, position: [x, y] as const, layer: 'Entities', sprite: { texture: 'sprites/crate.png' }, body: { shapes: [{ kind: 'box' as const, width: 1, height: 1, friction: 0.8 }] } });
      const blades = Array.from({ length: 12 }, (_, index) => ({ name: `Blades ${index + 1}`, position: [index * 0.7, 0] as const, sprite: { texture: 'sprites/grass.png', anchor: [0.5, 1] as const } }));
      return files(
        projectFile(options),
        {
          format: 1, name: 'Main', lighting: { ambient: '#A0A8C8' },
          nodes: [
            { name: 'MainCamera', camera: {} },
            block('Ground', 0, 9, 44, 3), block('Ledge', 2, -1.5, 8, 0.5),
            {
              name: 'Rail', position: [-14, 6.5], layer: 'World', path: { points: [{ at: [0, 0], out: [0, -6] }, { at: [10, -8], in: [-6, 0] }] },
              children: [{ name: 'Lift', follower: { speed: 3, loop: 'pingPong' }, sprite: { texture: 'sprites/crate.png', size: [4, 0.5], fit: 'tile' }, body: { type: 'kinematic', shapes: [{ kind: 'box', width: 4, height: 0.5, friction: 0.8 }] } }],
            },
            crate('Crate 1', -14.8, 5.75), crate('Crate 2', -13.3, 5.75),
            {
              name: 'Gate', position: [12, 7.5], layer: 'World',
              timeline: {
                autoplay: 'open',
                animations: {
                  open: {
                    duration: 3, loop: 'pingPong',
                    tracks: [
                      { node: 'Door', property: 'position', keys: [{ time: 0.5, value: [0, -2], ease: 'cubicInOut' }, { time: 2.5, value: [0, -5.5] }] },
                      { node: 'Lamp', property: 'light.color', keys: [{ time: 0.5, value: '#FF5040' }, { time: 2.5, value: '#50FF80' }] },
                      { node: 'Sign', property: 'text.text', keys: [{ time: 0, value: 'shut' }, { time: 0.5, value: 'moves' }, { time: 2.5, value: 'open' }] },
                    ],
                  },
                },
              },
              children: [
                { name: 'Door', position: [0, -2], sprite: { texture: 'sprites/crate.png', size: [1, 4], fit: 'tile' }, body: { type: 'kinematic', shapes: [{ kind: 'box', width: 1, height: 4 }] } },
                { name: 'Lamp', position: [0, -9], light: { color: '#FF5040', radius: 9 } },
                { name: 'Sign', position: [0, -9], layer: 'UI', text: { text: 'shut', size: 0.8 } },
              ],
            },
            {
              name: 'Grass', position: [-1.5, 7.5], layer: 'Entities',
              timeline: {
                autoplay: 'sway',
                animations: { sway: { duration: 1.6, loop: 'pingPong', tracks: blades.map(({ name }, index) => ({ node: name, property: 'skew', keys: [{ time: 0, value: -0.1 - 0.05 * (index % 3), ease: 'sineInOut' as const }, { time: 1.6, value: 0.35 + 0.05 * (index % 4) }] })) } },
              },
              children: blades,
            },
          ],
        },
        {
          'sprites/crate.png': await box(32, 32, '#B98A54', '#7d5a33', 3), 'sprites/ground.png': await box(32, 32, '#5E8F55', '#4d7745', 2),
          'sprites/grass.png': await picture(32, 48, (context) => {
            for (const [x, height, color] of [[6, 30, '#4d7745'], [13, 46, '#6FA862'], [20, 38, '#5E8F55'], [27, 26, '#6FA862']] as const) {
              context.fillStyle = color;
              context.beginPath();
              context.moveTo(x - 4, 48);
              context.lineTo(x, 48 - height);
              context.lineTo(x + 4, 48);
              context.fill();
            }
          }),
        },
      );
    },
  },
  {
    id: 'buddy', name: 'Little Buddy', about: 'A character made of parts, to pick up, swing and throw',
    make: async (options) => files(projectFile(options), { format: 1, name: 'Main', nodes: buddyRoom }, { 'scripts/buddy.ts': buddyScript, ...(await buddyPictures()) }),
  },
  {
    id: 'rhythm', name: 'Rhythm', about: 'A song to sing along with, judged to the millisecond', usesDart: true, fits: true,
    make: async (options) => {
      const { pixelsPerMeter } = projectFile(options).world!;
      const { scene, files: more, clips, actions } = await rhythm(options.height, pixelsPerMeter!);
      return files(projectFile(options, { input: { actions }, audio: { clips } }), scene, more);
    },
  },
  {
    id: 'fireworks', name: 'Fireworks', about: 'Thousands of particles, moved by the graphics card',
    make: async (options) => files(
      projectFile(options, { input: { actions: { launch: { kind: 'button', bindings: [{ mouse: 0 }, 'Space'] } } } }),
      {
        format: 1, name: 'Main',
        nodes: [
          { name: 'MainCamera', camera: {} },
          {
            name: 'Fountain', position: [0, 10],
            particles: {
              gpu: true, max: 50_000, rate: 4000, lifetime: [2, 3.5], speed: [11, 16], angle: [-1.8, -1.34], acceleration: [0, 9.81],
              size: [0.2, 0.06], color: ['#FFF4C0', '#FF9040', '#C02060'], alpha: [1, 0], blend: 'add',
            },
          },
          {
            name: 'Firework', script: { file: 'scripts/firework.js' },
            particles: {
              gpu: true, max: 200_000, rate: 0, lifetime: [0.8, 2.5], speed: [0.5, 9], acceleration: [0, 3],
              size: [0.2, 0.05], color: ['#FFFFFF', '#4CC9F0', '#7B2CBF'], alpha: [1, 0], blend: 'add',
            },
          },
          { name: 'Count', position: [0, -9.5], text: { text: 'Click', size: 0.8, color: '#9AA0B4' } },
        ],
      },
      { 'scripts/firework.js': FIREWORK },
    ),
  },
  { id: 'languages', name: 'Four languages', about: 'A script each in TypeScript, JavaScript, CoffeeScript and Dart', usesDart: true, size: [960, 540], make: (options) => example('four-languages', options) },
];
