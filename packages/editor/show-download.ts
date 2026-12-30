/** Shows a file that the browser has just downloaded in the file manager of this computer. */
import { execFile, spawn } from 'node:child_process';
import { readdir, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';

/** Older ones with the same name are something else, in milliseconds. */
const RECENT = 10 * 60_000;

async function downloads(): Promise<string> {
  if (process.platform !== 'linux') return join(homedir(), 'Downloads');
  // There, the folder is called differently in each language.
  const named = await new Promise<string>((resolve) => execFile('xdg-user-dir', ['DOWNLOAD'], (error, out) => resolve(error === null ? out.trim() : '')));
  return named === '' || named === homedir() ? join(homedir(), 'Downloads') : named;
}

/** The newest file with this name in a folder. Browsers write a number behind it if there is one already. */
export async function newestOf(folder: string, name: string, now = Date.now()): Promise<string | null> {
  const [, base = name, ending = ''] = /^(.+?)(\.[^.]+)?$/.exec(name) ?? [];
  const isIt = (each: string): boolean => {
    if (!each.startsWith(base) || !each.endsWith(ending) || each.length < base.length + ending.length) return false;
    return /^( ?\(\d+\))?$/.test(each.slice(base.length, each.length - ending.length));
  };
  let found: string | null = null;
  let latest = now - RECENT;
  for (const each of await readdir(folder).catch(() => [])) {
    if (!isIt(each)) continue;
    const { mtimeMs } = await stat(join(folder, each));
    if (mtimeMs >= latest) [found, latest] = [join(folder, each), mtimeMs];
  }
  return found;
}

function reveal(path: string, folder: string): void {
  // Windows wants the quotes only around the path. No file there can have one in its name.
  const [command, words] = process.platform === 'win32' ? ['explorer.exe', [`/select,"${path}"`]] : process.platform === 'darwin' ? ['open', ['-R', path]] : ['xdg-open', [folder]];
  const shown = spawn(command as string, words as string[], { detached: true, stdio: 'ignore', windowsVerbatimArguments: true });
  shown.on('error', (error) => console.warn(`The folder ${folder} couldn’t be shown: ${error.message}`));
  shown.unref();
}

/** False if there is no such file. */
export async function showDownload(name: string): Promise<boolean> {
  const folder = await downloads();
  const path = await newestOf(folder, name);
  if (path !== null) reveal(path, folder);
  return path !== null;
}
