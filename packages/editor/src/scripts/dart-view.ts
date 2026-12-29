/** Writes scripts of the other languages down as Dart sees them: their classes, functions and values, with Dart's types. */
import { type DartLibrary, type ForeignClass, type ForeignScript, relativePath } from '@triangle/scripts/dart';
import ts from 'typescript-js';

interface View {
  readonly program: ts.Program;
  readonly file: ts.SourceFile;
  /** `scripts/enemy.ts`, for a file of the project. */
  readonly pathOf: (file: ts.SourceFile) => string | null;
  /** The other files that this one needs. */
  readonly needs: Set<string>;
}

const RESERVED = new Set('assert await break case catch class const continue default do else enum extends false final finally for if in is new null rethrow return super switch this throw true try var void when while with yield'.split(' '));
const OWN = new Set(['toString', 'hashCode', 'runtimeType', 'noSuchMethod', 'constructor']);
const HOOKS = new Set(['onReady', 'onUpdate', 'onFixedUpdate', 'onDestroy', 'onHotReload', 'onClick', 'onChange', 'onSubmit']);
const isName = (name: string): boolean => /^[A-Za-z$][\w$]*$/.test(name);
const dartName = (name: string): string => (RESERVED.has(name) ? `${name}$` : name);
/** Types that Dart code uses everywhere, so a script that gives something of the same name would break them. */
const COMMON = new Set('Enum Function Iterable List Map Never Null Object Record Set String Type bool double int num expose override print'.split(' '));
const topName = (name: string): string => (COMMON.has(name) ? `${name}$` : dartName(name));
const quote = (text: string): string => `'${text.replace(/[\\'$]/g, '\\$&')}'`;
const comment = (text: string, indent = ''): string => (text === '' ? '' : `${text.split('\n').map((line) => `${indent}/// ${line}`.trimEnd()).join('\n')}\n`);

/** The name that something is made with, or null for `export default class extends …`. */
const writtenName = (symbol: ts.Symbol): string | null => {
  const own = (symbol.valueDeclaration as { readonly name?: ts.Node } | undefined)?.name;
  const name = symbol.name === 'default' ? (own !== undefined && ts.isIdentifier(own) ? own.text : '') : symbol.name;
  return isName(name) ? name : null;
};
/** A class without a name gets that of its file: `moving-door.ts` becomes `MovingDoor`. */
const nameOfFile = (path: string): string => {
  const name = path.slice(path.lastIndexOf('/') + 1).replace(/\.\w+$/, '').replace(/(?:^|[^A-Za-z\d]+)([A-Za-z\d])/g, (_, letter: string) => letter.toUpperCase());
  return /^[A-Z]/.test(name) ? name : `Script${name}`;
};

/** A class of the project or of Incline, from the instance's symbol. */
interface Resolved { readonly name: string; readonly path: string | null; readonly engine: string | null; readonly dart: { readonly path: string; readonly name: string } | null }

export function dartView(view: View, names: DartLibrary): ForeignScript {
  const { program, file, pathOf, needs } = view;
  const checker = program.getTypeChecker();
  const own = pathOf(file)!;
  const isStrict = own.endsWith('.ts');
  const prefixes = new Map<string, string>();
  const prefixOf = (path: string): string => {
    const known = prefixes.get(path);
    if (known !== undefined) return known;
    const prefix = `script${prefixes.size}`;
    prefixes.set(path, prefix);
    if (!path.endsWith('.dart')) needs.add(path);
    return prefix;
  };

  const fileOf = (symbol: ts.Symbol): ts.SourceFile | undefined => symbol.declarations?.[0]?.getSourceFile();
  const isIncline = (symbol: ts.Symbol): boolean => fileOf(symbol)?.fileName.startsWith('/incline/') === true;
  const baseOf = (symbol: ts.Symbol): ts.Symbol | undefined => checker.getBaseTypes(checker.getDeclaredTypeOfSymbol(symbol) as ts.InterfaceType)[0]?.getSymbol();

  const nameOf = (symbol: ts.Symbol): string => {
    const path = pathOf(fileOf(symbol)!)!;
    return topName(writtenName(symbol) ?? nameOfFile(path));
  };
  const resolved = new Map<ts.Symbol, Resolved | null>();
  function resolve(symbol: ts.Symbol): Resolved | null {
    const known = resolved.get(symbol);
    if (known !== undefined) return known;
    resolved.set(symbol, null);
    const found = ((): Resolved | null => {
      if (!(symbol.flags & ts.SymbolFlags.Class)) return null;
      if (isIncline(symbol)) return { name: symbol.name, path: null, engine: names.nodes.has(symbol.name) ? symbol.name : null, dart: null };
      const source = fileOf(symbol);
      const path = source === undefined ? null : pathOf(source);
      if (path === null) return null;
      const name = nameOf(symbol);
      const base = baseOf(symbol);
      const above = base === undefined ? null : resolve(base);
      if (path.endsWith('.dart')) return { name, path, engine: above?.engine ?? null, dart: { path, name } };
      return { name, path, engine: above?.engine ?? null, dart: above?.dart ?? null };
    })();
    resolved.set(symbol, found);
    return found;
  }

  /** How Dart calls a class, or null if it can't. */
  function named(symbol: ts.Symbol): string | null {
    const found = resolve(symbol);
    if (found === null) return null;
    if (found.path === null) return names.types.has(found.name) ? found.name : null;
    // A Dart object is of the Dart class, also if its script goes on in another language.
    const { path, name } = found.dart ?? { path: found.path, name: found.name };
    if (!isName(name)) return null;
    return path === own ? name : `${prefixOf(path)}.${name}`;
  }

  /** `isGiven` is for what Dart gives, where any number will do. */
  function typeOf(type: ts.Type, isGiven: boolean, depth = 0): string {
    const { flags } = type;
    if (depth > 4 || flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown | ts.TypeFlags.Never)) return 'dynamic';
    if (flags & (ts.TypeFlags.Void | ts.TypeFlags.Undefined)) return 'void';
    if (flags & ts.TypeFlags.Null) return 'dynamic';
    const alias = type.aliasSymbol;
    if (alias !== undefined && isIncline(alias)) {
      if (alias.name === 'Color') return 'int';
      if (names.enums.has(alias.name) || names.types.has(alias.name)) return alias.name;
    }
    if (flags & ts.TypeFlags.NumberLike) return isGiven ? 'num' : 'double';
    if (flags & ts.TypeFlags.StringLike) return 'String';
    if (flags & ts.TypeFlags.BooleanLike) return 'bool';
    if (type.isUnion()) {
      const isNothing = (each: ts.Type): boolean => (each.flags & (ts.TypeFlags.Null | ts.TypeFlags.Undefined | ts.TypeFlags.Void)) !== 0;
      const some = type.types.filter((each) => !isNothing(each));
      const kinds = new Set(some.map((each) => typeOf(each, isGiven, depth + 1)));
      const [only] = kinds;
      if (kinds.size !== 1 || only === undefined) return 'dynamic';
      // An alias such as `Direction | null` loses its name in the union.
      return some.length < type.types.length ? nullable(only) : only;
    }
    if (flags & ts.TypeFlags.TypeParameter) return typeOf(checker.getBaseConstraintOfType(type) ?? checker.getAnyType(), isGiven, depth + 1);
    if (checker.isTupleType(type) || checker.isArrayType(type)) {
      const items = new Set(checker.getTypeArguments(type as ts.TypeReference).map((each) => typeOf(each, isGiven, depth + 1)));
      const [item] = items;
      return `List<${items.size === 1 && item !== 'void' ? item : 'dynamic'}>`;
    }
    const symbol = type.getSymbol();
    if (symbol === undefined) return 'dynamic';
    const [inner] = checker.getTypeArguments(type as ts.TypeReference);
    if (symbol.name === 'Promise' && inner !== undefined) return `Future<${typeOf(inner, isGiven, depth + 1)}>`;
    if (symbol.name === 'Signal' && isIncline(symbol)) return `Signal<${inner === undefined ? 'dynamic' : typeOf(inner, isGiven, depth + 1)}>`;
    if (isIncline(symbol)) return names.types.has(symbol.name) ? symbol.name : 'dynamic';
    if (symbol.flags & ts.SymbolFlags.Class) return named(symbol) ?? 'dynamic';
    const [signature] = type.getCallSignatures();
    if (signature !== undefined) {
      const parameters = signature.parameters.map((each) => typeOf(checker.getTypeOfSymbolAtLocation(each, file), !isGiven, depth + 1));
      return `${isGiven ? typeOf(signature.getReturnType(), true, depth + 1) : 'dynamic'} Function(${parameters.map((each) => (each === 'void' ? 'dynamic' : each)).join(', ')})`;
    }
    const index = checker.getIndexTypeOfType(type, ts.IndexKind.String);
    if (index !== undefined) return `Map<String, ${typeOf(index, isGiven, depth + 1)}>`;
    if (symbol.flags & (ts.SymbolFlags.TypeLiteral | ts.SymbolFlags.ObjectLiteral | ts.SymbolFlags.Interface) && pathOf(fileOf(symbol)!) !== null) return `Map<String, ${isGiven ? 'Object?' : 'dynamic'}>`;
    return 'dynamic';
  }
  const nullable = (type: string): string => (type === 'dynamic' || type === 'void' || type.endsWith('?') ? type : `${type}?`);
  /** JavaScript and CoffeeScript don't say whether an object can be missing. */
  const given = (type: string): string => (!isStrict && /^[A-Z](?!tring$)|\.[A-Z]/.test(type) && !/^(?:List|Map|Future|Signal)</.test(type) ? nullable(type) : type);
  const docsOf = (symbol: ts.Symbol): string => ts.displayPartsToString(symbol.getDocumentationComment(checker)).trim();

  interface Call { readonly signature: string; readonly values: string; readonly result: string }
  function callOf(signature: ts.Signature): Call {
    const parameters = signature.parameters.map((symbol, index) => {
      const declaration = symbol.valueDeclaration as ts.ParameterDeclaration | undefined;
      const isRest = declaration !== undefined && ts.isParameter(declaration) && declaration.dotDotDotToken !== undefined;
      const type = typeOf(checker.getTypeOfSymbolAtLocation(symbol, declaration ?? file), true);
      return { name: isName(symbol.name) && !symbol.name.startsWith('__') ? dartName(symbol.name) : `value${index}`, type: type === 'void' ? 'dynamic' : type, isRest, isOptional: isRest || (declaration !== undefined && ts.isParameter(declaration) && checker.isOptionalParameter(declaration)) };
    });
    const needed = parameters.filter(({ isOptional }) => !isOptional);
    const others = parameters.filter(({ isOptional }) => isOptional).flatMap((each) => (each.isRest ? ['', '2', '3', '4'].map((more) => ({ ...each, name: each.name + more, type: 'dynamic' })) : [each]));
    const list = [...needed.map(({ name, type }) => `${type} ${name}`), ...(others.length === 0 ? [] : [`[${others.map(({ name, type }) => `${nullable(type)} ${name}`).join(', ')}]`])].join(', ');
    const values = `[${[...needed, ...others].map(({ name }) => name).join(', ')}]`;
    return { signature: list, values: others.length === 0 ? values : `incline$.optional(${needed.length}, ${values})`, result: given(typeOf(signature.getReturnType(), false)) };
  }

  const isHidden = (symbol: ts.Symbol): boolean => !isName(symbol.name) || OWN.has(symbol.name) || symbol.declarations?.some((each) => (ts.getCombinedModifierFlags(each) & ts.ModifierFlags.Private) !== 0) === true;

  /** `calls` says how a member is read, written and called. */
  function membersOf(symbol: ts.Symbol, known: ReadonlySet<string>, calls: { raw: (name: string) => string; read: (name: string) => string; write: (name: string) => string; run: (name: string, values: string) => string }): string {
    let code = '';
    for (const member of symbol.members?.values() ?? []) {
      const { name } = member;
      if (isHidden(member) || known.has(name) || HOOKS.has(name)) continue;
      const type = checker.getTypeOfSymbolAtLocation(member, member.valueDeclaration ?? file);
      const about = comment(docsOf(member), '  ');
      const [signature] = type.getCallSignatures();
      const as = dartName(name);
      if (member.flags & ts.SymbolFlags.Method && signature !== undefined) {
        const { signature: list, values, result } = callOf(signature);
        code += `${about}  ${result} ${as}(${list}) => ${calls.run(quote(name), values)};\n`;
        continue;
      }
      if (!(member.flags & (ts.SymbolFlags.Property | ts.SymbolFlags.Accessor))) continue;
      const own = given(typeOf(type, false));
      const kind = own === 'void' ? 'dynamic' : own;
      const isReadonly = (member.flags & ts.SymbolFlags.Accessor) !== 0 ? !(member.flags & ts.SymbolFlags.SetAccessor) : member.declarations?.some((each) => (ts.getCombinedModifierFlags(each) & ts.ModifierFlags.Readonly) !== 0) === true;
      if (kind.startsWith('Signal<')) { code += `${about}  ${kind.replace(/\?$/, '')} get ${as} => Signal.of(${calls.raw(quote(name))});\n`; continue; }
      code += `${about}  ${kind} get ${as} => ${calls.read(quote(name))};\n`;
      if (!isReadonly) code += `  set ${as}(${given(typeOf(type, true)).replace(/^void$/, 'dynamic')} value) => ${calls.write(quote(name))};\n`;
    }
    return code;
  }

  const classes: ForeignClass[] = [];
  const known: string[] = [];
  let code = '';
  const done = new Set<string>();

  function describeClass(symbol: ts.Symbol, exported: string | null): void {
    const found = resolve(symbol);
    if (found === null || done.has(found.name) || !isName(found.name)) return;
    done.add(found.name);
    const { name, engine, dart } = found;
    if (exported !== null || engine !== null) classes.push({ name, exported: exported ?? '', engine, isFromDart: dart !== null });
    const about = comment(docsOf(symbol));
    if (dart !== null) { code += `${about}typedef ${name} = ${prefixOf(dart.path)}.${dart.name};\n\n`; return; }
    if (engine === null) {
      const [signature] = checker.getSignaturesOfType(checker.getTypeOfSymbolAtLocation(symbol, file), ts.SignatureKind.Construct);
      const { signature: list, values } = signature === undefined ? { signature: '', values: '[]' } : callOf(signature);
      const make = exported === null ? '' : `  factory ${name}(${list}) => ${name}._(_module.make(${quote(exported)}, ${values}));\n`;
      const all = new Map(checker.getPropertiesOfType(checker.getDeclaredTypeOfSymbol(symbol)).map((each) => [each.escapedName, each]));
      const members = membersOf({ members: all } as unknown as ts.Symbol, new Set(), { raw: (each) => `incline$.raw(_, ${each})`, read: (each) => `incline$.read(_, ${each})`, write: (each) => `incline$.write(_, ${each}, value)`, run: (each, given) => `incline$.run(_, ${each}, ${given})` });
      code += `${about}extension type ${name}._(js$.JSObject _) implements js$.JSObject {\n${make}${members}}\n\n`;
      return;
    }
    const base = baseOf(symbol)!;
    const above = resolve(base)!;
    if (above.path === own) describeClass(base, exportOf(base));
    const members = membersOf(symbol, names.nodes.get(engine) ?? new Set(), { raw: (each) => `incline$.raw(js, ${each})`, read: (each) => `incline$.above(this, ${each})`, write: (each) => `incline$.write(js, ${each}, value)`, run: (each, given) => `incline$.callAbove(this, ${each}, ${given})` });
    code += `${about}class ${name} extends ${named(base) ?? engine} {\n  ${name}([super.name]);\n${members}}\n\n`;
    known.push(`  incline$.known(${quote(`${own}#${name}`)}, () => ${name}(), () => ${exported === null ? 'null' : `_module.type(${quote(exported)})`});\n`);
  }

  const module = checker.getSymbolAtLocation(file);
  const exports = module === undefined ? [] : checker.getExportsOfModule(module).map((symbol) => ({ exported: symbol.name, symbol: symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol }));
  const exportOf = (symbol: ts.Symbol): string | null => exports.find((each) => each.symbol === symbol)?.exported ?? null;
  const elsewhere: string[] = [];
  for (const { exported, symbol } of exports) {
    const from = fileOf(symbol);
    const path = from === undefined ? null : pathOf(from);
    if (symbol.flags & ts.SymbolFlags.Class) {
      if (path === own) describeClass(symbol, exported);
      else if (path !== null) { elsewhere.push(`export ${quote(relativePath(own, path))} show ${nameOf(symbol)};\n`); if (!path.endsWith('.dart')) needs.add(path); }
      continue;
    }
    if (!(symbol.flags & (ts.SymbolFlags.Function | ts.SymbolFlags.Variable | ts.SymbolFlags.Property | ts.SymbolFlags.ExportValue))) continue;
    const plain = exported === 'default' ? (writtenName(symbol) ?? nameOfFile(own).replace(/^./, (letter) => letter.toLowerCase())) : exported;
    if (!isName(plain) || done.has(topName(plain))) continue;
    done.add(topName(plain));
    const type = checker.getTypeOfSymbolAtLocation(symbol, symbol.valueDeclaration ?? file);
    const about = comment(docsOf(symbol));
    const [signature] = type.getCallSignatures();
    if (signature !== undefined) {
      const { signature: list, values, result } = callOf(signature);
      code += `${about}${result} ${topName(plain)}(${list}) => _module.call(${quote(exported)}, ${values});\n\n`;
    } else code += `${about}${given(typeOf(type, false)).replace(/^void$/, 'dynamic')} get ${topName(plain)} => _module.read(${quote(exported)});\n\n`;
  }

  const imports = [...prefixes].map(([path, prefix]) => `import ${quote(relativePath(own, path))} as ${prefix};\n`).join('');
  return {
    classes,
    code: `// ignore_for_file: unused_import, unused_element, camel_case_types, non_constant_identifier_names\nimport 'dart:js_interop' as js$;\nimport 'package:incline/incline.dart';\nimport 'package:incline/src/bridge.dart' as incline$;\n${imports}${elsewhere.join('')}\nconst _module = incline$.Module(${quote(own)});\n\n${code}void incline$register() {\n${known.join('')}}\n`,
  };
}
