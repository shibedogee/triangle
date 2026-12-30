import { beforeEach, expect, test, vi } from 'vitest';
import { cancelAnimationFrame, clearTimeout, requestAnimationFrame, runFrames, runTimers, setInterval, setTimeout } from '../../src/native/turns.ts';

let time = 0;
const until = (then: number): void => {
  time = then;
  runTimers();
};
beforeEach(() => {
  vi.stubGlobal('nativeNow', () => time);
  time = 0;
});

test('timers run in the order in which they are due', () => {
  const ran: string[] = [];
  setTimeout(() => ran.push('late'), 30);
  setTimeout((name: string) => ran.push(name), 10, 'early');
  const gone = setTimeout(() => ran.push('gone'), 20);
  setTimeout(() => clearTimeout(gone), 5);
  until(9);
  expect(ran).toEqual([]);
  until(40);
  expect(ran).toEqual(['early', 'late']);
});

test('a repeating timer doesn’t catch up on what a long frame has missed', () => {
  let count = 0;
  const id = setInterval(() => count++, 10);
  until(10);
  until(20);
  until(500);
  expect(count).toBe(3);
  until(501);
  expect(count).toBe(4);
  clearTimeout(id);
  until(1000);
  expect(count).toBe(4);
});

test('a timer that begins in another waits for the next frame', () => {
  let count = 0;
  const again = (): void => {
    count++;
    setTimeout(again);
  };
  const id = setTimeout(again);
  until(0);
  expect(count).toBe(1);
  until(0);
  expect(count).toBe(2);
  clearTimeout(id + 2);
});

test('an error in one doesn’t keep the others from running', () => {
  const error = vi.spyOn(console, 'error').mockImplementation(() => {});
  const ran: number[] = [];
  requestAnimationFrame(() => {
    throw new Error('broken');
  });
  const gone = requestAnimationFrame(() => ran.push(-1));
  requestAnimationFrame((now) => ran.push(now));
  cancelAnimationFrame(gone);
  runFrames(16);
  runFrames(32);
  expect(ran).toEqual([16]);
  expect(error).toHaveBeenCalledOnce();
  error.mockRestore();
});
