/**
 * Reads what is in a script in Dart, without running or checking it: its classes with their fields and methods, what
 * it exposes, and its comments. Dart's own compiler finds the mistakes. What is wrong here is skipped, so that it
 * also works on a script that somebody is typing.
 */

export type DartValue = number | string | boolean | null | readonly DartValue[];

export interface DartImport {
  /** As it is written. */
  readonly uri: string;
  readonly kind: 'import' | 'export' | 'part';
  readonly prefix: string | null;
  /** Where the address begins, inside of its quotes. */
  readonly at: number;
}

export interface DartParameter {
  readonly name: string;
  /** Empty if the script doesn't say it. */
  readonly type: string;
  readonly isNamed: boolean;
  /** Whether a call can leave it out. */
  readonly isOptional: boolean;
}

export interface DartMember {
  readonly name: string;
  /** Where its name is. */
  readonly at: number;
  readonly docs: string;
  /** Empty if the script doesn't say it. */
  readonly type: string;
  readonly isStatic: boolean;
}

export interface DartField extends DartMember {
  readonly kind: 'field' | 'getter' | 'setter';
  readonly isFinal: boolean;
  readonly isLate: boolean;
  readonly isAbstract: boolean;
  /** Whether it gets a value where it stands. */
  readonly hasValue: boolean;
  /** Its first value if it is written out, and otherwise undefined. */
  readonly value: DartValue | undefined;
  /** The settings of `@expose`, or null without it. */
  readonly expose: Readonly<Record<string, DartValue>> | null;
}

export interface DartMethod extends DartMember {
  readonly hasTypes: boolean;
  readonly parameters: readonly DartParameter[];
  readonly isAbstract: boolean;
}

export interface DartClass {
  readonly name: string;
  readonly at: number;
  readonly docs: string;
  /** The class that it extends, such as `Node2D` or `prefix.Enemy`. */
  readonly base: string | null;
  readonly baseAt: number;
  readonly mixins: readonly string[];
  readonly isAbstract: boolean;
  readonly isMixin: boolean;
  /** Whether a class that extends it has to say `base` or `final`, too. */
  readonly isBase: boolean;
  readonly hasTypes: boolean;
  /** What the class can't be made without, or null if it needs nothing. */
  readonly needs: { readonly name: string; readonly at: number } | null;
  readonly fields: readonly DartField[];
  readonly methods: readonly DartMethod[];
}

export interface DartEnum { readonly name: string; readonly at: number; readonly docs: string; readonly values: readonly string[]; readonly places: readonly number[] }

export interface DartFault { readonly at: number; readonly end: number; readonly message: string }

export interface DartScript {
  readonly imports: readonly DartImport[];
  /** Where imports that the build adds can stand: after `library`, or at the start. -1 in a part of another file. */
  readonly head: number;
  readonly classes: readonly DartClass[];
  readonly enums: readonly DartEnum[];
  /** Names of extension types. */
  readonly wrappers: readonly string[];
  /** Functions, values and other types at the top of the file. */
  readonly names: readonly string[];
  /** Mistakes that Dart itself doesn't see. */
  readonly faults: readonly DartFault[];
}

interface Token { readonly kind: 'word' | 'number' | 'text' | 'sign' | 'end'; readonly text: string; readonly at: number; readonly end: number; readonly docs: string; readonly value?: string | null }

const SPACE = /\s+/y;
const WORD = /[A-Za-z_$][\w$]*/y;
const NUMBER = /0[xX][\da-fA-F_]+|(?:\d[\d_]*)?\.?\d[\d_]*(?:[eE][+-]?\d[\d_]*)?/y;
const QUOTES = /r?(?:'''|"""|'|")/y;
const SIGN = /=>|\.\.\.\??|\?\.\.|\.\.|\?\?=?|\?\.|&&|\|\||[=!<]=|[+\-*/%&|^]=|\+\+|--|<<=?|~\/=?|[^\s\w]/y;

/** A comment that describes what follows, without its signs. */
function commentText(text: string): string {
  if (text.startsWith('///')) return text.replace(/^\s*\/\/\/ ?/gm, '').trimEnd();
  return text.slice(3, -2).replace(/^[ \t]*\* ?/gm, '').trim();
}

function tokenize(source: string): Token[] {
  const tokens: Token[] = [];
  let at = 0;
  let docs = '';
  const match = (pattern: RegExp): string | null => { pattern.lastIndex = at; return pattern.exec(source)?.[0] ?? null; };
  /** Reads to the end of a text, and gives its value if nothing in it has to be calculated. */
  const text = (opening: string): string | null => {
    const isRaw = opening.startsWith('r');
    const quote = isRaw ? opening.slice(1) : opening;
    let value: string | null = '';
    at += opening.length;
    while (at < source.length && !source.startsWith(quote, at)) {
      const letter = source[at]!;
      if (quote.length === 1 && letter === '\n') return null;
      if (!isRaw && letter === '\\') {
        const [all, code, long] = /^\\(?:u\{([\da-fA-F]+)\}|u([\da-fA-F]{4})|x[\da-fA-F]{2}|[\s\S])/.exec(source.slice(at, at + 12)) ?? ['\\'];
        const short = ({ n: '\n', t: '\t', r: '\r', b: '\b', f: '\f', v: '\v' } as Record<string, string>)[all[1] ?? ''];
        if (value !== null) value += code ?? long ? String.fromCodePoint(Math.min(0x10ffff, Number.parseInt((code ?? long)!, 16))) : /^\\x./.test(all) ? String.fromCharCode(Number.parseInt(all.slice(2), 16)) : (short ?? all.slice(1));
        at += all.length;
      } else if (!isRaw && letter === '$') {
        value = null;
        at += 1;
        if (source[at] !== '{') continue;
        at += 1;
        for (let depth = 1; at < source.length && depth > 0;) {
          const token = next();
          if (token.kind === 'end') return null;
          if (token.text === '{') depth += 1;
          else if (token.text === '}') depth -= 1;
        }
      } else {
        if (value !== null) value += letter;
        at += 1;
      }
    }
    at += quote.length;
    // A line break right after the opening quotes doesn't count.
    return value === null || quote.length === 1 ? value : value.replace(/^[ \t]*\n/, '');
  };
  const next = (): Token => {
    for (;;) {
      const space = match(SPACE);
      if (space !== null) { at += space.length; continue; }
      if (source.startsWith('//', at)) {
        const end = source.indexOf('\n', at);
        const line = source.slice(at, end < 0 ? source.length : end);
        // Lines that follow each other are one comment.
        if (line.startsWith('///')) docs = docs === '' || !docs.startsWith('///') ? line : `${docs}\n${line}`;
        at += line.length;
        continue;
      }
      if (source.startsWith('/*', at)) {
        const from = at;
        let depth = 0;
        do {
          if (source.startsWith('/*', at)) { depth += 1; at += 2; } else if (source.startsWith('*/', at)) { depth -= 1; at += 2; } else at += 1;
        } while (depth > 0 && at < source.length);
        if (source.startsWith('/**', from) && at > from + 4) docs = source.slice(from, at);
        continue;
      }
      break;
    }
    const from = at;
    const about = docs === '' ? '' : commentText(docs);
    docs = '';
    const token = (kind: Token['kind'], value?: string | null): Token => ({ kind, text: source.slice(from, at), at: from, end: at, docs: about, ...(value !== undefined && { value }) });
    if (at >= source.length) return token('end');
    const opening = match(QUOTES);
    if (opening !== null) { const value = text(opening); return token('text', value); }
    const word = match(WORD);
    if (word !== null) { at += word.length; return token('word'); }
    const number = /\d/.test(source[at]!) || /^\.\d/.test(source.slice(at, at + 2)) ? match(NUMBER) : null;
    if (number !== null) { at += number.length; return token('number'); }
    at += (match(SIGN) ?? source[at]!).length;
    return token('sign');
  };
  for (;;) {
    const token = next();
    tokens.push(token);
    if (token.kind === 'end') return tokens;
  }
}

const OPENING: Readonly<Record<string, string>> = { '(': ')', '[': ']', '{': '}' };
const CLASS_WORDS = new Set(['abstract', 'base', 'final', 'interface', 'sealed', 'mixin', 'macro', 'augment']);
const MEMBER_WORDS = new Set(['external', 'static', 'abstract', 'late', 'final', 'const', 'var', 'covariant', 'augment']);

interface Annotation { readonly name: string; readonly at: number; readonly end: number; readonly from: number; readonly to: number }

class Reader {
  readonly tokens: readonly Token[];
  readonly source: string;
  at = 0;
  readonly faults: DartFault[] = [];
  /** Constants at the top of the file, for what is exposed. */
  readonly constants = new Map<string, DartValue>();

  constructor(source: string) {
    this.source = source;
    this.tokens = tokenize(source);
  }

  peek(ahead = 0): Token { return this.tokens[Math.min(this.at + ahead, this.tokens.length - 1)]!; }
  is(text: string, ahead = 0): boolean { const token = this.peek(ahead); return token.text === text && token.kind !== 'text'; }
  isWord(ahead = 0): boolean { return this.peek(ahead).kind === 'word'; }
  next(): Token { const token = this.peek(); if (token.kind !== 'end') this.at += 1; return token; }
  take(text: string): boolean { if (!this.is(text)) return false; this.at += 1; return true; }

  /** From an opening bracket to what follows the closing one. */
  skipBrackets(): void {
    const closing: string[] = [];
    do {
      const { text, kind } = this.next();
      if (kind === 'end') return;
      if (kind !== 'sign') continue;
      if (OPENING[text] !== undefined) closing.push(OPENING[text]);
      else if (text === closing.at(-1)) closing.pop();
      // One is missing. What stands further out goes on from here.
      else if (text === '}' && closing.includes('}')) while (closing.pop() !== '}');
    } while (closing.length > 0);
  }

  /** `<int, Map<String, int>>`, if that is what is here. */
  skipTypes(): boolean {
    const from = this.at;
    if (!this.take('<')) return false;
    do {
      while (this.is('@')) this.annotation();
      if (!this.skipType()) { this.at = from; return false; }
      if (this.take('extends') && !this.skipType()) { this.at = from; return false; }
    } while (this.take(','));
    if (this.take('>')) return true;
    this.at = from;
    return false;
  }

  /** A type, if one is here. */
  skipType(): boolean {
    const from = this.at;
    if (this.is('(')) {
      // A record, or the start of parameters.
      this.skipBrackets();
    } else if (this.isWord()) {
      // `Function(int)` gives anything.
      if (!(this.is('Function') && (this.is('(', 1) || this.is('<', 1)))) this.at += 1;
      if (this.is('.') && this.isWord(1)) this.at += 2;
      this.skipTypes();
    } else return false;
    this.take('?');
    while (this.is('Function') && (this.is('(', 1) || this.is('<', 1))) {
      this.at += 1;
      this.skipTypes();
      this.skipBrackets();
      this.take('?');
    }
    return this.at > from;
  }

  /** The type from the token `from` up to here. */
  text(from: number): string { return from >= this.at ? '' : this.source.slice(this.tokens[from]!.at, this.tokens[this.at - 1]!.end).replace(/\s+/g, ' '); }

  /** Skips a value, up to the `,`, `;` or closing bracket after it. */
  skipValue(): void {
    for (;;) {
      const token = this.peek();
      if (token.kind === 'end') return;
      if (token.kind === 'sign') {
        if (OPENING[token.text] !== undefined) { this.skipBrackets(); continue; }
        if (',;)]}'.includes(token.text)) return;
        if (token.text === '<' && this.skipTypes()) continue;
      }
      this.at += 1;
    }
  }

  annotation(): Annotation {
    const start = this.next().at;
    const from = this.at;
    if (this.isWord()) this.at += 1;
    while (this.is('.') && this.isWord(1)) this.at += 2;
    const name = this.text(from);
    this.skipTypes();
    const open = this.at;
    // Otherwise a record is what follows: `@expose (int, int) size`.
    if (this.is('(') && this.peek().at === this.tokens[this.at - 1]!.end) this.skipBrackets();
    return { name, at: start, end: this.tokens[this.at - 1]!.end, from: open, to: this.at };
  }

  annotations(): Annotation[] {
    const found: Annotation[] = [];
    while (this.is('@') && this.peek().kind === 'sign') found.push(this.annotation());
    return found;
  }

  /** What is written out here, or undefined if it has to be calculated by Dart. */
  value(): DartValue | undefined {
    const from = this.at;
    const value = this.simpleValue();
    if (value !== undefined && (this.is(',') || this.is(';') || this.is(')') || this.is(']') || this.peek().kind === 'end')) return value;
    this.at = from;
    this.skipValue();
    return undefined;
  }

  private simpleValue(): DartValue | undefined {
    this.take('const');
    if (this.take('-')) { const value = this.simpleValue(); return typeof value === 'number' ? -value : undefined; }
    this.skipTypes();
    if (this.take('[')) {
      const values: DartValue[] = [];
      while (!this.is(']')) {
        const value = this.value();
        if (value === undefined) return undefined;
        values.push(value);
        if (!this.take(',')) break;
      }
      return this.take(']') ? values : undefined;
    }
    if (this.is('.') && this.isWord(1)) { this.at += 1; return this.next().text; }
    const token = this.next();
    if (token.kind === 'number') return Number(token.text.replaceAll('_', ''));
    if (token.kind === 'text') {
      let text = token.value ?? null;
      while (this.peek().kind === 'text') { const more = this.next().value ?? null; text = text === null || more === null ? null : text + more; }
      return text ?? undefined;
    }
    if (token.kind !== 'word') return undefined;
    if (token.text === 'true' || token.text === 'false') return token.text === 'true';
    if (token.text === 'null') return null;
    // A value of an `enum` is its name in the other languages.
    if (this.is('.') && this.isWord(1) && /^[A-Z]/.test(token.text) && !this.is('(', 2)) { this.at += 1; return this.next().text; }
    return this.constants.get(token.text);
  }

  /** The settings of `@Expose(…)`. */
  settings({ from, to, at, end }: Annotation): Record<string, DartValue> {
    const back = this.at;
    const settings: Record<string, DartValue> = {};
    this.at = from + 1;
    while (this.at < to - 1) {
      const name = this.next();
      if (name.kind !== 'word' || !this.take(':')) { this.faults.push({ at, end, message: '@Expose takes settings with their names, such as @Expose(min: 0, max: 10)' }); break; }
      const start = this.peek().at;
      const value = this.value();
      if (value === undefined) this.faults.push({ at: start, end: this.tokens[this.at - 1]!.end, message: 'The editor reads this without running the script, so it has to be written out: a number, a text, true, false, or a list of them' });
      else settings[name.text] = value;
      if (!this.take(',')) break;
    }
    this.at = back;
    return settings;
  }

  parameters(): DartParameter[] {
    const found: DartParameter[] = [];
    if (!this.take('(')) return found;
    let closing = ')';
    while (!this.is(')') && this.peek().kind !== 'end') {
      if (closing === ')' && this.take('[')) closing = ']';
      else if (closing === ')' && this.take('{')) closing = '}';
      this.annotations();
      let isRequired = false;
      while (['required', 'covariant', 'final', 'var', 'const'].some((each) => this.is(each)) && this.isWord(1) || (this.is('required') && this.is('(', 1))) { if (this.is('required')) isRequired = true; this.at += 1; }
      const from = this.at;
      let type = '';
      if (this.skipType()) {
        if (this.isWord()) type = this.text(from);
        else this.at = from;
      }
      let name = this.next().text;
      if (this.take('.')) name = this.next().text;
      this.skipTypes();
      // A function as a parameter, in the old way of writing it.
      if (this.is('(')) { this.skipBrackets(); this.take('?'); type = 'Function'; }
      if (this.take('=') || this.take(':')) this.skipValue();
      found.push({ name, type, isNamed: closing === '}', isOptional: closing !== ')' && !isRequired });
      if (this.take(',')) { if (this.is(closing)) this.at += 1; } else if (!this.take(closing)) { if (!this.is(')')) this.skipValue(); if (this.is(';') || this.is('{') || this.is('}')) return found; this.take(','); }
      if (closing === ')' && this.tokens[this.at - 1]!.text === ')') return found;
      if (closing !== ')' && this.tokens[this.at - 1]!.text === closing) closing = ')';
    }
    this.take(')');
    return found;
  }

  /** After the parameters: the body, or what a constructor begins with. Tells whether there is one. */
  body(): boolean {
    if (this.take(':')) {
      // What a constructor sets first. A `{` after a complete value begins the body.
      while (this.peek().kind !== 'end') {
        const last = this.tokens[this.at - 1]!;
        if (this.is('{') && (last.text === ')' || last.text === ']' || last.text === '}' || last.text === '!' || last.text === '++' || last.text === '--' || last.kind === 'word' || last.kind === 'number' || last.kind === 'text')) break;
        if (this.is(';')) break;
        if (OPENING[this.peek().text] !== undefined && this.peek().kind === 'sign') this.skipBrackets();
        else if (!(this.is('<') && this.skipTypes())) this.at += 1;
      }
    }
    if (this.is('async') || this.is('sync')) { this.at += 1; this.take('*'); }
    if (this.take('native')) { this.rest(); return true; }
    if (this.is('{')) { this.skipBrackets(); return true; }
    if (this.take('=>') || this.take('=')) { this.rest(); return true; }
    this.take(';');
    return false;
  }

  /** Up to the end of a declaration. */
  rest(): void {
    this.skipValue();
    while (this.take(',')) this.skipValue();
    this.take(';');
  }

  isOperator(): boolean { return this.peek(1).kind === 'sign' && !['(', ';', ','].some((each) => this.is(each, 1)) && !(this.is('=', 1)); }

  /** Whether a word such as `static` says something about what follows, and isn't a name itself. */
  isModifier(): boolean {
    if (['=', ';', ',', '<'].some((each) => this.is(each, 1))) return false;
    if (!this.is('(', 1)) return true;
    const from = this.at;
    this.at += 1;
    const isType = this.skipType() && this.isWord() && !['async', 'sync', 'native'].includes(this.peek().text);
    this.at = from;
    return isType;
  }

  members(name: string): { fields: DartField[]; methods: DartMethod[]; needs: DartClass['needs'] } {
    const fields: DartField[] = [];
    const methods: DartMethod[] = [];
    let [needs, hasOwn, unnamed]: [DartClass['needs'], boolean, boolean] = [null, false, false];
    let firstMade: DartClass['needs'] = null;
    if (!this.take('{')) return { fields, methods, needs };
    while (!this.is('}') && this.peek().kind !== 'end') {
      const { docs } = this.peek();
      const before = this.at;
      const notes = this.annotations();
      const about = docs || this.peek().docs;
      const words = new Set<string>();
      while (MEMBER_WORDS.has(this.peek().text) && this.isModifier()) words.add(this.next().text);
      const isStatic = words.has('static');
      // `Orbit(…)`, `Orbit.fast(…)`, `new(…)`, `new fast(…)` and the same with `factory`.
      const isFactory = this.is('factory') && (this.isWord(1) || this.is('(', 1));
      const short = (this.is('new') || isFactory) && (this.is('(', 1) || (this.isWord(1) && this.is('(', 2) && !(isFactory && this.is(name, 1))));
      const start = this.at + (isFactory ? 1 : 0);
      const isLong = this.tokens[start]?.text === name && (this.tokens[start + 1]?.text === '(' || (this.tokens[start + 1]?.text === '.' && this.tokens[start + 3]?.text === '('));
      if (short || isLong || isFactory) {
        hasOwn = true;
        const { at } = this.next();
        if (isLong && isFactory) this.at += 1;
        let own = '';
        while (!this.is('(') && this.peek().kind !== 'end') own = this.next().text;
        const given = this.parameters();
        if (own === '' || own === '.' || own === 'new') { unnamed = true; needs = required(given, at); } else firstMade ??= { name: own, at };
        this.body();
        continue;
      }
      // What a constructor in the head of the class does.
      if (this.is('this') && (this.is(':', 1) || this.is('{', 1) || this.is(';', 1))) { this.at += 1; this.body(); continue; }
      const from = this.at;
      let type = '';
      const isAccessor = (): boolean => (this.is('get') || this.is('set')) && this.isWord(1);
      if (!isAccessor() && !(this.is('operator') && this.isOperator()) && this.skipType()) {
        if (this.isWord()) type = this.text(from);
        else this.at = from;
      }
      const base = { docs: about, type, isStatic };
      if (this.is('operator') && this.isOperator()) {
        while (!this.is('(') && this.peek().kind !== 'end') this.at += 1;
        // The brackets of the call operator look like the parameters.
        this.parameters();
        this.body();
        continue;
      }
      if (isAccessor()) {
        const kind = this.next().text === 'get' ? 'getter' : 'setter';
        const { text, at } = this.next();
        const given = kind === 'setter' ? this.parameters() : [];
        const hasBody = this.body();
        const expose = this.exposed(notes, 'a getter or setter');
        fields.push({ ...base, name: text, at, kind, type: kind === 'setter' ? (given[0]?.type ?? '') : type, isFinal: kind === 'getter', isLate: false, isAbstract: !hasBody && !words.has('external'), hasValue: true, value: undefined, expose });
        continue;
      }
      if (this.isWord() && (this.is('(', 1) || this.is('<', 1))) {
        const { text, at } = this.next();
        const hasTypes = this.skipTypes();
        const parameters = this.parameters();
        const hasBody = this.body();
        this.exposed(notes, 'a method');
        methods.push({ ...base, name: text, at, parameters, hasTypes, isAbstract: !hasBody && !words.has('external') });
        continue;
      }
      if (this.isWord()) {
        const expose = this.exposed(notes, isStatic ? 'static' : null);
        const isFinal = words.has('final') || words.has('const');
        do {
          if (!this.isWord()) break;
          const { text, at } = this.next();
          let value: DartValue | undefined;
          const hasValue = this.take('=');
          if (hasValue) value = this.value();
          if (!isFinal || expose === null) fields.push({ ...base, name: text, at, kind: 'field', isFinal, isLate: words.has('late'), isAbstract: words.has('abstract'), hasValue, value, expose });
          else {
            this.faults.push({ at, end: at + text.length, message: `The scene can't set "${text}", because it is ${words.has('const') ? 'const' : 'final'}. Write it without that word` });
            fields.push({ ...base, name: text, at, kind: 'field', isFinal, isLate: words.has('late'), isAbstract: false, hasValue, value, expose: null });
          }
        } while (this.take(','));
        if (!this.take(';') && !this.is('}')) this.recover();
        continue;
      }
      if (this.at === before || !this.take(';')) this.recover();
    }
    this.take('}');
    return { fields, methods, needs: unnamed || !hasOwn ? needs : firstMade };
  }

  /** Something that isn't right here. Goes on after the next `;` or block. */
  recover(): void {
    while (this.peek().kind !== 'end' && !this.is('}')) {
      if (this.take(';')) return;
      if (this.is('{')) { this.skipBrackets(); return; }
      if (OPENING[this.peek().text] !== undefined && this.peek().kind === 'sign') this.skipBrackets(); else this.at += 1;
    }
  }

  exposed(notes: readonly Annotation[], problem: string | null): Record<string, DartValue> | null {
    const note = notes.find(({ name }) => name === 'expose' || name === 'Expose');
    if (note === undefined) return null;
    if (problem !== null) {
      this.faults.push({ at: note.at, end: note.end, message: `@expose works on fields such as "double speed = 5;". This is ${problem}` });
      return null;
    }
    return note.name === 'Expose' && note.to > note.from ? this.settings(note) : {};
  }
}

function required(parameters: readonly DartParameter[], at: number): DartClass['needs'] {
  const needed = parameters.find(({ isOptional }) => !isOptional);
  return needed === undefined ? null : { name: needed.name, at };
}

export function readDart(source: string): DartScript {
  const reader = new Reader(source);
  const imports: DartImport[] = [];
  const classes: DartClass[] = [];
  const enums: DartEnum[] = [];
  const wrappers: string[] = [];
  const names: string[] = [];
  let head = 0;
  // Constants can stand below the classes that use them.
  for (let at = 0; at < reader.tokens.length; at += 1) {
    if (reader.tokens[at]!.text !== 'const' || reader.tokens[at]!.kind !== 'word') continue;
    reader.at = at + 1;
    const from = reader.at;
    if (reader.skipType() && !reader.isWord()) reader.at = from;
    const name = reader.next();
    if (name.kind !== 'word' || !reader.take('=')) continue;
    const value = reader.value();
    if (value !== undefined) reader.constants.set(name.text, value);
  }
  reader.at = 0;
  while (reader.peek().kind !== 'end') {
    const start = reader.at;
    const { docs } = reader.peek();
    reader.annotations();
    const about = docs || reader.peek().docs;
    const first = reader.peek();
    if (first.text === 'library' && (reader.isWord(1) || reader.is(';', 1))) {
      while (!reader.is(';') && reader.peek().kind !== 'end') reader.at += 1;
      head = reader.next().end;
      continue;
    }
    if (['import', 'export', 'part'].includes(first.text) && (reader.peek(1).kind === 'text' || reader.is('of', 1))) {
      reader.at += 1;
      if (reader.take('of')) head = -1;
      else {
        const { value, at } = reader.next();
        let prefix: string | null = null;
        while (!reader.is(';') && reader.peek().kind !== 'end') { if (reader.take('as')) prefix = reader.next().text; else reader.at += 1; }
        if (typeof value === 'string') imports.push({ uri: value, kind: first.text as DartImport['kind'], prefix, at: at + 1 });
      }
      while (!reader.is(';') && reader.peek().kind !== 'end') reader.at += 1;
      reader.take(';');
      continue;
    }
    let ahead = 0;
    while (CLASS_WORDS.has(reader.peek(ahead).text)) ahead += 1;
    if (reader.is('class', ahead) && reader.isWord(ahead + 1)) {
      const words = new Set(Array.from({ length: ahead }, (_, index) => reader.peek(index).text));
      reader.at += ahead + 1;
      if (reader.is('const') && reader.isWord(1)) reader.at += 1;
      const { text: name, at } = reader.next();
      const hasTypes = reader.skipTypes();
      if (reader.is('.') && reader.isWord(1)) reader.at += 2;
      let needs: DartClass['needs'] = null;
      if (reader.is('(')) needs = required(reader.parameters(), at);
      let [base, baseAt]: [string | null, number] = [null, at];
      const mixins: string[] = [];
      const typeHere = (): string => { const from = reader.at; reader.skipType(); return reader.text(from).replace(/<.*/, ''); };
      if (reader.take('=') || reader.take('extends')) { baseAt = reader.peek().at; base = typeHere(); }
      if (reader.take('with')) do mixins.push(typeHere()); while (reader.take(','));
      if (reader.take('implements')) do typeHere(); while (reader.take(','));
      const members = reader.is('{') ? reader.members(name) : { fields: [], methods: [], needs: null };
      if (reader.tokens[reader.at - 1]!.text !== '}') reader.take(';');
      classes.push({ name, at, docs: about, base, baseAt, mixins, isAbstract: words.has('abstract') || words.has('sealed'), isMixin: false, isBase: words.has('final') || words.has('sealed') || words.has('base'), hasTypes, ...members, needs: needs ?? members.needs });
      continue;
    }
    if (first.text === 'enum' && reader.isWord(1)) {
      reader.at += 1;
      const { text: name, at } = reader.next();
      while (!reader.is('{') && !reader.is(';') && reader.peek().kind !== 'end') reader.at += 1;
      const open = reader.at;
      const values: string[] = [];
      const places: number[] = [];
      if (reader.take('{')) {
        while (!reader.is('}') && !reader.is(';') && reader.peek().kind !== 'end') {
          reader.annotations();
          if (!reader.isWord()) break;
          places.push(reader.peek().at);
          values.push(reader.next().text);
          reader.skipValue();
          if (!reader.take(',')) break;
        }
        reader.at = open;
        reader.skipBrackets();
      }
      enums.push({ name, at, docs: about, values, places });
      continue;
    }
    if (first.text === 'base' && reader.is('mixin', 1)) reader.at += 1;
    if (reader.is('mixin') && reader.isWord(1)) {
      reader.at += 1;
      const { text: name, at } = reader.next();
      const hasTypes = reader.skipTypes();
      while (!reader.is('{') && !reader.is(';') && reader.peek().kind !== 'end') reader.at += 1;
      if (!reader.is('{')) { reader.take(';'); continue; }
      classes.push({ name, at, docs: about, base: null, baseAt: at, mixins: [], isAbstract: true, isMixin: true, isBase: false, hasTypes, ...reader.members(name) });
      continue;
    }
    if (first.text === 'extension' && (reader.isWord(1) || reader.is('<', 1))) {
      if (reader.is('type', 1)) wrappers.push(reader.peek(reader.is('const', 2) ? 3 : 2).text);
      while (!reader.is('{') && !reader.is(';') && reader.peek().kind !== 'end') { if (reader.is('(')) reader.skipBrackets(); else reader.at += 1; }
      if (reader.is('{')) reader.skipBrackets(); else reader.at += 1;
      continue;
    }
    // A function or variable.
    let isNamed = false;
    while (reader.peek().kind !== 'end') {
      const before = reader.tokens[reader.at - 1];
      if (!isNamed && reader.at > start && before!.kind === 'word' && ['(', '=', '=>', ';', '{'].includes(reader.peek().text)) { names.push(before!.text); isNamed = true; }
      if (reader.take(';')) break;
      if (reader.is('{')) { reader.skipBrackets(); break; }
      if (reader.take('=>') || reader.take('=')) { reader.rest(); break; }
      if (reader.is('(')) reader.skipBrackets(); else reader.at += 1;
    }
    if (reader.at === start) reader.at += 1;
  }
  return { imports, head, classes, enums, wrappers, names, faults: reader.faults };
}
