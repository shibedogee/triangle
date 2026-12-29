/** Colors for Dart. */
import { LanguageSupport, StreamLanguage, type StringStream } from '@codemirror/language';

const words = (list: string, color: string): [string, string][] => list.split(' ').map((each) => [each, color]);
/** What a word is, wherever it stands. */
const WORDS = new Map([
  ...words('assert await break case catch continue default do else finally for if in rethrow return switch throw try while yield', 'controlKeyword'),
  ...words('class enum extends extension implements mixin with typedef var void', 'definitionKeyword'),
  ...words('const covariant external final late required static', 'modifier'), ...words('is new', 'operatorKeyword'), ...words('this super', 'self'), ...words('true false', 'bool'), ['null', 'null'],
  ...words('bool double int num dynamic', 'typeName'),
]);
/** Words that only mean something in some places, and can be names in others: what has to come behind them. */
const SOMETIMES: Readonly<Record<string, readonly [color: string, before: RegExp]>> = {
  abstract: ['modifier', /^\s+\w/], base: ['modifier', /^\s+(?:class|mixin)\b/], interface: ['modifier', /^\s+class\b/], sealed: ['modifier', /^\s+class\b/], factory: ['modifier', /^\s+\w/], operator: ['definitionKeyword', /^\s*[^\s\w.;,)=]/],
  get: ['definitionKeyword', /^\s+[\w$]/], set: ['definitionKeyword', /^\s+[\w$]/], type: ['definitionKeyword', /^\s+[\w$]+/], async: ['modifier', /^\*?\s*(?:\{|=>|$)/], sync: ['modifier', /^\*/], as: ['operatorKeyword', /^\s+[\w$]/], on: ['definitionKeyword', /^\s+[A-Z]/],
  when: ['controlKeyword', /^\s+[^\s=;,)]/], import: ['moduleKeyword', /^\s+['"]/], export: ['moduleKeyword', /^\s+['"]/], part: ['moduleKeyword', /^\s+(?:['"]|of\b)/], library: ['moduleKeyword', /^\s*(?:;|\w)/], of: ['moduleKeyword', /^\s+['"]/], show: ['moduleKeyword', /^\s+[\w$]/], hide: ['moduleKeyword', /^\s+[\w$]/],
};

/** A text that is still open, or the code in one. */
type Inside = { readonly kind: 'text'; readonly end: string; readonly isRaw: boolean } | { readonly kind: 'code'; depth: number };
interface State { inside: Inside[]; comment: number; depth: number; isMember: boolean }

function inText(stream: StringStream, state: State, { end, isRaw }: Extract<Inside, { kind: 'text' }>): string {
  if (!isRaw && stream.match('${')) { state.inside.push({ kind: 'code', depth: 0 }); return 'brace.special'; }
  if (!isRaw && stream.match(/^\$[A-Za-z_]\w*/)) return 'variableName.special';
  if (stream.match(end)) { state.inside.pop(); return 'string'; }
  while (!stream.eol()) {
    if (stream.match(end, false) || (!isRaw && stream.match(/^\$[A-Za-z_{]/, false))) return 'string';
    if (stream.next() === '\\' && !isRaw) stream.next();
  }
  // One quote is over at the end of its line.
  if (end.length === 1) state.inside.pop();
  return 'string';
}

function token(stream: StringStream, state: State): string | null {
  if (state.comment > 0) {
    if (stream.match('*/')) state.comment -= 1;
    else if (stream.match('/*')) state.comment += 1;
    else stream.next();
    return 'comment';
  }
  const inside = state.inside.at(-1);
  if (inside?.kind === 'text') return inText(stream, state, inside);
  if (stream.eatSpace()) return null;
  if (stream.match('//')) { stream.skipToEnd(); return 'comment'; }
  if (stream.match('/*')) { state.comment = 1; return 'comment'; }
  const text = stream.match(/^(r?)('''|"""|'|")/) as RegExpMatchArray | null;
  if (text) { state.inside.push({ kind: 'text', end: text[2]!, isRaw: text[1] === 'r' }); return 'string'; }
  if (stream.match(/^@[\w$]+/)) return 'meta';
  if (stream.match(/^(?:0x[\da-f_]+|(?:\d[\d_]*)(?:\.\d[\d_]*)?(?:e[+-]?\d+)?|\.\d[\d_]*(?:e[+-]?\d+)?)/i)) return 'number';
  const { isMember } = state;
  const word = stream.match(/^[A-Za-z_$][\w$]*/) as RegExpMatchArray | null;
  if (word) {
    const [name] = word;
    state.isMember = false;
    if (!isMember) {
      const known = WORDS.get(name);
      if (known !== undefined) return known;
      const [color, before] = Object.hasOwn(SOMETIMES, name) ? SOMETIMES[name]! : [];
      if (before !== undefined && stream.match(before, false)) return color!;
    }
    if (/^_*[A-Z]/.test(name) && !isMember) return 'typeName';
    return stream.match(/^(?:<[\w$<>, ?]*>)?\(/, false) ? (isMember ? 'propertyName.function' : 'variableName.function') : isMember ? 'propertyName' : 'variableName';
  }
  if (stream.match(/^(?:\?\.|\.\.\.\??|\.\.)/)) { state.isMember = !stream.current().startsWith('...'); return null; }
  const letter = stream.next()!;
  // `.petals` without the name of its type is a member too.
  state.isMember = letter === '.';
  if ('{(['.includes(letter)) { if (inside === undefined) state.depth += 1; else inside.depth += 1; }
  if ('})]'.includes(letter)) {
    if (inside === undefined) state.depth = Math.max(0, state.depth - 1);
    else if (inside.depth === 0) { state.inside.pop(); return 'brace.special'; } else inside.depth -= 1;
  }
  return null;
}

const language = StreamLanguage.define<State>({
  name: 'dart', token,
  startState: () => ({ inside: [], comment: 0, depth: 0, isMember: false }),
  copyState: ({ inside, ...others }) => ({ ...others, inside: inside.map((each) => ({ ...each })) }),
  languageData: { commentTokens: { line: '//', block: { open: '/*', close: '*/' } }, closeBrackets: { brackets: ['(', '[', '{', "'", '"', "'''", '"""'] }, indentOnInput: /^\s*[})\]]$/ },
  indent: ({ inside, depth, comment }, after, { unit }) => (inside.length > 0 || comment > 0 ? null : Math.max(depth - (/^\s*[})\]]/.test(after) ? 1 : 0), 0) * unit),
});

export const dart = new LanguageSupport(language);
