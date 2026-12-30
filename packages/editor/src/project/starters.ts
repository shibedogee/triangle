/** The scripts that the editor writes for someone: what a new script starts with, and that of a spawner. */
import { INCLINE_NAMES } from '@triangle/scripts';
import type { NodeType } from 'triangle/files';

export type Language = 'ts' | 'js' | 'coffee' | 'dart';
export const LANGUAGES: readonly (readonly [ending: Language, name: string])[] = [['ts', 'TypeScript'], ['js', 'JavaScript'], ['coffee', 'CoffeeScript'], ['dart', 'Dart']];

/** The name of the class in a script of this name. A class can't extend one with its own name, and would hide what Incline has under that name. */
function classOf(name: string): string {
  const Name = name.replace(/(^|[^a-z0-9]+)([a-z0-9])/gi, (_, __, letter: string) => letter.toUpperCase()).replace(/^\d/, '_$&') || 'Script';
  return (INCLINE_NAMES as readonly string[]).includes(Name) ? `${Name}Script` : Name;
}

/** What a new script does, for each kind of node that it can be for. The hook, its argument, and the line in it. */
const STARTS: Partial<Readonly<Record<NodeType, readonly [hook: string, line: string, argument?: readonly [name: string, type: string]]>>> = {
  Button: ['onClick', "Debug.log('Clicked');"],
  Toggle: ['onChange', 'Debug.log(this.checked);'],
  Slider: ['onChange', 'Debug.log(this.value);'],
  TextInput: ['onSubmit', 'Debug.log(text);', ['text', 'string']],
};

/** What a new script for such a node starts with, in words. */
export const startOf = (type: NodeType = 'Node2D'): string => (type === 'Node2D' ? 'Node behavior (onReady, onUpdate)' : `${type} behavior (${STARTS[type]?.[0] ?? 'onReady'})`);

/** A new script: the smallest one that does something. `type` is what its nodes are. */
export function starterScript(language: Language, name: string, type: NodeType = 'Node2D'): string {
  const Name = classOf(name);
  const isElement = type !== 'Node2D';
  const [hook, line, [argument, argumentType] = []] = isElement ? (STARTS[type] ?? ['onReady', '']) : ['onUpdate', 'this.rotation += this.speed * dt;', ['dt', 'number'] as const];
  if (language === 'coffee') {
    const field = isElement ? '' : "  @exposed: ['speed']\n  #** Radians per second.\n  speed: 1\n\n  onReady: ->\n\n";
    const body = line.replaceAll('this.', '@').replace(';', '').replace(/^Debug\.log\((.*)\)$/, 'Debug.log $1');
    return `#** What this node does.\nexport default class ${Name} extends ${type}\n${field}  ${hook}: ${argument ? `(${argument}) ` : ''}->\n${body && `    ${body}\n`}`;
  }
  if (language === 'dart') {
    const field = isElement ? '' : '  /// Radians per second.\n  @expose\n  double speed = 1;\n\n  @override\n  void onReady() {}\n\n';
    const given = argument === undefined ? '' : `${argumentType === 'number' ? 'double' : 'String'} ${argument}`;
    return `/// What this node does.\nclass ${Name} extends ${type} {\n${field}  @override\n  void ${hook}(${given}) {${line && `\n    ${line.replaceAll('this.', '')}\n  `}}\n}\n`;
  }
  const over = language === 'ts' ? 'override ' : '';
  const field = isElement ? '' : `  /** Radians per second. */\n  @expose speed = 1;\n\n  ${over}onReady() {}\n\n`;
  const typed = argument === undefined ? '' : language === 'ts' ? `${argument}: ${argumentType}` : argument;
  return `/** What this node does. */\nexport default class ${Name} extends ${type} {\n${field}  ${over}${hook}(${typed}) {${line && `\n    ${line}\n  `}}\n}\n`;
}

/** A script with nothing but its class, which it needs to be one. */
export function emptyScript(language: Language, name: string, type: NodeType = 'Node2D'): string {
  const Name = classOf(name);
  if (language === 'coffee') return `export default class ${Name} extends ${type}\n`;
  return `${language === 'dart' ? '' : 'export default '}class ${Name} extends ${type} {}\n`;
}

/** What a spawner does, in each language. */
export const SPAWNER: Readonly<Record<Language, string>> = {
  ts: `/** Creates copies of a prefab where it is, one after the other. */
export default class Spawner extends Node2D {
  /** What it creates. */
  @expose({ type: 'prefab' }) prefab: string | null = null;
  /** The time from one to the next. */
  @expose({ min: 0.05, unit: 's' }) interval = 1;
  /** How many there can be at the same time. */
  @expose({ min: 1, step: 1 }) most = 10;

  override onReady() {
    if (this.prefab === null) return;
    const pool = new NodePool(this.prefab, { max: this.most });
    this.every(this.interval, () => pool.take({ position: this.worldPosition }));
  }
}
`,
  js: `/** Creates copies of a prefab where it is, one after the other. */
export default class Spawner extends Node2D {
  /** What it creates. */
  @expose({ type: 'prefab' }) prefab = null;
  /** The time from one to the next. */
  @expose({ min: 0.05, unit: 's' }) interval = 1;
  /** How many there can be at the same time. */
  @expose({ min: 1, step: 1 }) most = 10;

  onReady() {
    if (this.prefab === null) return;
    const pool = new NodePool(this.prefab, { max: this.most });
    this.every(this.interval, () => pool.take({ position: this.worldPosition }));
  }
}
`,
  coffee: `#** Creates copies of a prefab where it is, one after the other.
export default class Spawner extends Node2D
  @exposed:
    prefab: { type: 'prefab' }
    interval: { min: 0.05, unit: 's' }
    most: { min: 1, step: 1 }
  #** What it creates.
  prefab: null
  #** The time from one to the next.
  interval: 1
  #** How many there can be at the same time.
  most: 10

  onReady: ->
    return unless @prefab?
    pool = new NodePool @prefab, max: @most
    @every @interval, => pool.take position: @worldPosition
`,
  dart: `/// Creates copies of a prefab where it is, one after the other.
class Spawner extends Node2D {
  /// What it creates.
  @Expose(type: .prefab)
  String? prefab;

  /// The time from one to the next.
  @Expose(min: 0.05, unit: 's')
  double interval = 1;

  /// How many there can be at the same time.
  @Expose(min: 1, step: 1)
  int most = 10;

  @override
  void onReady() {
    final what = prefab;
    if (what == null) return;
    final pool = NodePool(what, max: most);
    every(interval, () => pool.take(position: worldPosition));
  }
}
`,
};
