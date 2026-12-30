/**
 * A shader as a graph of nodes, and the WGSL that is written from it. The file of such a shader is
 * plain WGSL, which the engine reads like any other. The graph is in a comment at its end.
 */

export type Kind = 'number' | 'vec2' | 'color';
/** `any` takes what comes in. A number beside a color or a vec2 counts for each of its parts. */
type Port = readonly [name: string, kind: Kind | 'any', first?: number];

export interface GraphNode {
  /** Also the name of a property. */
  readonly id: string;
  readonly type: string;
  readonly x: number;
  readonly y: number;
  /** What inputs are while nothing is connected to them. */
  readonly inputs?: Readonly<Record<string, number>>;
  /** Of a property: its usual value, and how far a slider goes. */
  readonly value?: number | string;
  readonly min?: number;
  readonly max?: number;
}

/** Both ends are written as `node.port`. */
export interface Wire { readonly from: string; readonly to: string }
export interface Graph { readonly nodes: readonly GraphNode[]; readonly wires: readonly Wire[] }

export interface NodeType {
  readonly name: string;
  readonly group: 'Input' | 'Math' | 'Color' | 'Pattern' | 'Move UV' | '';
  readonly about: string;
  readonly inputs: readonly Port[];
  readonly outputs: readonly Port[];
  /** The WGSL of its first output, or what others read for each output. */
  readonly code?: (inputs: readonly string[]) => string;
  readonly needs?: 'noise' | 'time';
}

const UV: Port = ['uv', 'vec2'];
const OUT: Port = ['out', 'any'];
const NUMBER: Port = ['out', 'number'];

export const TYPES: Readonly<Record<string, NodeType>> = {
  uv: { name: 'UV', group: 'Input', about: 'Position inside the sprite', inputs: [], outputs: [UV] },
  sprite: { name: 'Sprite texture', group: 'Input', about: 'Color and alpha of the sprite', inputs: [UV], outputs: [['color', 'color'], ['alpha', 'number']] },
  number: { name: 'Property', group: 'Input', about: 'A value scripts can set', inputs: [], outputs: [['value', 'number']] },
  color: { name: 'Color property', group: 'Input', about: 'A color scripts can set', inputs: [], outputs: [['value', 'color']] },
  time: { name: 'Time', group: 'Input', about: 'Seconds, set by the engine', inputs: [], outputs: [['time', 'number']], needs: 'time' },
  add: { name: 'Add', group: 'Math', about: 'a + b', inputs: [['a', 'any', 0], ['b', 'any', 0]], outputs: [OUT], code: ([a, b]) => `${a} + ${b}` },
  subtract: { name: 'Subtract', group: 'Math', about: 'a − b', inputs: [['a', 'any', 0], ['b', 'any', 0]], outputs: [OUT], code: ([a, b]) => `${a} - ${b}` },
  multiply: { name: 'Multiply', group: 'Math', about: 'a × b', inputs: [['a', 'any', 1], ['b', 'any', 1]], outputs: [OUT], code: ([a, b]) => `${a} * ${b}` },
  invert: { name: 'One minus', group: 'Math', about: '1 − x', inputs: [['x', 'any', 0]], outputs: [OUT], code: ([x]) => `1.0 - ${x}` },
  power: { name: 'Power', group: 'Math', about: 'x to the power of y', inputs: [['x', 'number', 0.5], ['y', 'number', 2]], outputs: [NUMBER], code: ([x, y]) => `pow(max(${x}, 0.0), ${y})` },
  sine: { name: 'Sine', group: 'Math', about: 'Swings from 0 to 1', inputs: [['x', 'number', 0]], outputs: [NUMBER], code: ([x]) => `sin(${x}) * 0.5 + 0.5` },
  step: { name: 'Step', group: 'Math', about: '0 below the edge, 1 above', inputs: [['edge', 'number', 0], ['x', 'number', 0]], outputs: [NUMBER], code: ([edge, x]) => `step(${edge}, ${x})` },
  smoothstep: { name: 'Smoothstep', group: 'Math', about: 'A soft step', inputs: [['from', 'number', 0], ['to', 'number', 0.1], ['x', 'number', 0]], outputs: [NUMBER], code: ([from, to, x]) => `smoothstep(${from}, ${to}, ${x})` },
  mix: { name: 'Mix', group: 'Color', about: 'Blend a into b by t', inputs: [['a', 'any', 0], ['b', 'any', 1], ['t', 'number', 0.5]], outputs: [OUT], code: ([a, b, t]) => `mix(${a}, ${b}, ${t})` },
  brightness: { name: 'Brightness', group: 'Color', about: 'Color to one number', inputs: [['color', 'color']], outputs: [NUMBER], code: ([color]) => `dot(${color}, vec3f(0.299, 0.587, 0.114))` },
  noise: { name: 'Noise', group: 'Pattern', about: 'Soft random spots', inputs: [UV, ['scale', 'number', 8]], outputs: [NUMBER], code: ([uv, scale]) => `value_noise(${uv} * ${scale})`, needs: 'noise' },
  stripes: { name: 'Stripes', group: 'Pattern', about: 'Diagonal bands', inputs: [UV, ['count', 'number', 2]], outputs: [NUMBER], code: ([uv, count]) => `step(0.5, fract((${uv}.x + ${uv}.y) * ${count}))` },
  distance: { name: 'Distance', group: 'Pattern', about: 'From the center', inputs: [UV], outputs: [NUMBER], code: ([uv]) => `distance(${uv}, vec2f(0.5))` },
  scroll: { name: 'Scroll', group: 'Move UV', about: 'Slides over time', inputs: [UV, ['speed', 'number', 0.5]], outputs: [UV], code: ([uv, speed]) => `${uv} + vec2f(${speed}, 0.0) * settings.time`, needs: 'time' },
  pixelate: { name: 'Pixelate', group: 'Move UV', about: 'Snaps to big pixels', inputs: [UV, ['cells', 'number', 16]], outputs: [UV], code: ([uv, cells]) => `(floor(${uv} * ${cells}) + 0.5) / ${cells}` },
  split: { name: 'Split', group: 'Move UV', about: 'The x and y of a place', inputs: [UV], outputs: [['x', 'number'], ['y', 'number']] },
  combine: { name: 'Combine', group: 'Move UV', about: 'A place from x and y', inputs: [['x', 'number', 0.5], ['y', 'number', 0.5]], outputs: [UV], code: ([x, y]) => `vec2f(${x}, ${y})` },
  output: { name: 'Output', group: '', about: 'What the sprite draws', inputs: [['color', 'color'], ['alpha', 'number', 1]], outputs: [] },
};

export const isProperty = ({ type }: GraphNode): boolean => type === 'number' || type === 'color';
export const typeOf = (node: GraphNode): NodeType => TYPES[node.type]!;
export function labelOf(node: GraphNode): string {
  if (isProperty(node)) return node.id;
  const count = /\d+$/.exec(node.id)?.[0] ?? '1';
  return `${typeOf(node).name}${count === '1' ? '' : ` ${count}`}`;
}

// Questions about the wires

const cut = (end: string): readonly [node: string, port: string] => { const at = end.lastIndexOf('.'); return [end.slice(0, at), end.slice(at + 1)]; };
export const nodeOf = (end: string): string => cut(end)[0];
export const wireInto = ({ wires }: Graph, id: string, port: string): Wire | undefined => wires.find(({ to }) => to === `${id}.${port}`);

/** What comes out of an output. For `any`, it follows from the inputs. */
export function kindOf(graph: Graph, end: string, seen: ReadonlySet<string> = new Set()): Kind {
  const [id, port] = cut(end);
  const node = graph.nodes.find((each) => each.id === id);
  const kind = node && typeOf(node).outputs.find(([name]) => name === port)?.[1];
  if (node === undefined || kind === undefined || seen.has(id)) return 'number';
  if (kind !== 'any') return kind;
  const inside = new Set([...seen, id]);
  for (const [name, wanted] of typeOf(node).inputs) {
    const wire = wanted === 'any' ? wireInto(graph, id, name) : undefined;
    const got = wire === undefined ? 'number' : kindOf(graph, wire.from, inside);
    if (got !== 'number') return got;
  }
  return 'number';
}

/** All nodes that the output depends on, each one after those that it needs. */
export function inOrder(graph: Graph, from: readonly string[] = ['output']): GraphNode[] {
  const done = new Map<string, GraphNode>();
  const visited = new Set<string>();
  const visit = (id: string): void => {
    if (visited.has(id)) return;
    visited.add(id);
    const node = graph.nodes.find((each) => each.id === id);
    if (node === undefined) return;
    for (const [name] of typeOf(node).inputs) {
      const wire = wireInto(graph, id, name);
      if (wire !== undefined) visit(nodeOf(wire.from));
    }
    done.set(id, node);
  };
  from.forEach(visit);
  return [...done.values()];
}

const reaches = (graph: Graph, from: string, to: string): boolean => from === to || graph.wires.some((wire) => nodeOf(wire.from) === from && reaches(graph, nodeOf(wire.to), to));
const A: Readonly<Record<Kind, string>> = { number: 'a number', vec2: 'a vec2', color: 'a color' };

/** Why two ports don't go together, or null. */
export function refuse(graph: Graph, from: string, to: string): string | null {
  const [id, port] = cut(to);
  if (reaches(graph, id, nodeOf(from))) return 'That would make a loop. A shader doesn’t remember its last picture.';
  const node = graph.nodes.find((each) => each.id === id)!;
  const wanted = typeOf(node).inputs.find(([name]) => name === port)![1];
  const others: Graph = { ...graph, wires: graph.wires.filter((wire) => wire.to !== to) };
  const got = kindOf(others, from);
  const isWrong = ({ wires, nodes }: Graph): string | null => {
    // Somewhere behind this node, a kind may no longer fit.
    for (const wire of wires) {
      const [target, name] = cut(wire.to);
      const type = typeOf(nodes.find((each) => each.id === target)!);
      const want = type.inputs.find(([each]) => each === name)![1];
      const kind = kindOf({ nodes, wires }, wire.from);
      if (want !== 'any' && kind !== want && kind !== 'number') return target === id && name === port ? '' : `${labelOf(nodes.find((each) => each.id === target)!)} would then get ${A[kind]}, but takes ${A[want]}.`;
      if (want === 'any') {
        const kinds = new Set(type.inputs.filter((each) => each[1] === 'any').map(([each]) => wireInto({ nodes, wires }, target, each)).map((each) => (each === undefined ? 'number' : kindOf({ nodes, wires }, each.from))).filter((each) => each !== 'number'));
        if (kinds.size > 1) return `The inputs of ${labelOf(nodes.find((each) => each.id === target)!)} must match: one is ${A.color}, the other ${A.vec2}.`;
      }
    }
    return null;
  };
  if (wanted !== 'any' && got !== wanted && got !== 'number') return got === 'color' && wanted === 'number' ? 'This input takes a number. A Brightness node turns the color into one.' : `This input takes ${A[wanted]}, not ${A[got]}.`;
  return isWrong({ ...others, wires: [...others.wires, { from, to }] });
}

// Changes

export const connect = (graph: Graph, from: string, to: string): Graph => ({ ...graph, wires: [...graph.wires.filter((wire) => wire.to !== to), { from, to }] });
export const disconnect = (graph: Graph, to: string): Graph => ({ ...graph, wires: graph.wires.filter((wire) => wire.to !== to) });
export const change = (graph: Graph, id: string, edit: (node: GraphNode) => GraphNode): Graph => ({ ...graph, nodes: graph.nodes.map((node) => (node.id === id ? edit(node) : node)) });
export const remove = (graph: Graph, ids: readonly string[]): Graph => ({ nodes: graph.nodes.filter(({ id }) => id === 'output' || !ids.includes(id)), wires: graph.wires.filter(({ from, to }) => [from, to].every((end) => nodeOf(end) === 'output' || !ids.includes(nodeOf(end)))) });

export function add(graph: Graph, type: string, x: number, y: number): { readonly graph: Graph; readonly id: string } {
  const base = type === 'number' ? 'value' : type === 'color' ? 'tint' : type;
  let count = 1;
  while (graph.nodes.some(({ id }) => id === `${base}${count}`)) count += 1;
  const id = `${base}${count}`;
  const node: GraphNode = { id, type, x: Math.round(x), y: Math.round(y), ...(type === 'number' && { value: 0.5, min: 0, max: 1 }), ...(type === 'color' && { value: '#FFB224' }) };
  return { graph: { ...graph, nodes: [...graph.nodes, node] }, id };
}

const RESERVED = new Set('alias break case const const_assert continue continuing default diagnostic discard else enable false fn for if let loop override requires return struct switch true var while bool f16 f32 i32 u32 array atomic ptr sampler color uv settings time apply picture hash value_noise as async await class do enum export extends final import in interface new null of private protected public self static super target this throw try type typeof union unless using virtual void where with yield active mod move mut pass resource shared texture'.split(' '));

/** Why a property can't have this name, or null. */
export function refuseName(graph: Graph, name: string): string | null {
  if (!/^[a-z][A-Za-z0-9_]*$/.test(name) || name.includes('__')) return 'A name starts with a small letter, and has only letters, digits and _';
  if (RESERVED.has(name) || TYPES[name.replace(/\d+$/, '')] !== undefined) return 'This word means something in shaders already';
  return graph.nodes.some(({ id }) => id === name) ? 'Another node has this name' : null;
}

export const rename = (graph: Graph, id: string, name: string): Graph => ({
  nodes: graph.nodes.map((node) => (node.id === id ? { ...node, id: name } : node)),
  wires: graph.wires.map(({ from, to }) => ({ from: nodeOf(from) === id ? `${name}${from.slice(id.length)}` : from, to })),
});

export const HEAD_HEIGHT = 24;
export const ROW_HEIGHT = 20;
export const widthOf = (node: GraphNode): number => (isProperty(node) || node.type === 'uv' || node.type === 'time' ? 116 : 128);
export const hasPicture = (node: GraphNode, isShown: boolean): boolean => isShown && node.type !== 'uv' && node.type !== 'time' && !isProperty(node);
export const heightOf = (node: GraphNode, isShown = true): number => HEAD_HEIGHT + 8 + Math.max(typeOf(node).inputs.length, typeOf(node).outputs.length) * ROW_HEIGHT + (hasPicture(node, isShown) ? (node.type === 'output' ? 96 : 58) : 0);

/** Puts the nodes into columns, by how far they are from the output. */
export function arrange(graph: Graph): Graph {
  const depth = new Map<string, number>();
  const visit = (id: string, far: number): void => {
    if ((depth.get(id) ?? -1) >= far) return;
    depth.set(id, far);
    for (const { from, to } of graph.wires) if (nodeOf(to) === id) visit(nodeOf(from), far + 1);
  };
  visit('output', 0);
  const most = Math.max(...depth.values());
  const bottoms = new Map<number, number>();
  const places = new Map(graph.nodes.toSorted((a, b) => a.y - b.y).map((node) => {
    const column = most - (depth.get(node.id) ?? most);
    const y = bottoms.get(column) ?? 24;
    bottoms.set(column, y + heightOf(node) + 18);
    return [node.id, { x: 24 + column * 156, y }];
  }));
  return { ...graph, nodes: graph.nodes.map((node) => ({ ...node, ...places.get(node.id)! })) };
}

// Writing WGSL

export interface Line { readonly text: string; readonly id: string | null }
const WGSL: Readonly<Record<Kind, string>> = { number: 'f32', vec2: 'vec2f', color: 'vec3f' };
const literal = (value: number): string => { const text = String(Number(value.toFixed(4))); return /[.e]/.test(text) ? text : `${text}.0`; };

const NOISE = `fn hash(p: vec2f) -> f32 {
  return fract(sin(dot(p, vec2f(127.1, 311.7))) * 43758.547);
}
fn value_noise(p: vec2f) -> f32 {
  let i = floor(p);
  let f = fract(p);
  let u = f * f * (3.0 - 2.0 * f);
  let a = mix(hash(i), hash(i + vec2f(1.0, 0.0)), u.x);
  let b = mix(hash(i + vec2f(0.0, 1.0)), hash(i + vec2f(1.0, 1.0)), u.x);
  return mix(a, b, u.y);
}`;

/** The setting that picks the node to show, in the code for the small pictures. */
export const SHOWN = 'shown_node';

/** With `isProbe`, the code can also show what comes out of each single node, by `SHOWN`. */
export function writeCode(graph: Graph, isProbe = false): readonly Line[] {
  const order = inOrder(graph, isProbe ? ['output', ...graph.nodes.map(({ id }) => id)] : undefined);
  const lines: Line[] = [];
  const put = (text: string, id: string | null = null): void => { for (const each of text.split('\n')) lines.push({ text: each, id }); };
  // Those of four parts first, so that no room is lost between them.
  const properties = order.filter(isProperty).sort((a, b) => Number(b.type === 'color') - Number(a.type === 'color'));
  const clock = order.find((node) => typeOf(node).needs === 'time');
  if (properties.length > 0 || clock !== undefined || isProbe) {
    put('struct Settings {');
    for (const { id, type, value, min = 0, max = 1 } of properties) put(`  ${id}: ${type === 'color' ? `vec3f, // = ${value}` : `f32, // = ${value} [${min}, ${max}]`}`, id);
    if (clock !== undefined) put('  time: f32,', clock.id);
    if (isProbe) put(`  ${SHOWN}: f32,`);
    put('}\n@group(1) @binding(0) var<uniform> settings: Settings;\n');
  }
  put('fn apply(color: vec4f, uv: vec2f) -> vec4f {');
  const results = new Map<string, string>();
  for (const node of order) {
    const { id, type } = node;
    const { inputs, outputs, code } = typeOf(node);
    const kind = outputs.length === 0 ? null : kindOf(graph, `${id}.${outputs[0]![0]}`);
    const values = inputs.map(([name, wanted, first = 0]) => {
      const wire = wireInto(graph, id, name);
      if (wire === undefined && wanted === 'vec2') return 'uv';
      if (wire === undefined && wanted === 'color') return 'color.rgb';
      if (wire === undefined && type === 'output') return 'color.a';
      const text = wire === undefined ? literal(node.inputs?.[name] ?? first) : results.get(wire.from)!;
      const got = wire === undefined ? 'number' : kindOf(graph, wire.from);
      const want = wanted === 'any' ? (type === 'mix' ? kind! : got) : wanted;
      return want === got ? text : `${WGSL[want]}(${text})`;
    });
    // naga can't work out some functions of nothing but plain numbers, which have no type yet.
    if (kind === 'number' && values.length > 0 && values.every((value) => /^-?[\d.]/.test(value))) values[0] = `f32(${values[0]})`;
    const set = (...texts: string[]): void => outputs.forEach(([name], index) => results.set(`${id}.${name}`, texts[index]!));
    if (type === 'uv') set('uv');
    else if (type === 'time') set('settings.time');
    else if (isProperty(node)) set(`settings.${id}`);
    else if (type === 'split') set(`${values[0]}.x`, `${values[0]}.y`);
    else if (type === 'sprite') {
      if (wireInto(graph, id, 'uv') === undefined) set('color.rgb', 'color.a');
      else { put(`  let ${id} = picture(${values[0]});`, id); set(`${id}.rgb`, `${id}.a`); }
    } else if (type !== 'output') {
      put(`  let ${id} = ${code!(values)};`, id);
      set(id);
    } else if (!isProbe) put(`  return vec4f(${values.join(', ')});`, id);
    else results.set('output', `vec4f(${values.join(', ')})`);
  }
  if (isProbe) {
    graph.nodes.forEach((node, index) => {
      const [first, second] = typeOf(node).outputs;
      if (first === undefined) return;
      const text = results.get(`${node.id}.${first[0]}`)!;
      const kind = kindOf(graph, `${node.id}.${first[0]}`);
      put(`  if (settings.${SHOWN} == ${index}.0) { return vec4f(${kind === 'number' ? `vec3f(${text})` : kind === 'vec2' ? `fract(${text}), 0.0` : text}, ${node.type === 'sprite' ? results.get(`${node.id}.${second![0]}`) : '1.0'}); }`);
    });
    put(`  return ${results.get('output')};`);
  }
  put('}');
  const noisy = order.find((node) => typeOf(node).needs === 'noise');
  if (noisy !== undefined) put(`\n${NOISE}`, noisy.id);
  return lines;
}

const START = '\n/* Triangle graph. The shader editor writes this file, code and all.\n';

export const codeOf = (graph: Graph, isProbe = false): string => writeCode(graph, isProbe).map(({ text }) => `${text}\n`).join('');

/** The whole file: the code, and the graph behind it. */
export function writeGraph(graph: Graph): string {
  const list = (items: readonly object[]): string => items.map((each) => `    ${JSON.stringify(each)}`).join(',\n');
  return `${codeOf(graph)}${START}{\n  "nodes": [\n${list(graph.nodes)}\n  ],\n  "wires": [\n${list(graph.wires)}\n  ]\n}\n*/\n`;
}

/** The graph of a shader file. Null for one that is written by hand. */
export function readGraph(text: string): Graph | null {
  const at = text.indexOf(START);
  if (at < 0) return null;
  try {
    const { nodes, wires } = JSON.parse(text.slice(at + START.length, text.lastIndexOf('*/'))) as Graph;
    const known = nodes.filter(({ type }) => TYPES[type] !== undefined);
    const has = (end: string, side: 'inputs' | 'outputs'): boolean => { const [id, port] = cut(end); const node = known.find((each) => each.id === id); return node !== undefined && typeOf(node)[side].some(([name]) => name === port); };
    return known.some(({ id }) => id === 'output') ? { nodes: known, wires: wires.filter(({ from, to }) => has(from, 'outputs') && has(to, 'inputs')) } : null;
  } catch {
    return null;
  }
}

/** Nodes that do nothing, and the like. The code is right all the same. */
export function warningsOf(graph: Graph): readonly { readonly id: string; readonly message: string }[] {
  const used = new Set(inOrder(graph).map(({ id }) => id));
  const loose = graph.nodes.filter(({ id }) => !used.has(id)).map((node) => ({ id: node.id, message: `${labelOf(node)} isn’t connected to Output. ${isProperty(node) ? 'Scripts can set it, but nothing changes.' : 'It is left out of the code.'}` }));
  return graph.wires.some(({ to }) => nodeOf(to) === 'output') ? loose : [{ id: 'output', message: 'Nothing is connected to Output, so the sprite draws unchanged.' }, ...loose];
}

/** A shader for the whole picture says so in its first lines, for the editor and whoever reads it. The engine takes any of them for both. */
const FOR_SCREEN = '// Screen shader\n';
export const isForScreen = (text: string): boolean => /^\/\/ Screen shader\b/m.test(text.slice(0, 500));
export const setForScreen = (text: string, isIt: boolean): string => (isIt === isForScreen(text) ? text : isIt ? FOR_SCREEN + text : text.replace(/^\/\/ Screen shader\b.*\n?/m, ''));

// Graphs to begin with

const wiresOf = (text: string): Wire[] => text.split(' ').map((each) => { const [from, to] = each.split('>'); return { from: from!, to: to! }; });
const at = (id: string, type: string, x: number, y: number, more: Partial<GraphNode> = {}): GraphNode => ({ id, type, x, y, ...more });

export const SAMPLES: Readonly<Record<string, { readonly file: string; readonly about: string; readonly graph: Graph }>> = {
  Plain: { file: 'effect', about: 'The picture as it is', graph: { nodes: [at('sprite1', 'sprite', 60, 100), at('output', 'output', 320, 100)], wires: wiresOf('sprite1.color>output.color sprite1.alpha>output.alpha') } },
  Dissolve: {
    file: 'dissolve', about: 'Burns away in spots, with a glowing edge',
    graph: {
      nodes: [at('uv1', 'uv', 14, 156), at('amount', 'number', 14, 330, { value: 0.42, min: 0, max: 1 }), at('noise1', 'noise', 154, 136, { inputs: { scale: 8 } }), at('edgeWidth', 'number', 312, 74, { value: 0.12, min: 0.01, max: 0.5 }), at('subtract1', 'subtract', 312, 222), at('edgeColor', 'color', 466, 12, { value: '#FFD24A' }), at('smoothstep1', 'smoothstep', 466, 82, { inputs: { from: 0 } }), at('sprite1', 'sprite', 466, 250), at('step1', 'step', 466, 398, { inputs: { edge: 0 } }), at('mix1', 'mix', 622, 104), at('multiply1', 'multiply', 622, 318), at('output', 'output', 786, 186)],
      wires: wiresOf('uv1.uv>noise1.uv noise1.out>subtract1.a amount.value>subtract1.b edgeWidth.value>smoothstep1.to subtract1.out>smoothstep1.x subtract1.out>step1.x edgeColor.value>mix1.a sprite1.color>mix1.b smoothstep1.out>mix1.t sprite1.alpha>multiply1.a step1.out>multiply1.b mix1.out>output.color multiply1.out>output.alpha'),
    },
  },
  Shine: {
    file: 'shine', about: 'A band of light that moves over it',
    graph: {
      nodes: [at('uv1', 'uv', 14, 120), at('scroll1', 'scroll', 154, 100, { inputs: { speed: 0.6 } }), at('stripes1', 'stripes', 312, 100, { inputs: { count: 1 } }), at('strength', 'number', 312, 262, { value: 0.45, min: 0, max: 1 }), at('multiply1', 'multiply', 466, 140), at('sprite1', 'sprite', 466, 310), at('add1', 'add', 622, 190), at('output', 'output', 786, 220)],
      wires: wiresOf('uv1.uv>scroll1.uv scroll1.uv>stripes1.uv stripes1.out>multiply1.a strength.value>multiply1.b sprite1.color>add1.a multiply1.out>add1.b add1.out>output.color sprite1.alpha>output.alpha'),
    },
  },
  'Hit flash': {
    file: 'hit_flash', about: 'Turns it white for a moment',
    graph: {
      nodes: [at('sprite1', 'sprite', 154, 120), at('flashColor', 'color', 154, 280, { value: '#FFFFFF' }), at('flash', 'number', 154, 360, { value: 0.6, min: 0, max: 1 }), at('mix1', 'mix', 390, 180), at('output', 'output', 622, 170)],
      wires: wiresOf('sprite1.color>mix1.a flashColor.value>mix1.b flash.value>mix1.t mix1.out>output.color sprite1.alpha>output.alpha'),
    },
  },
};
