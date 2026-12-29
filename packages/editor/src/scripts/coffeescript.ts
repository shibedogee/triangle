/** CoffeeScript for the code field: colors, indentation and folding. The rules are those of the lexer of its compiler. */
import { foldService, LanguageSupport, StreamLanguage, type StringStream, syntaxTree, type TreeIndentContext } from '@codemirror/language';
import type { EditorState } from '@codemirror/state';

const setOf = (words: string): ReadonlySet<string> => new Set(words.split(' '));
const DEFINITIONS = setOf('class extends');
const OPERATORS = setOf('and or not is isnt in of instanceof typeof delete new do');
const KEYWORDS = setOf('if unless else then switch when for by while until loop break continue return throw try catch finally yield await debugger super');
const MODULE = setOf('import export');
const VALUES: Readonly<Record<string, string>> = { true: 'bool', false: 'bool', yes: 'bool', no: 'bool', on: 'bool', off: 'bool', null: 'null', undefined: 'null', Infinity: 'number', NaN: 'number' };
/** Words of JavaScript that the compiler refuses. */
const REFUSED = setOf('case function var void with const let enum native implements interface package private protected public static');

const NAME = /^(?!\d)(?:(?!\s)[$\w\x7f-\uffff])+/;
const NUMBER = /^(?:0b[01](?:_?[01])*n?|0o[0-7](?:_?[0-7])*n?|0x[\da-f](?:_?[\da-f])*n?|\d+(?:_\d+)*n|(?:\d+(?:_\d+)*)?\.?\d+(?:_\d+)*(?:e[+-]?\d+(?:_\d+)*)?)/i;
const REGEX = /^\/(?!\/)(?:[^[\\/\n]|\\[^\n]|\[(?:\\[^\n]|[^\]\\\n])*\])*\/\w*/;
const OPERATOR = /^(?:\.\.\.?|::|\?\.|\?::|\+\+|--|!(?!=)|(?:(?![-=]>)[-+*/%&|^<>=!?~])+)/;
const FUNCTION = /^\s*[=:]\s*(?:\((?:[^()]|\((?:[^()]|\([^()]*\))*\))*\)\s*)?[-=]>/;
/** What makes a name in front of it a call. Between a name and what it takes there is a space. */
const CALL = /^(?:\??\(|[^\n\S]+(?:["'`@[{(]|[-=]>|[-+!~](?![\s=+\->~!])|\/(?![\s/=])[^\n]*\/|\.?\d|(?!(?:and|or|is|isnt|in|of|instanceof|if|unless|for|while|until|when|then|by|else|catch|finally|extends|from|as|not\s+(?:in|of|instanceof))(?![$\w]))[$\w\x7f-\uffff]))/;

/** What the tokenizer is in. `end` closes it. Code in a text ends with the brace that closes no other one. */
interface Inside { readonly kind: 'code' | 'text' | 'regex' | 'comment' | 'script'; readonly end: string; readonly hasCode: boolean; readonly depth: number }
/** What indentation needs to know about a line. */
interface Line {
  readonly indent: number;
  /** The word that begins a block, such as `if` or `class`, unless `then` has followed it. */
  readonly opener: string | null;
  /** The text of the last token, and nothing at the start. */
  readonly last: string;
}
interface State {
  inside: Inside[];
  /** Whether a value has just ended, after which `/` divides. After a name, `/` may also start a pattern. */
  before: 'name' | 'value' | null;
  isSpaced: boolean;
  /** The word that says what the next name is. */
  after: '.' | 'class' | 'for' | null;
  /** In a line that begins with `import` or `export`, and after `for`, some more words have a meaning. */
  statement: 'module' | 'for' | null;
  /** The line that is read, or was read last. */
  line: Line;
  /** The lines that the present one is inside of, each further in than the one before it. */
  around: Line[];
}

const enter = (state: State, kind: Inside['kind'], end: string, hasCode = false): void => void state.inside.push({ kind, end, hasCode, depth: 0 });
const COLOR = { text: 'string', regex: 'regexp', comment: 'blockComment', script: 'meta' } as const;

/** The inside of a text, a pattern over several lines, a comment or JavaScript, up to its end or the next code in it. */
function skip(stream: StringStream, state: State, inside: Inside): string {
  const color = COLOR[inside.kind as keyof typeof COLOR];
  const { end, hasCode } = inside;
  if (hasCode && stream.match('#{')) {
    enter(state, 'code', '}');
    state.before = null;
    return 'brace.special';
  }
  if (inside.kind === 'regex' && stream.match(/^#(?!\{).*/)) return 'lineComment';
  while (!stream.eol()) {
    if (stream.match(end)) {
      state.inside.pop();
      if (inside.kind === 'regex') stream.match(/^\w+/);
      if (inside.kind !== 'comment') state.before = 'value';
      return color;
    }
    if (hasCode && stream.match('#{', false)) return color;
    if (inside.kind === 'regex' && stream.match(/^\s+(?=#(?!\{))/)) return color;
    if (inside.kind !== 'comment') stream.eat('\\');
    stream.next();
  }
  return color;
}

function word(stream: StringStream, state: State): string | null {
  const [text] = stream.match(NAME) as RegExpMatchArray;
  const { after, before, statement } = state;
  const isKey = stream.match(/^[^\n\S]*:(?!:)/, false) !== null;
  state.after = null;
  if (after !== '.' && !isKey) {
    state.before = null;
    if (after === 'for' && text === 'own' && stream.match(/^\s+[$\w[{]/, false)) return 'controlKeyword';
    if (text === 'for') { state.statement = 'for'; state.after = 'for'; return 'controlKeyword'; }
    if (statement === 'for' && (text === 'in' || text === 'of' || text === 'from') && before !== null) { state.statement = null; return 'controlKeyword'; }
    if (statement === 'module' && (text === 'from' || text === 'as' || text === 'default')) return 'moduleKeyword';
    if (MODULE.has(text)) { state.statement = 'module'; return 'moduleKeyword'; }
    if (text === 'from' && stream.string.slice(0, stream.start).endsWith('yield ')) return 'controlKeyword';
    if (DEFINITIONS.has(text) || text === 'new' || text === 'instanceof') { state.after = 'class'; return text === 'class' || text === 'extends' ? 'definitionKeyword' : 'operatorKeyword'; }
    if (OPERATORS.has(text)) return 'operatorKeyword';
    if (text === 'super') { state.before = 'name'; return 'self'; }
    if (KEYWORDS.has(text)) return 'controlKeyword';
    state.before = text === 'this' ? 'name' : 'value';
    if (Object.hasOwn(VALUES, text)) return VALUES[text]!;
    if (REFUSED.has(text)) return 'invalid';
    if (text === 'this') return 'self';
  }
  state.before = 'name';
  const kind = after === '.' || isKey ? 'propertyName' : 'variableName';
  if (after === 'class') {
    if (stream.match(/^\s*\./, false)) state.after = 'class';
    return 'className';
  }
  if (stream.match(FUNCTION, false)) return `${kind}.function.definition`;
  if (isKey) return 'propertyName.definition';
  if (stream.match(/^\s*=(?!=)/, false)) return `${kind}.definition`;
  return statement !== 'module' && stream.match(CALL, false) ? `${kind}.function` : kind;
}

function code(stream: StringStream, state: State, inside: Inside): string | null {
  const { before, isSpaced } = state;
  state.isSpaced = false;
  if (stream.match(/^###(?!#)/)) { enter(state, 'comment', '###'); return skip(stream, state, state.inside.at(-1)!); }
  if (stream.match(/^#.*/)) return 'lineComment';
  if (stream.match(NUMBER)) { state.before = 'value'; state.after = null; return 'number'; }
  if (stream.match(NAME, false)) return word(stream, state);
  state.after = null;
  const quote = stream.match(/^(?:"""|'''|"|')/) as RegExpMatchArray | null;
  if (quote !== null) { enter(state, 'text', quote[0], quote[0].startsWith('"')); return skip(stream, state, state.inside.at(-1)!); }
  const tick = stream.match(/^(?:```|`)/) as RegExpMatchArray | null;
  if (tick !== null) { enter(state, 'script', tick[0]); return skip(stream, state, state.inside.at(-1)!); }
  if (stream.match('///')) { enter(state, 'regex', '///', true); return skip(stream, state, state.inside.at(-1)!); }
  if ((before === null || (before === 'name' && isSpaced && !stream.match(/^\/=?\s/, false))) && stream.match(REGEX)) { state.before = 'value'; return 'regexp'; }
  if (stream.match(/^@exposed(?=\s*:(?!:))/)) { state.before = 'name'; return 'meta'; }
  if (stream.match('@')) { state.before = 'name'; if (stream.match(NAME, false)) state.after = '.'; return 'self'; }
  if (stream.match(/^[-=]>/)) { state.before = null; return 'definitionKeyword'; }
  const operator = stream.match(OPERATOR) as RegExpMatchArray | null;
  if (operator !== null) {
    state.before = operator[0] === '?' ? before : (operator[0] === '++' || operator[0] === '--') && before !== null ? 'value' : operator[0] === '::' ? 'value' : null;
    // `a..b` is a range, and only a single dot leads to a property.
    if (/^(?:\?\.|\??::)$/.test(operator[0]) && stream.match(NAME, false)) state.after = '.';
    return 'operator';
  }
  const letter = stream.next()!;
  if (letter === '.') { state.after = '.'; state.before = null; return 'derefOperator'; }
  state.before = letter === ')' || letter === ']' ? 'name' : letter === '}' ? 'value' : null;
  if (letter === '{' || letter === '}') {
    if (letter === '}' && inside.end === '}' && inside.depth === 0) { state.inside.pop(); return 'brace.special'; }
    state.inside[state.inside.length - 1] = { ...inside, depth: Math.max(inside.depth + (letter === '{' ? 1 : -1), 0) };
    return 'brace';
  }
  if (letter === ';') state.statement = null;
  return /[()[\]]/.test(letter) ? 'bracket' : /[,;:]/.test(letter) ? 'punctuation' : 'invalid';
}

// Indentation

const indentAt = (text: string): number => text.search(/\S|$/);
const OPENERS = setOf('if unless else switch when for while until loop try catch finally class');
/** These have a block of their own only if nothing follows them. */
const ALONE = setOf('else try finally loop');
/** Behind any other token, `if` and the like belong to what is in front of them. */
const STARTS = /^$|^(?:else|then|default|export|and|or|not|[-=]>|[([{,:;]|.*=)$/;

function follow(line: Line, text: string): Line {
  const opener = text === 'then' ? null : OPENERS.has(text) && STARTS.test(line.last) ? text : line.opener !== null && ALONE.has(line.opener) ? null : line.opener;
  return { ...line, opener, last: text };
}

/** Takes the lines away that the one at `indent` isn't inside of. */
const outside = (lines: readonly Line[], indent: number): Line[] => lines.filter((each) => each.indent < indent);

/** What the word or bracket at the start of a line belongs to, by the opener or the end of that line. */
const PARTNERS: Readonly<Record<string, RegExp>> = { else: /^(?:if|unless|when)$/, when: /^(?:when|switch)$/, catch: /^try$/, finally: /^(?:try|catch)$/, ']': /^\[$/, ')': /^\($/, '}': /^\{$/ };

function indentOf({ inside, line, around }: State, after: string, context: TreeIndentContext): number | null {
  const { pos, unit } = context;
  const { text, from } = context.state.doc.lineAt(pos);
  const isBreak = context.simulatedBreak !== null;
  const before = isBreak ? text.slice(0, pos - from) : text;
  const own = context.countColumn(before, indentAt(before));
  if (inside.length > 1) return own;
  const word = /^(?:else|when|catch|finally)(?![$\w])|^[\])}]/.exec(after)?.[0];
  if (word !== undefined) {
    const isBracket = word.length === 1;
    // A word that is further out already has its place.
    const partner = [...around, line].findLast(({ indent, opener, last }) => (isBracket || isBreak || indent <= own) && PARTNERS[word]!.test(isBracket ? last : (opener ?? '')));
    if (partner !== undefined) return partner.indent + (partner.opener === 'switch' && !isBracket ? unit : 0);
  }
  if (isBreak && before.trim() === '') return own;
  const isOpen = line.opener !== null || /^(?:[-=]>|[=:([{])$/.test(line.last);
  const isListed = /^[=:([{,]$/.test(around.at(-1)?.last ?? '');
  return line.indent + (isOpen || (line.last === ',' && !isListed) ? unit : 0);
}

// Folding

/** From the end of a line to the last one that is further in. */
function foldAt(state: EditorState, start: number, end: number): { from: number; to: number } | null {
  const { doc } = state;
  const first = doc.lineAt(start);
  if (first.text.trim() === '') return null;
  const inComment = (at: number): boolean => syntaxTree(state).resolveInner(at, 1).name === 'blockComment';
  const isComment = inComment(first.from + indentAt(first.text)) && !/###.*###/.test(first.text);
  if (isComment && !first.text.trimStart().startsWith('###')) return null;
  let last = first;
  for (let number = first.number + 1; number <= doc.lines; number++) {
    const line = doc.line(number);
    if (line.text.trim() === '') continue;
    if (isComment) {
      if (!inComment(line.from)) break;
      last = line;
      if (line.text.includes('###')) break;
    } else if (indentAt(line.text) > indentAt(first.text)) last = line;
    else {
      const closes = /^\s*[\])}]/.test(line.text) && /[[({]\s*$/.test(first.text);
      if (closes && last !== first) return { from: end, to: line.from + indentAt(line.text) };
      break;
    }
  }
  return last === first ? null : { from: end, to: last.to };
}

const language = StreamLanguage.define<State>({
  name: 'coffeescript',
  startState: () => ({ inside: [{ kind: 'code', end: '', hasCode: false, depth: 0 }], before: null, isSpaced: false, after: null, statement: null, line: { indent: 0, opener: null, last: '' }, around: [] }),
  token(stream, state) {
    const inside = state.inside.at(-1)!;
    if (inside.kind !== 'code') {
      if (inside.kind !== 'comment') state.line = { ...state.line, last: 'text' };
      return skip(stream, state, inside);
    }
    if (stream.sol()) {
      state.before = null;
      state.after = null;
      if (inside.depth === 0 && state.inside.length === 1) state.statement = null;
    }
    if (stream.eatSpace()) { state.isSpaced = true; return null; }
    const isFirst = state.inside.length === 1 && stream.string.slice(0, stream.pos).trim() === '';
    const indent = stream.indentation();
    const color = code(stream, state, inside);
    if (color === 'lineComment' || color === 'blockComment') return color;
    if (isFirst) {
      state.around = outside([...state.around, state.line], indent);
      state.line = { indent, opener: null, last: '' };
    }
    state.line = follow(state.line, stream.current());
    return color;
  },
  indent: (state, after, context) => indentOf(state, after, context as TreeIndentContext),
  languageData: { indentOnInput: /^\s*(?:else|finally|(?:catch|when) |[\])}])$/, commentTokens: { line: '#', block: { open: '###', close: '###' } }, closeBrackets: { brackets: ['(', '[', '{', "'", '"', "'''", '"""'] } },
});

export const coffeeScript = new LanguageSupport(language, foldService.of(foldAt));
