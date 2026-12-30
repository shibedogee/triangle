/** What is below the code: what is wrong, what scripts write, what builds did, and where words are. */
import { batch, computed, signal } from '@preact/signals';
import { isScript } from '@triangle/scripts';
import { shortNames } from '../brief.ts';
import { Console } from '../panels/dock.tsx';
import { nameOf } from '../project/project.ts';
import { attempt, project, view } from '../state.ts';
import { Button } from '../ui/controls.tsx';
import type { IconName } from '../ui/icons.ts';
import { Long } from '../ui/long.tsx';
import { fixNow, found, LOWER, lower, quickFix, showPlace } from './actions.ts';
import { type BuildEntry, buildLog, isBuilding, problems as buildProblems } from './build.ts';
import { codeName } from './code.ts';
import { lackOfDart, lacksDart } from './dart-install.ts';
import { dartState, getDart, isDartNeeded, retryDart } from './dart.ts';
import { goTo } from './goto.ts';
import { isReady, problemsOf } from './language.ts';
import type { Found, Problem } from './protocol.ts';

const ICONS: Partial<Record<(typeof LOWER)[number], IconName>> = { Problems: 'warning', Console: 'console', 'Find in files': 'search' };
const STRENGTHS: readonly Problem['severity'][] = ['error', 'warning', 'info'];
const WORDS = { error: 'error', warning: 'warn', info: 'hint' } as const;
const COLORS = { error: 'var(--bad-text)', warning: 'var(--accent)', info: 'var(--muted)' } as const;

const timeOf = (at: Date): string => at.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const countOf = (count: number, name: string): string => (count === 1 ? `1 ${name}` : `${count} ${name}s`);

export function Below({ path }: { path: string | null }) {
  const all = [...problemsOf.value].flatMap(([file, list]) => list.map((each) => ({ ...each, path: file })));
  const count = all.filter(({ severity }) => severity !== 'info').length + buildProblems.value.filter((each) => !problemsOf.value.has(each.path)).length;
  return (
    <div class="panel" style={`height: ${view.bottom.value}px; flex: none`}>
      <div class="head" role="tablist" style="gap: 2px; padding: 0 6px">
        {LOWER.map((name) => <Button key={name} small flat icon={ICONS[name]} role="tab" aria-selected={lower.value === name} on={lower.value === name} onClick={() => { lower.value = name; }}>{name}{name === 'Problems' && count > 0 && ` ${count}`}</Button>)}
        <span class="grow" />
        <State />
      </div>
      {lower.value === 'Problems' && <Problems all={all} path={path} />}
      {lower.value === 'Console' && <Console tools />}
      {lower.value === 'Build output' && <Output />}
      {lower.value === 'Find in files' && <Find />}
    </div>
  );
}

/** How the last build went, or what the languages are waiting for. */
function State() {
  const last = buildLog.value.at(-1);
  if (!isReady.value) return <span>Reading the types…</span>;
  if (isDartNeeded.value) {
    const state = dartState.value;
    if (lacksDart()) return <><span style="color: var(--bad-text)">Dart {lackOfDart()}</span><Button small icon="download" onClick={() => void attempt('Could not download Dart', getDart)}>Download…</Button></>;
    if (state === 'loading') return <span>Starting Dart…</span>;
    if (typeof state === 'object') return <><span style="color: var(--bad-text)" title={state.error}>Dart couldn’t be loaded</span><Button small icon="restart" onClick={() => void retryDart()}>Try again</Button></>;
  }
  if (isBuilding.value) return <span class="mono">Building…</span>;
  if (last === undefined) return null;
  const good = buildLog.value.findLast(({ size }) => size !== null);
  if (last.size === null) return <span class="mono" style="color: var(--bad-text)">Build failed{good !== undefined && ` · last good build ${timeOf(good.at)}`}</span>;
  return <span class="mono">Built {timeOf(last.at)}</span>;
}

function Problems({ all, path }: { all: readonly (Problem & { readonly path: string })[]; path: string | null }) {
  const open = project.value!;
  const lineOf = (file: string, at: number): { line: number; column: number } => { const before = (open.text(file) ?? '').slice(0, at); return { line: before.split('\n').length, column: at - before.lastIndexOf('\n') }; };
  return (
    <div class="scroll problems-list">
      {all.toSorted((a, b) => STRENGTHS.indexOf(a.severity) - STRENGTHS.indexOf(b.severity)).map((each, index) => {
        const { line, column } = lineOf(each.path, each.from);
        return (
          <div key={index} class={`row ${WORDS[each.severity]}`}>
            <span style={`color: ${COLORS[each.severity]}`}>{WORDS[each.severity]}</span>
            <span class="grow"><Long text={each.message} /></span>
            {each.code !== 0 && <span class="mut">{codeName(each.code)}</span>}
            <a onClick={() => showPlace(each.path, line, column)}>{nameOf(each.path)}:{line}:{column}</a>
            {each.fixable && <Button small icon="fix" title={each.fix === undefined ? 'Shows what can be done about it' : shortNames(each.fix)} onClick={(event) => void (each.fix === undefined ? quickFix(each.path, each, event.currentTarget) : fixNow(each.path, each))}>Quick fix</Button>}
          </div>
        );
      })}
      {all.length + buildProblems.value.length === 0 && isReady.value && <div class="row mut">No problems found.</div>}
      <Stopped path={path} />
    </div>
  );
}

/** What the last build says that the checks of the languages don't, and what it means for the others. */
function Stopped({ path }: { path: string | null }) {
  const last = buildLog.value.at(-1);
  if (last === undefined || last.problems.length === 0) return null;
  const files = [...new Set(last.problems.map((each) => each.path).filter((each) => each !== ''))];
  const others = last.scripts - files.length;
  const isKnown = (file: string): boolean => (problemsOf.value.get(file) ?? []).some(({ severity }) => severity === 'error');
  return (
    <>
      {last.problems.filter((each) => !isKnown(each.path)).map((each, index) => (
        <div key={index} class={`row ${last.size === null ? 'error' : 'warn'}`}><span style={`color: ${last.size === null ? COLORS.error : COLORS.warning}`}>{last.size === null ? 'error' : 'warn'}</span><span class="grow"><Long text={each.message} /></span>{each.path !== '' && <a onClick={() => goTo(each)}>{each.path === path ? nameOf(path) : each.path}:{each.line}:{each.column}</a>}</div>
      ))}
      {last.size === null && files.length > 0 && <div class="row mut" style="margin-top: 6px"><span>build</span><span class="grow">{files.map(nameOf).join(', ')} stopped the build.{others > 0 && ` The other ${others === 1 ? 'script is' : `${others} scripts are`} as in the last good one.`}</span></div>}
    </>
  );
}

const sizeOf = (letters: number): string => (letters < 100_000 ? `${(letters / 1000).toFixed(1)} KB` : `${Math.round(letters / 1000)} KB`);

function Output() {
  const show = ({ at, took, scripts, size, problems }: BuildEntry, index: number) => (
    <div key={index}>
      <div class="row"><span class="mut">{at.toLocaleTimeString([], { hourCycle: 'h23' })}</span><span style={`color: ${size === null ? COLORS.error : 'var(--good)'}`}>{size === null ? 'failed' : 'built'}</span><span class="grow">{size === null ? `${countOf(scripts, 'script')}, stopped after ${Math.round(took)} ms` : `${countOf(scripts, 'script')} into ${sizeOf(size)} in ${Math.round(took)} ms`}</span></div>
      {problems.map((each, number) => <div key={number} class="row"><span class="mut" style="width: 7ch" /><span style={`color: ${size === null ? COLORS.error : COLORS.warning}`}>{size === null ? 'error' : 'warn'}</span><span class="grow"><Long text={each.message} /></span>{each.path !== '' && <a onClick={() => goTo(each)}>{each.path}:{each.line}:{each.column}</a>}</div>)}
    </div>
  );
  return <div class="scroll problems-list">{buildLog.value.length === 0 ? <div class="row mut">Nothing has been built yet. Scripts are built when they are saved, and before the game plays.</div> : buildLog.value.map(show)}</div>;
}

const query = signal('');
const matches = computed((): readonly Found[] => {
  const words = query.value;
  if (words.length < 2) return [];
  const open = project.value!;
  const list: Found[] = [];
  for (const path of open.paths.value.filter((each) => isScript(each) || /\.(wgsl|glsl)$/.test(each))) {
    const text = open.textDoc(path).value.value;
    let line = 1;
    let start = 0;
    for (const each of text.split('\n')) {
      const at = each.toLowerCase().indexOf(words.toLowerCase());
      if (at >= 0) list.push({ path, line, from: start + at, to: start + at + words.length, text: each.trim() });
      start += each.length + 1;
      line += 1;
      if (list.length >= 500) return list;
    }
  }
  return list;
});

function Find() {
  const open = project.value!;
  const list = query.value.length >= 2 ? matches.value : (found.value?.list ?? []);
  const columnOf = ({ path, from }: Found): number => from - (open.text(path) ?? '').lastIndexOf('\n', from - 1);
  return (
    <>
      <div class="row" style="flex: none; padding: 5px 10px"><input id="find-in-files" class="field" type="search" placeholder="Find in scripts and shaders" aria-label="Find in files" value={query.value} onInput={(event) => { query.value = event.currentTarget.value; }} />{query.value.length < 2 && found.value !== null && <span class="mut">{found.value.title}</span>}</div>
      <div class="scroll problems-list">{list.map((each, index) => <div key={index} class="row"><a onClick={() => batch(() => goTo({ path: each.path, line: each.line, column: columnOf(each) }))}>{each.path}:{each.line}</a><span class="grow"><Long text={each.text} /></span></div>)}{list.length === 0 && query.value.length >= 2 && <div class="row mut">Nothing found.</div>}</div>
    </>
  );
}
