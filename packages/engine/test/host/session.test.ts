import { describe, expect, test, vi } from 'vitest';
import { connectHost, type HostChannel, type HostMessage, nativeChannel, socketAddress } from '../../src/host/channel.ts';
import { HostSession } from '../../src/host/session.ts';

/** A channel whose other end is the test. */
function fakeChannel() {
  const posted: HostMessage[] = [];
  const channel: HostChannel = { post: (message) => posted.push(message), onMessage: null, onClose: null };
  return { channel, posted, tell: (message: HostMessage) => channel.onMessage!(message) };
}

function fakeGame() {
  const log: string[] = [];
  const game = {
    name: 'Test', version: '1.2', backend: 'webgl2' as const,
    state: { coins: 1 } as Record<string, unknown>,
    pause: () => log.push('pause'),
    resume: () => log.push('resume'),
    restart: async () => void log.push('restart'),
    destroy: () => log.push('destroy'),
    send: (name: string, data: unknown) => log.push(`send ${name} ${JSON.stringify(data)}`),
  };
  return { game, log };
}

function startSession() {
  const made = fakeChannel();
  const resize = vi.fn();
  const session = new HostSession(made.channel, { resize });
  return { ...made, session, resize };
}

describe('a session', () => {
  test('says that the page is ready, and waits for how the game begins', async () => {
    const { session, posted, tell } = startSession();
    const begin = session.begin();
    expect(posted).toEqual([{ type: 'ready', data: { protocol: 1 } }]);
    tell({ type: 'load', data: { state: { level: 3 }, renderer: 'webgl2', paused: true } });
    expect(await begin).toEqual({ state: { level: 3 }, renderer: 'webgl2', paused: true });
  });

  test('gives the game what came while it was loading, in that order', async () => {
    const { session, posted, tell } = startSession();
    void session.begin();
    tell({ type: 'load' });
    tell({ type: 'message', name: 'hello', data: [1] });
    tell({ type: 'pause' });
    const { game, log } = fakeGame();
    session.attach(game);
    expect(log).toEqual(['send hello [1]', 'pause']);
    expect(posted.at(-1)).toEqual({ type: 'loaded', name: 'Test', data: { version: '1.2', renderer: 'webgl2' } });
    tell({ type: 'start' });
    tell({ type: 'restart' });
    tell({ type: 'stop' });
    expect(log.slice(2)).toEqual(['resume', 'restart', 'destroy']);
  });

  test('reads and changes the state', () => {
    const { session, posted, tell } = startSession();
    const { game } = fakeGame();
    session.attach(game);
    tell({ type: 'setState', data: { lives: 3 } });
    tell({ type: 'getState' });
    expect(game.state).toEqual({ coins: 1, lives: 3 });
    expect(posted.at(-1)).toEqual({ type: 'state', data: { coins: 1, lives: 3 } });
  });

  test('changes the size at once, also before there is a game', () => {
    const { resize, tell } = startSession();
    tell({ type: 'resize', data: { width: 320, height: 180 } });
    tell({ type: 'resize' });
    expect(resize.mock.calls).toEqual([[320, 180], [0, 0]]);
  });

  test('hands on messages, errors and the progress', () => {
    const { session, posted } = startSession();
    const { onMessage, onProgress, onError } = session.listeners;
    onMessage('score', { points: 5 });
    onProgress(0.5);
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    onError(new Error('broken'));
    session.fail(new Error('no file'));
    log.mockRestore();
    expect(posted).toEqual([
      { type: 'message', name: 'score', data: { points: 5 } },
      { type: 'progress', data: 0.5 },
      { type: 'error', data: { message: 'broken', fatal: false } },
      { type: 'error', data: { message: 'no file', fatal: true } },
    ]);
  });

  test.each<[HostMessage, string]>([
    [{ type: 'dance' }, 'The host sent "dance", which this game does not know'],
    [{ type: 'message', data: 1 }, 'The host sent a message without a name'],
    [{ type: 'setState', data: [1] }, 'The host sent "setState" without an object'],
    [{ type: 'resize', data: { width: -1, height: 5 } }, 'The host sent "resize" without a width and a height'],
  ])('answers %j with an error, and goes on', (message, text) => {
    const { session, posted, tell } = startSession();
    session.attach(fakeGame().game);
    tell(message);
    expect(posted.at(-1)).toEqual({ type: 'error', data: { message: text, fatal: false } });
  });

  test('refuses a wrong start', async () => {
    const { session, tell } = startSession();
    const begin = session.begin();
    tell({ type: 'load', data: { renderer: 'canvas' } });
    await expect(begin).rejects.toThrow('The host sent "load" with the renderer "canvas". It must be auto, webgpu or webgl2');
  });
});

describe('the channel of a native window', () => {
  test('takes and gives texts, and data is JSON in them', () => {
    const calls: string[][] = [];
    const window: Record<string, unknown> = { __triangle_post: (...texts: string[]) => calls.push(texts) };
    const channel = nativeChannel(window)!;
    channel.post({ type: 'message', name: 'a\u007fb', data: { text: 'x\u007fy' } });
    channel.post({ type: 'ready' });
    // The library's reader of JSON fails at this sign.
    expect(calls).toEqual([['message', 'ab', '{"text":"x\\u007fy"}'], ['ready', '', 'null']]);

    const heard: HostMessage[] = [];
    channel.onMessage = (message) => heard.push(message);
    const receive = window.__triangle_receive as (...texts: string[]) => void;
    receive('message', 'go', '[1,2]');
    receive('pause', '', '');
    receive('message', 'go', '{oops');
    expect(heard).toEqual([{ type: 'message', name: 'go', data: [1, 2] }, { type: 'pause' }]);
    expect(calls.at(-1)![0]).toBe('error');
    expect(calls.at(-1)![2]).toContain('The host sent \\"message\\" with data that is not JSON');
  });

  test('is not there in a normal page', async () => {
    expect(nativeChannel({})).toBe(null);
    expect(await connectHost({}, 'https://game.test/index.html')).toBe(null);
  });
});

describe('the address of a WebSocket', () => {
  test.each([
    ['http://127.0.0.1:8000/index.html?host=/host', 'ws://127.0.0.1:8000/host'],
    ['https://game.test/a/index.html?host=talk', 'wss://game.test/a/talk'],
    ['http://127.0.0.1:8000/?host=ws://127.0.0.1:9000/x', 'ws://127.0.0.1:9000/x'],
    ['http://127.0.0.1:8000/', null],
  ])('of %s is %s', (page, address) => {
    expect(socketAddress(page)).toBe(address);
  });

  test('can only be on the same computer as the page, so that a link can’t give a game to others', () => {
    expect(() => socketAddress('https://game.test/?host=wss://evil.test/')).toThrow('must be on game.test');
    expect(() => socketAddress('https://game.test/?host=//evil.test/')).toThrow('must be on game.test');
  });
});
