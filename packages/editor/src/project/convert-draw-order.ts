/** Projects from before v1.0 could have draw orders with fractions. Now they are whole numbers, see `asDrawOrder`. */
import { asDrawOrder, DRAW_ORDERS, kindOf } from 'triangle/files';
import type { Left } from './convert-script.ts';
import { formatJson } from './format.ts';
import { PROJECT_FILE } from './project.ts';

/** A layer or a node as it is in a file, or a key of a timeline, and which of its values is a draw order. */
interface Holder {
  readonly of: Record<string, unknown>;
  readonly key: 'z' | 'value';
  readonly name: string;
  readonly path: string;
}

/** The largest factor that is tried. Drags in the editor have made tenths, and hundredths are seldom typed. */
const MOST = 1000;

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const listOf = (value: unknown): readonly Record<string, unknown>[] => (Array.isArray(value) ? value.filter(isObject) : []);

function* ofNode(node: Record<string, unknown>, path: string): Generator<Holder> {
  const name = String(node.name);
  if (typeof node.z === 'number') yield { of: node, key: 'z', name, path };
  const animations = isObject(node.timeline) && isObject(node.timeline.animations) ? Object.values(node.timeline.animations).filter(isObject) : [];
  for (const track of animations.flatMap(({ tracks }) => listOf(tracks))) {
    if (track.property !== 'z') continue;
    for (const key of listOf(track.keys)) if (typeof key.value === 'number') yield { of: key, key: 'value', name, path };
  }
  for (const child of listOf(node.children)) yield* ofNode(child, path);
}

/** The smallest factor that makes all of them whole, or null if there is none or they would get too large. */
function factorFor(orders: readonly number[]): number | null {
  const most = Math.max(...orders.map(Math.abs));
  for (let factor = 2; factor <= MOST && most * factor <= DRAW_ORDERS.max; factor += 1) {
    if (orders.every((z) => Math.abs(z * factor - Math.round(z * factor)) < 1e-6)) return factor;
  }
  return null;
}

/**
 * `files` are the texts of the project's own file and of all scenes, prefabs and scripts. The result has those that
 * change. Everything grows by the same factor, which changes nothing in the picture. But a script that
 * sets a draw order would no longer fit to that. Then they are rounded, and `left` lists them.
 */
export function convertDrawOrders(files: ReadonlyMap<string, string>): { readonly files: ReadonlyMap<string, string>; readonly left: readonly Left[] } {
  const read = new Map<string, Record<string, unknown>>();
  const holders: Holder[] = [];
  for (const [path, text] of files) {
    if ((path !== PROJECT_FILE && !['scene', 'prefab'].includes(kindOf(path))) || !/"(?:z|value)"/.test(text)) continue;
    try {
      const file: unknown = JSON.parse(text);
      if (!isObject(file)) continue;
      read.set(path, file);
      for (const layer of listOf(file.layers)) if (typeof layer.z === 'number') holders.push({ of: layer, key: 'z', name: String(layer.name), path });
      for (const node of [file.node, ...listOf(file.nodes)].filter(isObject)) holders.push(...ofNode(node, path));
    } catch { /* It is reported when it is opened. */ }
  }
  const orderOf = ({ of, key }: Holder): number => of[key] as number;
  if (holders.every((holder) => asDrawOrder(orderOf(holder)) === orderOf(holder))) return { files: new Map(), left: [] };

  const isInScripts = [...files].some(([path, text]) => kindOf(path) === 'script' && /[.@]z\b|\bz\s*[:=](?!=)|['"]z['"]/.test(text));
  const factor = isInScripts ? null : factorFor(holders.map(orderOf));
  const changed = new Set<string>();
  const left: Left[] = [];
  for (const holder of holders) {
    const { of, key, name, path } = holder;
    const before = orderOf(holder);
    const after = factor === null ? asDrawOrder(before) : Math.round(before * factor);
    if (after === before) continue;
    of[key] = after;
    changed.add(path);
    if (factor === null) left.push({ path, line: 0, text: `the draw order of “${name}” is ${after} now, not ${before}, since it has to be a whole number. See whether it is still in front of the right things` });
  }
  return { files: new Map([...changed].map((path) => [path, formatJson(read.get(path))])), left };
}
