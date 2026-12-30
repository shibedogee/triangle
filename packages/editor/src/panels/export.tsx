/** The Export window, as on sheet 9 of the design: makes a web page out of the project, in the browser. */
import { signal } from '@preact/signals';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { ExportStep } from '@triangle/export';
import { kindOf, LoadError, type ProjectFile } from 'triangle/files';
import { type CheckRow, rowsOf } from '../exporting/checks.ts';
import { browse, canBrowse, pickedFor } from '../exporting/places.ts';
import { addPreset, choosePreset, describe, ENDINGS, type ExportPreset, type Make, MAKES, nameFor, preset, presets, removePreset, renamePreset, setPreset, sizeOf } from '../exporting/presets.ts';
import { cancel, canShowFolder, check, checked, isChecking, isExporting, job, last, opensGame, outputOf, room, run, showsFolder } from '../exporting/run.ts';
import { addFiles, bytesOf, chooseFiles, cleaned } from '../files.ts';
import { CHOICES, type GraphicsChoice, rendererOf } from '../project/graphics.ts';
import { nameOf } from '../project/project.ts';
import { canOpenFolders } from '../project/store.ts';
import { type Trouble, troublesOf } from '../remedies.ts';
import { attempt, project, type Remedy, showSetting, type Workspace, workspace } from '../state.ts';
import { Button, Check, type Option, Select, TextField } from '../ui/controls.tsx';
import { Icon, iconOfFile } from '../ui/icon.tsx';
import type { IconName } from '../ui/icons.ts';
import { openMenu, pick } from '../ui/overlays.tsx';
import { Problem, Ways } from '../ui/ways.tsx';

/** Where “Close” goes to. */
let before: Workspace = 'Scene';
workspace.subscribe((now) => { if (now !== 'Export') before = now; });

const show = (bytes: number): string => (bytes < 1_048_576 ? `${Math.ceil(bytes / 1024)} KB` : `${(bytes / 1_048_576).toFixed(1)} MB`);

const row = (label: string, children: preact.ComponentChildren) => <div class="row"><span class="label">{label}</span>{children}</div>;

export function ExportSheet() {
  const open = project.value!;
  const file = open.settings.value.value;
  const own = preset.value;
  // Everything that could change the answer. The rest of the export can go on while it is looked at again.
  const { value: version } = open.history.version;
  useEffect(() => {
    if (isExporting.peek()) return;
    const timer = setTimeout(() => void check(), checked.peek() === null ? 0 : 400);
    return () => clearTimeout(timer);
  }, [open, own, version, open.paths.value, isExporting.value]);
  return (
    <>
      <div class="body exporting">
        <Presets file={file} />
        <main>
          <div class="title"><h1>Export for the web</h1><span class="mut">Preset: {own.name}</span></div>
          <div class="settings"><Output file={file} own={own} /><Renderer file={file} own={own} /><Page file={file} own={own} /><Optimization own={own} /></div>
          <Progress />
        </main>
        <aside class="panel checks"><Checks file={file} own={own} /><Room /><After /></aside>
      </div>
      <Foot />
    </>
  );
}

function Presets({ file }: { file: ProjectFile }) {
  const menu = (each: ExportPreset, at: { readonly x: number; readonly y: number }): void => openMenu(at, [
    { label: 'Rename…', icon: 'rename', run: () => void renamePreset(each) },
    { label: 'Duplicate…', icon: 'duplicate', run: () => void addPreset(each) },
    null,
    { label: 'Remove', icon: 'delete', danger: true, disabled: presets.value.length === 1, run: () => removePreset(each) },
  ]);
  return (
    <aside class="panel presets">
      <div class="head"><span class="grow">Export presets</span><Button small icon="add" title="A new preset, which begins like the one that is chosen" aria-label="Add a preset" onClick={() => void addPreset()}>Preset</Button></div>
      <div role="radiogroup" aria-label="Export presets">
        {presets.value.map((each) => (
          <button key={each.name} type="button" role="radio" aria-checked={each === preset.value} title="Double-click to rename, right-click for more" onClick={() => choosePreset(each.name)} onDblClick={() => void renamePreset(each)}
            onContextMenu={(event) => { event.preventDefault(); menu(each, { x: event.clientX, y: event.clientY }); }}
            onKeyDown={(event) => { if (event.key === 'Delete' && presets.value.length > 1) removePreset(each); if (event.key === 'F2') void renamePreset(each); }}>
            <b>{each.name}</b><span class="mut">{describe(each, file)}</span>
          </button>
        ))}
      </div>
      <span class="grow" />
      <div class="row mut foot">Web is the only export target. Presets are saved in project.triangle.</div>
    </aside>
  );
}

function Output({ file, own }: { file: ProjectFile; own: ExportPreset }) {
  const open = project.value!;
  const { make = 'html' } = own;
  const name = outputOf(own, open);
  const ending = ENDINGS[make];
  const makes = (Object.entries(MAKES) as [Make, string][]).map(([value, label]) => (value === 'folder' && !canOpenFolders() ? { value, label: 'Folder on this computer (this browser can’t write to one)', disabled: true } : { value, label }));
  const picked = pickedFor(own.name, make, name);
  /** Without the ending, and nothing where it is called like the project. */
  const rename = (text: string): void => {
    const plain = cleaned(text.trim()).replaceAll('/', '_').replace(/\.(html?|zip)$/i, '');
    setPreset('file', plain === '' || plain === nameFor({ name: '' }, file) ? undefined : plain);
  };
  const choose = async (): Promise<void> => {
    const chosen = await browse(own.name, make, name);
    if (make !== 'folder') rename(chosen);
  };
  return (
    <section><h2>Output</h2>
      {row('Make', <Select label="Kind of export" value={make} options={makes} onChange={(value) => setPreset('make', value === 'html' ? undefined : (value as Make))} />)}
      {row('File', <>
        <TextField mono label="File" value={name} onChange={rename} />
        {canBrowse(make)
          ? <Button small icon="open-folder" title={make === 'folder' ? `The game gets the folder “${name}” in the one that you choose${picked === null ? '' : `, which is “${picked.name}” now`}` : picked === null ? 'Without a choice, it goes to the downloads of your browser' : 'It goes to where you chose'} onClick={() => void attempt('Couldn’t choose it', choose)}>Browse…</Button>
          : <span class="mut" title="Only Chrome, Edge and browsers like them let a page choose where a file goes to">in your downloads</span>}
      </>)}
      {ending !== '' || picked === null ? null : row('', <span class="mut cut">in the folder “{picked.name}”</span>)}
      {row('Page title', <TextField label="Page title" value={own.title ?? file.name} onChange={(value) => setPreset('title', ['', file.name].includes(value.trim()) ? undefined : value.trim())} />)}
      {row('Start scene', <Select label="Start scene" value={own.startScene ?? file.startScene} options={open.filesOfKind('scene')} onChange={(value) => setPreset('startScene', value === file.startScene ? undefined : value)} />)}
    </section>
  );
}

/** Puts a file of this computer into the project, for the page of the game. */
async function takePage(): Promise<void> {
  const open = project.peek()!;
  const [chosen] = await chooseFiles({ accept: '.html,.htm', multiple: false });
  if (chosen === undefined) return;
  const path = `pages/${cleaned(chosen.name).replace(/\.htm$/i, '.html')}`;
  await open.write(path, await bytesOf(chosen));
  setPreset('noSupport', path);
}

/** Lets someone choose a picture of the project, or one that isn't in it yet. */
function choosePicture(title: string, onChoose: (path: string) => void): void {
  const paths = project.peek()!.filesOfKind('texture');
  pick(title, [
    { label: 'From this computer…', icon: 'import', run: () => void attempt('Couldn’t add the picture', async () => {
      const [path] = await addFiles(await chooseFiles({ accept: '.png,.jpg,.jpeg,.webp,.gif,.avif,.svg', multiple: false }));
      if (path !== undefined) onChoose(path);
    }) },
    ...paths.map((path) => ({ label: nameOf(path), about: path, icon: iconOfFile(path), run: () => onChoose(path) })),
  ]);
}

const CUSTOM = ':custom';

function Renderer({ file, own }: { file: ProjectFile; own: ExportPreset }) {
  const open = project.value!;
  const now = own.renderer ?? rendererOf(file);
  const pages = open.paths.value.filter((path) => path.endsWith('.html'));
  return (
    <section><h2>Renderer</h2>
      <div class="choices" role="radiogroup" aria-label="Graphics API">
        {(Object.entries(CHOICES) as [GraphicsChoice, string][]).map(([value, label]) => <button key={value} type="button" role="radio" aria-checked={now === value} class={`button ${now === value ? 'on' : ''}`} onClick={() => setPreset('renderer', value === rendererOf(file) ? undefined : value)}>{label}</button>)}
      </div>
      <div class="mut about">Starts from the value in <a class="underlined" onClick={() => showSetting('Rendering')}>Project settings</a>. A preset can override it, for example a WebGL2-only build for an older kiosk.</div>
      {row('No support page', <Select label="Unsupported browser page" title="What players see whose browser has neither of these. An HTML file has to have everything in it that it shows" value={own.noSupport ?? ''} options={[{ value: '', label: 'Built-in message' }, ...pages, { value: CUSTOM, label: 'Custom HTML…' }]}
        onChange={(value) => (value === CUSTOM ? void attempt('Couldn’t add the page', takePage) : setPreset('noSupport', value || undefined))} />)}
    </section>
  );
}

function Page({ file, own }: { file: ProjectFile; own: ExportPreset }) {
  const open = project.value!;
  const { icon, loadingImage } = own;
  const [size, setSize] = useState('');
  const url = icon === undefined ? null : open.url(icon);
  const loadings: Option[] = [{ value: '', label: 'Progress bar on background color' }, ...(loadingImage === undefined ? [] : [open.has(loadingImage) ? loadingImage : { value: loadingImage, label: `${loadingImage} (missing)` }]), { value: CUSTOM, label: 'Custom image…' }];
  const chooseIcon = (): void => choosePicture('Icon of the page', (path) => setPreset('icon', path));
  return (
    <section><h2>Page and canvas</h2>
      {row('Canvas', <Select label="Canvas sizing" value={own.canvas ?? 'fill'} options={[{ value: 'fill', label: 'Fill the page, keep aspect' }, { value: 'fixed', label: `Fixed ${sizeOf(file)}` }]} onChange={(value) => setPreset('canvas', value === 'fill' ? undefined : 'fixed')} />)}
      {row('Loading screen', <Select label="Loading screen" value={loadingImage ?? ''} options={loadings} onChange={(value) => (value === CUSTOM ? choosePicture('Picture while the game loads', (path) => setPreset('loadingImage', path)) : setPreset('loadingImage', value || undefined))} />)}
      {row('Icon', <>
        <button type="button" class="slot" aria-label={icon === undefined ? 'Icon: choose a picture' : `Icon: ${icon}`} title={icon ?? 'Choose a picture for the browser’s tab, or drop one here'} onClick={chooseIcon}
          onDragOver={(event) => event.preventDefault()} onDrop={(event) => { event.preventDefault(); event.stopPropagation(); const files = [...(event.dataTransfer?.files ?? [])].slice(0, 1); if (files.length > 0) void attempt('Couldn’t add the picture', async () => { const [path] = await addFiles(files); if (path !== undefined && kindOf(path) === 'texture') setPreset('icon', path); }); }}>
          {url === null ? 'Icon' : <img src={url} alt="" onLoad={({ currentTarget: { naturalWidth, naturalHeight } }) => setSize(`${naturalWidth} × ${naturalHeight}`)} />}
        </button>
        {icon === undefined ? <span class="mut">512 × 512 PNG</span> : <><span class="mut cut">{nameOf(icon)}{url === null ? ' (missing)' : ` · ${size}`}</span><Button small flat icon="close" title="Take the icon out" onClick={() => setPreset('icon', undefined)} /></>}
      </>)}
      {row('Options', <>
        <Check value={own.fullscreen ?? true} title="Adds a button to the corner of the page that lets the game fill the screen" onChange={(value) => setPreset('fullscreen', value ? undefined : false)}>Fullscreen</Check>
        <Check value={own.pauseWhenHidden ?? true} title="The game and its sound wait while the page is in another tab" onChange={(value) => setPreset('pauseWhenHidden', value ? undefined : false)}>Pause when hidden</Check>
      </>)}
    </section>
  );
}

function Optimization({ own }: { own: ExportPreset }) {
  const isPage = (own.make ?? 'html') === 'html';
  return (
    <section><h2>Optimization</h2>
      {row('Scripts', <>
        <Check value={own.minify ?? true} title="Shorter names and no spaces, so that they load faster" onChange={(value) => setPreset('minify', value ? undefined : false)}>Minify scripts</Check>
        <Check value={own.sourceMaps ?? false} title="For finding mistakes: the browser’s tools show the scripts as they were written, and Debug works" onChange={(value) => setPreset('sourceMaps', value || undefined)}>Source maps</Check>
      </>)}
      {row('Textures', <>
        <Check value={own.atlases ?? true} title="Puts pictures of up to 512 × 512 pixels together into larger files, so that there are fewer to load. The game still finds each by its name" onChange={(value) => setPreset('atlases', value ? undefined : false)}>Pack atlases</Check>
        <Check value={own.webp ?? true} title="Writes PNG files as WebP, where that is smaller. They look exactly the same" onChange={(value) => setPreset('webp', value ? undefined : false)}>Lossless WebP</Check>
      </>)}
      {row('Audio', <Select label="Audio format" title="Sounds that are compressed already, such as MP3, stay as they are" value={own.audio ?? 'vorbis'} options={[{ value: 'vorbis', label: 'Ogg Vorbis, quality 5' }, { value: 'keep', label: 'Keep original files' }]} onChange={(value) => setPreset('audio', value === 'vorbis' ? undefined : 'keep')} />)}
      {row('Compression', <Select label="Compression" disabled={isPage} title={isPage ? undefined : 'Many web servers send these copies in place of the files'} value={isPage ? '' : (own.compression ?? 'copies')} options={isPage ? [{ value: '', label: 'Only for a zip or a folder' }] : [{ value: 'copies', label: 'Brotli and gzip copies' }, { value: 'none', label: 'None' }]} onChange={(value) => setPreset('compression', value === 'copies' ? undefined : 'none')} />)}
      {row('Unused assets', <Check value={own.onlyUsed ?? false} title="A script can put the name of a file together, which isn’t found here. The game then can’t load that file, unless the project file lists it under files" onChange={(value) => setPreset('onlyUsed', value || undefined)}>Leave out files that nothing names</Check>)}
    </section>
  );
}

const clock = signal(0);
const timeOf = (milliseconds: number): string => {
  const seconds = Math.max(Math.floor(milliseconds / 1000), 0);
  return `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
};

/** What goes on, or how the last export of this preset ended. */
function Progress() {
  const { value: now } = job;
  const isBusy = isExporting.value;
  const section = useRef<HTMLElement>(null);
  const wasBusy = useRef(false);
  // In a low window it is below what can be seen, with what went wrong in it.
  useLayoutEffect(() => {
    if (isBusy || wasBusy.current) section.current?.scrollIntoView({ block: 'nearest' });
    wasBusy.current = isBusy;
  }, [isBusy, now?.steps.length]);
  useEffect(() => {
    if (!isBusy) return;
    clock.value = Date.now();
    const timer = setInterval(() => { clock.value = Date.now(); }, 250);
    return () => clearInterval(timer);
  }, [isBusy]);
  if (now === null) return null;
  const { steps, start, end, error, file, isDebug } = now;
  // Between two steps, the next one is about to begin.
  const at = steps.findIndex(({ state }) => state !== 'done');
  const where = at < 0 ? '' : ` · step ${at + 1} of ${steps.length} · ${steps[at]!.doing}`;
  const part = steps.reduce((sum, step) => sum + step.part, 0) / Math.max(steps.length, 1);
  const line = ({ kind, text, state }: ExportStep) => (state === 'next'
    ? <div key={kind} class="mut">next {text}</div>
    : <div key={kind} class={state}><Icon name={state === 'done' ? 'saved' : state === 'now' ? 'saving' : 'error'} size={12} /> {text}</div>);
  return (
    <section ref={section} class="progress" aria-label="Progress">
      <div class="title"><h2 class="grow">{error !== null ? `The export has stopped${where}` : end !== null ? `Exported ${file}` : at < 0 ? 'Exporting · loading the compiler' : `Exporting${where}`}</h2>
        <span class="mono mut">{timeOf((end ?? Math.max(clock.value, start)) - start)}</span>
        {isBusy ? <Button small onClick={cancel}>Cancel</Button> : error !== null && <Button small icon="restart" onClick={() => void attempt('Couldn’t export', () => run(isDebug))}>Try again</Button>}</div>
      <div class={`meter ${error !== null ? 'bad' : ''}`} role="progressbar" aria-label="Export" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(part * 100)}><div style={`width: ${part * 100}%`} /></div>
      {steps.length > 0 && <div class="log mono">{steps.map(line)}</div>}
      {error !== null && <Failure error={error} own={now.preset} />}
    </section>
  );
}

function Failure({ error, own }: { error: unknown; own: ExportPreset }) {
  const troubles = troublesOf(error);
  // The project itself may be fine, if only this preset is for something else.
  const usual = rendererOf(project.value!.settings.value.value);
  const isOther = own === preset.value && own.renderer !== undefined && own.renderer !== usual && troubles.some(({ error: each }) => each instanceof LoadError && each.path.endsWith('.glsl'));
  const ways: Remedy[] = isOther ? [{ label: `Export for ${CHOICES[usual]}`, fixes: true, run: () => { setPreset('renderer', undefined); return run(job.peek()?.isDebug); } }] : [];
  return <div class="note bad">{troubles.map((each, index) => <Problem key={index} {...each} />)}<Ways ways={ways} /></div>;
}

const ICONS: Readonly<Record<CheckRow['state'], IconName>> = { pass: 'saved', warn: 'warning', info: 'info', fail: 'error' };

function Checks({ file, own }: { file: ProjectFile; own: ExportPreset }) {
  const open = project.value!;
  const { value: known } = checked;
  const set = (change: Partial<ExportPreset>): void => { for (const [name, value] of Object.entries(change)) setPreset(name as keyof ExportPreset, value); };
  const isUsed = (path: string): boolean => own.onlyUsed !== true || known === null || known instanceof Error || !known.unused.includes(path);
  const raw = open.paths.value.filter((path) => /\.(wav|flac)$/i.test(path) && isUsed(path)).length;
  const rows = known === null || known instanceof Error ? [] : rowsOf(known, own, file, set, raw);
  const count = (state: CheckRow['state']): number => rows.filter((each) => each.state === state).reduce((sum, { troubles }) => sum + (troubles?.length ?? 1), 0);
  const [errors, warnings] = [count('fail'), count('warn')];
  const text = known === null ? 'looking…' : known instanceof Error ? '' : errors > 0 ? `${errors} error${errors === 1 ? '' : 's'}` : warnings > 0 ? `${warnings} warning${warnings === 1 ? '' : 's'}` : 'all fine';
  return (
    <>
      <div class="head"><span class="grow">Checks before export</span><span class="mono" style={`color: var(${known === null ? '--muted' : errors > 0 ? '--bad-text' : warnings > 0 ? '--accent' : '--good'})`}>{text}</span></div>
      <div class="list" aria-busy={isChecking.value || known === null} aria-label="Checks before export" role="list">
        {known instanceof Error && <Checked state="fail" title="The project can’t be checked" troubles={troublesOf(known)} />}
        {rows.map((each) => <Checked key={each.title} {...each} />)}
      </div>
    </>
  );
}

const Checked = ({ state, title, text, troubles = [], ways = [] }: CheckRow) => (
  <div class="check-row" role="listitem"><Icon name={ICONS[state]} size={16} />
    <span class="grow">{title}{text !== undefined && <><br /><span class="mut">{text}</span></>} {ways.length > 0 && <Ways ways={ways} />}{troubles.map((each: Trouble, index) => <Problem key={index} {...each} />)}</span></div>
);

/** The colors of the sheet. What is in none of its four groups has a grey of its own. */
const GROUPS = [['Engine and Box2D', '#4CC9F0'], ['Game scripts', '#B79CFF'], ['Textures', '#E97B5A'], ['Audio', '#FFB224'], ['Scenes, fonts and others', '#9AA1B2']] as const;

const groupOf = (path: string): number => {
  if (path.startsWith('engine/') || path === 'THIRD-PARTY-NOTICES.txt') return 0;
  if (path.startsWith('scripts.js')) return 1;
  const kind = kindOf(path);
  return kind === 'texture' ? 2 : kind === 'sound' ? 3 : 4;
};

function Room() {
  const { value: known } = room;
  const isPage = (preset.value.make ?? 'html') === 'html';
  const sizes = GROUPS.map(() => 0);
  for (const [path, size] of known?.sizes ?? []) sizes[groupOf(path)]! += size;
  return (
    <>
      <div class="section">What takes up the room{known !== null && ` · ${known.isExact ? '' : 'about '}${show(known.total)}`}</div>
      {known !== null && (
        <>
          <div class="stack">{GROUPS.map(([name, color], index) => <span key={name} title={name} style={`width: ${(sizes[index]! / known.total) * 100}%; background: ${color}`} />)}</div>
          {GROUPS.map(([name, color], index) => <div key={name} class="row"><span class="dot" style={`background: ${color}`} /><span class="grow">{name}</span><span class="mono">{show(sizes[index]!)}</span></div>)}
          <div class="row mut about">{isPage ? 'Files are a third larger in a standalone HTML.' : 'Without the copies in Brotli and gzip.'}{!known.isExact && ' The export packs textures and audio smaller.'}</div>
        </>
      )}
    </>
  );
}

function After() {
  const isHere = canShowFolder();
  return (
    <>
      <div class="section">After export</div>
      <div class="row"><Check value={opensGame.value} onChange={(value) => { opensGame.value = value; }}>Open the game in a browser</Check></div>
      <div class="row"><Check value={isHere && showsFolder.value} disabled={!isHere} title={isHere ? 'Only where the file goes to the Downloads folder' : 'Only the Triangle that is installed on a computer can do that'} onChange={(value) => { showsFolder.value = value; }}>Show the folder</Check></div>
    </>
  );
}

const dayOf = (at: number): string => {
  const [then, now] = [new Date(at), new Date()];
  const time = `${String(then.getHours()).padStart(2, '0')}:${String(then.getMinutes()).padStart(2, '0')}`;
  const days = Math.round((new Date(now).setHours(0, 0, 0, 0) - new Date(then).setHours(0, 0, 0, 0)) / 86_400_000);
  return `${days === 0 ? 'today' : days === 1 ? 'yesterday' : then.toLocaleDateString()} ${time}`;
};

function Foot() {
  const { value: done } = last;
  const start = (isDebug: boolean): void => void attempt('Couldn’t export', () => run(isDebug));
  return (
    <div class="export-foot">
      <span class="grow mut cut">{done === null ? 'Not exported yet' : `Last export: ${dayOf(done.at)} · ${show(done.size)} · ${done.file}`}</span>
      <Button onClick={() => { workspace.value = before; }}>Close</Button>
      <Button icon="export" disabled={isExporting.value} title="The same with source maps, readable scripts and Debug, for finding mistakes" onClick={() => start(true)}>Export debug build</Button>
      <Button kind="primary" icon="export" disabled={isExporting.value} onClick={() => start(false)}>Export</Button>
    </div>
  );
}
