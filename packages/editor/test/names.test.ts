import { expect, test } from 'vitest';
import type { NodeDef } from 'triangle/files';
import { elementsByName, namedIn } from '../src/scripts/names.ts';

const scene = (...nodes: NodeDef[]) => namedIn(JSON.stringify({ format: 1, name: 'A', nodes }));

test('scripts know the elements of all scenes and prefabs by their names', () => {
  const files = new Map([
    ['a.scene', scene(
      { name: 'Player', children: [{ name: 'Coins', type: 'Label' }] },
      { name: 'Start', type: 'Button' }, { name: 'Both', type: 'Label' }, { name: 'Lamp', type: 'Panel' }, { name: 'Lamp', light: {} },
      // The scene only says what is different about the words in the prefab.
      { name: 'Welcome', prefab: 'dialog.prefab', children: [{ name: 'Words', text: 'Hello' }, { name: 'More', type: 'Button' }] },
      { name: 'Lost', prefab: 'none.prefab' },
    )],
    ['b.scene', scene({ name: 'Both', type: 'Button' })],
    ['dialog.prefab', namedIn(JSON.stringify({ format: 1, node: { name: 'Dialog', type: 'Panel', children: [{ name: 'Words', type: 'Label' }] } }))],
    ['broken.scene', namedIn('{')],
  ]);
  expect(Object.fromEntries(elementsByName(files))).toEqual({
    Coins: ['Label'], Start: ['Button'], Both: ['Label', 'Button'], Welcome: ['Panel'], More: ['Button'], Dialog: ['Panel'], Words: ['Label'],
  });
});
