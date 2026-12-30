/** The licenses of third-party code. Only for Node, because it reads installed packages. */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';

interface PackageFile {
  readonly name: string;
  readonly version: string;
  readonly private?: boolean;
  readonly license?: string;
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

export interface License {
  readonly name: string;
  readonly version: string;
  /** Such as `MIT`. */
  readonly license: string;
  readonly text: string;
  /** The package that needs it, if it isn't one of ours. */
  readonly usedBy?: string;
}

/** Everything that these packages need, except for our own ones, with what each license says. */
export function licensesOf(names: readonly string[]): readonly License[] {
  const found = new Map<string, License>();
  const seen = new Set<string>();
  const visit = (name: string, from: string, usedBy?: string): void => {
    // Types leave nothing in a game.
    if (name.startsWith('@types/') || name === '@webgpu/types') return;
    const folder = folderOf(name, from);
    if (seen.has(folder)) return;
    seen.add(folder);
    const file = JSON.parse(readFileSync(join(folder, 'package.json'), 'utf8')) as PackageFile;
    if (!file.private) {
      const { version, license: kind = 'see text' } = file;
      // Where one may choose between licenses, it is MIT.
      const isMit = kind.split(' OR ').includes('MIT');
      const licenses = readdirSync(folder).filter((each) => /^(licen[sc]e|copying)/i.test(each));
      const license = (isMit ? licenses.find((each) => /mit/i.test(each)) : undefined) ?? licenses[0];
      if (license === undefined) throw new Error(`${name} has no license file`);
      const text = readFileSync(join(folder, license), 'utf8').trim();
      found.set(`${file.name} ${version}`, { name: file.name, version, license: isMit ? 'MIT' : kind, text, ...(usedBy !== undefined && { usedBy }) });
    }
    for (const each of Object.keys(file.dependencies ?? {})) visit(each, folder, file.private ? undefined : file.name);
  };
  for (const name of names) visit(name, root);
  const box2d = readFileSync(join(root, 'packages/box2d/dist/LICENSE'), 'utf8').trim();
  found.set('Box2D', { name: 'Box2D', version: '', license: 'MIT', text: box2d });
  return [...found].sort(([a], [b]) => a.localeCompare(b)).map(([, license]) => license);
}

/** The same as one text, to put beside a game. */
export function noticesOf(names: readonly string[]): string {
  const parts = licensesOf(names).map(({ name, version, text }) => `${`${name} ${version}`.trim()}\n\n${text}\n`);
  return parts.join(`\n${'-'.repeat(80)}\n\n`);
}
