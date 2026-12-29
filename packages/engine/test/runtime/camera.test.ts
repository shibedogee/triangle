import { describe, expect, test } from 'vitest';
import type { CameraDef } from '../../src/runtime/camera.ts';
import type { NodeDef } from '../../src/runtime/files/scene-file.ts';
import type { ProjectFile } from '../../src/runtime/files/project-file.ts';
import { STEP, startTestGame } from './fakes.ts';

const ball = { shapes: [{ kind: 'circle', radius: 0.5 }] } as const;

const start = (nodes: NodeDef[], project: Partial<ProjectFile> = {}) =>
  startTestGame({ nodes, project: { world: { gravity: [0, 0] }, ...project } });

/** A game with a node to follow at (0, 0). */
const startFollowing = (camera: CameraDef, target: Partial<NodeDef> = {}) =>
  start([
    { name: 'Camera', position: [50, 50], camera: { follow: 'Target', ...camera } },
    { name: 'Target', ...target },
  ]);

describe('what the camera shows', () => {
  test('1280 x 720 at 32 pixels per meter is 40 x 22.5 m, and zoom divides it', async () => {
    const { game, renderer } = await start([{ name: 'C', position: [3, 4], rotation: 0.5, camera: {} }]);
    game.advance(STEP);
    const { rotation, ...rest } = renderer.lastFrame.camera;
    expect(rest).toEqual({ x: 3, y: 4, width: 40, height: 22.5 });
    expect(rotation).toBeCloseTo(0.5);
    game.scene.find('C')!.camera.zoom = 2;
    game.advance(STEP);
    expect(renderer.lastFrame.camera).toMatchObject({ width: 20, height: 11.25 });
    expect(() => (game.scene.find('C')!.camera.zoom = 0)).toThrow('zoom');
  });

  test('the size comes from the project, and without a camera (0, 0) is in the center', async () => {
    const { game, renderer } = await start([{ name: 'N', position: [3, 4] }], {
      display: { width: 640, height: 480 },
      world: { pixelsPerMeter: 16 },
    });
    game.advance(STEP);
    expect(renderer.lastFrame.camera).toEqual({ x: 0, y: 0, width: 40, height: 30, rotation: 0 });
  });

  test('the first camera is used, and the next one when it is gone', async () => {
    const { game, renderer } = await start([
      { name: 'Group', position: [1, 0], children: [{ name: 'One', position: [1, 0], camera: {} }] },
      { name: 'Two', position: [9, 0], camera: {} },
    ]);
    game.advance(STEP);
    expect(renderer.lastFrame.camera.x).toBe(2);
    game.scene.find('One')!.destroy();
    game.advance(STEP);
    expect(renderer.lastFrame.camera.x).toBe(9);
  });
});

describe('following', () => {
  test('starts at the target and uses its drawn place', async () => {
    const { game, renderer } = await startFollowing({}, { body: ball });
    const target = game.scene.find('Target')!;
    game.advance(0);
    expect(renderer.lastFrame.camera).toMatchObject({ x: 0, y: 0 });
    target.body.velocity.x = 60;
    game.advance(STEP * 1.5);
    expect(target.position.x).toBeCloseTo(1);
    expect(renderer.lastFrame.camera.x).toBeCloseTo(0.5);
    expect(game.scene.find('Camera')!.position.x).toBeCloseTo(0.5);
  });

  test('nodes below the camera stay at the same place of the picture', async () => {
    const { game, renderer } = await startTestGame({
      images: { 'dot.png': [32, 32] },
      nodes: [
        {
          name: 'Camera',
          camera: { follow: 'Target' },
          children: [{ name: 'Score', position: [-19, -10], sprite: { texture: 'dot.png' } }],
        },
        { name: 'Target', position: [100, 7] },
      ],
    });
    game.advance(STEP);
    expect(renderer.lastFrame.sprites[0]).toMatchObject({ tx: 81, ty: -3 });
  });

  test.each(['a camera inside a moving and turned parent', 'a camera below its own target'])(
    '%s still has the target in the center',
    async (where) => {
      const camera: NodeDef = { name: 'Camera', camera: { follow: 'Target' } };
      const { game, renderer } = await start([
        { name: 'Car', rotation: 1, body: ball, children: where.includes('own') ? [] : [camera] },
        { name: 'Target', position: [5, 6], body: ball, children: where.includes('own') ? [camera] : [] },
      ]);
      for (const name of ['Car', 'Target']) game.scene.find(name)!.body.velocity.x = 30;
      game.advance(STEP * 1.5);
      expect(renderer.lastFrame.camera.x).toBeCloseTo(5.25);
      expect(renderer.lastFrame.camera.y).toBeCloseTo(6);
    },
  );

  test('smoothing is the same at each frame rate', async () => {
    const standing: number[] = [];
    const moving: number[] = [];
    for (const rate of [15, 60, 240]) {
      const { game, renderer } = await startFollowing({ smoothing: 0.25 });
      const target = game.scene.find('Target')!;
      game.advance(0);
      target.position.x = 10;
      game.advance(0);
      const first = renderer.lastFrame.camera.x;
      expect(first).toBe(0);
      for (let frame = 0; frame < rate / 5; frame++) game.advance(1 / rate);
      standing.push(renderer.lastFrame.camera.x);
      for (let frame = 0; frame < rate; frame++) {
        target.position.x += 8 / rate;
        game.advance(1 / rate);
      }
      moving.push(target.position.x - renderer.lastFrame.camera.x);
    }
    // Two thirds of the way in about `smoothing` seconds.
    expect(standing[1]).toBeCloseTo(10 * (1 - Math.exp(-0.2 / 0.25)), 1);
    for (const values of [standing, moving]) {
      expect(values[0]).toBeCloseTo(values[1]!, 5);
      expect(values[2]).toBeCloseTo(values[1]!, 5);
    }
    // At a steady speed the camera is behind by speed x smoothing.
    expect(moving[1]).toBeCloseTo(8 * 0.25, 1);
  });

  test('when the target is destroyed the camera stays', async () => {
    const { game, renderer } = await startFollowing({}, { position: [7, 8] });
    game.advance(STEP);
    game.scene.find('Target')!.destroy();
    game.advance(STEP);
    game.advance(STEP);
    expect(renderer.lastFrame.camera).toMatchObject({ x: 7, y: 8 });
  });

  test('a target that does not exist is an error that names it', async () => {
    await expect(start([{ name: 'C', camera: { follow: 'Playr' } }])).rejects.toThrow(
      'scenes/test.scene: nodes[0].camera.follow: there is no node "Playr" in the scene',
    );
  });
});

describe('limits', () => {
  const limits = { x: -30, y: -10, width: 100, height: 60 };

  test('keep the picture inside, and center it if it is larger', async () => {
    const { game, renderer } = await startFollowing({ limits });
    const target = game.scene.find('Target')!;
    const { camera } = game.scene.find('Camera')!;
    const show = (x: number, y: number): [number, number] => {
      target.position.set(x, y);
      game.advance(STEP);
      return [renderer.lastFrame.camera.x, renderer.lastFrame.camera.y];
    };
    expect(show(-100, -100)).toEqual([-10, 1.25]);
    expect(show(100, 100)).toEqual([50, 38.75]);
    expect(show(20, 20)).toEqual([20, 20]);
    camera.zoom = 0.4;
    expect(show(-100, 30)).toEqual([20, 21.875]);
    camera.zoom = 0.1;
    expect(show(-100, 20)).toEqual([20, 20]);
  });

  test('hold without a target too, and the camera leaves them without delay', async () => {
    const { game, renderer } = await start([
      { name: 'C', position: [-100, 0], camera: { limits, smoothing: 0.1 } },
      { name: 'T', position: [-1000, 0] },
    ]);
    game.advance(STEP);
    expect(renderer.lastFrame.camera).toMatchObject({ x: -10, y: 1.25 });
    const node = game.scene.find('C')!;
    node.camera.follow = game.scene.find('T');
    for (let frame = 0; frame < 120; frame++) game.advance(STEP);
    expect(renderer.lastFrame.camera.x).toBe(-10);
    game.scene.find('T')!.position.x = 0;
    game.advance(STEP);
    expect(renderer.lastFrame.camera.x).toBeGreaterThan(-9.5);
  });
});
