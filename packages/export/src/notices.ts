/** The licenses of third-party code. Only for Node, because it reads installed packages. */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';

interface PackageFile {
  readonly name: string;
  readonly version: string;
  readonly private?: boolean;
  readonly dependencies?: Readonly<Record<string, string>>;
}

const root = join(import.meta.dirname, '../../..');

/** Where a package is installed for one that needs it. */
function folderOf(name: string, from: string): string {
  // Packages can hide their package.json, so the folders are searched like Node does it.
  const paths = createRequire(join(from, 'package.json')).resolve.paths(name) ?? [];
  const folder = paths.map((path) => join(path, name)).find((path) => existsSync(join(path, 'package.json')));
  if (folder === undefined) throw new Error(`${name} is not installed`);
  return folder;
}

/** The license texts of everything that these packages need, except for our own ones. */
export function noticesOf(names: readonly string[]): string {
  const texts = new Map<string, string>();
  const seen = new Set<string>();
  const visit = (name: string, from: string): void => {
    // Types leave nothing in a game.
    if (name.startsWith('@types/') || name === '@webgpu/types') return;
    const folder = folderOf(name, from);
    if (seen.has(folder)) return;
    seen.add(folder);
    const file = JSON.parse(readFileSync(join(folder, 'package.json'), 'utf8')) as PackageFile;
    if (!file.private) {
      const license = readdirSync(folder).find((each) => /^(licen[sc]e|copying)/i.test(each));
      if (license === undefined) throw new Error(`${name} has no license file`);
      texts.set(`${file.name} ${file.version}`, readFileSync(join(folder, license), 'utf8'));
    }
    for (const each of Object.keys(file.dependencies ?? {})) visit(each, folder);
  };
  for (const name of names) visit(name, root);
  texts.set('Box2D', readFileSync(join(root, 'packages/box2d/dist/LICENSE'), 'utf8'));
  const parts = [...texts].sort(([a], [b]) => a.localeCompare(b));
  return parts.map(([title, text]) => `${title}\n\n${text.trim()}\n`).join(`\n${'-'.repeat(80)}\n\n`);
}
