import { describe, expect, test, vi } from 'vitest';
import { AssetFiles as Assets } from '../../src/runtime/asset-files.ts';
import type { NodeDef } from '../../src/runtime/files/scene-file.ts';
import { expose } from '../../src/runtime/expose.ts';
import { launchGame } from '../../src/runtime/launch.ts';
import { Node2D } from '../../src/runtime/node.ts';
import {
  createPlatform,
  FakeCanvas,
  type FakeTexture,
  projectFile,
  sceneFile,
  STEP,
  startTestGame,
  type TestSetup,
} from './fakes.ts';

const log: string[] = [];

class Logger extends Node2D {
  override onReady() {
    log.push(`ready ${this.name}`);
  }
  override onDestroy() {
    log.push(`destroy ${this.name}`);
  }
}

const sprite = (texture: string) => ({ sprite: { texture } });
const body = { shapes: [{ kind: 'circle', radius: 1 }] } as const;

/** Starts a game that can't start, and returns what was made meanwhile. */
async function failToStart(setup: TestSetup) {
  const made = createPlatform(setup);
  const canvas = new FakeCanvas();
  const listen = vi.spyOn(made.window, 'addEventListener');
  let error: unknown;
  try {
    await launchGame(
      {
        canvas: canvas as unknown as HTMLCanvasElement,
        project: projectFile(setup.project),
        loadScript: async (path) => setup.scripts?.[path],
        ...setup.options,
      },
      made.platform,
    );
  } catch (thrown) {
    error = thrown;
  }
  return { ...made, canvas, listen, error: error as Error };
}

function expectAllFreed({ renderers, worlds }: Awaited<ReturnType<typeof failToStart>>) {
  expect(renderers.map((renderer) => renderer.destroyed)).toEqual(renderers.map(() => true));
  expect(worlds.map((world) => world.destroyed)).toEqual(worlds.map(() => true));
  const textures = renderers.flatMap((renderer) => renderer.textures);
  expect(textures.every((texture) => texture.destroyed)).toBe(true);
}

describe('loading', () => {
  test('a game starts from the address of its project file', async () => {
    const { game, requests, renderer, world, canvas } = await startTestGame({
      images: { 'games/one/a #1?.png': [32, 32], 'games/one/b.png': [16, 16] },
      files: {
        'games/one/project.triangle': JSON.stringify(
          projectFile({
            rendering: { renderer: 'webgl2', textureFilter: 'linear' },
            world: { gravity: [0, 3], subSteps: 6 },
          }),
        ),
        'games/one/scenes/test.scene': JSON.stringify(
          sceneFile([
            { name: 'A', ...sprite('a #1?.png'), children: [{ name: 'B', ...sprite('a #1?.png') }] },
            { name: 'C', ...sprite('b.png') },
          ]),
        ),
      },
      options: { project: 'games/one/project.triangle' },
    });
    const base = 'http://game.test/play/games/one';
    expect(requests).toEqual([
      `${base}/project.triangle`,
      `${base}/scenes/test.scene`,
      `${base}/a%20%231%3F.png`,
      `${base}/b.png`,
    ]);
    expect(game.backend).toBe('webgl2');
    expect(renderer.canvas).toBe(canvas);
    expect(renderer.textures.map(({ options }) => options)).toEqual([
      { filter: 'linear' },
      { filter: 'linear' },
    ]);
    expect(world.options).toEqual({ gravity: [0, 3], subSteps: 6 });
    expect(game.scene.name).toBe('Test scene');
  });

  test('the page can choose the folder and the renderer', async () => {
    const { requests, game } = await startTestGame({
      files: { 'other/scenes/test.scene': JSON.stringify(sceneFile([])) },
      options: { baseUrl: 'other', renderer: 'webgl2' },
    });
    expect(requests).toEqual(['http://game.test/play/other/scenes/test.scene']);
    expect(game.backend).toBe('webgl2');
  });

  test('scripts and images load side by side, each once', async () => {
    let loading = 0;
    let most = 0;
    const paths: string[] = [];
    const node = (script: string): NodeDef => ({ name: script, script: { file: script } });
    await startTestGame({
      nodes: [node('a.ts'), node('b.ts'), node('a.ts')],
      options: {
        loadScript: async (path) => {
          paths.push(path);
          loading += 1;
          most = Math.max(most, loading);
          await new Promise((resolve) => setTimeout(resolve));
          loading -= 1;
          return { default: Logger };
        },
      },
    });
    expect(paths).toEqual(['a.ts', 'b.ts']);
    expect(most).toBe(2);
  });
});

describe('files that are missing or wrong', () => {
  test('a start that is given up runs no script, and everything made so far is freed', async () => {
    log.length = 0;
    for (const at of ['at once', 'while files load']) {
      const starting = new AbortController();
      if (at === 'at once') starting.abort();
      const made = await failToStart({
        images: { 'ball.png': [32, 32] },
        scripts: { 'a.ts': { default: Logger } },
        nodes: [{ name: 'A', ...sprite('ball.png'), script: { file: 'a.ts' } }],
        options: { signal: starting.signal, onProgress: () => starting.abort() },
      });
      expect(made.error, at).toBe(starting.signal.reason);
      expect(made.renderers, at).toHaveLength(1);
      expectAllFreed(made);
    }
    expect(log).toEqual([]);
  });

  test('a missing image says where it is used, and everything made so far is freed', async () => {
    const result = await failToStart({
      images: { 'there.png': [8, 8] },
      nodes: [
        { name: 'A', ...sprite('there.png') },
        { name: 'B', children: [{ name: 'C', ...sprite('gone.png') }] },
        { name: 'D', ...sprite('gone.png') },
      ],
    });
    expect(result.error.message).toBe(
      'gone.png could not be loaded: the server answered 404. ' +
        'It is used in scenes/test.scene: nodes[1].children[0].sprite.texture and 1 more',
    );
    expect(result.renderers[0]?.textures).toHaveLength(1);
    expectAllFreed(result);
  });

  test('several missing files are all named', async () => {
    const { error } = await failToStart({
      nodes: [
        { name: 'A', ...sprite('gone.png') },
        { name: 'B', script: { file: 'gone.ts' } },
      ],
      options: { loadScript: () => Promise.reject(new Error('404')) },
    });
    expect(error.message).toContain('2 files could not be loaded:\n- gone.png could not be loaded');
    expect(error.message).toContain('- gone.ts could not be loaded: 404. It is used in');
  });

  test('a missing scene, and one that is not JSON', async () => {
    const missing = await failToStart({ project: { startScene: 'scenes/no.scene' } });
    expect(missing.error.message).toBe('scenes/no.scene could not be loaded: the server answered 404');
    const broken = await failToStart({ files: { 'scenes/test.scene': '{ "name": }' } });
    expect(broken.error.message).toMatch(/^scenes\/test\.scene: is not valid JSON: /);
    expectAllFreed(broken);
  });

  test('files can use each other in a circle', async () => {
    const prefab = (name: string, spawns: string) =>
      JSON.stringify({ format: 1, node: { name, script: { file: 'spawner.ts', props: { spawns } } } });
    class Spawner extends Node2D {
      @expose spawns = '';
      override onReady(): void {
        if (this.spawns === 'egg.prefab') this.scene.spawn(this.spawns, { parent: this });
      }
    }
    const { game } = await startTestGame({
      nodes: [{ name: 'Yard', prefab: 'hen.prefab' }],
      files: { 'hen.prefab': prefab('Hen', 'egg.prefab'), 'egg.prefab': prefab('Egg', 'hen.prefab') },
      scripts: { 'spawner.ts': Spawner },
    });
    expect(game.scene.find('Yard')?.children.map(({ name }) => name)).toEqual(['Egg']);
  });

  test('an image that is not one', async () => {
    const { error } = await failToStart({
      nodes: [{ name: 'A', ...sprite('notes.png') }],
      files: { 'notes.png': 'not a picture' },
      platform: { decodeImage: () => Promise.reject(new Error('The source image could not be decoded')) },
    });
    expect(error.message).toMatch('notes.png is not an image that the browser can read');
  });

  test.each([
    ['no default export', {}],
    ['a function', { default: () => {} }],
    ['another class', { default: class Player {} }],
    ['nothing', undefined],
  ])('a script with %s', async (_name, module) => {
    const result = await failToStart({
      nodes: [{ name: 'A', script: { file: 'a.ts' } }],
      scripts: { 'a.ts': module },
    });
    expect(result.error.message).toContain(
      'a.ts must have a class that extends Node2D as its default export',
    );
    expect(result.error.message).toContain('It is used in scenes/test.scene: nodes[0].script.file');
    expectAllFreed(result);
  });

  test('a script whose constructor throws', async () => {
    class Bad extends Node2D {
      readonly speed = this.body.velocity;
    }
    const result = await failToStart({
      nodes: [{ name: 'A', script: { file: 'a.ts' }, body }],
      scripts: { 'a.ts': { default: Bad } },
    });
    expect(result.error.message).toContain(
      'scenes/test.scene: nodes[0].script (a.ts) failed while "A" was made: "Node" has no body yet. ' +
        'Use it in onReady or later',
    );
    expectAllFreed(result);
  });

  test('no renderer or no physics', async () => {
    const noRenderer = await failToStart({
      platform: { createRenderer: () => Promise.reject(new Error('no GPU')) },
    });
    expect(noRenderer.error.message).toBe('no GPU');
    expect(noRenderer.worlds).toEqual([]);
    const noPhysics = await failToStart({
      images: { 'a.png': [8, 8] },
      nodes: [{ name: 'A', ...sprite('a.png') }],
      platform: { createPhysicsWorld: () => Promise.reject(new Error('no WebAssembly')) },
    });
    expect(noPhysics.error.message).toBe('no WebAssembly');
    expect(noPhysics.renderers[0]?.textures).toHaveLength(1);
    expectAllFreed(noPhysics);
  });

  test.each([
    ['before', 'no layout', []],
    ['after', 'no frames', ['ready A', 'destroy A']],
  ])('a problem %s the game was made still frees everything', async (_when, message, expected) => {
    log.length = 0;
    const made = createPlatform({ nodes: [{ name: 'A', script: { file: 'a.ts' } }] });
    const canvas = new FakeCanvas();
    const fail = () => {
      throw new Error(message);
    };
    if (message === 'no layout') Object.defineProperty(canvas, 'clientWidth', { get: fail });
    else made.clock.requestFrame = fail;
    await expect(
      launchGame(
        {
          canvas: canvas as unknown as HTMLCanvasElement,
          project: projectFile(),
          loadScript: async () => ({ default: Logger }),
        },
        made.platform,
      ),
    ).rejects.toThrow(message);
    expect(log).toEqual(expected);
    expect(canvas.observers.size).toBe(0);
    expect(made.renderers[0]?.destroyed).toBe(true);
    expect(made.worlds[0]?.destroyed).toBe(true);
    expect(made.window.key('keydown', 'Space').defaultPrevented).toBe(false);
  });
});

describe('a running game', () => {
  const nodes: NodeDef[] = [
    { name: 'Ball', body, script: { file: 'logger.ts' }, ...sprite('a.png') },
    { name: 'Eye', camera: {} },
  ];
  const start = (setup: TestSetup = {}) => {
    log.length = 0;
    return startTestGame({
      nodes,
      images: { 'a.png': [32, 32] },
      scripts: { 'logger.ts': Logger },
      ...setup,
    });
  };

  test('runs by itself, and pauses without losing its place', async () => {
    const { game, clock, renderer } = await start({ running: true });
    expect(game.paused).toBe(false);
    for (let frame = 0; frame < 60; frame++) clock.tick(1000 / 60);
    const { y } = game.scene.find('Ball')!.position;
    expect(y).toBeGreaterThan(4);
    expect(game.stats.fps).toBeCloseTo(60);
    game.pause();
    const drawn = renderer.frames.length;
    clock.tick(5000);
    expect(renderer.frames).toHaveLength(drawn);
    game.resume();
    clock.tick(5000);
    expect(game.scene.find('Ball')!.position.y - y).toBeLessThan(0.3);
  });

  test('has numbers of its last frame', async () => {
    const { game, clock } = await start();
    const { now } = clock;
    // Every look at the clock takes a while.
    clock.now = () => {
      clock.time += 10;
      return now.call(clock);
    };
    game.advance(2 * STEP);
    expect(game.stats).toEqual({
      fps: 0,
      frameMs: 60,
      physicsMs: 4,
      scriptsMs: 16,
      renderMs: 20,
      audioMs: 20,
      drawCalls: 1,
      sprites: 1,
      bodies: 1,
      contacts: 0,
      voices: 0,
    });
  });

  test('knows which nodes were there from the start, and when a prefab is used first', async () => {
    const { game } = await startTestGame({
      nodes: [{ name: 'Coins', children: [{ name: 'Coin 1' }, { name: 'Coin 2' }] }],
      files: { 'coin.prefab': JSON.stringify({ format: 1, node: { name: 'Coin' } }) },
    });
    const coins = game.scene.find('Coins')!;
    expect(game.childrenAtStart(coins)).toBe(2);
    expect(game.childrenAtStart(coins.children[0]!)).toBe(0);
    await game.scene.preload('coin.prefab');
    const spawned = game.scene.spawn('coin.prefab', { parent: coins });
    expect(game.childrenAtStart(spawned)).toBeNull();
    expect(game.debug.firsts).toEqual(['coin.prefab']);
    game.advance(STEP);
    game.scene.spawn('coin.prefab');
    expect(game.debug.firsts).toEqual([]);
  });

  test('restart begins again in an empty world with the same files', async () => {
    const { game, worlds, requests, renderer, errors } = await start();
    const first = game.scene;
    const ball = first.find('Ball')!;
    game.advance(STEP);
    first.physics.gravity.y = 0;
    ball.name = 'Changed';
    first.spawn({ name: 'Extra', script: { file: 'logger.ts' } });
    log.length = 0;
    await Promise.all([game.restart(), game.restart()]);
    expect(log).toEqual(['destroy Changed', 'destroy Extra', 'ready Ball']);
    expect(worlds.map((world) => world.destroyed)).toEqual([true, false]);
    expect(worlds[1]?.bodies).toHaveLength(1);
    expect(ball.body.alive).toBe(false);
    expect(game.scene).not.toBe(first);
    expect(game.scene.find('Extra')).toBeNull();
    expect(game.scene.find('Ball')!.position.y).toBe(0);
    expect(game.scene.physics.gravity.y).toBe(9.81);
    expect(game.paused).toBe(true);
    expect(requests).toHaveLength(2);
    expect(renderer.textures).toHaveLength(1);
    expect(() => first.spawn({ name: 'Late' })).toThrow('The scene "Test scene" has ended');
    game.advance(STEP);
    expect(errors).toEqual([]);
  });

  test('restart leaves nothing of the time that was not simulated yet', async () => {
    const { game, worlds } = await start();
    game.advance(STEP * 0.75);
    await game.restart();
    game.advance(STEP * 0.75);
    expect(worlds[1]?.steps).toBe(0);
  });

  test('an image that failed can be tried again, and none arrives after the end', async () => {
    const images: Record<string, [number, number]> = { 'a.png': [32, 32] };
    const { game, renderer } = await start({ images });
    await expect(Assets.load('b.png')).rejects.toThrow('b.png could not be loaded');
    images['b.png'] = [8, 8];
    await Assets.load('b.png');
    expect(Assets.texture('b.png').width).toBe(8);
    images['c.png'] = [8, 8];
    const late = Assets.load('c.png');
    game.destroy();
    await expect(late).rejects.toThrow('c.png was still loading when the game ended');
    expect(renderer.textures).toHaveLength(2);
  });

  test('spawning in onDestroy when the scene ends brings nothing to life', async () => {
    class Bomb extends Logger {
      override onDestroy() {
        super.onDestroy();
        const smoke = this.scene.spawn({ name: 'Smoke', body, script: { file: 'logger.ts' } });
        smoke.body.applyImpulse(0, -1);
      }
    }
    const { game, errors } = await start({
      scripts: { 'logger.ts': Logger, 'bomb.ts': Bomb },
      nodes: [{ name: 'Bomb', script: { file: 'bomb.ts' } }, ...nodes],
    });
    log.length = 0;
    game.destroy();
    expect(log).toEqual(['destroy Bomb', 'destroy Ball']);
    expect(errors).toEqual([]);
  });

  test('destroy frees everything once and stops listening', async () => {
    const { game, renderer, world, clock, canvas, window } = await start({
      running: true,
      project: { input: { actions: { jump: { kind: 'button', bindings: ['Space'] } } } },
    });
    expect(canvas.observers.size).toBe(1);
    expect(window.key('keydown', 'Space').defaultPrevented).toBe(true);
    clock.tick(16);
    log.length = 0;
    game.destroy();
    game.destroy();
    expect(log).toEqual(['destroy Ball']);
    expect([renderer.destroyed, world.destroyed]).toEqual([true, true]);
    expect((renderer.textures as FakeTexture[]).every((texture) => texture.destroyed)).toBe(true);
    expect(clock.waiting).toBe(0);
    expect(canvas.observers.size).toBe(0);
    expect(window.key('keydown', 'Space').defaultPrevented).toBe(false);
    game.resume();
    game.advance(STEP);
    game.resize(1, 1, { width: 1, height: 1 });
    await game.restart();
    expect(clock.waiting).toBe(0);
    expect(log).toEqual(['destroy Ball']);
  });

  test('destroying the game while its scripts run waits for the end of the frame', async () => {
    class Quitter extends Logger {
      override onUpdate() {
        throw new Error('quit');
      }
    }
    let quit = () => {};
    const { game, renderer, clock } = await start({
      running: true,
      scripts: { 'logger.ts': Quitter },
      options: { onError: () => quit() },
    });
    quit = () => {
      game.destroy();
      expect(renderer.destroyed).toBe(false);
    };
    clock.tick(16);
    expect(renderer.destroyed).toBe(true);
    expect(log).toEqual(['ready Ball', 'destroy Ball']);
    expect(clock.waiting).toBe(0);
  });

  test('destroying the game during a restart leaves no world behind', async () => {
    const { game, worlds } = await start();
    const restarting = game.restart();
    game.destroy();
    await restarting;
    expect(worlds.filter((world) => !world.destroyed)).toEqual([]);
  });

  test('a lost GPU and errors of the engine stop the game and are reported', async () => {
    const lost = await start({ running: true });
    lost.renderer.onLost?.('driver update');
    expect(lost.game.paused).toBe(true);
    expect(lost.errors[0]?.message).toContain('it lost the GPU: driver update');

    const broken = await start({ running: true });
    broken.world.onStep = () => {
      throw new Error('out of memory');
    };
    broken.clock.tick(16);
    expect(broken.game.paused).toBe(true);
    expect(broken.errors[0]?.cause).toEqual(new Error('out of memory'));
  });

  test('capture gives the last picture', async () => {
    const { game } = await start();
    const { width, height, data } = await game.capture();
    expect([width, height]).toEqual([1280, 720]);
    expect(data).toHaveLength(1);
  });
});
