/** Finds the name that someone meant, from the one that they wrote. */

/** The words of two names compared letter by letter: how many have to change. */
export function distance(a: string, b: string): number {
  let [before, last] = [[] as number[], Array.from({ length: b.length + 1 }, (_none, index) => index)];
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      row[j] = Math.min(last[j]! + 1, row[j - 1]! + 1, last[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
      // Two letters that changed places are one mistake.
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) row[j] = Math.min(row[j]!, before[j - 2]! + 1);
    }
    [before, last] = [last, row];
  }
  return last[b.length]!;
}

/** Comparing longer names takes long, and nobody misspells those. */
const LONGEST = 100;

/** The name that someone probably meant. */
export function meant(name: string, names: readonly string[]): string | null {
  if (name.length > LONGEST) return null;
  const plain = name.toLowerCase();
  const most = name.length < 3 ? 0 : Math.max(1, Math.floor(name.length * 0.35));
  const near = names.filter((each) => each.length <= LONGEST).map((each) => {
    const other = each.toLowerCase();
    const far = distance(plain, other);
    return { each, far: other.startsWith(plain) && (plain.length > 2 || far < 2) ? Math.min(far, most) : far };
  }).filter(({ far }) => far <= most).sort((a, b) => a.far - b.far);
  return near[0]?.each ?? null;
}

/** Whether a longer name has just one slip in it. Fields can have any name, so `player` isn't one of `layer`, and `later` isn't either. */
export function isSlip(name: string, other: string): boolean {
  if (name.length > LONGEST || name[0] !== other[0] || name.startsWith(other) || other.startsWith(name) || distance(name, other) !== 1) return false;
  const isOneLetter = name.length === other.length && [...name].filter((letter, index) => letter !== other[index]).length === 1;
  return name.length > (isOneLetter ? 6 : 4);
}

export const stemOf = (path: string): string => path.slice(path.lastIndexOf('/') + 1).replace(/\.[^.]*$/, '');

/** The same for files, of which only the names themselves count, not their folders and endings. */
export function meantFile(path: string, files: readonly string[]): string | null {
  const near = meant(stemOf(path), files.map(stemOf));
  return near === null ? null : files.filter((each) => stemOf(each) === near).sort((a, b) => distance(path, a) - distance(path, b))[0]!;
}
