/** Paths inside a project use `/` on every system, and never begin with one. */

export const SCRIPT_ENDINGS = ['.ts', '.js', '.mjs', '.coffee', '.dart'] as const;

export const isScript = (path: string): boolean =>
  !path.endsWith('.d.ts') && SCRIPT_ENDINGS.some((ending) => path.endsWith(ending));

/** Where `path`, which begins with `.`, leads from the file `from`. Null if that is outside. */
export function joinPath(from: string, path: string): string | null {
  const parts = from.split('/').slice(0, -1);
  for (const part of path.split('/')) {
    if (part === '..') {
      if (parts.pop() === undefined) return null;
    } else if (part !== '.' && part !== '') parts.push(part);
  }
  return parts.join('/');
}

/** How the file `from` can name the file `to`, without `./` at the start. */
export function relativePath(from: string, to: string): string {
  const [a, b] = [from.split('/').slice(0, -1), to.split('/')];
  let same = 0;
  while (same < a.length && same < b.length - 1 && a[same] === b[same]) same += 1;
  return [...a.slice(same).map(() => '..'), ...b.slice(same)].join('/');
}
