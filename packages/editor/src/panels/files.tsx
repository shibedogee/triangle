/** The files of the project as pictures. */
import { signal } from '@preact/signals';
import { useEffect, useRef } from 'preact/hooks';
import { kindOf } from 'triangle/files';
import { addFiles, chooseFiles, deleteFile, download, filesOfDrop, newScene, newScript, newShader, newTimingTest, openFile, renameFile } from '../files.ts';
import { folderOf, nameOf, PROJECT_FILE } from '../project/project.ts';
import { active, attempt, chosenFile, editDef, kept, project, toast } from '../state.ts';
import { Button } from '../ui/controls.tsx';
import { Icon, iconOfFile } from '../ui/icon.tsx';
import { openMenu } from '../ui/overlays.tsx';
import { DRAG_FILE, placeFile } from '../scene/viewport.tsx';
import { stage } from '../scene/stage.ts';

/** Goes up when a file changes, so that its picture is drawn anew. */
const changes = signal(0);

export function Thumb({ path, size }: { path: string; size?: number }) {
  void changes.value;
  const kind = kindOf(path);
  const style = size === undefined ? undefined : `width: ${size}px; height: ${size}px; object-fit: contain; image-rendering: pixelated; flex: none`;
  if (kind === 'texture' || path.endsWith('.svg')) return <img src={project.value?.url(path) ?? ''} alt="" draggable={false} style={style} />;
  return <Icon name={iconOfFile(path)} size={size ?? 32} />;
}

const folder = kept('folder', '');
const search = signal('');

export function fileMenu(at: Element | { x: number; y: number }, path: string): void {
  const kind = kindOf(path);
  openMenu(at, [
    { label: 'Open', icon: 'go-to', run: () => openFile(path) },
    ...(['texture', 'prefab', 'sound', 'json'].includes(kind) ? [{ label: 'Put into the scene', icon: 'scene' as const, run: () => placeFile(path, stage.view.peek()?.look ?? { x: 0, y: 0 }, false) }] : []),
    ...(kind === 'script' && active.peek() !== null ? [{ label: `Attach to ${active.peek()!.def.name}`, icon: 'node-script' as const, run: () => editDef(active.peek()!.id, 'Attach script', (def) => ({ ...def, script: { file: path } })) }] : []),
    { label: 'Show who uses it', icon: 'search', run: () => { const users = project.peek()!.usersOf(path); toast('info', users.length === 0 ? `Nothing names ${nameOf(path)}` : `${nameOf(path)} is used by`, users.join('\n')); } },
    null,
    { label: 'Rename or move…', icon: 'rename', run: () => void renameFile(path) },
    { label: 'Download', icon: 'download', run: () => download(nameOf(path), project.peek()!.bytes(path)!) },
    null,
    { label: 'Delete…', icon: 'delete', danger: true, disabled: path === PROJECT_FILE, run: () => void deleteFile(path) },
  ]);
}

export const addMenu = (at: Element): void => openMenu(at, [
  { label: 'Import files…', icon: 'import', key: 'also .aseprite, .ldtk', run: () => void attempt('Could not add the files', async () => addFiles(await chooseFiles())) }, null,
  { label: 'New scene…', icon: 'file-scene', run: () => void attempt('Could not make the scene', newScene) }, { label: 'New script…', icon: 'script', run: () => void attempt('Could not make the script', () => newScript()) }, { label: 'New shader…', icon: 'file-shader', run: () => void attempt('Could not make the shader', newShader) },
  { label: 'Timing test', icon: 'tempo', key: 'for rhythm games', run: () => void attempt('Could not add the timing test', newTimingTest) },
]);

/** Which files are shown, by the folder and the words that were typed. */
export function FileBrowser({ kinds }: { kinds?: readonly string[] }) {
  const open = project.value!;
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => open.onChange(() => { changes.value += 1; }), [open]);
  const all = open.paths.value.filter((path) => kinds === undefined || kinds.includes(kindOf(path)));
  const folders = [...new Set(all.map(folderOf))].filter(Boolean).sort();
  const words = search.value.toLowerCase().split(/\s+/).filter(Boolean);
  const inFolder = folders.includes(folder.value) ? folder.value : '';
  const shown = all.filter((path) => (words.length > 0 ? words.every((word) => path.toLowerCase().includes(word)) : inFolder === '' || path.startsWith(inFolder)));
  return (
    <div style="display: flex; flex-direction: column; min-height: 0; flex: 1" onDragOver={(event) => { if (event.dataTransfer?.types.includes('Files')) event.preventDefault(); }}
      onDrop={(event) => { const { dataTransfer } = event; if (!dataTransfer?.types.includes('Files')) return; event.preventDefault(); void attempt('Could not add the files', async () => addFiles(await filesOfDrop(dataTransfer), inFolder || undefined)); }}>
      <div class="row" style="flex: none; padding: 6px 10px; gap: 6px; border-bottom: 1px solid var(--line)">
        <select class="field" style="width: 130px" aria-label="Folder" value={inFolder} onChange={(event) => { folder.value = event.currentTarget.value; }}><option value="">All folders</option>{folders.map((each) => <option key={each} value={each}>{each}</option>)}</select>
        <input class="field grow" type="search" placeholder="Search" aria-label="Search files" value={search.value} onInput={(event) => { search.value = event.currentTarget.value; }} />
        <Button small icon="add" onClick={(event) => addMenu(event.currentTarget)}>Add</Button>
      </div>
      <div ref={list} class="scroll grid" role="listbox" aria-label="Files">
        {shown.map((path) => (
          <button key={path} type="button" class={`tile ${chosenFile.value === path ? 'selected' : ''}`} role="option" aria-selected={chosenFile.value === path} title={path} draggable
            onClick={() => { chosenFile.value = path; }} onDblClick={() => openFile(path)}
            onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); openFile(path); } else if (event.key === 'F2') { event.preventDefault(); event.stopPropagation(); void renameFile(path); } else if (event.key === 'Delete') { event.preventDefault(); event.stopPropagation(); void deleteFile(path); } }}
            onContextMenu={(event) => { event.preventDefault(); chosenFile.value = path; fileMenu({ x: event.clientX, y: event.clientY }, path); }}
            onDragStart={(event) => { event.dataTransfer!.setData(DRAG_FILE, path); event.dataTransfer!.setData('text/plain', path); event.dataTransfer!.effectAllowed = 'copy'; }}>
            <span class="thumb" style="width: 100%"><Thumb path={path} /></span><span class="cut" style="font-size: 11px; width: 100%">{nameOf(path)}</span>
          </button>
        ))}
        {shown.length === 0 && <span class="mut">{all.length === 0 ? 'Drop images, sounds, fonts, and files of Aseprite and LDtk here.' : 'No file fits.'}</span>}
      </div>
    </div>
  );
}
