/** A room with a hero, a crowd that follows, a guard who looks out, and a gate. */
import type { NodeDef } from 'triangle/files';
import baked from './baked.json' with { type: 'json' };

type Pair = readonly [number, number];

const wall = (name: string, x: number, y: number, width: number, height: number, rotation = 0): NodeDef => ({
  name, position: [x, y], ...(rotation !== 0 && { rotation }), sprite: { texture: 'sprites/wall.png', size: [width, height], fit: 'tile' },
  body: { type: 'static', shapes: [{ kind: 'box', width, height }] },
});
const pillar = (name: string, x: number, y: number, radius: number): NodeDef => ({
  name, position: [x, y], sprite: { texture: 'sprites/pillar.png', size: [2 * radius, 2 * radius] }, body: { type: 'static', shapes: [{ kind: 'circle', radius }] },
});

export const AREA: readonly Pair[] = [[-20, -11.25], [20, -11.25], [20, 11.25], [-20, 11.25]];

export const nodes: readonly NodeDef[] = [
  { name: 'MainCamera', camera: {} },
  {
    name: 'Ground', layer: 'Background', sprite: { texture: 'sprites/floor.png', size: [40, 22.5], fit: 'tile' },
    navmesh: { area: AREA, clearance: 0.6, baked: baked as unknown as NonNullable<NonNullable<NodeDef['navmesh']>['baked']> },
  },
  {
    name: 'Walls', layer: 'World',
    children: [
      wall('Top', 0, -10.75, 40, 1), wall('Bottom', 0, 10.75, 40, 1), wall('Left', -19.5, 0, 1, 20.5), wall('Right', 19.5, 0, 1, 20.5),
      wall('Hall', -8, -3.75, 1, 13), wall('Room 1', 4, 0.25, 1, 5.5), wall('Room 2', 4, 8.375, 1, 3.75), wall('Room 3', 8.5, -3, 10, 1),
      wall('Block', -2, -5, 2.5, 2.5, Math.PI / 4), pillar('Pillar', -14, 5, 1.5), pillar('Pillar 2', 12, -7, 1.2),
    ],
  },
  {
    name: 'Gate', position: [4, 4.75], layer: 'World', script: { file: 'scripts/gate.dart' },
    children: [{ name: 'Bars', sprite: { texture: 'sprites/gate.png', size: [0.5, 3.5], fit: 'tile' }, body: { type: 'static', shapes: [{ kind: 'box', width: 0.5, height: 3.5 }] } }],
  },
  { name: 'Crowd', script: { file: 'scripts/crowd.ts' } },
  { name: 'Flag', position: [-14, -7], layer: 'World', sprite: { texture: 'sprites/flag.png', size: [0.8, 0.8] } },
  {
    name: 'Guard', position: [12, 5], layer: 'Entities', sprite: { texture: 'sprites/guard.png', size: [1.2, 1.2] }, agent: { speed: 4, arriveDistance: 1.3 }, script: { file: 'scripts/guard.coffee' },
    children: [{ name: 'Sign', position: [0, -1.2], layer: 'UI', text: { text: '?', size: 0.9 } }],
  },
  {
    name: 'Hero', position: [-14, -7], layer: 'Entities', z: 1, sprite: { texture: 'sprites/hero.png', size: [1, 1] }, agent: { speed: 6 },
    body: { type: 'kinematic', shapes: [{ kind: 'circle', radius: 0.5 }] }, script: { file: 'scripts/hero.js' },
  },
  { name: 'Help', type: 'Label', anchor: 'bottom', y: -5, text: 'Click to walk. The space bar opens and closes the gate.', fontSize: 18, color: '#C9CEDA' },
];

export const CHICK: NodeDef = {
  name: 'Chick', layer: 'Entities', sprite: { texture: 'sprites/chick.png', size: [0.6, 0.6] }, agent: { speed: 5 },
  body: { fixedRotation: true, linearDamping: 5, shapes: [{ kind: 'circle', radius: 0.3, friction: 0 }] },
};
