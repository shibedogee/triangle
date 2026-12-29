/** Reads CoffeeScript, also with mistakes in it, and finds places in the JavaScript that stands for it. */
import CoffeeScript, { type Location, type TreeNode } from 'coffeescript';
import { faultsIn, openTag } from '@triangle/scripts';
import { below, MARK, type Shadow, shadowOf, type Tree } from './coffee-shadow.ts';
import type { Range } from './protocol.ts';

export interface Mistake extends Range { readonly message: string }
export interface Reading {
  readonly source: string;
  readonly shadow: Shadow;
  /** What the compiler doesn't understand. */
  readonly mistakes: readonly Mistake[];
  /** The lines that were left out for that. */
  readonly leftOut: readonly Range[];
}

const PATIENCE = 12;

const offsetAt = (text: string, line: number, column: number): number => {
  let at = 0;
  for (let each = 0; each < line; each++) {
    const next = text.indexOf('\n', at);
    if (next < 0) return text.length;
    at = next + 1;
  }
  return Math.min(at + column, text.length);
};

const CLOSES: Readonly<Record<string, string>> = { '(': ')', '[': ']', '{': '}' };

/** The last bracket before a place that isn't closed. */
function openBracket(text: string, end: number): number | null {
  // Texts and comments keep their length, so that places stay right.
  const plain = text.slice(0, end).replaceAll(/(["'])(?:\\.|(?!\1)[^\\\n])*\1|#(?!\{).*/g, (found) => ' '.repeat(found.length));
  let depth = 0;
  for (let at = plain.length - 1; at >= 0; at--) {
    if (/[)\]}]/.test(plain[at]!)) depth += 1;
    else if (/[([{]/.test(plain[at]!) && (depth -= 1) < 0) return at;
  }
  return null;
}

function mistakeOf(error: unknown, source: string): Mistake {
  const { message, location } = error as Error & { readonly location?: Location };
  if (location === undefined) return { from: 0, to: source.length, message };
  const start = location.range?.[0] ?? offsetAt(source, location.first_line, location.first_column);
  const tag = openTag(message, source, start);
  if (tag !== null) return tag;
  if (message === 'unmatched OUTDENT') {
    // The compiler only finds this at the end of the block.
    const open = openBracket(source, start);
    if (open !== null) return { from: open, to: open + 1, message: `missing ${CLOSES[source[open]!]!}` };
  }
  // `@body.` goes on in the next line, which is then blamed for it.
  const unfinished = /(?:\.|::)[^\S\n]*\n\s*$/.exec(source.slice(0, start));
  if (unfinished !== null && message.startsWith('unexpected')) return { from: unfinished.index, to: unfinished.index + 1, message: 'a name is missing after this' };
  const from = Math.min(start, source.length);
  const end = location.range?.[1] ?? offsetAt(source, location.last_line, location.last_column + 1);
  return { from, to: Math.max(Math.min(end, source.length), from + 1), message };
}

/** JavaScript between backticks, if what the script becomes with it has a mistake. */
function embeddedIn(tree: TreeNode, js: string, isScript: (js: string) => boolean): Mistake[] {
  const embedded: TreeNode[] = [];
  const visit = (node: TreeNode): void => {
    if (node.type === 'PassthroughLiteral') embedded.push(node);
    below(node).forEach(visit);
  };
  visit(tree.program);
  if (embedded.length === 0 || isScript(js)) return [];
  // What is no code alone may still fit where it is, such as a method in a class.
  return embedded.filter(({ value }) => !isScript(value) && !isScript(`(${value})`)).map(({ range: [from, to] }) => ({ from, to, message: "This isn't valid JavaScript" }));
}

/** Something short that can stand for a line, so that what is further in still belongs to something. */
function standIn(line: string, hasBlock: boolean): string {
  if (!hasBlock) return '0';
  return /(?:^|\s)class\s/.test(line) ? 'class _' : /^@?[$\w]+\s*[:=].*[-=]/.test(line) ? '_: ->' : 'if 0';
}

/**
 * The compiler stops at the first mistake. So the line with it is left out, and it is asked again, until the
 * rest is understood. Every letter keeps its place. A mistake in the line `keep` ends the reading.
 */
export function read(source: string, isScript: (js: string) => boolean, keep: number | null = null, patience = PATIENCE): Reading | null {
  const mistakes: Mistake[] = [];
  const leftOut = new Map<number, Range & { readonly tries: number }>();
  let text = source;
  for (let round = 0; round <= patience; round++) {
    try {
      const tree = CoffeeScript.compile(text, { ast: true, bare: true });
      const shadow = shadowOf(tree as Tree, text, isScript);
      if (round === 0) {
        // Some mistakes only show when the code is written.
        try { mistakes.push(...embeddedIn(tree, CoffeeScript.compile(text, { bare: true }), isScript)); } catch (error) { mistakes.push(mistakeOf(error, text)); }
      }
      mistakes.push(...faultsIn(tree, leftOut.size === 0));
      return { source, shadow, mistakes, leftOut: [...leftOut.values()] };
    } catch (error) {
      const mistake = mistakeOf(error, text);
      let from = text.lastIndexOf('\n', mistake.from - 1) + 1;
      const endOf = (start: number): number => { const end = text.indexOf('\n', start); return end < 0 ? text.length : end; };
      // At the end of a block, the mistake is in what comes before.
      while (from > 0 && (text.slice(from, endOf(from)).trim() === '' || (leftOut.get(from)?.tries ?? 0) > 1)) from = text.lastIndexOf('\n', from - 2) + 1;
      const to = endOf(from);
      const { tries } = leftOut.get(from) ?? { tries: 0 };
      // The indentation may only be wrong because the line above is missing now.
      if (tries === 0 && !mistakes.some((each) => each.from >= from && each.from <= to) && (leftOut.size === 0 || !mistake.message.includes('indentation'))) mistakes.push(mistake);
      if ((keep !== null && keep >= from && keep <= to) || tries > 1) break;
      const line = text.slice(from, to);
      const indent = /^\s*/.exec(line)![0];
      const next = /^(?:[^\S\n]*\n)*([^\S\n]*)\S/.exec(text.slice(to + 1))?.[1] ?? '';
      const instead = tries > 0 ? '' : standIn(line.trim(), next.length > indent.length);
      leftOut.set(from, { from, to, tries: tries + (indent.length + instead.length > line.length ? 2 : 1) });
      text = text.slice(0, from) + (indent + instead).slice(0, line.length).padEnd(line.length) + text.slice(to);
    }
  }
  return keep === null ? { source, shadow: { js: '', pieces: [], stretches: [] }, mistakes, leftOut: [{ from: 0, to: source.length }] } : null;
}

/** From the JavaScript back to the CoffeeScript. A copy leads to the place that it is of. */
export function toCoffee({ js, pieces, stretches }: Shadow, start: number, length: number): Range | null {
  const end = start + length;
  const inOne = pieces.find((each) => each.js <= start && end <= each.js + each.length && (length === 0 || each.length > 0));
  if (inOne !== undefined) return { from: inOne.source + start - inOne.js, to: inOne.source + end - inOne.js };
  const around = stretches.filter((each) => each.js <= start && end <= each.end).sort((a, b) => a.end - a.js - (b.end - b.js))[0];
  if (around?.js === start && around.end === end) return { from: around.from, to: around.to };
  // The parentheses are only in the JavaScript.
  if (js[start] === '(' && js[end - 1] === ')') {
    const inside = stretches.find((each) => each.js === start + 1 && each.end === end - 1);
    if (inside !== undefined) return { from: inside.from, to: inside.to };
  }
  // From the start of one word to the end of another.
  const first = pieces.find((each) => each.js <= start && start < each.js + each.length);
  const last = pieces.find((each) => each.js < end && end <= each.js + each.length);
  if (first !== undefined && last !== undefined && first.source < last.source) return { from: first.source + start - first.js, to: last.source + end - last.js };
  return around === undefined ? null : { from: around.from, to: around.to };
}

/** From a word in the CoffeeScript to the same one in the JavaScript. */
export function toJs({ pieces, stretches }: Shadow, at: number): number | null {
  const near = pieces.filter((each) => !each.isCopy && each.source <= at && at <= each.source + each.length);
  const piece = near.find((each) => at < each.source + each.length) ?? near[0] ?? pieces.find((each) => each.source <= at && at <= each.source + each.length);
  if (piece !== undefined) return piece.js + at - piece.source;
  // `@` is `this`.
  return stretches.find((each) => each.from <= at && at < each.to && each.to === each.from + 1)?.js ?? null;
}

/** From a place in the CoffeeScript that is an expression or a word to that in the JavaScript. */
export function rangeInJs(shadow: Shadow, { from, to }: Range): Range | null {
  const whole = shadow.stretches.find((each) => each.from === from && each.to === to);
  if (whole !== undefined) return { from: whole.js, to: whole.end };
  const start = toJs(shadow, from);
  return start === null ? null : { from: start, to: start + to - from };
}

export interface Cursor {
  readonly js: string;
  /** Where the cursor is in it. */
  readonly at: number;
  /** Whether nothing but the name of a member or property can be here. */
  readonly isName: boolean;
  /** From a place in it back to the script. */
  readonly toSource: (start: number, length: number) => Range | null;
}

function cursorIn(text: string, at: number, isScript: (js: string) => boolean, patience: number, key: boolean): Cursor | null {
  const reading = read(text, isScript, at, patience);
  if (reading === null) return null;
  const { shadow } = reading;
  const found = shadow.js.indexOf(MARK);
  if (found < 0) return null;
  const wanted = key ? nameAt(shadow.js, found) : 'no';
  if (key && wanted === 'no') return null;
  const size = MARK.length;
  const marks = [...shadow.js.matchAll(new RegExp(MARK, 'g'))].map(({ index }) => index);
  const back = (place: number): number => (place <= at ? place : Math.max(place - size, at));
  return {
    js: shadow.js.replaceAll(MARK, ''), at: found, isName: wanted === 'yes',
    toSource: (start, length) => {
      const range = toCoffee(shadow, marks.reduce((place, mark) => (mark < place ? place + size : place), start), length);
      return range && { from: back(range.from), to: back(range.to) };
    },
  };
}

/** Whether the name at the mark can belong to a class or an object. It can be a value if it is alone. */
function nameAt(js: string, at: number): 'yes' | 'maybe' | 'no' {
  let start = at;
  while (start > 0 && /[$\w]/.test(js[start - 1]!)) start -= 1;
  const before = js.slice(0, start);
  const after = js.slice(at + MARK.length);
  if (after.startsWith(';')) return 'yes';
  if (!before.endsWith('{ ') || !after.startsWith(' }')) return 'yes';
  // `name: 0` as a whole statement is no object that could want this name.
  return /[(,:] ?\{ $/.test(before) && !/(?:^|\n)\(\{ $/.test(before) ? 'maybe' : 'no';
}

/** Compiles with a mark at the cursor, as a name of something and as a value, and says where it is in the results. */
export function cursorsAt(source: string, at: number, isScript: (js: string) => boolean): { readonly key: Cursor | null; readonly value: Cursor | null } {
  const before = source.slice(0, at);
  const lineStart = before.lastIndexOf('\n') + 1;
  const lineEnd = source.indexOf('\n', at);
  const after = source.slice(at);
  const rest = lineEnd < 0 ? '' : source.slice(lineEnd);
  const line = before.slice(lineStart);
  const indent = /^\s*/.exec(line)![0];
  const expression = /[@\w$.?]*$/.exec(line)![0];
  const start = source.slice(0, lineStart);
  const isKey = /(?:^\s*@?|[,{]\s*)[\w$]*$/.test(line) && /^[\w$]*\s*(?:$|[\n}#])/.test(after);
  const end = /^[\w$]*/.exec(after)![0];
  // If the whole line can't be read, only what is before the cursor stays, and then only its last expression.
  const values = [before + MARK + after, before + MARK + rest, `${start}${indent}${expression}${MARK}${rest}`];
  const keys = isKey ? [`${before}${MARK}${end}: 0${after.slice(end.length)}`, `${before}${MARK}: 0 }${rest}`] : [];
  const first = (texts: readonly string[], key: boolean): Cursor | null => {
    for (const patience of [0, PATIENCE]) {
      for (const text of texts) {
        const found = cursorIn(text, text.indexOf(MARK, Math.max(lineStart, 0)), isScript, patience, key);
        if (found !== null) return found;
      }
    }
    return null;
  };
  return { key: first(keys, true), value: first(values, false) };
}
