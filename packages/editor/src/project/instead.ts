/** Puts one file in the place of another, wherever it is named. */
import { kindOf } from 'triangle/files';
import { nameOf, type OpenProject, PROJECT_FILE } from './project.ts';
import { isQuotedIn, Moves } from './references.ts';

const escaped = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Lets everything that names a file name another one. */
export function useInstead(open: OpenProject, from: string, to: string, kinds: readonly string[] = ['script', 'scene', 'prefab', 'sheet', 'json']): void {
  const paths = [...open.paths.peek(), from];
  const moves = new Moves(new Map([[from, to]]), paths);
  const label = `Use ${nameOf(to)} for ${nameOf(from)}`;
  const word = nameOf(from).replace(/\.\w+$/, '');
  open.history.together(() => {
    for (const path of open.paths.peek()) {
      const kind = path === PROJECT_FILE ? 'json' : kindOf(path);
      if (!kinds.includes(kind) || !(open.text(path) ?? '').includes(word)) continue;
      try {
        if (kind === 'script') {
          const doc = open.textDoc(path);
          const text = doc.value.peek();
          const next = moves.in(path, text);
          open.history.change(doc, label, isQuotedIn(next, from, paths) ? next.replaceAll(from, to).replaceAll(new RegExp(`(["'\`])${escaped(nameOf(from))}\\1`, 'g'), (_, quote: string) => `${quote}${to}${quote}`) : next);
        } else if (kind === 'scene' || kind === 'prefab') {
          const doc = open.scene(path);
          open.history.change(doc, label, moves.in(path, doc.value.peek()));
        } else if (kind === 'sheet' || kind === 'json') {
          const doc = open.json<object>(path);
          open.history.change(doc, label, moves.in(path, doc.value.peek()));
        }
      } catch { /* One that can't be read says so where it is opened. */ }
    }
  });
}
