/** The bars at the top and at the bottom, which are the same around each sheet. */
import { computed, signal, type Signal } from '@preact/signals';
import { useEffect } from 'preact/hooks';
import { saveProblem, savesItself } from './autosave.ts';
import { closeProject } from './files.ts';
import { git } from './git.ts';
import { failure, frames, game, played, renderer, restartWith, state } from './play/play.ts';
import { API_NAMES, type GraphicsApi, rendererOf } from './project/graphics.ts';
import { nameOf } from './project/project.ts';
import { stage } from './scene/stage.ts';
import { problems as buildProblems } from './scripts/build.ts';
import { dartState, isDartNeeded } from './scripts/dart.ts';
import { goTo } from './scripts/goto.ts';
import { isReady, problemsOf } from './scripts/language.ts';
import { attempt, commands, inGame, project, runCommand, sceneProblem, SHEET_ICONS, sheetStatus, TABS, view, workspace } from './state.ts';
import { Icon, Logo } from './ui/icon.tsx';
import type { IconName } from './ui/icons.ts';
import { forCommand, type MenuEntry, menuOwner, openMenu } from './ui/overlays.tsx';

const line = null;
const check = (id: string, checked: boolean): MenuEntry => ({ ...forCommand(id)!, checked });
const MENUS: Readonly<Record<string, () => readonly MenuEntry[]>> = {
  File: () => [forCommand('file.newScene'), forCommand('file.newScript'), forCommand('file.newShader'), forCommand('file.newTiming'), line, forCommand('view.open'), forCommand('file.openFolder'), line, forCommand('file.save'), forCommand('file.download'), line, forCommand('file.close')],
  Edit: () => [forCommand('edit.undo'), forCommand('edit.redo'), line, forCommand('edit.cut'), forCommand('edit.copy'), forCommand('edit.paste'), forCommand('edit.duplicate'), forCommand('edit.delete'), line, forCommand('edit.selectAll'), line, forCommand('edit.settings'), forCommand('edit.preferences')],
  View: () => [forCommand('view.palette'), line, ...TABS.map((name) => forCommand(`view.${name}`)), line, forCommand('view.fit'), check('view.grid', view.grid.value), check('view.colliders', view.colliders.value), check('view.navigation', view.navigation.value), check('view.bones', view.bones.value), check('view.snap', view.snap.value), line, forCommand('view.dock'), forCommand('view.console')],
  Scene: () => [forCommand('node.add'), forCommand('node.component'), forCommand('node.attach'), line, forCommand('node.rename'), forCommand('node.hide'), forCommand('node.lock'), forCommand('node.prefab'), line, forCommand('scene.bake')],
  Build: () => [forCommand('play.start'), forCommand('play.scene'), forCommand('play.pause'), forCommand('play.step'), forCommand('play.stop'), line, forCommand('build.export')],
  Help: () => [forCommand('help.shortcuts'), forCommand('help.credits')],
};

/** What an automatic project draws with in this browser. Null until the browser has said it. */
export const automatic: Signal<GraphicsApi | null> = signal(null);
const askBrowser = async (): Promise<void> => {
  // Typed as always there, but older browsers and pages without https don't have it.
  const adapter = await (navigator.gpu as GPU | undefined)?.requestAdapter().catch(() => null);
  automatic.value = adapter ? 'webgpu' : 'webgl2';
};

/** What the project draws with in this browser if nobody chose anything else in the editor. */
const usual = computed((): GraphicsApi | null => {
  const choice = project.value === null ? 'auto' : rendererOf(project.value.settings.value.value);
  return choice === 'auto' ? automatic.value : choice;
});

/** Whether someone told the editor to draw the game, or the scene, with WebGL2. */
export const isWebGl2Chosen = computed(() => (inGame.value ? renderer.value : view.graphics.value) === 'webgl2');

/** What draws the running game, or the scene. Until one of them is there, what it is going to be drawn with. */
export const backend = computed((): GraphicsApi | null => {
  const drawing = inGame.value ? game.value?.backend : stage.view.value?.backend;
  if (drawing !== undefined) return drawing;
  if (isWebGl2Chosen.value) return 'webgl2';
  return inGame.value && renderer.value !== 'auto' ? renderer.value : usual.value;
});

/** Changes what draws the game, which has to start again for that. */
export function drawWith(api: GraphicsApi): void {
  if (backend.peek() === api && failure.peek() === null) return;
  void restartWith(usual.peek() === api ? 'auto' : api);
}

const RUNNING = { starting: 'Starting…', running: 'Running', paused: 'Paused' } as const;

export function TopBar() {
  const isPlaying = state.value !== 'stopped';
  const { enabled } = commands.get('play.start')!;
  const sheet = (name: 'Settings' | 'Export', icon: IconName) => (
    <button type="button" class={`action ${name === 'Export' ? 'accent' : 'calm'}`} aria-pressed={workspace.value === name} onClick={() => { workspace.value = name; }}><Icon name={icon} />{name}</button>
  );
  return (
    <div class="top">
      <button type="button" class="brand" title="All projects" onClick={() => void attempt('Could not close the project', closeProject)}><Logo />Triangle</button>
      <div class="menus" role="menubar">
        {Object.entries(MENUS).map(([name, entries]) => (
          <button key={name} type="button" role="menuitem" aria-haspopup="menu" aria-expanded={menuOwner()?.textContent === name} onClick={(event) => openMenu(event.currentTarget, entries())}
            onPointerEnter={(event) => { const owner = menuOwner(); if (owner !== null && owner.parentElement === event.currentTarget.parentElement && owner !== event.currentTarget) openMenu(event.currentTarget, entries()); }}>{name}</button>
        ))}
      </div>
      <span class="grow" />
      <div class="tabs" role="tablist" aria-label="Sheets">{TABS.map((name) => <button key={name} type="button" role="tab" aria-selected={workspace.value === name} onClick={() => { workspace.value = name; }}><Icon name={SHEET_ICONS[name]} />{name}</button>)}</div>
      <span class="grow" />
      {!isPlaying && <button type="button" class="action play" disabled={!(enabled?.() ?? true)} title="Play the game (F5)" onClick={() => runCommand('play.start')}><Icon name="play" />Play<span class="key-name">F5</span></button>}
      {(isPlaying || failure.value !== null) && (
        <div class="running">
          {state.value !== 'stopped' && <span class={`action state ${state.value}`}><Icon name={state.value === 'paused' ? 'pause' : 'live'} />{RUNNING[state.value]}</span>}
          <button type="button" class="action stop" title="Stop (Shift+F5)" onClick={() => runCommand('play.stop')}><Icon name="stop" />Stop</button>
        </div>
      )}
      {backend.value !== null && <span class="pill" title="What draws the picture"><span class="dot round" style="width: 6px; height: 6px; background: var(--select)" />{API_NAMES[backend.value]}</span>}
      {sheet('Settings', 'settings')}
      {sheet('Export', 'export')}
    </div>
  );
}

// The bar at the bottom

/** Counts up twice a minute, for how long ago something was. */
const clock = signal(0);
setInterval(() => { clock.value += 1; }, 30_000);

function ago(time: number): string {
  const minutes = Math.floor((Date.now() - time) / 60_000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min ago`;
  return minutes < 120 ? 'an hour ago' : `${Math.floor(minutes / 60)} hours ago`;
}

/** What the bar begins with: the running game, what the open sheet has to say, or else whether all is saved. */
function message(): { readonly icon: IconName; readonly text: string } {
  const open = project.value!;
  const running = game.value;
  const count = open.dirty.value.length;
  if (saveProblem.value !== null) return { icon: 'error', text: 'Changes could not be saved' };
  if (running !== null) {
    const seconds = Math.floor(played.value);
    return { icon: 'live', text: `${state.value === 'paused' ? 'Paused' : 'Running'} ${nameOf(running.scene.path)} · ${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}` };
  }
  const own = sheetStatus[workspace.value]?.() ?? null;
  if (count > 0) {
    if (savesItself.value) return { icon: 'saving', text: 'Saving…' };
    const [first] = open.dirty.value;
    return { icon: 'unsaved', text: count === 1 ? `${nameOf(first!.path)} has unsaved changes` : `${count} files have unsaved changes` };
  }
  if (own !== null) return { icon: own.endsWith('running') ? 'live' : 'saved', text: own };
  void clock.value;
  return { icon: 'saved', text: open.savedAt.value === null ? 'Saved' : `Saved ${ago(open.savedAt.value)}` };
}

/** All that is wrong in the project, as far as the editor knows. */
const counted = computed(() => {
  const marks = [...problemsOf.value.values()].flat();
  const count = (severity: string): number => marks.filter((each) => each.severity === severity).length;
  // What a build finds is marked in the script most of the time.
  const builds = buildProblems.value.filter(({ path }) => !problemsOf.value.has(path)).length;
  void stage.drawn.value;
  const nodes = [...(stage.view.value?.problems.values() ?? [])].reduce((sum, parts) => sum + parts.size, 0);
  return { errors: count('error') + builds + nodes + (sceneProblem.value === null ? 0 : 1), warnings: count('warning'), inScripts: marks.length + builds > 0 };
});

function showProblems(): void {
  const { errors, warnings, inScripts } = counted.peek();
  const [first] = buildProblems.peek();
  if (first !== undefined) goTo(first);
  else if (inScripts || errors + warnings === 0) workspace.value = 'Script';
  else if (workspace.peek() !== 'Physics') workspace.value = 'Scene';
}

/** How many pictures a second the browser draws, measured for a moment every two seconds. */
const rate = signal(0);
function measure(): () => void {
  let timer = 0;
  let frame = 0;
  const sample = (): void => {
    if (document.visibilityState === 'hidden') { timer = window.setTimeout(sample, 2000); return; }
    let [count, from] = [-1, 0];
    const step = (time: number): void => {
      count += 1;
      if (count === 0) from = time;
      if (count === 0 || time - from < 400) { frame = requestAnimationFrame(step); return; }
      rate.value = Math.round((count * 1000) / (time - from));
      timer = window.setTimeout(sample, 1600);
    };
    frame = requestAnimationFrame(step);
  };
  timer = window.setTimeout(sample, 1000);
  return () => { clearTimeout(timer); cancelAnimationFrame(frame); };
}

function Pace() {
  useEffect(measure, []);
  void rate.value;
  const running = game.value;
  const recent = running === null ? [] : frames.slice(-30);
  const ms = running === null ? (['Scene', 'Physics'].includes(workspace.value) ? stage.took.value : 0) : recent.reduce((sum, { total }) => sum + total, 0) / (recent.length || 1);
  const parts = [backend.value === null ? null : API_NAMES[backend.value], rate.value === 0 ? null : `${running === null || state.value === 'paused' ? rate.value : Math.round(running.stats.fps)} fps`, ms > 0 ? `${ms.toFixed(1)} ms` : null];
  return <span title={running === null ? 'What draws the scene, how often the browser shows a new picture, and how long the scene takes' : 'What draws the game, its pictures in a second, and how long one takes'}>{parts.filter(Boolean).join(' · ')}</span>;
}

export function StatusBar() {
  useEffect(() => void askBrowser(), []);
  const { icon, text } = message();
  const open = project.value!;
  const { errors, warnings } = counted.value;
  const isStarting = !isReady.value || (isDartNeeded.value && dartState.value !== 'ready' && typeof dartState.value !== 'object');
  return (
    <div class="status">
      <button type="button" title={saveProblem.value ?? 'Save (Ctrl+S)'} style="gap: 6px" onClick={() => runCommand('file.save')}><Icon name={icon} size={14} />{text}</button>
      <span title={open.info.kind === 'folder' ? 'In a folder on this computer' : 'Kept in this browser'}>{[open.settings.value.value.name, ...(git.value === null ? [] : [git.value.branch, ...(git.value.changed.length === 0 ? [] : [`${git.value.changed.length} uncommitted`])])].join(' · ')}</span>
      <span class="grow" />
      <button type="button" title={`${errors === 1 ? '1 error' : `${errors} errors`}, ${warnings === 1 ? '1 warning' : `${warnings} warnings`}`} onClick={showProblems}><Icon name="error" size={14} />{errors}<Icon name="warning" size={14} />{warnings}</button>
      <span title="Completes, checks and explains scripts">{isStarting ? 'Language support starting…' : 'Language support ready'}</span>
      <span title="The physics engine, compiled to WebAssembly">Box2D (Wasm)</span>
      <Pace />
    </div>
  );
}
