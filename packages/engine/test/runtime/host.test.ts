import { Game, Host, Node2D } from 'incline';
import { describe, expect, test, vi } from 'vitest';
import { startTestGame, STEP } from './fakes.ts';

/** Answers `add` with the sum so far, and says hello as soon as it is there. */
class Counter extends Node2D {
  heard: unknown[] = [];
  frames = 0;
  override onReady() {
    Host.send('hello', { connected: Host.connected, level: Game.state.level });
    this.own(Host.on('add', (value) => {
      this.heard.push(value);
      Game.state.sum = (Game.state.sum ?? 0) + value.by;
      Host.send('sum', Game.state.sum);
    }));
    Host.once('first', (value) => this.heard.push(value));
  }
  override onUpdate() {
    this.frames += 1;
  }
}

function startCounter(options: NonNullable<Parameters<typeof startTestGame>[0]>['options'] = {}) {
  return startTestGame({
    scripts: { 'counter.ts': Counter },
    nodes: [{ name: 'Counter', script: { file: 'counter.ts' } }],
    options,
  });
}

describe('messages', () => {
  test('go both ways, also from the first onReady on', async () => {
    const sent: [string, unknown][] = [];
    const { game, errors } = await startCounter({ onMessage: (name, data) => sent.push([name, data]) });
    game.send('add', { by: 2 });
    game.send('add', { by: 3 });
    game.send('first', 'a');
    game.send('first', 'b');
    game.send('nobody listens to this');
    const counter = game.scene.find('Counter') as Counter;
    expect(counter.heard).toEqual([{ by: 2 }, { by: 3 }, 'a']);
    expect(sent).toEqual([['hello', { connected: true }], ['sum', 2], ['sum', 5]]);
    expect(errors).toEqual([]);
  });

  test('are copies that JSON can hold, whoever embeds the game', async () => {
    const sent: unknown[] = [];
    const { game } = await startCounter({ onMessage: (_name, data) => sent.push(data) });
    const data = { by: 1, when: new Date(0), gone: undefined };
    game.send('add', data);
    const { heard } = game.scene.find('Counter') as Counter;
    expect(heard).toEqual([{ by: 1, when: '1970-01-01T00:00:00.000Z' }]);
    expect(heard[0]).not.toBe(data);
    game.send('first');
    expect(heard[1]).toBe(null);
  });

  test('without anyone outside, sending does nothing', async () => {
    const { game, errors } = await startCounter();
    game.send('add', { by: 1 });
    expect(Game.state.sum).toBe(1);
    expect(Host.connected).toBe(false);
    expect(errors).toEqual([]);
  });

  test('an error of the page is not one of the script, and a listener that fails is reported', async () => {
    const { game, errors } = await startCounter({
      onMessage: (name) => {
        if (name === 'sum') throw new Error('page');
      },
    });
    game.send('add', { by: 1 });
    expect(errors.map(({ name, message }) => `${name}: ${message}`)).toEqual(['Error: page']);
    game.send('add', null);
    expect(errors[1]!.message).toMatch(/^counter\.ts: a listener of "Counter" failed: /);
  });

  test('need a name, and data without circles', async () => {
    const { game } = await startCounter({ onMessage: () => {} });
    const circle: Record<string, unknown> = {};
    circle.self = circle;
    expect(() => game.send('', 1)).toThrow('A message needs a name');
    expect(() => game.send('a\nb', 1)).toThrow('A message needs a name');
    expect(() => game.send('add', circle)).toThrow(TypeError);
    game.destroy();
    expect(() => game.send('add', 1)).not.toThrow();
  });

  test('the page can end the game when it hears one', async () => {
    const onMessage = vi.fn((name: string) => {
      if (name === 'sum') game.destroy();
    });
    const { game, renderer, errors } = await startCounter({ onMessage });
    game.send('add', { by: 1 });
    expect(renderer.destroyed).toBe(true);
    expect(errors).toEqual([]);
  });
});

describe('the start', () => {
  test('Game.state begins with what the page gives, also after a restart', async () => {
    const state = { level: { number: 3 } };
    const { game } = await startCounter({ state });
    expect(game.state).toEqual({ level: { number: 3 } });
    (game.state.level as { number: number }).number = 4;
    expect(state.level.number).toBe(3);
    game.send('add', { by: 7 });
    expect(game.state.sum).toBe(7);
    await game.restart();
    expect(game.state).toEqual({ level: { number: 3 } });
    // The listener of the scene before is gone, and that of the new one hears it once.
    game.send('add', { by: 1 });
    expect(game.state.sum).toBe(1);
  });

  test('a game can wait until the page starts it, with its first picture there', async () => {
    const { game, clock, renderer } = await startTestGame({
      scripts: { 'counter.ts': Counter },
      nodes: [{ name: 'Counter', script: { file: 'counter.ts' } }],
      options: { paused: true },
      running: true,
    });
    const counter = game.scene.find('Counter') as Counter;
    expect(game.paused).toBe(true);
    expect(renderer.frames.length).toBeGreaterThan(0);
    clock.tick(STEP * 1000);
    expect(counter.frames).toBe(0);
    game.resume();
    clock.tick(STEP * 1000);
    clock.tick(STEP * 1000);
    expect(counter.frames).toBeGreaterThan(0);
  });

  test('the page is told once that the game has ended', async () => {
    const onEnd = vi.fn();
    const { game } = await startCounter({ onEnd });
    expect(onEnd).not.toHaveBeenCalled();
    game.destroy();
    game.destroy();
    expect(onEnd).toHaveBeenCalledTimes(1);
  });
});
