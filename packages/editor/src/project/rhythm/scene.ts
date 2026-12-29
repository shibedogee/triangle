/** The scenes of the rhythm template: a roof at night with four lanes, and the test of the timing. */
import type { NodeDef, ProjectFile } from 'triangle/files';
import { CITY, CONE, NOTE, PIP, RADIO, WIRE } from './pictures.ts';

type Actions = NonNullable<NonNullable<ProjectFile['input']>['actions']>;

/** All sizes are made for a picture of 1280 × 720 pixels, with 32 of them in a meter. */
export interface Scale {
  /** Pixels of the user interface. */
  readonly size: (pixels: number) => number;
  readonly zoom: number;
}
export function scaleOf(height: number, pixelsPerMeter: number): Scale {
  return { size: (pixels) => Math.round((pixels * height) / 720), zoom: height / pixelsPerMeter / 22.5 };
}

const button = (...bindings: NonNullable<Extract<Actions[string], { kind: 'button' }>['bindings']>): Actions[string] => ({ kind: 'button', bindings });
export const ACTIONS: Actions = {
  left: button('ArrowLeft', 'KeyD', { gamepadButton: 14 }),
  down: button('ArrowDown', 'KeyF', { gamepadButton: 13 }),
  up: button('ArrowUp', 'KeyJ', { gamepadButton: 12 }),
  right: button('ArrowRight', 'KeyK', { gamepadButton: 15 }),
  start: button('Enter', 'Space', { gamepadButton: 0 }, { mouse: 0 }, { touch: 'left' }, { touch: 'right' }),
  pause: button('Escape', { gamepadButton: 9 }),
  timing: button('KeyT', { gamepadButton: 8 }),
};
export const TIMING_ACTIONS: Actions = {
  timing_tap: button('Space', { gamepadButton: 0 }, { mouse: 0 }, { touch: 'left' }, { touch: 'right' }),
  timing_back: button('Escape', { gamepadButton: 1 }),
};

/** The middle of the lanes, and how far they are apart, as in the script of the stage. */
const [LANES, WIDTH, GOAL] = [10.5, 3.2, -7];
const COLORS = ['#FF8A5C', '#4CC9F0', '#7BD88F', '#FFC94D'];
/** Which way the arrow of each lane is turned. */
const TURNS = [Math.PI, Math.PI / 2, -Math.PI / 2, 0];

const face = (name: string): NodeDef => ({ name, visible: name === 'Quiet', sprite: { texture: `sprites/pip-${name.toLowerCase()}.png`, size: PIP, anchor: [0.5, 0.93] } });
const cone = (name: string, x: number): NodeDef => ({ name, position: [x, -1.75], sprite: { texture: 'sprites/cone.png', size: CONE } });

export const stage = ({ size, zoom }: Scale): NodeDef[] => [
  { name: 'MainCamera', camera: { zoom } },
  { name: 'City', layer: 'Background', sprite: { texture: 'sprites/city.png', size: CITY } },
  { name: 'Radio', position: [WIRE[0], 6.5], layer: 'World', sprite: { texture: 'sprites/radio.png', size: RADIO, anchor: [0.5, 1] }, script: { file: 'scripts/radio.dart' }, children: [cone('Left', -1.95), cone('Right', 1.95)] },
  { name: 'Pip', position: WIRE, layer: 'Entities', drawsAsOne: true, sprite: { texture: 'sprites/pip.png', size: PIP, anchor: [0.5, 0.93] }, script: { file: 'scripts/pip.coffee' }, children: [face('Quiet'), face('Sings'), face('Oops')] },
  {
    name: 'Lanes', position: [LANES, 0], layer: 'World', sprite: { texture: 'sprites/panel.png', size: [4 * WIDTH + 0.6, CITY[1]], alpha: 0.66 },
    children: TURNS.map((rotation, lane) => ({
      name: `Ring ${lane + 1}`, position: [(lane - 1.5) * WIDTH, GOAL], rotation, sprite: { texture: 'sprites/ring.png', size: NOTE }, script: { file: 'scripts/ring.js', props: { lane } },
      children: [{ name: 'Light', opacity: 0, sprite: { texture: 'sprites/light.png', size: NOTE, tint: COLORS[lane]!, blend: 'add' } }],
    })),
  },
  { name: 'Stage', position: [LANES, 0], layer: 'Entities', script: { file: 'scripts/stage.ts' } },
  { name: 'Judgement', type: 'Label', anchor: 'center', x: size(LANES * 32), y: size(40), text: '', align: 'center', fontSize: size(44), color: '#FFFFFF' },
  { name: 'Exactly', type: 'Label', anchor: 'center', x: size(LANES * 32), y: size(82), text: '', align: 'center', fontSize: size(22), color: '#C9CEDA' },
  { name: 'Points', type: 'Label', x: size(24), y: size(16), text: '0', fontSize: size(40), color: '#FFC94D' },
  { name: 'Combo', type: 'Label', x: size(24), y: size(64), text: '', fontSize: size(22), color: '#E6E8EE' },
  { name: 'Message', type: 'Label', anchor: 'center', x: size(WIRE[0] * 32), y: size(286), text: 'Press Enter, and sing along with Pip\nArrow keys, or D F J K, or touch the lanes\nT sets the timing of the sound', align: 'center', fontSize: size(24), color: '#FFFFFF' },
];

export const NOTE_PREFAB: NodeDef = { name: 'Note', sprite: { texture: 'sprites/note.png', size: NOTE } };

/** `next` is the scene that it goes to afterwards. */
export const timing = ({ size, zoom }: Scale, next: string): NodeDef[] => [
  { name: 'MainCamera', camera: { zoom } },
  { name: 'Timing', script: { file: 'scripts/timing.ts', props: { next } } },
  { name: 'Ball', position: [0, -1], visible: false, sprite: { texture: 'sprites/ball.png', size: [1.2, 1.2] } },
  { name: 'Words', type: 'Label', anchor: 'center', y: size(70), text: '', align: 'center', fontSize: size(28), color: '#FFFFFF' },
  {
    name: 'Buttons', type: 'Row', anchor: 'bottom', y: size(-60), gap: size(16),
    children: [
      { name: 'Again', type: 'Button', text: 'Tap again', fontSize: size(22) },
      { name: 'Reset', type: 'Button', text: 'Back to 0 ms', fontSize: size(22) },
      { name: 'Back', type: 'Button', text: 'Done', fontSize: size(22), background: '#2F6FED' },
    ],
  },
];
