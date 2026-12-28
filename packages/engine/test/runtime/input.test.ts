import { describe, expect, test } from 'vitest';
import { connectInput } from '../../src/runtime/dom-input.ts';
import type { InputAction } from '../../src/runtime/files/project-file.ts';
import { type GamepadState, Input, InputState } from '../../src/runtime/input.ts';
import { Node2D } from '../../src/runtime/node.ts';
import { FakeWindow, STEP, startTestGame } from './fakes.ts';

const actions: Record<string, InputAction> = {
  move: { kind: 'axis', negative: ['KeyA', 'ArrowLeft'], positive: ['KeyD'], gamepadAxis: 0 },
  jump: { kind: 'button', keys: ['Space', 'KeyW'], gamepadButtons: [0] },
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
    const crouch = connect({ ...actions, crouch: { kind: 'button', keys: ['ControlLeft'] } });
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

  test('after disconnecting, keys belong to the page again', () => {
    const { window, input, connection } = connect();
    connection.disconnect();
    expect(window.key('keydown', 'Space').defaultPrevented).toBe(false);
    expect(input.down('jump')).toBe(false);
  });
});
