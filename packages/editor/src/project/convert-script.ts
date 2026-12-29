/** The scripts of a project from before v1.0, where `node.ui` was the element of a node. See convert.ts. */
import { hasSetting, UI_SETTINGS, type UiType } from 'triangle/files';

/** What a node with an element has become: the element itself, or a node with the element below it. */
export interface Found {
  readonly type: UiType;
  /** The name of the element, if the node had more to do than to be one. */
  readonly child: string | null;
}

/** A node with the script. `found` is null for one that is no element. */
export interface ScriptUse {
  readonly node: string;
  readonly found: Found | null;
}

/** Something that can't be converted. `line` starts at 1 and is 0 for the whole file. */
export interface Left {
  readonly path: string;
  readonly line: number;
  readonly text: string;
}

const SIGNALS = { Click: 'clicked', Change: 'changed', Submit: 'submitted' } as const;
const HOOKS = ['onClick', 'onChange', 'onSubmit'] as const;

export function convertScript(path: string, source: string, uses: readonly ScriptUse[], find: (name: string) => Found | null): { text: string; left: readonly Left[] } {
  const isCoffee = path.endsWith('.coffee');
  const isTs = path.endsWith('.ts');
  const left: Left[] = [];
  let text = source;

  /** Replaces outside of quotes. In CoffeeScript, those with `#{…}` hold code. */
  const replace = (pattern: RegExp, by: (match: RegExpExecArray) => string): void => {
    const quotes = [...text.matchAll(/'(?:\\.|[^'\\\n])*'|"(?:\\.|[^"\\\n])*"/g)].filter(([quote]) => !isCoffee || !quote.includes('#{')).map(({ index, 0: quote }) => [index, index + quote.length] as const);
    let result = '';
    let last = 0;
    for (const match of text.matchAll(pattern) as Iterable<RegExpExecArray>) {
      if (quotes.some(([from, to]) => match.index > from && match.index < to)) continue;
      result += text.slice(last, match.index) + by(match);
      last = match.index + match[0].length;
    }
    text = result + text.slice(last);
  };

  // What the nodes of this script are. It can only extend the class of one kind.
  const kinds = new Set(uses.map(({ found }) => (found === null ? '' : `${found.type}/${found.child ?? ''}`)));
  const own = kinds.size === 1 ? uses[0]!.found : null;
  const element = own?.child === null ? own.type : null;
  if (kinds.size > 1 && [...kinds].some((kind) => kind.endsWith('/'))) {
    const names = [...new Set(uses.map(({ node, found }) => `“${node}” (${found === null || found.child !== null ? 'Node2D' : found.type})`))];
    left.push({ path, line: 0, text: `is the script of nodes of different kinds: ${names.join(', ')}. A script can extend only one of their classes` });
  }

  // A name of the script's own for something else.
  const hasOwn = /(?:\bthis\.|@)ui\s*(?:=(?!=)|:)|^[ \t]*(?:(?:readonly|private|public|protected|declare)\s+)*ui\s*[=:(;!?]/m.test(text);
  // Variables that hold what `ui` was, such as `const label = this.scene.find('Coins').ui`.
  const holders = new Set([...text.matchAll(/([\w$]+)(?:\s*[!?]?:[^=\n]+)?\s*=\s*[^=\n][^\n]*(?:\.|@)ui\s*(?:;|\n|$)/g)].map(([, name]) => name!));

  const signal = (name: string): string => `${SIGNALS[name as 'Click']}.on`;
  replace(/((?:\.|@)ui(?:!|\?)?\.)on(Click|Change|Submit)\b/g, ([, before, name]) => before! + signal(name!));
  for (const holder of holders) replace(new RegExp(`(?<![\\w$])(${holder.replaceAll('$', '\\$')}(?:!|\\?)?\\.)on(Click|Change|Submit)\\b`, 'g'), ([, before, name]) => before! + signal(name!));

  // Nodes that are found by their names, which are known.
  replace(/(\bfind(?:<[^>()]*>)?\(?\s*(['"])((?:(?!\2)[^\\\n])+)\2\s*\)?(?:!|\?)?)\.(ui\.background|ui|enabled)\b/g, ([all, before, , name, what]) => {
    const found = find(name!.split('/').at(-1)!);
    if (found === null) return all;
    const node = before!.replace(/<\s*Node2D\s*>/, '');
    if (found.child !== null) return what === 'enabled' ? all : `${node}.find('${found.child}')${isTs ? '!' : ''}.${what}`;
    return what === 'enabled' ? `${node}.visible` : `${node}.${what === 'ui.background' && found.type === 'Picture' ? 'ui.texture' : what}`;
  });

  // The node of the script itself.
  if (own !== null && !hasOwn) {
    if (element !== null) replace(/(\bthis\.|@)enabled\b/g, ([, self]) => `${self}visible`);
    if (own.type === 'Picture') replace(/((?:\bthis\.|@)ui\.)background\b/g, ([, before]) => `${before}texture`);
    const node = own.child === null ? '' : `find('${own.child}')${isTs ? '!' : ''}`;
    replace(/(\bthis\.|@)ui\b(!|\?)?(\.)?/g, ([, self, , dot = '']) => (node !== '' ? `${self}${node}${dot}` : dot === '' ? 'this' : self!));
  }
  // All others: `label.ui.text` and `const label = node.ui`.
  replace(/([\w$)\]!])(?<!\bthis)(\?)?\.ui\b(\?)?(\.)?(?!\s*(?:=(?!=)|\())/g, ([, before, one, other, dot]) => before! + (dot === undefined ? '' : one !== undefined || other !== undefined ? '?.' : '.'));

  if (element !== null) extend();

  text.split('\n').forEach((line, index) => {
    if (hasOwn && !/['"]ui['"]/.test(line)) return;
    if (/(?:\.|@)ui\b|(['"])ui\1|\bui\s*:\s*(?:\{|$|kind)|\bUi(?:Def|Kind)\b/.test(line.replace(/(['"])(?!ui\1)(?:\\.|(?!\1)[^\\\n])*\1/g, "''"))) left.push({ path, line: index + 1, text: line.trim() });
  });
  return { text, left };

  /** Lets the class extend that of the element, instead of `Node2D`. */
  function extend(): void {
    if (!/\bextends\s+Node2D\b/.test(text)) return;
    // A name that the script has given to something else.
    const isTaken = new RegExp(`\\b(?:class|const|let|var|function|import)\\s+${element}\\b`).test(text);
    const name = isTaken ? `${element}Element` : element!;
    text = text.replace(/\bextends\s+Node2D\b/, `extends ${name}`);
    const pattern = /import\s*\{([^}]*)\}\s*from\s*(['"])incline\2/;
    const names = pattern.exec(text)?.[1]?.split(',').map((each) => each.trim()).filter(Boolean);
    if (names !== undefined) {
      const isStillUsed = /\bNode2D\b/.test(text.replace(pattern, ''));
      const wanted = isTaken ? `${element} as ${name}` : name;
      const next = [...new Set([...names.map((each) => (each === 'Node2D' && !isStillUsed ? wanted : each)), wanted])];
      text = text.replace(pattern, (all, inside: string) => all.replace(inside, ` ${next.join(', ')} `));
    } else if (isTaken) {
      // Names of Incline are there without an import, but only under their own name.
      text = `import { ${element} as ${name} } from 'incline'${path.endsWith('.coffee') ? '' : ';'}\n\n${text}`;
    }
    // What the class had for itself and now has a meaning.
    text.split('\n').forEach((line, index) => {
      const field = /^(?: {2}| {4}|\t)(?:(?:override|async|readonly|private|public|protected)\s+|@expose(?:\([^)]*\))?\s*)*([\w$]+)\s*[=:(!?]/.exec(line)?.[1];
      if (field === undefined) return;
      const isHook = (HOOKS as readonly string[]).includes(field);
      if (isHook) left.push({ path, line: index + 1, text: `${field} is now called by the engine when that happens to the ${element}` });
      else if ((UI_SETTINGS as readonly string[]).includes(field) && hasSetting(element!, field as 'x')) left.push({ path, line: index + 1, text: `“${field}” is now a setting of the ${element} itself` });
    });
  }
}
