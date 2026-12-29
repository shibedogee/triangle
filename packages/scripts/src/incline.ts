/** What every script has of Incline without importing it. */

/** All values that the engine gives to scripts. A test compares them with the engine. */
export const INCLINE_NAMES = [
  'Assets', 'Audio', 'Button', 'Calc', 'Color', 'Column', 'Debug', 'Device', 'Display', 'Easing', 'Effects', 'Events',
  'expose', 'Game', 'Graphics', 'Grid', 'Host', 'Input', 'Label', 'Lighting', 'Navigation', 'Node2D', 'NodePool', 'Noise',
  'Panel', 'Physics', 'Picture', 'ProgressBar', 'Random', 'Rect', 'Row', 'Save', 'SceneNode', 'Scenes', 'ScrollArea',
  'Settings', 'ShaderEffect', 'Signal', 'Slider', 'StateMachine', 'TextInput', 'Time', 'Toggle', 'Tweens', 'Ui',
  'UiElement', 'Vec2',
] as const;

/** The developer's own words for a script that imports Incline anyway. It is neither an error nor a warning. */
export const ALREADY_IMPORTED = 'Engine classes are already imported, so this is ignored.';

/** Comments, texts, and the imports of Incline that bring no name of their own, such as `* as incline`. */
const PIECES = /\/\*[\s\S]*?\*\/|\/\/.*|"(?:\\[\s\S]|[^"\\\n])*"|'(?:\\[\s\S]|[^'\\\n])*'|`(?:\\[\s\S]|[^`\\])*`|(?<![\w$.#])import\s*(?:(?:type\s*)?\{([^}]*)\}\s*from\s*)?(["'])incline\2/g;

/**
 * Where a script imports something of Incline that it has anyway, or -1. An import that gives a new name to
 * something does have a use.
 *
 * This doesn't know patterns, so a quote in one can hide an import from it. It is only for a message.
 */
export function needlessImport(js: string): number {
  if (!js.includes('incline')) return -1;
  for (const { index, 0: piece, 1: names = '' } of js.matchAll(PIECES)) {
    if (piece.startsWith('import') && !/\bas\b/.test(names.replace(/\/\*[\s\S]*?\*\/|\/\/.*/g, ''))) return index;
  }
  return -1;
}
