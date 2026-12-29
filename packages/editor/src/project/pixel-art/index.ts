/** The files of the pixel-art template. */
import type { ProjectFile, SceneFile } from 'triangle/files';
import type { Bytes } from '../store.ts';
import { font } from './font.ts';
import heroScript from './hero.js?raw';
import monitorScript from './monitor.ts?raw';
import { pictures } from './pictures.ts';
import { nodes, PROJECT, SHEETS, SIZE } from './scene.ts';
import slimeScript from './slime.coffee?raw';

interface Parts {
  readonly project: Partial<ProjectFile>;
  readonly scene: SceneFile;
  readonly files: Readonly<Record<string, Bytes | string | object>>;
}

export async function pixelArt(renderer: 'auto' | 'webgpu' | 'webgl2'): Promise<Parts> {
  const { image, about } = await font('tiny.png');
  return {
    project: { ...PROJECT, display: { ...SIZE, background: '#10121A' }, rendering: { renderer, pixelArt: true } },
    scene: { format: 1, name: 'Main', nodes },
    files: {
      'scripts/hero.js': heroScript, 'scripts/slime.coffee': slimeScript, 'scripts/monitor.ts': monitorScript,
      ...(await pictures()), ...SHEETS, 'fonts/tiny.png': image, 'fonts/tiny.fnt': about,
    },
  };
}
