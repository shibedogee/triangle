import { dartTools } from '@triangle/dart/node';
import * as esbuild from 'esbuild';
import { UI_TYPES } from 'triangle/files';
import { expect, test } from 'vitest';
import { buildScripts } from '../../scripts/src/index.ts';
import { type Language, starterScript } from '../src/project/templates.ts';

test('a new script extends the class of its node, and does something', () => {
  expect(starterScript('ts', 'start', 'Button')).toBe(`export default class Start extends Button {
  override onClick() {
    Debug.log('Clicked');
  }
}
`);
  expect(starterScript('js', 'name', 'TextInput')).toBe("export default class Name extends TextInput {\n  onSubmit(text) {\n    Debug.log(text);\n  }\n}\n");
  expect(starterScript('coffee', 'slider', 'Slider')).toBe(`export default class SliderScript extends Slider
  onChange: ->
    Debug.log @value
`);
  expect(starterScript('dart', 'name', 'TextInput')).toBe('class Name extends TextInput {\n  @override\n  void onSubmit(String text) {\n    Debug.log(text);\n  }\n}\n');
  expect(starterScript('ts', 'one')).toMatch(/^export default class One extends Node2D \{\n {2}@expose speed = 1;/);
});

test('a new script whose name is one of Incline gets another, so that it can use both', () => {
  expect(starterScript('ts', 'debug', 'Button')).toMatch(/^export default class DebugScript extends Button/);
  expect(starterScript('coffee', 'input')).toMatch(/^export default class InputScript extends Node2D/);
});

test('all of them can be built', async () => {
  const files = new Map<string, string>((['ts', 'js', 'coffee', 'dart'] satisfies Language[]).flatMap((language) =>
    (['Node2D', ...UI_TYPES] as const).map((type) => [`${type}.${language}`, starterScript(language, type, type)] as const)));
  const { warnings } = await buildScripts({ esbuild, dart: dartTools, scripts: [...files.keys()], read: async (path) => files.get(path) ?? null, incline: './incline.js' });
  expect(warnings).toEqual([]);
});
