/** A museum at night: a hall with a monitor, a vault with a slime, a garden, and the cameras. */
import type { NodeDef, ProjectFile } from 'triangle/files';

/** 20 x 11.25 m, which makes six pixels of a large screen from each one. */
export const SIZE = { width: 320, height: 180 };
export const PER_METER = 16;

export const PROJECT: Partial<ProjectFile> = {
  world: { pixelsPerMeter: PER_METER, gravity: [0, 0] },
  text: { font: 'fonts/tiny.fnt' },
  layers: [
    { name: 'Ground', z: 0 }, { name: 'Walls', z: 10 }, { name: 'World', z: 20 }, { name: 'Entities', z: 30, sortBy: 'y' },
    // Only the camera of the small map shows this one.
    { name: 'Map', z: 40 },
  ],
  input: {
    actions: {
      move_x: { kind: 'axis', negative: ['KeyA', 'ArrowLeft'], positive: ['KeyD', 'ArrowRight'], analog: [{ gamepadAxis: 0 }] },
      move_y: { kind: 'axis', negative: ['KeyW', 'ArrowUp'], positive: ['KeyS', 'ArrowDown'], analog: [{ gamepadAxis: 1 }] },
      switch: { kind: 'button', bindings: ['Space', { mouse: 0 }, { gamepadButton: 0 }] },
    },
  },
};

type Pair = readonly [number, number];

/** From the left and the top. Where a wall ends towards the player, its last meter shows the bricks. */
function wall(name: string, left: number, top: number, width: number, height: number, hasFace = true): NodeDef {
  const high = height - (hasFace ? 1 : 0);
  return {
    name, position: [left + width / 2, top + height / 2], body: { type: 'static', shapes: [{ kind: 'box', width, height, friction: 0 }] },
    children: [
      ...(high > 0 ? [{ name: 'Top', position: [0, (high - height) / 2] as const, layer: 'Walls', sprite: { texture: 'sprites/wall.png', size: [width, high] as const, fit: 'tile' as const } }] : []),
      ...(hasFace ? [{ name: 'Face', position: [0, (height - 1) / 2] as const, layer: 'Walls', sprite: { texture: 'sprites/face.png', size: [width, 1] as const, fit: 'tile' as const } }] : []),
    ],
  };
}
const floor = (name: string, left: number, top: number, width: number, height: number, texture: string): NodeDef => ({
  name, position: [left + width / 2, top + height / 2], sprite: { texture: `sprites/${texture}.png`, size: [width, height], fit: 'tile' },
});
/** What stands on the floor. Its place is where it touches it, so that what is further down is in front of it. */
const thing = (name: string, texture: string, at: Pair, radius: number): NodeDef => ({
  name, position: at, layer: 'Entities', sprite: { texture: `sprites/${texture}.png`, anchor: [0.5, 1] },
  body: { type: 'static', shapes: [{ kind: 'circle', radius, offset: [0, -radius] }] },
});
/** What stands for something on the small map, where a pixel is half a meter. */
const sign = (color: string, size: Pair = [2, 2], at: Pair = [0, 0]): NodeDef => ({
  name: 'Sign', position: at, layer: 'Map', sprite: { texture: 'sprites/dot.png', size, tint: color },
});

export const nodes: readonly NodeDef[] = [
  { name: 'MainCamera', position: [-6, -4.25], camera: { follow: 'Hero', smoothing: 0.15, limits: { x: -20, y: -12, width: 40, height: 24 }, layers: ['Ground', 'Walls', 'World', 'Entities'] } },
  {
    name: 'Cameras',
    children: [
      { name: 'VaultCamera', position: [11, -5], camera: { follow: 'Slime', smoothing: 0.4, layers: ['Ground', 'Walls', 'World', 'Entities'], texture: { name: 'Vault', width: 80, height: 48, fps: 10 } } },
      { name: 'GardenCamera', position: [11, 6], camera: { layers: ['Ground', 'Walls', 'World', 'Entities'], texture: { name: 'Garden', width: 80, height: 48, fps: 10 } } },
      { name: 'MapCamera', camera: { zoom: 0.125, layers: ['Walls', 'Map'], texture: { name: 'Map', width: 80, height: 48, fps: 15, transparent: true } } },
    ],
  },
  {
    name: 'Floors', layer: 'Ground',
    children: [
      floor('Hall', -19, -10, 22, 21, 'hall'), floor('Vault', 3, -10, 16, 10, 'plates'), floor('Garden', 3, 2, 16, 9, 'grass'),
      { name: 'Rug', position: [-8.5, 3], z: 1, sprite: { texture: 'sprites/rug.png' } },
    ],
  },
  {
    name: 'Walls',
    children: [
      wall('Left', -20, -12, 1, 25, false), wall('Right', 19, -12, 1, 25, false), wall('Top', -19, -12, 38, 2),
      wall('Middle 1', 2, -12, 1, 7), wall('Middle 2', 2, -3, 1, 8), wall('Middle 3', 2, 7, 1, 4, false), wall('Between', 3, 0, 16, 2), wall('Bottom', -19, 11, 38, 2, false),
    ],
  },
  {
    name: 'Monitor', position: [-8.5, -5.5], layer: 'World', script: { file: 'scripts/monitor.ts' },
    body: { type: 'static', shapes: [{ kind: 'box', width: 5.5, height: 1, offset: [0, -0.5] }] },
    sprite: { texture: 'sprites/monitor.png', anchor: [0.5, 1] },
    children: [
      { name: 'Screen', position: [0, -2.25], z: 1, sprite: { texture: 'camera:Vault' } },
      { name: 'Lines', position: [0, -2.25], z: 2, sprite: { texture: 'sprites/lines.png', size: [5, 3], fit: 'tile', alpha: 0.18 } },
      { name: 'Lamp', position: [2.25, -3.5], z: 3, sprite: { texture: 'sprites/dot.png', tint: '#FF4040' } },
      { name: 'Name', position: [-1.5, -3.5], z: 3, text: { text: 'Vault', size: 0.5, align: 'center' } },
      sign('#F4F1E8', [5, 1]),
    ],
  },
  thing('Plant 1', 'plant', [-17.5, -8], 0.4), thing('Plant 2', 'plant', [0.5, -8], 0.4), thing('Plant 3', 'plant', [-17.5, 9.5], 0.4), thing('Plant 4', 'plant', [0.5, 9.5], 0.4),
  { ...thing('Gem', 'gem', [11, -4], 0.45), children: [sign('#4CC9F0')] },
  {
    name: 'Pond', position: [11, 6.5], layer: 'World', sprite: { texture: 'sprites/pond.png' },
    body: { type: 'static', shapes: [{ kind: 'capsule', radius: 1, height: 3.4, angle: Math.PI / 2 }] },
    children: [
      { name: 'Spout', z: 1, sprite: { texture: 'sprites/spout.png', anchor: [0.5, 1] } },
      {
        name: 'Fountain', position: [0, -0.5], z: 2,
        particles: { texture: 'sprites/dot.png', rate: 60, max: 100, lifetime: 0.9, speed: [2.5, 3.2], angle: [-2, -1.14], acceleration: [0, 7], size: 0.125, color: ['#C8F4FF', '#4CC9F0'] },
      },
      sign('#2A7DA8', [3, 2]),
    ],
  },
  thing('Bush 1', 'bush', [5, 4.5], 0.4), thing('Bush 2', 'bush', [17, 5], 0.4), thing('Bush 3', 'bush', [7, 10], 0.4), thing('Bush 4', 'bush', [15.5, 9.5], 0.4),
  {
    name: 'Slime', position: [8, -6], layer: 'Entities', sprite: { texture: 'sprites/slime.png', anchor: [0.5, 1] }, animator: { autoplay: 'rest' }, script: { file: 'scripts/slime.coffee' },
    children: [sign('#5FBF6A')],
  },
  {
    name: 'Hero', position: [-6, -4.25], layer: 'Entities', sprite: { texture: 'sprites/watchman.png', anchor: [0.5, 1] }, animator: { autoplay: 'idle' }, script: { file: 'scripts/hero.js' },
    body: { fixedRotation: true, shapes: [{ kind: 'circle', radius: 0.35, offset: [0, -0.35], friction: 0 }] },
    children: [sign('#FFD166')],
  },
  { name: 'Map', type: 'Picture', anchor: 'topRight', x: -4, y: 4, texture: 'camera:Map', padding: 2, background: '#10121A' },
  { name: 'Help', type: 'Label', anchor: 'bottom', y: -4, text: 'Arrows or WASD: walk    Space: other camera', fontSize: 8, padding: 2, background: '#10121A', color: '#F4F1E8' },
];

export const SHEETS = {
  'sprites/watchman.sheet': { format: 1, grid: { width: 16, height: 16 }, animations: { idle: { frames: [0], fps: 1 }, walk: { frames: [1, 2, 3, 4], fps: 8 } } },
  'sprites/slime.sheet': { format: 1, grid: { width: 16, height: 16 }, animations: { rest: { frames: [0, 1], fps: 2 }, hop: { frames: [1, 2, 2, 1, 0], fps: 10, loop: false } } },
};
