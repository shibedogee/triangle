/** What a new project starts with. */
import type { ProjectFile, SceneFile } from 'triangle/files';
import { formatJson } from './format.ts';
import { encode, PROJECT_FILE } from './project.ts';
import type { Bytes } from './store.ts';

export type Language = 'ts' | 'js' | 'coffee';
export const LANGUAGES: Readonly<Record<Language, string>> = { ts: 'TypeScript', js: 'JavaScript', coffee: 'CoffeeScript' };

export interface NewProject {
  readonly name: string;
  readonly language: Language;
  readonly renderer: 'auto' | 'webgpu' | 'webgl2';
  readonly width: number;
  readonly height: number;
}

export interface Template {
  readonly id: string;
  readonly name: string;
  readonly about: string;
  readonly make: (options: NewProject) => Promise<Map<string, Bytes>>;
}

/** A new script: the smallest one that does something. */
export function starterScript(language: Language, name: string): string {
  const Name = name.replace(/(^|[^a-z0-9]+)([a-z0-9])/gi, (_, __, letter: string) => letter.toUpperCase()).replace(/^\d/, '_$&') || 'Script';
  if (language === 'coffee') {
    return `import { Node2D } from 'incline'\n\nexport default class ${Name} extends Node2D\n  @exposed: ['speed']\n  speed: 1\n\n  onReady: ->\n\n  onUpdate: (dt) ->\n    @rotation += @speed * dt\n`;
  }
  const over = language === 'ts' ? 'override ' : '';
  const type = language === 'ts' ? ': number' : '';
  return `import { expose, Node2D } from 'incline';\n\nexport default class ${Name} extends Node2D {\n  @expose speed = 1;\n\n  ${over}onReady() {}\n\n  ${over}onUpdate(dt${type}) {\n    this.rotation += this.speed * dt;\n  }\n}\n`;
}

const TOPDOWN: Readonly<Record<Language, string>> = {
  ts: `import { expose, Input, Node2D } from 'incline';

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
`,
  js: `import { expose, Input, Node2D } from 'incline';

export default class Player extends Node2D {
  /** m/s. */
  @expose({ min: 0, max: 20, unit: 'm/s' }) speed = 6;

  onFixedUpdate() {
    const x = Input.axis('move_x');
    const y = Input.axis('move_y');
    // Walking diagonally is not faster.
    const length = Math.max(Math.hypot(x, y), 1);
    this.body.velocity.x = (x / length) * this.speed;
    this.body.velocity.y = (y / length) * this.speed;
  }
}
`,
  coffee: `import { Input, Node2D } from 'incline'

export default class Player extends Node2D
  @exposed: { speed: { min: 0, max: 20, unit: 'm/s' } }
  # m/s
  speed: 6

  onFixedUpdate: ->
    x = Input.axis 'move_x'
    y = Input.axis 'move_y'
    # Walking diagonally is not faster.
    length = Math.max Math.hypot(x, y), 1
    @body.velocity.x = x / length * @speed
    @body.velocity.y = y / length * @speed
`,
};

const TOY: Readonly<Record<Language, string>> = {
  ts: `import { expose, Input, Node2D, Random } from 'incline';

/** Drops a crate or a ball wherever you click. */
export default class Dropper extends Node2D {
  @expose({ type: 'prefab' }) crate = 'prefabs/crate.prefab';
  @expose({ type: 'prefab' }) ball = 'prefabs/ball.prefab';

  override onUpdate() {
    if (!Input.pressed('drop')) return;
    const { x, y } = Input.pointer.world;
    this.scene.spawn(Random.chance(0.5) ? this.crate : this.ball, { position: [x, y] });
  }
}
`,
  js: `import { expose, Input, Node2D, Random } from 'incline';

/** Drops a crate or a ball wherever you click. */
export default class Dropper extends Node2D {
  @expose({ type: 'prefab' }) crate = 'prefabs/crate.prefab';
  @expose({ type: 'prefab' }) ball = 'prefabs/ball.prefab';

  onUpdate() {
    if (!Input.pressed('drop')) return;
    const { x, y } = Input.pointer.world;
    this.scene.spawn(Random.chance(0.5) ? this.crate : this.ball, { position: [x, y] });
  }
}
`,
  coffee: `import { Input, Node2D, Random } from 'incline'

# Drops a crate or a ball wherever you click.
export default class Dropper extends Node2D
  @exposed:
    crate: { type: 'prefab' }
    ball: { type: 'prefab' }
  crate: 'prefabs/crate.prefab'
  ball: 'prefabs/ball.prefab'

  onUpdate: ->
    return unless Input.pressed 'drop'
    { x, y } = Input.pointer.world
    @scene.spawn (if Random.chance(0.5) then @crate else @ball), position: [x, y]
`,
};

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

const disc = (size: number, fill: string, edge: string): Promise<Bytes> =>
  picture(size, size, (context) => {
    for (const [color, radius] of [[edge, size / 2], [fill, size / 2 - 3]] as const) {
      context.fillStyle = color;
      context.beginPath();
      context.arc(size / 2, size / 2, radius, 0, 2 * Math.PI);
      context.fill();
    }
    context.fillStyle = edge;
    context.fillRect(size / 2 + 2, size / 2 - 2, size / 2 - 4, 4);
  });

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

export const TEMPLATES: readonly Template[] = [
  {
    id: 'empty', name: 'Empty', about: 'One blank scene',
    make: async (options) => files(projectFile(options), { format: 1, name: 'Main', nodes: [{ name: 'MainCamera', camera: {} }] }),
  },
  { id: 'platformer', name: 'Platformer', about: 'A small level with coins, crates and sound', make: (options) => example('first-playable', options) },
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
            { name: 'Player', layer: 'Entities', sprite: { texture: 'sprites/player.png' }, body: { fixedRotation: true, shapes: [{ kind: 'circle', radius: 0.45 }] }, script: { file: `scripts/player.${options.language}` } },
          ],
        },
        {
          [`scripts/player.${options.language}`]: TOPDOWN[options.language],
          'sprites/player.png': await disc(32, '#E97B5A', '#7a3a26'),
          'sprites/wall.png': await box(64, 64, '#5A4A3A', '#3d3228'),
          'sprites/floor.png': await box(64, 64, '#2F4A45', '#2a423e', 1),
        },
      );
    },
  },
  {
    id: 'toy', name: 'Physics toy', about: 'Click to drop crates and balls',
    make: async (options) =>
      files(
        projectFile(options, { input: { actions: { drop: { kind: 'button', bindings: [{ mouse: 0 }, 'Space'] } } } }),
        {
          format: 1, name: 'Main',
          nodes: [
            { name: 'MainCamera', camera: {} },
            { name: 'Ground', position: [0, 9], layer: 'World', sprite: { texture: 'sprites/ground.png', size: [36, 1.5], fit: 'tile' }, body: { type: 'static', shapes: [{ kind: 'box', width: 36, height: 1.5 }] } },
            { name: 'Ramp', position: [-8, 2], rotation: 0.35, layer: 'World', sprite: { texture: 'sprites/ground.png', size: [10, 0.5], fit: 'tile' }, body: { type: 'static', shapes: [{ kind: 'box', width: 10, height: 0.5 }] } },
            { name: 'Seesaw', position: [7, 6.5], layer: 'World', sprite: { texture: 'sprites/ground.png', size: [8, 0.4], fit: 'tile' }, body: { shapes: [{ kind: 'box', width: 8, height: 0.4 }] } },
            { name: 'Pivot', position: [7, 7.45], layer: 'World', sprite: { texture: 'sprites/ball.png', size: [1.5, 1.5] }, body: { type: 'static', shapes: [{ kind: 'circle', radius: 0.75 }] } },
            { name: 'Dropper', script: { file: `scripts/dropper.${options.language}` } },
            { name: 'Crate', position: [-10, -4], prefab: 'prefabs/crate.prefab' }, { name: 'Ball', position: [-9, -7], prefab: 'prefabs/ball.prefab' },
          ],
        },
        {
          [`scripts/dropper.${options.language}`]: TOY[options.language],
          'prefabs/crate.prefab': { format: 1, name: 'Crate', node: { name: 'Crate', layer: 'Entities', sprite: { texture: 'sprites/crate.png' }, body: { shapes: [{ kind: 'box', width: 1, height: 1, friction: 0.6 }] } } },
          'prefabs/ball.prefab': { format: 1, name: 'Ball', node: { name: 'Ball', layer: 'Entities', sprite: { texture: 'sprites/ball.png' }, body: { shapes: [{ kind: 'circle', radius: 0.5, bounce: 0.6 }] } } },
          'sprites/crate.png': await box(32, 32, '#B98A54', '#7d5a33', 3), 'sprites/ball.png': await disc(32, '#4CC9F0', '#23708a'), 'sprites/ground.png': await box(32, 32, '#5E8F55', '#4d7745', 2),
        },
      ),
  },
  { id: 'languages', name: 'Three languages', about: 'A script each in TypeScript, JavaScript and CoffeeScript', make: (options) => example('three-languages', options) },
];
