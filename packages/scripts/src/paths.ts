/** Paths inside a project use `/` on every system, and never begin with one. */

export const SCRIPT_ENDINGS = ['.ts', '.js', '.mjs', '.coffee'] as const;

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
