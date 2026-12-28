import type { Page } from '@playwright/test';
import type { RendererBackend } from '../../packages/engine/src/render/index.ts';
import type { DrawnScene, Scene } from './inPage.ts';

declare global {
  interface Window {
    renderTest: typeof import('./inPage.ts');
  }
}

export const BACKENDS: readonly RendererBackend[] = ['webgpu', 'webgl2'];

/** Opens an empty page that has the functions of `inPage.ts` as `window.renderTest`. */
export async function openPage(page: Page): Promise<void> {
  await page.goto('/tests/blank.html');
  await page.evaluate(async () => {
    const path: string = '/tests/render/inPage.ts';
    window.renderTest = (await import(path)) as typeof import('./inPage.ts');
  });
}

/** Collects what the page and the GPU drivers complain about, from now on. */
export function collectProblems(page: Page): string[] {
  const problems: string[] = [];
  page.on('console', (message) => {
    const isProblem = message.type() === 'error' || message.type() === 'warning';
    const isHarmless =
      message.location().url.endsWith('/favicon.ico') || message.text().includes('Performance');
    if (isProblem && !isHarmless) problems.push(message.text());
  });
  page.on('pageerror', (error) => problems.push(String(error)));
  return problems;
}

/** Draws a scene in a new page. Fails if the GPU reports an error. */
export async function draw(page: Page, backend: RendererBackend, scene: Scene): Promise<Picture> {
  const problems = collectProblems(page);
  await openPage(page);
  const drawn = await page.evaluate(
    ({ backend, scene }) => window.renderTest.drawScene(backend, scene),
    { backend, scene },
  );
  if (problems.length > 0) throw new Error(problems.join('\n'));
  return new Picture(drawn);
}

export class Picture {
  readonly drawn: DrawnScene;

  constructor(drawn: DrawnScene) {
    this.drawn = drawn;
  }

  /** The color of a pixel as `rrggbb`, or `rrggbbaa` if it is not opaque. */
  at(x: number, y: number): string {
    const start = (y * this.drawn.width + x) * 4;
    const [r, g, b, a] = this.drawn.pixels.slice(start, start + 4);
    const channels = a === 255 ? [r, g, b] : [r, g, b, a];
    return channels.map((channel) => channel!.toString(16).padStart(2, '0')).join('');
  }

  row(y: number): string[] {
    return Array.from({ length: this.drawn.width }, (_, x) => this.at(x, y));
  }

  column(x: number): string[] {
    return Array.from({ length: this.drawn.height }, (_, y) => this.at(x, y));
  }

  /**
   * The picture as text, a line per row and a letter per pixel. A color that is not in `letters`
   * is written out, so it shows up in a failed comparison.
   */
  asLetters(letters: Readonly<Record<string, string>>): string[] {
    return Array.from({ length: this.drawn.height }, (_, y) =>
      this.row(y)
        .map((color) => letters[color] ?? `[${color}]`)
        .join(''),
    );
  }
}
