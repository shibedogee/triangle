/** The frame of the editor: the bar at the top, the sheet that is open, and the bar below. */
import { effect, signal } from '@preact/signals';
import { Component, type ComponentChildren, type FunctionComponent } from 'preact';
import { useEffect, useLayoutEffect, useRef } from 'preact/hooks';
import { followSaving } from './autosave.ts';
import { followDisk } from './disk.ts';
import { StatusBar, TopBar } from './bars.tsx';
import { registerCommands } from './commands.ts';
import { LauncherDialogs } from './launcher/dialogs.tsx';
import { keepInList } from './launcher/pictures.ts';
import { Launcher } from './launcher.tsx';
import { RendererNote } from './notes.tsx';
import { Opening } from './launcher/opening.tsx';
import { Dock } from './panels/dock.tsx';
import { followProject } from './play/play.ts';
import { PlayScreen } from './play/screen.tsx';
import { DartDialog } from './scripts/dart-dialog.tsx';
import { follow } from './scripts/language.ts';
import { Inspector } from './scene/inspector.tsx';
import { SceneTree } from './scene/tree.tsx';
import { Toolbar, Viewport } from './scene/viewport.tsx';
import { remediesOf } from './remedies.ts';
import { commands, handleKey, inGame, messageOf, project, runCommand, view, workspace } from './state.ts';
import { Button, Split } from './ui/controls.tsx';
import { Logo } from './ui/icon.tsx';
import { Long } from './ui/long.tsx';
import { Dialog, Menu, Picker, Toasts } from './ui/overlays.tsx';
import { Ways } from './ui/ways.tsx';
import { sheets } from './sheets.ts';

const page = signal<'credits' | 'shortcuts' | null>(null);
registerCommands(() => { page.value = 'credits'; }, () => { page.value = 'shortcuts'; });

export function App() {
  useEffect(() => {
    addEventListener('keydown', handleKey);
    return () => removeEventListener('keydown', handleKey);
  }, []);
  useEffect(() => effect(() => { document.title = project.value === null ? 'Triangle' : `${project.value.dirty.value.length > 0 ? '● ' : ''}${project.value.settings.value.value.name} – Triangle`; }), []);
  return (
    <>
      {project.value === null ? <Launcher /> : <Editor key={project.value.info.id} />}
      {page.value !== null && <Overlay />}
      <Menu /><Dialog /><LauncherDialogs /><Opening /><DartDialog /><Picker /><Toasts />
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
  useEffect(follow, [open]);
  useEffect(() => keepInList(open), [open]);
  const Sheet: FunctionComponent | undefined = sheets[workspace.value];
  return (
    <div class="app">
      <TopBar />
      {/* The game goes on while another sheet is open. */}
      {inGame.value && <div class="body" style={workspace.value === 'Scene' ? '' : 'position: absolute; visibility: hidden; pointer-events: none; width: 100%; height: 80%'}><PlayScreen /></div>}
      {inGame.value && workspace.value === 'Scene' && <><Split size={view.bottom} side="bottom" min={120} /><Dock tabs={['Console', 'Profiler', 'Assets']} /></>}
      <Boundary key={workspace.value}>
        {!inGame.value && (workspace.value === 'Scene' || workspace.value === 'Physics') && <SceneSheet />}
        {Sheet !== undefined && (workspace.value !== 'Physics' || inGame.value) && <Sheet />}
      </Boundary>
      {/* The Export window has a bar of its own there. */}
      {workspace.value !== 'Export' && <StatusBar />}
    </div>
  );
}

/** The scene and physics sheets share the picture. */
function SceneSheet() {
  const open = project.value!;
  const isPhysics = workspace.value === 'Physics';
  const { PhysicsLeft, PhysicsRight, PhysicsBar } = sheets;
  return (
    <div class="body">
      {view.left.value > 0 && <div class="panel" style={`width: ${view.left.value}px`}>{isPhysics ? <PhysicsLeft /> : <SceneTree />}</div>}
      <Split size={view.left} side="left" />
      <div class="main">
        {isPhysics ? <PhysicsBar /> : <Toolbar />}
        <RendererNote />
        <Viewport open={open} />
        {!isPhysics && <><Split size={view.bottom} side="bottom" min={120} /><Dock tabs={['Assets', 'Console', 'Animation', 'Timeline', 'Tile palette']} /></>}
      </div>
      <Split size={view.right} side="right" />
      {view.right.value > 0 && <div class="panel" style={`width: ${view.right.value}px`}>{isPhysics ? <PhysicsRight /> : <Inspector />}</div>}
    </div>
  );
}

function Overlay() {
  const { Credits } = sheets;
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => box.current!.focus(), []);
  return (
    <div ref={box} tabIndex={-1} class="app" style="position: fixed; inset: 0; z-index: 40; background: var(--app); outline: none" onKeyDown={(event) => { event.stopPropagation(); if (event.key === 'Escape') page.value = null; }}>
      <div class="top"><span class="brand"><Logo />Triangle</span><span class="grow" /><Button icon="close" onClick={() => { page.value = null; }}>Close</Button></div>
      {page.value === 'credits' ? <Credits /> : (
        <div class="page"><h1>Shortcuts</h1><span class="mut">On a Mac, Cmd works like Ctrl.</span>
          <div style="columns: 3 280px; column-gap: 40px">{[...commands.values()].filter(({ key }) => key !== undefined).map(({ id, title, key }) => <div key={id} class="row" style="padding: 0; break-inside: avoid"><span class="grow">{title}</span><span class="chip mono" style="cursor: default">{key}</span></div>)}</div>
          <h2>In the picture of the scene</h2>
          <span>Turn the wheel to zoom, drag with the middle or right button or with Space to look around. Shift+click selects more. Alt+drag makes a copy. Ctrl turns snapping around while dragging. When painting tiles, Shift fills a rectangle, Alt takes the tile under the mouse, and the right button rubs out.</span></div>
      )}
    </div>
  );
}

