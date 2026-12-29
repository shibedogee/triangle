/** Writes scripts in Dart down as TypeScript sees them, for the script editor. */
import { relativePath } from '../paths.ts';
import type { DartScripts } from './program.ts';
import type { DartField, DartMember, DartMethod } from './read.ts';

export interface Declared {
  readonly code: string;
  /** Which names stand for which in the script. */
  readonly places: readonly { readonly from: number; readonly to: number; readonly at: number }[];
}

const PLAIN: Readonly<Record<string, string>> = {
  double: 'number', int: 'number', num: 'number', String: 'string', bool: 'boolean', void: 'void', dynamic: 'any', Object: 'any', Null: 'null', Uint8List: 'Uint8Array',
};

/** Splits at the commas that are in no brackets. */
function split(text: string): string[] {
  const parts: string[] = [];
  let [depth, from] = [0, 0];
  for (let at = 0; at <= text.length; at += 1) {
    if (at === text.length || (text[at] === ',' && depth === 0)) { if (text.slice(from, at).trim() !== '') parts.push(text.slice(from, at).trim()); from = at + 1; } else if ('<([{'.includes(text[at]!)) depth += 1;
    else if ('>)]}'.includes(text[at]!)) depth -= 1;
  }
  return parts;
}

export function declarationsOf(scripts: DartScripts, path: string): Declared {
  const library = scripts.get(path);
  if (library === undefined) return { code: 'export {};\n', places: [] };
  let code = '';
  const places: { from: number; to: number; at: number }[] = [];
  const own = new Set([...library.classes, ...library.enums].map(({ name }) => name));

  /** Where a class or enum of another file is, as a type. */
  const elsewhere = (name: string): string | null => {
    const last = name.split('.').at(-1)!;
    const found = scripts.placeOf(library, name);
    return found === null ? null : `import('./${relativePath(path, found.path)}').${found.exported ?? last}`;
  };
  const typeOf = (text: string): string => {
    const type = text.trim();
    if (type === '') return 'any';
    if (type.endsWith('?')) { const some = typeOf(type.slice(0, -1)); return some === 'any' ? some : `${/=>/.test(some) ? `(${some})` : some} | null`; }
    const call = /^(.*?)\s*\bFunction\s*(?:<.*>)?\((.*)\)$/s.exec(type);
    if (call !== null) {
      const parameters = split(call[2]!.replace(/[[\]]/g, '')).filter((each) => !each.startsWith('{')).map((each, index) => {
        const [, kind = each, name] = /^(.*[\s>?)])(\w+)$/.exec(each) ?? [];
        return `${name ?? `value${index}`}: ${typeOf(kind)}`;
      });
      return `(${parameters.join(', ')}) => ${typeOf(call[1]!)}`;
    }
    const [, name, inner = ''] = /^([\w$.]+)(?:<(.*)>)?$/s.exec(type) ?? [];
    if (name === undefined) return 'any';
    if (Object.hasOwn(PLAIN, name)) return PLAIN[name]!;
    const parts = split(inner);
    if (['List', 'Iterable', 'Set'].includes(name)) return `Array<${typeOf(parts[0] ?? 'dynamic')}>`;
    if (name === 'Map') return `Record<string, ${typeOf(parts[1] ?? 'dynamic')}>`;
    if (name === 'Future') return `Promise<${typeOf(parts[0] ?? 'dynamic')}>`;
    if (name === 'Signal') return `Signal<${typeOf(parts[0] ?? 'dynamic')}>`;
    if (own.has(name) && (scripts.isNode(library, name) || library.enums.some((each) => each.name === name))) return name;
    return elsewhere(name) ?? (scripts.library.nodes.has(name) || SHARED.has(name) ? name : 'any');
  };
  const typeOfField = ({ type, value, kind }: DartField): string => {
    if (type !== '' || kind !== 'field') return typeOf(type);
    return typeof value === 'number' || typeof value === 'string' || typeof value === 'boolean' ? typeof value : 'any';
  };
  const about = (docs: string, indent: string): void => {
    if (docs !== '') code += `${indent}/**\n${docs.replaceAll('*/', '* /').split('\n').map((line) => `${indent} * ${line}`.trimEnd()).join('\n')}\n${indent} */\n`;
  };
  const name = ({ name: text, at }: { readonly name: string; readonly at: number }): void => { places.push({ from: code.length, to: code.length + text.length, at }); code += text; };
  const isShown = ({ name: text, isStatic }: DartMember): boolean => !isStatic && !text.startsWith('_');

  const script = scripts.scriptIn(library);
  const nodes = scripts.nodesIn(library).filter(({ it }) => !it.name.startsWith('_') && !it.hasTypes);
  const bases = nodes.map(({ base }, index) => {
    if (base.kind === 'engine') return base.name;
    if (base.kind === 'dart' && base.of.library === library) return base.of.it.name;
    const [from, exported] = base.kind === 'dart' ? [base.of.library.path, base.of.it.name] : [base.path, base.script.exported];
    code += `import { ${exported} as Base${index} } from './${relativePath(path, from)}';\n`;
    return `Base${index}`;
  });
  nodes.forEach(({ it, fields, methods }, index) => {
    about(it.docs, '');
    code += `export ${it.isAbstract ? 'abstract ' : ''}class `;
    name(it);
    code += ` extends ${bases[index]!} {\n`;
    const done = new Set<string>();
    for (const field of fields.filter(isShown)) {
      if (done.has(field.name)) continue;
      done.add(field.name);
      const both = fields.filter((each) => each.name === field.name);
      const canWrite = both.some(({ kind, isFinal }) => kind === 'setter' || (kind === 'field' && !isFinal));
      about(field.docs || both.find(({ docs }) => docs !== '')?.docs || '', '  ');
      code += `  ${canWrite ? '' : 'readonly '}`;
      name(field);
      code += `: ${typeOfField(both.find(({ kind }) => kind !== 'setter') ?? field)};\n`;
    }
    for (const method of methods.filter(isShown)) {
      if (done.has(method.name)) continue;
      done.add(method.name);
      about(method.docs, '  ');
      code += `  ${method.isAbstract ? 'abstract ' : ''}`;
      name(method);
      code += `(${parametersOf(method)}): ${typeOf(method.type)};\n`;
    }
    code += '}\n';
  });
  for (const each of library.enums) {
    if (each.name.startsWith('_')) continue;
    about(each.docs, '');
    code += 'export const ';
    name(each);
    code += ': { ';
    each.values.forEach((value, index) => { code += 'readonly '; name({ name: value, at: each.places[index]! }); code += `: '${value}'; `; });
    code += `};\nexport type ${each.name} = ${each.values.map((value) => `'${value}'`).join(' | ') || 'never'};\n`;
  }
  if (script !== undefined && !script.it.hasTypes) code += `export { ${script.it.name} as default };\n`;
  return { code: `${code}export {};\n`, places };

  function parametersOf({ parameters }: DartMethod): string {
    return parameters.filter(({ isNamed }) => !isNamed).map(({ name: text, type, isOptional }) => `${text}${isOptional ? '?' : ''}: ${typeOf(type)}`).join(', ');
  }
}

/** Types that have the same name and meaning in both. */
const SHARED = new Set(['Vec2', 'LivePoint', 'Rect', 'Scene', 'Sprite', 'Text', 'Drawing', 'Animator', 'Timeline', 'Body', 'Mover', 'Camera', 'AudioPlayer', 'Particles', 'Trail', 'Tilemap', 'Light', 'Path', 'Follower', 'Agent', 'Timer', 'Tween', 'Voice', 'Song', 'Texture', 'Contact', 'Hit', 'RayHit', 'Pointer']);
