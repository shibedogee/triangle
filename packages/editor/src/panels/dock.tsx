/** The lower part of the scene and play sheets: files, console, animations, tiles and the profiler. */
import { batch, signal } from '@preact/signals';
import type { ComponentChildren } from 'preact';
import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import { chosen, sizeOf } from '../play/live.tsx';
import { evaluate, type LogLine, logs, network, state } from '../play/play.ts';
import { Profiler } from '../play/profiler.tsx';
import { nameOf } from '../project/project.ts';
import { problems } from '../scripts/build.ts';
import { goTo } from '../scripts/goto.ts';
import { DOCK_HEIGHT, dockTab, view } from '../state.ts';
import { Button, Empty } from '../ui/controls.tsx';
import { Icon } from '../ui/icon.tsx';
import type { IconName } from '../ui/icons.ts';
import { Long } from '../ui/long.tsx';
import { useWays, Ways } from '../ui/ways.tsx';
import { AnimationDock } from './animation.tsx';
import { FileBrowser } from './files.tsx';
import { TilePalette } from './tile-palette.tsx';
import { TimelineDock } from './timeline.tsx';

const TABS: Readonly<Record<string, IconName | undefined>> = { Assets: 'assets', Console: 'console', Animation: 'animator', Timeline: 'timeline', 'Tile palette': 'tiles', Profiler: 'profiler', Network: undefined };
const LEVELS = { log: ['Info', 'info'], warn: ['Warn', 'warning'], error: ['Error', 'error'] } as const;
const ALL = Object.keys(LEVELS) as readonly LogLine['level'][];
const levels = signal<ReadonlySet<LogLine['level']>>(new Set(ALL));
const words = signal('');

interface TabsProps { readonly tabs: readonly string[]; readonly now: string; readonly onOpen: (name: string) => void; readonly children?: ComponentChildren }

const Tabs = ({ tabs, now, onOpen, children }: TabsProps) => (
  <div class="head lower" role="tablist">
    {tabs.map((name) => <Button key={name} small flat icon={TABS[name]} role="tab" aria-selected={now === name} on={now === name} onClick={() => onOpen(name)}>{name}</Button>)}
    <span class="grow" />
    {now === 'Console' && <ConsoleTools />}
    {children}
  </div>
);

export function Dock({ tabs }: { tabs: readonly string[] }) {
  if (view.bottom.value === 0) return null;
  const now = tabs.includes(dockTab.value) ? dockTab.value : tabs[0]!;
  const open = (name: string): void => batch(() => {
    dockTab.value = name;
    // Animations need some room. Whoever has set a height keeps it.
    if (name === 'Animation' && view.bottom.value === DOCK_HEIGHT) view.bottom.value = 330;
  });
  return (
    <div class="panel" style={`height: ${view.bottom.value}px; flex: none`}>
      <Tabs tabs={tabs} now={now} onOpen={open}><Button small flat icon="close" title="Hide (Ctrl+J)" onClick={() => { view.bottom.value = 0; }} /></Tabs>
      {now === 'Assets' && <FileBrowser />}
      {now === 'Console' && <Console />}
      {now === 'Animation' && <AnimationDock />}
      {now === 'Timeline' && <TimelineDock />}
      {now === 'Tile palette' && <TilePalette />}
    </div>
  );
}

const PLAY_TABS = ['Console', 'Profiler', 'Network'] as const;
const playTab = signal<(typeof PLAY_TABS)[number]>('Console');

/** Below the running game. */
export function PlayDock({ height }: { height: number }) {
  if (height === 0) return null;
  const now = playTab.value;
  return (
    <div class="panel" style={`height: ${height}px; flex: none`}>
      <Tabs tabs={PLAY_TABS} now={now} onOpen={(name) => { playTab.value = name as typeof now; }} />
      {now === 'Console' && <Console />}
      {now === 'Profiler' && <div class="scroll"><Profiler /></div>}
      {now === 'Network' && <Network />}
    </div>
  );
}

/** Minutes and seconds, as in `00:12.40`. */
const clockOf = (time: number): string => `${String(Math.floor(time / 60)).padStart(2, '0')}:${(Math.floor((time % 60) * 100) / 100).toFixed(2).padStart(5, '0')}`;

/** What the game has loaded, and what its scripts ask for from other places. */
function Network() {
  const list = network.value;
  const total = list.reduce((sum, { bytes }) => sum + (bytes ?? 0), 0);
  return (
    <div class="scroll console" role="table" aria-label="Network">
      {list.map(({ id, time, name, kind, bytes, ms, problem }) => (
        <div key={id} class={`line ${problem === null ? '' : 'error'}`} role="row">
          <span class="mut">{clockOf(time)}</span><span class="mut kind">{kind}</span><span class="grow">{name}{problem !== null && ` · ${problem}`}</span>
          <span class="number">{bytes === null ? '' : sizeOf(bytes)}</span><span class="number mut">{ms.toFixed(ms < 10 ? 1 : 0)} ms</span>
        </div>
      ))}
      {list.length === 0 ? <Empty title="Nothing was loaded yet"><span>The files that the game loads show up here, and what its scripts fetch from other places.</span></Empty>
        : <div class="line mut"><span>{list.length === 1 ? '1 file' : `${list.length} files`} · {sizeOf(total)}</span></div>}
    </div>
  );
}

function LogEntry({ time, level, text, place, count, error = null, ways = [], from }: LogLine) {
  const help = useWays({ error, about: { place } });
  return (
    <div class={`line ${level}`}>
      <span class="mut">{clockOf(time)}</span><span class="grade">{LEVELS[level][0].toLowerCase()}</span>
      <span class="grow"><Long text={text} />{count > 1 && <span class="chip" style="cursor: default; margin-left: 8px">×{count}</span>}<Ways ways={[...ways, ...(error === null ? [] : help.filter(({ fixes }) => fixes || place === null))]} /></span>
      {place && <a title={`${place.path}:${place.line}`} onClick={() => goTo(place)}>{nameOf(place.path)}:{place.line}</a>}
      {from && <a onClick={from.go}>{from.name}</a>}
    </div>
  );
}

/** What the console shows. */
function ConsoleTools() {
  const count = (level: LogLine['level']): number => logs.value.filter((each) => each.level === level).length + (level === 'error' ? problems.value.length : 0);
  return (
    <>
      {ALL.map((level) => {
        const isOn = levels.value.has(level);
        return <button key={level} type="button" class={`grade ${level}`} aria-pressed={isOn} title={isOn ? 'Click to hide these lines' : 'Click to show these lines'} onClick={() => { const next = new Set(levels.value); if (!next.delete(level)) next.add(level); levels.value = next; }}><Icon name={LEVELS[level][1]} />{LEVELS[level][0]} {count(level)}</button>;
      })}
      <input class="field" style="width: 140px" type="search" placeholder="Filter" aria-label="Filter the console" value={words.value} onInput={(event) => { words.value = event.currentTarget.value; }} />
      <Button small onClick={() => { logs.value = []; }}>Clear</Button>
    </>
  );
}

/** `tools` puts what is in the bar with the tabs elsewhere above the lines. */
export function Console({ tools = false }: { tools?: boolean }) {
  const list = useRef<HTMLDivElement>(null);
  const [text, setText] = useState('');
  const past = useRef<string[]>([]);
  const at = useRef(0);
  const isAtEnd = useRef(true);
  const shown = logs.value.filter(({ level, text: line }) => levels.value.has(level) && (words.value === '' || line.toLowerCase().includes(words.value.toLowerCase())));
  useLayoutEffect(() => { if (isAtEnd.current && list.current) list.current.scrollTop = list.current.scrollHeight; }, [shown.length, shown.at(-1)?.count]);
  return (
    <div style="display: flex; flex-direction: column; flex: 1; min-height: 0">
      {tools && <div class="console-tools"><ConsoleTools /></div>}
      <div ref={list} class="scroll console" role="log" onScroll={(event) => { const { scrollTop, scrollHeight, clientHeight } = event.currentTarget; isAtEnd.current = scrollHeight - scrollTop - clientHeight < 20; }}>
        {levels.value.has('error') && problems.value.map((each, index) => <div key={`problem ${index}`} class="line error"><span class="mut">build</span><span class="grade">error</span><span class="grow"><Long text={each.message} /></span>{each.path !== '' && <a title={`${each.path}:${each.line}`} onClick={() => goTo(each)}>{nameOf(each.path)}:{each.line}</a>}</div>)}
        {shown.map((each) => <LogEntry key={each.id} {...each} />)}
        {shown.length === 0 && problems.value.length === 0 && (logs.value.length === 0
          ? <Empty title="The console is empty"><span>What scripts write with Debug.log or console.log shows up here, and so do errors.</span></Empty>
          : <Empty title="Nothing fits"><span>{logs.value.length === 1 ? 'One line is' : `${logs.value.length} lines are`} hidden by the filter.</span><Button onClick={() => batch(() => { words.value = ''; levels.value = new Set(ALL); })}>Show all</Button></Empty>)}
      </div>
      <form class="command" onSubmit={(event) => {
        event.preventDefault();
        // What is in the field now, which can be newer than what was drawn last.
        const { value: line } = event.currentTarget.querySelector('input')!;
        if (line.trim() === '') return;
        past.current.push(line);
        at.current = past.current.length;
        isAtEnd.current = true;
        evaluate(line, chosen.peek());
        setText('');
      }}>
        <Icon name="play" />
        <input class="field mono" aria-label="Run JavaScript in the running game" spellcheck={false} placeholder={state.value === 'stopped' ? 'Start the game to run lines in it' : "scene.find('Player').speed = 9"} value={text} onInput={(event) => setText(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
            event.preventDefault();
            at.current = Math.min(Math.max(at.current + (event.key === 'ArrowUp' ? -1 : 1), 0), past.current.length);
            setText(past.current[at.current] ?? '');
          }} />
      </form>
    </div>
  );
}
