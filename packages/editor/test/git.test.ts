/** Compares with what git itself says. */
import { execFileSync } from 'node:child_process';
import { appendFileSync, mkdirSync, mkdtempSync, openAsBlob, readdirSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import { isIgnored, readGit, readIgnore } from '../src/project/git.ts';

/** A folder on the disk as browsers give it to a page. */
function handleOf(path: string): FileSystemDirectoryHandle {
  const get = (name: string, isFolder: boolean) => {
    let found;
    try { found = statSync(join(path, name)); } catch { throw new DOMException(name, 'NotFoundError'); }
    if (found.isDirectory() !== isFolder) throw new DOMException(name, 'TypeMismatchError');
    return isFolder ? handleOf(join(path, name)) : { kind: 'file', getFile: async () => Object.assign(await openAsBlob(join(path, name)), { lastModified: found.mtimeMs }) };
  };
  return {
    kind: 'directory',
    getDirectoryHandle: async (name: string) => get(name, true),
    getFileHandle: async (name: string) => get(name, false),
    async *keys() { yield* readdirSync(path); },
    async *entries() { for (const name of readdirSync(path)) yield [name, get(name, statSync(join(path, name)).isDirectory())]; },
  } as unknown as FileSystemDirectoryHandle;
}

const folders: string[] = [];
afterEach(() => { for (const folder of folders.splice(0)) rmSync(folder, { recursive: true }); });

function repository(...options: string[]) {
  const folder = mkdtempSync(join(tmpdir(), 'triangle-git-'));
  folders.push(folder);
  const git = (...args: string[]): string => execFileSync('git', ['-c', 'user.name=A', '-c', 'user.email=a@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd: folder, encoding: 'utf8', stdio: 'pipe', env: { PATH: process.env.PATH, HOME: folder, GIT_CONFIG_NOSYSTEM: '1' } });
  const write = (path: string, text: string): void => { mkdirSync(dirname(join(folder, path)), { recursive: true }); writeFileSync(join(folder, path), text); };
  git('init', '-q', '-b', 'main', ...options);
  // Git lists a file twice that is taken out of it but still there.
  const listed = (): string[] => [...new Set(git('status', '--short', '--no-renames', '-z').split('\0').filter(Boolean).map((line) => line.slice(3)))].sort();
  return { folder, git, write, listed, read: () => readGit(handleOf(folder)) };
}

const long = (lines: number, more = ''): string => `${Array.from({ length: lines }, (_, line) => `line ${line} ${line * 7919}`).join('\n')}\n${more}`;

describe.each([['SHA-1', 'sha1'], ['SHA-256', 'sha256']])('a repository with %s', (_name, format) => {
  test('says its branch and what is different, as git does', async () => {
    const { git, write, listed, read, folder } = repository(`--object-format=${format}`);
    expect(await read()).toEqual({ branch: 'main', changed: [] });
    write('project.triangle', '{}');
    write('scenes/main.scene', long(400));
    write('scenes/deep/er/level.scene', 'a');
    write('.gitignore', '*.log\n/build/\n!kept.log\n');
    expect((await read())!.changed).toEqual(listed());
    git('add', '.');
    expect((await read())!.changed).toEqual(listed());
    git('commit', '-qm', 'First');
    expect(await read()).toEqual({ branch: 'main', changed: [] });

    write('scenes/main.scene', long(400, 'more'));
    write('new.png', 'x');
    write('art/one.png', 'x');
    write('art/two.png', 'x');
    write('out.log', 'x');
    write('kept.log', 'x');
    write('logs/a.log', 'x');
    write('build/game.html', 'x');
    write('scenes/build/not-ignored.txt', 'x');
    rmSync(join(folder, 'scenes/deep/er/level.scene'));
    const { changed } = (await read())!;
    expect(changed).toEqual(listed());
    expect(changed).toEqual(['art/', 'kept.log', 'new.png', 'scenes/build/', 'scenes/deep/er/level.scene', 'scenes/main.scene']);
    git('add', 'new.png', 'scenes/main.scene');
    expect((await read())!.changed).toEqual(listed());
  });

  test('finds commits and folders in packs, where they are changes of others', async () => {
    const { git, write, listed, read } = repository(`--object-format=${format}`);
    for (let index = 0; index < 60; index++) write(`scenes/level_${index}.scene`, long(30, String(index)));
    for (let turn = 0; turn < 12; turn++) {
      write(`scenes/level_${turn}.scene`, long(30, `turn ${turn}`));
      git('add', '.');
      git('commit', '-qm', `Turn ${turn}`);
    }
    git('gc', '-q', '--aggressive', '--prune=now');
    git('checkout', '-qb', 'feature/doors');
    expect(await read()).toEqual({ branch: 'feature/doors', changed: [] });
    git('rm', '-q', '--cached', 'scenes/level_3.scene');
    write('scenes/level_40.scene', 'other');
    git('add', 'scenes/level_40.scene');
    expect((await read())!.changed).toEqual(listed());
    expect(listed()).toContain('scenes/level_40.scene');
  });
});

test('an index of version 4, no branch, and files that were only touched', async () => {
  const { git, write, listed, read, folder } = repository();
  for (const path of ['a/b/one.txt', 'a/b/one/two.txt', 'a/bc.txt', 'ä/ö.txt', 'z.txt']) write(path, `${path}\n`);
  git('update-index', '--index-version', '4');
  git('add', '.');
  git('commit', '-qm', 'First');
  git('checkout', '-q', '--detach');
  utimesSync(join(folder, 'z.txt'), 1, 1);
  const { branch, changed } = (await read())!;
  expect(branch).toBe(git('rev-parse', 'HEAD').slice(0, 7));
  expect(changed).toEqual([]);
  // The line ends of Windows are no change, as git for Windows has it.
  writeFileSync(join(folder, 'a/bc.txt'), 'a/bc.txt\r\n');
  expect((await read())!.changed).toEqual([]);
  appendFileSync(join(folder, 'ä/ö.txt'), 'x');
  expect((await read())!.changed).toEqual(['ä/ö.txt']);
  expect(listed()).toContain('ä/ö.txt');
});

test('a folder without a repository has nothing to say', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'triangle-git-'));
  folders.push(folder);
  expect(await readGit(handleOf(folder))).toBeNull();
});

test('rules for what is ignored are read as git reads them', () => {
  const { git, write } = repository();
  const RULES = ['# a comment', '', '*.tmp', '!keep.tmp', '/top.txt', 'docs/*.txt', 'cache/', '**/deep/x', 'a/**/z', 'all/**', 'file[0-9].dat', 'w?ld', '\\#hash', 'space\\ ', 'art/raw/'].join('\n');
  write('.gitignore', RULES);
  const paths = ['a.tmp', 'in/a.tmp', 'keep.tmp', 'top.txt', 'in/top.txt', 'docs/a.txt', 'docs/in/a.txt', 'in/docs/a.txt', 'cache/x', 'in/cache/x', 'cache', 'deep/x', 'one/two/deep/x', 'a/z', 'a/b/c/z', 'all/x/y', 'file1.dat', 'filex.dat', 'wild', 'in/wold', '#hash', 'space ', 'art/raw/x.png', 'in/art/raw/x.png'];
  const rules = readIgnore(RULES);
  for (const path of paths) {
    let isGits = true;
    try { git('check-ignore', '-q', '--no-index', path); } catch { isGits = false; }
    const steps = path.split('/');
    const ours = steps.some((_, index) => isIgnored(rules, steps.slice(0, index + 1).join('/'), index < steps.length - 1));
    expect([path, ours]).toEqual([path, isGits]);
  }
});
