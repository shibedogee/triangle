import { describe, expect, test, vi } from 'vitest';
import { nameOf } from '../../src/runtime/input/bindings.ts';
import { connectInput } from '../../src/runtime/input/dom-input.ts';
import type { InputAction } from '../../src/runtime/files/project-file.ts';
import type { GamepadState } from '../../src/runtime/input/gamepad.ts';
import { Input, InputState } from '../../src/runtime/input/input.ts';
import { Node2D } from '../../src/runtime/node.ts';
import { FakeWindow, STEP, startTestGame } from './fakes.ts';

const actions: Record<string, InputAction> = {
  move: { kind: 'axis', negative: ['KeyA', 'ArrowLeft'], positive: ['KeyD'], analog: [{ gamepadAxis: 0 }] },
  jump: { kind: 'button', bindings: ['Space', 'KeyW', { gamepadButton: 0 }] },
};

/** Writes down what its hooks see of `jump`. */
class Watcher extends Node2D {
  frames: string[] = [];
  steps: string[] = [];
  override onUpdate() {
    this.frames.push(look());
  }
  override onFixedUpdate() {
    this.steps.push(look());
  }
}

/** p, d and r for pressed, down and released. */
function look(): string {
  const seen = [
    Input.pressed('jump') ? 'p' : '',
    Input.down('jump') ? 'd' : '',
    Input.released('jump') ? 'r' : '',
  ];
  return seen.join('') || '-';
}

async function startWatcher() {
  const setup = await startTestGame({
    project: { input: { actions } },
    scripts: { 'w.ts': Watcher },
    nodes: [{ name: 'W', script: { file: 'w.ts' } }],
  });
  return { ...setup, watcher: setup.game.scene.find('W') as Watcher };
}

function pad(axis: number, pressed = false, mapping = 'standard'): GamepadState {
  return { mapping, axes: [axis, 0, 0, 0], buttons: [{ pressed }] };
}

describe('buttons', () => {
  test('pressed and released are true for one frame, and down in between', async () => {
    const { game, window, watcher } = await startWatcher();
    game.advance(STEP);
    window.key('keydown', 'Space');
    game.advance(STEP);
    game.advance(STEP);
    window.key('keyup', 'Space');
    game.advance(STEP);
    game.advance(STEP);
    expect(watcher.frames).toEqual(['-', 'pd', 'd', 'r', '-']);
    expect(watcher.steps).toEqual(['-', 'pd', 'd', 'r', '-']);
  });

  test('a press that is shorter than a frame is seen', async () => {
    const { game, window, watcher } = await startWatcher();
    window.key('keydown', 'Space');
    window.key('keyup', 'Space');
    game.advance(STEP);
    game.advance(STEP);
    expect(watcher.frames).toEqual(['pdr', '-']);
    expect(watcher.steps).toEqual(['pdr', '-']);
  });

  test('frames without a step keep the press for the next step', async () => {
    const { game, window, watcher } = await startWatcher();
    window.key('keydown', 'Space');
    game.advance(STEP / 4);
    window.key('keyup', 'Space');
    game.advance(STEP / 4);
    game.advance(STEP / 4);
    expect(watcher.steps).toEqual([]);
    game.advance(STEP / 4);
    game.advance(STEP);
    expect(watcher.frames).toEqual(['pd', 'r', '-', '-', '-']);
    expect(watcher.steps).toEqual(['pdr', '-']);
  });

  test('in a frame with several steps only the first sees the press', async () => {
    const { game, window, watcher } = await startWatcher();
    window.key('keydown', 'Space');
    game.advance(3 * STEP);
    expect(watcher.steps).toEqual(['pd', 'd', 'd']);
    expect(watcher.frames).toEqual(['pd']);
  });

  test('a second key of the same action is not a second press', async () => {
    const { game, window, watcher } = await startWatcher();
    window.key('keydown', 'Space');
    game.advance(STEP);
    window.key('keydown', 'KeyW');
    game.advance(STEP);
    window.key('keyup', 'Space');
    game.advance(STEP);
    window.key('keyup', 'KeyW');
    game.advance(STEP);
    expect(watcher.frames).toEqual(['pd', 'd', 'd', 'r']);
  });

  test('presses during a pause are forgotten, keys that are still held are not', async () => {
    const { game, window, watcher, clock } = await startWatcher();
    window.key('keydown', 'Space');
    window.key('keyup', 'Space');
    game.resume();
    clock.tick(16);
    game.pause();
    window.key('keydown', 'Space');
    game.resume();
    clock.tick(16);
    expect(watcher.frames).toEqual(['-', 'd']);
  });
});

describe('axes', () => {
  test('opposite keys cancel out, and several keys for one side count once', () => {
    const input = new InputState(actions);
    input.setKey('KeyA', true);
    input.setKey('ArrowLeft', true);
    expect(input.axis('move')).toBe(-1);
    input.setKey('KeyD', true);
    expect(input.axis('move')).toBe(0);
    input.setKey('KeyA', false);
    input.setKey('ArrowLeft', false);
    expect(input.axis('move')).toBe(1);
  });

  test('a stick has a dead zone and then grows from 0 to 1', () => {
    const input = new InputState(actions);
    const read = (value: number): number => {
      input.setGamepads([null, pad(value)]);
      return input.axis('move');
    };
    expect(read(0.14)).toBe(0);
    expect(read(-0.14)).toBe(0);
    expect(read(0.16)).toBeCloseTo(0.0118, 3);
    expect(read(-0.575)).toBeCloseTo(-0.5);
    expect(read(1)).toBe(1);
    expect(read(-1.2)).toBe(-1);
  });

  test('the strongest of keys, sticks and the page wins', () => {
    const input = new InputState(actions);
    input.setGamepads([pad(0.575), pad(-1, false, '')]);
    expect(input.axis('move')).toBeCloseTo(0.5);
    input.setVirtual('move', -3);
    expect(input.axis('move')).toBe(-1);
    input.setVirtual('move', 0.1);
    expect(input.axis('move')).toBeCloseTo(0.5);
  });
});

test('gamepad buttons and buttons of the page work like keys', async () => {
  const { game, window, watcher } = await startWatcher();
  window.pads.push(pad(0, true));
  game.advance(STEP);
  window.pads[0] = pad(0, false);
  game.advance(STEP);
  game.setVirtual('jump', 1);
  game.advance(STEP);
  game.setVirtual('jump', 0);
  game.advance(STEP);
  expect(watcher.frames).toEqual(['pd', 'r', 'pd', 'r']);
});

describe('mistakes', () => {
  test('an unknown action lists the known ones', () => {
    const input = new InputState(actions);
    expect(() => input.down('jmp')).toThrow(
      'There is no input action "jmp". The project\'s actions are: move, jump',
    );
    expect(() => input.setVirtual('x', 1)).toThrow('"x"');
    expect(() => new InputState({}).axis('x')).toThrow('actions are: none');
  });

  test('reading an action as the wrong kind says what to use', () => {
    const input = new InputState(actions);
    expect(() => input.axis('jump')).toThrow('"jump" is a button. Use Input.down, pressed or');
    expect(() => input.pressed('move')).toThrow('"move" is an axis. Use Input.axis');
  });

  test('without a running game, Input says so', async () => {
    const { game } = await startTestGame({ project: { input: { actions } } });
    expect(Input.axis('move')).toBe(0);
    game.destroy();
    expect(() => Input.axis('move')).toThrow('while a game runs');
  });
});

describe('the keyboard of the page', () => {
  function connect(bound: Record<string, InputAction> = actions) {
    const window = new FakeWindow();
    const input = new InputState(bound);
    return { window, input, connection: connectInput(input, window) };
  }

  test('the browser keeps its own use of keys that no action has', () => {
    const { window, input } = connect();
    expect(window.key('keydown', 'Space').defaultPrevented).toBe(true);
    expect(window.key('keydown', 'Space', { repeat: true }).defaultPrevented).toBe(true);
    expect(window.key('keydown', 'ArrowDown').defaultPrevented).toBe(false);
    expect(input.down('jump')).toBe(true);
  });

  test.each([
    ['an input', { tagName: 'INPUT' }],
    ['a text area', { tagName: 'textarea' }],
    ['editable text', { tagName: 'DIV', isContentEditable: true }],
  ])('typing into %s does not play the game', (_name, target) => {
    const { window, input } = connect();
    expect(window.key('keydown', 'Space', { target }).defaultPrevented).toBe(false);
    input.beginFrame();
    expect(input.down('jump')).toBe(false);
    // But a key that was held before is let go wherever the focus is.
    window.key('keydown', 'Space');
    window.key('keyup', 'Space', { target });
    input.beginFrame();
    input.beginFrame();
    expect(input.down('jump')).toBe(false);
  });

  test('shortcuts of the browser are left alone, unless the game uses the modifier', () => {
    const { window, input } = connect();
    expect(window.key('keydown', 'KeyW', { ctrlKey: true }).defaultPrevented).toBe(false);
    expect(input.down('jump')).toBe(false);
    const crouch = connect({ ...actions, crouch: { kind: 'button', bindings: ['ControlLeft'] } });
    crouch.window.key('keydown', 'KeyW', { ctrlKey: true });
    expect(crouch.input.down('jump')).toBe(true);
  });

  test.each(['blur', 'hidden', 'Command'])('%s lets everything go', (how) => {
    const { window, input } = connect();
    window.key('keydown', 'Space');
    window.key('keydown', 'KeyD');
    input.setVirtual('move', 1);
    input.beginFrame();
    if (how === 'blur') window.dispatchEvent(new Event('blur'));
    if (how === 'hidden') {
      window.document.hidden = true;
      window.document.dispatchEvent(new Event('visibilitychange'));
    }
    if (how === 'Command') window.key('keyup', 'MetaLeft');
    input.beginFrame();
    expect(input.down('jump')).toBe(false);
    expect(input.released('jump')).toBe(true);
    expect(input.axis('move')).toBe(0);
    // The key is still held, so it repeats when the page has the focus again.
    window.key('keydown', 'Space', { repeat: true });
    expect(input.down('jump')).toBe(false);
  });

  test('gamepads are not read while another window has the focus', () => {
    const { window, input, connection } = connect();
    window.pads.push(pad(1, true));
    window.document.focused = false;
    connection.poll();
    expect(input.axis('move')).toBe(0);
    window.document.focused = true;
    connection.poll();
    expect(input.axis('move')).toBe(1);
    expect(input.down('jump')).toBe(true);
  });

  test('gamepads are read between frames too, once a script wants the exact moments', () => {
    vi.useFakeTimers();
    try {
      const { window, input, connection } = connect();
      let reads = 0;
      window.navigator.getGamepads = () => {
        reads++;
        return window.pads;
      };
      const readsIn = (ms: number): number => {
        reads = 0;
        connection.poll();
        vi.advanceTimersByTime(ms);
        return reads;
      };
      window.pads.push(pad(1, true));
      expect(readsIn(100)).toBe(1);
      input.usesEvents = true;
      expect(readsIn(17)).toBe(5);
      // Without more frames, it stops.
      expect(readsIn(1000)).toBe(9);
      window.pads.length = 0;
      expect(readsIn(100)).toBe(1);
      window.pads.push(pad(1, true));
      connection.poll();
      connection.disconnect();
      reads = 0;
      vi.advanceTimersByTime(100);
      expect(reads).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  test('after disconnecting, keys belong to the page again', () => {
    const { window, input, connection } = connect();
    connection.disconnect();
    expect(window.key('keydown', 'Space').defaultPrevented).toBe(false);
    expect(input.down('jump')).toBe(false);
  });
});

describe('what the player can change', () => {
  test('a new binding counts at once and on the next visit', () => {
    let saved: unknown = null;
    const store = { read: () => saved, write: (value: unknown) => void (saved = structuredClone(value)) };
    const input = new InputState(actions, store);
    input.bind('jump', ['Enter', { mouse: 0 }]);
    input.setKey('Space', true);
    expect(input.down('jump')).toBe(false);
    input.setKey('Enter', true);
    expect(input.down('jump')).toBe(true);
    input.bindAxis('move', { negative: ['KeyJ'], positive: ['KeyL'] });
    expect(saved).toEqual({
      jump: [{ key: 'Enter' }, { mouse: 0 }],
      move: { negative: [{ key: 'KeyJ' }], positive: [{ key: 'KeyL' }], analog: [] },
    });

    const again = new InputState(actions, store);
    expect(again.bindings('jump')).toEqual([{ key: 'Enter' }, { mouse: 0 }]);
    again.setKey('KeyL', true);
    expect(again.axis('move')).toBe(1);
    again.resetBindings('jump');
    expect(Object.keys(saved as object)).toEqual(['move']);
    again.resetBindings();
    expect(saved).toBe(null);
    expect(again.axisBindings('move').negative).toEqual([{ key: 'KeyA' }, { key: 'ArrowLeft' }]);
  });

  test('saved bindings that no longer fit the game are left out', () => {
    const saved = { gone: [{ key: 'KeyA' }], jump: { negative: [] }, move: { positive: [{ key: 'KeyP' }] } };
    const input = new InputState(actions, { read: () => saved, write: () => {} });
    expect(input.bindings('jump')).toHaveLength(3);
    expect(input.axisBindings('move').positive).toEqual([{ key: 'KeyP' }]);
  });

  test('mistakes in a binding say where', () => {
    const input = new InputState(actions);
    expect(() => input.bind('jump', ['w'])).toThrow('Input.bind: bindings[0] must be a KeyboardEvent.code');
    expect(() => input.bind('move', [])).toThrow('Use Input.axisBindings');
    expect(() => input.keyDown('w')).toThrow('Input.keyDown: code must be a KeyboardEvent.code');
  });

  test('the next key goes to the menu that waits for it, and not to the game', async () => {
    const input = new InputState(actions);
    const next = input.nextBinding();
    input.setKey('Space', true);
    input.beginFrame();
    expect(await next).toEqual({ key: 'Space' });
    expect(input.down('jump')).toBe(false);

    const button = input.nextBinding();
    input.setGamepads([pad(0, true)]);
    input.beginFrame();
    expect(await button).toEqual({ gamepadButton: 0 });
    input.setGamepads([pad(0, true)]);
    expect(input.down('jump')).toBe(false);
    input.setGamepads([pad(0, false)]);
    input.setGamepads([pad(0, true)]);
    expect(input.down('jump')).toBe(true);

    const none = input.nextBinding();
    input.setKey('Escape', true);
    input.beginFrame();
    expect(await none).toBe(null);
  });

  test('bindings have names for menus', () => {
    const names = [
      ...(['KeyW', 'Digit1', 'ArrowLeft', 'ControlLeft', 'PageUp', 'F5', 'Numpad4'] as const).map((key) => ({ key })),
      { mouse: 0 },
      { gamepadButton: 0 },
      { touch: 'left' } as const,
    ].map((binding) => nameOf(binding, null));
    expect(names).toEqual([
      ...['W', '1', 'Left arrow', 'Left Control', 'Page Up', 'F5', 'Numpad 4'],
      ...['Left mouse button', 'Bottom button', 'Tap on the left'],
    ]);
    expect(nameOf({ key: 'KeyW' }, new Map([['KeyW', 'z']]))).toBe('Z');
  });
});

test('a button knows how long it is held, still when it is let go', () => {
  const input = new InputState(actions);
  const frame = () => (input.beginFrame(0.1), input.heldFor('jump'));
  input.setKey('Space', true);
  expect([frame(), frame(), frame()].map((value) => value.toFixed(1))).toEqual(['0.0', '0.1', '0.2']);
  input.setKey('Space', false);
  expect([frame(), frame()].map((value) => value.toFixed(1))).toEqual(['0.3', '0.0']);
});

test('a direction is never longer than 1', async () => {
  await startTestGame({
    project: {
      input: {
        actions: {
          x: { kind: 'axis', positive: ['KeyD'] },
          y: { kind: 'axis', positive: ['KeyS'] },
        },
      },
    },
  });
  Input.setVirtual('x', 1);
  Input.setVirtual('y', 1);
  expect(Input.vector('x', 'y').x).toBeCloseTo(Math.SQRT1_2);
  Input.setVirtual('y', 0);
  expect(Input.vector('x', 'y')).toEqual({ x: 1, y: 0 });
});

describe('pointers', () => {
  test('the mouse is in pixels of the game and in the world', async () => {
    const { game, canvas } = await startTestGame({ project: { display: { width: 640, height: 360 } } });
    canvas.pointer('move', 640, 360);
    game.advance(STEP);
    canvas.pointer('move', 960, 360);
    game.advance(STEP);
    const { pointer } = Input;
    expect(pointer).toMatchObject({ kind: 'mouse', x: 480, y: 180, moved: { x: 160, y: 0 }, down: false });
    expect(pointer.world).toEqual({ x: 5, y: 0 });
    canvas.pointer('leave', 1300, 360);
    expect(Input.pointers).toHaveLength(0);
  });

  test('beside the picture, in a box of another shape, it is outside', async () => {
    const { game, canvas } = await startTestGame({ project: { display: { width: 100, height: 100 } } });
    canvas.show(400, 200);
    canvas.pointer('move', 100, 100);
    game.advance(STEP);
    expect([Input.pointer.x, Input.pointer.y]).toEqual([0, 50]);
  });

  test('buttons of the mouse are known apart', async () => {
    const { game, canvas } = await startTestGame({
      project: { input: { actions: { shoot: { kind: 'button', bindings: [{ mouse: 0 }] }, aim: { kind: 'button', bindings: [{ mouse: 2 }] } } } },
    });
    const look = () => {
      game.advance(STEP);
      const { down, pressed, released, button } = Input.pointer;
      return { down, pressed, released, button, shoot: Input.down('shoot'), aim: Input.down('aim') };
    };
    canvas.pointer('down', 0, 0, 2);
    expect(look()).toEqual({ down: true, pressed: true, released: false, button: 2, shoot: false, aim: true });
    // The browser tells of a second button with a move.
    canvas.pointer('move', 0, 0, 3);
    expect(look()).toEqual({ down: true, pressed: false, released: false, button: 0, shoot: true, aim: true });
    canvas.pointer('up', 0, 0, 0);
    expect(look()).toEqual({ down: false, pressed: false, released: true, button: 0, shoot: false, aim: false });
  });

  test('each finger is a pointer until it is lifted, and half of the screen can be a button', async () => {
    const { game, canvas } = await startTestGame({
      project: { input: { actions: { jump: { kind: 'button', bindings: [{ touch: 'left' }] } } } },
    });
    const finger = (pointerId: number) => ({ pointerId, pointerType: 'touch' });
    canvas.pointer('down', 1000, 10, 1, finger(7));
    game.advance(STEP);
    expect(Input.pointer.id).toBe(7);
    expect(Input.device).toBe('touch');
    expect(Input.down('jump')).toBe(false);
    canvas.pointer('down', 10, 10, 1, finger(8));
    canvas.pointer('down', 20, 10, 1, finger(9));
    canvas.pointer('up', 10, 10, 0, finger(8));
    canvas.pointer('leave', 10, 10, 0, finger(8));
    game.advance(STEP);
    expect(Input.pointers.map(({ id, down, released }) => [id, down, released])).toEqual([
      [7, true, false],
      [8, true, true],
      [9, true, false],
    ]);
    expect(Input.down('jump')).toBe(true);
    canvas.pointer('cancel', 20, 10, 0, finger(9));
    canvas.pointer('up', 1000, 10, 0, finger(7));
    game.advance(STEP);
    expect(Input.pointers.map(({ id }) => id)).toEqual([7, 9]);
    expect(Input.down('jump')).toBe(false);
    game.advance(STEP);
    expect(Input.pointers).toEqual([]);
    expect(Input.pointer.id).toBe(7);
  });

  test('the wheel scrolls the page until the game asks for it', async () => {
    const { game, canvas } = await startTestGame();
    const turn = () => {
      const event = Object.assign(new Event('wheel', { cancelable: true }), { deltaY: 3, deltaMode: 1 });
      canvas.dispatchEvent(event);
      game.advance(STEP);
      return event.defaultPrevented;
    };
    expect(turn()).toBe(false);
    expect(Input.wheel).toBe(0);
    expect(turn()).toBe(true);
    expect(Input.wheel).toBeCloseTo(100);
  });
});

test('gamepads have names, triggers and a rumble', async () => {
  const { game, window } = await startTestGame({
    project: { input: { actions: { gas: { kind: 'axis', positive: [{ gamepadButton: 7 }] } } } },
  });
  const played: unknown[] = [];
  const changes: string[] = [];
  Input.onDeviceChange((device) => changes.push(device));
  const buttons = Array.from({ length: 16 }, () => ({ pressed: false, value: 0 }));
  buttons[7] = { pressed: true, value: 0.4 };
  window.pads.push(null, {
    ...{ id: 'Pad', mapping: 'standard', axes: [0, 0, 0, 0], buttons },
    vibrationActuator: { playEffect: async (_type, options) => void played.push(options) },
  });
  game.advance(STEP);
  const [gamepad] = Input.gamepads;
  expect(gamepad).toMatchObject({ index: 1, name: 'Pad' });
  expect(gamepad?.pressed(7)).toBe(true);
  expect(Input.axis('gas')).toBeCloseTo(0.4);
  gamepad?.rumble(0.2, 2);
  expect(played).toEqual([{ duration: 200, strongMagnitude: 1, weakMagnitude: 1 }]);
  window.key('keydown', 'KeyQ');
  game.advance(STEP);
  expect(changes).toEqual(['gamepad', 'keyboard']);
  expect(Input.keyPressed('KeyQ')).toBe(true);
  window.pads.length = 0;
  game.advance(STEP);
  expect(Input.gamepads).toEqual([]);
});

describe('a game that is only a part of a page', () => {
  const start = () =>
    startTestGame({
      project: { input: { actions } },
      scripts: { 'w.ts': Watcher },
      nodes: [{ name: 'W', script: { file: 'w.ts' } }],
      options: { keys: 'focus' },
    });

  test('takes keys only while its canvas has the focus', async () => {
    const { game, window, canvas } = await start();
    const watcher = game.scene.find('W') as Watcher;
    const elsewhere = window.key('keydown', 'Space');
    game.advance(STEP);
    const here = window.key('keydown', 'Space', { target: canvas });
    game.advance(STEP);
    expect(watcher.frames).toEqual(['-', 'pd']);
    expect([elsewhere.defaultPrevented, here.defaultPrevented]).toEqual([false, true]);
  });

  test('lets go of all keys when the focus goes elsewhere in the page', async () => {
    const { game, window, canvas } = await start();
    const watcher = game.scene.find('W') as Watcher;
    window.key('keydown', 'Space', { target: canvas });
    game.advance(STEP);
    canvas.dispatchEvent(new Event('blur'));
    game.advance(STEP);
    expect(watcher.frames).toEqual(['pd', 'r']);
  });
});

describe('the exact moments of presses', () => {
  const lanes: Record<string, InputAction> = {
    left: { kind: 'button', bindings: ['KeyA', 'ArrowLeft', { gamepadButton: 14 }] },
    right: { kind: 'button', bindings: ['KeyD', { mouse: 0 }] },
    walk: { kind: 'axis', negative: ['KeyA'] },
  };

  /** Writes down all events that a frame and a step see. */
  class Lanes extends Node2D {
    frames: string[] = [];
    steps: string[] = [];
    override onUpdate() {
      this.frames.push(tell(Input.events('left', 'right')));
    }
    override onFixedUpdate() {
      this.steps.push(tell(Input.events()));
    }
  }
  const tell = (events: readonly { button: string; down: boolean; time: number }[]): string =>
    events.map(({ button, down, time }) => `${button}${down ? '+' : '-'}${Math.round(time * 1000)}`).join(' ');

  async function startLanes() {
    const setup = await startTestGame({ project: { input: { actions: lanes } }, scripts: { 'l.ts': Lanes }, nodes: [{ name: 'L', script: { file: 'l.ts' } }] });
    return { ...setup, lanes: setup.game.scene.find('L') as Lanes };
  }

  test('all of them are there in their order, also several in one frame', async () => {
    const { game, window, lanes } = await startLanes();
    window.key('keydown', 'KeyA', { timeStamp: 101 });
    window.key('keydown', 'KeyD', { timeStamp: 104 });
    window.key('keyup', 'KeyA', { timeStamp: 109 });
    window.key('keydown', 'KeyA', { timeStamp: 113 });
    game.advance(STEP);
    game.advance(STEP);
    expect(lanes.frames).toEqual(['left+101 right+104 left-109 left+113', '']);
    expect(lanes.steps).toEqual(['left+101 right+104 left-109 left+113', '']);
    // A second key of the same action is not a second press.
    window.key('keydown', 'ArrowLeft', { timeStamp: 120 });
    window.key('keyup', 'KeyA', { timeStamp: 125 });
    window.key('keyup', 'ArrowLeft', { timeStamp: 130 });
    game.advance(STEP);
    expect(lanes.frames.at(-1)).toBe('left-130');
    expect(() => Input.events('lift')).toThrow('There is no input action "lift"');
    expect(() => Input.events('walk')).toThrow('is an axis');
    game.destroy();
  });

  test('frames without a step keep them for the next one, and a pause forgets them', async () => {
    const { game, window, lanes } = await startLanes();
    window.key('keydown', 'KeyA', { timeStamp: 101 });
    game.advance(STEP / 2);
    window.key('keyup', 'KeyA', { timeStamp: 109 });
    game.advance(STEP / 2);
    expect(lanes.frames).toEqual(['left+101', 'left-109']);
    expect(lanes.steps).toEqual(['left+101 left-109']);
    window.key('keydown', 'KeyA', { timeStamp: 120 });
    game.resume();
    game.pause();
    game.advance(STEP);
    expect(lanes.frames.at(-1)).toBe('');
    game.destroy();
  });

  test('pointers and gamepads have them too', async () => {
    const { game, window, canvas, clock, lanes } = await startLanes();
    canvas.pointer('down', 5, 5, 1, { timeStamp: 201 });
    game.advance(STEP);
    expect(lanes.frames.at(-1)).toBe('right+201');
    expect(Input.pointer.time).toBeCloseTo(0.201, 9);
    canvas.pointer('move', 6, 5, 1, { timeStamp: 205 });
    canvas.pointer('up', 6, 5, 0, { timeStamp: 207 });
    game.advance(STEP);
    expect(Input.pointer.time).toBeCloseTo(0.207, 9);
    clock.time = 300;
    const buttons = Array.from({ length: 17 }, () => ({ pressed: false }));
    window.pads[0] = { mapping: 'standard', axes: [0, 0, 0, 0], buttons, timestamp: 290 };
    game.advance(STEP);
    clock.time = 316;
    // The pad says when it has changed.
    window.pads[0] = { ...window.pads[0], buttons: buttons.with(14, { pressed: true }), timestamp: 307 };
    game.advance(STEP);
    expect(lanes.frames.at(-1)).toBe('left+307');
    // One that says nothing of use is taken to have changed now.
    clock.time = 333;
    window.pads[0] = { ...window.pads[0], buttons, timestamp: 0 };
    game.advance(STEP);
    expect(lanes.frames.at(-1)).toBe('left-333');
    Input.setVirtual('left', 1);
    game.advance(STEP);
    expect(lanes.frames.at(-1)).toBe('left+333');
    game.destroy();
  });
});
