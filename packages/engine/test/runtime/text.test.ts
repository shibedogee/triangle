import { describe, expect, test } from 'vitest';
import type { MeshDraw } from '../../src/render/types.ts';
import type { TextDef } from '../../src/runtime/text.ts';
import { breakLines, lettersOf } from '../../src/runtime/text-block.ts';
import { FakeTextCanvas, type FakeTexture, STEP, startTestGame } from './fakes.ts';

const font = `info face="Pixel"
common lineHeight=10 base=8
page id=0 file="pixel.png"
char id=65 x=0 y=0 width=6 height=8 xoffset=1 yoffset=2 xadvance=8
char id=66 x=6 y=0 width=6 height=8 xoffset=0 yoffset=2 xadvance=8
kerning first=65 second=66 amount=-2`;

async function start(text: TextDef, project = {}) {
  const canvas = new FakeTextCanvas();
  const result = await startTestGame({
    nodes: [{ name: 'Label', text }, { name: 'Eye', camera: {} }],
    project,
    images: { 'fonts/pixel.png': [64, 64] },
    files: { 'fonts/pixel.fnt': font, 'a.ttf': '' },
    platform: { createCanvas: () => canvas },
  });
  const draws = () => result.renderer.lastPicture!.views[0]!.items as readonly MeshDraw[];
  return { ...result, canvas, draws, text: result.game.scene.find('Label')!.text };
}

describe('text', () => {
  test('is written once and measured in meters', async () => {
    const { text, canvas, game, draws } = await start({ text: 'Hello', size: 1.2, color: '#ff0000' });
    // A letter is half as wide as it is high, and lines are 1.2 times as high as letters.
    expect([text.width, text.height]).toEqual([expect.closeTo(2.5), 1.2]);
    game.advance(STEP);
    game.advance(STEP);
    expect(canvas.written).toEqual(['Hello']);
    const [draw] = draws();
    expect(draw!.tint).toBe(0xff0000);
    // Another color needs no new texture.
    text.color = 0x00ff00;
    game.advance(STEP);
    expect(draws()[0]!.tint).toBe(0x00ff00);
    expect(canvas.written).toHaveLength(1);
    text.text = 'Bye';
    game.advance(STEP);
    expect(canvas.written).toEqual(['Hello', 'Bye']);
  });

  test('begins, ends or is centered at the node', async () => {
    const { text, game, draws } = await start({ text: 'ab\nabcd', size: 1.2 });
    const places = () => {
      game.advance(STEP);
      const { positions } = draws()[0]!.mesh;
      // The middle of each line.
      return [0, 1].map((line) => (positions[line * 8]! + positions[line * 8 + 2]!) / 2);
    };
    expect(places().map((x) => Math.round(x * 10) / 10)).toEqual([0, 0]);
    text.align = 'left';
    expect(places().map((x) => Math.round(x * 10) / 10)).toEqual([0.5, 1]);
    text.align = 'right';
    expect(places().map((x) => Math.round(x * 10) / 10)).toEqual([-0.5, -1]);
    expect(text.bounds).toEqual({ x: -2, y: -1.2, width: 2, height: 2.4 });
  });

  test('appears letter by letter', async () => {
    const { text, canvas, game, draws } = await start({ text: 'ab\ncd', size: 1.2, align: 'left', visibleLetters: 0 });
    const widths = () => {
      game.advance(STEP);
      const mesh = draws()[0]?.mesh;
      return Array.from({ length: (mesh?.vertexCount ?? 0) / 4 }, (_, line) => mesh!.positions[line * 8 + 2]!);
    };
    expect(widths()).toEqual([]);
    text.visibleLetters = 1;
    expect(widths()).toEqual([expect.closeTo(0.5)]);
    text.visibleLetters = 3;
    const [whole, part] = widths();
    expect(whole).toBeGreaterThan(1);
    expect(part).toBeCloseTo(0.5);
    expect(text.letterCount).toBe(4);
    expect(canvas.written).toEqual(['ab', 'cd']);
  });

  test('gets sharp again after the camera has zoomed, and its texture ends with it', async () => {
    const { game, renderer, text } = await start({ text: 'Hi' });
    game.advance(STEP);
    const [first] = renderer.textures;
    game.scene.find('Eye')!.camera.zoom = 4;
    game.advance(STEP);
    game.advance(STEP);
    const second = renderer.textures.at(-1) as FakeTexture;
    expect(second.width).toBeGreaterThan(first!.width * 2);
    expect(first!.destroyed).toBe(true);
    expect(text.width).toBeGreaterThan(0);
    game.scene.find('Label')!.destroy();
    game.advance(STEP);
    expect(second.destroyed).toBe(true);
  });

  test('has an outline in its own color', async () => {
    const { canvas, game, draws } = await start({ text: 'Hi', color: '#ff0000', outline: { color: '#000000', width: 0.05 } });
    game.advance(STEP);
    expect(canvas.written).toEqual(['outline Hi', 'Hi']);
    expect(draws()[0]!.tint).toBe(0xffffff);
  });

  test('uses bitmap fonts', async () => {
    const { text, game, draws, renderer, canvas } = await start({ text: 'ABA', font: 'fonts/pixel.fnt', size: 1, align: 'left' });
    expect(text.width).toBeCloseTo(2.2);
    game.advance(STEP);
    const { mesh } = draws()[0]!;
    expect(mesh.texture).toBe(renderer.textures[0]);
    const lefts = [0, 1, 2].map((letter) => mesh.positions[letter * 8]);
    expect(lefts).toEqual([expect.closeTo(0.1), expect.closeTo(0.6), expect.closeTo(1.5)]);
    expect(canvas.written).toEqual([]);
  });

  test('uses the font of the project', async () => {
    const { requests, text } = await start({ text: 'Hi' }, { text: { font: 'a.ttf' } });
    expect(requests).toContain('http://game.test/play/a.ttf');
    expect(text.font).toBe('a.ttf');
  });

  test('is broken into lines', () => {
    const lines = (text: string, wrap: number | null) =>
      breakLines(text, wrap, (part) => part.length).map(({ letters }) => letters.join(''));
    expect(lines('one two three', null)).toEqual(['one two three']);
    expect(lines('one two three', 7)).toEqual(['one two', 'three']);
    expect(lines('one two  three', 8)).toEqual(['one two', 'three']);
    expect(lines('a\n\nb', 10)).toEqual(['a', '', 'b']);
    expect(lines('abcdefgh ij', 3)).toEqual(['abc', 'def', 'gh', 'ij']);
    expect(lines('世界中的人', 2)).toEqual(['世界', '中的', '人']);
    expect(lines('ab', 0.5)).toEqual(['a', 'b']);
    expect(lettersOf('a👨‍👩‍👧é')).toHaveLength(3);
  });
});
