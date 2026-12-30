import { dartTools } from '@triangle/dart/node';
import * as esbuild from 'esbuild';
import { UI_TYPES } from 'triangle/files';
import { expect, test } from 'vitest';
import { buildScripts } from '../../scripts/src/index.ts';
import { emptyScript, LANGUAGES, SPAWNER, starterScript } from '../src/project/starters.ts';

test('a new script extends the class of its node, and does something', () => {
  expect(starterScript('ts', 'start', 'Button')).toBe(`/** What this node does. */
export default class Start extends Button {
  override onClick() {
    Debug.log('Clicked');
  }
}
`);
  expect(starterScript('js', 'name', 'TextInput')).toBe("/** What this node does. */\nexport default class Name extends TextInput {\n  onSubmit(text) {\n    Debug.log(text);\n  }\n}\n");
  expect(starterScript('coffee', 'slider', 'Slider')).toBe(`#** What this node does.
export default class SliderScript extends Slider
  onChange: ->
    Debug.log @value
`);
  expect(starterScript('dart', 'name', 'TextInput')).toBe('/// What this node does.\nclass Name extends TextInput {\n  @override\n  void onSubmit(String text) {\n    Debug.log(text);\n  }\n}\n');
  expect(starterScript('ts', 'one')).toMatch(/^\/\*\* What this node does\. \*\/\nexport default class One extends Node2D \{\n {2}\/\*\* Radians per second\. \*\/\n {2}@expose speed = 1;/);
});

test('a new script whose name is one of Incline gets another, so that it can use both', () => {
  expect(starterScript('ts', 'debug', 'Button')).toMatch(/export default class DebugScript extends Button/);
  expect(starterScript('coffee', 'input')).toMatch(/export default class InputScript extends Node2D/);
});

test('an empty script has only its class', () => {
  expect(LANGUAGES.map(([language]) => emptyScript(language, 'spawner'))).toEqual([
    'export default class Spawner extends Node2D {}\n', 'export default class Spawner extends Node2D {}\n', 'export default class Spawner extends Node2D\n', 'class Spawner extends Node2D {}\n',
  ]);
});

test('all of them can be built', async () => {
  const files = new Map<string, string>(LANGUAGES.flatMap(([language]) => [
    ...(['Node2D', ...UI_TYPES] as const).map((type) => [`${type}.${language}`, starterScript(language, type, type)] as const),
    [`empty.${language}`, emptyScript(language, 'empty')], [`spawner.${language}`, SPAWNER[language]],
  ]));
  const { warnings } = await buildScripts({ esbuild, dart: dartTools, scripts: [...files.keys()], read: async (path) => files.get(path) ?? null, incline: './incline.js' });
  expect(warnings).toEqual([]);
});
