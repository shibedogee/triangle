import { mkdirSync, writeFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import type { ProjectFile } from '../../packages/engine/src/runtime/files/project-file.ts';
import type { NodeDef } from '../../packages/engine/src/runtime/files/scene-file.ts';
import type { Game } from '../../packages/engine/src/runtime/game.ts';
import type { RendererBackend } from '../../packages/engine/src/render/index.ts';
import { collectProblems, Picture } from '../render/page.ts';
import { PNG } from '../render/png.ts';

declare global {
  interface Window {
    game: Game;
  }
}

export interface TestScene {
  readonly project?: Partial<ProjectFile>;
  readonly nodes: readonly NodeDef[];
  readonly lighting?: { readonly ambient: string };
  /** What is in further files, by path. Objects are written as JSON. */
  readonly files?: Readonly<Record<string, string | object | Buffer>>;
  /** The code of scripts by path, as JavaScript that imports from `incline`. */
  readonly scripts?: Readonly<Record<string, string>>;
}

/** An image from a drawing with a letter for each pixel, whose colors are RGBA. */
export function image(drawing: string, colors: Readonly<Record<string, readonly number[]>>): Buffer {
  const rows = drawing.trim().split('\n').map((row) => row.trim());
  const pixels = rows.flatMap((row) => [...row].flatMap((letter) => [...(colors[letter] ?? [0, 0, 0, 0])]));
  return PNG(rows[0]!.length, rows.length, pixels);
}

/**
 * Starts a real game in the page, with files that the test makes up. It is paused, and the tests
 * reach it as `window.game`. The picture has 640 x 360 pixels and shows 20 x 11.25 meters.
 */
export async function startScene(page: Page, backend: RendererBackend, scene: TestScene): Promise<string[]> {
  const problems = collectProblems(page);
  const folder = '/scene-files/';
  const files: Record<string, string | Buffer> = {
    'test.scene': JSON.stringify({ format: 1, name: 'Test', nodes: scene.nodes, ...(scene.lighting ? { lighting: scene.lighting } : {}) }),
  };
  for (const [path, file] of Object.entries(scene.files ?? {})) {
    files[path] = typeof file === 'string' || Buffer.isBuffer(file) ? file : JSON.stringify(file);
  }
  await page.route(`**${folder}**`, (route) => {
    const file = files[decodeURIComponent(new URL(route.request().url()).pathname.slice(folder.length))];
    return file === undefined ? route.fulfill({ status: 404 }) : route.fulfill({ body: file });
  });
  await page.goto('/tests/blank.html');
  const project: ProjectFile = {
    format: 1,
    name: 'Test',
    startScene: 'test.scene',
    display: { width: 640, height: 360, background: '#000000' },
    ...scene.project,
  };
  await page.evaluate(
    async ({ project, backend, folder, scripts }) => {
      const canvas = document.createElement('canvas');
      canvas.style.width = '640px';
      document.body.style.margin = '0';
      document.body.append(canvas);
      const player: string = '/packages/engine/src/player.ts';
      const incline: string = '/packages/engine/src/incline.ts';
      const { startGame } = (await import(player)) as typeof import('../../packages/engine/src/player.ts');
      const address = new URL(incline, location.href).href;
      window.game = await startGame({
        canvas,
        project,
        baseUrl: folder,
        renderer: backend,
        loadScript: (path) => {
          const code = scripts[path]!.replaceAll(/from 'incline'/g, `from '${address}'`);
          return import(/* @vite-ignore */ URL.createObjectURL(new Blob([code], { type: 'text/javascript' })));
        },
      });
      window.game.pause();
    },
    { project, backend, folder, scripts: scene.scripts ?? {} },
  );
  return problems;
}

/** Lets time pass and returns the picture. With `name` it is also saved, to look at. */
export async function play(page: Page, seconds: number, name?: string): Promise<Picture> {
  const drawn = await page.evaluate(async (frames) => {
    for (let frame = 0; frame < frames; frame++) window.game.advance(1 / 60);
    const { width, height, data } = await window.game.capture();
    return { backend: window.game.backend, width, height, pixels: [...data], stats: { drawCalls: 0, sprites: 0 } };
  }, Math.max(Math.round(seconds * 60), 1));
  if (name !== undefined) {
    mkdirSync('test-results/pictures', { recursive: true });
    writeFileSync(`test-results/pictures/${name}.png`, PNG(drawn.width, drawn.height, drawn.pixels));
  }
  return new Picture(drawn);
}

/** The largest difference between two pictures, for each color from 0 to 255. */
export function difference(one: Picture, other: Picture): number {
  return one.drawn.pixels.reduce((most, value, index) => Math.max(most, Math.abs(value - other.drawn.pixels[index]!)), 0);
}
