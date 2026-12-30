/** The settings about graphics, and what is different between the two graphics APIs. */
import type { ComponentChildren } from 'preact';
import type { ProjectFile, RendererPreference } from 'triangle/files';
import { SPRITES_PER_BATCH } from 'triangle/files';
import { rulesOf } from '../project/aspect.ts';
import { CHOICES } from '../project/graphics.ts';
import { view } from '../state.ts';
import { Check, ColorField, NumberField, Select } from '../ui/controls.tsx';
import { Card, Field, isFound, Section } from './parts.tsx';
import { change, changeAll } from './unsaved.ts';

const RENDERERS: readonly (readonly [RendererPreference, about: string, note: string, isWarning?: true])[] = [
  ['auto', 'Use WebGPU when the browser has it. Fall back to WebGL2 when it does not.', 'Recommended · widest reach'],
  ['webgpu', 'Never fall back. Players without WebGPU see a “browser not supported” page.', 'Smallest download'],
  ['webgl2', 'Target WebGL2 on purpose, even where WebGPU exists.', 'GLSL can be written by hand', true],
];

export function Rendering({ file }: { file: ProjectFile }) {
  const { renderer = 'auto', textureFilter = 'nearest', antialias = false, pixelArt = false, snapToPixels = pixelArt, spritesPerBatch = SPRITES_PER_BATCH } = file.rendering ?? {};
  const { width, height } = rulesOf(file);
  const name = 'Rendering';
  /** The parts of pixel art go along with the switch, also those that were set by themselves before. */
  const turn = (isOn: boolean): void => changeAll(isOn ? 'Turn pixel art on' : 'Turn pixel art off', {
    'project.rendering.pixelArt': isOn || undefined, 'project.rendering.textureFilter': undefined, 'project.rendering.snapToPixels': undefined, 'project.display.wholeScale': undefined,
  });
  return (
    <Section name={name}>
      {isFound(name, 'Renderer target') && (
        <>
          <div class="mut">Which graphics API the exported game uses in the player’s browser.</div>
          <div role="radiogroup" aria-label="Graphics API" class="choices three">
            {RENDERERS.map(([id, about, note, isWarning]) => (
              <Card key={id} isOn={renderer === id} class="renderer" onClick={() => change('project.rendering.renderer', id === 'auto' ? undefined : id)}>
                <span class="named"><i />{CHOICES[id]}</span><span class="mut">{about}</span><span class={`mono note-of ${isWarning ? 'warn' : ''}`}>{note}</span>
              </Card>
            ))}
          </div>
        </>
      )}
      <div class="settings-grid">
        <Field section={name} label="Default texture filter"><Select label="Default texture filter" value={textureFilter} options={[{ value: 'nearest', label: 'Nearest (pixel art)' }, { value: 'linear', label: 'Linear' }]} onChange={(value) => change('project.rendering.textureFilter', value === 'nearest' ? undefined : value)} /></Field>
        <Field section={name} label="Anti-aliasing" title="Smooths the edges of shapes and of pictures that are turned"><Select label="Anti-aliasing" value={antialias ? 'on' : 'off'} options={[{ value: 'off', label: 'Off' }, { value: 'on', label: 'MSAA 4×' }]} onChange={(value) => change('project.rendering.antialias', value === 'on' || undefined)} /></Field>
        <Field section={name} label="Pixel snapping"><Check value={snapToPixels} title="Only the picture snaps. Movement and physics are as smooth as before" onChange={(value) => change('project.rendering.snapToPixels', value === pixelArt ? undefined : value)}>Snap sprites to whole pixels</Check></Field>
        <Field section={name} label="VSync"><Check value disabled title="Browsers always show whole pictures, in step with the display. No game can turn that off" onChange={() => {}}>Match the display</Check></Field>
        <Field section={name} label="Max sprites per batch"><NumberField label="Max sprites per batch" whole step={256} min={1} max={65_536} value={spritesPerBatch} onChange={(value, dragging) => change('project.rendering.spritesPerBatch', value ?? undefined, dragging ? 'batch' : null)} /></Field>
        <Field section={name} label="Background color"><ColorField label="Background color" value={file.display?.background ?? '#000000'} onChange={(value, dragging) => change('project.display.background', value, dragging ? 'background' : null)} /></Field>
        <Field section={name} label="Pixel art"><Check value={pixelArt} title="Sharp pixels that all have the same size: turns on the nearest filter, pixel snapping, and scaling by whole numbers" onChange={turn}>Draw the game as pixel art</Check></Field>
      </div>
      {pixelArt && Math.min(width, height) > 400 && isFound(name, 'Pixel art') && <div class="mut">Pixel art looks best with a small resolution, such as 320 × 180. This game has {width} × {height}, so its pixels are hardly larger than those of the screen.</div>}
    </Section>
  );
}

const ROWS: readonly (readonly [string, ComponentChildren, ComponentChildren, about: string])[] = [
  ['Browser reach', 'Recent browsers', 'Nearly all', 'WebGPU came to Chrome and Edge in 2023, and to Safari and Firefox in 2025. On Linux and older phones it is often missing'],
  ['Custom shaders', 'WGSL', 'GLSL made from it, or by hand with WebGL2 only', 'The Shaders sheet makes both'],
  ['Batching', '16 images at once', '16 or more at once', 'Sprites with more images than that in a row need another draw call. Atlases help'],
  ['Post effects', 'All', 'All', 'The effects of the engine run with both'],
  ['Download size', 'One backend, 120 KB less', 'One backend, 60 KB less', 'Compared with Automatic, before the web server compresses it'],
  ['Automatic', 'Both backends ship', 'and one loads', 'In a folder or a zip, players only download the one that their browser uses'],
];

export function Comparison() {
  return (
    <div class="panel compare">
      <div class="head">What changes with each renderer</div>
      <div class="rows">
        {ROWS.map(([name, webgpu, webgl2, about]) => <div key={name} title={about}><span class="mut">{name}</span><span><span class="mono webgpu">WebGPU</span><br />{webgpu}</span><span><span class="mono webgl2">WebGL2</span><br />{webgl2}</span></div>)}
        <div class="hint">Shaders that WebGL2 cannot run get this badge in the editor: <span class="mono only">WebGPU only</span>. With “Automatic” the export check lists each one.</div>
      </div>
      <div class="section">Preview in editor</div>
      <div class="row"><span class="label">Editor uses</span><Select label="Editor uses" value={view.graphics.value} options={[{ value: 'project', label: 'Same as project' }, { value: 'webgl2', label: 'Force WebGL2' }]} onChange={(value) => { view.graphics.value = value as 'project' | 'webgl2'; }} /></div>
      <div class="row mut" style="padding-bottom: 12px">Switching restarts the viewport, not the editor.</div>
    </div>
  );
}
