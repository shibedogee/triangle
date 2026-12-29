/** Tells in the inspector why there is no shadow, and what to do about it. */
import { type PartName, typeOf } from '../parts.ts';
import { changeNode, contains, type EditNode, findNode, pathOf, walk, withKey } from '../project/nodes.ts';
import { editDef, editNodes, scene } from '../state.ts';
import { pick } from '../ui/overlays.tsx';
import { inheritedDef } from './prefabs.ts';
import { stage } from './stage.ts';

const has = (node: EditNode, part: PartName): boolean => node.def[part] !== undefined || inheritedDef(node)[part] !== undefined;

/** The nodes that could cast a shadow in the light of one node, and don't yet. A lamp isn't in the shadow of those above it. */
function withoutOccluder(light: string): { readonly node: EditNode; readonly shade: string }[] {
  const nodes = [...walk(scene.value?.nodes ?? [])].map(({ node }) => node);
  return nodes.flatMap((node) => {
    const shade = has(node, 'occluder') || contains(node, light) ? null : (stage.view.value?.shadeOf(node.id) ?? null);
    return shade === null ? [] : [{ node, shade }];
  });
}

const addOccluders = (nodes: readonly EditNode[]): void =>
  editNodes(nodes.length === 1 ? `Add Occluder to ${nodes[0]!.def.name}` : 'Add Occluders', (all) =>
    nodes.reduce((result, { id }) => changeNode(result, id, (node) => ({ ...node, def: { ...node.def, occluder: {} } })), all));

const SHAPES: Readonly<Record<string, string>> = { points: 'its own outline', body: 'its body', tiles: 'its solid tiles', picture: 'its picture' };

/** For a light with shadows, while nothing in the scene stops its light. */
export function NoShade({ id }: { id: string }) {
  void stage.drawn.value;
  const view = stage.view.value;
  // A prefab may well be a lamp for scenes that have things in them.
  if (view === null || view.loading || scene.value?.kind !== 'scene' || view.isShaded(id)) return null;
  const found = withoutOccluder(id);
  const solid = found.filter(({ shade }) => shade !== 'picture').map(({ node }) => node);
  const choose = (): void => pick('Cast a shadow of', found.map(({ node, shade }) => (
    { label: node.def.name, about: SHAPES[shade], key: pathOf(scene.peek()!.nodes, node.id), icon: typeOf(node.def).icon, run: () => addOccluders([node]) }
  )));
  return (
    <div class="note">
      Nothing casts a shadow in this light yet. Whatever should stop light needs an Occluder.
      {solid.length > 0 && <> <a onClick={() => addOccluders(solid)}>{solid.length === 1 ? `Add one to ${solid[0]!.def.name}` : `Add one to the ${solid.length} nodes with a body`}</a></>}
      {solid.length > 0 && found.length > 1 && ', or'}
      {found.length > solid.length || solid.length > 1 ? <> <a onClick={choose}>{solid.length > 0 ? 'choose a node' : 'Choose a node'}</a></> : null}
    </div>
  );
}

/** What the shadow of a node is made from. */
export function ShadeOf({ id }: { id: string }) {
  void stage.drawn.value;
  const view = stage.view.value;
  if (view === null || view.loading) return null;
  const shade = view.shadeOf(id);
  const node = findNode(scene.value?.nodes ?? [], id);
  return shade === null
    ? <div class="note">There is nothing here to cast a shadow of. It takes the shape of a body, of solid tiles, or of a sprite.{node?.def.occluder !== undefined && <> <a onClick={() => editDef(id, 'Remove Occluder', (def) => withKey(def, 'occluder', undefined))}>Take the Occluder out</a></>}</div>
    : <div class="row mut">Casts a shadow of {SHAPES[shade]}, in lights with Shadows on.</div>;
}
