/** What is shown while the game runs: its picture with the tools above it, and what is beside and below it. */
import { batch, computed, signal } from '@preact/signals';
import { useEffect, useRef } from 'preact/hooks';
import { automatic, backend } from '../bars.tsx';
import { troublesOf } from '../remedies.ts';
import { displayOf, screenBox } from '../project/aspect.ts';
import { API_NAMES, AUTOMATIC, type GraphicsApi, rendererOf } from '../project/graphics.ts';
import { attempt, kept, playRoom, project, toast, view, workspace } from '../state.ts';
import { Button, Select, Split, Toggle, useSize } from '../ui/controls.tsx';
import { Long } from '../ui/long.tsx';
import { RendererNote, StumbleNote } from '../notes.tsx';
import { PlayDock } from '../panels/dock.tsx';
import { Problem, solving, useWays, Ways } from '../ui/ways.tsx';
import { LiveInspector, LiveTree, megabytes, Watches } from './live.tsx';
import { openInTab } from './open-tab.ts';
import { failure, game, holder, isMuted, progress, renderer, restart, scriptMemory, setColliders, setMuted, setNavigation, showColliders, showNavigation, showOutline, showStats, state, step, stop, tick, togglePause, tryAgain } from './play.ts';

/** Folds the panels around the game, and brings them back. */
function fillWindow(): void {
  const { left, right, bottom } = playRoom;
  const before = [left.peek(), right.peek(), bottom.peek()] as const;
  batch(() => { left.value = 0; right.value = 0; bottom.value = 0; size.value = 'fit'; });
  toast('info', 'The game fills the window', undefined, { label: 'Show the panels again', run: () => batch(() => { [left.value, right.value, bottom.value] = before; }) });
}

/** How large the picture is, unless it is that of another screen. */
const size = kept('playSize', 'fit');
const SIZES: Readonly<Record<string, string>> = { fit: 'fit', 1: '100 %', 0.5: '50 %' };
/** By the ids of `SCREENS`. Phones count in the pixels of a page, which are larger than those of the screen. */
const VIEWPORTS: Readonly<Record<string, string>> = {
  wide: '1920 × 1080', laptop: '1920 × 1200 laptop', old: '2048 × 1536 tablet', ultrawide: '3440 × 1440 ultrawide', superwide: '5120 × 1440 ultrawide', phone: '844 × 390 phone', 'phone-upright': '390 × 844 phone',
};

function ViewportSize() {
  const { width, height } = displayOf(project.value!.settings.value.value, 'project');
  const isOwn = VIEWPORTS[view.screen.value] === undefined;
  return (
    <span class="viewport"><Select label="Viewport size" title="The screen that the game is played on, or how large its own picture is" value={isOwn ? (SIZES[size.value] === undefined ? 'fit' : size.value) : view.screen.value}
      options={[...Object.keys(SIZES).toSorted((a) => (a === 'fit' ? -1 : 1)).map((value) => ({ value, label: `${width} × ${height} · ${SIZES[value]}` })), ...Object.entries(VIEWPORTS).map(([value, label]) => ({ value, label }))]}
      onChange={(value) => batch(() => { if (SIZES[value] === undefined) view.screen.value = value; else { view.screen.value = 'project'; size.value = value; } })} /></span>
  );
}

/** What the game would draw with if nobody chose anything here. */
const usual = computed(() => { const choice = project.value === null ? 'auto' : rendererOf(project.value.settings.value.value); return choice === 'auto' ? automatic.value : choice; });

/** Changes what draws the game, which has to start again for that. */
function drawWith(api: GraphicsApi): void {
  if (backend.peek() === api && failure.peek() === null) return;
  renderer.value = usual.peek() === api ? 'auto' : api;
  void restart();
}

export function PlayScreen() {
  const isRunning = game.value !== null;
  const now = state.value === 'stopped' || renderer.value === 'auto' ? backend.value : renderer.value;
  const { left, right, bottom } = playRoom;
  return (
    <>
      {left.value > 0 && <div class="panel" style={`width: ${left.value}px`}><LiveTree /><Watches /></div>}
      <Split size={left} side="left" />
      <div class="main">
        <div class="tool play" role="toolbar" aria-label="Play tools">
          <Button icon="pause" disabled={!isRunning} on={state.value === 'paused'} onClick={togglePause} title="Pause or go on (F6)">Pause</Button>
          <Button icon="step" disabled={!isRunning} onClick={step} title="One frame (F10)">Step</Button>
          <ViewportSize />
          {(['webgpu', 'webgl2'] as const).map((api) => <Button key={api} on={now === api} aria-pressed={now === api} title={now === api ? 'Draws the game now' : `Starts the game again with ${API_NAMES[api]}`} onClick={() => drawWith(api)}>{API_NAMES[api]}</Button>)}
          <span class="switches">
            <Toggle icon="colliders" label="Colliders" title="Colliders" value={showColliders} onChange={setColliders} />
            <Toggle icon="navmesh" label="Ways" title="Shows navigation meshes, and the ways that path finders are going" value={showNavigation} onChange={setNavigation} />
            <Toggle icon="profiler" label="Stats" title="Shows how long frames take" value={showStats} />
            <Toggle icon="outline" label="Outline" title="Outline around the game: green while it runs, amber while it is paused" value={showOutline} />
            <Toggle icon="muted" label="Mute" title="Mute" value={isMuted} onChange={setMuted} />
          </span>
          <Button icon="to-start" disabled={state.value === 'starting'} onClick={() => void restart()} title="Starts over with the changed project">Restart</Button>
          <Button icon="go-to" onClick={() => void attempt('Could not open the game in a tab', openInTab)} title="Plays the game in a tab of its own, as its players see it">Open in tab</Button>
          <Button class="bare" icon="fullscreen" title="Full screen" disabled={!isRunning} onClick={() => void holder.value?.requestFullscreen().catch(() => toast('info', 'The browser doesn’t let this page fill the screen', undefined, { label: 'Fill the window', run: fillWindow }))} />
        </div>
        <RendererNote /><StumbleNote />
        <Picture />
        <Split size={bottom} side="bottom" min={120} />
        <PlayDock height={bottom.value} />
      </div>
      <Split size={right} side="right" />
      {right.value > 0 && <div class="panel" style={`width: ${right.value}px`}><LiveInspector /></div>}
    </>
  );
}

/** Around the picture, with its frame. */
const ROOM = 2 * (14 + 2);

function Picture() {
  const host = useRef<HTMLDivElement>(null);
  const outer = useSize((width, height) => { area.value = { width, height }; });
  useEffect(() => { holder.value = host.current; return () => { holder.value = null; }; }, []);
  const file = project.value?.settings.value.value;
  const { width: w, height: h } = screenBox(file, view.screen.value);
  const isOwn = VIEWPORTS[view.screen.value] === undefined;
  const scale = isOwn && Number(size.value) > 0 ? Number(size.value) : Math.min((area.value.width - ROOM) / w, (area.value.height - ROOM) / h);
  const failed = failure.value;
  return (
    <div ref={outer} class="view playing">
      <div class="place"><div ref={host} class={`game ${state.value}${showOutline.value ? '' : ' no-outline'}`} hidden={failed !== null} style={`width: ${Math.max(w * scale, 1) + 4}px; height: ${Math.max(h * scale, 1) + 4}px`} /></div>
      {state.value === 'starting' && failed === null && <div class="empty" style="position: absolute; inset: 0"><b>Starting…</b><progress value={progress.value} style="max-width: 240px" /></div>}
      {failed !== null && (
        <div class="empty" style="position: absolute; inset: 0"><b>The game didn’t start</b>
          <Failure {...failed} />
        </div>
      )}
      {showStats.value && game.value !== null && <Stats />}
    </div>
  );
}
const area = signal({ width: 800, height: 450 });

/** Why the game didn't start, and what helps. It starts again as soon as something was solved. */
function Failure({ error, place, missing }: NonNullable<typeof failure.value>) {
  const troubles = troublesOf(error, { place });
  const [first] = troubles;
  const own = useWays(first!);
  const ways = troubles.length > 1 || missing !== null ? [] : solving(own, startOver);
  return (
    <>
      <div class="troubles">{troubles.map((each, index) => (troubles.length === 1 ? <span key={index}><Long text={each.message} /></span> : <Problem key={index} {...each} onSolved={startOver} />))}</div>
      <div style="display: flex; gap: 8px; flex-wrap: wrap; justify-content: center">
        {missing !== null && <Button kind="primary" icon="fix" onClick={() => void tryAgain(true)} title={AUTOMATIC}>Switch to Automatic</Button>}
        <Ways ways={ways} large />
        {renderer.value !== 'auto' && rendererOf(project.value!.settings.value.value) !== renderer.value && <Button icon="play" onClick={() => { renderer.value = 'auto'; void tryAgain(); }}>Play it as in the settings</Button>}
        <Button icon="restart" onClick={() => void tryAgain()}>Try again</Button><Button icon="back" onClick={stop}>Back to the scene</Button>
      </div>
    </>
  );
}

/** Not where the fix has led somewhere else. */
const startOver = (): void => { if (workspace.peek() === 'Scene' && failure.peek() !== null) void tryAgain(); };

function Stats() {
  void tick.value;
  const { fps, frameMs, drawCalls, sprites, bodies, contacts, voices } = game.value!.stats;
  const memory = scriptMemory();
  return (
    <div class="badge mono stats">
      <div style="color: var(--good)">{fps.toFixed(0)} fps · {frameMs.toFixed(1)} ms</div>
      <div>draw calls {drawCalls} · sprites {sprites}</div>
      <div>bodies {bodies} · contacts {contacts}</div>
      <div>voices {voices}{memory !== null && ` · scripts ${megabytes(memory)}`}</div>
    </div>
  );
}
