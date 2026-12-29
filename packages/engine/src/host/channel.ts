/**
 * How the page of a game and the program that runs it talk to each other. `docs/embedding.md`
 * describes the messages.
 */

/** `data` is what JSON can hold. */
export interface HostMessage {
  readonly type: string;
  /** Of a message between the program and scripts. With `loaded`, that of the game. */
  readonly name?: string;
  readonly data?: unknown;
}

export interface HostChannel {
  post(message: HostMessage): void;
  /** Set by who wants to hear the program. */
  onMessage: ((message: HostMessage) => void) | null;
  /** The program has gone. A native window closes with its program, so this is only for sockets. */
  onClose: (() => void) | null;
}

export const errorOf = (error: unknown): Error => (error instanceof Error ? error : new Error(String(error)));

/** What `packages/host` puts into the page of a window that it opens. */
interface NativeWindow {
  __triangle_post?: (type: string, name: string, data: string) => unknown;
  __triangle_receive?: (type: string, name: string, data: string) => void;
}

/** The channel of a game in a window of `triangle-host`, or null in any other page. */
export function nativeChannel(page: object): HostChannel | null {
  const window = page as NativeWindow;
  const send = window.__triangle_post;
  if (send === undefined) return null;
  const channel: HostChannel = {
    // The library's reader of JSON gives up at the sign 7F, which `JSON.stringify` leaves as it is.
    post: ({ type, name = '', data = null }) =>
      void send(type, name.replaceAll('\u007f', ''), JSON.stringify(data).replaceAll('\u007f', '\\u007f')),
    onMessage: null,
    onClose: null,
  };
  window.__triangle_receive = (type, name, text) => {
    let data: unknown;
    try {
      data = text === '' ? undefined : JSON.parse(text);
    } catch (error) {
      const message = `The host sent "${type}" with data that is not JSON: ${errorOf(error).message}`;
      channel.post({ type: 'error', data: { message, fatal: false } });
      return;
    }
    channel.onMessage?.({ type, ...(name !== '' && { name }), ...(data !== undefined && { data }) });
  };
  return channel;
}

/**
 * The address that `?host=` in the address of the page asks for, or null. It has to be on the same
 * computer as the page. Otherwise a link could hand a game that is on the web to a stranger's program.
 */
export function socketAddress(page: string): string | null {
  const wanted = new URL(page).searchParams.get('host');
  if (wanted === null) return null;
  const address = new URL(wanted, page);
  address.protocol = address.protocol.replace(/^http/, 'ws');
  const { hostname } = new URL(page);
  if (address.hostname !== hostname) throw new Error(`The host of this game must be on ${hostname}, and not on ${address.hostname}`);
  return address.href;
}

function socketChannel(address: string): Promise<HostChannel> {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(address);
    const channel: HostChannel = {
      post: (message) => {
        if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
      },
      onMessage: null,
      onClose: null,
    };
    socket.onopen = () => resolve(channel);
    socket.onerror = () => reject(new Error(`No program answers at ${address}`));
    socket.onclose = () => channel.onClose?.();
    socket.onmessage = ({ data }) => {
      let message: HostMessage;
      try {
        message = JSON.parse(String(data)) as HostMessage;
        if (typeof message?.type !== 'string') throw new Error('it has no "type"');
      } catch (error) {
        channel.post({ type: 'error', data: { message: `The host sent something else than a message: ${errorOf(error).message}`, fatal: false } });
        return;
      }
      channel.onMessage?.(message);
    };
  });
}

/** Finds the program that runs this page, if there is one. */
export async function connectHost(window: object, page: string): Promise<HostChannel | null> {
  const native = nativeChannel(window);
  if (native !== null) return native;
  const address = socketAddress(page);
  return address === null ? null : socketChannel(address);
}
