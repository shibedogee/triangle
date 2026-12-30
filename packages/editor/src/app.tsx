/** The frame of the editor: the bar at the top, the sheet that is open, and the bar below. */
import { effect, signal } from '@preact/signals';
import { Component, type ComponentChildren, type FunctionComponent } from 'preact';
import { useEffect, useLayoutEffect, useRef } from 'preact/hooks';
import { followSaving, saveProblem, savesItself } from './autosave.ts';
import { registerCommands } from './commands.ts';
import { LauncherDialogs } from './launcher/dialogs.tsx';
import { keepInList } from './launcher/pictures.ts';
import { Launcher } from './launcher.tsx';
import { Dock } from './panels/dock.tsx';
import { failure, followProject, game, isMuted, renderer, setMuted, state } from './play/play.ts';
import { PlayScreen } from './play/screen.tsx';
import { nameOf } from './project/project.ts';
import { isBuilding, problems } from './scripts/build.ts';
import { DartDialog } from './scripts/dart-dialog.tsx';
import { goTo } from './scripts/goto.ts';
import { follow } from './scripts/language.ts';
import { Inspector } from './scene/inspector.tsx';
import { stage } from './scene/stage.ts';
import { SceneTree } from './scene/tree.tsx';
import { Toolbar, Viewport } from './scene/viewport.tsx';
import { closeProject } from './files.ts';
import { remediesOf } from './remedies.ts';
import { attempt, commands, handleKey, messageOf, project, runCommand, scenePath, selection, SHEET_ICONS, TABS, view, workspace } from './state.ts';
import { Button, Split } from './ui/controls.tsx';
import { Icon, Logo } from './ui/icon.tsx';
import { Long } from './ui/long.tsx';
import { Dialog, forCommand, Menu, type MenuEntry, menuOwner, openMenu, Picker, Toasts } from './ui/overlays.tsx';
import { Ways } from './ui/ways.tsx';
import { sheets } from './sheets.ts';

const page = signal<'credits' | 'shortcuts' | null>(null);
registerCommands(() => { page.value = 'credits'; }, () => { page.value = 'shortcuts'; });

const line = null;
const MENUS: Readonly<Record<string, () => readonly MenuEntry[]>> = {
  File: () => [forCommand('file.newScene'), forCommand('file.newScript'), forCommand('file.newShader'), forCommand('file.newTiming'), line, forCommand('view.open'), forCommand('file.openFolder'), line, forCommand('file.save'), forCommand('file.download'), line, forCommand('file.close')],
  Edit: () => [forCommand('edit.undo'), forCommand('edit.redo'), line, forCommand('edit.cut'), forCommand('edit.copy'), forCommand('edit.paste'), forCommand('edit.duplicate'), forCommand('edit.delete'), line, forCommand('edit.selectAll'), line, forCommand('edit.settings')],
  View: () => [forCommand('view.palette'), line, ...TABS.map((name) => forCommand(`view.${name}`)), line, forCommand('view.fit'), check('view.grid', view.grid.value), check('view.colliders', view.colliders.value), check('view.navigation', view.navigation.value), check('view.bones', view.bones.value), check('view.snap', view.snap.value), line, forCommand('view.dock'), forCommand('view.console')],
  Scene: () => [forCommand('node.add'), forCommand('node.component'), forCommand('node.attach'), line, forCommand('node.rename'), forCommand('node.hide'), forCommand('node.lock'), forCommand('node.prefab'), line, forCommand('scene.bake')],
  Build: () => [forCommand('play.start'), forCommand('play.scene'), forCommand('play.pause'), forCommand('play.step'), forCommand('play.stop'), line, forCommand('build.export')],
  Help: () => [forCommand('help.shortcuts'), forCommand('help.credits')],
};
const check = (id: string, checked: boolean): MenuEntry => ({ ...forCommand(id)!, checked });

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
      <Menu /><Dialog /><LauncherDialogs /><DartDialog /><Picker /><Toasts />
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
  useEffect(follow, [open]);
  useEffect(() => keepInList(open), [open]);
  const isPlaying = state.value !== 'stopped' || failure.value !== null;
  const Sheet: FunctionComponent | undefined = sheets[workspace.value];
  return (
    <div class="app">
      <TopBar />
      {/* The game goes on while another sheet is open. */}
      {isPlaying && <div class="body" style={workspace.value === 'Scene' ? '' : 'position: absolute; visibility: hidden; pointer-events: none; width: 100%; height: 80%'}><PlayScreen /></div>}
      {isPlaying && workspace.value === 'Scene' && <><Split size={view.bottom} side="bottom" min={120} /><Dock tabs={['Console', 'Profiler', 'Assets']} /></>}
      <Boundary key={workspace.value}>
        {!isPlaying && (workspace.value === 'Scene' || workspace.value === 'Physics') && <SceneSheet />}
        {Sheet !== undefined && (workspace.value !== 'Physics' || isPlaying) && <Sheet />}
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
        <Viewport open={open} />
        {!isPhysics && <><Split size={view.bottom} side="bottom" min={120} /><Dock tabs={['Assets', 'Console', 'Animation', 'Timeline', 'Tile palette']} /></>}
      </div>
      <Split size={view.right} side="right" />
      {view.right.value > 0 && <div class="panel" style={`width: ${view.right.value}px`}>{isPhysics ? <PhysicsRight /> : <Inspector />}</div>}
    </div>
  );
}

function TopBar() {
  const open = project.value!;
  const isRunning = game.value !== null;
  const backend = game.value?.backend ?? stage.view.value?.backend;
  const command = (id: string, label: string, kind?: 'primary', icon = commands.get(id)!.icon) => {
    const { title, key, enabled } = commands.get(id)!;
    return <Button small kind={kind} icon={icon} disabled={!(enabled?.() ?? true)} title={`${title.replace(/^.*?: /, '')}${key ? ` (${key})` : ''}`} onClick={() => runCommand(id)}>{label}</Button>;
  };
  return (
    <div class="top">
      <button type="button" class="brand" title="All projects" onClick={() => void attempt('Could not close the project', closeProject)}><Logo /><span class="cut">{open.settings.value.value.name}</span></button>
      <div class="menus" role="menubar">
        {Object.entries(MENUS).map(([name, entries]) => (
          <button key={name} type="button" role="menuitem" aria-haspopup="menu" aria-expanded={menuOwner()?.textContent === name} onClick={(event) => openMenu(event.currentTarget, entries())}
            onPointerEnter={(event) => { const owner = menuOwner(); if (owner !== null && owner.parentElement === event.currentTarget.parentElement && owner !== event.currentTarget) openMenu(event.currentTarget, entries()); }}>{name}</button>
        ))}
      </div>
      <div class="tabs" role="tablist" aria-label="Sheets">{TABS.map((name) => <button key={name} type="button" role="tab" aria-selected={workspace.value === name} onClick={() => { workspace.value = name; }}><Icon name={SHEET_ICONS[name]} />{name}</button>)}</div>
      <span class="grow" />
      {isRunning ? command('play.start', 'Start again', undefined, 'restart') : command('play.start', state.value === 'starting' ? 'Starting…' : 'Play', 'primary')}
      {isRunning && <span class="spare">{state.value === 'paused' ? command('play.pause', 'Go on', undefined, 'play') : command('play.pause', 'Pause')}{command('play.step', 'Step')}</span>}
      {(isRunning || state.value !== 'stopped' || failure.value !== null) && <Button small icon="stop" onClick={() => runCommand('play.stop')} title="Stop (Shift+F5)">Stop</Button>}
      {backend !== undefined && <span class="pill" title="What draws the picture">{backend === 'webgpu' ? 'WebGPU' : 'WebGL2'}</span>}
      <Button small flat icon="settings" onClick={() => { workspace.value = 'Settings'; }} on={workspace.value === 'Settings'}>Settings</Button>
      <Button small icon="export" onClick={() => { workspace.value = 'Export'; }} on={workspace.value === 'Export'}>Export</Button>
    </div>
  );
}

function StatusBar() {
  const open = project.value!;
  const count = open.dirty.value.length;
  const [first] = problems.value;
  const isSaving = savesItself.value && saveProblem.value === null;
  return (
    <div class="status">
      <button type="button" title={saveProblem.value ?? 'Save (Ctrl+S)'} onClick={() => runCommand('file.save')} style={`color: var(${count === 0 ? '--good' : isSaving ? '--muted' : '--accent'})`}><Icon name={count === 0 ? 'saved' : isSaving ? 'saving' : 'unsaved'} size={14} />{count === 0 ? 'saved' : isSaving ? 'saving…' : `${count} not saved`}</button>
      <span>{scenePath.value === null ? 'no scene' : nameOf(scenePath.value)}</span>
      {selection.value.length > 0 && workspace.value === 'Scene' && <span>{selection.value.length} selected</span>}
      <span class="grow" />
      {isBuilding.value && <span>building scripts…</span>}
      {first !== undefined && <button type="button" style="color: var(--bad-text)" onClick={() => goTo(first)}><Icon name="error" size={14} />{problems.value.length} problem{problems.value.length > 1 ? 's' : ''} in scripts</button>}
      {isMuted.value && <button type="button" onClick={() => setMuted(false)}><Icon name="muted" size={14} />muted</button>}
      {renderer.value !== 'auto' && <span>plays with {renderer.value}</span>}
      <span>{open.info.kind === 'folder' ? 'folder on this computer' : 'kept in this browser'}</span>
      <button type="button" onClick={() => runCommand('view.palette')}>Ctrl+Shift+P for commands</button>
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

