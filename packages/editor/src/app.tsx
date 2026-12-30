/** The frame of the editor: the bar at the top, the sheet that is open, and the bar below. */
import { effect } from '@preact/signals';
import { Component, type ComponentChildren, type FunctionComponent } from 'preact';
import { useEffect, useLayoutEffect, useRef } from 'preact/hooks';
import { followSaving } from './autosave.ts';
import { followDisk } from './disk.ts';
import { followGit } from './git.ts';
import { StatusBar, TopBar } from './bars.tsx';
import { registerCommands } from './commands.ts';
import { LauncherDialogs } from './launcher/dialogs.tsx';
import { openDropped } from './launcher/drop.ts';
import { keepInList } from './launcher/pictures.ts';
import { Frame } from './launcher/frame.tsx';
import { page } from './launcher/page.ts';
import { RendererNote } from './notes.tsx';
import { Opening } from './launcher/opening.tsx';
import { Dock } from './panels/dock.tsx';
import { followProject } from './play/play.ts';
import { PlayScreen } from './play/screen.tsx';
import { RuntimeDialog } from './exporting/runtime-dialog.tsx';
import { DartDialog } from './scripts/dart-dialog.tsx';
import { follow } from './scripts/language.ts';
import { Inspector } from './scene/inspector.tsx';
import { SceneTree } from './scene/tree.tsx';
import { Toolbar, Viewport } from './scene/viewport.tsx';
import { remediesOf } from './remedies.ts';
import { handleKey, inGame, messageOf, project, runCommand, view, workspace } from './state.ts';
import { Split } from './ui/controls.tsx';
import { Long } from './ui/long.tsx';
import { Dialog, Menu, Picker, Toasts } from './ui/overlays.tsx';
import { Ways } from './ui/ways.tsx';
import { sheets } from './sheets.ts';

registerCommands();

export function App() {
  useEffect(() => {
    addEventListener('keydown', handleKey);
    return () => removeEventListener('keydown', handleKey);
  }, []);
  useEffect(() => effect(() => { document.title = project.value === null ? 'Triangle' : `${project.value.dirty.value.length > 0 ? '● ' : ''}${project.value.settings.value.value.name} – Triangle`; }), []);
  return (
    <>
      {project.value === null ? <Launcher /> : <Editor key={project.value.info.id} />}
      {project.value !== null && page.value !== null && <Overlay />}
      <Menu /><Dialog /><LauncherDialogs /><Opening /><DartDialog /><RuntimeDialog /><Picker /><Toasts />
    </>
  );
}

/** Keeps what is around a part of the editor that has stopped, and lets one go on. */
class Boundary extends Component<{ children: ComponentChildren }, { error: unknown }> {
  override state = { error: null };

  override componentDidCatch(error: unknown): void {
    console.error(error);
    this.setState({ error });
  }

  override render() {
    const { error } = this.state;
    if (error === null) return this.props.children;
    return (
      <div class="empty" style="flex: 1; background: var(--well)"><b>This part of the editor has stopped</b><span><Long text={messageOf(error)} /></span>
        <div style="display: flex; gap: 8px"><Ways ways={[...remediesOf(error), { label: 'Show it again', icon: 'restart', run: () => this.setState({ error: null }) }, { label: 'Download the project', icon: 'download', run: () => runCommand('file.download') }]} large /></div>
      </div>
    );
  }
}

function Editor() {
  const open = project.value!;
  useEffect(() => followProject(open), [open]);
  useEffect(() => followSaving(open), [open]);
  useEffect(() => followDisk(open), [open]);
  useEffect(() => followGit(open), [open]);
  useEffect(follow, [open]);
  useEffect(() => keepInList(open), [open]);
  const Sheet: FunctionComponent | undefined = sheets[workspace.value];
  return (
    <div class="app">
      <TopBar />
      {/* The game goes on while another sheet is open. */}
      {inGame.value && <div class="body" style={workspace.value === 'Scene' ? '' : 'position: absolute; visibility: hidden; pointer-events: none; width: 100%; height: 80%'}><PlayScreen /></div>}
      <Boundary key={workspace.value}>
        {(workspace.value === 'Physics' || (workspace.value === 'Scene' && !inGame.value)) && <SceneSheet />}
        {Sheet !== undefined && <Sheet />}
      </Boundary>
      {/* The settings and the Export window have a bar of their own there. */}
      {workspace.value !== 'Export' && workspace.value !== 'Settings' && <StatusBar />}
    </div>
  );
}

/** The scene and physics sheets share the picture. */
function SceneSheet() {
  const open = project.value!;
  const isPhysics = workspace.value === 'Physics';
  const { PhysicsLeft, PhysicsRight, PhysicsBar, PhysicsDock, Editing } = sheets;
  return (
    <div class="body">
      {view.left.value > 0 && <div class="panel" style={`width: ${view.left.value}px`}>{isPhysics ? <PhysicsLeft /> : <SceneTree />}</div>}
      <Split size={view.left} side="left" />
      <div class="main">
        {isPhysics ? <PhysicsBar /> : <Toolbar />}
        <RendererNote />
        <Viewport open={open}>{isPhysics && <Editing />}</Viewport>
        <Split size={view.bottom} side="bottom" min={120} />
        {isPhysics ? view.bottom.value > 0 && <div class="panel" style={`height: ${view.bottom.value}px; flex: none`}><PhysicsDock /></div> : <Dock tabs={['Assets', 'Console', 'Animation', 'Timeline', 'Tile palette']} />}
      </div>
      <Split size={view.right} side="right" />
      {view.right.value > 0 && <div class="panel" style={`width: ${view.right.value}px`}>{isPhysics ? <PhysicsRight /> : <Inspector />}</div>}
    </div>
  );
}

/** Without a project. */
const Launcher = () => (
  <div class="app" onDragOver={(event) => event.preventDefault()} onDrop={(event) => { event.preventDefault(); if (event.dataTransfer?.types.includes('Files')) openDropped(event.dataTransfer); }}><Frame /></div>
);

/** One of the pages over the project that is open. */
function Overlay() {
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => box.current!.focus(), []);
  return (
    <div ref={box} tabIndex={-1} class="app" style="position: fixed; inset: 0; z-index: 40; background: var(--app); outline: none" onKeyDown={(event) => { event.stopPropagation(); if (event.key === 'Escape') page.value = null; }}><Frame /></div>
  );
}
