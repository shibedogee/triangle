/**
 * Builds the runtime folder that the editor takes for native exports.
 *
 *   node packages/native/runtimes/sdl/build.ts --out <folder> [--cache <folder>] [--zips <folder>] [windows-x64] [linux-x64]
 *
 * `--zips` also makes a zip for each system, which is a runtime folder of its own, and writes `published.json`. The editor
 * downloads exactly these files from the release with the version of the runtime.
 *
 * It runs on Linux with git, curl, unzip, cmake, cargo, gcc and mingw-w64, and with the headers that SDL asks for in its
 * docs/README-linux.md. Everything that it downloads is pinned: git checks a commit by its hash, and other files are
 * checked here.
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { availableParallelism, homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { zip } from '../../../export/src/zip.ts';

const VERSION = '1.0.0';
const SOURCES = {
  SDL: ['https://github.com/libsdl-org/SDL', 'd9d5536704d585616d4db3c8ba3c4ff6fc2757e1'],
  'wgpu-native': ['https://github.com/gfx-rs/wgpu-native', '418b61e84a87cfb3230f11f89ec7230b43dd6f8d'],
  stb: ['https://github.com/nothings/stb', '21866938dc8288aec83f31bb02e655a0d3847cd7'],
  dr_libs: ['https://github.com/mackron/dr_libs', 'dfbebc36e7a17a0f9511798c1bd77d96f0e74413'],
} as const;
const NUGET = 'https://api.nuget.org/v3-flatcontainer';
const CLEARSCRIPT = '7.5.1.1';
/** Where V8's data about languages is in the .NET library that has it. */
const LANGUAGES = { place: 2584, size: 10_822_192, hash: '1cf67874b5a87a8363a86fb3f81e3cbbed54d389062dab8fb52308d5cf8c8612' };

const TARGETS = {
  'windows-x64': {
    ...{ title: 'Windows', rust: 'x86_64-pc-windows-gnu', compiler: 'x86_64-w64-mingw32-gcc', tools: 'x86_64-w64-mingw32-', program: 'game.exe', script: 'ClearScriptV8.win-x64.dll' },
    package: ['win-x64', '798453061d5e868c2c296943e4fcdfce53ae39783fe5459a630b9e82bca2137d'],
    libraries: ['-static', '-mwindows', '-Wl,--no-insert-timestamp', ...['setupapi', 'imm32', 'version', 'ole32', 'oleaut32', 'winmm', 'gdi32', 'user32', 'advapi32', 'shell32', 'uuid', 'ws2_32', 'userenv', 'bcrypt', 'ntdll', 'opengl32', 'propsys', 'runtimeobject'].map((name) => `-l${name}`)],
  },
  'linux-x64': {
    ...{ title: 'Linux', rust: 'x86_64-unknown-linux-gnu', compiler: 'gcc', tools: '', program: 'game', script: 'ClearScriptV8.linux-x64.so' },
    package: ['linux-x64', 'a464c81d2ad1801e51bca4c382e15c2379429e796f046a33f7723c34dc42ac7f'],
    libraries: ['-static-libgcc', '-lm', '-ldl', '-lpthread'],
  },
} as const;
type Target = keyof typeof TARGETS;

/** The licenses of what is inside of V8's library, apart from those that its package has. */
const INSIDE_V8 = [
  ['ICU 77', 'https://raw.githubusercontent.com/unicode-org/icu/release-77-1/LICENSE', '451167c55c0fa447cc2d5632714f5e3c567fe4f1e1badefab2c1333852198aca'],
  ['Abseil', 'https://raw.githubusercontent.com/abseil/abseil-cpp/20250127.0/LICENSE', 'c79a7fea0e3cac04cd43f20e7b648e5a0ff8fa5344e644b0ee09ca1162b62747'],
  ['fast_float', 'https://raw.githubusercontent.com/fastfloat/fast_float/v7.0.0/LICENSE-MIT', 'e562f3f974ced7e69dd1db77b820b36bcf8f30377f1aa105723fba449c53c4e6'],
  ['Dragonbox', 'https://raw.githubusercontent.com/jk-jeon/dragonbox/1.1.3/LICENSE-Apache2-LLVM', '9e45e856bedccee9f67254082ca11851d954de2fed7448c4bed19ad9aab99a91'],
  ['FP16', 'https://raw.githubusercontent.com/Maratyszcza/FP16/0a92994d729ff76a58f692d3028ca1b64b145d91/LICENSE', '17e4f539024be2749ee729d1e2f01d24cef12ece8c9bf18e91a4349be29c80bf'],
  ['zlib', 'https://raw.githubusercontent.com/madler/zlib/v1.3.1/LICENSE', '845efc77857d485d91fb3e0b884aaa929368c717ae8186b66fe1ed2495753243'],
] as const;

const here = import.meta.dirname;
const native = join(here, '../..');
const { values, positionals } = parseArgs({ allowPositionals: true, options: { out: { type: 'string' }, cache: { type: 'string' }, zips: { type: 'string' } } });
const cache = resolve(values.cache ?? join(homedir(), '.cache/triangle-native'));
const out = resolve(values.out ?? 'runtime');
const targets = (positionals.length > 0 ? positionals : Object.keys(TARGETS)) as Target[];
for (const target of targets) if (!(target in TARGETS)) throw new Error(`There is no ${target}, only ${Object.keys(TARGETS).join(' and ')}`);

const inCache = (...path: string[]): string => join(cache, ...path);
const run = (command: string, args: readonly string[], options: { readonly cwd?: string; readonly env?: Record<string, string>; readonly input?: string } = {}): void => {
  console.log(`> ${command} ${args.join(' ').slice(0, 160)}`);
  execFileSync(command, args, { cwd: options.cwd ?? cache, env: { ...process.env, ...options.env }, input: options.input ?? '', stdio: ['pipe', 'ignore', 'inherit'] });
};
const hashOf = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');

function download(address: string, hash: string): string {
  const file = inCache('downloads', hash);
  if (!existsSync(file)) {
    run('curl', ['--fail', '--silent', '--show-error', '--location', '--output', `${file}.part`, address]);
    const found = hashOf(readFileSync(`${file}.part`));
    if (found !== hash) throw new Error(`${address} has changed: its hash is ${found} and not ${hash}`);
    renameSync(`${file}.part`, file);
  }
  return file;
}

function clone(name: keyof typeof SOURCES): string {
  const [address, commit] = SOURCES[name];
  const folder = inCache('sources', name);
  if (existsSync(join(folder, '.complete'))) return folder;
  rmSync(folder, { recursive: true, force: true });
  mkdirSync(folder, { recursive: true });
  const git = (...args: string[]): void => run('git', args, { cwd: folder });
  git('init', '--quiet');
  git('fetch', '--quiet', '--depth', '1', address, commit);
  git('checkout', '--quiet', 'FETCH_HEAD');
  if (name === 'wgpu-native') {
    git('submodule', '--quiet', 'update', '--init', '--depth', '1');
    git('apply', join(here, 'wgpu-native.patch'));
  }
  writeFileSync(join(folder, '.complete'), '');
  return folder;
}

function unpack(name: string, hash: string): string {
  const folder = inCache('packages', name);
  if (existsSync(folder)) return folder;
  const file = download(`${NUGET}/${name}/${CLEARSCRIPT}/${name}.${CLEARSCRIPT}.nupkg`, hash);
  run('unzip', ['-q', '-o', file, '-d', `${folder}.part`]);
  renameSync(`${folder}.part`, folder);
  return folder;
}

function buildSdl(target: Target): string {
  const result = inCache('built', `sdl-${target}`);
  if (existsSync(join(result, 'lib/libSDL3.a'))) return result;
  const source = clone('SDL');
  const off = ['TESTS', 'TEST_LIBRARY', 'EXAMPLES', 'SHARED', 'RENDER', 'GPU', 'CAMERA'].map((name) => `-DSDL_${name}=OFF`);
  const cross = target === 'windows-x64' ? [`-DCMAKE_TOOLCHAIN_FILE=${join(source, 'build-scripts/cmake-toolchain-mingw64-x86_64.cmake')}`] : [];
  const build = `${result}-build`;
  run('cmake', ['-S', source, '-B', build, '-DCMAKE_BUILD_TYPE=Release', '-DSDL_STATIC=ON', '-DSDL_INSTALL=ON', `-DCMAKE_INSTALL_PREFIX=${result}`, ...off, ...cross]);
  run('cmake', ['--build', build, '--target', 'install', '-j', String(availableParallelism())]);
  return result;
}

const WGPU = ['--no-default-features', '--features', 'wgsl,vulkan,gles'];
function buildWgpu(target: Target): string {
  const { rust } = TARGETS[target];
  const library = inCache('built/wgpu', rust, 'release/libwgpu_native.a');
  if (existsSync(library)) return library;
  run('cargo', ['build', '--release', '--locked', '--target', rust, ...WGPU], {
    cwd: clone('wgpu-native'),
    env: {
      ...{ CARGO_TARGET_DIR: inCache('built/wgpu'), CARGO_PROFILE_RELEASE_LTO: 'thin', CARGO_PROFILE_RELEASE_PANIC: 'abort', CARGO_PROFILE_RELEASE_STRIP: 'symbols' },
      // No paths of this computer.
      RUSTFLAGS: `--remap-path-prefix=${process.env.CARGO_HOME ?? join(homedir(), '.cargo')}=cargo --remap-path-prefix=${cache}=cache`,
      ...(target === 'windows-x64' && { BINDGEN_EXTRA_CLANG_ARGS: '--sysroot=/usr/x86_64-w64-mingw32 -I/usr/x86_64-w64-mingw32/include' }),
    },
  });
  return library;
}

function buildProgram(target: Target, to: string): void {
  const { compiler, tools, program, libraries, script, package: [name, hash] } = TARGETS[target];
  const [sdl, wgpu, headers, stb, dr] = [buildSdl(target), buildWgpu(target), join(clone('wgpu-native'), 'ffi'), clone('stb'), clone('dr_libs')];
  const files = (folder: string): string[] => readdirSync(folder).filter((file) => file.endsWith('.c')).map((file) => join(folder, file));
  mkdirSync(to, { recursive: true });
  // The exporter paints the icon of a game over this one.
  const icon = join(to, 'icon.o');
  if (target === 'windows-x64') run(`${tools}windres`, ['-o', icon], { cwd: here, input: '1 ICON "icon.ico"\n' });
  run(compiler, [
    ...['-std=c17', '-D_GNU_SOURCE', '-O2', '-ffp-contract=off', '-Wall', '-Wextra', '-DTRIANGLE_STATIC', '-s', '-o', join(to, program)],
    // No paths of this computer.
    ...[`-ffile-prefix-map=${native}=native`, `-ffile-prefix-map=${cache}=cache`],
    ...[join(native, 'include'), join(sdl, 'include')].flatMap((folder) => ['-I', folder]),
    ...[stb, dr, headers, join(headers, 'webgpu-headers')].flatMap((folder) => ['-isystem', folder]),
    ...[...files(join(native, 'src')), ...files(here), ...(existsSync(icon) ? [icon] : []), join(sdl, 'lib/libSDL3.a'), wgpu, ...libraries],
  ]);
  rmSync(icon, { force: true });
  const v8 = unpack(`microsoft.clearscript.v8.native.${name}`, hash);
  cpSync(join(v8, 'runtimes', name, 'native', script), join(to, script));
  run(`${tools}strip`, ['--strip-unneeded', join(to, script)]);
  const data = readFileSync(join(unpack('microsoft.clearscript.v8.icudata', '3fe891fa0df5728d208369cdc8365a877c923d432e1de7e00f336325c529e1fb'), 'lib/netstandard1.0/ClearScript.V8.ICUData.dll'));
  const languages = data.subarray(LANGUAGES.place, LANGUAGES.place + LANGUAGES.size);
  if (hashOf(languages) !== LANGUAGES.hash) throw new Error('The data about languages is somewhere else in its library');
  writeFileSync(join(to, 'icudtl.dat'), languages);
  // Players get one file, so these two go into the program.
  const parts = [script, 'icudtl.dat'].map((file) => join(to, file));
  run(process.execPath, [join(native, 'bundle.ts'), join(to, program), ...parts]);
  for (const part of parts) rmSync(part);
}

interface Crate {
  readonly id: string;
  readonly name: string;
  readonly version: string;
  readonly license: string | null;
  readonly manifest_path: string;
}

/** What is in wgpu's library, without what only builds it. */
function cratesOf(target: Target): Crate[] {
  const text = execFileSync('cargo', ['metadata', '--format-version', '1', '--locked', '--filter-platform', TARGETS[target].rust, ...WGPU], { cwd: clone('wgpu-native'), maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'ignore'] });
  const { packages, resolve: graph } = JSON.parse(text.toString()) as {
    packages: (Crate & { targets: { kind: string[] }[] })[];
    resolve: { root: string; nodes: { id: string; deps: { pkg: string; dep_kinds: { kind: string | null }[] }[] }[] };
  };
  const [byId, nodes] = [new Map(packages.map((crate) => [crate.id, crate])), new Map(graph.nodes.map((node) => [node.id, node]))];
  const found = new Set<string>();
  const visit = (id: string): void => {
    if (found.has(id) || byId.get(id)!.targets.some(({ kind }) => kind.includes('proc-macro'))) return;
    found.add(id);
    for (const { pkg, dep_kinds: kinds } of nodes.get(id)!.deps) if (kinds.some(({ kind }) => kind === null)) visit(pkg);
  };
  visit(graph.root);
  return [...found].map((id) => byId.get(id)!);
}

/** One text for each license, with everything that has exactly this one. */
function notices(): string {
  const texts = new Map<string, string[]>();
  const add = (name: string, text: string): void => {
    const key = text.replaceAll('\r\n', '\n').trim();
    texts.set(key, [...new Set([...(texts.get(key) ?? []), name])]);
  };
  const licensesIn = (folder: string): string[] => readdirSync(folder).filter((file) => /^(licen[sc]e|copying|copyright|notice)/i.test(file)).map((file) => join(folder, file));
  const [name, hash] = TARGETS[targets[0]!].package;
  const v8 = join(unpack(`microsoft.clearscript.v8.native.${name}`, hash), 'licenses');
  add('ClearScript', readFileSync(join(v8, 'ClearScript/License.txt'), 'utf8'));
  for (const file of licensesIn(join(v8, 'V8'))) add('V8', readFileSync(file, 'utf8'));
  for (const [part, address, wanted] of INSIDE_V8) add(`${part} (in V8)`, readFileSync(download(address, wanted), 'utf8'));
  const sdl = clone('SDL');
  add('SDL', readFileSync(join(sdl, 'LICENSE.txt'), 'utf8'));
  add('HIDAPI (in SDL)', readFileSync(join(sdl, 'src/hidapi/LICENSE-orig.txt'), 'utf8'));
  add('yuv2rgb (in SDL)', readFileSync(join(sdl, 'src/video/yuv2rgb/LICENSE'), 'utf8'));
  add('stb_image, stb_truetype and stb_vorbis', readFileSync(join(clone('stb'), 'LICENSE'), 'utf8'));
  add('dr_flac, dr_mp3 and dr_wav', readFileSync(join(clone('dr_libs'), 'LICENSE'), 'utf8'));
  for (const crate of targets.flatMap(cratesOf)) {
    const folder = join(crate.manifest_path, '..');
    // Of several licenses to choose from, it is the MIT one.
    const files = licensesIn(folder).filter((file, _, all) => !all.some((each) => /mit/i.test(each.slice(folder.length))) || /mit/i.test(file.slice(folder.length)));
    if (files.length === 0) add(`${crate.name} ${crate.version}`, `License: ${crate.license}`);
    for (const file of files) add(`${crate.name} ${crate.version}`, readFileSync(file, 'utf8'));
  }
  return [...texts].map(([text, names]) => `${names.join(', ')}\n\n${text}\n`).join(`\n${'-'.repeat(80)}\n\n`);
}

/** The files that belong to a release, and what the editor has to know about them. */
async function publish(folder: string): Promise<void> {
  mkdirSync(folder, { recursive: true });
  const published: Record<string, object> = {};
  for (const id of targets) {
    const { title, program } = TARGETS[id];
    const paths = ['THIRD-PARTY-NOTICES.txt', 'triangle_native.h', ...readdirSync(join(`${out}.part`, id)).sort().map((file) => `${id}/${file}`)];
    const runtime = runtimeWith([id]);
    const files = new Map([
      ['runtime.json', new TextEncoder().encode(runtime)],
      ...paths.map((path) => [path, new Uint8Array(readFileSync(join(`${out}.part`, path)))] as const),
    ]);
    const data = await zip(files, { date: new Date(2027, 0, 1), programs: [`${id}/${program}`] });
    const name = `triangle-runtime-${id}.zip`;
    writeFileSync(join(folder, name), data);
    const inGame = [...files].reduce((sum, [path, { length }]) => sum + (path.startsWith(`${id}/`) ? length : 0), 0);
    published[id] = { title, size: data.length, inGame, sha256: hashOf(data), runtime: JSON.parse(runtime) as object, files: Object.fromEntries([...files].map(([path, bytes]) => [path, hashOf(bytes)])) };
    console.log(`${join(folder, name)}: ${(data.length / 1e6).toFixed(1)} MB`);
  }
  // For the credits in the editor.
  cpSync(join(`${out}.part`, 'THIRD-PARTY-NOTICES.txt'), join(native, 'NOTICES.txt'));
  writeFileSync(join(native, 'published.json'), `${JSON.stringify({ version: VERSION, targets: published }, null, 2)}\n`);
}

if (existsSync(out) && readdirSync(out).length > 0 && !existsSync(join(out, 'runtime.json'))) throw new Error(`${out} has files in it that are no runtime. Choose another folder`);
mkdirSync(inCache('downloads'), { recursive: true });
mkdirSync(inCache('packages'), { recursive: true });
rmSync(`${out}.part`, { recursive: true, force: true });
for (const target of targets) buildProgram(target, join(`${out}.part`, target));
cpSync(join(native, 'include/triangle_native.h'), join(`${out}.part`, 'triangle_native.h'));
writeFileSync(join(`${out}.part`, 'THIRD-PARTY-NOTICES.txt'), notices());
const runtimeWith = (ids: readonly Target[]): string => {
  const about = { format: 1, name: 'Triangle', version: VERSION, api: 1, notices: 'THIRD-PARTY-NOTICES.txt' };
  const all = ids.map((id) => ({ id, title: TARGETS[id].title, program: TARGETS[id].program, files: readdirSync(join(`${out}.part`, id)).sort(), shaders: ['wgsl'] }));
  return `${JSON.stringify({ ...about, targets: all }, null, 2)}\n`;
};
writeFileSync(join(`${out}.part`, 'runtime.json'), runtimeWith(targets));
if (values.zips !== undefined) await publish(resolve(values.zips));
if (existsSync(out)) rmSync(out, { recursive: true });
renameSync(`${out}.part`, out);
console.log(`The runtime folder is ${out}`);
