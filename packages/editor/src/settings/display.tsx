/** The settings about the picture of the game: its shape, its size, and how often it is drawn. */
import { useState } from 'preact/hooks';
import { alwaysShown, MOST_CROP, type PictureSize, type ProjectFile } from 'triangle/files';
import { aboutScreen, customRatio, isShape, LARGEST, resized, resolutionFor, rulesOf, SCREENS, SHAPES, SMALLEST } from '../project/aspect.ts';
import { project } from '../state.ts';
import { Check, NumberField, Select } from '../ui/controls.tsx';
import { ChoicePicture, ScreenPicture, ShapePicture } from '../ui/screens.tsx';
import { Card, Field, isFound, Section } from './parts.tsx';
import { change, changeAll } from './unsaved.ts';

const name = 'Display';

function Choices<T extends 'forced' | 'adaptive' | 'black' | 'extend'>({ label, value, options, onChange }: { label: string; value: T; options: readonly (readonly [T, string, string])[]; onChange: (value: T) => void }) {
  return (
    <div role="radiogroup" aria-label={label} class="choices two">
      {options.map(([id, title, about]) => <Card key={id} isOn={value === id} class="pictured" onClick={() => onChange(id)}><ChoicePicture name={id} /><span><b>{title}</b><br /><span class="mut">{about}</span></span></Card>)}
    </div>
  );
}

const RATES = ['60', '30'] as const;

export function Display({ file }: { file: ProjectFile }) {
  const rules = rulesOf(file);
  const { width, height, aspect, cropLimit, beyondLimit, wholeScale } = rules;
  const { pixelArt = false } = file.rendering ?? {};
  const perMeter = file.world?.pixelsPerMeter ?? 32;
  const rate = file.display?.frameRate;
  /** Whether "Custom" was chosen, and the numbers as they were typed. */
  const [custom, setCustom] = useState<readonly [number, number] | 'chosen' | null>(null);
  const preset = custom === null ? SHAPES.find(({ ratio }) => isShape(rules, ratio)) : undefined;
  const typed = Array.isArray(custom) && isShape(rules, custom[0] / custom[1]) ? (custom as readonly [number, number]) : customRatio(rules);
  const ratio = preset?.ratio ?? typed[0] / typed[1];
  const setSize = ({ width, height }: PictureSize, key: string | null = null): void => changeAll('Change the resolution', { 'project.display.width': width, 'project.display.height': height }, key);
  const setRatio = (next: readonly [number, number]): void => {
    setCustom(next);
    setSize(resolutionFor(next[0] / next[1], rules), 'ratio');
  };
  const sure = alwaysShown(rules);
  const percent = Math.round(cropLimit * 1000) / 10;
  const isAdaptive = aspect === 'adaptive';
  const meters = (pixels: number): string => String(Number((pixels / perMeter).toFixed(2)));
  return (
    <Section name={name}>
      {isFound(name, 'Aspect ratio') && (
        <Choices label="Aspect ratio" value={aspect} onChange={(value) => change('project.display.aspect', value === 'forced' ? undefined : value)} options={[
          ['forced', 'Forced', 'The same shape on every screen, with black edges where it has another one.'],
          ['adaptive', 'Adaptive', 'Fills the screen and shows about the same amount of the world on each.'],
        ]} />
      )}
      {isFound(name, 'Game resolution') && (
        <div role="radiogroup" aria-label="Shape" class="shapes">
          {SHAPES.map((shape) => <Card key={shape.name} isOn={shape === preset} class="shape" onClick={() => { setCustom(null); setSize(resolutionFor(shape.ratio, rules)); }}><ShapePicture ratio={shape.ratio} /><span>{shape.name}</span></Card>)}
          <Card isOn={preset === undefined} class="shape" onClick={() => setCustom('chosen')}><ShapePicture ratio={ratio} isCustom /><span>Custom</span></Card>
          {preset === undefined && <><span style="width: 70px"><NumberField label="Ratio, width" step={0.1} min={0.05} max={LARGEST} value={typed[0]} onChange={(value) => { if (value !== null) setRatio([value, typed[1]]); }} /></span><span class="mut">to</span><span style="width: 70px"><NumberField label="Ratio, height" step={0.1} min={0.05} max={LARGEST} value={typed[1]} onChange={(value) => { if (value !== null) setRatio([typed[0], value]); }} /></span></>}
        </div>
      )}
      <div class="settings-grid">
        <Field section={name} label="Game resolution" title="In pixels. Both keep the shape. Sizes and places of the user interface count in these"><NumberField label="Width" whole step={16} min={SMALLEST} max={LARGEST} value={width} onChange={(value) => setSize(resized('width', value ?? 1280, ratio), 'width')} /><NumberField label="Height" whole step={16} min={SMALLEST} max={LARGEST} value={height} onChange={(value) => setSize(resized('height', value ?? 720, ratio), 'height')} /></Field>
        <Field section={name} label="Start scene"><Select label="Start scene" value={file.startScene} options={project.value!.filesOfKind('scene')} onChange={(value) => change('project.startScene', value)} /></Field>
        <Field section={name} label="World units"><span>Meters</span><span class="mut">· 1 m =</span><span style="width: 60px; flex: none"><NumberField label="Pixels per meter" unit="px" whole step={1} min={1} value={perMeter} onChange={(value) => change('project.world.pixelsPerMeter', value ?? undefined, 'perMeter')} /></span></Field>
        <Field section={name} label="Game view size" title="What the camera shows of the world at zoom 1"><span class="mono">{meters(width)} × {meters(height)} m</span><span class="mut">from resolution</span></Field>
        <Field section={name} label="Frame rate cap" title="The most pictures that the game draws in a second. Fewer spare the battery"><Select label="Frame rate cap" value={rate === undefined ? '' : String(rate)} options={[{ value: '', label: 'Display rate' }, ...new Set([...(rate === undefined ? [] : [String(rate)]), ...RATES])]} onChange={(value) => change('project.display.frameRate', value === '' ? undefined : Number(value))} /></Field>
        <Field section={name} label="Scaling" title="Each pixel of the game is 1, 2, 3 or more whole pixels of the screen. What is left is black, or shows more of the world with Adaptive"><Check value={wholeScale === true} onChange={(value) => change('project.display.wholeScale', value === pixelArt ? undefined : value)}>Only by whole numbers</Check></Field>
        {isAdaptive && (
          <Field section={name} label="Crop limit" title={`How much each edge may lose. ${Math.floor(sure.width)} × ${Math.floor(sure.height)} pixels in the middle are on every screen`}>
            <input type="range" class="grow" aria-label="Crop limit, slider" min={0} max={MOST_CROP * 100} step={0.5} value={percent} onInput={(event) => change('project.display.cropLimit', Number(event.currentTarget.value) / 100, 'crop')} />
            <span style="width: 80px; flex: none"><NumberField label="Crop limit" unit="%" step={0.5} min={0} max={MOST_CROP * 100} value={percent} onChange={(value) => change('project.display.cropLimit', value === null ? undefined : Math.round(value * 10) / 1000, 'crop')} /></span>
          </Field>
        )}
      </div>
      {isAdaptive && isFound(name, 'Past the limit') && (
        <>
          <div class="mut">On screens that would have to lose more than the crop limit:</div>
          <Choices label="Past the limit" value={beyondLimit} onChange={(value) => change('project.display.beyondLimit', value === 'black' ? undefined : value)} options={[
            ['black', 'Black edges', 'Hide where the scene ends.'],
            ['extend', 'Extend', 'Goes on to show more of the world. The scene has to be large enough.'],
          ]} />
        </>
      )}
      {isFound(name, 'On other screens') && (
        <details class="screens">
          <summary><b>On other screens</b> <span class="mut">{isAdaptive ? 'The dashed line is what the game is made for. Blue is more of the world, and red is lost.' : 'The dashed line is the picture of the game.'}{wholeScale ? ' Each pixel of the game is this many pixels of the screen.' : ''}</span></summary>
          <div>{SCREENS.map((screen) => { const about = aboutScreen(file, screen); return <div key={screen.id} title={`${screen.width} × ${screen.height} px`}><ScreenPicture rules={rules} pixels={screen} kind={screen.id} label={`${screen.name}: ${about}`} /><span>{screen.name}</span><span class="mut">{about}</span></div>; })}</div>
        </details>
      )}
    </Section>
  );
}
