/** Lets the player show the game on the whole screen, for the page of an exported game. */

/** How long it is there after the pointer moved near it, in milliseconds. */
const SHOWN = 3000;
/** How near that is, in pixels from the corner. */
const NEAR = 160;

const SIZE = 40;

/** Puts the button in the corner at the bottom right. It is there at the start, and whenever the pointer comes near. */
export function addFullscreenButton(canvas: HTMLCanvasElement): void {
  if (!document.fullscreenEnabled) return;
  const button = document.createElement('button');
  button.type = 'button';
  button.title = 'Fullscreen';
  button.setAttribute('aria-label', 'Fullscreen');
  button.innerHTML = '<svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7V3h4M13 3h4v4M17 13v4h-4M7 17H3v-4"/></svg>';
  button.style.cssText =
    `position:fixed;right:calc(12px + env(safe-area-inset-right, 0px));bottom:calc(12px + env(safe-area-inset-bottom, 0px));width:${SIZE}px;height:${SIZE}px;` +
    'display:grid;place-items:center;padding:0;border:0;border-radius:8px;background:#12141ab3;color:#fff;cursor:pointer;transition:opacity .2s';
  // What happens on it is none of the game's business.
  for (const type of ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'touchstart', 'touchend', 'click', 'keydown', 'keyup']) {
    button.addEventListener(type, (event) => event.stopPropagation());
  }
  button.addEventListener('click', () => {
    void document.documentElement.requestFullscreen({ navigationUI: 'hide' }).catch(() => {});
    // The keys belong to the game again.
    canvas.focus({ preventScroll: true });
  });

  let timer = 0;
  const show = (): void => {
    const shown = document.fullscreenElement === null;
    // It stays reachable with the keyboard while it can't be seen.
    button.style.opacity = shown ? '1' : '0';
    button.style.pointerEvents = shown ? 'auto' : 'none';
    clearTimeout(timer);
    timer = window.setTimeout(hide, SHOWN);
  };
  const hide = (): void => {
    if (button.matches(':hover, :focus-visible') && document.fullscreenElement === null) return void (timer = window.setTimeout(hide, SHOWN));
    button.style.opacity = '0';
    button.style.pointerEvents = 'none';
  };
  window.addEventListener('pointermove', ({ clientX, clientY }) => {
    if (innerWidth - clientX < NEAR && innerHeight - clientY < NEAR) show();
  }, { capture: true, passive: true });
  // Fingers don't move before they touch, so any touch shows it.
  window.addEventListener('pointerdown', ({ pointerType }) => {
    if (pointerType === 'touch') show();
  }, { capture: true, passive: true });
  button.addEventListener('focus', show);
  document.addEventListener('fullscreenchange', show);
  document.body.append(button);
  show();
}
