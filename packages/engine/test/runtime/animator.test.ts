import { describe, expect, test } from 'vitest';
import type { AnimationDef } from '../../src/runtime/files/sheet-file.ts';
import type { NodeDef } from '../../src/runtime/files/scene-file.ts';
import { Node2D } from '../../src/runtime/node.ts';
import type { FakeAudio } from './fakes.ts';
import { startTestGame } from './fakes.ts';

const images = { 'hero.png': [64, 32] } as const;
const sheet = {
  format: 1,
  grid: { width: 16, height: 16 },
  slices: { wave: { x: 1, y: 2, width: 3, height: 4 } },
  animations: { walk: { frames: [0, 1, 2, 5], fps: 10 }, jump: { frames: [3, 'wave'], fps: 10, loop: false } },
};

async function start(animations: Record<string, AnimationDef> = {}, more: Partial<NodeDef> = {}, script?: typeof Node2D) {
  const test = await startTestGame({
    project: { files: ['hero.png', 'hero.sheet'] },
    images,
    files: { 'hero.sheet': JSON.stringify(sheet) },
    scripts: script ? { 'a.ts': script } : {},
    nodes: [
      { name: 'Hero', sprite: { texture: 'hero.png' }, animator: { animations }, ...(script ? { script: { file: 'a.ts' } } : {}), ...more },
    ],
  });
  const { sprite, animator } = test.game.scene.find('Hero')!;
  /** Lets this many tenths of a second pass. */
  const pass = (tenths: number) => {
    for (let i = 0; i < tenths * 2; i++) test.game.advance(0.05);
  };
  return { ...test, sprite, animator, pass, x: () => [sprite.frame?.x, sprite.frame?.y] };
}

test('a part of an image can have edges and an anchor, which sprites take over', async () => {
  const edges = { left: 1, top: 2, right: 1, bottom: 0 };
  const files = { 'hero.sheet': JSON.stringify({ ...sheet, slices: { wave: { ...sheet.slices.wave, edges, anchor: [0.5, 1] } } }) };
  const wave = { texture: 'hero.png', frame: 'wave' };
  const own = { left: 0, top: 0, right: 0, bottom: 0 };
  const { game } = await startTestGame({
    project: { files: ['hero.png', 'hero.sheet'] },
    images,
    files,
    nodes: [{ name: 'A', sprite: wave }, { name: 'B', sprite: { ...wave, edges: own, anchor: [0, 0] } }, { name: 'C', sprite: { texture: 'hero.png' } }],
  });
  const settings = ['A', 'B', 'C'].map((name) => {
    const { sprite } = game.scene.find(name)!;
    return [sprite.edges, sprite.anchor.x, sprite.anchor.y];
  });
  expect(settings).toEqual([[edges, 0.5, 1], [own, 0, 0], [null, 0.5, 0.5]]);
});

test('the file beside an image says how it is drawn and where it is held', async () => {
  const { game, renderer } = await startTestGame({
    project: { files: ['hero.png', 'hero.sheet', 'b.png'] },
    images: { ...images, 'b.png': [8, 8] },
    files: { 'hero.sheet': JSON.stringify({ ...sheet, filter: 'linear', wrap: 'repeat', anchor: [0.5, 1] }) },
    nodes: [{ name: 'A', sprite: { texture: 'hero.png' } }, { name: 'B', sprite: { texture: 'b.png' } }, { name: 'C', sprite: { texture: 'hero.png', anchor: [0, 0] } }],
  });
  expect(['A', 'B', 'C'].map((name) => { const { x, y } = game.scene.find(name)!.sprite.anchor; return [x, y]; })).toEqual([[0.5, 1], [0.5, 0.5], [0, 0]]);
  expect(renderer.textures.map(({ options }) => options)).toEqual(expect.arrayContaining([{ filter: 'linear', wrap: 'repeat' }, { filter: 'nearest' }]));
});

describe('animations', () => {
  test('come from the file beside the image and go around', async () => {
    const { animator, pass, x } = await start();
    expect(animator.names).toEqual(['walk', 'jump']);
    void animator.play('walk');
    expect([animator.current, animator.playing, animator.frame]).toEqual(['walk', true, 0]);
    expect(x()).toEqual([0, 0]);
    pass(2);
    expect(x()).toEqual([32, 0]);
    pass(1);
    expect(x()).toEqual([16, 16]);
    pass(1);
    expect(x()).toEqual([0, 0]);
    pass(8);
    expect(animator.frame).toBe(0);
  });

  test('go on when they are played again, unless they shall restart', async () => {
    const { animator, pass } = await start();
    void animator.play('walk');
    pass(2);
    void animator.play('walk');
    expect(animator.frame).toBe(2);
    void animator.play('walk', { restart: true });
    expect(animator.frame).toBe(0);
  });

  test('end, tell it, and play the next one', async () => {
    const { animator, pass, sprite } = await start();
    const log: string[] = [];
    animator.onFinish((name) => log.push(`finished ${name}`));
    void animator.play('jump', { next: 'walk' }).then(() => log.push('done'));
    pass(1);
    expect(sprite.frame).toEqual(sheet.slices.wave);
    pass(1);
    await Promise.resolve();
    expect(log).toEqual(['finished jump', 'done']);
    expect([animator.current, animator.frame]).toEqual(['walk', 0]);
    void animator.play('jump');
    pass(5);
    expect([animator.current, animator.frame, animator.playing]).toEqual(['jump', 1, false]);
  });

  test('go backwards, forth and back, faster, and with a time for each frame', async () => {
    const { animator, pass } = await start({
      swing: { frames: [0, 1, 2], loop: 'pingPong' },
      odd: { frames: [0, 1, 2], durations: [0.3, 0.1, 0.1] },
      one: { frames: [4], loop: 'pingPong' },
    });
    const frames = (count: number) => Array.from({ length: count }, () => (pass(1), animator.frame));
    void animator.play('walk', { speed: -1 });
    expect(animator.frame).toBe(3);
    expect(frames(4)).toEqual([2, 1, 0, 3]);
    void animator.play('swing');
    expect(frames(6)).toEqual([1, 2, 1, 0, 1, 2]);
    void animator.play('odd');
    expect(frames(5)).toEqual([0, 0, 1, 2, 0]);
    void animator.play('walk');
    animator.speed = 2;
    expect(frames(2)).toEqual([2, 0]);
    void animator.play('one');
    expect(frames(2)).toEqual([0, 0]);
  });

  test('can be held, stopped and set to a frame', async () => {
    const { animator, pass } = await start();
    void animator.play('walk');
    pass(1);
    animator.pause();
    expect(animator.playing).toBe(false);
    pass(3);
    expect(animator.frame).toBe(1);
    animator.resume();
    pass(1);
    expect(animator.frame).toBe(2);
    animator.frame = 0;
    pass(1);
    expect(animator.frame).toBe(1);
    animator.stop();
    expect([animator.frame, animator.playing, animator.current]).toEqual([0, false, 'walk']);
    expect(() => (animator.frame = 9)).toThrow('"walk" has the frames 0 to 3, and no 9');
  });

  test('make sounds, call methods and tell listeners at their frames', async () => {
    const calls: string[] = [];
    class Hero extends Node2D {
      override onReady(): void {
        this.animator.onEvent((event, animation) => calls.push(`${animation}: ${event}`));
      }
      step(): void {
        calls.push(`step at ${this.animator.frame}`);
      }
    }
    const { animator, pass, errors } = await start(
      {
        run: {
          frames: [0, 1, 2],
          events: [{ frame: 0, call: 'step' }, { frame: 1, event: 'dust', play: 'step.wav' }, { frame: 2, call: 'nothing' }],
        },
      },
      {},
      Hero,
    );
    void animator.play('run');
    pass(3);
    expect(calls).toEqual(['step at 0', 'run: dust', 'step at 0']);
    expect(errors.map(({ message }) => message)).toEqual([
      'a.ts: an animation event of "Hero" failed: The script has no method "nothing"',
    ]);
  });

  test('play their sounds', async () => {
    const { FakeAudio: Audio } = await import('./fakes.ts');
    const audio: FakeAudio = new Audio();
    const { game } = await startTestGame({
      images,
      platform: { createAudio: async () => audio },
      nodes: [
        {
          name: 'Hero',
          sprite: { texture: 'hero.png' },
          animator: {
            autoplay: 'run',
            animations: { run: { frames: [{ x: 0, y: 0, width: 1, height: 1 }], events: [{ frame: 0, play: 'step.wav' }] } },
          },
        },
      ],
    });
    game.advance(0.01);
    expect(audio.log).toContain('play step.wav');
  });

  test('say what is wrong', async () => {
    const { animator } = await start();
    expect(() => animator.play('fly')).toThrow('"Hero" has no animation "fly". It has: walk, jump');
    expect(() => animator.define('x', { frames: [] })).toThrow('"Hero": animations.x.frames must have at least 1 item');
    await expect(startTestGame({ nodes: [{ name: 'A', animator: {} }] })).rejects.toThrow(
      'scenes/test.scene: nodes[0].animator needs a sprite on the same node',
    );
  });
});
