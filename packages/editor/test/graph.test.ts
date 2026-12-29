import { describe, expect, test } from 'vitest';
import { shaderToGlsl } from '../../shaders/src/index.ts';
import { readShader } from '../../engine/src/runtime/files/shader-file.ts';
import { add, arrange, codeOf, connect, type Graph, inOrder, kindOf, readGraph, refuse, refuseName, remove, rename, SAMPLES, TYPES, warningsOf, writeGraph } from '../src/shader/graph.ts';

const start: Graph = { nodes: [{ id: 'output', type: 'output', x: 0, y: 0 }], wires: [] };
const withNodes = (...types: string[]): Graph => types.reduce((graph, type) => add(graph, type, 0, 0).graph, start);

describe('shader graphs', () => {
  test.each(Object.entries(SAMPLES))('the sample %s builds, and comes back from its file', (_name, { graph }) => {
    const file = writeGraph(graph);
    expect(shaderToGlsl(file)).toContain('#version 300 es');
    expect(shaderToGlsl(codeOf(graph, true))).toContain('#version 300 es');
    expect(readGraph(file)).toEqual(graph);
  });

  test.each(Object.keys(TYPES).filter((type) => type !== 'output'))('a %s node builds with nothing and with something connected', (type) => {
    const alone = withNodes(type);
    const id = alone.nodes.at(-1)!.id;
    for (const [output] of TYPES[type]!.outputs) {
      const end = `${id}.${output}`;
      // Whatever it gives reaches the output through a node that takes it.
      let graph = kindOf(alone, end) === 'vec2' ? connect(add(alone, 'noise', 0, 0).graph, end, 'noise1.uv') : alone;
      graph = connect(graph, kindOf(alone, end) === 'vec2' ? 'noise1.out' : end, 'output.color');
      expect(shaderToGlsl(codeOf(graph))).toContain('#version 300 es');
    }
    for (const source of ['sprite', 'uv', 'time']) {
      let graph = add(alone, source, 0, 0).graph;
      const from = `${graph.nodes.at(-1)!.id}.${TYPES[source]!.outputs[0]![0]}`;
      for (const [input] of TYPES[type]!.inputs) if (refuse(graph, from, `${id}.${input}`) === null) graph = connect(graph, from, `${id}.${input}`);
      expect(shaderToGlsl(codeOf(graph, true))).toContain('#version 300 es');
    }
  });

  test('a number goes with a color, a vec2 does not', () => {
    const graph = connect(withNodes('sprite', 'uv', 'noise', 'add'), 'sprite1.color', 'add1.a');
    expect(kindOf(graph, 'add1.out')).toBe('color');
    expect(refuse(graph, 'noise1.out', 'add1.b')).toBeNull();
    expect(refuse(graph, 'uv1.uv', 'add1.b')).toMatch(/must match/);
    expect(refuse(graph, 'sprite1.color', 'noise1.scale')).toMatch(/Brightness/);
  });

  test('a wire that spoils a later node is refused', () => {
    let graph = connect(withNodes('sprite', 'uv', 'add', 'invert'), 'add1.out', 'invert1.x');
    graph = connect(graph, 'invert1.out', 'output.color');
    expect(refuse(graph, 'sprite1.color', 'add1.a')).toBeNull();
    expect(refuse(graph, 'uv1.uv', 'add1.a')).toMatch(/Output would then get a vec2/);
  });

  test('loops are refused', () => {
    const graph = connect(withNodes('add', 'invert'), 'add1.out', 'invert1.x');
    expect(refuse(graph, 'invert1.out', 'add1.a')).toMatch(/loop/);
    expect(refuse(graph, 'add1.out', 'add1.a')).toMatch(/loop/);
  });

  test('properties become settings with their values', () => {
    const { graph } = SAMPLES['Dissolve']!;
    const { settings } = readShader('a.wgsl', writeGraph(graph), null);
    expect(settings.map(({ name, first, range }) => [name, first, range])).toEqual([
      ['edgeColor', [1, 210 / 255, 74 / 255], undefined],
      ['edgeWidth', 0.12, [0.01, 0.5]],
      ['amount', 0.42, [0, 1]],
    ]);
  });

  test('renaming and removing keep the wires right', () => {
    const { graph } = SAMPLES['Hit flash']!;
    const renamed = rename(graph, 'flash', 'white');
    expect(renamed.wires).toContainEqual({ from: 'white.value', to: 'mix1.t' });
    expect(refuseName(renamed, 'flashColor')).toMatch(/Another node/);
    expect(refuseName(renamed, 'let')).toMatch(/means something/);
    expect(refuseName(renamed, '2x')).toMatch(/small letter/);
    expect(refuseName(renamed, 'speed')).toBeNull();
    const smaller = remove(renamed, ['mix1', 'output']);
    expect(smaller.nodes.map(({ id }) => id)).toContain('output');
    expect(smaller.wires).toEqual([{ from: 'sprite1.alpha', to: 'output.alpha' }]);
    expect(warningsOf(smaller).map(({ id }) => id)).toEqual(['flashColor', 'white']);
  });

  test('arranging puts each node to the right of what it needs', () => {
    const graph = arrange(SAMPLES['Dissolve']!.graph);
    const x = new Map(graph.nodes.map((node) => [node.id, node.x]));
    for (const { from, to } of graph.wires) expect(x.get(from.split('.')[0]!)!).toBeLessThan(x.get(to.split('.')[0]!)!);
    expect(inOrder(graph).at(-1)!.id).toBe('output');
  });

  test('a file without a graph is text', () => {
    expect(readGraph('fn apply(color: vec4f, uv: vec2f) -> vec4f { return color; }')).toBeNull();
    expect(readGraph(`${writeGraph(start)}`.replace('"nodes"', '"nodes'))).toBeNull();
  });
});
