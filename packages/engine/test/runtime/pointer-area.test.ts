import { describe, expect, test } from 'vitest';
import type { NodeDef } from '../../src/runtime/files/scene-file.ts';
import { createPhysicsWorld } from './real-physics.ts';
import { STEP, startTestGame } from './fakes.ts';

const box = (name: string, x: number, more: Partial<NodeDef> = {}): NodeDef => ({
  name,
  position: [x, 0],
  sprite: { texture: 'box.png' },
  pointer: {},
  ...more,
});

/** Starts a game whose pixels are easy to count: 100 make a meter, and (0, 0) is in the middle. */
async function start(nodes: readonly NodeDef[], more: object = {}) {
  const setup = await startTestGame({
    project: { display: { width: 1000, height: 500 }, world: { pixelsPerMeter: 100, gravity: [0, 0] } },
    images: { 'box.png': [100, 100] },
    nodes,
    ...more,
  });
  setup.canvas.show(1000, 500);
  const { game, canvas } = setup;
  const log: string[] = [];
  const watch = (name: string) => {
    const node = game.scene.find(name)!;
    const area = node.pointer;
    area.onEnter(() => log.push(`${name} enter`));
    area.onLeave(() => log.push(`${name} leave`));
    area.onDown(() => log.push(`${name} down`));
    area.onUp(() => log.push(`${name} up`));
    area.onClick(() => log.push(`${name} click`));
    area.onDrop(() => log.push(`${name} drop`));
    return node;
  };
  /** Meters from the middle. */
  const pointer = (type: 'down' | 'move' | 'up' | 'leave', x: number, y: number, buttons = 0, frames = 1) => {
    canvas.pointer(type, 500 + x * 100, 250 + y * 100, buttons);
    for (let frame = 0; frame < frames; frame++) game.advance(STEP);
    return log.splice(0);
  };
  game.advance(STEP);
  return { ...setup, watch, pointer };
}

describe('clicks on nodes', () => {
  test('a click is a press and a release on the same node', async () => {
    const { watch, pointer, canvas } = await start([box('A', 0), box('B', 3)]);
    const a = watch('A');
    watch('B');
    expect(pointer('move', 0.4, 0)).toEqual(['A enter']);
    expect(a.pointer.hovered).toBe(true);
    expect(canvas.style.cursor).toBe('pointer');
    expect(pointer('down', 0.4, 0, 1)).toEqual(['A down']);
    expect(pointer('up', 0.4, 0)).toEqual(['A up', 'A click']);
    pointer('down', 0.4, 0, 1);
    // Another node doesn't hear of a pointer that holds this one.
    expect(pointer('move', 3, 0, 1)).toEqual(['A leave']);
    expect(pointer('up', 3, 0)).toEqual(['A up']);
    expect(pointer('move', 3, 0.1)).toEqual(['B enter']);
    expect(pointer('leave', 6, 0)).toEqual(['B leave']);
    expect(canvas.style.cursor).toBe('default');
  });

  test('the right button is no click', async () => {
    const { watch, pointer } = await start([box('A', 0)]);
    watch('A');
    pointer('down', 0, 0, 2);
    expect(pointer('up', 0, 0)).toEqual(['A up']);
  });

  test('a tap that is shorter than a frame counts', async () => {
    const { watch, canvas, pointer } = await start([box('A', 0)]);
    watch('A');
    canvas.pointer('down', 500, 250, 1, { pointerId: 5, pointerType: 'touch' });
    canvas.pointer('up', 500, 250, 0, { pointerId: 5, pointerType: 'touch' });
    expect(pointer('leave', 9, 9)).toEqual(['A enter', 'A down', 'A up', 'A click']);
    expect(pointer('leave', 9, 9)).toEqual(['A leave']);
  });

  test('the node that is drawn last gets it: z, then the order, then those below', async () => {
    const { watch, pointer, game } = await start([
      box('High', 0, { z: 1 }),
      box('Low', 0, { children: [box('Child', 0)] }),
      box('Later', 0),
    ]);
    for (const name of ['High', 'Low', 'Child', 'Later']) watch(name);
    const { scene } = game;
    expect(pointer('move', 0, 0)).toEqual(['High enter']);
    scene.find('High')!.visible = false;
    expect(pointer('move', 0, 0)).toEqual(['High leave', 'Later enter']);
    scene.find('Later')!.pointer.enabled = false;
    expect(pointer('move', 0, 0)).toEqual(['Later leave', 'Child enter']);
    scene.find('Child')!.destroy();
    expect(pointer('move', 0, 0).at(-1)).toBe('Low enter');
  });

  test('the area can be the body, a rectangle, or what the nodes below show', async () => {
    const { watch, pointer } = await start(
      [
        { name: 'Ball', position: [-3, 0], body: { shapes: [{ kind: 'circle', radius: 1 }] }, pointer: { area: 'body' } },
        { name: 'Zone', rotation: Math.PI / 2, pointer: { area: { x: 0, y: 0, width: 2, height: 0.5 } } },
        { name: 'Group', position: [3, 0], pointer: {}, children: [{ name: 'Picture', sprite: { texture: 'box.png' } }] },
      ],
      { platform: { createPhysicsWorld } },
    );
    for (const name of ['Ball', 'Zone', 'Group']) watch(name);
    expect(pointer('move', -3.9, 0)).toEqual(['Ball enter']);
    expect(pointer('move', -3.9, 0.9)).toEqual(['Ball leave']);
    expect(pointer('move', -0.4, 1.9)).toEqual(['Zone enter']);
    expect(pointer('move', 3.4, 0)).toEqual(['Zone leave', 'Group enter']);
  });

  test('while the game is paused, only nodes that run then hear of it', async () => {
    const { watch, pointer, game } = await start([box('A', 0), box('Menu', 2, { runsWhenPaused: true })]);
    watch('A');
    watch('Menu');
    const { Game } = await import('../../src/incline.ts');
    Game.pause();
    expect(pointer('move', 0, 0)).toEqual([]);
    expect(pointer('move', 2, 0)).toEqual(['Menu enter']);
    Game.resume();
    game.scene.find('Menu')!.pointer.enabled = false;
    expect(pointer('move', 0, 0)).toEqual(['Menu leave', 'A enter']);
  });
});

describe('dragging', () => {
  test('what is gripped is what was under the pointer when it went down, also if it moves on within the frame', async () => {
    const { watch, pointer, canvas } = await start([box('A', 0, { pointer: { draggable: true } }), box('B', 2)]);
    const a = watch('A');
    watch('B');
    canvas.pointer('down', 540, 250, 1);
    expect(pointer('move', 2, 1, 1)).toEqual(['A enter', 'A down']);
    pointer('move', 2, 1, 1);
    expect(a.pointer.dragging).toBe(true);
    expect([a.position.x, a.position.y]).toEqual([expect.closeTo(1.6), expect.closeTo(1)]);
    canvas.pointer('up', 540, 250);
    // It is dropped where the button was let go.
    expect(pointer('move', 4, 2)).toEqual(['A up', 'A drop']);
    expect([a.position.x, a.position.y]).toEqual([expect.closeTo(0), expect.closeTo(0)]);
  });

  test('a node follows the pointer from where it was gripped', async () => {
    const { watch, pointer } = await start([box('A', 0, { pointer: { draggable: true } })]);
    const a = watch('A');
    pointer('down', 0.4, 0, 1);
    pointer('move', 0.42, 0, 1);
    expect(a.pointer.dragging).toBe(false);
    pointer('move', 1.4, 2, 1);
    expect(a.pointer.dragging).toBe(true);
    expect([a.position.x, a.position.y]).toEqual([expect.closeTo(1), expect.closeTo(2)]);
    expect(pointer('up', 1.4, 2)).toEqual(['A up', 'A drop']);
    pointer('move', 0, 0);
    expect(a.position.x).toBeCloseTo(1);
  });

  test.each(['dynamic', 'kinematic'] as const)('a %s body is pulled and stops when it is let go', async (type) => {
    const { watch, pointer } = await start(
      [box('A', 0, { pointer: { draggable: true }, body: { type, fixedRotation: true, shapes: [{ kind: 'box', width: 1, height: 1 }] } })],
      { platform: { createPhysicsWorld } },
    );
    const a = watch('A');
    pointer('down', 0, 0, 1);
    pointer('move', 2, 0, 1);
    if (type === 'dynamic') expect(a.position.x).toBeLessThan(1);
    pointer('move', 2, 0, 1, 90);
    expect(a.position.x).toBeCloseTo(2, 1);
    pointer('up', 2, 0, 0, 30);
    pointer('move', 0, 0, 0, 30);
    expect(a.position.x).toBeCloseTo(2, 1);
  });
});
