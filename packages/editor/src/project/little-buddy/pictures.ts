/** Draws the pictures of Little Buddy, each on its own, and of the things in his room. */
import type { Bytes } from '../store.ts';
import { partPath, type PartName, SIZES } from './scene.ts';

type Context = OffscreenCanvasRenderingContext2D;

const [BODY, SHADE, EDGE, SHOE, SHOE_EDGE, INK] = ['#58D0E8', '#36A9CC', '#1C6E8C', '#F5A742', '#A8641A', '#1B2436'];
/** Pixels per meter, so that he stays sharp on large screens. */
const DENSITY = 80;

async function draw(width: number, height: number, density: number, paint: (context: Context) => void): Promise<Bytes> {
  const canvas = new OffscreenCanvas(Math.round(width * density), Math.round(height * density));
  const context = canvas.getContext('2d')!;
  context.scale(density, density);
  context.lineCap = context.lineJoin = 'round';
  paint(context);
  return new Uint8Array(await (await canvas.convertToBlob({ type: 'image/png' })).arrayBuffer());
}

const oval = (context: Context, x: number, y: number, rx: number, ry: number, fill: string | CanvasGradient): void => {
  context.fillStyle = fill;
  context.beginPath();
  context.ellipse(x, y, rx, ry, 0, 0, 2 * Math.PI);
  context.fill();
};
/** A round bar with an edge. The places are in meters from the top left. */
function bar(context: Context, x: number, from: number, to: number, width: number, fill: string, edge: string): void {
  for (const [color, wide] of [[edge, width], [fill, width - 0.1]] as const) {
    context.strokeStyle = color;
    context.lineWidth = wide;
    context.beginPath();
    context.moveTo(x, from);
    context.lineTo(x, to);
    context.stroke();
  }
}

const PAINT: Readonly<Record<PartName, (context: Context, width: number, height: number) => void>> = {
  orb: (context, width) => {
    const middle = width / 2;
    oval(context, middle, middle, middle, middle, EDGE);
    const light = context.createRadialGradient(middle * 0.7, middle * 0.55, 0.1, middle, middle, middle);
    light.addColorStop(0, '#A6F0FA');
    light.addColorStop(0.45, BODY);
    light.addColorStop(1, SHADE);
    oval(context, middle, middle, middle - 0.06, middle - 0.06, light);
    for (const side of [-1, 1]) oval(context, middle + side * 0.78, middle + 0.24, 0.2, 0.12, 'rgb(255 140 150 / .55)');
    oval(context, middle * 0.62, middle * 0.4, 0.3, 0.14, 'rgb(255 255 255 / .5)');
  },
  arm: (context, width, height) => bar(context, width / 2, 0.21, height - 0.21, 0.38, SHADE, EDGE),
  leg: (context, width, height) => bar(context, width / 2, 0.23, height - 0.23, 0.42, SHADE, EDGE),
  hand: (context, width, height) => {
    bar(context, width / 2, 0.2, height - 0.35, 0.36, SHADE, EDGE);
    oval(context, width / 2, height - 0.3, 0.3, 0.3, EDGE);
    oval(context, width / 2, height - 0.3, 0.245, 0.245, BODY);
  },
  foot: (context, width, height) => {
    bar(context, width / 2, 0.2, height - 0.3, 0.38, SHADE, EDGE);
    for (const [color, inset] of [[SHOE_EDGE, 0], [SHOE, 0.055]] as const) {
      context.fillStyle = color;
      context.beginPath();
      context.roundRect(0.02 + inset, height - 0.4 + inset, width - 0.04 - 2 * inset, 0.4 - 2 * inset, [0.24, 0.24, 0.1, 0.1]);
      context.fill();
    }
  },
  eye: (context, width, height) => {
    oval(context, width / 2, height / 2, width / 2, height / 2, EDGE);
    oval(context, width / 2, height / 2, width / 2 - 0.04, height / 2 - 0.04, '#FFFFFF');
  },
  pupil: (context, width, height) => {
    oval(context, width / 2, height / 2, width / 2, height / 2, INK);
    oval(context, width * 0.36, height * 0.3, 0.04, 0.05, '#FFFFFF');
  },
  smile: (context, width) => {
    context.strokeStyle = INK;
    context.lineWidth = 0.09;
    context.beginPath();
    context.arc(width / 2, -0.3, 0.55, 0.28 * Math.PI, 0.72 * Math.PI);
    context.stroke();
  },
  gasp: (context, width, height) => {
    oval(context, width / 2, height / 2, width / 2, height / 2, INK);
    oval(context, width / 2, height * 0.68, width * 0.28, height * 0.2, '#F2788A');
  },
};

export async function pictures(): Promise<Record<string, Bytes>> {
  const parts = Object.entries(PAINT).map(async ([name, paint]) => {
    const [[width, height]] = SIZES[name as PartName];
    return [partPath(name as PartName), await draw(width, height, DENSITY, (context) => paint(context, width, height))] as const;
  });
  const things: Readonly<Record<string, Promise<Bytes>>> = {
    'sprites/wall.png': draw(2, 2, 32, (context) => {
      context.fillStyle = '#39435C';
      context.fillRect(0, 0, 2, 2);
      context.fillStyle = '#434E6A';
      for (const [x, y] of [[0, 0], [1, 1]] as const) context.fillRect(x + 0.04, y + 0.04, 0.92, 0.92);
      context.fillStyle = '#3E4863';
      for (const [x, y] of [[1, 0], [0, 1]] as const) context.fillRect(x + 0.04, y + 0.04, 0.92, 0.92);
    }),
    'sprites/crate.png': draw(1.4, 1.4, DENSITY, (context) => {
      context.fillStyle = '#7D5A33';
      context.fillRect(0, 0, 1.4, 1.4);
      context.fillStyle = '#C79A60';
      context.fillRect(0.1, 0.1, 1.2, 1.2);
      context.strokeStyle = '#7D5A33';
      context.lineWidth = 0.14;
      context.beginPath();
      context.moveTo(0.16, 0.16);
      context.lineTo(1.24, 1.24);
      context.stroke();
    }),
    'sprites/beachball.png': draw(2, 2, DENSITY, (context) => {
      ['#F25F5C', '#FFFFFF', '#FFE066', '#FFFFFF', '#50B878', '#FFFFFF'].forEach((color, index) => {
        context.fillStyle = color;
        context.beginPath();
        context.moveTo(1, 1);
        context.arc(1, 1, 0.98, (index * Math.PI) / 3, ((index + 1) * Math.PI) / 3);
        context.fill();
      });
      oval(context, 1, 1, 0.2, 0.2, '#FFFFFF');
      context.strokeStyle = '#5B6478';
      context.lineWidth = 0.05;
      context.beginPath();
      context.arc(1, 1, 0.97, 0, 2 * Math.PI);
      context.stroke();
    }),
    'sprites/star.png': draw(1, 1, 64, (context) => {
      context.fillStyle = '#FFD95A';
      context.beginPath();
      for (let index = 0; index < 10; index++) {
        const [angle, far] = [(index * Math.PI) / 5 - Math.PI / 2, index % 2 === 0 ? 0.48 : 0.21];
        context.lineTo(0.5 + far * Math.cos(angle), 0.5 + far * Math.sin(angle));
      }
      context.fill();
    }),
  };
  return Object.fromEntries([...(await Promise.all(parts)), ...(await Promise.all(Object.entries(things).map(async ([path, bytes]) => [path, await bytes] as const)))]);
}
