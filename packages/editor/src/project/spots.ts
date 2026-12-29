/** Finds the places that the engine names, such as `nodes[3].body.shapes[0]`, in the files of a project, to show or change them. */
import { type FileError, kindOf, readFile, readProject, type Place, type ProjectFile } from 'triangle/files';
import { changeNode, type EditNode, findNode, type SceneModel, withKey, writeModel } from './nodes.ts';
import { type Doc, type OpenProject, PROJECT_FILE } from './project.ts';

export type Step = string | number;

const isObject = (value: unknown): value is Readonly<Record<string, unknown>> => typeof value === 'object' && value !== null && !Array.isArray(value);
const inside = (value: unknown, step: Step): unknown => (value as Readonly<Record<Step, unknown>> | null | undefined)?.[step];

/** The keys and numbers of a path. What is in the value decides where a key ends, since those of files have dots in them. */
export function stepsOf(value: unknown, path: string): Step[] {
  const steps: Step[] = [];
  let [rest, at] = [path, value];
  while (rest !== '') {
    const [index, number] = /^\[(\d+)\]/.exec(rest) ?? [];
    let step: Step;
    if (index !== undefined) {
      step = Number(number);
      rest = rest.slice(index.length);
    } else {
      const keys = isObject(at) ? Object.keys(at) : [];
      const own = keys.filter((key) => key !== '' && rest.startsWith(key) && /^(?:$|[.[])/.test(rest.slice(key.length))).sort((a, b) => b.length - a.length)[0];
      step = own ?? (/^[^.[]+/.exec(rest)?.[0] || rest);
      rest = rest.slice(step.length);
    }
    rest = rest.replace(/^\./, '');
    steps.push(step);
    at = inside(at, step);
  }
  return steps;
}

export const valueAt = (value: unknown, steps: readonly Step[]): unknown => steps.reduce(inside, value);

/** The same value with a change at one place. `undefined` takes out what is there. */
export function changeAt(value: unknown, [step, ...rest]: readonly Step[], change: (value: unknown) => unknown): unknown {
  if (step === undefined) return change(value);
  const before = inside(value, step);
  const next = changeAt(before, rest, change);
  if (next === before) return value;
  if (Array.isArray(value)) return next === undefined ? value.toSpliced(step as number, 1) : value.with(step as number, next);
  return isObject(value) ? withKey(value, String(step), next) : value;
}

/** Where a place is in the text of a JSON file. If it isn't there, that is the last part of the way that is. */
export function offsetIn(text: string, steps: readonly Step[]): number {
  let at = 0;
  const skip = (): void => { while (/\s/.test(text[at] ?? '')) at += 1; };
  const passText = (): string => {
    const from = at;
    for (at += 1; at < text.length && text[at] !== '"'; at += 1) if (text[at] === '\\') at += 1;
    at += 1;
    return text.slice(from, at);
  };
  const pass = (): void => {
    skip();
    if (text[at] === '"') return void passText();
    let depth = 0;
    for (; at < text.length; at += 1) {
      const letter = text[at]!;
      if (letter === '"') { passText(); at -= 1; }
      else if (letter === '{' || letter === '[') depth += 1;
      else if (letter === '}' || letter === ']') { if (depth === 0) return; depth -= 1; if (depth === 0) { at += 1; return; } }
      else if (depth === 0 && /[,\s]/.test(letter)) return;
    }
  };
  skip();
  let best = at;
  for (const step of steps) {
    skip();
    const isList = typeof step === 'number';
    if (text[at] !== (isList ? '[' : '{')) return best;
    at += 1;
    for (let index = 0; ; index += 1) {
      skip();
      const from = at;
      if (isList) {
        if (index === step) { best = from; break; }
      } else {
        if (text[at] !== '"') return best;
        const key = passText();
        skip();
        at += 1;
        if (key === JSON.stringify(step)) { best = from; break; }
      }
      pass();
      skip();
      if (text[at] !== ',') return best;
      at += 1;
    }
  }
  return best;
}

/** Takes out what other editors allow in JSON: comments, and commas after the last item. Null if it still can't be read. */
export function repaired(text: string): string | null {
  const next = text.replace(/("(?:\\.|[^"\\\n])*")|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, (_all, words: string | undefined) => words ?? '')
    .replace(/("(?:\\.|[^"\\\n])*")|,(?=\s*[}\]])/g, (_all, words: string | undefined) => words ?? '');
  try {
    JSON.parse(next);
    return next === text ? null : next;
  } catch {
    return null;
  }
}

export interface Spot {
  readonly file: string;
  /** The node that it is on, in a scene or a prefab. */
  readonly node: EditNode | null;
  /** The description of the node, or else all of the file. */
  readonly whole: unknown;
  /** From `whole` on. */
  readonly path: string;
  readonly steps: readonly Step[];
  /** The file as a change would make it. */
  readonly changed: (change: (whole: unknown) => unknown) => unknown;
  readonly change: (label: string, change: (whole: unknown) => unknown) => void;
}

/** A place on a node, by its path in the description of the node. */
export function spotOnNode(open: OpenProject, file: string, id: string, path: string): Spot | null {
  const doc = open.scene(file);
  const node = findNode(doc.value.peek().nodes, id);
  if (node === null) return null;
  const { def } = node;
  const model = (change: (whole: unknown) => unknown): SceneModel => {
    const now = doc.value.peek();
    const nodes = changeNode(now.nodes, id, (each) => { const next = change(each.def) as EditNode['def']; return next === each.def ? each : { ...each, def: next }; });
    return nodes === now.nodes || findNode(nodes, id) === findNode(now.nodes, id) ? now : { ...now, nodes };
  };
  return {
    file, node, whole: def, path, steps: stepsOf(def, path),
    changed: (change) => writeModel(model(change)),
    change: (label, change) => open.history.change(doc, label, model(change)),
  };
}

/** Null for what can't be read, or isn't there. */
export function spotAt(open: OpenProject, { file, path }: Pick<Place, 'file' | 'path'>, depth = 0): Spot | null {
  if (!open.has(file)) return null;
  const kind = kindOf(file);
  try {
    if (kind === 'scene' || kind === 'prefab') {
      const { nodes } = open.scene(file).value.peek();
      let [, start, rest = ''] = /^(nodes\[\d+\]|node(?=[.[]|$))\.?(.*)$/.exec(path) ?? [];
      if (start === undefined) return null;
      let node = nodes[start === 'node' ? 0 : Number(/\d+/.exec(start)![0])];
      for (;;) {
        if (node === undefined) return null;
        const [below, index, after = ''] = /^children\[(\d+)\]\.?(.*)$/.exec(rest) ?? [];
        const [part] = /^\w+/.exec(rest) ?? [];
        // What an instance doesn't say itself is in its prefab.
        if (node.def.prefab !== undefined && part !== undefined && part !== 'prefab' && !(part in node.def) && depth < 20 && open.has(node.def.prefab)) return spotAt(open, { file: node.def.prefab, path: `node.${rest}` }, depth + 1);
        if (below === undefined) return spotOnNode(open, file, node.id, rest);
        node = node.children[Number(index)];
        rest = after;
      }
    }
    if (kind !== 'sheet' && kind !== 'json' && file !== PROJECT_FILE) return null;
    const doc = open.json<object>(file) as Doc<unknown>;
    const whole = doc.value.peek();
    return {
      file, node: null, whole, path, steps: stepsOf(whole, path),
      changed: (change) => change(doc.value.peek()),
      change: (label, change) => open.history.change(doc, label, change(doc.value.peek())),
    };
  } catch {
    return null;
  }
}

/** Whether the file is fine after a change, or at least what the place is about. */
export function helps(open: OpenProject, { file, node, path, changed }: Spot, change: (whole: unknown) => unknown): boolean {
  try {
    const json = changed(change);
    if (file === PROJECT_FILE) readProject(json as ProjectFile, file);
    else readFile(file, kindOf(file) as Parameters<typeof readFile>[1], JSON.stringify(json));
    return true;
  } catch (error) {
    const { place } = error as Partial<FileError>;
    if (place == null) return false;
    // There can be a second mistake, which has nothing to do with this one.
    if (node !== null) {
      const other = spotAt(open, place)?.node;
      return other != null && other.id !== node.id;
    }
    const around = path.replace(/(\.[^.[]*|\[\d+\])$/, '');
    return !place.path.startsWith(around) && !around.startsWith(place.path);
  }
}
