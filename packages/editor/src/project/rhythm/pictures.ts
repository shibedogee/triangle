/** Draws the pictures of the rhythm template: Pip, his radio, the city at night, and what is on the lanes. */
import type { Bytes } from '../store.ts';

type Context = OffscreenCanvasRenderingContext2D;
type Pair = readonly [number, number];

/** Pixels per meter, so that all stays sharp on large screens. */
const DENSITY = 48;
const TAU = 2 * Math.PI;
const INK = '#1B2036';

async function draw([width, height]: Pair, paint: (context: Context) => void): Promise<Bytes> {
  const canvas = new OffscreenCanvas(Math.round(width * DENSITY), Math.round(height * DENSITY));
  const context = canvas.getContext('2d')!;
  context.scale(DENSITY, DENSITY);
  context.lineCap = context.lineJoin = 'round';
  paint(context);
  return new Uint8Array(await (await canvas.convertToBlob({ type: 'image/png' })).arrayBuffer());
}

const oval = (context: Context, x: number, y: number, rx: number, ry: number, fill: string | CanvasGradient, turn = 0): void => {
  context.fillStyle = fill;
  context.beginPath();
  context.ellipse(x, y, rx, ry, turn, 0, TAU);
  context.fill();
};
/** A closed shape of curves, each with its two handles, filled and with an edge. */
function blob(context: Context, from: Pair, curves: readonly (readonly [number, number, number, number, number, number])[], fill: string, edge = INK, wide = 0.12): void {
  context.beginPath();
  context.moveTo(...from);
  for (const curve of curves) context.bezierCurveTo(...curve);
  context.closePath();
  context.fillStyle = fill;
  context.fill();
  context.strokeStyle = edge;
  context.lineWidth = wide;
  context.stroke();
}
function line(context: Context, points: readonly Pair[], color: string, wide: number): void {
  context.strokeStyle = color;
  context.lineWidth = wide;
  context.beginPath();
  points.forEach(([x, y], index) => (index === 0 ? context.moveTo(x, y) : context.lineTo(x, y)));
  context.stroke();
}
function box(context: Context, x: number, y: number, width: number, height: number, corner: number, fill: string): void {
  context.fillStyle = fill;
  context.beginPath();
  context.roundRect(x, y, width, height, corner);
  context.fill();
}

// Pip. All parts are drawn on a sheet of the same size, so that they fit on each other.

export const PIP: Pair = [5, 5];
const [FEATHER, SHADE, BELLY, BEAK] = ['#4F7DF0', '#3557B8', '#FBE7C2', '#FFB224'];

const body = (context: Context): void => {
  // The tail, the feet, and then the round rest.
  blob(context, [1.3, 3], [[0.7, 3.2, 0.3, 3.9, 0.35, 4.3], [0.9, 4.3, 1.5, 4, 1.9, 3.7]], SHADE);
  for (const x of [2.2, 2.9]) line(context, [[x, 4.2], [x, 4.62], [x + 0.24, 4.7]], '#D9822B', 0.13);
  blob(context, [2.5, 0.75], [[3.75, 0.75, 4.2, 1.7, 4.15, 2.6], [4.1, 3.7, 3.4, 4.35, 2.5, 4.35], [1.6, 4.35, 0.9, 3.7, 0.9, 2.6], [0.9, 1.6, 1.4, 0.75, 2.5, 0.75]], FEATHER);
  blob(context, [2.35, 0.8], [[2.2, 0.5, 1.95, 0.35, 1.7, 0.35], [1.85, 0.6, 1.9, 0.75, 2.05, 0.95]], FEATHER);
  oval(context, 2.95, 3.15, 0.92, 1.05, BELLY);
  blob(context, [1.05, 2.4], [[1.5, 2.2, 2.05, 2.5, 2.1, 3], [2.1, 3.5, 1.6, 3.7, 1.25, 3.6], [1, 3.3, 0.9, 2.8, 1.05, 2.4]], SHADE);
};
const eye = (context: Context, x: number, y: number): void => {
  oval(context, x, y, 0.27, 0.32, '#FFFFFF');
  oval(context, x + 0.07, y + 0.03, 0.15, 0.19, INK);
  oval(context, x + 0.12, y - 0.05, 0.05, 0.06, '#FFFFFF');
};
const cheeks = (context: Context): void => oval(context, 2.55, 2.2, 0.24, 0.15, 'rgb(255 138 150 / .6)');
const FACES: Readonly<Record<string, (context: Context) => void>> = {
  quiet: (context) => {
    for (const x of [2.75, 3.6]) eye(context, x, 1.75);
    blob(context, [3.75, 1.95], [[4.2, 1.9, 4.6, 2.1, 4.75, 2.3], [4.45, 2.45, 4, 2.45, 3.75, 2.35]], BEAK);
    cheeks(context);
  },
  sings: (context) => {
    // Its eyes are shut with joy.
    for (const x of [2.75, 3.6]) line(context, [[x - 0.2, 1.8], [x, 1.62], [x + 0.2, 1.8]], INK, 0.12);
    blob(context, [3.7, 2.2], [[4, 2.35, 4.2, 2.6, 4.35, 2.95], [4, 2.95, 3.7, 2.8, 3.55, 2.5]], '#D9822B');
    blob(context, [3.75, 1.95], [[4.1, 1.6, 4.45, 1.45, 4.8, 1.45], [4.65, 1.9, 4.3, 2.3, 3.75, 2.35]], BEAK);
    cheeks(context);
  },
  oops: (context) => {
    for (const x of [2.75, 3.6]) {
      line(context, [[x - 0.17, 1.58], [x + 0.17, 1.92]], INK, 0.12);
      line(context, [[x + 0.17, 1.58], [x - 0.17, 1.92]], INK, 0.12);
    }
    blob(context, [3.7, 2.15], [[4.1, 2.15, 4.4, 2.4, 4.5, 2.7], [4.2, 2.75, 3.85, 2.65, 3.7, 2.5]], BEAK);
  },
};

// The radio

export const RADIO: Pair = [7, 5];
export const CONE: Pair = [2, 2];

const radio = (context: Context): void => {
  line(context, [[5.9, 1.4], [6.7, 0.15]], '#9AA3B8', 0.1);
  oval(context, 6.7, 0.17, 0.13, 0.13, '#E6E8EE');
  // The handle, the box, and its front.
  context.strokeStyle = INK;
  context.lineWidth = 0.5;
  context.beginPath();
  context.roundRect(2.2, 0.75, 2.6, 1.4, 0.5);
  context.stroke();
  context.strokeStyle = '#C24B4B';
  context.lineWidth = 0.28;
  context.stroke();
  box(context, 0.2, 1.3, 6.6, 3.65, 0.6, INK);
  box(context, 0.32, 1.42, 6.36, 3.41, 0.5, '#E2615A');
  box(context, 0.32, 3.9, 6.36, 0.93, 0.45, '#C24B4B');
  box(context, 0.55, 1.62, 5.9, 0.95, 0.25, INK);
  box(context, 0.65, 1.72, 3.7, 0.75, 0.16, '#FCE6B0');
  for (let mark = 0; mark < 12; mark++) line(context, [[0.9 + mark * 0.29, 1.85], [0.9 + mark * 0.29, mark % 3 === 0 ? 2.2 : 2.05]], '#8A6A3A', 0.05);
  line(context, [[2.9, 1.78], [2.9, 2.42]], '#D93A3A', 0.08);
  for (const x of [4.85, 5.7]) { oval(context, x, 2.1, 0.32, 0.32, '#8E97AC'); line(context, [[x, 2.1], [x + 0.14, 1.9]], INK, 0.08); }
  box(context, 3.1, 3, 0.8, 1.5, 0.12, INK);
  for (let slit = 0; slit < 5; slit++) line(context, [[3.25, 3.2 + slit * 0.27], [3.75, 3.2 + slit * 0.27]], '#FFC94D', 0.09);
};
const cone = (context: Context): void => {
  for (const [radius, color] of [[0.98, INK], [0.88, '#59627A'], [0.78, '#2A3150'], [0.5, '#3D4770'], [0.24, '#9AA3B8']] as const) oval(context, 1, 1, radius, radius, color);
};

// The city

export const CITY: Pair = [40, 22.5];

/** The same city each time. */
function createDice(): () => number {
  let seed = 11;
  return () => (seed = (seed * 48_271) % 2_147_483_647) / 2_147_483_647;
}

const city = (context: Context): void => {
  const dice = createDice();
  const sky = context.createLinearGradient(0, 0, 0, 22.5);
  for (const [at, color] of [[0, '#141A3C'], [0.55, '#3A2F6B'], [0.85, '#8A4B80'], [1, '#C96A78']] as const) sky.addColorStop(at, color);
  context.fillStyle = sky;
  context.fillRect(0, 0, ...CITY);
  for (let star = 0; star < 90; star++) oval(context, dice() * 40, dice() * 11, 0.03 + dice() * 0.05, 0.03 + dice() * 0.05, `rgb(255 255 255 / ${0.3 + dice() * 0.6})`);
  const glow = context.createRadialGradient(5.5, 4.2, 1, 5.5, 4.2, 5);
  glow.addColorStop(0, 'rgb(255 240 200 / .5)');
  glow.addColorStop(1, 'rgb(255 240 200 / 0)');
  oval(context, 5.5, 4.2, 5, 5, glow);
  oval(context, 5.5, 4.2, 1.6, 1.6, '#FFF2CF');
  for (const [x, y, size] of [[5, 3.7, 0.3], [6.2, 4.5, 0.42], [5.1, 5, 0.2]] as const) oval(context, x, y, size, size, '#F0DDB0');
  // Two rows of houses. The nearer one is darker, and more of its windows are lit.
  for (const [color, top, spread, lit] of [['#2E2A5C', 9, 5, 0.25], ['#1D1D42', 12.5, 4, 0.4]] as const) {
    for (let x = -1; x < 40; ) {
      const width = 2.2 + dice() * 2.4;
      const y = top + dice() * spread;
      context.fillStyle = color;
      context.fillRect(x, y, width, 23 - y);
      if (dice() < 0.4) context.fillRect(x + width * 0.3, y - 0.8, 0.12, 0.8);
      for (let row = y + 0.5; row < 21; row += 0.8) {
        for (let column = x + 0.35; column < x + width - 0.5; column += 0.65) if (dice() < lit) box(context, column, row, 0.3, 0.42, 0.04, dice() < 0.8 ? '#FFD37A' : '#9ADCF0');
      }
      x += width + dice() * 0.3;
    }
  }
  // The roof in front, with two poles and the wire between them.
  box(context, -1, 18, 25, 6, 0.1, '#4A3350');
  box(context, -1, 17.6, 25.4, 0.7, 0.15, '#6A4A6A');
  for (let brick = 0; brick < 60; brick++) box(context, dice() * 23, 18.6 + Math.floor(dice() * 6) * 0.65, 0.9, 0.3, 0.06, 'rgb(255 255 255 / .05)');
  for (const x of [1.2, 20.6]) {
    box(context, x - 0.18, 7.6, 0.36, 10.4, 0.1, '#2B2036');
    box(context, x - 0.9, 8, 1.8, 0.28, 0.1, '#2B2036');
    for (const side of [-0.7, 0.7]) box(context, x + side - 0.1, 7.7, 0.2, 0.35, 0.08, '#C9CEDA');
  }
  context.strokeStyle = '#15122A';
  context.lineWidth = 0.13;
  context.beginPath();
  context.moveTo(1.9, 7.8);
  context.quadraticCurveTo(10.9, 13.2, 19.9, 7.8);
  context.stroke();
};
/** Where the wire is lowest, in meters from the middle of the picture. */
export const WIRE: Pair = [-9.1, -0.75];

// What is on the lanes. White, so that each lane can have its color.

export const NOTE: Pair = [2.6, 2.6];

const arrow = (context: Context, color: string): void => {
  context.fillStyle = color;
  context.beginPath();
  context.moveTo(2, 1.3);
  context.lineTo(1.3, 0.65);
  context.lineTo(1.3, 1.05);
  context.lineTo(0.7, 1.05);
  context.lineTo(0.7, 1.55);
  context.lineTo(1.3, 1.55);
  context.lineTo(1.3, 1.95);
  context.closePath();
  context.fill();
};
const note = (context: Context): void => {
  oval(context, 1.3, 1.3, 1.25, 1.25, '#3A3A3A');
  oval(context, 1.3, 1.3, 1.12, 1.12, '#FFFFFF');
  oval(context, 1.3, 1.3, 0.94, 0.94, '#D2D2D2');
  arrow(context, '#2A2A2A');
};
const ring = (context: Context): void => {
  oval(context, 1.3, 1.3, 1.2, 1.2, 'rgb(12 14 34 / .75)');
  context.strokeStyle = '#C9CEDA';
  context.lineWidth = 0.14;
  context.beginPath();
  context.arc(1.3, 1.3, 1.17, 0, TAU);
  context.stroke();
  arrow(context, 'rgb(201 206 218 / .55)');
};
const light = (context: Context): void => {
  const shine = context.createRadialGradient(1.3, 1.3, 0.2, 1.3, 1.3, 1.3);
  shine.addColorStop(0, 'rgb(255 255 255 / 1)');
  shine.addColorStop(0.7, 'rgb(255 255 255 / .55)');
  shine.addColorStop(1, 'rgb(255 255 255 / 0)');
  oval(context, 1.3, 1.3, 1.3, 1.3, shine);
};

export const pictures = async (): Promise<Record<string, Bytes>> => ({
  'sprites/city.png': await draw(CITY, city),
  'sprites/pip.png': await draw(PIP, body),
  ...Object.fromEntries(await Promise.all(Object.entries(FACES).map(async ([name, paint]) => [`sprites/pip-${name}.png`, await draw(PIP, paint)]))),
  'sprites/radio.png': await draw(RADIO, radio),
  'sprites/cone.png': await draw(CONE, cone),
  'sprites/note.png': await draw(NOTE, note),
  'sprites/ring.png': await draw(NOTE, ring),
  'sprites/light.png': await draw(NOTE, light),
  'sprites/panel.png': await draw([0.5, 0.5], (context) => box(context, 0, 0, 0.5, 0.5, 0, '#0C0E22')),
});
/** What the test of the timing shows. */
export const ball = (): Promise<Bytes> => draw([1.2, 1.2], (context) => { oval(context, 0.6, 0.6, 0.58, 0.58, '#B97A12'); oval(context, 0.6, 0.6, 0.5, 0.5, '#FFC94D'); oval(context, 0.43, 0.4, 0.13, 0.1, 'rgb(255 255 255 / .7)'); });
