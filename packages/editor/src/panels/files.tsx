/** The files of the project as pictures, one folder at a time. */
import { batch, signal } from '@preact/signals';
import { Fragment } from 'preact';
import { useEffect, useLayoutEffect, useRef } from 'preact/hooks';
import { kindOf } from 'triangle/files';
import { addFiles, chooseFiles, deleteFile, deleteFolder, download, filesOfDrop, moveInto, newFolder, newScene, newScript, newShader, newTimingTest, openFile, renameFile, renameFolder } from '../files.ts';
import { folderName, folderPath, insideOf, isFolder, movedWith, nearestFolder, parentOf, stepsTo } from '../project/folders.ts';
import { folderOf, nameOf, PROJECT_FILE } from '../project/project.ts';
import { active, attempt, chosenFile, dockTab, editDef, emptyFolders, fileSearch, openedFolder, project, showFile, toast, view, workspace } from '../state.ts';
import { brief } from '../brief.ts';
import { Button, Empty } from '../ui/controls.tsx';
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

/** Goes to a file, in the panel below the scene if that is what shows files now. */
const showInFolder = (path: string): void => batch(() => {
  showFile(path);
  if (workspace.peek() !== 'Scene' || dockTab.peek() !== 'Assets' || view.bottom.peek() === 0) workspace.value = 'Assets';
});

export function fileMenu(at: Element | { x: number; y: number }, path: string, isInFolder = false): void {
  const kind = kindOf(path);
  openMenu(at, [
    { label: 'Open', icon: 'go-to', run: () => openFile(path) },
    ...(['texture', 'prefab', 'sound', 'json'].includes(kind) ? [{ label: 'Put into the scene', icon: 'scene' as const, run: () => placeFile(path, stage.view.peek()?.look ?? { x: 0, y: 0 }, false) }] : []),
    ...(kind === 'script' && active.peek() !== null ? [{ label: `Attach to ${active.peek()!.def.name}`, icon: 'node-script' as const, run: () => editDef(active.peek()!.id, 'Attach script', (def) => ({ ...def, script: { file: path } })) }] : []),
    ...(isInFolder ? [] : [{ label: 'Show in its folder', icon: 'folder' as const, run: () => showInFolder(path) }]),
    { label: 'Show who uses it', icon: 'search', run: () => { const users = project.peek()!.usersOf(path); toast('info', users.length === 0 ? `Nothing names ${nameOf(path)}` : `${nameOf(path)} is used by`, users.join('\n')); } },
    null,
    { label: 'Rename or move…', icon: 'rename', disabled: path === PROJECT_FILE, run: () => void renameFile(path) },
    { label: 'Download', icon: 'download', run: () => download(nameOf(path), project.peek()!.bytes(path)!) },
    null,
    { label: 'Delete…', icon: 'delete', danger: true, disabled: path === PROJECT_FILE, run: () => void deleteFile(path) },
  ]);
}

const folderMenu = (at: Element | { x: number; y: number }, folder: string): void => openMenu(at, [
  { label: 'Open', icon: 'open-folder', run: () => { openedFolder.value = folder; } }, null,
  { label: 'Rename or move…', icon: 'rename', run: () => void renameFolder(folder) }, null,
  { label: 'Delete…', icon: 'delete', danger: true, run: () => void deleteFolder(folder) },
]);

/** What can be added to a folder. */
function addMenu(at: Element | { x: number; y: number }, folder: string): void {
  const make = (what: string, run: (folder: string) => Promise<string | null>) => (): void => void attempt(`Could not make the ${what}`, async () => { const path = await run(folder); if (path !== null) showFile(path); });
  openMenu(at, [
    { label: 'New folder…', icon: 'folder', run: () => void newFolder(folder) },
    { label: 'Import files…', icon: 'import', key: 'also .aseprite, .ldtk', run: () => void attempt('Could not add the files', async () => addFiles(await chooseFiles(), folder)) }, null,
    { label: 'New scene…', icon: 'file-scene', run: make('scene', newScene) }, { label: 'New script…', icon: 'script', run: make('script', (each) => newScript(false, undefined, each)) }, { label: 'New shader…', icon: 'file-shader', run: make('shader', newShader) },
    { label: 'Timing test', icon: 'tempo', key: 'for rhythm games', run: () => void attempt('Could not add the timing test', newTimingTest) },
  ]);
}

const DRAG_FOLDER = 'application/x-triangle-folder';
/** The file or folder that is being dragged, since the browser only tells what it is once it is dropped, and the folder below it. */
const dragged = signal<string | null>(null);
const target = signal<string | null>(null);

const startDrag = (path: string) => (event: DragEvent): void => {
  dragged.value = path;
  const data = event.dataTransfer!;
  data.setData(isFolder(path) ? DRAG_FOLDER : DRAG_FILE, path);
  if (!isFolder(path)) data.setData('text/plain', path);
  // Into another folder, or as a copy into the scene.
  data.effectAllowed = isFolder(path) ? 'move' : 'copyMove';
};
const endDrag = (): void => batch(() => { dragged.value = null; target.value = null; });

const hasFiles = (event: DragEvent): boolean => event.dataTransfer!.types.includes('Files');
const addDropped = (event: DragEvent, folder: string): void => void attempt('Could not add the files', async () => addFiles(await filesOfDrop(event.dataTransfer!), folder));

/** Lets files and folders be dropped onto something that stands for a folder. */
const dropInto = (folder: string) => ({
  onDragOver: (event: DragEvent): void => {
    const { value: path } = dragged;
    if (!hasFiles(event) && (path === null || movedWith(path, folder, project.peek()!.paths.peek()) === null)) return;
    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer!.dropEffect = hasFiles(event) ? 'copy' : 'move';
    target.value = folder;
  },
  onDragLeave: (): void => { if (target.peek() === folder) target.value = null; },
  onDrop: (event: DragEvent): void => {
    const { value: path } = dragged;
    if (!hasFiles(event) && path === null) return;
    event.preventDefault();
    event.stopPropagation();
    // What was dragged may be gone from here before the browser says that the drag has ended.
    endDrag();
    if (hasFiles(event)) addDropped(event, folder);
    else void moveInto(path!, folder);
  },
});

/** Where the folder is, from the top on. Each part of it goes there. */
function Steps({ folder, onGo }: { folder: string; onGo: (folder: string) => void }) {
  return (
    <nav class="steps-to" aria-label="Folder">
      {stepsTo(folder).map((each) => (
        <Fragment key={each}>
          {each !== '' && <Icon name="fold" size={12} />}
          <button type="button" class={`${target.value === each ? 'into' : ''}`} title={each === '' ? 'The top folder of the project' : each} aria-current={each === folder ? 'page' : undefined} onClick={() => onGo(each)} {...dropInto(each)}
            onContextMenu={(event) => { event.preventDefault(); if (each !== '') folderMenu({ x: event.clientX, y: event.clientY }, each); }}>
            {each === '' && <Icon name="folder" />}<span class="cut">{each === '' ? 'Project' : folderName(each)}</span>
          </button>
        </Fragment>
      ))}
    </nav>
  );
}

/** One folder of the project, or what fits a search in all of them. */
export function FileBrowser() {
  const open = project.value!;
  const list = useRef<HTMLDivElement>(null);
  /** What gets the focus once it is there: a file or folder, or the first one of all. */
  const next = useRef<string | null>(null);
  useEffect(() => open.onChange(() => { changes.value += 1; }), [open]);
  const { value: paths } = open.paths;
  const folder = nearestFolder(openedFolder.value, paths, emptyFolders.value);
  const words = fileSearch.value.toLowerCase().split(/\s+/).filter(Boolean);
  const isSearch = words.length > 0;
  const { folders, files } = isSearch ? { folders: [], files: paths.filter((path) => words.every((word) => path.toLowerCase().includes(word))) } : insideOf(folder, paths, emptyFolders.value);
  const go = (to: string): void => {
    if (to === folder && !isSearch) return;
    next.current = folder.startsWith(to) && to !== folder ? stepsTo(folder)[stepsTo(to).length]! : '';
    batch(() => { openedFolder.value = to; fileSearch.value = ''; });
  };
  useLayoutEffect(() => {
    if (next.current === null) return;
    const tiles = [...list.current!.querySelectorAll<HTMLElement>('.tile')];
    (tiles.find(({ dataset }) => dataset.path === next.current) ?? tiles[0] ?? list.current!).focus();
    next.current = null;
  }, [folder, isSearch]);
  const { value: chosen } = chosenFile;
  useLayoutEffect(() => { if (chosen !== null) list.current!.querySelector(`[data-path="${CSS.escape(chosen)}"]`)?.scrollIntoView({ block: 'nearest' }); }, [chosen, folder, isSearch]);
  /** Those of a file and of a folder, which must not reach the scene. */
  const keys = (does: Readonly<Record<string, () => void>>) => (event: KeyboardEvent): void => {
    if (does[event.key] === undefined) return;
    event.preventDefault();
    event.stopPropagation();
    does[event.key]!();
  };
  return (
    <div class="files" onDragOver={(event) => { if (hasFiles(event)) event.preventDefault(); }} onDrop={(event) => { if (!hasFiles(event)) return; event.preventDefault(); addDropped(event, folder); }}>
      <div class="bar">
        <Steps folder={folder} onGo={go} />
        <input class="field grow" type="search" placeholder="Search all folders" aria-label="Search files" value={fileSearch.value} onInput={(event) => { fileSearch.value = event.currentTarget.value; }} />
        <Button small icon="add" onClick={(event) => addMenu(event.currentTarget, folder)}>Add</Button>
      </div>
      <div ref={list} class="scroll grid" role="listbox" aria-label="Files" tabIndex={-1} onKeyDown={keys(folder === '' || isSearch ? {} : { Backspace: () => go(parentOf(folder)) })}
        onContextMenu={(event) => { if (event.target !== event.currentTarget) return; event.preventDefault(); addMenu({ x: event.clientX, y: event.clientY }, folder); }}>
        {folders.map(({ path, count }) => (
          <button key={path} type="button" data-path={path} class={`tile folder ${target.value === path ? 'into' : ''}`} role="option" aria-selected={false} aria-label={`Folder ${folderName(path)}`} title={`${path}, ${count === 0 ? 'empty' : count === 1 ? '1 file' : `${count} files`}`} draggable
            onClick={() => go(path)} onKeyDown={keys({ F2: () => void renameFolder(path), Delete: () => void deleteFolder(path) })}
            onContextMenu={(event) => { event.preventDefault(); folderMenu({ x: event.clientX, y: event.clientY }, path); }} onDragStart={startDrag(path)} onDragEnd={endDrag} {...dropInto(path)}>
            <span class="thumb"><Icon name="folder" size={48} /></span><span class="cut">{folderName(path)}</span>
          </button>
        ))}
        {files.map((path) => (
          <button key={path} type="button" data-path={path} class={`tile ${chosen === path ? 'selected' : ''}`} role="option" aria-selected={chosen === path} aria-label={isSearch ? `${nameOf(path)} in ${folderOf(path) === '' ? 'Project' : folderPath(folderOf(path))}` : nameOf(path)} title={path} draggable={path !== PROJECT_FILE}
            onClick={() => { chosenFile.value = path; }} onDblClick={() => openFile(path)}
            onKeyDown={keys({ Enter: () => openFile(path), F2: () => void renameFile(path), Delete: () => void deleteFile(path) })}
            onContextMenu={(event) => { event.preventDefault(); chosenFile.value = path; fileMenu({ x: event.clientX, y: event.clientY }, path, !isSearch); }} onDragStart={startDrag(path)} onDragEnd={endDrag}>
            <span class="thumb"><Thumb path={path} /></span><span class="cut">{nameOf(path)}</span>
            {isSearch && <span class="where"><Icon name="folder" size={12} /><span class="cut">{folderOf(path) === '' ? 'Project' : folderPath(folderOf(path))}</span></span>}
          </button>
        ))}
        {folders.length + files.length === 0 && (isSearch
          ? <Empty title="Nothing fits"><span>No file of the project has “{brief(fileSearch.value, 40)}” in its path.</span><Button onClick={() => { fileSearch.value = ''; }}>Clear the search</Button></Empty>
          : <span class="mut">Nothing is in this folder yet. Drop images, sounds, fonts, and files of Aseprite and LDtk here. It is gone the next time that the project is opened, unless something is in it.</span>)}
      </div>
    </div>
  );
}
