/**
 * Starts the editor and opens it in the browser: `npm start`, or a double-click on "Start Triangle.cmd" on Windows.
 * It gets the packages when they are missing or don't fit, so there is nothing to install by hand.
 * With `--install` it only does that, for the installer.
 */
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { delimiter, dirname, join } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { fileURLToPath } from 'node:url';

const folder = dirname(fileURLToPath(import.meta.url));
/** Browsers keep projects by address, so the editor always has the same one. */
const ADDRESS = 'http://localhost:5180/';
/** Tells "Start Triangle.cmd" to offer a newer Node. */
const OLD_NODE = 20;
/** The installer counts the packages in what npm says, to show how far it is. */
const isInstaller = process.argv.includes('--install');

// The installer brings a Node of its own, which isn't in PATH. Its npm has to be found, and not that of another one.
process.env.PATH = dirname(process.execPath) + delimiter + process.env.PATH;

const say = (text = '') => console.log(text && `  ${text}`);

/** Windows can write one folder in several ways, such as with `c:` and `C:`. */
const isSame = (one, other) => existsSync(one) && existsSync(other) && realpathSync.native(one) === realpathSync.native(other);

class Problem extends Error {}

/** Runs npm in this folder, and says whether it worked. */
const npm = (command) => spawnSync(`npm ${command}`, { cwd: folder, stdio: 'inherit', shell: true }).status === 0;

function openBrowser() {
  const command = { win32: 'start', darwin: 'open' }[process.platform] ?? 'xdg-open';
  spawn(`${command} ${ADDRESS}`, { shell: true, stdio: 'ignore' });
}

/** After an update, or when the folder was moved or copied on Windows, what is installed doesn't fit any longer. */
function isInstalled() {
  const packagesOf = (path) => JSON.parse(readFileSync(join(folder, path), 'utf8')).packages;
  const isThere = (path, { link, resolved, version, optional }, have) =>
    link ? isSame(join(folder, path), join(folder, resolved)) : optional || have[path]?.version === version;
  try {
    const have = packagesOf('node_modules/.package-lock.json');
    return Object.entries(packagesOf('package-lock.json')).every(([path, each]) => !path.startsWith('node_modules/') || isThere(path, each, have));
  } catch {
    return false;
  }
}

/** The folder whose editor runs already, or null. */
async function whoRuns() {
  try {
    const response = await fetch(`${ADDRESS}running.json`, { signal: AbortSignal.timeout(3000) });
    return (await response.json()).folder ?? null;
  } catch {
    return null;
  }
}

function prepare() {
  if (!isInstalled()) {
    say('Getting the packages that Triangle needs. This happens the first time, and after an update or a move.');
    say();
    if (!npm(`ci --ignore-scripts --prefer-offline --no-audit --no-fund --no-update-notifier --loglevel=${isInstaller ? 'http' : 'error'}`)) {
      throw new Problem('The packages could not be installed, for the reason above. Often it is the internet connection.');
    }
  }
  if (!npm('run --silent engine')) throw new Problem('The engine could not be built, for the reason above.');
}

async function start() {
  const running = await whoRuns();
  if (running !== null) {
    if (!isSame(running, folder)) throw new Problem(`Triangle already runs from ${running}. Close its window first.`);
    say(`The editor already runs at ${ADDRESS}`);
    return openBrowser();
  }
  prepare();
  const { createServer } = await import('vite');
  const server = await createServer({ configFile: join(folder, 'packages/editor/vite.config.ts'), logLevel: 'warn' });
  try {
    await server.listen();
  } catch (error) {
    await server.close();
    if (!/already in use/.test(error.message)) throw error;
    throw new Problem(`Another program already uses ${ADDRESS}, maybe an older Triangle. Close it first.`);
  }
  openBrowser();
  say(`The editor runs at ${ADDRESS}`);
  say('It runs as long as this window is open. Your projects are kept in the browser.');
}

say();
if (!process.features.typescript) {
  say(`Triangle needs Node.js 22.18 or newer. This is ${process.version.slice(1)}.`);
  process.exit(OLD_NODE);
}
for (;;) {
  try {
    if (isInstaller) prepare();
    else await start();
    break;
  } catch (error) {
    say();
    say(error instanceof Problem ? error.message : error.stack);
    if (!process.stdin.isTTY) process.exit(1);
    const input = createInterface({ input: process.stdin, output: process.stdout });
    await input.question('  Press Enter to try again. ');
    input.close();
    say();
  }
}
