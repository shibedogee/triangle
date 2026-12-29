/** Puts a game into an element of any web page, as `triangle/embed`. The `embed.js` of an exported game uses it. */
import { type Game, type GameOptions, startGame } from './player.ts';

export type { Game } from './player.ts';

export type EmbedOptions = Omit<GameOptions, 'canvas'>;

/**
 * Starts a game in `container` and returns it once it is loaded. The game is as wide as the element.
 * If that has a height of its own, the game also keeps to it. It gets keys only while it has the
 * focus, which a click on it gives. `game.destroy()` takes it out of the page again.
 */
export async function embedGame(container: HTMLElement, options: EmbedOptions): Promise<Game> {
  const canvas = container.ownerDocument.createElement('canvas');
  canvas.tabIndex = 0;
  canvas.style.cssText = 'display: block; width: 100%; height: 100%; outline: none';
  container.append(canvas);
  try {
    const game = await startGame({
      debug: false,
      keys: 'focus',
      ...options,
      canvas,
      onEnd: () => {
        canvas.remove();
        options.onEnd?.();
      },
    });
    canvas.setAttribute('aria-label', game.name);
    return game;
  } catch (error) {
    canvas.remove();
    throw error;
  }
}
