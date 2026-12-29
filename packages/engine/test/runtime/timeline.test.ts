import { describe, expect, test } from 'vitest';
import { Place } from '../../src/runtime/files/check.ts';
import type { NodeDef } from '../../src/runtime/files/scene-file.ts';
import {
  checkTimelineAnimation,
  durationOf,
  kindOfTrack,
  type TimelineAnimation,
  type TimelineTrack,
  type TimelineValue,
  valueAt,
} from '../../src/runtime/files/timeline-file.ts';
import type { Game } from '../../src/runtime/game.ts';
import { Node2D } from '../../src/runtime/node.ts';
import type { FakeBody } from './fake-physics.ts';
import { FakeAudio, STEP, startTestGame } from './fakes.ts';
import { createPhysicsWorld } from './real-physics.ts';

const track = (property: string, ...keys: (readonly [time: number, value: TimelineValue, ease?: string])[]): TimelineTrack => ({
  property,
  keys: keys.map(([time, value, ease]) => ({ time, value, ...(ease === undefined ? {} : { ease }) }) as TimelineTrack['keys'][number]),
});
const on = (node: string, line: TimelineTrack): TimelineTrack => ({ node, ...line });
const at = (line: TimelineTrack, time: number): TimelineValue => valueAt(line, kindOfTrack(line), time);

describe('what a track says', () => {
  test('numbers go evenly from key to key, and stay outside of them', () => {
    const line = track('rotation', [1, 0], [2, 10], [4, 0]);
    expect([0, 1, 1.5, 2, 3, 4, 9].map((time) => at(line, time))).toEqual([0, 0, 5, 10, 5, 0, 0]);
  });

  test('the easing of a key counts until the next one', () => {
    const line = track('opacity', [0, 0, 'quadIn'], [1, 1, 'hold'], [2, 5]);
    expect(at(line, 0.5)).toBe(0.25);
    expect(at(line, 1.99)).toBe(1);
    expect(at(line, 2)).toBe(5);
  });

  test('pairs, colors, texts and switches', () => {
    expect(at(track('position', [0, [0, 0]], [2, [4, -2]]), 1)).toEqual([2, -1]);
    expect(at(track('sprite.tint', [0, '#000000'], [1, '#FF8000']), 1)).toBe(0xff8000);
    expect(at(track('sprite.tint', [0, '#000000'], [1, '#FFFFFF']), 0.5)).toBe(0x808080);
    // Scripts can write colors as numbers, which must not be mixed as one large number.
    expect(at(track('light.color', [0, 0x000000], [1, 0xffffff]), 0.5)).toBe(0x808080);
    const text = track('text.text', [0, 'Ready'], [1, 'Go']);
    expect([0.9, 1].map((time) => at(text, time))).toEqual(['Ready', 'Go']);
    expect(at(track('visible', [0, true], [1, false]), 0.99)).toBe(true);
  });

  test('without a duration it lasts until the last key or event', () => {
    const tracks = [track('z', [0, 0], [1.5, 1])];
    expect(durationOf({ tracks })).toBe(1.5);
    expect(durationOf({ tracks, events: [{ time: 2, event: 'end' }] })).toBe(2);
    expect(durationOf({ tracks, duration: 1 })).toBe(1);
  });
});

describe('mistakes in files', () => {
  const check = (animation: unknown): void => checkTimelineAnimation(animation, new Place('a.scene', 'open'));
  test.each([
    [{ tracks: [track('position.', [0, 1])] }, 'must be the name of a property'],
    [{ tracks: [track('z', [1, 1], [1, 2])] }, 'keys[1].time must be later'],
    [{ tracks: [track('z', [0, 1], [1, [1, 2]])] }, 'keys[1].value must be of the same kind'],
    [{ tracks: [track('z', [0, 1, 'fast'])] }, 'ease must be one of'],
    [{ tracks: [track('z')] }, 'keys must have at least 1 item'],
    [{ tracks: [track('z', [0, 1]), track('z', [0, 1])] }, 'tracks[1] changes z, which another track does already'],
    [{ tracks: [track('z', [0, null as unknown as number])] }, 'must be a number, a list of 2 numbers'],
  ])('%j', (animation, message) => {
    expect(() => check(animation)).toThrow(message);
  });

  test('an animation to start with that does not exist', async () => {
    const node: NodeDef = { name: 'Door', timeline: { animations: {}, autoplay: 'open' } };
    await expect(startTestGame({ nodes: [node] })).rejects.toThrow('timeline.autoplay names the animation "open"');
  });
});

/** Goes on in steps, as a game does. */
function run(game: Game, seconds: number): void {
  for (let i = 0; i < Math.round(seconds / STEP); i++) game.advance(STEP);
}

const swing: TimelineAnimation = { tracks: [track('rotation', [0, 0], [1, 2])] };
const door = (animations: Record<string, TimelineAnimation>, more: Partial<NodeDef> = {}): NodeDef => ({
  name: 'Door',
  timeline: { animations },
  ...more,
});

async function play(nodes: readonly NodeDef[], scripts: Record<string, typeof Node2D> = {}) {
  const started = await startTestGame({ nodes, scripts, images: { 'a.png': [8, 8] } });
  const find = (name: string): Node2D => started.game.scene.find(name)!;
  return { ...started, find };
}

describe('playing', () => {
  test('it changes its node over time, and leaves it at the end', async () => {
    const { game, find } = await play([door({ open: swing })]);
    const { timeline } = find('Door');
    const ended: string[] = [];
    timeline.onFinish((name) => ended.push(name));
    void timeline.play('open');
    run(game, 0.5);
    expect(find('Door').rotation).toBeCloseTo(1);
    expect(timeline).toMatchObject({ playing: true, current: 'open', duration: 1 });
    run(game, 1);
    expect(find('Door').rotation).toBe(2);
    expect(timeline).toMatchObject({ playing: false, current: 'open', time: 1 });
    expect(ended).toEqual(['open']);
  });

  test('one that starts by itself has done so in onReady', async () => {
    let seen = 0;
    class Script extends Node2D {
      override onReady(): void {
        seen = this.rotation;
      }
    }
    const animations = { idle: { loop: true, tracks: [track('rotation', [0, 0.25], [1, 1])] } };
    const node = { name: 'Door', timeline: { animations, autoplay: 'idle' }, script: { file: 'door.ts' } };
    const { game, find } = await play([node], { 'door.ts': Script });
    expect(seen).toBe(0.25);
    run(game, 4);
    expect(find('Door').timeline.playing).toBe(true);
  });

  test('it changes nodes below it, and those near by', async () => {
    const wave = { tracks: [on('Body/Arm', track('rotation', [0, 0], [1, 1])), on('Lamp', track('visible', [0, true], [0.5, false]))] };
    const arm = (name: string): NodeDef => ({ ...door({ wave }), name, children: [{ name: 'Body', children: [{ name: 'Arm' }] }] });
    const { game, find } = await play([{ name: 'Lamp' }, arm('Left'), arm('Right')]);
    void find('Right').timeline.play('wave');
    run(game, 1);
    expect(find('Right/Body/Arm').rotation).toBeCloseTo(1);
    expect(find('Left/Body/Arm').rotation).toBe(0);
    expect(find('Lamp').visible).toBe(false);
  });

  test('every kind of property', async () => {
    class Script extends Node2D {
      health = 1;
      label = 'a';
    }
    const tracks = [
      track('position', [0, [0, 0]], [1, [2, 4]]),
      track('scale.x', [0, 1], [1, 3]),
      track('skew', [0, 0], [1, 1]),
      track('text.color', [0, '#000000'], [1, '#FFFFFF']),
      track('text.text', [0, '#FF0000'], [1, '#00FF00']),
      track('particles.size', [0, [1, 0]], [1, [3, 2]]),
      track('health', [0, 0], [1, 10]),
      track('label', [0, 'a'], [0.4, 'b']),
      track('z', [0, 5]),
    ];
    const node = { ...door({ all: { tracks } }), text: { text: '' }, particles: {}, script: { file: 'a.ts' } };
    const { game, find, errors } = await play([node], { 'a.ts': Script });
    void find('Door').timeline.play('all');
    run(game, 0.5);
    const changed = find('Door') as Script;
    expect(changed.position.x).toBeCloseTo(1);
    expect(changed.position.y).toBeCloseTo(2);
    expect(changed.scale.x).toBeCloseTo(2);
    expect(changed.scale.y).toBe(1);
    expect(changed.skew).toBeCloseTo(0.5);
    expect([0x7f7f7f, 0x808080]).toContain(changed.text.color);
    expect(changed.text.text).toBe('#FF0000');
    expect(changed.particles.size).toEqual([expect.closeTo(2), expect.closeTo(1)]);
    expect(changed.health).toBeCloseTo(5);
    expect(changed.label).toBe('b');
    expect(changed.z).toBe(5);
    expect(errors).toEqual([]);
  });

  test('loops, there and back, backwards, and at another speed', async () => {
    const tracks = [track('rotation', [0, 0], [1, 1])];
    const animations = { round: { tracks, loop: true }, swing: { tracks, loop: 'pingPong' as const }, once: { tracks } };
    const { game, find } = await play([door(animations)]);
    const node = find('Door');
    void node.timeline.play('round');
    run(game, 2.25);
    expect(node.rotation).toBeCloseTo(0.25);
    void node.timeline.play('swing');
    run(game, 1.25);
    expect(node.rotation).toBeCloseTo(0.75);
    run(game, 1);
    expect(node.rotation).toBeCloseTo(0.25);
    void node.timeline.play('once', { speed: -1 });
    expect(node.rotation).toBe(1);
    run(game, 0.25);
    expect(node.rotation).toBeCloseTo(0.75);
    node.timeline.speed = 2;
    run(game, 0.25);
    expect(node.rotation).toBeCloseTo(0.25);
    run(game, 1);
    expect(node.rotation).toBe(0);
    expect(node.timeline.playing).toBe(false);
  });

  test('pause, resume, stop, and going to a time', async () => {
    const { game, find } = await play([door({ open: swing })]);
    const node = find('Door');
    expect(() => (node.timeline.time = 1)).toThrow('plays no animation');
    void node.timeline.play('open');
    run(game, 0.25);
    node.timeline.pause();
    run(game, 1);
    expect(node.rotation).toBeCloseTo(0.5);
    node.timeline.time = 0.75;
    expect(node.rotation).toBe(1.5);
    node.timeline.resume();
    run(game, 0.1);
    expect(node.rotation).toBeCloseTo(1.7);
    // Again and again, as in onUpdate, it goes on.
    void node.timeline.play('open');
    expect(node.rotation).toBeCloseTo(1.7);
    void node.timeline.play('open', { restart: true, from: 0.5 });
    expect(node.rotation).toBe(1);
    node.timeline.stop();
    expect(node.rotation).toBe(0);
    expect(node.timeline).toMatchObject({ playing: false, time: 0 });
  });

  test('one after the other loses no time', async () => {
    const back = { tracks: [track('rotation', [0, 2], [1, 0])] };
    const { game, find } = await play([door({ open: swing, back })]);
    const node = find('Door');
    void node.timeline.play('open', { next: 'back' });
    run(game, 1.5);
    expect(node.timeline.current).toBe('back');
    expect(node.rotation).toBeCloseTo(1);
    expect(() => node.timeline.play('open', { next: 'gone' })).toThrow('has no animation "gone". It has: open, back');
  });

  test('scripts can wait for the end, and make animations', async () => {
    const order: string[] = [];
    class Script extends Node2D {
      override async onReady(): Promise<void> {
        this.addComponent('timeline').define('fade', { tracks: [track('opacity', [0, 1], [0.5, 0])] });
        await this.timeline.play('fade');
        order.push(`faded at ${this.opacity}`);
      }
    }
    const { game, find } = await play([{ name: 'Ghost', script: { file: 'a.ts' } }], { 'a.ts': Script });
    run(game, 0.6);
    await Promise.resolve();
    expect(order).toEqual(['faded at 0']);
    expect(() => find('Ghost').timeline.define('bad', { tracks: [track('z')] })).toThrow('"Ghost": timeline.animations.bad.tracks[0].keys');
  });
});

describe('events', () => {
  test('they happen once each time around, in order, and backwards too', async () => {
    const calls: string[] = [];
    class Script extends Node2D {
      knock(): void {
        calls.push(`knock ${this.timeline.time.toFixed(1)}`);
      }
    }
    const events = [{ time: 1, event: 'end' }, { time: 0, event: 'start' }, { time: 0.5, call: 'knock' }];
    const node = { ...door({ a: { ...swing, events, loop: true }, b: { ...swing, events, loop: 'pingPong' } }), script: { file: 'a.ts' } };
    const { game, find } = await play([node], { 'a.ts': Script });
    const { timeline } = find('Door');
    timeline.onEvent((event, animation) => calls.push(`${event} ${animation}`));
    void timeline.play('a');
    run(game, 1.75);
    expect(calls).toEqual(['start a', 'knock 0.5', 'end a', 'start a', 'knock 0.5']);
    calls.length = 0;
    void timeline.play('b', { speed: -1 });
    run(game, 1.75);
    expect(calls).toEqual(['end b', 'knock 0.5', 'start b', 'knock 0.5']);
  });

  test('one that starts another animation ends this one', async () => {
    class Script extends Node2D {
      other(): void {
        void this.timeline.play('b');
      }
    }
    const a = { ...swing, events: [{ time: 0.5, call: 'other' }, { time: 0.5, event: 'late' }] };
    const b = { tracks: [track('rotation', [0, 7], [1, 7])] };
    const { game, find } = await play([{ ...door({ a, b }), script: { file: 'a.ts' } }], { 'a.ts': Script });
    const { timeline } = find('Door');
    const seen: string[] = [];
    timeline.onEvent((event) => seen.push(event));
    timeline.onFinish((name) => seen.push(name));
    void timeline.play('a');
    run(game, 0.6);
    expect(timeline.current).toBe('b');
    expect(find('Door').rotation).toBe(7);
    expect(seen).toEqual([]);
  });

  test('sounds are loaded with the scene, and played', async () => {
    const ring = { ...swing, events: [{ time: 0.5, play: 'bell.wav' }] };
    const audio = new FakeAudio();
    const { game } = await startTestGame({ nodes: [door({ ring })], platform: { createAudio: async () => audio } });
    void game.scene.find('Door')!.timeline.play('ring');
    run(game, 0.4);
    expect(audio.log).not.toContain('play bell.wav');
    run(game, 0.2);
    expect(audio.log).toContain('play bell.wav');
  });
});

describe('what goes wrong while it plays', () => {
  test('nodes and properties that are not there are reported once, and the rest goes on', async () => {
    const tracks = [on('Gone', track('z', [0, 1])), track('colour', [0, 1], [1, 2]), track('rotation', [0, 0], [1, 1])];
    const { game, find, errors } = await play([door({ open: { tracks } })]);
    void find('Door').timeline.play('open');
    run(game, 1);
    expect(find('Door').rotation).toBeCloseTo(1);
    expect(errors.map(({ message }) => message)).toEqual([
      expect.stringContaining('The animation "open" changes nodes that aren\'t in the scene: "Gone"'),
      expect.stringContaining('An animation changes "colour" of "Door", which has no such property'),
    ]);
  });

  test('a node that is destroyed meanwhile', async () => {
    const tracks = [on('Handle', track('rotation', [0, 0], [1, 1])), track('z', [0, 0], [1, 1])];
    const { game, find, errors } = await play([door({ open: { tracks } }, { children: [{ name: 'Handle' }] })]);
    void find('Door').timeline.play('open');
    run(game, 0.5);
    find('Handle').destroy();
    run(game, 0.5);
    expect(find('Door').z).toBeCloseTo(1);
    expect(errors).toEqual([]);
  });
});

describe('fading from one animation to the next', () => {
  const idle: TimelineAnimation = { loop: true, tracks: [track('rotation', [0, 0], [2, 0]), track('opacity', [0, 1])] };
  const walk: TimelineAnimation = {
    loop: true,
    tracks: [track('rotation', [0, 1], [2, 1]), track('position', [0, [0, 0]], [1, [2, 4]], [2, [0, 0]]), track('sprite.tint', [0, '#000000']), track('visible', [0, false])],
  };
  const walker = (more: Record<string, TimelineAnimation> = {}, fade?: number): NodeDef => ({
    name: 'Door', timeline: { animations: { idle, walk, ...more }, ...(fade !== undefined && { fade }) }, sprite: { texture: 'a.png', tint: '#FFFFFF' },
  });
  const start = async (more?: Record<string, TimelineAnimation>, fade?: number) => {
    const started = await play([walker(more, fade)]);
    return { ...started, node: started.find('Door'), timeline: started.find('Door').timeline };
  };

  test('it goes over evenly from how things are, while the new one plays already', async () => {
    const { game, node, timeline } = await start();
    void timeline.play('idle');
    run(game, 0.5);
    void timeline.play('walk', { fade: 0.5 });
    expect(node.rotation).toBe(0);
    run(game, 0.25);
    expect(node.rotation).toBeCloseTo(0.5);
    expect(node.position.x).toBeCloseTo(0.25);
    expect(node.position.y).toBeCloseTo(0.5);
    expect([0x7f7f7f, 0x808080]).toContain(node.sprite.tint);
    // There is nothing between yes and no.
    expect(node.visible).toBe(false);
    run(game, 0.25);
    expect(node.rotation).toBeCloseTo(1);
    expect(node.position.x).toBeCloseTo(1);
    run(game, 0.25);
    expect(node.position.x).toBeCloseTo(1.5);
  });

  test('what only the one before has changed goes back to how it was before', async () => {
    const { game, node, timeline } = await start();
    void timeline.play('idle');
    void timeline.play('walk');
    run(game, 1);
    expect(node.position.x).toBeCloseTo(2);
    void timeline.play('idle', { fade: 0.2 });
    run(game, 0.1);
    expect(node.position.x).toBeCloseTo(1);
    expect(node.rotation).toBeCloseTo(0.5);
    run(game, 0.2);
    expect(node.position).toMatchObject({ x: 0, y: 0 });
    expect(node.sprite.tint).toBe(0xffffff);
    expect(node.visible).toBe(true);
    // It is nobody's any more, so scripts can change it.
    node.position.x = 7;
    run(game, 0.2);
    expect(node.position.x).toBe(7);
  });

  test('what a script has changed since then stays', async () => {
    const { game, node, timeline } = await start({ once: { tracks: [track('position', [0, [0, 0]], [0.1, [1, 1]])] } });
    void timeline.play('once');
    run(game, 0.2);
    node.position.set(5, 5);
    void timeline.play('idle', { fade: 0.1 });
    run(game, 0.3);
    expect(node.position).toMatchObject({ x: 5, y: 5 });
  });

  test('without a fade it stays, and a later fade takes it back', async () => {
    const { game, node, timeline } = await start({ turn: { tracks: [track('rotation', [0, 3], [1, 3])] } });
    void timeline.play('walk');
    run(game, 1);
    void timeline.play('turn');
    run(game, 0.5);
    expect(node.position.x).toBeCloseTo(2);
    expect(node.rotation).toBe(3);
    void timeline.play('idle', { fade: 0.1 });
    run(game, 0.2);
    expect(node.position.x).toBe(0);
  });

  test('rotations go the short way round', async () => {
    const { game, node, timeline } = await start({ spin: { tracks: [track('rotation', [0, 0], [1, 2 * Math.PI - 0.2])] } });
    void timeline.play('spin');
    run(game, 1);
    void timeline.play('idle', { fade: 0.2 });
    run(game, 0.1);
    expect(node.rotation).toBeCloseTo(-0.1);
    run(game, 0.2);
    expect(node.rotation).toBeCloseTo(0);
  });

  test('another one can begin before it is over', async () => {
    const { game, node, timeline } = await start();
    void timeline.play('idle');
    void timeline.play('walk', { fade: 1 });
    run(game, 0.5);
    void timeline.play('idle', { fade: 1 });
    expect(node.rotation).toBeCloseTo(0.5);
    run(game, 0.5);
    expect(node.rotation).toBeCloseTo(0.25);
    run(game, 0.6);
    expect(node.rotation).toBeCloseTo(0);
    expect(node.position.x).toBeCloseTo(0);
  });

  test('a pose without any length ends when it is reached, and then the next one comes', async () => {
    const { game, node, timeline } = await start({ sit: { tracks: [track('rotation', [0, 2])], events: [{ time: 0, event: 'sits' }] } });
    const log: string[] = [];
    timeline.onFinish((name) => log.push(name));
    timeline.onEvent((name) => log.push(name));
    void timeline.play('idle');
    void timeline.play('sit', { fade: 0.5, next: 'idle' });
    run(game, 0.25);
    expect(node.rotation).toBeCloseTo(1);
    expect(log).toEqual(['sits']);
    run(game, 0.26);
    expect(log).toEqual(['sits', 'sit']);
    // The next one fades as long.
    expect(timeline.current).toBe('idle');
    run(game, 0.24);
    expect(node.rotation).toBeCloseTo(1, 1);
    run(game, 0.3);
    expect(node.rotation).toBeCloseTo(0);
  });

  test('the timeline can have a fade for all, but what starts by itself is there at once', async () => {
    const { game, node, timeline } = await start({}, 0.5);
    expect(timeline.fade).toBe(0.5);
    void timeline.play('walk', { fade: 0 });
    expect(node.rotation).toBe(1);
    void timeline.play('idle');
    run(game, 0.25);
    expect(node.rotation).toBeCloseTo(0.5);
    timeline.fade = 0;
    void timeline.play('walk');
    expect(node.rotation).toBe(1);
    const own = walker({}, 0.5);
    const other = await play([{ ...own, timeline: { ...own.timeline, autoplay: 'walk' } }]);
    expect(other.find('Door').rotation).toBe(1);
  });

  test('pausing holds it, and going to a time or stopping ends it', async () => {
    const { game, node, timeline } = await start();
    void timeline.play('idle');
    void timeline.play('walk', { fade: 0.4 });
    run(game, 0.2);
    timeline.pause();
    run(game, 1);
    expect(node.rotation).toBeCloseTo(0.5);
    timeline.time = 1;
    expect(node.rotation).toBe(1);
    expect(node.position.x).toBe(2);
    void timeline.play('idle', { fade: 0.4 });
    timeline.stop();
    expect(node.rotation).toBe(0);
    expect(node.position.x).toBe(0);
    expect(() => timeline.play('walk', { fade: -1 })).toThrow('fade');
  });

  test('a body is pushed there', async () => {
    const lift: NodeDef = {
      name: 'Door', body: { type: 'kinematic', shapes: [{ kind: 'box', width: 1, height: 1 }] },
      timeline: { animations: { up: { tracks: [track('position', [0, [0, -4]], [9, [0, -4]])] }, aside: { tracks: [track('z', [0, 1])] } } },
    };
    const { game, find } = await play([lift]);
    const { timeline, body } = find('Door');
    const { teleports } = body as unknown as FakeBody<Node2D>;
    void timeline.play('up', { fade: 1 });
    run(game, 0.5);
    expect(body.position.y).toBeCloseTo(-2, 1);
    run(game, 0.6);
    expect(body.position.y).toBeCloseTo(-4);
    void timeline.play('aside', { fade: 0.5 });
    run(game, 1);
    expect(body.position.y).toBeCloseTo(0);
    expect(body.velocity.y).toBe(0);
    expect((body as unknown as FakeBody<Node2D>).teleports).toBe(teleports);
  });
});

describe('bodies', () => {
  const lift = (type: 'kinematic' | 'static'): NodeDef =>
    door(
      { up: { tracks: [track('position.y', [0, 0], [1, -3])] } },
      { position: [5, 0], body: { type, shapes: [{ kind: 'box', width: 1, height: 1 }] } },
    );

  test('one that moves is pushed by its velocity, and then stands still', async () => {
    const { game, find } = await play([{ name: 'Shaft', position: [0, 10], children: [lift('kinematic')] }]);
    const node = find('Door');
    const body = node.body as unknown as FakeBody<Node2D>;
    void node.timeline.play('up');
    const { teleports } = body;
    run(game, 0.5);
    expect(body.velocity.y).toBeCloseTo(-3);
    expect(body.position.x).toBeCloseTo(5);
    expect(body.position.y).toBeCloseTo(8.5, 1);
    run(game, 0.6);
    expect(node.position.y).toBeCloseTo(-3);
    expect(body.velocity.y).toBe(0);
    expect(body.teleports).toBe(teleports);
  });

  test('one that is static is put there', async () => {
    const { game, find } = await play([lift('static')]);
    void find('Door').timeline.play('up');
    run(game, 0.5);
    expect(find('Door').body.position.y).toBeCloseTo(-1.5);
  });

  test('one that is out of the world is put there', async () => {
    const { game, find } = await play([lift('kinematic')]);
    const { timeline, body } = find('Door');
    body.enabled = false;
    void timeline.play('up');
    run(game, 0.5);
    expect(find('Door').position.y).toBeCloseTo(-1.5);
    expect(body.position.y).toBeCloseTo(-1.5);
  });

  test('pausing stops a body', async () => {
    const { game, find } = await play([lift('kinematic')]);
    const { timeline, body } = find('Door');
    void timeline.play('up');
    run(game, 0.5);
    timeline.pause();
    run(game, 0.1);
    const { y } = body.position;
    expect(body.velocity.y).toBe(0);
    timeline.resume();
    run(game, 0.6);
    expect(body.position.y).toBeCloseTo(-3);
    expect(y).toBeCloseTo(-1.5, 1);
  });

  test.each([
    ['a timeline', { timeline: { autoplay: 'go', animations: { go: { tracks: [track('position', [0, [0, 0]], [3, [6, -3]])] } } } }],
    ['a path', { follower: { path: 'Rail', speed: Math.hypot(6, 3) / 3, loop: false } }],
  ])('a lift that goes by %s carries what stands on it', async (_what, mover) => {
    const box = (width: number, height: number) => [{ kind: 'box' as const, width, height }];
    const { game, errors } = await startTestGame({
      platform: { createPhysicsWorld },
      nodes: [
        { name: 'Rail', path: { points: [[0, 0], [6, -3]] } },
        { name: 'Lift', body: { type: 'kinematic', shapes: box(3, 0.5) }, ...mover },
        { name: 'Crate', position: [0, -0.75], body: { type: 'dynamic', shapes: box(1, 1) } },
      ],
    });
    run(game, 4);
    const [lift, crate] = ['Lift', 'Crate'].map((name) => game.scene.find(name)!);
    expect(lift!.position.x).toBeCloseTo(6, 1);
    expect(lift!.position.y).toBeCloseTo(-3, 1);
    expect(crate!.position.y).toBeCloseTo(-3.75, 1);
    expect(Math.abs(crate!.position.x - lift!.position.x)).toBeLessThan(0.6);
    expect(errors).toEqual([]);
  });
});
