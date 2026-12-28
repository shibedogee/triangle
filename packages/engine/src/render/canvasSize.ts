/** Sets the size of the canvas's drawing buffer, in whole pixels from 1 to `max`. */
export function setCanvasSize(
  canvas: HTMLCanvasElement,
  width: number,
  height: number,
  max: number,
): void {
  const newWidth = clampSize(width, max);
  const newHeight = clampSize(height, max);
  // Setting the size clears the canvas, even when it stays the same.
  if (canvas.width !== newWidth) canvas.width = newWidth;
  if (canvas.height !== newHeight) canvas.height = newHeight;
}

function clampSize(size: number, max: number): number {
  return Math.min(Math.max(Math.round(size) || 1, 1), max);
}
