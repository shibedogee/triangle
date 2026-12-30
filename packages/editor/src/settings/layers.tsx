/** The layers that nodes can be on. */
import { asDrawOrder, type LayerDef, type ProjectFile } from 'triangle/files';
import { withKey } from '../project/nodes.ts';
import { askName } from '../state.ts';
import { Button, OrderField, Select, TextField } from '../ui/controls.tsx';
import { Section } from './parts.tsx';
import { draft } from './unsaved.ts';

export function Layers({ file }: { file: ProjectFile }) {
  const layers = file.layers ?? [];
  const set = (label: string, next: readonly LayerDef[], key: string | null = null): void => draft.setLayers(label, next, key);
  const add = async (): Promise<void> => {
    const name = await askName('New layer', 'Name', 'Effects', 'Add', (text) => (text.trim() === '' ? 'It needs a name' : layers.some((each) => each.name === text.trim()) ? 'There is one with this name' : null));
    if (name !== null) set('Add layer', [...layers, { name, z: asDrawOrder(Math.max(0, ...layers.map(({ z }) => z)) + 10) }]);
  };
  return (
    <Section name="Layers and tags" title="Layers" tools={<Button icon="add" onClick={() => void add()}>Layer</Button>}>
      <div class="mut" id="settings-Layers">Nodes on a layer with a higher draw order are drawn over those on lower ones. Draw orders are whole numbers from -32768 to 32767. Scripts call it z.</div>
      {layers.map((layer, index) => (
        <div key={index} class="layer-row">
          <TextField label="Name of the layer" value={layer.name} onChange={(value) => {
            const name = value.trim();
            if (name !== '' && !layers.some((each) => each.name === name)) draft.renameLayer(index, name);
          }} />
          <span style="width: 90px"><OrderField label="Draw order of the layer" value={layer.z} onChange={(value, dragging) => set('Change layer', layers.with(index, { ...layer, z: value ?? 0 }), dragging ? `layer ${index}` : null)} /></span>
          <span style="width: 190px"><Select label="Order in the layer" value={layer.sortBy ?? 'z'} options={[{ value: 'z', label: 'By draw order' }, { value: 'y', label: 'Lower ones in front' }]} onChange={(value) => set('Change layer', layers.with(index, withKey(layer, 'sortBy', value === 'y' ? 'y' : undefined)))} /></span>
          <Button small flat icon="close" title="Take it out" class="remove" onClick={() => set('Remove layer', layers.toSpliced(index, 1))} />
        </div>
      ))}
    </Section>
  );
}
