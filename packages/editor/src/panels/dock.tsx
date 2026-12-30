/** The lower part of the scene and play sheets: files, console, animations, tiles and the profiler. */
import { batch, signal } from '@preact/signals';
import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import { evaluate, type LogLine, logs, state } from '../play/play.ts';
import { chosen, Profiler } from '../play/screen.tsx';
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

const TABS: Readonly<Record<string, IconName>> = { Assets: 'assets', Console: 'console', Animation: 'animator', Timeline: 'timeline', 'Tile palette': 'tiles', Profiler: 'profiler' };
const levels = signal<ReadonlySet<LogLine['level']>>(new Set(['log', 'warn', 'error']));
const LEVELS = { error: 'error', warn: 'warning', log: 'info' } as const;
const words = signal('');

export function Dock({ tabs = Object.keys(TABS) }: { tabs?: readonly string[] }) {
  if (view.bottom.value === 0) return null;
  const now = tabs.includes(dockTab.value) ? dockTab.value : tabs[0]!;
  const bad = logs.value.filter(({ level }) => level === 'error').length;
  const open = (name: string): void => batch(() => {
    dockTab.value = name;
    // Animations need some room. Whoever has set a height keeps it.
    if (name === 'Animation' && view.bottom.value === DOCK_HEIGHT) view.bottom.value = 330;
  });
  return (
    <div class="panel" style={`height: ${view.bottom.value}px; flex: none`}>
      <div class="head" role="tablist" style="gap: 4px; padding: 0 8px">
        {tabs.map((name) => <Button key={name} small flat icon={TABS[name]} role="tab" aria-selected={now === name} on={now === name} onClick={() => open(name)}>{name}{name === 'Console' && bad > 0 && <span style="color: var(--bad); display: inline-flex; align-items: center; gap: 3px"><Icon name="error" size={12} />{bad}</span>}</Button>)}
        <span class="grow" />
        <Button small flat icon="close" title="Hide (Ctrl+J)" onClick={() => { view.bottom.value = 0; }} />
      </div>
      {now === 'Assets' && <FileBrowser />}
      {now === 'Console' && <Console />}
      {now === 'Animation' && <AnimationDock />}
      {now === 'Timeline' && <TimelineDock />}
      {now === 'Tile palette' && <TilePalette />}
      {now === 'Profiler' && <div class="scroll"><Profiler /></div>}
    </div>
  );
}

function LogEntry({ time, level, text, place, count, error = null, ways = [] }: LogLine) {
  const help = useWays({ error, about: { place } });
  return (
    <div class={`line ${level}`}>
      <span class="mut">{time.toFixed(2)}</span>
      <span class="grow"><Long text={text} />{count > 1 && <span class="chip" style="cursor: default; margin-left: 8px">×{count}</span>}<Ways ways={[...ways, ...(error === null ? [] : help.filter(({ fixes }) => fixes || place === null))]} /></span>
      {place && <a onClick={() => goTo(place)}>{place.path}:{place.line}</a>}
    </div>
  );
}

export function Console() {
  const list = useRef<HTMLDivElement>(null);
  const [text, setText] = useState('');
  const past = useRef<string[]>([]);
  const at = useRef(0);
  const isAtEnd = useRef(true);
  const shown = logs.value.filter(({ level, text: line }) => levels.value.has(level) && (words.value === '' || line.toLowerCase().includes(words.value.toLowerCase())));
  useLayoutEffect(() => { if (isAtEnd.current && list.current) list.current.scrollTop = list.current.scrollHeight; }, [shown.length, shown.at(-1)?.count]);
  const count = (level: LogLine['level']): number => logs.value.filter((each) => each.level === level).length;
  return (
    <div style="display: flex; flex-direction: column; flex: 1; min-height: 0">
      <div class="row" style="flex: none; border-bottom: 1px solid var(--line); padding: 4px 10px; min-height: 30px">
        {(['error', 'warn', 'log'] as const).map((level) => <button key={level} type="button" class={`chip ${levels.value.has(level) ? 'on' : ''}`} onClick={() => { const next = new Set(levels.value); if (!next.delete(level)) next.add(level); levels.value = next; }}><Icon name={LEVELS[level]} size={12} />{{ error: 'Errors', warn: 'Warnings', log: 'Logs' }[level]} {count(level)}</button>)}
        <input class="field grow" type="search" placeholder="Filter" aria-label="Filter the console" value={words.value} onInput={(event) => { words.value = event.currentTarget.value; }} />
        <Button small icon="erase" onClick={() => { logs.value = []; }}>Clear</Button>
      </div>
      <div ref={list} class="scroll console" role="log" onScroll={(event) => { const { scrollTop, scrollHeight, clientHeight } = event.currentTarget; isAtEnd.current = scrollHeight - scrollTop - clientHeight < 20; }}>
        {problems.value.map((each, index) => <div key={`problem ${index}`} class="line error"><span class="mut">build</span><span class="grow"><Long text={each.message} /></span>{each.path !== '' && <a onClick={() => goTo(each)}>{each.path}:{each.line}</a>}</div>)}
        {shown.map((each) => <LogEntry key={each.id} {...each} />)}
        {shown.length === 0 && problems.value.length === 0 && (logs.value.length === 0
          ? <Empty title="The console is empty"><span>What scripts write with Debug.log or console.log shows up here, and so do errors.</span></Empty>
          : <Empty title="Nothing fits"><span>{logs.value.length === 1 ? 'One line is' : `${logs.value.length} lines are`} hidden by the filter.</span><Button onClick={() => batch(() => { words.value = ''; levels.value = new Set(['log', 'warn', 'error']); })}>Show all</Button></Empty>)}
      </div>
      <form style="flex: none; display: flex; border-top: 1px solid var(--line); align-items: center; padding: 0 10px; gap: 6px" onSubmit={(event) => {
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
        <Icon name="next" />
        <input class="field mono" style="border: 0; background: none; height: 28px" aria-label="Run a line of JavaScript" placeholder={state.value === 'stopped' ? 'Start the game to run lines in it' : 'scene.find("Player").position.x'} value={text} onInput={(event) => setText(event.currentTarget.value)}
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
