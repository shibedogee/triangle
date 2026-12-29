import * as esbuild from 'esbuild';
import { UI_TYPES } from 'triangle/files';
import { expect, test } from 'vitest';
import { buildScripts } from '../../scripts/src/index.ts';
import { type Language, starterScript } from '../src/project/templates.ts';

test('a new script extends the class of its node, and does something', () => {
  expect(starterScript('ts', 'start', 'Button')).toBe(`import { Button, Debug } from 'incline';

export default class Start extends Button {
  override onClick() {
    Debug.log('Clicked');
  }
}
`);
  expect(starterScript('js', 'name', 'TextInput')).toContain("import { Debug, TextInput } from 'incline';\n\nexport default class Name extends TextInput {\n  onSubmit(text) {\n    Debug.log(text);");
  expect(starterScript('coffee', 'slider', 'Slider')).toBe(`import { Debug, Slider } from 'incline'

export default class SliderScript extends Slider
  onChange: ->
    Debug.log @value
`);
  expect(starterScript('ts', 'one')).toMatch(/^import \{ expose, Node2D \} from 'incline';\n\nexport default class One extends Node2D \{\n {2}@expose speed = 1;/);
});

test('all of them can be built', async () => {
  const files = new Map<string, string>((['ts', 'js', 'coffee'] satisfies Language[]).flatMap((language) =>
    (['Node2D', ...UI_TYPES] as const).map((type) => [`${type}.${language}`, starterScript(language, type, type)] as const)));
  const { warnings } = await buildScripts({ esbuild, scripts: [...files.keys()], read: async (path) => files.get(path) ?? null, incline: './incline.js' });
  expect(warnings).toEqual([]);
});
