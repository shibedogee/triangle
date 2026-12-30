/**
 * Writes `dart/lib/incline.dart`, Incline for Dart, out of the definitions in `types`: `npm run dart -w incline`
 *
 * What has no counterpart in Dart is written by hand in `dart/by-hand.dart`, one piece for each member or type.
 */
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import ts from 'typescript-js';

const here = (path: string): string => fileURLToPath(new URL(path, import.meta.url));
const S = ts.SyntaxKind;

/** How a type of Incline is written in Dart, and what is done with a value on its way. */
interface Kind {
  /** What scripts get. */
  readonly out: string;
  /** What scripts may give, which can be more. */
  readonly in: string;
  /** What it is for the engine. */
  readonly js: string;
  /** The same as something that a list of the engine can hold. */
  readonly boxed: string;
  /** Null if nothing has to be done. */
  readonly from: ((js: string) => string) | null;
  readonly to: ((dart: string) => string) | null;
  readonly unbox: ((js: string) => string) | null;
  readonly box: ((dart: string) => string) | null;
  /** What it is when it is there, if it can be null. */
  readonly some?: Kind;
}

const same = (type: string, given = type): Kind => ({ out: type, in: given, js: type, boxed: type, from: null, to: null, unbox: null, box: null });
const simple = (type: string, given: string, boxed: string, unbox: string): Kind => ({ out: type, in: given, js: type, boxed, from: null, to: null, unbox: (js) => `${js}.${unbox}`, box: (dart) => `${dart}.toJS` });
const changed = (type: string, given: string, js: string, from: (js: string) => string, to: (dart: string) => string): Kind => ({ out: type, in: given, js, boxed: js, from, to, unbox: from, box: to });

const DOUBLE = simple('double', 'num', 'JSNumber', 'toDartDouble');
const INT = simple('int', 'int', 'JSNumber', 'toDartInt');
const TEXT = simple('String', 'String', 'JSString', 'toDart');
const BOOL = simple('bool', 'bool', 'JSBoolean', 'toDart');
const VOID: Kind = same('void');
const ANY: Kind = { ...changed('dynamic', 'Object?', 'JSAny?', (js) => `fromAny(${js})`, (dart) => `toAny(${dart})`) };
const isNullable = (kind: Kind): boolean => kind === ANY || kind.some !== undefined;

const listOf = (item: Kind): Kind => ({
  ...changed(`List<${item.out}>`, `List<${item.in}>`, `JSArray<${item.boxed}>`,
    (js) => (item.unbox === null ? `${js}.toDart` : `[for (final each in ${js}.toDart) ${item.unbox('each')}]`),
    (dart) => (item.box === null ? `${dart}.toJS` : `[for (final each in ${dart}) ${item.box('each')}].toJS`)),
});

/** The numbers that are always whole. Everything else is a `double`. */
const WHOLE = new Set(`AnimationEvent.frame Animator.frame Bus.maxVoices Tempo.beatsPerBar TempoChange.beatsPerBar Song.onBar(bar) GameStats.drawCalls GameStats.sprites GameStats.bodies GameStats.contacts GameStats.voices
Pointer.id Pointer.button Gamepad.index Gamepad.axis(index) Gamepad.down(button) Gamepad.pressed(button) Gamepad.value(button) Texture.width Texture.height PixelSource.width PixelSource.height TextDef.visibleLetters Text.visibleLetters Text.letterCount
Graphics.createCameraTexture(width) Graphics.createCameraTexture(height) CameraTextureDef.width CameraTextureDef.height ParticlesDef.burst ParticlesDef.max Particles.count Particles.burst(count) Contact.shape Contact.otherShape RayHit.shape
Cell.column Cell.row Tile.id TilePlacement.turns Tilemap.get(column) Tilemap.get(row) Tilemap.set(column) Tilemap.set(row) Tilemap.set(tile) Tilemap.fill(tile) Tilemap.centerOf(column) Tilemap.centerOf(row) Tilemap.neighbors(column) Tilemap.neighbors(row)
Tilemap.forEach(column) Tilemap.forEach(row) Tilemap.onChange(column) Tilemap.onChange(row) Time.frame NavMap.changes RouteMap.changes BakedMesh.polygons UiSettings.columns UiSettings.maxLength Grid.columns TextInput.maxLength
SceneNode.z NodeDef.z Layer.z RandomSource.int RandomSource.int(min) RandomSource.int(max) NoiseOptions.octaves NodePoolOptions.size NodePoolOptions.max NodePool.used NodePool.free`.split(/\s+/));

/** Lists of words without a name of their own in `types`, by where they are. */
const NAMED: Readonly<Record<string, string>> = {
  'MusicOptions.when': 'MusicStart', 'ParallaxDef.repeat': 'ParallaxRepeat', 'Parallax.repeat': 'ParallaxRepeat', 'Layer.sortBy': 'SortBy', 'Graphics.backend': 'GraphicsBackend',
  'Pointer.kind': 'PointerKind', 'NoiseOptions.kind': 'NoiseKind', 'ParticlesDef.space': 'ParticleSpace', 'TilemapDef.shape': 'TileShape', 'Tilemap.shape': 'TileShape', 'Display.orientation': 'ScreenOrientation',
  'Transition.kind': 'TransitionKind', 'Shape.kind': 'ShapeKind', 'Joint.kind': 'JointKind', 'ExposeOptions.type': 'ExposeType',
  // Objects without a name.
  'PlayOptions.vary': 'Vary', 'TextDef.outline': 'TextOutlineDef', 'Text.outline': 'TextOutline', 'JointDef.motor': 'Motor', 'BodyJointDef.motor': 'Motor',
};

/** What `types` calls by a name of its own, and Dart by another. */
const TYPES: Readonly<Record<string, Kind>> = {
  Color: INT, Point: same('Vec2'), Ease: same('Ease'), EaseName: same('Ease'),
  Ramp: changed('List<double>', 'List<num>', 'JSAny', (js) => `fromRamp(${js})`, (dart) => `toNumbers(${dart})`),
  Spread: changed('(double, double)', '(num, num)', 'JSAny', (js) => `fromSpread(${js})`, (dart) => `toPair(${dart})`),
  Unsubscribe: changed('void Function()', 'void Function()', 'JSFunction', (js) => `callable(${js})`, (dart) => `${dart}.toJS`),
  Uint8Array: changed('Uint8List', 'Uint8List', 'JSUint8Array', (js) => `${js}.toDart`, (dart) => `${dart}.toJS`),
  Date: changed('DateTime', 'DateTime', 'JSObject', (js) => `fromDate(${js})`, (dart) => `toDate(${dart})`),
  PointId: changed('Object', 'Object', 'JSAny', (js) => `fromAny(${js}) as Object`, (dart) => `toAny(${dart})!`), ShapeGeometry: same('ShapeDef'), TimelineValue: ANY, ShaderValue: ANY, PathPoint: same('PathPoint'), Binding: same('Binding'), BindingDef: same('Binding'), TweenStep: same('TweenStep'),
  PixelSource: same('PixelSource'),
};

/** Unions of kinds that take anything here. What fits is in the comment. */
const LOOSE = new Set(['SpriteDef.frame', 'Sprite.frame', 'PointerAreaDef.area', 'PlayOptions.at', 'PlayOptions.region', 'MusicOptions.region', 'SongOptions.region', 'Voice.goTo(region)', 'Song.goTo(region)', 'UiElement.background', 'UiSettings.background', 'NodeDef.text', 'AnimationDef.frames', 'Audio.playSynced(tracks)', 'LoadSceneOptions.transition', 'Scene.spawn(what)', 'NodePool.constructor(what)', 'Scene.preload(what)', 'Tile.properties', 'Device.saveFile(data)']);
/** One of something or a list of them. Dart takes the list. */
const LISTS = new Set(['TrailDef.color', 'Trail.color', 'ParticlesDef.color', 'Particles.color', 'ParticlesDef.texture', 'Assets.load(paths)', 'Assets.release(paths)']);
/** The last thing given to a call, whose settings become named arguments. */
const SETTINGS = new Set(['options', 'settings', 'style', 'filter', 'def', 'placement', 'animation']);
/** What the engine calls in a script. */
const HOOKS = new Set(['onReady', 'onUpdate', 'onFixedUpdate', 'onDestroy', 'onHotReload', 'onClick', 'onChange', 'onSubmit']);
const RENAMED: Readonly<Record<string, string>> = { 'RandomSource.int': 'whole', 'Debug.assert': 'check' };
/** Types that aren't there in Dart, or only written by hand. */
const LEFT_OUT = new Set(['ProjectNames', 'ProjectNodes', 'Components', 'ComponentDefs', 'NodeFilter', 'GameEvents', 'GameState', 'JointBase', 'BodyJointBase', 'Drawn', 'NumberKey', 'ExposeOptions', 'AxisBindings', 'RegionEvent']);

const dir = here('types/');
const files = readdirSync(dir).map((name) => dir + name);
const program = ts.createProgram(files, { strict: true, target: ts.ScriptTarget.ES2022, lib: ['lib.es2022.d.ts', 'lib.dom.d.ts'] });
const checker = program.getTypeChecker();

// What is written by hand: "//# Owner.member" begins a piece.
const byHand = new Map<string, string>();
const handUsed = new Set<string>();
for (const piece of readFileSync(here('dart/by-hand.dart'), 'utf8').split(/^\/\/# (?!STATICS)/m).slice(1)) {
  const end = piece.indexOf('\n');
  for (const name of piece.slice(0, end).trim().split(' ')) byHand.set(name, piece.slice(end + 1).trimEnd());
}
const hand = (name: string): string | undefined => { const text = byHand.get(name); if (text !== undefined) handUsed.add(name); return text; };

type Declared = ts.InterfaceDeclaration | ts.ClassDeclaration | ts.TypeAliasDeclaration | ts.VariableDeclaration;
const declared = new Map<string, Declared>();
const order: { readonly file: string; readonly names: string[] }[] = [];
for (const [, file] of readFileSync(here('types/index.d.ts'), 'utf8').matchAll(/from '\.\/(\w+)\.js'/g)) {
  const names: string[] = [];
  order.push({ file: file!, names });
  for (const node of program.getSourceFile(`${dir}${file}.d.ts`)!.statements) {
    const list: Declared[] = ts.isVariableStatement(node) ? [...node.declarationList.declarations] : ts.isInterfaceDeclaration(node) || ts.isClassDeclaration(node) || ts.isTypeAliasDeclaration(node) ? [node] : [];
    for (const each of list) {
      const { text } = each.name as ts.Identifier;
      // `Vec2` is a type and calculations with it.
      const key = ts.isVariableDeclaration(each) && (declared.has(text) || text === 'Rect') ? `${text}.` : text;
      declared.set(key, each);
      names.push(key);
    }
  }
}
const isClass = (name: string): boolean => { const node = declared.get(name); return node !== undefined && ts.isClassDeclaration(node); };
const baseOf = (name: string): string | null => { const node = declared.get(name); return node !== undefined && ts.isClassDeclaration(node) ? ((node.heritageClauses?.find(({ token }) => token === S.ExtendsKeyword)?.types[0]!.expression as ts.Identifier | undefined)?.text ?? null) : null; };
/** The classes of everything in a scene. They are real classes in Dart too, so that scripts can extend them. */
const isNode = (name: string): boolean => name === 'SceneNode' || (isClass(name) && baseOf(name) !== null && isNode(baseOf(name)!));

const defs = new Map<string, string>();
for (const each of (declared.get('ComponentDefs') as ts.InterfaceDeclaration).members) defs.set((each as ts.PropertySignature).type!.getText(), (each.name as ts.Identifier).text);

const enums = new Map<string, { readonly values: readonly string[]; readonly docs: string }>();
/** Objects that scripts give back to the engine and never make. */
const ENGINES = new Set(['Scene', 'Tilemap', 'RouteMap', 'PhysicsWorld', 'BakedMesh']);
/** Types that scripts make, so they need a constructor. */
const made = new Set<string>();
/** Objects without a name in `types`, which have one in Dart. */
const nameless = new Map<string, readonly ts.Symbol[]>();

const literalsOf = (node: ts.TypeNode): string[] | null => {
  const type = checker.getTypeFromTypeNode(node);
  const parts = (type.isUnion() ? type.types : [type]).filter(({ flags }) => (flags & (ts.TypeFlags.Undefined | ts.TypeFlags.Null)) === 0);
  return parts.length > 1 && parts.every((each) => each.isStringLiteral()) ? parts.map((each) => (each as ts.StringLiteralType).value) : null;
};

function enumOf(name: string, values: readonly string[], docs: string): Kind {
  if (!enums.has(name)) enums.set(name, { values, docs });
  return { out: name, in: name, js: 'String', boxed: 'JSString', from: (js) => `${name}.values.byName(${js})`, to: (dart) => `${dart}.name`, unbox: (js) => `${name}.values.byName(${js}.toDart)`, box: (dart) => `${dart}.name.toJS` };
}

const optional = (kind: Kind): Kind => {
  if (isNullable(kind) || kind === VOID) return kind;
  // Only what can't change on the way is known to be there after a comparison.
  const some = (change: Kind['from']): Kind['from'] => (change === null ? null : (value) => (/^[a-z]\w*$/.test(value) && value !== 'value' ? `${value} == null ? null : ${change(value)}` : `switch (${value}) { null => null, final it => ${change('it')} }`));
  return { out: `${kind.out}?`, in: `${kind.in}?`, js: `${kind.js}?`, boxed: `${kind.boxed}?`, from: some(kind.from), to: some(kind.to), unbox: some(kind.unbox), box: some(kind.box), some: kind };
};

/** `at` is where the type stands, such as `Bus.volume` or `Camera.toWorld(screenX)`. */
function kindOf(node: ts.TypeNode | undefined, at: string, isGiven: boolean): Kind {
  if (node === undefined) return VOID;
  if (LOOSE.has(at)) {
    // Settings that can stand there need a way to make them.
    const find = (each: ts.Node): void => {
      if (ts.isTypeReferenceNode(each) && isGiven && isOnlySettings(each.typeName.getText()) && declared.has(each.typeName.getText())) made.add(each.typeName.getText());
      ts.forEachChild(each, find);
    };
    find(node);
    return ts.isArrayTypeNode(node) || ts.isTypeOperatorNode(node) ? listOf({ ...ANY, out: 'dynamic', in: 'Object' , box: (dart) => `toAny(${dart})` }) : ANY;
  }
  if (/\.loop$/.test(at) && /pingPong/.test(node.getText())) return changed('LoopMode', 'LoopMode', 'JSAny', (js) => `LoopMode.of(${js})`, (dart) => `${dart}.js`);
  switch (node.kind) {
    case S.NumberKeyword: return WHOLE.has(at) ? INT : DOUBLE;
    case S.StringKeyword: return TEXT;
    case S.BooleanKeyword: return BOOL;
    case S.VoidKeyword: return VOID;
    case S.AnyKeyword: case S.UnknownKeyword: return ANY;
    case S.ObjectKeyword: return changed('Object', 'Object', 'JSObject', (js) => js, (dart) => `toAny(${dart}) as JSObject`);
    case S.ThisType: return same(at.split('.')[0]!);
    case S.ParenthesizedType: return kindOf((node as ts.ParenthesizedTypeNode).type, at, isGiven);
    case S.TypeOperator: return kindOf((node as ts.TypeOperatorNode).type, at, isGiven);
    case S.ArrayType: return listOf(kindOf((node as ts.ArrayTypeNode).elementType, at, isGiven));
    case S.TupleType: return changed('(double, double)', '(num, num)', 'JSArray<JSNumber>', (js) => `fromPair(${js})`, (dart) => `toPair(${dart})`);
    case S.FunctionType: return functionOf(node as ts.FunctionTypeNode, at);
    case S.TypeLiteral: {
      const name = NAMED[at];
      if (name === undefined) throw new Error(`${at}: an object without a name`);
      nameless.set(name, checker.getPropertiesOfType(checker.getTypeFromTypeNode(node)));
      if (isGiven) made.add(name);
      return same(name);
    }
    case S.IndexedAccessType: case S.LiteralType: {
      const words = literalsOf(node);
      if (words !== null && NAMED[at] !== undefined) return enumOf(NAMED[at], words, '');
      throw new Error(`${at}: ${node.getText()}`);
    }
    case S.UnionType: {
      const { types } = node as ts.UnionTypeNode;
      const parts = types.filter((each) => each.kind !== S.UndefinedKeyword && !(ts.isLiteralTypeNode(each) && each.literal.kind === S.NullKeyword));
      const kind = ((): Kind => {
        if (parts.length === 1) return kindOf(parts[0], at, isGiven);
        if (LISTS.has(at)) return changedList(kindOf(parts.find((each) => !ts.isTypeOperatorNode(each)), at, isGiven));
        if (parts.every((each) => ts.isLiteralTypeNode(each) && ts.isNumericLiteral(each.literal))) return INT;
        const words = literalsOf(node);
        if (words !== null && NAMED[at] !== undefined) return enumOf(NAMED[at], words, '');
        if (parts.every((each) => ts.isTypeReferenceNode(each) && kindOf(each, at, isGiven).js === 'String')) return TEXT;
        if (parts.some((each) => each.getText() === 'EaseName')) return same('Ease');
        throw new Error(`${at}: ${node.getText()}`);
      })();
      return parts.length < types.length ? optional(kind) : kind;
    }
    case S.TypeReference: return referenceOf(node as ts.TypeReferenceNode, at, isGiven);
    default: throw new Error(`${at}: ${S[node.kind]} ${node.getText()}`);
  }
}

/** The engine gives one or a list, and takes both. */
const changedList = (item: Kind): Kind => changed(`List<${item.out}>`, `List<${item.in}>`, 'JSAny', (js) => `[for (final each in listed<${item.boxed}>(${js})) ${item.unbox === null ? 'each' : item.unbox('each')}]`, listOf(item).to!);

function referenceOf(node: ts.TypeReferenceNode, at: string, isGiven: boolean): Kind {
  const name = node.typeName.getText();
  const [first, second] = node.typeArguments ?? [];
  if (TYPES[name] !== undefined) return TYPES[name];
  switch (name) {
    case 'Readonly': case 'Partial': return kindOf(first, at, isGiven);
    case 'Promise': {
      const inner = kindOf(first, at, isGiven);
      if (inner === VOID) return changed('Future<void>', 'Future<void>', 'JSPromise', (js) => `${js}.toDart`, (dart) => dart);
      return changed(`Future<${inner.out}>`, `Future<${inner.in}>`, `JSPromise<${inner.boxed}>`, (js) => (inner.unbox === null ? `${js}.toDart` : `${js}.toDart.then((it) => ${inner.unbox('it')})`), (dart) => dart);
    }
    case 'Set': return changed('Set<String>', 'Set<String>', 'JSObject', (js) => `Tags(${js})`, () => '');
    case 'Record': {
      const value = kindOf(second, at, isGiven);
      return value.out === 'dynamic'
        ? changed('Map<String, dynamic>', 'Map<String, Object?>', 'JSObject', (js) => `Values(${js})`, (dart) => `toAny(${dart}) as JSObject`)
        : changed(`Map<String, ${value.out}>`, `Map<String, ${value.in}>`, 'JSObject', () => { throw new Error(at); }, (dart) => `toObject({for (final MapEntry(:key, :value) in ${dart}.entries) key: ${value.box === null ? 'value' : value.box('value')}})`);
    }
    case 'Signal': {
      const value = kindOf(first, at, isGiven);
      return changed(`Signal<${value.out}>`, `Signal<${value.out}>`, 'JSObject', (js) => `Signal<${value.out}>.of(${js})`, (dart) => `${dart}.js`);
    }
    default:
  }
  const target = declared.get(name);
  if (target === undefined) throw new Error(`${at}: ${name}`);
  if (isNode(name)) return changed(name, name, 'JSObject', (js) => `wrap<${name}>(${js})`, (dart) => `${dart}.js`);
  if (defs.has(name)) { made.add(name); return changed(name, name, 'JSObject', (js) => js, (dart) => `${dart}.js`); }
  if (ts.isTypeAliasDeclaration(target)) {
    const words = literalsOf(target.type);
    if (words !== null) return enumOf(name, words, docsOf(target));
    const { type } = target;
    if (checker.getTypeFromTypeNode(type).flags & ts.TypeFlags.StringLike || ['Known', 'Suggested'].some((each) => type.getText().startsWith(each))) return TEXT;
    if (ts.isFunctionTypeNode(type)) return functionOf(type, `${name}`);
  }
  if (isGiven) made.add(name);
  return same(name);
}

function functionOf(node: ts.FunctionTypeNode, at: string): Kind {
  const result = kindOf(node.type, at, false);
  const parameters = node.parameters.map((each) => { const name = each.name.getText(); return { name, kind: kindOf(each.type, `${at.replace(/\(.*/, '')}(${name})`, false) }; });
  const type = `${result === ANY ? 'Object?' : result.out} Function(${parameters.map(({ name, kind }) => `${kind.out} ${name}`).join(', ')})`;
  const isSimple = result.to === null && parameters.every(({ kind }) => kind.from === null);
  return changed(type, type, 'JSFunction', () => { throw new Error(at); }, (dart) => {
    if (isSimple) return `${dart}.toJS`;
    const call = `${dart}(${parameters.map(({ name, kind }) => (kind.from === null ? name : kind.from(name))).join(', ')})`;
    return `((${parameters.map(({ name, kind }) => `${kind.js} ${name}`).join(', ')}) => ${result.to === null ? call : result.to(call)}).toJS`;
  });
}

// Comments

function docsOf(node: ts.Node | undefined): string {
  // A piece with "!" after the name is the comment for Dart.
  const own = (node as { readonly name?: ts.Identifier } | undefined)?.name?.text;
  const parent = node?.parent === undefined ? undefined : ts.isTypeLiteralNode(node.parent) ? node.parent.parent : node.parent;
  const owner = (parent as { readonly name?: ts.Identifier } | undefined)?.name?.text;
  const written = own === undefined ? undefined : hand(`${owner === undefined ? '' : `${owner}.`}${own}!`);
  if (written !== undefined) return written.trim().split('\n').map((line) => line.replace(/^\s*\/\/\/ ?/, '')).join('\n');
  const holder = node !== undefined && ts.isVariableDeclaration(node) ? node.parent.parent : node;
  const { comment } = (holder as { readonly jsDoc?: readonly ts.JSDoc[] } | undefined)?.jsDoc?.at(-1) ?? {};
  return (typeof comment === 'string' ? comment : ts.getTextOfJSDocComment(comment)) ?? '';
}
const comment = (text: string, indent = ''): string => (text.trim() === '' ? '' : `${text.trim().split('\n').map((line) => `${indent}/// ${line}`.trimEnd()).join('\n')}\n`);
/** What differs in Dart inside of comments. */
const inDart = (text: string): string => text.replaceAll(/\bthis\.(?=\w)/g, '').replaceAll('undefined', 'null').replaceAll(/\bnew (?=[A-Z])/g, '');

// Pieces of code

interface Property { readonly name: string; readonly type: ts.TypeNode | undefined; readonly isOptional: boolean; readonly isReadonly: boolean; readonly docs: string; readonly owner: string }

function propertiesOf(symbols: readonly ts.Symbol[], owner: string): Property[] {
  return symbols.flatMap((symbol): Property[] => {
    const node = symbol.declarations?.find((each) => ts.isPropertySignature(each) || ts.isPropertyDeclaration(each) || ts.isGetAccessor(each)) as ts.PropertySignature | undefined;
    if (node === undefined) return [];
    const parent = (node.parent as { readonly name?: ts.Identifier }).name?.text ?? owner;
    const isPartial = (symbol.flags & ts.SymbolFlags.Optional) !== 0;
    return [{ name: symbol.name, type: node.type, isOptional: isPartial, isReadonly: ts.getCombinedModifierFlags(node) === ts.ModifierFlags.Readonly || ts.isGetAccessor(node), docs: docsOf(node), owner: ts.isTypeLiteralNode(node.parent) ? owner : parent }];
  });
}

/** Fills in an object for the engine, without what isn't given. */
function fill(properties: readonly Property[], isPartial = false): { readonly parameters: string; readonly body: string } {
  const parameters: string[] = [];
  const lines: string[] = [];
  for (const { name, type, isOptional, owner } of properties) {
    const given = kindOf(type, `${owner}.${name}`, true);
    const kind = isOptional || isPartial ? (given.some ?? given) : given;
    const put = (value: string): string => `it['${name}'] = ${value};`;
    if (isOptional || isPartial) {
      const some = optional(kind);
      parameters.push(`${some.in} ${name}`);
      lines.push(`if (${name} != null) ${put(kind.box === null ? name : kind.box(name))}`);
    } else {
      parameters.push(`required ${kind.in} ${name}`);
      lines.push(put(kind.box === null ? name : kind.box(name)));
    }
  }
  return { parameters: parameters.join(', '), body: lines.map((line) => `    ${line}\n`).join('') };
}

const params = (text: string): string => (text === '' ? '' : `{${text}}`);

/** The settings that a call takes at its end, if it has some. */
function settingsOf(parameter: ts.ParameterDeclaration | undefined): { readonly properties: readonly Property[]; readonly isPartial: boolean } | null {
  if (parameter?.type === undefined || !SETTINGS.has(parameter.name.getText())) return null;
  const type = checker.getTypeFromTypeNode(parameter.type);
  if (type.isUnion()) return null;
  const properties = propertiesOf(checker.getPropertiesOfType(type), parameter.type.getText().replace(/^Partial<(.*)>$/, '$1'));
  return properties.length === 0 ? null : { properties, isPartial: false };
}

/** A call: what scripts see, and the engine's own if something has to be changed on the way. */
function method(node: ts.SignatureDeclaration, owner: string, name: string, receiver: string, docs: string): { readonly external: string; readonly code: string } {
  const list = [...node.parameters];
  const settings = settingsOf(list.at(-1));
  if (settings !== null) list.pop();
  const result = kindOf(node.type, `${owner}.${name}`, false);
  const given = list.map((each) => {
    const own = each.name.getText();
    const isRest = each.dotDotDotToken !== undefined;
    const kind = kindOf(isRest ? (each.type as ts.ArrayTypeNode | ts.TypeOperatorNode) : each.type, `${owner}.${name}(${own})`, true);
    return { own, kind, isOptional: each.questionToken !== undefined, isRest };
  });
  const dart = RENAMED[`${owner}.${name}`] ?? name;
  if (receiver === '' && settings === null && dart === name && result.from === null && given.every(({ kind, isRest }) => kind.to === null && !isRest)) {
    const needed = given.filter(({ isOptional }) => !isOptional).map(({ own, kind }) => `${kind.in} ${own}`);
    const others = given.filter(({ isOptional }) => isOptional).map(({ own, kind }) => `${kind.in} ${own}`);
    return { external: '', code: `${comment(docs, '  ')}  external ${result.out} ${dart}(${[...needed, ...(others.length === 0 ? [] : [`[${others.join(', ')}]`])].join(', ')});\n` };
  }
  const needed = given.filter(({ isOptional }) => !isOptional);
  const others = given.filter(({ isOptional }) => isOptional);
  const own = `_${name}`;
  const jsParameters = [...needed.map(({ own: each, kind }) => `${kind.to === null ? kind.in : kind.js} ${each}`)];
  const jsOptional = [...others.map(({ own: each, kind }) => `${kind.to === null ? kind.in : kind.js} ${each}`), ...(settings === null ? [] : ['JSObject settings'])];
  const isRest = given.some((each) => each.isRest);
  const external = `  @JS('${name}')\n  external ${result.js} ${own}(${[...jsParameters, ...(jsOptional.length === 0 ? [] : [`[${jsOptional.join(', ')}]`])].join(', ')});\n`;
  const filled = settings === null ? null : fill(settings.properties, settings.isPartial);
  if (settings !== null && others.length > 0) throw new Error(`${owner}.${name}: both kinds of arguments that can be left out`);
  const signature = [...needed.map(({ own: each, kind }) => `${kind.in} ${each}`), ...(others.length === 0 ? [] : [`[${others.map(({ own: each, kind }) => `${optional(kind).in} ${each}`).join(', ')}]`]), ...(filled === null ? [] : [params(filled.parameters)])].join(', ');
  const value = ({ own: each, kind }: (typeof given)[number]): string => (kind.to === null ? each : kind.to(each));
  const call = (extra: readonly string[]): string => {
    const code = isRest ? `(this as JSObject).callMethodVarArgs<${result.js}>('${name}'.toJS, ${value(given[0]!)}.toDart)` : `${receiver}${own}(${[...needed.map(value), ...extra].join(', ')})`;
    return result.from === null ? code : result.from(code);
  };
  let docsHere = docs;
  if (settings !== null) docsHere += `${docs === '' ? '' : '\n\n'}${settings.properties.map(({ name: each, docs: about }) => `- [${each}]: ${about.replaceAll(/\s*\n\s*/g, ' ')}`).join('\n')}`;
  const head = `${comment(inDart(docsHere), '  ')}  ${result.out} ${dart}(${signature})`;
  const give = result.out === 'void' ? '' : 'return ';
  if (filled !== null) return { external: isRest ? '' : external, code: `${head} {\n    final it = JSObject();\n${filled.body}    ${give}${call(['it'])};\n  }\n` };
  if (others.length === 0) return { external: isRest ? '' : external, code: `${head} => ${call([])};\n` };
  if (others.length > 1) throw new Error(`${owner}.${name}: more than one argument that can be left out`);
  const [last] = others as [(typeof given)[number]];
  return { external, code: `${head} {\n    if (${last.own} == null) ${result.out === 'void' ? `{\n      ${call([])};\n      return;\n    }` : `return ${call([])};`}\n    ${give}${call([value(last)])};\n  }\n` };
}

function property({ name, type, isOptional, isReadonly, docs, owner }: Property, receiver: string): { readonly external: string; readonly code: string } {
  const kind = isOptional ? optional(kindOf(type, `${owner}.${name}`, false)) : kindOf(type, `${owner}.${name}`, false);
  const about = comment(inDart(docs), '  ');
  if (receiver === '' && kind.from === null && kind.to === null) {
    return { external: '', code: `${about}  external ${kind.out} get ${name};\n${isReadonly ? '' : `  external set ${name}(${kind.in} value);\n`}` };
  }
  const external = `  @JS('${name}')\n  external ${kind.js} get _${name};\n${isReadonly ? '' : `  @JS('${name}')\n  external set _${name}(${kind.to === null ? kind.in : kind.js} value);\n`}`;
  const read = `${receiver}_${name}`;
  return { external, code: `${about}  ${kind.out} get ${name} => ${kind.from === null ? read : kind.from(read)};\n${isReadonly ? '' : `  set ${name}(${kind.in} value) => ${read} = ${kind.to === null ? 'value' : kind.to('value')};\n`}` };
}

const membersOf = (node: ts.InterfaceDeclaration | ts.ClassDeclaration | ts.TypeLiteralNode): readonly (ts.TypeElement | ts.ClassElement)[] => [...node.members];

/** The members of an object, with those that are written by hand. */
function bodyOf(members: readonly (ts.TypeElement | ts.ClassElement)[], owner: string, receiver: string): { externals: string; code: string } {
  let [externals, code] = ['', ''];
  const done = new Set<string>();
  for (const member of members) {
    const name = member.name === undefined ? 'constructor' : (member.name as ts.Identifier).text;
    if (name === 'exposed' || done.has(name) || ts.isSetAccessor(member)) continue;
    const key = `${owner}.${name}`;
    const written = hand(key);
    if (written !== undefined) {
      done.add(name);
      if (written.trim() !== '') code += `${written.trimStart().startsWith('///') ? '' : comment(inDart(docsOf(member)), '  ')}${written}\n\n`;
      continue;
    }
    if (name === 'constructor') continue;
    let piece: { external: string; code: string };
    if (receiver !== '' && HOOKS.has(name) && ts.isMethodDeclaration(member)) {
      const list = member.parameters.map((each) => ({ own: each.name.getText(), kind: kindOf(each.type, `${key}(${each.name.getText()})`, false) }));
      piece = { external: '', code: `${comment(inDart(docsOf(member)), '  ')}  void ${name}(${list.map(({ own, kind }) => `${kind.out} ${own}`).join(', ')}) => inherited('${name}'${list.map(({ own }) => `, ${own}.toJS`).join('')});\n` };
    } else if (ts.isMethodSignature(member) || ts.isMethodDeclaration(member)) {
      if (member.typeParameters !== undefined) throw new Error(`${key} needs to be written by hand`);
      done.add(name);
      piece = method(member, owner, name, receiver, docsOf(member));
    } else if (ts.isPropertySignature(member) || ts.isPropertyDeclaration(member) || ts.isGetAccessor(member)) {
      const isAccessor = ts.isGetAccessor(member);
      const hasSetter = isAccessor && members.some((each) => ts.isSetAccessor(each) && (each.name as ts.Identifier).text === name);
      piece = property({ name, type: member.type, isOptional: !isAccessor && member.questionToken !== undefined, isReadonly: isAccessor ? !hasSetter : (ts.getCombinedModifierFlags(member) & ts.ModifierFlags.Readonly) !== 0, docs: docsOf(member), owner }, receiver);
    } else throw new Error(`${key}: ${S[member.kind]}`);
    externals += piece.external;
    code += `${piece.code}\n`;
  }
  const extra = hand(`${owner}+`);
  if (extra !== undefined) code += `${extra}\n\n`;
  return { externals, code };
}

function objectType(name: string, node: ts.InterfaceDeclaration): string {
  const parents = (node.heritageClauses?.flatMap(({ types }) => types.map(({ expression }) => expression.getText())) ?? []).filter((each) => declared.has(each) && !LEFT_OUT.has(each) && each !== 'Iterable');
  const inherited = (node.heritageClauses?.flatMap(({ types }) => types.map(({ expression }) => expression.getText())) ?? []).filter((each) => LEFT_OUT.has(each)).flatMap((each) => membersOf(declared.get(each) as ts.InterfaceDeclaration));
  let head = '';
  if (made.has(name) && !ENGINES.has(name) && !byHand.has(`${name}.constructor`)) {
    const { parameters, body } = fill(propertiesOf(checker.getPropertiesOfType(checker.getTypeAtLocation(node)), name));
    head = `  /// Makes one.\n  factory ${name}(${params(parameters)}) {\n    final it = JSObject();\n${body}    return ${name}._(it);\n  }\n\n`;
  }
  const constructor = hand(`${name}.constructor`);
  if (constructor !== undefined) head = `${constructor}\n\n`;
  const { externals, code } = bodyOf([...inherited, ...membersOf(node)], name, '');
  return `${comment(inDart(docsOf(node)))}extension type ${name}._(JSObject _) implements ${[...parents, 'JSObject'].join(', ')} {\n${head}${code}${externals === '' ? '' : `${externals}`}}\n`;
}

/** An object that a script gives a node as a part, such as `SpriteDef`. */
function partType(name: string, node: ts.Node): string {
  const { parameters, body } = fill(propertiesOf(checker.getPropertiesOfType(checker.getTypeAtLocation(node)), name));
  const part = defs.get(name)!;
  const Part = (declared.get('Components') as ts.InterfaceDeclaration).members.find((each) => (each.name as ts.Identifier).text === part) as ts.PropertySignature;
  const properties = propertiesOf(checker.getPropertiesOfType(checker.getTypeAtLocation(node)), name);
  const docs = `${docsOf(node)}\n\n${properties.map(({ name: each, docs: about }) => `- [${each}]: ${about.replaceAll(/\s*\n\s*/g, ' ')}`).join('\n')}`;
  return `${comment(inDart(docsOf(node)))}final class ${name} extends PartDef<${Part.type!.getText()}> {\n${comment(inDart(docs), '  ')}  ${name}(${params(parameters)}) : super(ComponentName.${part}, JSObject()) {\n    final it = js;\n${body}  }\n}\n`;
}

function nodeType(name: string, node: ts.ClassDeclaration): string {
  const base = baseOf(name);
  const isAbstract = (ts.getCombinedModifierFlags(node) & ts.ModifierFlags.Abstract) !== 0;
  const { externals, code } = bodyOf(membersOf(node), name, `_${name[0]!.toLowerCase()}${name.slice(1)}.`);
  const own = `_${name}Js`;
  const engines = `_${name[0]!.toLowerCase()}${name.slice(1)}`;
  const constructor = name === 'SceneNode' ? '  /// Makes a node that isn\'t in the scene yet. `parent.add(node)` puts it there.\n  SceneNode([super.name]);\n\n' : `  /// Makes one that isn\'t in the scene yet. \`parent.add(node)\` puts it there.\n  ${name}([super.name]);\n\n`;
  return `${comment(inDart(docsOf(node)))}${isAbstract ? 'abstract ' : ''}class ${name} extends ${base ?? 'Scripted'} {\n${constructor}${externals === '' ? '' : `  ${own} get ${engines} => ${own}._(js);\n\n`}${code}}\n${externals === '' ? '' : `\nextension type ${own}._(JSObject _) implements JSObject {\n${externals}}\n`}`;
}

/** Things such as `Input`, of which there is one. */
function apiType(name: string, node: ts.VariableDeclaration): string {
  const about = comment(inDart(docsOf(node)));
  const written = hand(name);
  if (written !== undefined) return `${written.startsWith('///') ? '' : about}${written}\n`;
  if (ts.isTypeReferenceNode(node.type!)) return `${about}final ${name} = ${node.type.getText()}._(engine['${name}'] as JSObject);\n`;
  const { externals, code } = bodyOf(membersOf(node.type as ts.TypeLiteralNode), name, '');
  return `${about}final ${name} = ${name}Api._(engine['${name}'] as JSObject);\n\n/// What [${name}] can do.\nextension type ${name}Api._(JSObject _) implements JSObject {\n${code}${externals}}\n`;
}

/** Calculations with a type that has the same name become a part of the type. */
function staticsOf(name: string): string {
  const node = declared.get(`${name}.`) as ts.VariableDeclaration | undefined;
  if (node === undefined) return '';
  return membersOf(node.type as ts.TypeLiteralNode).map((member) => {
    const { name: at, parameters, type } = member as ts.MethodSignature;
    const own = (at as ts.Identifier).text;
    if (own === 'of') return '';
    const list = parameters.map((each) => ({ own: each.name.getText(), kind: kindOf(each.type, `${name}.${own}(${each.name.getText()})`, true), isOptional: each.questionToken !== undefined }));
    const [needed, others] = [list.filter(({ isOptional }) => !isOptional), list.filter(({ isOptional }) => isOptional)];
    const result = kindOf(type, `${name}.${own}`, false);
    const show = (each: (typeof list)[number]): string => `${each.isOptional ? optional(each.kind).in : each.kind.in} ${each.own}`;
    const signature = [...needed.map(show), ...(others.length === 0 ? [] : [`[${others.map(show).join(', ')}]`])].join(', ');
    return `${comment(inDart(docsOf(member)), '  ')}  static ${result.out} ${own}(${signature}) => ${calculation(name, own, needed.map((each) => each.own), others.map((each) => each.own))};\n\n`;
  }).join('');
}
/** Leaves out what isn't given, since the engine then takes its own value. */
function calculation(name: string, own: string, needed: readonly string[], others: readonly string[]): string {
  const target = `_${name.toLowerCase()}`;
  const call = (count: number): string => `${target}.${own}${count === 0 ? '' : count}(${[...needed, ...others.slice(0, count)].join(', ')})`;
  return others.reduceRight((code, each, index) => `${each} == null ? ${call(index)} : ${code}`, call(others.length));
}
function calculationsOf(name: string): string {
  const node = declared.get(`${name}.`) as ts.VariableDeclaration | undefined;
  if (node === undefined) return '';
  const lines = membersOf(node.type as ts.TypeLiteralNode).flatMap((member) => {
    const { name: at, parameters, type } = member as ts.MethodSignature;
    const own = (at as ts.Identifier).text;
    const result = kindOf(type, `${name}.${own}`, false);
    const list = parameters.map((each) => ({ text: `${kindOf(each.type, `${name}.${own}(${each.name.getText()})`, true).in} ${each.name.getText()}`, isOptional: each.questionToken !== undefined }));
    const needed = list.filter(({ isOptional }) => !isOptional).length;
    return Array.from({ length: list.length - needed + 1 }, (_, count) => `${count === 0 ? '' : `  @JS('${own}')\n`}  external ${result.js} ${own}${count === 0 ? '' : count}(${list.slice(0, needed + count).map(({ text }) => text).join(', ')});\n`);
  });
  return `final _${name.toLowerCase()} = _${name}Js._(engine['${name}'] as JSObject);\n\nextension type _${name}Js._(JSObject _) implements JSObject {\n${lines.join('')}}\n`;
}

/** Objects that come in several kinds get a constructor for each: `ShapeDef.circle(radius: 1)`. */
function kindsType(name: string, node: ts.TypeAliasDeclaration): string {
  const type = checker.getTypeFromTypeNode(node.type) as ts.UnionType;
  const all = new Map<string, Property>();
  const makers = type.types.map((variant) => {
    const symbols = checker.getPropertiesOfType(variant);
    const kindSymbol = symbols.find(({ name: each }) => each === 'kind')!;
    const kind = (checker.getTypeOfSymbol(kindSymbol) as ts.StringLiteralType).value;
    const properties = propertiesOf(symbols.filter((each) => each !== kindSymbol), name).map((each) => ({ ...each, owner: name }));
    for (const each of properties) if (!all.has(each.name)) all.set(each.name, each);
    if (hand(`${name}.${kind}`) !== undefined) return '';
    const { parameters, body } = fill(properties);
    const docs = properties.map(({ name: each, docs: about }) => (about === '' ? '' : `- [${each}]: ${about.replaceAll(/\s*\n\s*/g, ' ')}`)).filter(Boolean).join('\n');
    return `${comment(inDart(docs), '  ')}  factory ${name}.${kind}(${params(parameters)}) {\n    final it = JSObject();\n    it['kind'] = '${kind}'.toJS;\n${body}    return ${name}._(it);\n  }\n`;
  });
  const getters = byHand.has(`${name}.read`) ? (hand(`${name}.read`), [...all.values()].map((each) => property({ ...each, isOptional: true }, '')).map(({ external, code }) => external + code).join('\n')) : '';
  return `${comment(inDart(docsOf(node)))}extension type ${name}._(JSObject _) implements JSObject {\n${makers.join('\n')}${getters}}\n`;
}

const CURVES: Readonly<Record<string, string>> = { sine: 'very gently', quad: 'gently', cubic: 'clearly', quart: 'strongly', expo: 'very strongly', circ: 'like a part of a circle', back: 'past the end and back', elastic: 'like a rubber band', bounce: 'like a ball' };
function curves(write: (name: string, about: string) => string): string {
  return literalsOf((declared.get('EaseName') as ts.TypeAliasDeclaration).type)!.map((each) => {
    const [, kind, way] = /^(\w+?)(InOut|In|Out)$/.exec(each) ?? [];
    return write(each, kind === undefined ? 'Always as fast.' : `${way === 'In' ? 'Starts' : way === 'Out' ? 'Ends' : 'Starts and ends'} slowly, ${CURVES[kind]!}.`);
  }).join('\n\n');
}

function translate(key: string): string {
  if (LEFT_OUT.has(key) || key.endsWith('.')) return '';
  const node = declared.get(key)!;
  const written = hand(key);
  if (written?.trim() === '') return '';
  if (written !== undefined) return `${written.startsWith('///') ? '' : comment(inDart(docsOf(node)))}${written}\n${calculationsOf(key)}`
    .replace('//# STATICS', () => staticsOf(key).trimEnd())
    .replace('EASES', () => curves((each, about) => `  /// ${about}\n  static Ease get ${each} => Ease._('${each}'.toJS);`))
    .replace('EASINGS', () => curves((each, about) => `  /// ${about}\n  static double ${each}(num t) => _ease('${each}', t);`));
  if (ts.isVariableDeclaration(node)) return apiType(key, node);
  if (isNode(key)) return nodeType(key, node as ts.ClassDeclaration);
  if (defs.has(key)) return partType(key, node);
  if (ts.isInterfaceDeclaration(node)) {
    // Settings of a call are its named arguments, so nobody makes them.
    if (!made.has(key) && isOnlySettings(key)) return '';
    return objectType(key, node);
  }
  if (ts.isTypeAliasDeclaration(node)) {
    const type = checker.getTypeFromTypeNode(node.type);
    const words = literalsOf(node.type);
    if (words !== null && !WORDS_BY_HAND.has(key)) enumOf(key, words, docsOf(node));
    if (type.isUnion() && type.types.every((each) => checker.getPropertiesOfType(each).some(({ name }) => name === 'kind')) && literalsOf(node.type) === null) return kindsType(key, node);
    return '';
  }
  throw new Error(`${key} needs to be written by hand`);
}
const WORDS_BY_HAND = new Set(['EaseName', 'ComponentName']);
const isOnlySettings = (name: string): boolean => /(Options|Style|Filter|Def|Settings)$/.test(name) || name === 'Transition' || name === 'RegionSpan';

const HEAD = `/// Incline, the script API of Triangle. Scripts in Dart have it without importing it.
///
/// This file is made by \`packages/incline/make-dart.ts\` out of the definitions in \`packages/incline/types\`, so don't change it.
library;

// ignore_for_file: non_constant_identifier_names, unused_element, library_private_types_in_public_api, annotate_overrides

import 'dart:async';
import 'dart:js_interop';
import 'dart:js_interop_unsafe';
import 'dart:typed_data';

import 'src/bridge.dart';

// The other languages have these as Math.
export 'dart:math' show acos, asin, atan, atan2, cos, exp, log, max, min, pi, pow, sin, sqrt, tan;

export 'src/bridge.dart' show Scripted, InclineError;
`;

export function dartPackage(): string {
  const make = (): string => order.map(({ names }) => names.map(translate).filter((text) => text.trim() !== '').join('\n')).filter(Boolean).join('\n');
  // This finds out which types scripts make, some of them only for others.
  for (let known = -1; known < made.size;) {
    known = made.size;
    make();
  }
  const body = make();
  const words = [...enums].sort(([a], [b]) => (a < b ? -1 : 1)).map(([name, { values, docs }]) => `${comment(inDart(docs) || `The words for \`${name[0]!.toLowerCase()}${name.slice(1)}\`.`)}enum ${name} { ${values.join(', ')} }\n`);
  const objects = [...nameless].map(([name, symbols]) => {
    const properties = propertiesOf(symbols, name);
    const { parameters, body: lines } = fill(properties);
    const pieces = properties.map((each) => property(each, ''));
    return `/// ${hand(`${name}?`) ?? name}\nextension type ${name}._(JSObject _) implements JSObject {\n  /// Makes one.\n  factory ${name}(${params(parameters)}) {\n    final it = JSObject();\n${lines}    return ${name}._(it);\n  }\n\n${pieces.map(({ code, external }) => code + external).join('\n')}}\n`;
  });
  const types = [...declared.keys()].filter((name) => isNode(name) && (ts.getCombinedModifierFlags(declared.get(name) as ts.ClassDeclaration) & ts.ModifierFlags.Abstract) === 0);
  const rest = `${hand('*') ?? ''}\n\n/// Tells the engine's side about the classes of nodes that are there. The program calls it.\nvoid nodeTypes() {\n${types.map((name) => `  known('${name}', () => ${name}());`).join('\n')}\n}\n`;
  const unused = [...byHand.keys()].filter((name) => !handUsed.has(name));
  if (unused.length > 0) throw new Error(`Nothing in Incline is called ${unused.join(', ')}, which dart/by-hand.dart has`);
  return [HEAD, rest, body, ...objects, ...words].join('\n').replaceAll(/\n{3,}/g, '\n\n').replaceAll(/\n\n\}/g, '\n}');
}

if (import.meta.main) writeFileSync(here('dart/lib/incline.dart'), dartPackage());
