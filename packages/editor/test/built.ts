/** Builds scripts as the editor does, and gives their classes. */
import { dartTools } from '@triangle/dart/node';
import { buildScripts } from '@triangle/scripts';
import * as esbuild from 'esbuild';
import * as incline from 'incline';

export async function classesOf(files: Readonly<Record<string, string>>): Promise<Record<string, unknown>> {
  Object.assign(globalThis, { triangleIncline: incline });
  const code = Object.keys(incline).map((name) => `export const ${name} = globalThis.triangleIncline.${name};`).join('\n');
  const built = await buildScripts({ esbuild, dart: dartTools, scripts: Object.keys(files), read: async (path) => files[path] ?? null, incline: { code } });
  const { loadScript } = (await import(/* @vite-ignore */ `data:text/javascript;base64,${Buffer.from(built.code).toString('base64')}`)) as { loadScript: (path: string) => Promise<{ default: unknown }> };
  return Object.fromEntries(await Promise.all(Object.keys(files).map(async (path) => [path, (await loadScript(path)).default] as const)));
}
