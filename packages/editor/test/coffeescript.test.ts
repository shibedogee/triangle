/** Colors, indentation and folding of CoffeeScript. */
import { readFileSync } from 'node:fs';
import { ensureSyntaxTree, foldable, getIndentation, IndentContext, indentUnit } from '@codemirror/language';
import { EditorState } from '@codemirror/state';
import { highlightTree, tagHighlighter } from '@lezer/highlight';
import CoffeeScript from 'coffeescript';
import { describe, expect, test } from 'vitest';
import { coffeeScript } from '../src/scripts/coffeescript.ts';
import { colors } from '../src/scripts/colors.ts';

const NAMES: Readonly<Record<string, string>> = { '#B79CFF': 'keyword', '#4CC9F0': 'type', '#7BC96F': 'string', '#FFB224': 'value', '#8A92A6': 'comment', '#FFD580': 'function', '#FF8A8A': 'wrong' };
const painter = tagHighlighter(colors.specs.flatMap(({ tag, color }) => [tag].flat().map((each) => ({ tag: each, class: NAMES[color as string]! }))));
const stateOf = (doc: string): EditorState => EditorState.create({ doc, extensions: [coffeeScript, indentUnit.of('  ')] });

/** The color of each letter. */
function paint(code: string): (string | undefined)[] {
  const result = new Array<string | undefined>(code.length).fill(undefined);
  highlightTree(ensureSyntaxTree(stateOf(code), code.length, 10_000)!, painter, (from, to, name) => result.fill(name, from, to));
  return result;
}

/** What has which color, in the order of the code. What touches and has the same color is one. */
function painted(code: string): Record<string, string[]> {
  const found: Record<string, string[]> = {};
  const letters = paint(code);
  for (let from = 0, to = 0; from < code.length; from = to) {
    while (to < code.length && letters[to] === letters[from]) to += 1;
    if (letters[from] !== undefined) (found[letters[from]!] ??= []).push(code.slice(from, to));
  }
  return found;
}

describe('colors', () => {
  test.each<[code: string, colors: Record<string, string[]>]>([
    ["import { Node2D as Base } from 'incline'", { keyword: ['import', 'as', 'from'], string: ["'incline'"] }],
    ['export default class Coin extends Node2D', { keyword: ['export', 'default', 'class', 'extends'], type: ['Coin', 'Node2D'] }],
    ['from = as; own = 1', { value: ['1'] }],
    ["for own key, value of items by 2 when key isnt 'a' then key", { keyword: ['for', 'own', 'of', 'by', 'when', 'isnt', 'then'], value: ['2'], string: ["'a'"] }],
    ['for letter from letters until yes', { keyword: ['for', 'from', 'until'], value: ['yes'] }],
    ['a and b or not c is d', { keyword: ['and', 'or', 'not', 'is'] }],
    ['a not in b or a instanceof Coin', { keyword: ['not', 'in', 'or', 'instanceof'], type: ['Coin'] }],
    ['return unless typeof a', { keyword: ['return', 'unless', 'typeof'] }],
    ['on off no undefined null NaN Infinity 0x1F 1_000 .5 1e3 10n', { value: ['on', 'off', 'no', 'undefined', 'null', 'NaN', 'Infinity', '0x1F', '1_000', '.5', '1e3', '10n'] }],
    ['[1..5]', { value: ['1', '5'] }],
    // Names after a dot or before a colon are free.
    ['a.if.class = { then: 1, else : 2 }', { value: ['1', '2'] }],
    ['@speed = this.speed', { keyword: ['@', 'this'] }],
    ['Coin::worth', {}],
    // Functions, where they are made and where they are called, with and without parentheses.
    ['jump = (height = 2) -> height', { function: ['jump'], keyword: ['->'], value: ['2'] }],
    ['onUpdate: (dt) => @move dt', { function: ['onUpdate', 'move'], keyword: ['=>', '@'] }],
    ['speed: 5', { value: ['5'] }],
    // Like the decorator in the other languages.
    ["@exposed: ['speed']", { function: ['@exposed'], string: ["'speed'"] }],
    ['@exposed.length', { keyword: ['@'] }],
    ['a = move(1) + b.go?(2)', { function: ['move', 'go'], value: ['1', '2'] }],
    ["print 'x'; print x; print -1; print [x]; print @x; print -> x", { function: ['print', 'print', 'print', 'print', 'print', 'print'], string: ["'x'"], value: ['1'], keyword: ['@', '->'] }],
    ['a - b; a if b; a or b; a [b]; a in b; a * b; a not in b', { function: ['a'], keyword: ['if', 'or', 'in', 'not', 'in'] }],
    ['await wait 1', { keyword: ['await'], function: ['wait'], value: ['1'] }],
    ['new Coin 1', { keyword: ['new'], type: ['Coin'], value: ['1'] }],
    // Texts, with code in them, and patterns.
    ['"a #{b "c #{1}"} \\" d"', { string: ['"a ', '"c ', '"', ' \\" d"'], value: ['1'], function: ['b'] }],
    ["'a #{b} \\' c'", { string: ["'a #{b} \\' c'"] }],
    ['"{#{ {a: 1}.a }}"', { string: ['"{', '}"'], value: ['1'] }],
    ["'''one\n  two's''' is x", { string: ["'''one", "  two's'''"], keyword: ['is'] }],
    ['"""one "#{two}"\nthree""" is x', { string: ['"""one "', '"', 'three"""'], keyword: ['is'] }],
    ['a / b / c', {}],
    ['a/b/c', {}],
    ['x = /a[/#]b\\/c/gi.test y', { string: ['/a[/#]b\\/c/gi'], function: ['test'] }],
    ['x = (/ /).test this /b/; y++ /b/ 2; until /=/.test z', { string: ['/ /', '/b/', '/=/'], function: ['test', 'test'], keyword: ['this', 'until'], value: ['2'] }],
    ['x = (a=->, b=2) ->', { function: ['x', 'a'], keyword: ['->', '->'], value: ['2'] }],
    ['for {from, to} from from', { keyword: ['for', 'from'] }],
    ['split /, */', { function: ['split'], string: ['/, */'] }],
    ['///a #{b} # c\n  d///g', { string: ['///a ', ' ', '  d///g'], comment: ['# c'] }],
    ['x = `a "b"` + 1', { function: ['`a "b"`'], value: ['1'] }],
    ['a # if b', { comment: ['# if b'] }],
    ['### if\n  b ### c = no', { comment: ['### if', '  b ###'], value: ['no'] }],
    ['#### a\nif b', { comment: ['#### a'], keyword: ['if'] }],
    ["loop\n  break if a?\nswitch x\n  when 1 then continue\ntry a catch e finally do b", { keyword: ['loop', 'break', 'if', 'switch', 'when', 'then', 'continue', 'try', 'catch', 'finally', 'do'], value: ['1'] }],
    ['yield from x; delete x.y; debugger; throw x while super()', { keyword: ['yield', 'from', 'delete', 'debugger', 'throw', 'while', 'super'] }],
    // Words of JavaScript that CoffeeScript doesn't allow.
    ['const a = function', { wrong: ['const', 'function'] }],
  ])('of %s', (code, expected) => expect(painted(code)).toEqual(expected));

  test('agree with the compiler about every kind of syntax', () => {
    const code = readFileSync(new URL('./every-syntax.coffee', import.meta.url), 'utf8');
    const letters = paint(code);
    const words = /^(?:import|export|default|class|extends|new|if|unless|else|then|switch|when|for|own|of|in|by|from|as|while|until|loop|break|continue|return|throw|try|catch|finally|do|yield|await|debugger|and|or|is|isnt|not|instanceof|typeof|delete|this|super|->|=>|@)$/;
    const tokens = (CoffeeScript as unknown as { tokens(code: string): [kind: string, value: string, place: { range: [number, number] }][] }).tokens(code);
    const wrong = tokens.flatMap(([kind, , { range: [from, to] }]) => {
      const text = code.slice(from, to);
      const expected = kind === 'PROPERTY' ? /function|undefined/ : kind === 'IDENTIFIER' ? /function|type|undefined/ : code.startsWith('@exposed:', from) ? /function/ : words.test(text) ? /keyword/
        : /^(?:NUMBER|BOOL|NULL|UNDEFINED|INFINITY|NAN)$/.test(kind) ? /value/ : /^REGEX$/.test(kind) || (kind === 'STRING' && /^['"]/.test(text)) ? /string/ : null;
      return expected === null || letters.slice(from, to).every((each, at) => /\s/.test(text[at]!) || expected.test(String(each))) ? [] : [`${kind} ${text} is ${letters[from]}`];
    });
    expect(tokens.length).toBeGreaterThan(900);
    expect(wrong).toEqual([]);
  });
});

/** How far a new line is indented that is begun at `|`, or the line itself without one before it. */
function indentAt(code: string): number | null {
  const at = code.indexOf('|');
  const state = stateOf(code.replace('|', ''));
  const line = state.doc.lineAt(at);
  return at === line.from + /^\s*/.exec(line.text)![0].length ? getIndentation(state, line.from) : getIndentation(new IndentContext(state, { simulateBreak: at, simulateDoubleBreak: /[)\]}]/.test(code[at + 1] ?? '') }), at);
}

describe('indentation', () => {
  test.each<[code: string, indent: number]>([
    ['a = 1|', 0], ['  a = 1|', 2], ['  a = 1\n\n|', 2],
    ['class A extends B|', 2], ['  onReady: ->|', 4], ['  @every 2, (a, b) =>|', 4], ['  a = -> b|', 2],
    ['if a|', 2], ['if a then b|', 0], ['else|', 2], ['  else if b|', 4], ['b if a|', 0], ['x = if a|', 2], ['return unless a|', 0],
    ['for a in b|', 2], ['a for a in b|', 0], ['loop|', 2], ['while a|', 2], ['switch a|', 2], ['  when 1, 2|', 4], ['  when 1 then 2|', 2], ['try|', 2], ['catch e|', 2], ['try a|', 0],
    ['a =|', 2], ['  size:|', 4], ['a = [|', 2], ['a = {|', 2], ['a(|', 2], ['a = [|]', 2],
    ["@scene.spawn 'a',|", 2], ["@scene.spawn 'a',\n  position: [0, 0],|", 2], ['a = [\n  1,|', 2], ['a # if b|', 0], ['if a # b|', 2], ["a = 'if ->'|", 0],
    // What ends a block goes back to what it belongs to.
    ['  if a\n    if b\n      c\n    |else', 4], ['  if a\n    b\n    |else', 2], ['  try\n    a\n    |catch e', 2], ['  try\n    a\n  catch e\n    b\n    |finally', 2],
    ['  switch a\n    when 1\n      b\n      |when 2', 4], ['  switch a\n    when 1 then b\n    |when 2', 4], ['  switch a\n    when 1\n      if b\n        c\n        |else', 6],
    ['a = [\n  1\n  |]', 0], ['  a = {\n    b: 1\n    |}', 2],
    // Inside a text everything stays as it is.
    ['a = """\n     if b|\n  """', 5],
  ])('%j is %i', (code, expected) => expect(indentAt(code)).toBe(expected));
});

describe('folding', () => {
  const folded = (code: string, line: number): string | null => {
    const state = stateOf(code);
    ensureSyntaxTree(state, code.length, 10_000);
    const { from, to } = state.doc.line(line);
    const range = foldable(state, from, to);
    return range && code.slice(range.from, range.to);
  };
  test('goes by what is further in', () => {
    const code = 'class A\n  b: ->\n    c\n\n    d\n\n  e: 1\nf = 1';
    expect(folded(code, 1)).toBe('\n  b: ->\n    c\n\n    d\n\n  e: 1');
    expect(folded(code, 2)).toBe('\n    c\n\n    d');
    expect([3, 4, 7, 8].map((line) => folded(code, line))).toEqual([null, null, null, null]);
  });
  test('includes the bracket that closes, and comments of several lines', () => {
    expect(folded('a = [\n  1\n]\nb', 1)).toBe('\n  1\n');
    expect(folded('###\n a\n b\n###\nc', 1)).toBe('\n a\n b\n###');
  });
});
