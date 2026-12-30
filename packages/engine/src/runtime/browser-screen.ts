import { createPage } from './browser-page.ts';
import { followCanvasSize, type SizeWindow } from './canvas-size.ts';
import { connectInput, type InputWindow } from './input/dom-input.ts';
import type { ConnectScreen } from './screen.ts';

/** Connects games to their canvas on a page. */
export const connectBrowser =
  (window: InputWindow & SizeWindow): ConnectScreen =>
  ({ canvas, picture, rules, input, keys }) => {
    const connection = connectInput(input, window, { canvas, keys, size: picture });
    let stopFollowing = (): void => {};
    return {
      page: createPage(canvas, window, picture),
      poll: () => connection.poll(),
      follow: (resize) => (stopFollowing = followCanvasSize(canvas, rules, window, resize)),
      disconnect: () => {
        connection.disconnect();
        stopFollowing();
      },
    };
  };
