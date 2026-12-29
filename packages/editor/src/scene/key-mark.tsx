/** The button behind a setting that gives it a key at the playhead, while the timeline is open. */
import { findNode } from '../project/nodes.ts';
import { scene, written } from '../state.ts';
import { Icon } from '../ui/icon.tsx';
import { animatable, readValue } from './animatable.ts';
import { inheritedDef } from './prefabs.ts';
import { addKey, animation, hasKeyAt, indexOfTrack, isShown, owner, setAnimation, time, wholeDef, withoutKeys } from './timeline.ts';

export function KeyMark({ id, property }: { id: string; property: string }) {
  if (!isShown.value) return null;
  const nodes = scene.value!.nodes;
  const node = findNode(nodes, id);
  const what = node && animatable(wholeDef(node), property);
  if (!node || !what) return null;
  const { value: shown } = animation;
  const at = time.value;
  const index = indexOfTrack(written.value!.nodes, owner.value!.id, shown!, id, property);
  const track = shown!.tracks[index];
  const isKey = track !== undefined && hasKeyAt(track, at);
  const value = readValue(what, node.def, inheritedDef(node));
  const { label } = what.field;
  return (
    <button type="button" class={`key-mark ${track === undefined ? '' : 'on'}`} disabled={value === undefined} aria-pressed={isKey} aria-label={`Key for ${label}`}
      title={isKey ? `Take the key of ${label} out` : `Key for ${label} at ${at.toFixed(2)} s`}
      onClick={() => {
        if (isKey) setAnimation(`Remove key for ${label}`, (each) => withoutKeys(each, [{ track: index, time: at }]));
        else addKey(id, what, value!);
      }}><Icon name={isKey ? 'key' : 'key-empty'} size={14} /></button>
  );
}
