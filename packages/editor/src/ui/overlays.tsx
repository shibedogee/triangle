/** What lies over the editor: menus, dialogs, the command palette and messages. */
import { signal } from '@preact/signals';
import type { ComponentChildren } from 'preact';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { kindOf } from 'triangle/files';
import { brief, shortNames } from '../brief.ts';
import { nameOf } from '../project/project.ts';
import { openFile } from '../files.ts';
import { attempt, commands, dialog, dropToast, type OpenDialog, project, runCommand, toasts } from '../state.ts';
import { Button, Empty } from './controls.tsx';
import { Icon, iconOfFile } from './icon.tsx';
import type { IconName } from './icons.ts';
import { Long } from './long.tsx';
import { Ways } from './ways.tsx';

export type MenuEntry =
  | { readonly label: string; readonly icon?: IconName | undefined; /** A dot before it. */ readonly color?: string; readonly key?: string | undefined; readonly run: () => void; readonly danger?: boolean; readonly disabled?: boolean; readonly checked?: boolean }
  | { readonly heading: string }
  | null;

/** As it is written on keyboards. */
export const keyName = (key: string | undefined): string | undefined => key?.replace(/\bDelete$/, 'Del').replace(/\bArrow(?=\w+$)/, '');

const menu = signal<{ readonly x: number; readonly y: number; readonly entries: readonly MenuEntry[]; readonly from: Element | null } | null>(null);
export const closeMenu = (): void => void (menu.value = null);
export const menuOwner = (): Element | null => menu.value?.from ?? null;

export function openMenu(at: { readonly x: number; readonly y: number } | Element, entries: readonly MenuEntry[]): void {
  const isPlace = !(at instanceof Element);
  const box = isPlace ? null : at.getBoundingClientRect();
  menu.value = { x: box?.left ?? (at as { x: number }).x, y: box === null ? (at as { y: number }).y : box.bottom + 2, entries, from: isPlace ? null : at };
}

/** An entry of a menu for a command. */
export function forCommand(id: string, label?: string): MenuEntry {
  const command = commands.get(id);
  if (command === undefined) throw new Error(`There is no command ${id}`);
  const { title, icon, key, enabled } = command;
  return { label: label ?? title.replace(/^[^:]*: /, ''), icon, key, run: () => runCommand(id), disabled: !(enabled?.() ?? true) };
}

export function Menu() {
  const ref = useRef<HTMLDivElement>(null);
  const open = menu.value;
  useLayoutEffect(() => {
    const element = ref.current;
    if (element === null || open === null) return;
    const { width, height } = element.getBoundingClientRect();
    element.style.left = `${Math.max(Math.min(open.x, innerWidth - width - 8), 8)}px`;
    element.style.top = `${Math.max(Math.min(open.y, innerHeight - height - 8), 8)}px`;
    element.querySelector<HTMLElement>('button:not(:disabled)')?.focus({ preventScroll: true });
    const close = (event: Event): void => {
      if (event.target instanceof Node && (element.contains(event.target) || open.from?.contains(event.target))) return;
      closeMenu();
    };
    addEventListener('pointerdown', close, true);
    addEventListener('blur', closeMenu);
    return () => {
      removeEventListener('pointerdown', close, true);
      removeEventListener('blur', closeMenu);
    };
  }, [open]);
  if (open === null) return null;
  const step = (by: number): void => {
    const buttons = [...ref.current!.querySelectorAll<HTMLElement>('button:not(:disabled)')];
    buttons.at((buttons.indexOf(document.activeElement as HTMLElement) + by) % buttons.length)?.focus();
  };
  // All words begin at the same place.
  const buttons = open.entries.flatMap((each) => (each === null || 'heading' in each ? [] : [each]));
  const [hasChecks, hasIcons] = [buttons.some((each) => each.checked !== undefined), buttons.some((each) => each.icon !== undefined || each.color !== undefined)];
  return (
    <div ref={ref} class="menu" role="menu" onContextMenu={(event) => event.preventDefault()} onKeyDown={(event) => {
      if (event.key === 'ArrowDown') step(1);
      else if (event.key === 'ArrowUp') step(-1);
      else if (event.key === 'Escape') closeMenu();
      else return;
      event.preventDefault();
      event.stopPropagation();
    }}>
      {open.entries.map((entry, index) => entry === null ? <hr key={index} /> : 'heading' in entry ? <div key={index} class="mut heading">{entry.heading}</div> : (
        <button key={index} type="button" {...(entry.checked === undefined ? { role: 'menuitem' } : { role: 'menuitemcheckbox', 'aria-checked': entry.checked })} class={entry.danger ? 'danger' : ''} disabled={entry.disabled} onClick={() => { closeMenu(); entry.run(); }}>
          {hasChecks && <span class="spot">{entry.checked && <Icon name="check" />}</span>}
          {hasIcons && <span class="spot">{entry.icon ? <Icon name={entry.icon} /> : entry.color && <span class="dot round" style={`background: ${entry.color}`} />}</span>}
          <span class="grow">{shortNames(entry.label)}</span><span class="mono mut">{keyName(entry.key)}</span>
        </button>
      ))}
    </div>
  );
}

export function Dialog() {
  const open = dialog.value;
  return open === null ? null : <DialogBox key={open.title} open={open} />;
}

function DialogBox({ open }: { open: OpenDialog }) {
  const { title, text, input, choices, picks, lists, buttons } = open;
  const [picked, setPicked] = useState(picks?.items.map((each) => each.value) ?? []);
  const answer = (button: string | null, value: string): void => open.answer(button, value, picked);
  const [value, setValue] = useState(input?.value ?? choices?.[0]?.value ?? '');
  const problem = input?.check?.(value) ?? null;
  const main = buttons.find(({ kind }) => kind === 'primary');
  const show = (each: typeof buttons[number]) => <Button key={each.value} kind={each.kind} icon={each.icon} disabled={problem !== null} onClick={() => answer(each.value, value)}>{shortNames(each.label)}</Button>;
  return (
    <Modal title={shortNames(title)} onClose={() => answer(null, value)} onSubmit={() => { if (main && problem === null) answer(main.value, value); }}
      others={buttons.filter(({ kind }) => kind === undefined).map(show)} buttons={buttons.filter(({ kind }) => kind !== undefined).map(show)}>
      {text && <span class="mut" style="white-space: pre-line"><Long text={text} /></span>}
      {lists?.filter(({ items }) => items.length > 0).map((list) => (
        <div key={list.title} role="group" aria-label={list.title} style="display: grid; gap: 6px"><b class="row" style="padding: 0; gap: 6px"><Icon name={list.icon} />{list.title}</b>
          <ul style="margin: 0; padding: 0 0 0 22px; display: grid; gap: 8px; list-style: none; max-height: 30vh; overflow: auto">{list.items.map(({ label, about, action }) => (
            <li key={label} style="display: grid; gap: 2px"><span class="mono">{label}</span><span class="mut"><Long text={about} /></span>{action && <Ways ways={[{ ...action, run: () => { answer(null, value); return action.run(); } }]} />}</li>
          ))}</ul></div>
      ))}
      {input && <label style="display: grid; gap: 5px"><span class="mut">{input.label}</span><input type="text" class={`field ${problem ? 'bad' : ''}`} value={value} onInput={(event) => setValue(event.currentTarget.value)} />{problem ? <span style="color: var(--bad-text)">{problem}</span> : input.about && <span class="mut">{input.about(value)}</span>}</label>}
      {choices?.map((each) => (
        <label key={each.value} class="check" style="white-space: normal; align-items: baseline"><input type="radio" name="choice" checked={value === each.value} onChange={() => setValue(each.value)} /><span>{each.label} <span class="mut">{each.about}</span></span></label>
      ))}
      {picks && <fieldset style="border: 0; padding: 0; margin: 0; display: grid; gap: 6px; max-height: 45vh; overflow: auto">
        <legend class="mut" style="padding: 0 0 6px">{picks.title}</legend>
        {picks.items.map(({ label, color }, index) => (
          <label key={index} class="row" style="gap: 8px"><span style={`flex: none; width: 12px; height: 12px; border-radius: 3px; background: ${color}`} /><span class="grow cut">{label}</span>
            <select class="field" style="width: 150px" value={picked[index]} onChange={(event) => setPicked(picked.with(index, event.currentTarget.value))}>{picks.options.map(([value, name]) => <option key={value} value={value}>{name}</option>)}</select></label>
        ))}
      </fieldset>}
    </Modal>
  );
}

/** What every dialog has: a title, buttons with Cancel before them, and the keys. `others` are ways out of it, before Cancel. */
export function Modal({ title, others, buttons, onClose, onSubmit, focus = 'input', width, children }: {
  title: string; others?: ComponentChildren; buttons: ComponentChildren; onClose: () => void; onSubmit: () => void;
  /** Which field to begin with. Without it, Cancel. */
  focus?: string; width?: number; children: ComponentChildren;
}) {
  const box = useRef<HTMLFormElement>(null);
  useLayoutEffect(() => {
    // Afterwards, one goes on where one was.
    const { activeElement: before } = document;
    return () => { if (before instanceof HTMLElement && before.isConnected && (document.activeElement === document.body || document.activeElement === null)) before.focus({ preventScroll: true }); };
  }, []);
  // Before the next key arrives, which would otherwise press the button behind the dialog again.
  useLayoutEffect(() => {
    const field = box.current!.querySelector<HTMLElement>(focus);
    if (field === null) return box.current!.querySelector<HTMLElement>('.cancel')!.focus();
    field.focus();
    if (!(field instanceof HTMLInputElement) || field.type !== 'text') return;
    // The name without the ending, which mostly stays.
    const ending = field.value.search(/\.[a-z]\w*$/i);
    field.setSelectionRange(field.value.lastIndexOf('/') + 1, ending < 0 ? field.value.length : ending);
  }, []);
  return (
    <div class="veil" onKeyDown={(event) => { event.stopPropagation(); if (event.key === 'Escape') onClose(); }}>
      {/* The browser's own checks would stop a slider that is between two steps. */}
      <form ref={box} class="dialog" noValidate {...{ role: 'dialog' as 'form' }} aria-modal="true" aria-label={title} style={width === undefined ? undefined : `width: min(${width}px, 92vw)`} onSubmit={(event) => { event.preventDefault(); onSubmit(); }}>
        <b>{title}</b>
        {children}
        <div class="buttons">{others}<Button class="button cancel" onClick={onClose}>Cancel</Button>{buttons}</div>
      </form>
    </div>
  );
}

export const Progress = ({ label, done }: { label: string; done: number }) => (
  <div class="bar-of" role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(done * 100)}><i style={`width: ${done * 100}%`} /></div>
);

export function Toasts() {
  const icons = { good: 'saved', info: 'info', warn: 'warning', bad: 'error' } as const;
  return (
    <div class="toasts" role="status">
      {toasts.value.map(({ id, kind, title, text, actions, stays, done }) => done !== undefined ? (
        <div key={id} class="toast"><div class="grow" style="display: grid; gap: 6px"><span><b>{title}</b> <span class="mut">· {text}</span></span><Progress label={title} done={done} /></div></div>
      ) : (
        <div key={id} class={`toast ${stays === undefined ? '' : 'passing'}`} style={stays === undefined ? undefined : `--stays: ${stays}ms`} onAnimationEnd={() => dropToast(id)}>
          <Icon name={icons[kind]} />
          <span class="grow"><b>{shortNames(title)}</b>{text && <><br /><span class="mut"><Long text={text} most={240} /></span></>}
            {actions.length > 0 && <span class="ways">{actions.map(({ label, run }) => <button key={label} type="button" onClick={() => { dropToast(id); void attempt(`“${label}” didn’t work`, async () => run()); }}>{shortNames(label)}</button>)}</span>}</span>
          <button type="button" aria-label="Close" class="mut" onClick={() => dropToast(id)}><Icon name="close" /></button>
        </div>
      ))}
    </div>
  );
}

// A list to search in, for commands, files and kinds of nodes

export interface Choice {
  readonly label: string;
  readonly about?: string | undefined;
  readonly key?: string | undefined;
  readonly icon?: IconName | undefined;
  readonly group?: string;
  readonly run: () => void;
}

const picker = signal<{ readonly title: string; readonly foot: string; /** While files are looked for. */ readonly otherFoot?: string; readonly start: string; readonly list: (text: string) => readonly Choice[] } | null>(null);

/** Below a list of things that can be added. */
export const ADDING = '↑↓ move · Enter add · Esc close';

export function pick(title: string, choices: readonly Choice[], foot = '↑↓ move · Enter choose · Esc close'): void {
  picker.value = { title, foot, start: '', list: (text) => choices.filter((each) => matches(text, `${each.label} ${each.about ?? ''}`)) };
}

const matches = (text: string, inside: string): boolean => text.toLowerCase().split(/\s+/).every((word) => inside.toLowerCase().includes(word));

/** Which one was meant: one with that name, before others that only say those words. */
const bestOf = (found: readonly Choice[], text: string): number => {
  const typed = text.replace(/^>/, '').trim().toLowerCase();
  if (typed === '') return 0;
  const names = found.map(({ label }) => label.toLowerCase());
  return Math.max([names.indexOf(typed), names.findIndex((name) => name.startsWith(typed)), names.findIndex((name) => matches(typed, name))].find((index) => index >= 0) ?? 0, 0);
};

/** Shows commands after `>`, and files without it. */
export function openPalette(start: string): void {
  picker.value = {
    title: 'Command palette', start, foot: 'Type a file name without ">" to open a file instead.', otherFoot: 'Type ">" before a word to look for a command instead.',
    list: (text) => {
      if (text.startsWith('>')) {
        return [...commands.values()].filter(({ title, enabled }) => matches(text.slice(1).trim(), title) && (enabled?.() ?? true)).map(({ id, title, icon, key }) => ({ label: title, icon, key, run: () => runCommand(id) }));
      }
      const paths = project.value?.paths.value ?? [];
      return paths.filter((path) => matches(text, path)).slice(0, 80).map((path) => ({ label: nameOf(path), about: path, icon: iconOfFile(path), key: kindOf(path), run: () => openFile(path) }));
    },
  };
}

export function Picker() {
  const open = picker.value;
  return open === null ? null : <PickerBox key={open.title + open.start} {...open} />;
}

function PickerBox({ title, start, foot, otherFoot = foot, list }: NonNullable<typeof picker.value>) {
  const [text, setText] = useState(start);
  const [at, setAt] = useState(0);
  const field = useRef<HTMLInputElement>(null);
  const rows = useRef<HTMLDivElement>(null);
  const found = list(text);
  const hasIcons = found.some(({ icon }) => icon !== undefined);
  useLayoutEffect(() => field.current!.focus(), []);
  useEffect(() => rows.current?.querySelector('.selected')?.scrollIntoView({ block: 'nearest' }), [at]);
  const close = (): void => void (picker.value = null);
  const choose = (choice: Choice | undefined): void => {
    if (choice === undefined) return;
    close();
    choice.run();
  };
  return (
    <div class="veil" onPointerDown={(event) => { if (event.target === event.currentTarget) close(); }}>
      <div class="palette" role="dialog" aria-label={title} onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === 'Escape') close();
        else if (event.key === 'Enter') choose(found[at]);
        else if (event.key === 'ArrowDown') setAt(Math.min(at + 1, found.length - 1));
        else if (event.key === 'ArrowUp') setAt(Math.max(at - 1, 0));
        else return;
        event.preventDefault();
      }}>
        <div style="padding: 8px"><input ref={field} class="field" aria-label={title} placeholder={title} value={text} onInput={(event) => { setText(event.currentTarget.value); setAt(bestOf(list(event.currentTarget.value), event.currentTarget.value)); }} /></div>
        <div class="scroll" ref={rows} role="listbox">
          {found.map((each, index) => (
            <div key={index}>
              {each.group !== undefined && each.group !== found[index - 1]?.group && <div class="group">{each.group}</div>}
              <div class={`choice ${index === at ? 'selected' : ''}`} role="option" aria-selected={index === at} onPointerMove={() => setAt(index)} onClick={() => choose(each)}>
                {hasIcons && <span class="spot">{each.icon && <Icon name={each.icon} />}</span>}<span>{shortNames(each.label)}</span><span class="grow mut cut">{each.about && brief(each.about, 240)}</span><span class="mono mut">{keyName(each.key)}</span>
              </div>
            </div>
          ))}
          {found.length === 0 && <div style="height: 180px"><Empty title="Nothing fits"><span>There is nothing with “{brief(text.replace(/^>\s*/, ''), 40)}” in its name.</span></Empty></div>}
        </div>
        <div class="foot">{text.startsWith('>') ? foot : otherFoot}</div>
      </div>
    </div>
  );
}
