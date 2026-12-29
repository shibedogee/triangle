import { Events, expose, Node2D, StateMachine } from 'incline';
import { expect, test, vi } from 'vitest';
import { startTestGame } from './fakes.ts';

const updates = vi.fn();

class OldGuard extends Node2D {
  @expose speed = 1;
  @expose reach = 2;
  hits = 0;
  gone = true;
  friends: Node2D[] = [];
  #secret = 1;
  brain = new StateMachine({ rest: { update: () => updates('old', this.#secret) } }, 'rest');
  started = 0;
  override onReady() {
    this.started += 1;
    this.friends.push(...this.scene.findAll({ tag: 'guard' }));
    (this as unknown as { made: string }).made = 'by hand';
    this.every(0, () => updates('old timer'));
    this.tween(this.scale, { x: 2 }, { duration: 100 });
    this.own(Events.on('ring', () => updates('old ring')));
    Events.on('ring', () => updates('old ring'));
    if (this.has('body')) this.body.onContact(() => updates('old contact'));
    void this.wait(0.01).then(() => updates('old wait'));
  }
  override onUpdate(dt: number) {
    this.brain.update(dt);
  }
}

class NewGuard extends Node2D {
  @expose speed = 10;
  @expose reach = 20;
  @expose courage = 5;
  hits = 0;
  friends: Node2D[] = [];
  started = 0;
  brain = new StateMachine({ rest: { update: () => updates('new', this.name) } }, 'rest');
  override onReady() {
    Events.on('ring', () => updates('new ring', this.name));
  }
  override onUpdate(dt: number) {
    this.brain.update(dt);
  }
}

const nodes = [
  { name: 'A', tags: ['guard'], position: [3, 4] as const, script: { file: 'guard.js', props: { speed: 3 } }, body: { type: 'static', shapes: [{ kind: 'circle', radius: 1 }] } as const },
  { name: 'B', tags: ['guard'], script: { file: 'guard.js' }, body: { type: 'static', shapes: [{ kind: 'circle', radius: 1 }] } as const },
];

test('new code takes over while the game runs, and what the game has changed stays', async () => {
  const { game, world } = await startTestGame({ nodes, scripts: { 'guard.js': OldGuard } });
  const old = game.scene.find('A') as OldGuard;
  old.hits = 7;
  game.advance(1 / 600);
  expect(updates.mock.calls).toEqual([['old timer'], ['old timer'], ['old', 1], ['old', 1]]);

  await game.reloadScripts(async () => ({ default: NewGuard }));
  const [a, b] = [game.scene.find('A') as NewGuard, game.scene.find('B') as NewGuard];
  expect(a).toBeInstanceOf(NewGuard);
  // The scene and the game have set the first two. The rest has the values of the new code.
  expect(a).toMatchObject({ speed: 3, hits: 7, reach: 20, courage: 5, started: 1, made: 'by hand' });
  expect(b.speed).toBe(10);
  expect('gone' in a).toBe(false);
  expect(a.friends).toEqual([a, b]);
  expect(a.friends[0]).toBe(a);
  expect(a.position.x).toBe(3);
  expect(a.body.owner).toBe(a);
  // Who still holds the old one reaches the same node.
  old.position.x = 9;
  expect([a.position.x, old.alive]).toEqual([9, true]);

  updates.mockClear();
  const { x } = a.scale;
  world.touch(a.body, b.body);
  Events.emit('ring');
  game.advance(1 / 60);
  await Promise.resolve();
  expect(updates.mock.calls).toEqual([['new ring', 'A'], ['new ring', 'B'], ['new', 'A'], ['new', 'B']]);
  expect(a.scale.x).toBe(x);
  game.destroy();
});

test('code that fails leaves the old code running', async () => {
  const { game } = await startTestGame({ nodes, scripts: { 'guard.js': OldGuard } });
  await expect(game.reloadScripts(async () => ({}))).rejects.toThrow('guard.js must have a class');
  class Broken extends Node2D {
    field = (() => {
      throw new Error('no');
    })();
  }
  await expect(game.reloadScripts(async () => ({ default: Broken }))).rejects.toThrow(
    'guard.js failed while "A" was made again: no',
  );
  expect(game.scene.find('A')).toBeInstanceOf(OldGuard);
  updates.mockClear();
  game.advance(1 / 60);
  expect(updates.mock.calls.filter(([what]) => what === 'old')).toHaveLength(2);
  game.destroy();
});
