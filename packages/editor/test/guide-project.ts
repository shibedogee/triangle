import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/** The text files of the small project in AGENTS.md, by path. */
export function guideProject(): Record<string, string> {
  const guide = readFileSync(join(import.meta.dirname, '../../../AGENTS.md'), 'utf8');
  return Object.fromEntries([...guide.matchAll(/^`([\w./-]+)`\n\n```\w+\n(.*?)^```$/gms)].map(([, path, text]) => [path!, text!]));
}
