/** The Export sheet: makes a web page out of the project, in the browser. */
import { signal } from '@preact/signals';
import { isScript } from '@triangle/scripts';
import { exportGame, ExportError, type ExportedGame, type FileSource, zip } from '@triangle/export';
import { kindOf, LoadError } from 'triangle/files';
import { download, fileName, openFile } from '../files.ts';
import { checkGlsl } from '../shader/gl-check.ts';
import { startNaga } from '../shader/naga.ts';
import { CHOICES, rendererOf } from '../project/graphics.ts';
import { nameOf } from '../project/project.ts';
import type { Bytes } from '../project/store.ts';
import { canOpenFolders, pickFolder } from '../project/store.ts';
import { troublesOf } from '../remedies.ts';
import { beforeClose, kept, project, toast } from '../state.ts';
import { esbuild } from '../scripts/build.ts';
import { exportTools } from '../scripts/dart.ts';
import { Button, Check, Select, TextField } from '../ui/controls.tsx';
import { Icon } from '../ui/icon.tsx';
import { Problem, Ways } from '../ui/ways.tsx';

type Shape = 'zip' | 'html' | 'folder';
// Up to version 1.0 these were kept as `shape` and `onlyUsed`, also when nobody had chosen them.
const shape = kept<Shape>('export.kind', 'html');
const debug = kept('export.debug', false);
const onlyUsed = kept('export.leaveOut', false);
const title = signal('');
const icon = signal<string | undefined>(undefined);
const renderer = signal<'project' | 'auto' | 'webgpu' | 'webgl2'>('project');

interface Step { readonly text: string; readonly state: 'done' | 'now' | 'bad' }
const steps = signal<readonly Step[]>([]);
/** `leftOut` says whether what nothing names isn't in it. */
const result = signal<{ readonly game: ExportedGame; readonly size: number; readonly zipped: number | null; readonly leftOut: boolean } | null>(null);
const failure = signal<unknown>(null);
const isBusy = signal(false);
beforeClose.push(() => { title.value = ''; icon.value = undefined; renderer.value = 'project'; steps.value = []; result.value = null; failure.value = null; });

/** The built engine lies beside the editor. */
const engine: FileSource = {
  list: async () => (await (await load('engine/list.json')).json()) as string[],
  read: async (path) => new Uint8Array(await (await load(`engine/${path}`)).arrayBuffer()),
};
async function load(path: string): Promise<Response> {
  const response = await fetch(new URL(path, document.baseURI));
  if (!response.ok) throw new Error(`The editor’s own file ${path} is missing (${response.status})`);
  return response;
}

const step = (text: string): void => { steps.value = [...steps.value.map((each) => ({ ...each, state: each.state === 'now' ? 'done' as const : each.state })), { text, state: 'now' }]; };

/** Whether the last try was more than a check. */
let delivers = false;

async function run(deliver: boolean): Promise<void> {
  if (isBusy.peek()) return;
  delivers = deliver;
  const open = project.peek()!;
  const leftOut = onlyUsed.peek();
  isBusy.value = true;
  steps.value = [];
  result.value = null;
  failure.value = null;
  try {
    // The dialog has to come right after the click.
    const folder = deliver && shape.peek() === 'folder' ? await pickFolder() : null;
    step('Loading the compiler');
    const [compiler] = await Promise.all([esbuild(), startNaga()]);
    step('Checking the project, building the scripts');
    const game = await exportGame({
      esbuild: compiler, dart: exportTools, engine, shape: shape.peek() === 'html' ? 'html' : 'folder', debug: debug.peek(), onlyUsedFiles: leftOut, checkGlsl,
      source: { list: async () => open.paths.peek(), read: async (path) => open.bytes(path) },
      ...(title.peek().trim() !== '' && { title: title.peek().trim() }), ...(icon.peek() !== undefined && { icon: icon.peek()! }), ...(renderer.peek() !== 'project' && { renderer: renderer.peek() as 'auto' }),
    });
    const size = [...game.sizes.values()].reduce((sum, each) => sum + each, 0);
    let zipped: Bytes | null = null;
    const name = fileName(open.settings.value.peek().name);
    if (shape.peek() !== 'html') {
      step('Packing');
      zipped = await zip(game.files);
    }
    result.value = { game, size, zipped: zipped?.length ?? null, leftOut };
    if (deliver) {
      step('Writing');
      if (folder !== null) await writeTo(folder, game.files);
      else if (shape.peek() === 'html') download(`${name}.html`, [...game.files].find(([path]) => path.endsWith('.html'))![1], 'text/html');
      else download(`${name}.zip`, zipped!, 'application/zip');
      toast('good', 'Exported', shape.peek() === 'folder' ? 'Put the folder on any web server.' : shape.peek() === 'html' ? 'Open the file in a browser to play.' : 'Unpack it on a web server, or upload it to a site for games.');
    }
    steps.value = steps.value.map((each) => ({ ...each, state: 'done' }));
  } catch (error) {
    if ((error as Error).name === 'AbortError') steps.value = [];
    else {
      console.error(error);
      failure.value = error;
      steps.value = steps.value.map((each) => (each.state === 'now' ? { ...each, state: 'bad' } : each));
    }
  } finally {
    isBusy.value = false;
  }
}

async function writeTo(folder: FileSystemDirectoryHandle, files: ReadonlyMap<string, Bytes>): Promise<void> {
  for (const [path, data] of files) {
    const parts = path.split('/');
    let at = folder;
    for (const part of parts.slice(0, -1)) at = await at.getDirectoryHandle(part, { create: true });
    const writer = await (await at.getFileHandle(parts.at(-1)!, { create: true })).createWritable();
    await writer.write(data);
    await writer.close();
  }
}

const show = (bytes: number): string => (bytes < 1_048_576 ? `${(bytes / 1024).toFixed(0)} KB` : `${(bytes / 1_048_576).toFixed(2)} MB`);

const groupOf = (path: string): string => {
  const kind = kindOf(path);
  return kind === 'texture' ? 'Images' : kind === 'sound' ? 'Sounds' : kind === 'font' ? 'Fonts' : path.startsWith('engine/') || /\.wasm$/.test(path) ? 'Engine and physics' : kind === 'script' || path.endsWith('.js.map') ? 'Scripts' : 'Scenes and others';
};

export function ExportSheet() {
  const open = project.value!;
  const file = open.settings.value.value;
  const done = result.value;
  const line = (label: string, children: preact.ComponentChildren) => <div style="display: grid; grid-template-columns: 130px minmax(0, 360px); gap: 16px; align-items: center; min-height: 30px"><span class="mut">{label}</span><div style="display: flex; gap: 12px; align-items: center">{children}</div></div>;
  const groups = new Map<string, number>();
  for (const [path, size] of done?.game.sizes ?? []) groups.set(groupOf(path), (groups.get(groupOf(path)) ?? 0) + size);
  const { value: error } = failure;
  const unused = (done?.game.unused ?? []).filter((path) => !isScript(path));
  // These are never in an export, since no name that is put together finds a script.
  const idle = (done?.game.unused ?? []).filter(isScript);
  const names = (paths: readonly string[]) => paths.map((path) => <div key={path} class="row"><a class="cut" onClick={() => openFile(path)}>{path}</a></div>);
  const isShort = done !== null && done.leftOut && unused.length > 0;
  const again = (leaveOut: boolean): Promise<void> => { onlyUsed.value = leaveOut; return run(delivers); };
  return (
    <div class="body">
      <div class="page">
        <h1>Export for the web</h1>
        {line('Make', <Select label="Kind of export" value={shape.value} options={[{ value: 'html', label: 'Standalone HTML, opens in any browser' }, { value: 'zip', label: 'Zip, for web servers and hosting online' }, ...(canOpenFolders() ? [{ value: 'folder', label: 'Folder on this computer, for a web server' }] : [])]} onChange={(value) => { shape.value = value as Shape; }} />)}
        {line('Page title', <TextField label="Page title" placeholder={file.name} value={title.value} onChange={(value) => { title.value = value; }} />)}
        {line('Icon', <Select label="Icon" value={icon.value ?? ''} options={[{ value: '', label: 'none' }, ...open.filesOfKind('texture')]} onChange={(value) => { icon.value = value || undefined; }} />)}
        {line('Graphics', <Select label="Graphics API" value={renderer.value} options={[{ value: 'project', label: 'As in the project settings' }, { value: 'auto', label: 'WebGPU, or else WebGL2' }, { value: 'webgpu', label: 'WebGPU only' }, { value: 'webgl2', label: 'WebGL2 only' }]} onChange={(value) => { renderer.value = value as 'project'; }} />)}
        {line('Files', <Check value={onlyUsed.value} onChange={(value) => { onlyUsed.value = value; }} title="A script can put the name of a file together, which isn’t found here. The game then can’t load that file, unless the project file lists it under files">Leave out files that nothing names</Check>)}
        {line('For finding mistakes', <Check value={debug.value} onChange={(value) => { debug.value = value; }}>Debug output, readable scripts and source maps</Check>)}
        <div style="display: flex; gap: 8px"><Button kind="primary" icon="export" disabled={isBusy.value} onClick={() => void run(true)}>{isBusy.value ? 'Exporting…' : 'Export'}</Button><Button icon="check" disabled={isBusy.value} onClick={() => void run(false)}>Only check</Button></div>
        {steps.value.map(({ text, state }) => <span key={text} class="mono" style={`color: ${state === 'bad' ? 'var(--bad-text)' : state === 'now' ? 'var(--accent)' : 'var(--good)'}`}><Icon name={state === 'done' ? 'saved' : state === 'now' ? 'saving' : 'error'} /> {text}</span>)}
        {error !== null && <Failure error={error} />}
        <span class="mut">Every export has the licenses of the engine’s parts in it: at the end of the HTML file, or as THIRD-PARTY-NOTICES.txt.</span>
      </div>
      <div class="panel" style="width: 340px">
        <div class="head">Result</div>
        <div class="scroll">
          {done === null ? <div class="row mut">Checks and sizes show up here.</div> : (
            <>
              <div class="row"><b class="grow">{show(done.size)}</b><span class="mut">{done.zipped !== null && `${show(done.zipped)} as a zip`}</span></div>
              {[...groups].sort((a, b) => b[1] - a[1]).map(([name, size]) => <div key={name} style="padding: 4px 12px; display: grid; gap: 3px"><span style="display: flex"><span class="grow">{name}</span><span class="mono">{show(size)}</span></span><span style="height: 6px; background: var(--well); border-radius: 3px"><span style={`display: block; height: 6px; border-radius: 3px; background: var(--select); width: ${(size / done.size) * 100}%`} /></span></div>)}
              <div class="section">Warnings</div>
              {troublesOf(new ExportError(done.game.warnings)).map((each) => <div key={each.message} class="note"><Problem {...each} /></div>)}
              {isShort && <div class="note"><span class="trouble"><span>{unused.length === 1 ? `${nameOf(unused[0]!)} was left out, because nothing names it. If a script puts its name together, the game can’t find it.` : `${unused.length} files were left out, because nothing names them. If a script puts their names together, the game can’t find them.`}</span><Ways ways={[{ label: `Put ${unused.length === 1 ? 'it' : 'them'} back in`, fixes: true, run: () => again(false) }]} /></span></div>}
              {done.game.warnings.length === 0 && !isShort && <div class="row" style="color: var(--good)">None</div>}
              {unused.length > 0 && (
                <>
                  <div class="section">{done.leftOut ? 'Left out' : 'Nothing names these'}</div>
                  {!done.leftOut && <div class="row mut" style="flex-wrap: wrap; white-space: normal"><span>They are in the export all the same, since a script may put their names together.</span><Ways ways={[{ label: 'Leave them out', run: () => again(true) }]} /></div>}
                  {names(unused)}
                </>
              )}
              {idle.length > 0 && <><div class="section">Scripts that nothing uses</div>{names(idle)}<div class="row mut">They are not in the export.</div></>}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

function Failure({ error }: { error: unknown }) {
  const troubles = troublesOf(error);
  // The project itself may be fine, if only this export is for something else.
  const own = rendererOf(project.value!.settings.value.value);
  const isOther = renderer.value !== 'project' && renderer.value !== own && troubles.some(({ error: each }) => each instanceof LoadError && each.path.endsWith('.glsl'));
  return (
    <div class="note bad" style="margin: 0; max-width: 760px; display: grid; gap: 6px; white-space: pre-wrap">
      {troubles.map((each, index) => <Problem key={index} {...each} />)}
      <Ways ways={[...(isOther ? [{ label: `Export for ${CHOICES[own]}`, run: () => { renderer.value = 'project'; return run(delivers); } }] : []), { label: 'Try again', run: () => run(delivers) }]} />
    </div>
  );
}

