import { expect, test } from 'vitest';
import type { NodeDef } from 'triangle/files';
import { nodesByName, namedIn, namesFile } from '../src/scripts/names.ts';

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
  expect(Object.fromEntries(nodesByName(files))).toEqual({
    Coins: ['Label'], Start: ['Button'], Both: ['Label', 'Button'], Welcome: ['Panel'], More: ['Button'], Dialog: ['Panel'], Words: ['Label'],
  });
});

test('the textures of cameras are offered along with the files', () => {
  const scenes = new Map([['a.scene', scene({ name: 'Above', camera: { texture: { name: 'Map', width: 80, height: 48 } } }, { name: 'MainCamera', camera: {} })]]);
  const file = namesFile({ format: 1, name: 'Test', startScene: 'a.scene', display: {} }, ['a.scene', 'b.png'], scenes);
  expect(file).toContain(`assets: "a.scene" | "b.png" | "camera:Map";`);
});

test('the regions of all sounds are offered, and their events tell what they are about', () => {
  const audio = { clips: { 'a.ogg': { regions: { intro: { from: 0, to: 1 }, 'the end': { from: 1, to: 2, event: 'over' } } }, 'b.ogg': {}, 'c.ogg': { regions: { intro: { from: 2, to: 3, event: 'over' } } } } };
  const file = namesFile({ format: 1, name: 'Test', startScene: 'a.scene', display: {}, audio }, [], new Map());
  expect(file).toContain('    regions: "intro" | "the end";');
  expect(file).toContain(`  interface GameEvents {\n    "over": import('incline').RegionEvent;\n  }`);
});

test('nodes with a script are known as its class, if it is there, and all others by their names only', () => {
  const scenes = new Map([
    ['a.scene', scene(
      { name: 'Player', script: { file: 'player.js' } }, { name: 'Gone', script: { file: 'gone.js' } }, { name: 'Rock' },
      { name: 'Volume', type: 'Slider', script: { file: 'volume.coffee' } }, { name: 'First', prefab: 'coin.prefab' }, { name: 'Coins', type: 'Label' },
    )],
    ['coin.prefab', namedIn(JSON.stringify({ format: 1, node: { name: 'Coin', script: { file: 'coin.ts' } } }))],
  ]);
  const file = namesFile({ format: 1, name: 'Test', startScene: 'a.scene', display: {} }, ['player.js', 'volume.coffee', 'coin.ts'], scenes);
  expect(file).toContain(`  interface ProjectNodes {
    "Player": import("./player.js").default;
    "Volume": import("./volume.coffee").default;
    "First": import("./coin.ts").default;
    "Coins": import('incline').Label;
    "Coin": import("./coin.ts").default;
  }`);
  expect(file).toContain('nodes: "Player" | "Gone" | "Rock" | "Volume" | "First" | "Coins" | "Coin";');
});
