import { describe, expect, test } from 'vitest';
import { Button, Input, Label, type ScrollArea, type Slider, type Toggle, Ui, type UiElement, type UiType } from '../../src/incline.ts';
import type { NodeDef } from '../../src/runtime/files/scene-file.ts';
import { stateOf } from '../../src/runtime/node.ts';
import { STEP, startTestGame, type TestSetup } from './fakes.ts';

const element = (name: string, type: UiType, more: Partial<NodeDef>, ...children: NodeDef[]): NodeDef => ({ name, type, ...more, children });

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
  const find = <T extends UiElement = Button>(name: string) => game.scene.find<T>(name)!;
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
      element('A', 'Panel', { width: 100, height: 50, x: 10, y: 20 }),
      element('B', 'Panel', { width: 100, height: 50, anchor: 'bottomRight', x: -5, y: -6 }),
      element(
        'C',
        'Panel', { anchor: 'fill', x: 50, y: 40, padding: 10 },
        element('D', 'Panel', { anchor: 'center', width: 20, height: 10 }),
      ),
    ]);
    expect(bounds('A')).toEqual([10, 20, 100, 50]);
    expect(bounds('B')).toEqual([295, 244, 100, 50]);
    expect(bounds('C')).toEqual([50, 40, 300, 220]);
    expect(bounds('D')).toEqual([190, 145, 20, 10]);
  });

  test('without a size they are as large as what is in them', async () => {
    const { bounds } = await start([
      element('Button', 'Button', { text: 'Play', fontSize: 12, padding: 10 }),
      element('Image', 'Picture', { texture: 'box.png', x: 100, y: 0 }),
      element('Box', 'Panel', { padding: 5, x: 200, y: 0 }, element('In', 'Panel', { width: 10, height: 10, x: 3, y: 4 })),
      element('Toggle', 'Toggle', { text: 'On', fontSize: 12, gap: 8, x: 0, y: 100 }),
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
        'Column', { anchor: 'center', gap: 5, padding: 10 },
        element('Wide', 'Button', { width: 100, height: 20 }),
        element('Long', 'Button', { height: 30 }),
        element('Icon', 'Picture', { texture: 'box.png', anchor: 'right' }),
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
        'Row', { width: 200, height: 40, gap: 10 },
        element('Icon', 'Picture', { texture: 'box.png' }),
        element('Bar', 'ProgressBar', { anchor: 'fill', width: 50 }),
        element('End', 'Panel', { width: 20, height: 10, anchor: 'top' }),
      ),
    ]);
    expect(bounds('Icon')).toEqual([0, 14, 30, 12]);
    expect(bounds('Bar')).toEqual([40, 0, 130, 40]);
    expect(bounds('End')).toEqual([180, 0, 20, 10]);
  });

  test('a grid makes room for the largest in each column and row', async () => {
    const box = (name: string, width: number, height: number) => element(name, 'Panel', { width, height });
    const { bounds } = await start([
      element('Grid', 'Grid', { columns: 2, gap: 1 }, box('A', 10, 10), box('B', 20, 30), box('C', 15, 5)),
    ]);
    expect(bounds('Grid')).toEqual([0, 0, 36, 36]);
    expect(bounds('A')).toEqual([0, 10, 10, 10]);
    expect(bounds('B')).toEqual([16, 0, 20, 30]);
    expect(bounds('C')).toEqual([0, 31, 15, 5]);
  });

  test('text breaks into lines where its element ends', async () => {
    const { bounds, find } = await start([
      element('Free', 'Label', { text: 'aaaa bbbb', fontSize: 12 }),
      element('Tight', 'Label', { text: 'aaaa bbbb', fontSize: 12, width: 30, x: 0, y: 50 }),
      element('Box', 'Column', { width: 30, x: 0, y: 100 }, element('In', 'Label', { text: 'aaaa bbbb', fontSize: 12 })),
    ]);
    expect(bounds('Free')).toEqual([0, 0, 45, 12]);
    expect(bounds('Tight')).toEqual([0, 50, 30, 24]);
    expect(bounds('In')).toEqual([0, 100, 30, 24]);
    find('In').text = 'a';
    expect(bounds('In')).toEqual([0, 100, 30, 24]);
  });

  test('the size of the interface, hidden nodes, and a scale of the node', async () => {
    const { bounds, find, frame } = await start([
      element('Row', 'Row', { anchor: 'right' }, element('A', 'Panel', { width: 50, height: 20 }), element('B', 'Panel', { width: 50, height: 20 })),
    ]);
    expect(bounds('Row')).toEqual([300, 140, 100, 20]);
    find('A').visible = false;
    Ui.scale = 2;
    frame();
    expect(bounds('Row')).toEqual([300, 130, 100, 40]);
    expect(bounds('B')).toEqual([300, 130, 100, 40]);
    find('B').scale.x = 0.5;
    frame();
    expect(bounds('B')).toEqual([325, 130, 50, 40]);
  });
});

describe('what the player does', () => {
  test('a click on a button, and not on what is behind it', async () => {
    const { find, click, frame, canvas } = await start([
      element('Behind', 'Button', { width: 100, height: 40 }),
      element('Front', 'Button', { width: 50, height: 40 }, element('Words', 'Label', { text: 'Hi' })),
      { name: 'World', position: [0, 0], pointer: { area: { x: -9, y: -9, width: 18, height: 18 } } },
    ]);
    const log: string[] = [];
    find('Behind').clicked.on(() => log.push('behind'));
    find('Front').clicked.on(() => log.push('front'));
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
    const { find, click } = await start([element('Label', 'Label', { text: 'Hello' })]);
    expect(stateOf(find('Label')).ui!.covers).toBe(false);
    let count = 0;
    const stop = find('Label').clicked.on(() => count++);
    click(5, 5);
    stop();
    click(5, 5);
    expect(count).toBe(1);
  });

  test('toggles and sliders tell of changes by the player, not of those by scripts', async () => {
    const { find, click, canvas, frame } = await start([
      element('Toggle', 'Toggle', { text: 'Sound', checked: true }),
      element('Slider', 'Slider', { width: 120, height: 20, x: 0, y: 50, max: 10, stepSize: 2.5 }),
    ]);
    const log: unknown[] = [];
    find<Toggle>('Toggle').changed.on(({ checked }) => log.push(checked));
    find<Slider>('Slider').changed.on(({ value }) => log.push(value));
    click(5, 5);
    find<Toggle>('Toggle').checked = true;
    canvas.pointer('down', 60, 60, 1);
    frame();
    canvas.pointer('move', 62, 60, 1);
    frame();
    canvas.pointer('move', 400, 200, 1);
    frame();
    canvas.pointer('up', 400, 200, 0);
    find<Slider>('Slider').value = 1.2;
    frame();
    expect(log).toEqual([false, 5, 10]);
    expect(find<Slider>('Slider').value).toBe(0);
  });

  test('a scroll moves with the pointer and the wheel, and what is outside gets no clicks', async () => {
    const { find, bounds, canvas, frame, click } = await start([
      element(
        'List',
        'ScrollArea', { width: 100, height: 60 },
        element('Column', 'Column', {}, ...['A', 'B', 'C', 'D'].map((name) => element(name, 'Button', { width: 100, height: 30 }))),
      ),
    ]);
    const log: string[] = [];
    for (const name of ['A', 'B', 'C', 'D']) find(name).clicked.on(() => log.push(name));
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
    find<ScrollArea>('List').scrollY = 1000;
    frame();
    expect(bounds('D')).toEqual([0, 30, 100, 30]);
    canvas.pointer('move', 50, 10);
    frame();
    const turn = Object.assign(new Event('wheel', { cancelable: true }), { deltaY: -30, deltaMode: 0 });
    canvas.dispatchEvent(turn);
    expect(turn.defaultPrevented).toBe(true);
    frame();
    expect(find<ScrollArea>('List').scrollY).toBe(30);
    click(50, 10);
    expect(log).toEqual(['B']);
  });
});

describe('keys and the gamepad', () => {
  const button = (name: string, x: number, y: number, more: Partial<NodeDef> = {}) =>
    element(name, 'Button', { width: 50, height: 20, x, y, ...more });

  test('the focus goes to the nearest element, and Enter clicks it', async () => {
    const { tap, find, window, frame } = await start([
      button('A', 0, 0, { autofocus: true }),
      button('B', 100, 5),
      button('C', 0, 100),
      button('Off', 0, 50, { enabled: false }),
    ]);
    const log: string[] = [];
    find('C').clicked.on(() => log.push('C'));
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
      button('A', 0, 0, { autofocus: true }),
      button('B', 0, 50),
      button('C', 0, 100),
      element('Slider', 'Slider', { x: 0, y: 150, width: 100, height: 20 }),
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
    expect(find<Slider>('Slider').value).toBeCloseTo(0.05);
    pad(-1);
    frame();
  });

  test('a menu in front keeps the focus, and an element that goes away loses it', async () => {
    const { tap, frame, find } = await start([
      button('Behind', 0, 0),
      element('Menu', 'Panel', { anchor: 'fill' }, button('Resume', 0, 0), button('Quit', 0, 50)),
    ]);
    find('Resume').focus();
    tap('Tab');
    tap('Tab');
    expect(Ui.focused?.name).toBe('Resume');
    find('Menu').visible = false;
    frame();
    frame();
    expect(Ui.focused).toBe(null);
    tap('Tab');
    expect(Ui.focused?.name).toBe('Behind');
    find('Behind').destroy();
    frame();
    expect(Ui.focused).toBe(null);
  });
});

describe('elements as nodes', () => {
  const fails = (node: NodeDef | Record<string, unknown>) => expect(start([node as unknown as NodeDef])).rejects;

  test('what a kind has no use for is an error that says so', async () => {
    await fails(element('A', 'Label', { value: 3 })).toThrow(
      'scenes/test.scene: nodes[0].value is not for a Label, only for: Slider, ProgressBar',
    );
    await fails(element('A', 'Label', { sprite: { texture: 'box.png' } })).toThrow(
      'nodes[0].sprite is for nodes in the world, and a Label is on the screen. Give it a node of its own',
    );
    await fails(element('A', 'Label', { position: [1, 2] })).toThrow('nodes[0].position is for nodes in the world');
    await fails({ name: 'A', anchor: 'center' }).toThrow('nodes[0].anchor is only for elements of the user interface');
    await fails({ name: 'A', type: 'Window' }).toThrow('nodes[0].type must be one of "Node2D", "Label"');
    await fails({ name: 'A', ui: { kind: 'label' } }).toThrow('nodes[0].ui is from an older version');
    const { find } = await start([element('A', 'Label', { text: 'x' })]);
    expect(find('A')).toBeInstanceOf(Label);
    expect('value' in find('A')).toBe(false);
    expect(() => find('A').addComponent('sprite', { texture: 'box.png' })).toThrow('"A" is a Label, which is on the screen');
  });

  test('scripts make them with new, before and after they are in the scene', async () => {
    const { game, click } = await start([element('Menu', 'Column', {}), { name: 'Holder', children: [] }]);
    const log: string[] = [];
    class Start extends Button {
      override text = 'Go';
      override fontSize = 12;
      override onClick(): void {
        log.push(`${this.name} ${this.text}`);
      }
    }
    const [one, two] = [new Start(), new Start('Second')];
    one.width = 100;
    game.scene.find('Menu')!.add(one);
    game.scene.find('Holder')!.add(two);
    two.x = 200;
    game.advance(STEP);
    expect([one.bounds.width, one.bounds.height, one.parent?.name, one.text]).toEqual([100, 32, 'Menu', 'Go']);
    click(210, 10);
    click(10, 10);
    expect(log).toEqual(['Second Go', 'Button Go']);
    expect(game.scene.findAll({ script: Button }).map(({ name }) => name)).toEqual(['Button', 'Second']);
  });
});

describe('scripts of elements', () => {
  const scripts = {
    'scripts/start.ts': class Start extends Button {
      static override readonly exposed = ['scene_'];
      scene_ = '';
      log: string[] = [];
      override text = 'From the script';
      override onClick(): void {
        this.log.push(`hook ${this.scene_}`);
      }
      override onReady(): void {
        this.clicked.on(() => this.log.push('listener'));
      }
    },
  };

  test('their hooks run before those that listen, and the scene has the last word on settings', async () => {
    const { find, click } = await start(
      [
        element('One', 'Button', { script: { file: 'scripts/start.ts', props: { scene_: 'level' } } }),
        element('Two', 'Button', { y: 100, text: 'From the scene', script: { file: 'scripts/start.ts' } }),
      ],
      { scripts },
    );
    expect([find('One').text, find('Two').text]).toEqual(['From the script', 'From the scene']);
    click(5, 5);
    expect((find('One') as unknown as { log: string[] }).log).toEqual(['hook level', 'listener']);
  });

  test('a script for another kind is an error that says what to do', async () => {
    const file = 'scripts/start.ts';
    await expect(start([element('A', 'Label', { script: { file } })], { scripts })).rejects.toThrow(
      'nodes[0].script (scripts/start.ts) can\'t be used here, because "A" is a Label. Its class has to extend Label',
    );
    await expect(start([{ name: 'A', script: { file } }], { scripts })).rejects.toThrow('"A" is a Node2D. Its class has to extend Node2D');
  });

  test('a hook that throws is reported, and those that listen still hear of it', async () => {
    const { find, click, errors } = await start([element('A', 'Button', { width: 50, height: 50, script: { file: 'scripts/bad.ts' } })], {
      scripts: {
        'scripts/bad.ts': class Bad extends Button {
          override onClick(): void {
            throw new Error('no');
          }
        },
      },
    });
    let count = 0;
    find('A').clicked.on(() => count++);
    click(5, 5);
    expect(count).toBe(1);
    expect(errors.map(String)).toEqual(['ScriptError: scripts/bad.ts: onClick of "A" failed: no']);
  });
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
