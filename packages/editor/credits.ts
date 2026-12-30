/** What the page "Credits" shows: everything whose code is in the editor or in exported games, and what each license says. Only for Node. */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { VERSION } from '@triangle/dart/files';
import { type License, licensesOf } from '../export/src/notices.ts';

export interface Credit {
  readonly name: string;
  /** Who made it, as the license says. */
  readonly by: string;
  readonly license: string;
  /** What it is for. */
  readonly use: string;
  readonly text: string;
}

export interface CreditGroup {
  readonly title: string;
  readonly rows: readonly Credit[];
}

const root = join(import.meta.dirname, '../..');
const read = (path: string): string => readFileSync(join(root, path), 'utf8').trim();

/** Those that we use ourselves, in the order of the page. What isn't here is used by another package. */
const USES: readonly (readonly [packages: RegExp, name: string, use: string, by?: string])[] = [
  [/^Box2D$/, 'Box2D', 'Physics, as WebAssembly'],
  [/^pixi\.js$/, 'PixiJS', 'Drawing on WebGPU and WebGL2'],
  [/^@schmooky\/zvuk$/, 'zvuk', 'Sound playback and buses'],
  [/^clipper2-ts$/, 'clipper2-ts', 'Shapes of navigation meshes', 'Angus Johnson, Jeremy Tribby'],
  [/^earcut$/, 'earcut', 'Cuts shapes into triangles'],
  [/^naga-wasm$/, 'naga-wasm', 'Turns WGSL into GLSL', 'naga-wasm and wgpu authors'],
  [/^typescript$/, 'TypeScript', 'Script editor', 'Microsoft'],
  [/^coffeescript$/, 'CoffeeScript', 'Script editor'],
  [/^Dart$/, 'Dart', 'Scripts in Dart. Its notice is also in exported games that have one'],
  [/^esbuild-wasm$/, 'esbuild', 'Builds the scripts'],
  [/^@codemirror\//, 'CodeMirror', 'Script editor'],
  [/^@lezer\//, 'Lezer', 'Colors in the script editor'],
  [/^preact$/, 'Preact', 'The interface of the editor'],
  [/^@preact\/signals/, 'Preact Signals', 'The interface of the editor'],
  [/^aseprite-io$/, 'aseprite-io', 'Reads the files of Aseprite'],
  [/^fflate$/, 'fflate', 'Zip files'],
  [/^Vorbis$/, 'Vorbis', 'Sounds of exported games'],
  [/^Ogg$/, 'Ogg', 'Sounds of exported games'],
  [/^libwebp$/, 'libwebp', 'Pictures of exported games'],
  [/^Brotli$/, 'Brotli', 'Smaller copies of the files of exported games'],
];

/** What `packages/codecs` is built from, which npm doesn't know. */
const ENCODERS = [['Ogg', '1.3.6', 'BSD-3-Clause', 'ogg'], ['Vorbis', '1.3.7', 'BSD-3-Clause', 'vorbis'], ['libwebp', '1.6.0', 'BSD-3-Clause', 'libwebp'], ['Brotli', '1.2.0', 'MIT', 'brotli']] as const;

/** What is in Triangle's runtime for native games. `NOTICES.txt` names the parts of each above their license. */
const NATIVE: readonly (readonly [parts: RegExp, name: string, by: string, license: string, use: string])[] = [
  [/^V8$/, 'V8', 'The V8 project authors', 'BSD-3-Clause', 'Runs the scripts and the engine'],
  [/^ICU /, 'ICU', 'Unicode, Inc.', 'Unicode-3.0', 'What V8 knows about languages'],
  [/^ClearScript$/, 'ClearScript', 'Microsoft', 'MIT', 'V8 as a library'],
  [/^SDL$/, 'SDL', 'Sam Lantinga', 'Zlib', 'Window, input and sound'],
  [/^wgpu/, 'wgpu', 'The gfx-rs developers', 'MIT', 'Drawing on Vulkan and OpenGL'],
  [/^stb_/, 'stb', 'Sean Barrett', 'MIT', 'Read pictures, fonts and sounds'],
  [/^dr_/, 'dr_libs', 'David Reid', 'MIT-0', 'Read sounds'],
];

function nativeRows(): readonly Credit[] {
  const line = '-'.repeat(80);
  const parts = read('packages/native/NOTICES.txt').split(`\n${line}\n\n`).map((text) => ({ text, kind: NATIVE.findIndex(([pattern]) => pattern.test(text.split('\n', 1)[0]!)) }));
  const textOf = (wanted: number): string => parts.filter(({ kind }) => kind === wanted).map(({ text }) => text.trim()).join(`\n\n${line}\n\n`);
  const rows = NATIVE.map(([, name, by, license, use], kind) => ({ name, by, license, use, text: textOf(kind) }));
  return [...rows, { name: 'Packages in V8, SDL and wgpu', by: 'Their authors, each named in the text', license: 'Several', use: 'Used by the ones above', text: textOf(-1) }];
}

/** The first copyright line of a license, without addresses. */
export function authorIn(text: string): string | null {
  const line = text.split('\n').find((each) => /^\W*(copyright|\(c\)).*\d{4}/i.test(each));
  return line?.replace(/^\W*copyright:?\s*/i, '').replace(/\s*<[^>]*>|\s+\S+@\S+|,? as listed in.*$|\s*https?:\S+/g, '').replace(/^\(C\)/, '(c)').replace(/\s*All rights reserved\.?\s*$|\.$/i, '').trim() ?? null;
}

function rowsOf(licenses: readonly License[]): readonly Credit[] {
  const nameOf = (license: License): string => USES.find(([pattern]) => pattern.test(license.name))?.[1] ?? license.name;
  const rows = new Map<string, Credit>();
  const place = ({ name }: License): number => { const at = USES.findIndex(([pattern]) => pattern.test(name)); return at < 0 ? USES.length : at; };
  const usersOf = (license: License): License | undefined => licenses.find(({ name }) => name === license.usedBy);
  /** What another package needs comes right after that one. */
  const wayOf = (license: License): readonly License[] => { const user = place(license) < USES.length ? undefined : usersOf(license); return user === undefined ? [license] : [...wayOf(user), license]; };
  const sorted = licenses.map((license) => ({ license, way: wayOf(license) })).sort((a, b) => {
    const [first, other] = [a.way[0]!, b.way[0]!];
    return place(first) - place(other) || first.name.localeCompare(other.name) || a.way.length - b.way.length || a.license.name.replace('@', '').localeCompare(b.license.name.replace('@', ''));
  });
  for (const { license } of sorted) {
    const { name, version, license: kind, text } = license;
    const [, title, use, by] = USES.find(([pattern]) => pattern.test(name)) ?? [];
    // Packages of one project have the same license.
    const isSeveral = licenses.filter((each) => nameOf(each) === title).length > 1;
    const row = title === undefined ? name : isSeveral ? title : `${title} ${version}`.trim();
    if (rows.has(row)) continue;
    const user = usersOf(license);
    rows.set(row, { name: row, by: by ?? authorIn(text) ?? `${name} authors`, license: kind, use: use ?? (user === undefined ? 'Used by Triangle' : `Used by ${nameOf(user)}`), text });
  }
  return [...rows.values()];
}

export function credits(): readonly CreditGroup[] {
  const game = licensesOf(['triangle']);
  const known = new Set(game.map(({ name }) => name));
  const editor = [
    ...licensesOf(['@triangle/editor']).filter(({ name }) => !known.has(name)),
    ...ENCODERS.map(([name, version, license, file]) => ({ name, version, license, text: read(`packages/codecs/dist/LICENSE-${file}`) })),
    { name: 'Dart', version: VERSION, license: 'BSD-3-Clause', text: read('packages/dart/NOTICES-DART.txt') },
  ];
  const fonts = { name: 'Inter, JetBrains Mono, Space Grotesk', by: 'Their project authors', license: 'OFL-1.1', use: 'Editor fonts', text: read('packages/editor/FONTS-LICENSE.txt') };
  return [
    { title: 'In the engine and in every exported game', rows: rowsOf(game) },
    { title: 'Also in native games with Triangle’s runtime', rows: nativeRows() },
    { title: 'Only in the editor', rows: [...rowsOf(editor), fonts] },
  ];
}
