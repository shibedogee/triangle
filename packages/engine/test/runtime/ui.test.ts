import { describe, expect, test } from 'vitest';
import { Input, Ui } from '../../src/incline.ts';
import type { NodeDef } from '../../src/runtime/files/scene-file.ts';
import type { UiDef } from '../../src/runtime/ui/element.ts';
import { STEP, startTestGame, type TestSetup } from './fakes.ts';

const element = (name: string, ui: UiDef, ...children: NodeDef[]): NodeDef => ({ name, ui, children });

/** Starts a game of 400 x 300 pixels. Its letters are half a line / 1.2 wide. */
async function start(nodes: readonly NodeDef[], more: Partial<TestSetup> = {}) {
  const setup = await startTestGame({
    project: {
      display: { width: 400, height: 300 },
      input: { actions: { jump: { kind: 'button', bindings: ['Space', { gamepadButton: 0 }, { mouse: 0 }] } } },
    },
    images: { 'box.png': [30, 12] },
    nodes,
    ...more,
  });
  const { game, canvas, window } = setup;
  canvas.show(400, 300);
  const find = (name: string) => game.scene.find(name)!.ui;
  const bounds = (name: string) => {
    const { x, y, width, height } = find(name).bounds;
    return [x, y, width, height].map((value) => Math.round(value * 10) / 10);
  };
  const frame = (count = 1) => {
    for (let i = 0; i < count; i++) game.advance(STEP);
  };
  const tap = (code: string) => {
    window.key('keydown', code);
    frame();
    window.key('keyup', code);
    frame();
  };
  const click = (x: number, y: number) => {
    canvas.pointer('down', x, y, 1);
    frame();
    canvas.pointer('up', x, y, 0);
    frame();
  };
  frame();
  return { ...setup, find, bounds, frame, tap, click };
}

describe('where elements are', () => {
  test('they hold on to sides of the screen and of the element above', async () => {
    const { bounds } = await start([
      element('A', { kind: 'panel', size: [100, 50], offset: [10, 20] }),
      element('B', { kind: 'panel', size: [100, 50], anchor: 'bottomRight', offset: [-5, -6] }),
      element(
        'C',
        { kind: 'panel', anchor: 'fill', offset: [50, 40], padding: 10 },
        element('D', { kind: 'panel', anchor: 'center', width: 20, height: 10 }),
      ),
    ]);
    expect(bounds('A')).toEqual([10, 20, 100, 50]);
    expect(bounds('B')).toEqual([295, 244, 100, 50]);
    expect(bounds('C')).toEqual([50, 40, 300, 220]);
    expect(bounds('D')).toEqual([190, 145, 20, 10]);
  });

  test('without a size they are as large as what is in them', async () => {
    const { bounds } = await start([
      element('Button', { kind: 'button', text: 'Play', fontSize: 12, padding: 10 }),
      element('Image', { kind: 'image', background: 'box.png', offset: [100, 0] }),
      element('Box', { kind: 'panel', padding: 5, offset: [200, 0] }, element('In', { kind: 'panel', size: [10, 10], offset: [3, 4] })),
      element('Toggle', { kind: 'toggle', text: 'On', fontSize: 12, gap: 8, offset: [0, 100] }),
    ]);
    expect(bounds('Button')).toEqual([0, 0, 40, 32]);
    expect(bounds('Image')).toEqual([100, 0, 30, 12]);
    expect(bounds('Box')).toEqual([200, 0, 23, 24]);
    expect(bounds('Toggle')).toEqual([0, 100, 30, 12]);
  });

  test('a column has its elements one under the other, all as wide as the widest', async () => {
    const { bounds } = await start([
      element(
        'Menu',
        { kind: 'column', anchor: 'center', gap: 5, padding: 10 },
        element('Wide', { kind: 'button', size: [100, 20] }),
        element('Long', { kind: 'button', height: 30 }),
        element('Icon', { kind: 'image', background: 'box.png', anchor: 'right' }),
      ),
    ]);
    expect(bounds('Menu')).toEqual([140, 104, 120, 92]);
    expect(bounds('Wide')).toEqual([150, 114, 100, 20]);
    expect(bounds('Long')).toEqual([150, 139, 100, 30]);
    expect(bounds('Icon')).toEqual([220, 174, 30, 12]);
  });

  test('in a row, one with the anchor fill takes the room that is left', async () => {
    const { bounds } = await start([
      element(
        'Row',
        { kind: 'row', size: [200, 40], gap: 10 },
        element('Icon', { kind: 'image', background: 'box.png' }),
        element('Bar', { kind: 'progress', anchor: 'fill', width: 50 }),
        element('End', { kind: 'panel', size: [20, 10], anchor: 'top' }),
      ),
    ]);
    expect(bounds('Icon')).toEqual([0, 14, 30, 12]);
    expect(bounds('Bar')).toEqual([40, 0, 130, 40]);
    expect(bounds('End')).toEqual([180, 0, 20, 10]);
  });

  test('a grid makes room for the largest in each column and row', async () => {
    const box = (name: string, width: number, height: number) => element(name, { kind: 'panel', size: [width, height] });
    const { bounds } = await start([
      element('Grid', { kind: 'grid', columns: 2, gap: 1 }, box('A', 10, 10), box('B', 20, 30), box('C', 15, 5)),
    ]);
    expect(bounds('Grid')).toEqual([0, 0, 36, 36]);
    expect(bounds('A')).toEqual([0, 10, 10, 10]);
    expect(bounds('B')).toEqual([16, 0, 20, 30]);
    expect(bounds('C')).toEqual([0, 31, 15, 5]);
  });

  test('text breaks into lines where its element ends', async () => {
    const { bounds, find } = await start([
      element('Free', { kind: 'label', text: 'aaaa bbbb', fontSize: 12 }),
      element('Tight', { kind: 'label', text: 'aaaa bbbb', fontSize: 12, width: 30, offset: [0, 50] }),
      element('Box', { kind: 'column', width: 30, offset: [0, 100] }, element('In', { kind: 'label', text: 'aaaa bbbb', fontSize: 12 })),
    ]);
    expect(bounds('Free')).toEqual([0, 0, 45, 12]);
    expect(bounds('Tight')).toEqual([0, 50, 30, 24]);
    expect(bounds('In')).toEqual([0, 100, 30, 24]);
    find('In').text = 'a';
    expect(bounds('In')).toEqual([0, 100, 30, 24]);
  });

  test('the size of the interface, hidden nodes, and a scale of the node', async () => {
    const { bounds, game, frame } = await start([
      element('Row', { kind: 'row', anchor: 'right' }, element('A', { kind: 'panel', size: [50, 20] }), element('B', { kind: 'panel', size: [50, 20] })),
    ]);
    expect(bounds('Row')).toEqual([300, 140, 100, 20]);
    game.scene.find('A')!.visible = false;
    Ui.scale = 2;
    frame();
    expect(bounds('Row')).toEqual([300, 130, 100, 40]);
    expect(bounds('B')).toEqual([300, 130, 100, 40]);
    game.scene.find('B')!.scale.x = 0.5;
    frame();
    expect(bounds('B')).toEqual([325, 130, 50, 40]);
  });
});

describe('what the player does', () => {
  test('a click on a button, and not on what is behind it', async () => {
    const { find, click, frame, canvas } = await start([
      element('Behind', { kind: 'button', size: [100, 40] }),
      element('Front', { kind: 'button', size: [50, 40] }, element('Words', { kind: 'label', text: 'Hi' })),
      { name: 'World', position: [0, 0], pointer: { area: { x: -9, y: -9, width: 18, height: 18 } } },
    ]);
    const log: string[] = [];
    find('Behind').onClick(() => log.push('behind'));
    find('Front').onClick(() => log.push('front'));
    click(10, 10);
    expect(log).toEqual(['front']);
    // The button of the mouse is also bound to an action, which a click on an element doesn't reach.
    canvas.pointer('down', 10, 10, 1);
    frame();
    expect([Input.down('jump'), Ui.pointerOver, find('Front').hovered]).toEqual([false, true, true]);
    canvas.pointer('move', 60, 10, 1);
    canvas.pointer('up', 60, 10, 0);
    frame();
    expect(log).toEqual(['front']);
    find('Front').enabled = false;
    frame();
    click(10, 10);
    expect(log).toEqual(['front']);
    canvas.pointer('down', 200, 200, 1);
    frame();
    expect([Input.down('jump'), Ui.pointerOver]).toEqual([true, false]);
  });

  test('a label reacts only if a script listens', async () => {
    const { find, click } = await start([element('Label', { kind: 'label', text: 'Hello' })]);
    expect(find('Label').covers).toBe(false);
    let count = 0;
    const stop = find('Label').onClick(() => count++);
    click(5, 5);
    stop();
    click(5, 5);
    expect(count).toBe(1);
  });

  test('toggles and sliders tell of changes by the player, not of those by scripts', async () => {
    const { find, click, canvas, frame } = await start([
      element('Toggle', { kind: 'toggle', text: 'Sound', checked: true }),
      element('Slider', { kind: 'slider', size: [120, 20], offset: [0, 50], max: 10, stepSize: 2.5 }),
    ]);
    const log: unknown[] = [];
    find('Toggle').onChange(({ checked }) => log.push(checked));
    find('Slider').onChange(({ value }) => log.push(value));
    click(5, 5);
    find('Toggle').checked = true;
    canvas.pointer('down', 60, 60, 1);
    frame();
    canvas.pointer('move', 62, 60, 1);
    frame();
    canvas.pointer('move', 400, 200, 1);
    frame();
    canvas.pointer('up', 400, 200, 0);
    find('Slider').value = 1.2;
    frame();
    expect(log).toEqual([false, 5, 10]);
    expect(find('Slider').value).toBe(0);
  });

  test('a scroll moves with the pointer and the wheel, and what is outside gets no clicks', async () => {
    const { find, bounds, canvas, frame, click } = await start([
      element(
        'List',
        { kind: 'scroll', size: [100, 60] },
        element('Column', { kind: 'column' }, ...['A', 'B', 'C', 'D'].map((name) => element(name, { kind: 'button', size: [100, 30] }))),
      ),
    ]);
    const log: string[] = [];
    for (const name of ['A', 'B', 'C', 'D']) find(name).onClick(() => log.push(name));
    click(50, 75);
    expect(log).toEqual([]);
    canvas.pointer('down', 50, 50, 1);
    frame();
    canvas.pointer('move', 50, 25, 1);
    frame(1);
    canvas.pointer('up', 50, 25, 0);
    frame();
    expect(log).toEqual([]);
    expect(bounds('A')[1]).toBeLessThan(-20);
    frame(120);
    find('List').scrollY = 1000;
    frame();
    expect(bounds('D')).toEqual([0, 30, 100, 30]);
    canvas.pointer('move', 50, 10);
    frame();
    const turn = Object.assign(new Event('wheel', { cancelable: true }), { deltaY: -30, deltaMode: 0 });
    canvas.dispatchEvent(turn);
    expect(turn.defaultPrevented).toBe(true);
    frame();
    expect(find('List').scrollY).toBe(30);
    click(50, 10);
    expect(log).toEqual(['B']);
  });
});

describe('keys and the gamepad', () => {
  const button = (name: string, x: number, y: number, more: Partial<UiDef> = {}) =>
    element(name, { kind: 'button', size: [50, 20], offset: [x, y], ...more });

  test('the focus goes to the nearest element, and Enter clicks it', async () => {
    const { tap, find, window, frame } = await start([
      button('A', 0, 0, { focused: true }),
      button('B', 100, 5),
      button('C', 0, 100),
      button('Off', 0, 50, { enabled: false }),
    ]);
    const log: string[] = [];
    find('C').onClick(() => log.push('C'));
    expect(Ui.focused?.name).toBe('A');
    tap('ArrowRight');
    expect(Ui.focused?.name).toBe('B');
    tap('ArrowLeft');
    tap('ArrowDown');
    expect(Ui.focused?.name).toBe('C');
    window.key('keydown', 'Space');
    frame();
    // The game's action has the same key, but the button has the focus.
    expect(Input.down('jump')).toBe(false);
    expect(Input.keyDown('Space')).toBe(true);
    window.key('keyup', 'Space');
    expect(log).toEqual(['C']);
    tap('Tab');
    expect(Ui.focused?.name).toBe('A');
    Ui.blur();
    tap('Space');
    expect(log).toEqual(['C']);
  });

  test('without the focus, keys belong to the game', async () => {
    const { tap } = await start([button('A', 0, 0), button('B', 0, 50)], {
      project: { input: { actions: { up: { kind: 'button', bindings: ['ArrowUp'] } } } },
    });
    tap('ArrowUp');
    expect(Ui.focused).toBe(null);
    tap('ArrowDown');
    expect(Ui.focused?.name).toBe('A');
    tap('ArrowDown');
    expect(Ui.focused?.name).toBe('B');
    Ui.blur();
    Ui.navigation = false;
    tap('ArrowDown');
    expect(Ui.focused).toBe(null);
  });

  test('an arrow that is held goes on after a while, and a gamepad works too', async () => {
    const { window, frame, find } = await start([
      button('A', 0, 0, { focused: true }),
      button('B', 0, 50),
      button('C', 0, 100),
      element('Slider', { kind: 'slider', offset: [0, 150], size: [100, 20] }),
    ]);
    const pad = (button: number, axis = 0) => {
      const buttons = Array.from({ length: 16 }, (_, index) => ({ pressed: index === button }));
      window.pads[0] = { mapping: 'standard', axes: [axis, 0, 0, 0], buttons };
    };
    pad(13);
    frame(20);
    expect(Ui.focused?.name).toBe('B');
    frame(8);
    expect(Ui.focused?.name).toBe('C');
    frame(8);
    expect(Ui.focused?.name).toBe('Slider');
    pad(-1, 1);
    frame();
    expect(find('Slider').value).toBeCloseTo(0.05);
    pad(-1);
    frame();
  });

  test('a menu in front keeps the focus, and an element that goes away loses it', async () => {
    const { tap, game, frame, find } = await start([
      button('Behind', 0, 0),
      element('Menu', { kind: 'panel', anchor: 'fill' }, button('Resume', 0, 0), button('Quit', 0, 50)),
    ]);
    find('Resume').focus();
    tap('Tab');
    tap('Tab');
    expect(Ui.focused?.name).toBe('Resume');
    game.scene.find('Menu')!.visible = false;
    frame();
    frame();
    expect(Ui.focused).toBe(null);
    tap('Tab');
    expect(Ui.focused?.name).toBe('Behind');
    game.scene.find('Behind')!.destroy();
    frame();
    expect(Ui.focused).toBe(null);
  });
});

test('what a kind has no use for is an error that says so', async () => {
  await expect(start([element('A', { kind: 'label', value: 3 })])).rejects.toThrow(
    'scenes/test.scene: nodes[0].ui.value is not for a label, only for: slider, progress',
  );
  const { find } = await start([element('A', { kind: 'label', text: 'x' })]);
  expect(() => (find('A').value = 3)).toThrow('"A" is a label, which has no value. These have one: slider, progress');
});

test('Debug writes in the world, for one frame or longer', async () => {
  const { renderer, frame } = await start([]);
  const { Debug } = await import('../../src/incline.ts');
  const shown = () => renderer.lastPicture!.views.length;
  expect(shown()).toBe(1);
  Debug.text([1, 2], 'here', { color: 0xff0000 });
  Debug.text({ x: 0, y: 0 }, 'longer', { duration: 0.05 });
  frame();
  expect(renderer.lastPicture!.views[1]!.items[1]).toMatchObject({ tx: 1, ty: 2, tint: 0xff0000 });
  expect(renderer.lastPicture!.views[1]!.items).toHaveLength(3);
  frame();
  expect(renderer.lastPicture!.views[1]!.items).toHaveLength(2);
  frame(4);
  expect(shown()).toBe(1);
});
