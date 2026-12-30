/** Runs lines that someone writes about the running game, such as `Player.speed` or `scene.find('Player').speed = 9`. */
import type { Game } from 'triangle/player';
import { scriptConsole } from '../scripts/build.ts';

type Names = Readonly<Record<string, unknown>>;
type Line = (scope: object) => unknown;

/** What a line can name: what Incline has, `game`, `scene`, the node that is selected, and each node by its own name. */
function scopeOf(running: Game, selected: unknown): object {
  const own: Names = { game: running, scene: running.scene, selected, console: scriptConsole };
  const incline = (globalThis as Record<symbol, unknown>)[Symbol.for('triangle.incline')] as Names;
  const holderOf = (name: string): Names | null => [own, incline].find((each) => Object.hasOwn(each, name)) ?? null;
  return new Proxy({}, {
    has: (_, name) => typeof name === 'string' && (holderOf(name) !== null || running.scene.find(name) !== null),
    get: (_, name) => (typeof name === 'string' ? (holderOf(name)?.[name] ?? running.scene.find(name)) : undefined),
  });
}

const compiled = new Map<string, Line>();
function compile(code: string): Line {
  let line = compiled.get(code);
  if (line === undefined) {
    try {
      line = new Function('scope', `with (scope) { return (${code}\n) }`) as Line;
    } catch {
      line = new Function('scope', `with (scope) { ${code}\n }`) as Line;
    }
    compiled.set(code, line);
  }
  return line;
}

/** Throws what the line throws, and a `SyntaxError` if it isn't one. */
export const runLine = (code: string, running: Game, selected: unknown): unknown => compile(code)(scopeOf(running, selected));
