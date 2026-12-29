import { expect, test } from 'vitest';
import { hasSetting, type NodeDef, UI_SETTINGS } from 'triangle/files';
import { Color, type incline } from 'triangle/editor';
import { startTestGame } from '../../engine/test/runtime/fakes.ts';
import { ELEMENT_ORDER, ELEMENT_PLACE, ELEMENTS, type Field } from '../src/parts.ts';
import { type EditNode, findNear, fromDef } from '../src/project/nodes.ts';
import { holderFor } from '../src/scene/prefabs.ts';

test.each(ELEMENT_ORDER)('the inspector shows all settings of a %s and no others, with the first values of the engine', async (type) => {
  const fields: readonly Field[] = [...Object.values(ELEMENT_PLACE), ...ELEMENTS[type].fields];
  expect(fields.map(({ key }) => key).toSorted()).toEqual(UI_SETTINGS.filter((key) => hasSetting(type, key)).toSorted());
  const { game } = await startTestGame({ nodes: [{ name: 'A', type }] });
  const element = game.scene.find<incline.UiElement>('A')! as unknown as Record<string, unknown>;
  for (const { key, kind, default: first } of fields) {
    if (first === undefined) continue;
    const value = element[key];
    expect([key, kind === 'color' || key === 'background' ? Color.toText(value as number).toLowerCase() : value]).toEqual([key, typeof first === 'string' ? first.replace(/^#.*/, (each) => each.toLowerCase()) : first]);
  }
  // What a new one starts with is allowed too.
  await expect(startTestGame({ nodes: [{ name: 'A', type, ...ELEMENTS[type].create }] })).resolves.toBeDefined();
});

test('what is in the world never lands in an element, where nobody would see it', () => {
  const nodes = ([
    { name: 'Hud', children: [{ name: 'Menu', type: 'Column', children: [{ name: 'Holder' }] }] },
  ] satisfies NodeDef[]).map(fromDef);
  const id = (name: string): string => findNear(nodes, '', name)!.id;
  const holder = (name: string, def: Partial<NodeDef>): string | undefined => {
    const found = holderFor(nodes, id(name), fromDef({ name: 'New', ...def }) as EditNode);
    return ['Hud', 'Menu', 'Holder'].find((each) => id(each) === found);
  };
  expect(holder('Holder', { type: 'Button' })).toBe('Holder');
  expect(holder('Menu', {})).toBe('Menu');
  expect(holder('Holder', { sprite: { texture: 'a.png' } })).toBe('Hud');
  expect(holder('Menu', { camera: {} })).toBe('Hud');
  expect(holder('Hud', { camera: {} })).toBe('Hud');
});
