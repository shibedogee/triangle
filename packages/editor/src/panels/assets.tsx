/** The Assets sheet: all files, and a closer look at the chosen one. */
import { useEffect, useRef, useState } from 'preact/hooks';
import { kindOf } from 'triangle/files';
import { openFile } from '../files.ts';
import { playClip } from '../play/clips.ts';
import { folderPath, nearestFolder } from '../project/folders.ts';
import { decode, nameOf, PROJECT_FILE } from '../project/project.ts';
import { repaired } from '../project/spots.ts';
import { placeInJson, replaceFile } from '../remedies.ts';
import { attempt, changedOnDisk, chosenFile, emptyFolders, messageOf, openedFolder, project, reimported, revealedText, sheetStatus, SolvableError, toast, view, workspace } from '../state.ts';
import { Button, Empty, Split } from '../ui/controls.tsx';
import { FileBrowser } from './files.tsx';
import { AnimationPanel } from './frames.tsx';
import { anchorNow, AnimationPreview, ChosenFrame, Guess, ImportSettings, UsedBy } from './import-settings.tsx';
import { imageNow, type OpenSheet, useSheet } from './open-sheet.ts';
import { Carried, leftOver, SheetImage, SliceBar, tellLeftOver } from './slice.tsx';

const sizeOf = (bytes: number): string => (bytes < 1024 ? `${bytes} B` : bytes < 1_048_576 ? `${(bytes / 1024).toFixed(1)} KB` : `${(bytes / 1_048_576).toFixed(1)} MB`);

const clockOf = (date: Date): string => `${date.getHours()}:${String(date.getMinutes()).padStart(2, '0')}`;

sheetStatus.Assets = () => leftOver.value ?? (reimported.value !== null && reimported.value === chosenFile.value ? `${nameOf(reimported.value)} reimported` : null);

export function AssetsSheet() {
  const open = project.value!;
  const file = chosenFile.value !== null && open.paths.value.includes(chosenFile.value) ? chosenFile.value : null;
  const isText = file !== null && revealedText.value?.path === file;
  const image = file !== null && !isText && ['texture', 'sheet'].includes(kindOf(file)) ? imageNow() : null;
  const tools = useSheet(image);
  const isReady = tools !== null && tools.image === image;
  useEffect(() => { if (!isText) revealedText.value = null; }, [file]);
  useEffect(() => { if (tools !== null) tellLeftOver(tools); return () => tellLeftOver(null); }, [tools?.sheet.grid, tools?.picture, tools?.way]);
  const folder = nearestFolder(openedFolder.value, open.paths.value, emptyFolders.value);
  return (
    <div class="body">
      <div class="panel" style={`width: ${view.left.value || 292}px`}>
        <div class="head"><span class="title">Project files</span></div><FileBrowser />
        <div class="mut below">Files that are dropped here land in <b>{folder === '' ? 'Project' : folderPath(folder)}</b>, the folder that is open.</div>
      </div>
      <Split size={view.left} side="left" />
      <div class="main">
        {image !== null && isReady ? <><SliceBar tools={tools} /><SheetImage tools={tools} anchor={anchorNow(tools)} />{tools.type === 'sheet' ? <AnimationPanel tools={tools} /> : tools.type === 'texture' && tools.guesses.length > 0 && <Guess tools={tools} />}<Carried /></>
          : <div class="panel" style="flex: 1; min-height: 0">{file === null ? <Empty title="No file chosen"><span>Choose one on the left, or drop files there to add them.</span></Empty> : image !== null ? <Empty title="Reading the image…" /> : isText ? <TextLook key={`${file} as text`} path={file} /> : <Look key={file} path={file} />}</div>}
      </div>
      <Split size={view.right} side="right" />
      <div class="panel scroll" style={`width: ${view.right.value || 304}px; flex: none`}>
        {isReady && <><ImportSettings tools={tools} />{tools.type === 'sheet' && <><AnimationPreview tools={tools} /><ChosenFrame tools={tools} /></>}</>}
        {file !== null && (image === null || isReady) && <><UsedBy path={image ?? file} /><AboutFile path={file} tools={isReady ? tools : null} /></>}
      </div>
    </div>
  );
}

function AboutFile({ path, tools }: { path: string; tools: OpenSheet | null }) {
  const { settings: { value: { value: { world } } }, bytes } = { settings: project.value!.settings, bytes: project.value!.bytes(path) };
  const perMeter = world?.pixelsPerMeter ?? 32;
  const size = (pixels: number): number => Number((pixels / perMeter).toFixed(3));
  const changed = changedOnDisk.value.get(path);
  return (
    <>
      <div class="section">File</div>
      <div class="row mono mut" title={tools === null ? undefined : `${size(tools.picture.width)} × ${size(tools.picture.height)} m in the world`}><span style="overflow-wrap: anywhere; user-select: text">{path} · {sizeOf(bytes?.length ?? 0)}</span></div>
      {changed !== undefined && <div class="row mono mut">Changed on disk {clockOf(changed)} · reimported</div>}
    </>
  );
}

function Look({ path }: { path: string }) {
  const open = project.value!;
  const kind = kindOf(path);
  switch (kind) {
    case 'scene': case 'prefab': case 'script': case 'shader': return <Empty title={nameOf(path)}><Button kind="primary" onClick={() => openFile(path)}>Open</Button></Empty>;
    case 'sound': return <Empty title={nameOf(path)}><div style="display: flex; gap: 8px"><Button kind="primary" icon="play" onClick={() => void attempt('Could not play it', () => playClip(path))}>Play</Button><Button icon="audio" onClick={() => { workspace.value = 'Audio'; }}>Open in Audio</Button></div></Empty>;
    case 'font': return <FontLook path={path} />;
    case 'json': case 'text': case 'bitmapFont': return <TextLook path={path} />;
    default: return <Empty title={nameOf(path)}><span>{sizeOf(open.bytes(path)?.length ?? 0)}. The editor has no view for this kind of file. Scripts can load it with Assets.</span></Empty>;
  }
}

function FontLook({ path }: { path: string }) {
  const family = `look-${path.replace(/\W/g, '')}`;
  const [isReady, setReady] = useState(false);
  const [text, setText] = useState('Sphinx of black quartz, judge my vow. 0123456789');
  useEffect(() => {
    const face = new FontFace(family, `url(${project.peek()!.url(path)})`);
    void attempt('Could not read the font', async () => { await face.load(); document.fonts.add(face); setReady(true); }, replaceFile(path));
    return () => void document.fonts.delete(face);
  }, []);
  return <div class="scroll" style="padding: 20px; display: grid; gap: 16px; align-content: start"><input class="field" aria-label="Sample text" value={text} onInput={(event) => setText(event.currentTarget.value)} />{isReady && [16, 24, 40, 72].map((size) => <div key={size} style={`font: ${size}px/1.2 '${family}'; overflow-wrap: anywhere`}>{text}</div>)}</div>;
}

function TextLook({ path }: { path: string }) {
  const open = project.value!;
  const data = open.bytes(path);
  const field = useRef<HTMLTextAreaElement>(null);
  const isLarge = (data?.length ?? 0) > 400_000;
  const [text] = useState(() => (data === null || isLarge ? '' : decode(data)));
  if (isLarge) return <Empty title={nameOf(path)}><span>This file is too large to show.</span></Empty>;
  const isProject = path === PROJECT_FILE;
  const isJson = ['json', 'scene', 'prefab', 'sheet'].includes(kindOf(path));
  const goTo = (from: number, to = from): void => {
    const area = field.current!;
    area.focus();
    area.setSelectionRange(from, to);
    // The lines of the field don't wrap.
    area.scrollTop = Math.max((area.value.slice(0, from).split('\n').length - 6) * (area.scrollHeight / area.value.split('\n').length), 0);
  };
  useEffect(() => {
    const { value: place } = revealedText;
    if (place?.path !== path || field.current === null) return;
    const lines = field.current.value.split('\n');
    const from = lines.slice(0, place.line - 1).reduce((sum, { length }) => sum + length + 1, 0);
    goTo(from + place.column - 1, from + (lines[place.line - 1]?.length ?? 0));
  }, [revealedText.value]);
  const save = async (): Promise<void> => {
    const next = field.current!.value;
    if (isJson) {
      try { JSON.parse(next); } catch (error) {
        const better = repaired(next);
        const at = placeInJson(next, [error as Error]);
        const show = { label: 'Go to the mistake', run: () => goTo(at, at + 1) };
        throw better === null ? new SolvableError(messageOf(error), show) : new SolvableError(messageOf(error), { label: 'Repair and save it', run: async () => { field.current!.value = better; await save(); } }, show);
      }
    }
    await open.write(path, next);
    toast('good', `Saved ${nameOf(path)}`, undefined, ...(isJson && kindOf(path) !== 'json' ? [{ label: 'Open it', run: () => { revealedText.value = null; openFile(path); } }] : []));
  };
  return (
    <>
      <div class="tool"><span class="grow mut">{isProject ? 'Change this in the project settings' : path.endsWith('.tileset') || path.endsWith('.tilemap') ? 'Select a node with this map to paint in it, or change the text here' : 'Plain text'}</span>
        {!isProject && <Button small icon="save" onClick={() => void attempt('This is no valid JSON', save)}>Save text</Button>}</div>
      <textarea ref={field} class="field mono" wrap="off" style="flex: 1; border: 0; border-radius: 0; resize: none; padding: 12px" readOnly={isProject} aria-label={path} defaultValue={text} spellcheck={false} />
    </>
  );
}
