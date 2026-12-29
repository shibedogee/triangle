import { type AspectRules, fitPicture, type FittedPicture } from './aspect.ts';

/** What the size needs of the browser's `window`. */
export interface SizeWindow extends EventTarget {
  readonly devicePixelRatio: number;
  readonly ResizeObserver: typeof ResizeObserver;
}

/** The largest size with the given aspect ratio inside a box of whole pixels. */
export function fitInside(
  boxWidth: number,
  boxHeight: number,
  aspect: number,
): { width: number; height: number } {
  const wide = boxWidth / boxHeight > aspect;
  const width = wide ? Math.round(boxHeight * aspect) : boxWidth;
  const height = wide ? boxHeight : Math.round(boxWidth / aspect);
  // The browser centers the picture. An odd rest would put it between pixels and blur it.
  return {
    width: Math.max(width - ((boxWidth - width) % 2), 1),
    height: Math.max(height - ((boxHeight - height) % 2), 1),
  };
}

/**
 * Keeps the drawing buffer of a canvas as large as it is on the screen, in physical pixels, and tells
 * how large the picture is in pixels of the game. Where it has another shape than the canvas's box,
 * `object-fit` centers it there, with black edges beside it. If each pixel of the game has to be a whole
 * number of them, the buffer is as large as the box instead, and the renderer leaves the edges black. A
 * canvas without a CSS width gets that of the game. Returns a function that stops it.
 */
export function followCanvasSize(
  canvas: HTMLCanvasElement,
  game: AspectRules,
  window: SizeWindow,
  resize: (width: number, height: number, picture: FittedPicture) => void,
): () => void {
  canvas.style.objectFit = 'contain';
  canvas.style.backgroundColor = 'black';
  canvas.style.aspectRatio = `${game.width} / ${game.height}`;

  let checked = false;
  let lastWidth = 0;
  let lastHeight = 0;
  const apply = (boxWidth: number, boxHeight: number): void => {
    // A hidden canvas has no size. It keeps the last one until it is shown.
    if (boxWidth < 1 || boxHeight < 1) return;
    if (!checked) {
      checked = true;
      if (isSizedByBuffer(canvas)) {
        canvas.style.width = `${game.width}px`;
        measure();
        return;
      }
    }
    const picture = fitPicture({ width: boxWidth, height: boxHeight }, game);
    const { width, height } =
      picture.fill === undefined
        ? fitInside(boxWidth, boxHeight, picture.width / picture.height)
        : { width: boxWidth, height: boxHeight };
    if (width === lastWidth && height === lastHeight) return;
    lastWidth = width;
    lastHeight = height;
    resize(width, height, picture);
  };
  const measure = (): void => {
    const ratio = window.devicePixelRatio;
    apply(Math.round(canvas.clientWidth * ratio), Math.round(canvas.clientHeight * ratio));
  };

  measure();
  const observer = new window.ResizeObserver((entries) => {
    const size = entries.at(-1)?.devicePixelContentBoxSize?.[0];
    if (size === undefined) measure();
    else apply(size.inlineSize, size.blockSize);
  });
  try {
    // The exact number of physical pixels, which can't be worked out at ratios such as 1.25.
    observer.observe(canvas, { box: 'device-pixel-content-box' });
    return () => {
      observer.disconnect();
    };
  } catch {
    // Safari doesn't have it. There, the ratio can change without any change of the CSS size.
    observer.observe(canvas);
    window.addEventListener('resize', measure);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', measure);
    };
  }
}

/**
 * Without a CSS size, a canvas is as large as its drawing buffer, and following that size would
 * make it grow on and on.
 */
function isSizedByBuffer(canvas: HTMLCanvasElement): boolean {
  const { width, clientWidth } = canvas;
  canvas.width = width + 16;
  const follows = canvas.clientWidth !== clientWidth;
  canvas.width = width;
  return follows;
}
