/**
 * Formats CoffeeScript the way TypeScript's formatter does the other languages: two spaces for
 * each step of the indentation, and the usual spaces between words. Spaces mean something in
 * CoffeeScript, so changes only count if the compiled JavaScript stays the same.
 */
import coffeescript from 'coffeescript';
import type { TextEdit } from './protocol.ts';

interface Word { tag: string; from: number; to: number; isUnary: boolean }
interface Line { from: number; old: string; new: string; isCode: boolean }

const OPENING = new Set(['(', '[', 'CALL_START', 'PARAM_START', 'INDEX_START']);
const CLOSING = new Set([')', ']', 'CALL_END', 'PARAM_END', 'INDEX_END']);
const BINARY = new Set(['=', 'COMPOUND_ASSIGN', 'COMPARE', '&&', '||', '&', '|', '^', 'SHIFT', 'MATH', '**', 'RELATION', '+', '-', '->', '=>']);
/** A `-` after one of these is between two values. */
const VALUE_ENDS = new Set([...CLOSING, '}', 'IDENTIFIER', 'PROPERTY', 'NUMBER', 'INFINITY', 'NAN', 'STRING', 'STRING_END', 'REGEX', 'REGEX_END', 'JS', 'THIS', '@', 'BOOL', 'NULL', 'UNDEFINED', '?', 'SUPER', '++', '--']);

/** The words of a script, with each text, pattern and piece of JavaScript as one word. */
function wordsOf(source: string): Word[] {
  const words: Word[] = [];
  let depth = 0;
  let before = '';
  for (const { 0: tag, 2: place, generated } of coffeescript.tokens(source)) {
    const [from, to] = place.range;
    const last = words.at(-1);
    if (depth > 0 && last !== undefined) last.to = Math.max(last.to, to);
    else if (generated !== true && to > from && tag !== 'INDENT' && tag !== 'OUTDENT' && from >= (last?.to ?? 0) && source.slice(from, to).trim() !== '') {
      words.push({ tag, from, to, isUnary: (tag === '+' || tag === '-') && !VALUE_ENDS.has(before) });
    }
    if (tag === 'STRING_START') depth += 1;
    if (tag === 'STRING_END') depth -= 1;
    before = tag;
  }
  return words;
}

/** The spaces between two words of a line that has `now` there. */
function between(a: Word, b: Word, now: string): string {
  if (OPENING.has(a.tag) || CLOSING.has(b.tag)) return '';
  if (a.tag === '{' || b.tag === '}') return a.tag === '{' && b.tag === '}' ? '' : ' ';
  if ([',', ':', 'TERMINATOR'].includes(b.tag)) return '';
  if ([',', ':', 'TERMINATOR'].includes(a.tag)) return ' ';
  if ((BINARY.has(a.tag) && !a.isUnary) || (BINARY.has(b.tag) && !b.isUnary)) return ' ';
  return now.slice(0, 1);
}

function spacesOf(source: string, words: readonly Word[]): TextEdit[] {
  return words.slice(1).flatMap((word, index) => {
    const { to: from } = words[index]!;
    const now = source.slice(from, word.from);
    // The compiler has no word for `then`.
    const text = /^[ \t]*$/.test(now) ? between(words[index]!, word, now) : /^[ \t]*then[ \t]*$/.test(now) ? ' then ' : now;
    return text === now ? [] : [{ from, to: word.from, text }];
  });
}

/** Everything whose inside stays as it is: words over several lines, and block comments. */
function solidOf(source: string, words: readonly Word[]): { from: number; to: number }[] {
  const solid = words.filter(({ from, to }) => source.slice(from, to).includes('\n')).map(({ from, to }) => ({ from, to }));
  let from = 0;
  for (const word of [...words, { from: source.length, to: source.length }]) {
    for (const found of source.slice(from, word.from).matchAll(/###[^#][\s\S]*?###|#[^\n]*/g)) {
      if (found[0].includes('\n')) solid.push({ from: from + found.index, to: from + found.index + found[0].length });
    }
    from = word.to;
  }
  return solid;
}

/** The lines that don't start inside a text or a comment, with their new indentation. */
function linesOf(source: string, isSolid: (at: number) => boolean): Line[] {
  const lines: Line[] = [];
  for (const { index, 1: old, 2: first } of source.matchAll(/^([^\S\n]*)(\S)/gm)) {
    if (!isSolid(index)) lines.push({ from: index, old: old!, new: old!, isCode: first !== '#' });
  }
  const code = lines.filter(({ isCode }) => isCode);
  const steps = new Map<number, number>();
  code.forEach(({ old }, index) => {
    const step = old.length - (code[index - 1]?.old.length ?? 0);
    if (step > 0) steps.set(step, (steps.get(step) ?? 0) + 1);
  });
  const unit = [...steps].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0]?.[0] ?? 2;

  let open: readonly { width: number; level: number }[] = [{ width: 0, level: 0 }];
  const opened = new Map<Line, typeof open>();
  for (const line of code) {
    const width = line.old.length;
    open = open.filter((each) => each.width <= width);
    const { width: outer, level } = open.at(-1)!;
    if (width > outer) open = [...open, { width, level: level + Math.max(1, Math.round((width - outer) / unit)) }];
    line.new = '  '.repeat(open.at(-1)!.level);
    opened.set(line, open);
  }
  lines.forEach((line, index) => {
    if (line.isCode) return;
    // A comment belongs to the code below, unless it stands with the code above.
    const below = lines.slice(index).find(({ isCode }) => isCode);
    const above = lines.slice(0, index).findLast(({ isCode }) => isCode);
    const own = below?.old === line.old || above === undefined ? undefined : opened.get(above)!.find(({ width }) => width === line.old.length);
    line.new = own !== undefined ? '  '.repeat(own.level) : (below ?? above)?.new ?? '';
  });
  return lines;
}

function indentsOf(source: string, words: readonly Word[]): TextEdit[] {
  const solid = solidOf(source, words);
  const isSolid = (at: number): boolean => solid.some(({ from, to }) => at > from && at < to);
  const lines = linesOf(source, isSolid);
  const edits = lines.filter((line) => line.old !== line.new).map((line): TextEdit => ({ from: line.from, to: line.from + line.old.length, text: line.new }));
  for (const { from, to } of solid) {
    const line = lines.findLast((each) => each.from <= from);
    if (line === undefined || line.old === line.new) continue;
    const inside = [...source.slice(from, to).matchAll(/\n(?=[^\n]*\S)/g)].map(({ index }) => from + index + 1);
    if (inside.every((at) => source.startsWith(line.old, at))) edits.push(...inside.map((at) => ({ from: at, to: at + line.old.length, text: line.new })));
  }
  for (const { index, 0: spaces } of source.matchAll(/[^\S\n]+$/gm)) if (!isSolid(index)) edits.push({ from: index, to: index + spaces.length, text: '' });
  return edits;
}

const applied = (source: string, edits: readonly TextEdit[]): string => edits.toSorted((a, b) => b.from - a.from).reduce((text, { from, to, text: next }) => text.slice(0, from) + next + text.slice(to), source);
/** Comments are in the compiled script too, so the spaces around its lines don't count. */
const compiled = (source: string): string => coffeescript.compile(source, { bare: true }).split('\n').map((line) => line.trim()).filter((line) => line !== '').join('\n');

/** The changes that format a script, or null if a mistake keeps it from being read. */
export function formatCoffee(source: string): TextEdit[] | null {
  try {
    const js = compiled(source);
    const isSame = (edits: readonly TextEdit[]): boolean => {
      try {
        return compiled(applied(source, edits)) === js;
      } catch {
        return false;
      }
    };
    const words = wordsOf(source);
    const [spaces, indents] = [spacesOf(source, words), indentsOf(source, words)];
    return [[...spaces, ...indents], spaces, indents].find(isSame) ?? [];
  } catch {
    return null;
  }
}
