/** Writes `names.md`, the page with every name that scripts have without importing it: `npm run names -w incline` */
import { readFileSync, writeFileSync } from 'node:fs';
import ts from 'typescript-js';

const here = (path: string): URL => new URL(path, import.meta.url);

const HEAD = `# Every name of Incline

Scripts in all four languages have all of these without importing them. A name that a script
makes or imports itself wins. Where the browser has something with the same name, such as \`Audio\`, scripts get the
one of Incline, and \`window.Audio\` is the browser's. In Dart a few are written in another way: the script guide lists what is different there.

Completion (Ctrl+Space) offers them too, with the same help. The files that are named here have all the details.
`;

interface Entry { readonly name: string; readonly about: string; readonly members: readonly string[]; readonly isValue: boolean }

const isListed = (node: ts.ClassElement | ts.TypeElement): boolean => node.name !== undefined && ts.isIdentifier(node.name) && !(ts.canHaveModifiers(node) && ts.getModifiers(node)?.some(({ kind }) => kind === ts.SyntaxKind.PrivateKeyword || kind === ts.SyntaxKind.ProtectedKeyword));
const membersOf = (list: ts.NodeArray<ts.ClassElement | ts.TypeElement>): string[] => [...new Set(list.filter(isListed).map(({ name }) => (name as ts.Identifier).text))];

/** The first sentence of the comment above. */
function aboutOf(node: ts.Node): string {
  const { comment } = (node as { readonly jsDoc?: readonly ts.JSDoc[] }).jsDoc?.at(-1) ?? {};
  const text = (typeof comment === 'string' ? comment : ts.getTextOfJSDocComment(comment)) ?? '';
  const [paragraph = ''] = text.split(/\n\s*\n/);
  return (/^.*?[.!?](?=\s|$)/s.exec(paragraph)?.[0] ?? paragraph).replaceAll(/\s+/g, ' ').replace(/:$/, '.').trim();
}

function entriesIn(text: string): Entry[] {
  const found = new Map<string, Entry>();
  for (const node of ts.createSourceFile('a.d.ts', text, ts.ScriptTarget.ES2022, true).statements) {
    if (!ts.canHaveModifiers(node) || !ts.getModifiers(node)?.some(({ kind }) => kind === ts.SyntaxKind.ExportKeyword)) continue;
    const about = aboutOf(node);
    if (ts.isClassDeclaration(node)) found.set(node.name!.text, { name: node.name!.text, about, members: membersOf(node.members), isValue: true });
    else if (ts.isVariableStatement(node)) {
      const [{ name, type }] = node.declarationList.declarations as unknown as [ts.VariableDeclaration];
      const { text: own } = name as ts.Identifier;
      found.set(own, { name: own, about, members: type !== undefined && ts.isTypeLiteralNode(type) ? membersOf(type.members) : [], isValue: true });
    } else if ((ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node)) && found.get(node.name.text)?.isValue !== true) found.set(node.name.text, { name: node.name.text, about, members: [], isValue: false });
  }
  return [...found.values()];
}

/** The areas come from the table in the README, so a file without a line there is a mistake. */
export function namesPage(): string {
  const areas = [...readFileSync(here('README.md'), 'utf8').matchAll(/^\| ([^|]+) \| `(\w+)` \|/gm)].map(([, title, file]) => ({ title: title!, file: file! }));
  const files = [...readFileSync(here('types/index.d.ts'), 'utf8').matchAll(/from '\.\/(\w+)\.js'/g)].map(([, file]) => file!);
  const missing = files.filter((file) => !areas.some((area) => area.file === file));
  if (missing.length > 0) throw new Error(`The table of areas in packages/incline/README.md has no line for ${missing.join(', ')}`);
  const sections = areas.map(({ title, file }) => {
    const entries = entriesIn(readFileSync(here(`types/${file}.d.ts`), 'utf8'));
    const values = entries.filter(({ isValue }) => isValue).map(({ name, about, members }) => `- \`${name}\`: ${about}${members.length === 0 ? '' : `\n  Has ${members.map((each) => `\`${each}\``).join(', ')}.`}\n`);
    const types = entries.filter(({ isValue }) => !isValue).map(({ name, about }) => `- \`${name}\`${about === '' ? '' : `: ${about}`}\n`);
    return `\n## ${title} (\`${file}.d.ts\`)\n${values.length === 0 ? '' : `\n${values.join('')}`}${types.length === 0 ? '' : `\nOnly types, for TypeScript and for comments:\n\n${types.join('')}`}`;
  });
  return HEAD + sections.join('');
}

if (import.meta.main) writeFileSync(here('names.md'), namesPage());
