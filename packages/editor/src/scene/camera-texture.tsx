/** The settings of a camera that draws on a texture in place of the screen. */
import { type CameraTextureDef, MOST_LIVE_PIXELS, type NodeDef } from 'triangle/files';
import { cleanName, type LiveTexture, liveTexturesOf, newTextureName, pathOfTexture, showsTexture, withTextureName } from '../project/live-textures.ts';
import { type EditNode, mapDefs, withKey } from '../project/nodes.ts';
import { nameOf } from '../project/project.ts';
import { addNode, editDef, editEverywhere, editNodes, project, scene, scenePath, setPartKey } from '../state.ts';
import { Check, NumberField, Row, Select, TextField } from '../ui/controls.tsx';
import { round, stage } from './stage.ts';

/** Gives a texture another name, and tells those that show it. */
function rename({ id }: EditNode, from: string, to: string, others: readonly LiveTexture[]): void {
  const label = `Rename ${from}`;
  // Which camera do they mean? They go on showing the other one.
  const own = (def: NodeDef): NodeDef => ({ ...def, camera: { ...def.camera, texture: { ...def.camera!.texture!, name: to } } });
  if (others.some(({ path }) => path === scenePath.peek())) editDef(id, label, own);
  else if (others.length > 0) editNodes(label, (nodes) => mapDefs(nodes, (def) => withTextureName(def, from, to)));
  else editEverywhere(label, (def) => withTextureName(def, from, to));
}

/** `texture` is what holds, and `isOwn` false if a prefab says so. */
export function CameraTexture({ node, texture, isOwn }: { node: EditNode; texture: CameraTextureDef | undefined; isOwn: boolean }) {
  const { id, def } = node;
  const all = liveTexturesOf(project.value!, scenePath.value);
  const set = (next: CameraTextureDef | undefined, key: string | null = null): void => setPartKey(id, 'camera', 'texture', next, key);
  const change = (name: keyof CameraTextureDef, value: unknown, key: string | null = null): void => set(withKey(texture!, name, value), key && `camera.texture.${key}`);
  const others = texture === undefined || !isOwn ? [] : all.filter((each) => each.name === texture.name && each.node.id !== id);
  const size = (side: 'width' | 'height', label: string) => <NumberField label={label} unit="px" step={1} min={1} max={MOST_LIVE_PIXELS} value={texture![side]} onChange={(value, dragging) => change(side, Math.round(value ?? 128), dragging ? 'size' : null)} />;
  const show = (): void => {
    // Beside what the camera sees, so that it doesn't see the sprite.
    const { x, y, width, height } = stage.frameOf(node);
    addNode({ name: `${texture!.name} screen`, position: [round(x + 1.5 * width + 1, 2), round(y + height / 2, 2)], sprite: { texture: pathOfTexture(texture!.name) } });
  };
  return (
    <>
      <Row label="Draws on" title="A texture can be shown by sprites, pictures of the interface and shaders, such as a small map or the screen of a security camera">
        <Select label="Draws on" value={texture === undefined ? 'screen' : 'texture'} options={[{ value: 'screen', label: 'The screen' }, { value: 'texture', label: 'A texture' }]}
          onChange={(value) => set(value === 'screen' ? undefined : { name: newTextureName(def.name, all), width: 256, height: 144 })} />
      </Row>
      {texture !== undefined && (
        <>
          <Row label="Texture"><TextField label="Name of the texture" value={texture.name} onChange={(typed) => { const name = cleanName(typed); if (name !== '' && name !== texture.name) { if (isOwn) rename(node, texture.name, name, others); else change('name', name); } }} /></Row>
          <Row label="Size">{size('width', 'Width of the texture')}{size('height', 'Height of the texture')}</Row>
          <Row label="Refresh" title="How often it is drawn in a second. Less often saves power, and looks like an old screen. With 0 it is drawn once, and again when a script asks for it"><NumberField label="Refresh" unit="fps" step={1} min={0} placeholder="as the game" value={texture.fps} onChange={(value, dragging) => change('fps', value ?? undefined, dragging ? 'fps' : null)} /></Row>
          <Row label=""><Check value={texture.transparent === true} onChange={(value) => change('transparent', value || undefined)} title="Leaves out the background color of the game">See-through background</Check></Row>
          {others.length > 0 && <div class="note">{others[0]!.node.def.name}{others[0]!.path === scenePath.value ? '' : ` in ${nameOf(others[0]!.path)}`} draws on a texture with this name too. If both are in the game at once, only the last of them is seen. <a onClick={() => rename(node, texture.name, newTextureName(texture.name, all), others)}>Give this one another name</a></div>}
          {!showsTexture(scene.value?.nodes ?? [], texture.name) && <div class="note">Nothing here shows this texture yet. Choose “{pathOfTexture(texture.name)}” as the texture of something, or <a onClick={show}>show it on a new sprite</a>.</div>}
        </>
      )}
    </>
  );
}
