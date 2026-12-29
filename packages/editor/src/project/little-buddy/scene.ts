/** The room of Little Buddy: a round character whose parts are separate pictures. */
import type { TimelineAnimation, TimelineKey, TimelineTrack, TimelineValue } from 'triangle/editor';
import type { NodeDef } from 'triangle/files';

export const LAYERS = [{ name: 'Background', z: 0 }, { name: 'World', z: 10 }, { name: 'Entities', z: 20 }, { name: 'UI', z: 30 }];
/** Meters from the middle of the room to its floor and walls. */
export const FLOOR = 9.25;
export const WALL = 18.5;

const PARTS = ['orb', 'arm', 'hand', 'leg', 'foot', 'eye', 'pupil', 'smile', 'gasp'] as const;
export type PartName = (typeof PARTS)[number];
export const partPath = (part: PartName): string => `sprites/buddy/${part}.png`;
const THINGS = ['sprites/wall.png', 'sprites/crate.png', 'sprites/beachball.png', 'sprites/star.png'];
export const IMAGES: readonly string[] = [...PARTS.map(partPath), ...THINGS];

/** The width and height of each part in meters, and which point of it is on its joint. */
export const SIZES: Readonly<Record<PartName, readonly [size: readonly [number, number], anchor: readonly [number, number]]>> = {
  orb: [[2.6, 2.6], [0.5, 0.5]], eye: [[0.5, 0.62], [0.5, 0.5]], pupil: [[0.24, 0.3], [0.5, 0.5]],
  smile: [[0.9, 0.36], [0.5, 0.5]], gasp: [[0.4, 0.5], [0.5, 0.5]],
  arm: [[0.42, 0.95], [0.5, 0.15]], hand: [[0.6, 1], [0.5, 0.15]], leg: [[0.46, 0.8], [0.5, 0.2]], foot: [[0.8, 0.7], [0.5, 0.22]],
};
const sprite = (part: PartName) => ({ texture: partPath(part), size: SIZES[part][0], anchor: SIZES[part][1] });

/** An upper arm, a leg, a hand or a foot. It is in the world of physics only while he is limp. */
const limb = (name: string, part: PartName, position: readonly [number, number], z: number, radius: number, length: number, children?: readonly NodeDef[]): NodeDef => ({
  name, position, z, sprite: sprite(part),
  body: { angularDamping: 4, shapes: [{ kind: 'capsule', radius, height: length + 2 * radius, offset: [0, length / 2], density: 1.6, friction: 0.5, bounce: 0.3, category: 'Buddy', collidesWith: ['Default'] }] },
  pointer: { area: 'body', draggable: true, cursor: 'grab' }, ...(children && { children }),
});
const arm = (side: 'L' | 'R', x: number, z: number): NodeDef => limb(`Arm${side}`, 'arm', [x, 0.1], z, 0.19, 0.6, [limb(`Hand${side}`, 'hand', [0, 0.65], 0, 0.24, 0.45)]);
const leg = (side: 'L' | 'R', x: number): NodeDef => limb(`Leg${side}`, 'leg', [x, 1.1], -1, 0.2, 0.4, [limb(`Foot${side}`, 'foot', [0, 0.55], 0, 0.22, 0.28)]);
const eye = (side: 'L' | 'R', x: number): NodeDef => ({ name: `Eye${side}`, position: [x, -0.25], sprite: sprite('eye'), children: [{ name: 'Pupil', sprite: sprite('pupil') }] });

// How he moves

const LIMBS = ['ArmL', 'HandL', 'ArmR', 'HandR', 'LegL', 'FootL', 'LegR', 'FootR'] as const;
/** The rotation of each limb. Those that are left out hang straight down. */
type Pose = Partial<Readonly<Record<(typeof LIMBS)[number], number>>>;
const RELAXED: Pose = { ArmL: 0.35, HandL: 0.1, ArmR: -0.35, HandR: -0.1 };

const track = (property: string, keys: readonly (readonly [time: number, value: TimelineValue])[], node?: string): TimelineTrack => ({
  ...(node !== undefined && { node }), property, keys: keys.map(([time, value]): TimelineKey => ({ time, value, ease: 'sineInOut' })),
});
/** Every limb gets a track, so that no animation leaves one where another has put it. */
const poses = (...list: readonly (readonly [time: number, pose: Pose])[]): TimelineTrack[] =>
  LIMBS.map((name) => track('rotation', list.map(([time, pose]) => [time, pose[name] ?? 0]), name));
const bob = (...list: readonly (readonly [time: number, y: number])[]): TimelineTrack => track('position', list.map(([time, y]) => [time, [0, y]]), 'Orb');
const eyes = (...list: readonly (readonly [time: number, height: number])[]): TimelineTrack[] =>
  ['EyeL', 'EyeR'].map((name) => track('scale', list.map(([time, height]) => [time, [1, height]]), name));
const surprise: TimelineTrack[] = [track('visible', [[0, false]], 'Smile'), track('visible', [[0, true]], 'Gasp')];

const step: Pose = { ArmL: 0.7, HandL: -0.4, ArmR: 0.1, HandR: -0.5, LegL: 0.45, FootL: 0.1, LegR: -0.35, FootR: 0.5 };
const otherStep: Pose = { ArmL: -0.1, HandL: 0.5, ArmR: -0.7, HandR: 0.4, LegL: 0.35, FootL: -0.5, LegR: -0.45, FootR: -0.1 };
const up = (hand: number): Pose => ({ ...RELAXED, ArmR: -2.5, HandR: hand });
const folded: Pose = { ArmL: 0.9, HandL: 0.4, ArmR: -0.9, HandR: -0.4, LegL: 1.45, FootL: -2, LegR: -1.45, FootR: 2 };

export const animations: Readonly<Record<string, TimelineAnimation>> = {
  idle: {
    duration: 3, loop: true,
    tracks: [
      ...poses([0, RELAXED], [1.5, { ...RELAXED, ArmL: 0.45, ArmR: -0.45 }], [3, RELAXED]), bob([0, 0], [1.5, 0.07], [3, 0]),
      ...eyes([0, 1], [2.3, 1], [2.38, 0.1], [2.46, 1]),
    ],
  },
  walk: { duration: 0.7, loop: true, tracks: [...poses([0, step], [0.35, otherStep], [0.7, step]), bob([0, 0.04], [0.175, -0.08], [0.35, 0.04], [0.525, -0.08], [0.7, 0.04])] },
  wave: { duration: 1.8, tracks: [...poses([0, up(-0.5)], [0.3, up(0.4)], [0.6, up(-0.5)], [0.9, up(0.4)], [1.2, up(-0.5)], [1.5, up(0.4)], [1.8, up(-0.1)]), bob([0, 0])] },
  limp: { tracks: [...surprise, ...eyes([0, 1.15])] },
  bump: { duration: 0.35, tracks: [...surprise, ...eyes([0, 0.1])] },
  getUp: { duration: 0.9, tracks: [...poses([0, folded], [0.4, folded], [0.8, RELAXED]), bob([0, 0])] },
};

const buddy: NodeDef = {
  name: 'Buddy', position: [0, FLOOR - 2.15], layer: 'Entities', drawsAsOne: true, script: { file: 'scripts/buddy.ts' },
  body: { angularDamping: 1, shapes: [{ kind: 'circle', radius: 1.3, density: 0.6, friction: 0.5, bounce: 0.65, rollingResistance: 0.05, category: 'Buddy', collidesWith: ['Default'] }] },
  pointer: { area: 'body', draggable: true, cursor: 'grab' },
  timeline: { animations, autoplay: 'idle', fade: 0.25 },
  children: [
    leg('L', -0.55), leg('R', 0.55), arm('L', -1.15, -1),
    { name: 'Orb', sprite: sprite('orb'), children: [eye('L', -0.38), eye('R', 0.38), { name: 'Smile', position: [0, 0.38], sprite: sprite('smile') }, { name: 'Gasp', position: [0, 0.42], visible: false, sprite: sprite('gasp') }] },
    arm('R', 1.15, 1),
  ],
};

const block = (name: string, x: number, y: number, width: number, height: number): NodeDef => ({
  name, position: [x, y], sprite: { texture: 'sprites/wall.png', size: [width, height], fit: 'tile' }, body: { type: 'static', shapes: [{ kind: 'box', width, height, friction: 0.6 }] },
});
const crate = (index: number, x: number, y: number): NodeDef => ({
  name: `Crate ${index}`, position: [x, y], layer: 'Entities', sprite: { texture: 'sprites/crate.png', size: [1.4, 1.4] },
  body: { shapes: [{ kind: 'box', width: 1.4, height: 1.4, density: 0.3, friction: 0.6, bounce: 0.1 }] }, pointer: { draggable: true, cursor: 'grab' },
});

export const nodes: readonly NodeDef[] = [
  { name: 'MainCamera', camera: {} },
  { name: 'Hint', position: [0, -8.6], layer: 'Background', text: { text: 'Pick him up, swing him around, and let go.', size: 0.9, color: '#5C6B8A' } },
  {
    name: 'Room', layer: 'World',
    children: [
      block('Floor', 0, FLOOR + 3, 60, 6), block('Ceiling', 0, -14, 60, 6), block('Left wall', -WALL - 3, 0, 6, 40), block('Right wall', WALL + 3, 0, 6, 40), block('Shelf', 11, 2.5, 7, 0.6),
    ],
  },
  crate(1, 10.2, 1.5), crate(2, 11.8, 1.5), crate(3, 11, 0.1),
  {
    name: 'Beach ball', position: [-10, 8], layer: 'Entities', sprite: { texture: 'sprites/beachball.png', size: [2, 2] },
    body: { shapes: [{ kind: 'circle', radius: 1, density: 0.1, bounce: 0.8, friction: 0.4 }] }, pointer: { draggable: true, cursor: 'grab' },
  },
  buddy,
  {
    name: 'Stars', layer: 'UI',
    particles: { texture: 'sprites/star.png', rate: 0, lifetime: [0.4, 0.8], speed: [3, 7], acceleration: [0, 9], spin: [-6, 6], size: [0.6, 0.2], alpha: [1, 0] },
  },
];
