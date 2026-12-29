/** The settings of a node that a timeline can change, by the names that scripts have for them. */
import type { NodeDef } from 'triangle/files';
import type { TimelineValue } from 'triangle/editor';
import { type Field, type PartName, PARTS, partsOf } from '../parts.ts';
import { isEqual, withKey } from '../project/nodes.ts';

export interface Animatable {
  /** As scripts write it after the node, such as `sprite.tint`. */
  readonly property: string;
  /** Null for what every node has. */
  readonly part: PartName | null;
  /** Where the value is in the description. Of a pair, `index` is the one of the two that counts. */
  readonly key: string;
  readonly index?: 0 | 1;
  readonly field: Field;
}

const OWN: readonly Field[] = [
  { key: 'position', label: 'Position', kind: 'pair', unit: 'm', default: [0, 0] },
  { key: 'rotation', label: 'Rotation', kind: 'number', unit: '°', default: 0, step: 1 },
  { key: 'scale', label: 'Scale', kind: 'pair', default: [1, 1], step: 0.05 },
  { key: 'skew', label: 'Skew', kind: 'number', unit: '°', default: 0, step: 1 },
  { key: 'opacity', label: 'Opacity', kind: 'number', default: 1, min: 0, max: 1, step: 0.05 },
  { key: 'visible', label: 'Visible', kind: 'boolean', default: true },
  { key: 'z', label: 'Z', kind: 'number', default: 0, step: 1 },
];

/** Of the settings of a part, those that a running game can change under the same name. */
const KEYS: Partial<Readonly<Record<PartName, readonly string[]>>> = {
  sprite: ['tint', 'alpha', 'anchor', 'flipX', 'flipY', 'frame', 'blend'],
  text: ['text', 'visibleLetters', 'color', 'size', 'wrap'],
  tilemap: ['tint', 'alpha'],
  particles: ['active', 'rate', 'acceleration'],
  trail: ['lifetime'],
  drawing: ['alpha'],
  parallax: ['factor', 'drift'],
  light: ['color', 'intensity', 'radius', 'height', 'angle', 'shadows'],
  camera: ['zoom', 'smoothing', 'deadZone'],
  body: ['gravityScale', 'linearDamping', 'angularDamping'],
  follower: ['progress', 'speed', 'rotate', 'active'],
  agent: ['speed'],
  audio: ['volume', 'pitch'],
  ui: ['color', 'text', 'fontSize', 'value', 'checked', 'enabled', 'gap', 'padding', 'corner'],
};

/** Pairs whose halves have names of their own at runtime. */
const HALVES: readonly { readonly part: PartName; readonly key: string; readonly names: readonly (readonly [name: string, label: string])[]; readonly needed: boolean }[] = [
  { part: 'ui', key: 'offset', names: [['x', 'Offset X'], ['y', 'Offset Y']], needed: false },
  { part: 'ui', key: 'size', names: [['width', 'Width'], ['height', 'Height']], needed: true },
];

type Values = Readonly<Record<string, unknown>>;
const holderOf = (def: Partial<NodeDef>, part: PartName | null): Values => (part === null ? def : def[part] ?? {}) as Values;

/** Everything that can be animated about a node. `whole` is its description with what it has from a prefab. */
export function animatables(whole: NodeDef): Animatable[] {
  const hasPlace = whole.ui === undefined;
  // Shapes of bodies can't be scaled, and a node on a path has its place from there.
  const own = OWN.filter(({ key }) => (key === 'position' || key === 'rotation' ? hasPlace : key === 'scale' || key === 'skew' ? hasPlace && whole.body === undefined : true));
  const list: Animatable[] = own.map((field) => ({ property: field.key, part: null, key: field.key, field }));
  for (const part of partsOf(whole)) {
    const settings = holderOf(whole, part);
    for (const key of KEYS[part] ?? []) {
      const field = PARTS[part].fields.find((each) => each.key === key)!;
      // A picture that is cut out by hand has no name that a key could hold.
      const isRectangle = key === 'frame' && typeof settings.frame === 'object';
      if ((field.when?.(settings) ?? true) && !isRectangle) list.push({ property: `${part}.${key}`, part, key, field });
    }
    for (const { part: owner, key, names, needed } of HALVES) {
      if (owner !== part || (needed && settings[key] === undefined)) continue;
      const { default: first, ...field } = PARTS[part].fields.find((each) => each.key === key)!;
      names.forEach(([name, label], index) => list.push({
        property: `${part}.${name}`, part, key, index: index as 0 | 1,
        field: { ...field, label, kind: 'number', ...(Array.isArray(first) && { default: first[index] as unknown }) },
      }));
    }
  }
  return list;
}

/** The one with this name. `position.x` and the like are the halves of a pair. */
export function animatable(whole: NodeDef, property: string): Animatable | null {
  const list = animatables(whole);
  const found = list.find((each) => each.property === property);
  if (found !== undefined) return found;
  const [, base, axis] = /^(.*)\.([xy])$/.exec(property) ?? [];
  const pair = list.find((each) => each.property === base && each.field.kind === 'pair');
  if (pair === undefined) return null;
  const index = axis === 'x' ? 0 : 1;
  const { default: first, ...field } = pair.field;
  return { ...pair, property, index, field: { ...field, label: `${field.label} ${axis!.toUpperCase()}`, kind: 'number', ...(Array.isArray(first) && { default: first[index] as unknown }) } };
}

/** What a description says, or else its prefab or the engine. Undefined if only the running game knows. */
export function readValue({ part, key, index, field }: Animatable, def: NodeDef, inherited: Partial<NodeDef> = {}): TimelineValue | undefined {
  const value = holderOf(def, part)[key] ?? holderOf(inherited, part)[key];
  if (value === undefined) return field.default as TimelineValue | undefined;
  return (index === undefined ? value : (value as readonly unknown[])[index]) as TimelineValue;
}

const put = (def: NodeDef, part: PartName | null, key: string, value: unknown): NodeDef =>
  part === null ? withKey(def, key, value) : withKey(def, part, withKey(holderOf(def, part), key, value));

/** The description with another value. */
export function writeValue(target: Animatable, def: NodeDef, value: TimelineValue, inherited: Partial<NodeDef> = {}): NodeDef {
  const { part, key, index } = target;
  // Between two keys there are halves, but no half letters.
  const fine = key === 'visibleLetters' ? Math.max(Math.floor(value as number), 0) : value;
  if (isEqual(readValue(target, def, inherited), fine)) return def;
  if (index === undefined) return put(def, part, key, fine);
  const both = [...((holderOf(def, part)[key] ?? holderOf(inherited, part)[key] ?? [0, 0]) as readonly number[])];
  both[index] = fine as number;
  return put(def, part, key, both);
}

/** Takes a value back to what `from` says, and leaves the other half of a pair as it is. */
export function restoreValue(target: Animatable, def: NodeDef, from: NodeDef): NodeDef {
  const { part, key, index } = target;
  const before = holderOf(from, part)[key];
  let value = before;
  if (index !== undefined) {
    const now = holderOf(def, part)[key] as readonly number[] | undefined;
    if (now === undefined) return def;
    const first = (before ?? [0, 0]) as readonly number[];
    const both = index === 0 ? [first[0], now[1]] : [now[0], first[1]];
    value = isEqual(both, first) ? before : both;
  }
  const next = put(def, part, key, value);
  // A part that is only there because of the timeline goes again.
  if (part !== null && from[part] === undefined && Object.keys(holderOf(next, part)).length === 0) return withKey(next, part, undefined);
  return next;
}
