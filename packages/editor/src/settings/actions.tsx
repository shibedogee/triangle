/** What players press, with the names that scripts ask for. */
import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import { nameOfBinding } from 'triangle/editor';
import type { InputAction, ProjectFile } from 'triangle/files';
import { withKey } from '../project/nodes.ts';
import { askName } from '../state.ts';
import { Button } from '../ui/controls.tsx';
import { Icon } from '../ui/icon.tsx';
import type { IconName } from '../ui/icons.ts';
import { openMenu } from '../ui/overlays.tsx';
import { Section } from './parts.tsx';
import { change, draft } from './unsaved.ts';

type Binding = NonNullable<Extract<InputAction, { kind: 'button' }>['bindings']>[number];
type Actions = Readonly<Record<string, InputAction>>;

const ARROWS: Readonly<Record<string, string>> = { ArrowLeft: '←', ArrowRight: '→', ArrowUp: '↑', ArrowDown: '↓', Escape: 'Esc' };
const PAD = ['A', 'B', 'X', 'Y'];
const STICKS = ['Gamepad left stick X', 'Gamepad left stick Y', 'Gamepad right stick X', 'Gamepad right stick Y'];
const full = (binding: Binding): Exclude<Binding, string> => (typeof binding === 'string' ? { key: binding } : binding);

export function nameOf(binding: Binding): string {
  const each = full(binding);
  if ('key' in each && ARROWS[each.key] !== undefined) return ARROWS[each.key]!;
  if ('gamepadButton' in each && PAD[each.gamepadButton] !== undefined) return PAD[each.gamepadButton]!;
  if ('gamepadAxis' in each) return STICKS[each.gamepadAxis] ?? nameOfBinding(each, null);
  return 'touch' in each ? `Touch: tap ${each.touch} half` : nameOfBinding(each, null);
}
const iconOf = (binding: Binding): IconName => {
  const each = full(binding);
  return 'key' in each ? 'keyboard' : 'gamepadAxis' in each ? 'stick' : 'gamepadButton' in each ? 'gamepad' : 'mouse' in each ? 'mouse' : 'pointer';
};
const isSame = (a: Binding, b: Binding): boolean => JSON.stringify(full(a)) === JSON.stringify(full(b));

/** What stands in one chip: a binding, or the two that lead an axis to its two ends. */
interface Chip { readonly parts: readonly Binding[]; readonly text: string; readonly rest: InputAction }

export function chipsOf(action: InputAction): readonly Chip[] {
  const without = <T extends InputAction>(from: T, side: string, index: number): T => {
    const list = (from as unknown as Record<string, readonly Binding[]>)[side]!.toSpliced(index, 1);
    return withKey(from, side, list.length === 0 ? undefined : list);
  };
  if (action.kind === 'button') return (action.bindings ?? []).map((each, index) => ({ parts: [each], text: nameOf(each), rest: without(action, 'bindings', index) }));
  const { negative = [], positive = [], analog = [] } = action;
  const pairs = Array.from({ length: Math.max(negative.length, positive.length) }, (_, index): Chip => {
    const [down, up] = [negative[index], positive[index]];
    const [a, b] = [down === undefined ? '–' : nameOf(down), up === undefined ? '–' : nameOf(up)];
    let rest: InputAction = action;
    if (down !== undefined) rest = without(rest, 'negative', index);
    if (up !== undefined) rest = without(rest, 'positive', index);
    return { parts: [down, up].filter((each) => each !== undefined), text: `${a} / ${b}`, rest };
  });
  return [...pairs, ...analog.map((each, index) => ({ parts: [each], text: nameOf(each), rest: without(action, 'analog', index) }))];
}

const nameError = (actions: Actions, text: string): string | null => (text.trim() === '' ? 'It needs a name' : actions[text.trim()] ? 'There is one with this name' : null);

export function InputActions({ file }: { file: ProjectFile }) {
  const actions = file.input?.actions ?? {};
  const set = (next: Actions): void => change('project.input.actions', next);
  const add = (kind: InputAction['kind']): void => void askName('New action', 'Name, as scripts ask for it', kind === 'button' ? 'fire' : 'move_y', 'Add', (text) => nameError(actions, text)).then((name) => { if (name !== null) set({ ...draft.now.peek().project.input?.actions, [name]: { kind } }); });
  return (
    <Section name="Input actions" tools={<Button icon="add" onClick={(event) => openMenu(event.currentTarget, [{ label: 'Button: pressed or not', run: () => add('button') }, { label: 'Axis: from −1 to 1', run: () => add('axis') }])}>Action</Button>}>
      {Object.entries(actions).map(([name, action]) => (
        <ActionRow key={name} name={name} action={action} onChange={(next) => set(withKey(actions, name, next))}
          onRename={() => void askName('Rename action', 'Name, as scripts ask for it. They need the new one too', name, 'Rename', (text) => (text.trim() === name ? null : nameError(actions, text))).then((next) => { if (next !== null && next !== name) set(Object.fromEntries(Object.entries(actions).map(([each, value]) => [each === name ? next : each, value]))); })} />
      ))}
      {Object.keys(actions).length === 0 && <div class="mut">Scripts ask for actions such as “jump” instead of keys, so players can use any of the bindings.</div>}
    </Section>
  );
}

function ActionRow({ name, action, onChange, onRename }: { name: string; action: InputAction; onChange: (next: InputAction | undefined) => void; onRename: () => void }) {
  const chips = chipsOf(action);
  const menu = (at: { readonly x: number; readonly y: number }): void => openMenu(at, [{ label: 'Rename…', icon: 'rename', run: onRename }, null, { label: 'Remove the action', icon: 'delete', danger: true, run: () => onChange(undefined) }]);
  return (
    <div class="action-row" onContextMenu={(event) => { event.preventDefault(); menu({ x: event.clientX, y: event.clientY }); }}>
      <button type="button" class="mono name cut" title={`${name}. Click to rename`} onClick={onRename}>{name}</button>
      <span class="mut">{action.kind === 'button' ? 'Button' : 'Axis'}</span>
      <span class="chips">{chips.map(({ parts, text, rest }, index) => <button key={index} type="button" class="binding mono" title={`${text}. Click to take it out`} onClick={() => onChange(rest)}><Icon name={iconOf(parts[0]!)} size={14} />{text}<span class="gone"><Icon name="close" size={10} /></span></button>)}</span>
      <AddBinding kind={action.kind} onAdd={(sides) => {
        let next = action;
        for (const [side, binding] of Object.entries(sides)) {
          const list = (next as unknown as Record<string, readonly Binding[] | undefined>)[side] ?? [];
          if (side === 'negative' || side === 'positive' || !list.some((each) => isSame(each, binding))) next = withKey(next, side, [...list, binding]);
        }
        onChange(next);
      }} />
      <Button small flat icon="close" title={`Remove ${name}`} class="remove" onClick={() => onChange(undefined)} />
    </div>
  );
}

type Sides = Readonly<Partial<Record<'bindings' | 'negative' | 'positive' | 'analog', Binding>>>;

/** Waits for a key, a mouse button or a gamepad. For an axis, the first one leads to -1 and the second one to 1. */
function AddBinding({ kind, onAdd }: { kind: InputAction['kind']; onAdd: (sides: Sides) => void }) {
  const [step, setStep] = useState<'first' | 'second' | null>(null);
  const first = useRef<Binding | null>(null);
  const got = (binding: Binding): void => {
    if (kind === 'button') { setStep(null); onAdd({ bindings: binding }); }
    else if (first.current === null) { first.current = binding; setStep('second'); }
    else { setStep(null); onAdd({ negative: first.current, positive: binding }); }
  };
  useLayoutEffect(() => {
    if (step === null) return;
    const isOurs = (event: Event): boolean => (event.target as Element | null)?.closest?.('.adding, .menu') != null;
    const key = (event: KeyboardEvent): void => { event.preventDefault(); event.stopImmediatePropagation(); if (!event.repeat) got(event.code); };
    const mouse = (event: PointerEvent): void => { if (isOurs(event)) return; event.preventDefault(); event.stopImmediatePropagation(); got({ mouse: event.button }); };
    const held = new Set((navigator.getGamepads?.() ?? []).flatMap((pad) => pad?.buttons.flatMap(({ pressed }, index) => (pressed ? [index] : [])) ?? []));
    const pads = setInterval(() => {
      for (const pad of navigator.getGamepads?.() ?? []) {
        const button = pad?.buttons.findIndex(({ pressed }, index) => pressed && !held.has(index)) ?? -1;
        if (button >= 0) return got({ gamepadButton: button });
      }
    }, 50);
    addEventListener('keydown', key, true);
    addEventListener('pointerdown', mouse, true);
    return () => { clearInterval(pads); removeEventListener('keydown', key, true); removeEventListener('pointerdown', mouse, true); };
  }, [step]);
  if (step === null) return <Button small icon="add" onClick={() => { first.current = null; setStep('first'); }}>Binding</Button>;
  const others = [
    ...(kind === 'button' ? [] : [0, 1, 2, 3].map((axis) => ({ label: nameOf({ gamepadAxis: axis }), icon: 'stick' as const, run: () => { setStep(null); onAdd({ analog: { gamepadAxis: axis } as Binding }); } })).concat()),
    ...(kind === 'button' ? [] : [null]),
    ...(['left', 'right'] as const).map((side) => ({ label: nameOf({ touch: side }), icon: 'pointer' as const, run: () => got({ touch: side }) })), null,
    ...Array.from({ length: 16 }, (_, button) => ({ label: `Gamepad: ${nameOf({ gamepadButton: button })}`, icon: 'gamepad' as const, run: () => got({ gamepadButton: button }) })),
  ];
  return (
    <span class="adding">
      <Button small on icon="keyboard" onClick={() => setStep(null)} title="Click to stop">{kind === 'button' ? 'Press a key or button…' : step === 'first' ? 'Press the key for −1…' : 'Press the key for 1…'}</Button>
      <Button small icon="unfold" title="Others" onClick={(event) => openMenu(event.currentTarget, others)} />
    </span>
  );
}
