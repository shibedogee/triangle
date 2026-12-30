/** The fields and buttons that every panel is made of. */
import type { ButtonHTMLAttributes, ComponentChildren } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import type { Signal } from '@preact/signals';
import { DRAW_ORDERS } from 'triangle/files';
import { Icon } from './icon.tsx';
import type { IconName } from './icons.ts';

/** Reads `16*3` and the like. Null if it is no number. */
export function calculate(text: string): number | null {
  const source = text.replace(/,/g, '.').replace(/[^\d.+\-*/()e\s].*$/i, '').trim();
  if (source === '' || !/^[\d.+\-*/()\se]+$/i.test(source)) return null;
  let at = 0;
  const skip = (): void => { while (source[at] === ' ') at += 1; };
  const value = (): number => {
    skip();
    if (source[at] === '-') { at += 1; return -value(); }
    if (source[at] === '+') { at += 1; return value(); }
    if (source[at] === '(') {
      at += 1;
      const inside = sum();
      skip();
      if (source[at] !== ')') return Number.NaN;
      at += 1;
      return inside;
    }
    const [digits] = /^(\d+\.?\d*|\.\d+)(e[+-]?\d+)?/i.exec(source.slice(at)) ?? [''];
    at += digits.length;
    return digits === '' ? Number.NaN : Number(digits);
  };
  const product = (): number => {
    let result = value();
    for (skip(); source[at] === '*' || source[at] === '/'; skip()) result = source[at++] === '*' ? result * value() : result / value();
    return result;
  };
  const sum = (): number => {
    let result = product();
    for (skip(); source[at] === '+' || source[at] === '-'; skip()) result = source[at++] === '+' ? result + product() : result - product();
    return result;
  };
  const result = sum();
  skip();
  return at === source.length && Number.isFinite(result) ? result : null;
}

export const show = (value: number, digits = 3): string => String(Number(value.toFixed(digits)));
/** The same with at least so many decimals, as in `4.00`. */
const showWith = (value: number, least: number): string => {
  const [whole, part = ''] = show(value).split('.');
  return least === 0 && part === '' ? whole! : `${whole}.${part.padEnd(least, '0')}`;
};

interface NumberProps {
  readonly value: number | undefined;
  /** Null when the field was emptied. */
  readonly onChange: (value: number | null, dragging: boolean) => void;
  readonly label: string;
  readonly unit?: string | undefined;
  readonly step?: number | undefined;
  readonly min?: number | undefined;
  readonly max?: number | undefined;
  /** Rounds everything, and has no steps below 1. */
  readonly whole?: boolean | undefined;
  /** It always shows this many decimals, or more. */
  readonly digits?: number | undefined;
  readonly placeholder?: string;
  readonly changed?: boolean;
  readonly disabled?: boolean;
}

/** Drag sideways to change it, with Shift for ten times as much and Alt for a tenth. It also does sums. */
export function NumberField({ value, onChange, label, unit, step = 0.1, min = -Infinity, max = Infinity, whole = false, digits = 0, placeholder, changed, disabled }: NumberProps) {
  const [draft, setDraft] = useState<string | null>(null);
  const drag = useRef<{ x: number; from: number; moved: boolean } | null>(null);
  const field = useRef<HTMLInputElement>(null);
  const limit = (each: number): number => Math.min(Math.max(whole ? Math.round(each) + 0 : each, min), max);
  const finish = (text: string): void => {
    setDraft(null);
    if (text.trim() === '') return onChange(null, false);
    const result = calculate(text);
    if (result !== null && limit(result) !== value) onChange(limit(result), false);
  };
  const shown = value === undefined ? '' : showWith(value, digits) + (unit === undefined ? '' : unit === '°' ? unit : ` ${unit}`);
  return (
    <input
      ref={field} class={`field mono scrub ${changed ? 'changed' : ''} ${draft !== null && draft.trim() !== '' && calculate(draft) === null ? 'bad' : ''}`}
      aria-label={label} title={label} value={draft ?? shown} placeholder={placeholder} disabled={disabled} inputMode="decimal"
      onFocus={() => { setDraft(value === undefined ? '' : show(value, 6)); requestAnimationFrame(() => { if (document.activeElement === field.current) field.current?.select(); }); }}
      onInput={(event) => setDraft(event.currentTarget.value)}
      onBlur={(event) => { if (draft !== null) finish(event.currentTarget.value); }}
      onKeyDown={(event) => {
        if (event.key === 'Enter') { finish(event.currentTarget.value); field.current?.blur(); }
        else if (event.key === 'Escape') { setDraft(null); requestAnimationFrame(() => field.current?.blur()); event.stopPropagation(); }
        else if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
          event.preventDefault();
          const by = step * (event.shiftKey ? 10 : event.altKey && !whole ? 0.1 : 1) * (event.key === 'ArrowUp' ? 1 : -1);
          const next = limit((calculate(event.currentTarget.value) ?? value ?? 0) + by);
          setDraft(show(next, 6));
          onChange(next, true);
        }
      }}
      onPointerDown={(event) => {
        if (event.button !== 0 || document.activeElement === field.current) return;
        event.preventDefault();
        event.currentTarget.setPointerCapture(event.pointerId);
        drag.current = { x: event.clientX, from: value ?? (Number.isFinite(min) ? Math.max(min, 0) : 0), moved: false };
      }}
      onPointerMove={(event) => {
        const { current } = drag;
        if (current === null) return;
        const far = event.clientX - current.x;
        if (!current.moved && Math.abs(far) < 4) return;
        current.moved = true;
        const by = step * (event.shiftKey ? 10 : event.altKey ? 0.1 : 1);
        onChange(limit(Number((current.from + Math.round(far / 4) * by).toFixed(6))), true);
      }}
      onPointerUp={() => {
        const moved = drag.current?.moved;
        drag.current = null;
        if (moved === false) field.current?.focus();
      }}
    />
  );
}

/** What is drawn over what, of a node or a layer. Scripts call it `z`. */
export const OrderField = (props: Pick<NumberProps, 'value' | 'onChange' | 'label' | 'changed'>) => <NumberField whole step={1} {...DRAW_ORDERS} {...props} />;

interface TextProps {
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly label: string;
  readonly placeholder?: string | undefined;
  readonly lines?: number;
  readonly changed?: boolean;
  readonly mono?: boolean;
  readonly disabled?: boolean;
  readonly list?: readonly string[];
}

/** Takes over what was typed on Enter and when the field is left. */
export function TextField({ value, onChange, label, placeholder, lines, changed, mono, disabled, list }: TextProps) {
  const [draft, setDraft] = useState<string | null>(null);
  const finish = (): void => {
    if (draft !== null && draft !== value) onChange(draft);
    setDraft(null);
  };
  const shared = {
    class: `field ${mono ? 'mono' : ''} ${changed ? 'changed' : ''}`, 'aria-label': label, value: draft ?? value, placeholder, disabled,
    onInput: (event: { readonly currentTarget: HTMLInputElement | HTMLTextAreaElement }) => setDraft(event.currentTarget.value), onBlur: finish,
  };
  if (lines !== undefined) return <textarea {...shared} rows={lines} />;
  const id = list && `list-${label.replace(/\W/g, '')}`;
  return (
    <>
      <input {...shared} list={id} onKeyDown={(event) => {
        if (event.key === 'Enter') { finish(); event.currentTarget.blur(); }
        if (event.key === 'Escape') { setDraft(null); event.stopPropagation(); requestAnimationFrame(() => (event.target as HTMLElement).blur()); }
      }} />
      {list && <datalist id={id}>{list.map((each) => <option key={each} value={each} />)}</datalist>}
    </>
  );
}

export type Option = string | { readonly value: string; readonly label: string; readonly disabled?: boolean };

export function Select({ value, options, onChange, label, changed, disabled = false, title }: { value: string; options: readonly Option[]; onChange: (value: string) => void; label: string; changed?: boolean; disabled?: boolean; title?: string | undefined }) {
  const all: { value: string; label: string; disabled?: boolean }[] = options.map((each) => (typeof each === 'string' ? { value: each, label: each } : each));
  // What the file says is shown even if it isn't there any more.
  if (!all.some((each) => each.value === value)) all.unshift({ value, label: value === '' ? '–' : `${value} (missing)` });
  return (
    <select class={`field ${changed ? 'changed' : ''}`} aria-label={label} title={title} value={value} disabled={disabled} onChange={(event) => {
      const { value: next } = event.currentTarget;
      // Whoever takes the choice changes the value. Where a dialog comes first, the field shows what still holds.
      event.currentTarget.value = value;
      onChange(next);
    }}>
      {all.map((each) => <option key={each.value} value={each.value} disabled={each.disabled}>{each.label}</option>)}
    </select>
  );
}

export function ColorField({ value, onChange, label, changed }: { value: string; onChange: (value: string, dragging: boolean) => void; label: string; changed?: boolean }) {
  return (
    <>
      <input type="color" class="color" value={value} aria-label={`${label}, picker`} onInput={(event) => onChange(event.currentTarget.value.toUpperCase(), true)} />
      <TextField mono label={label} value={value.toUpperCase()} changed={changed ?? false} onChange={(text) => {
        const color = /^#?([0-9a-f]{6}|[0-9a-f]{3})$/i.exec(text.trim())?.[1];
        if (color !== undefined) onChange(`#${color.length === 3 ? [...color].map((each) => each + each).join('') : color}`.toUpperCase(), false);
      }} />
    </>
  );
}

export function Check({ value, onChange, children, title, label, disabled = false }: { value: boolean; onChange: (value: boolean) => void; children?: ComponentChildren; title?: string | undefined; /** For one without words beside it. */ label?: string | undefined; disabled?: boolean }) {
  return <label class={`check ${disabled ? 'mut' : ''}`} title={title}><input type="checkbox" aria-label={label} checked={value} disabled={disabled} onChange={(event) => onChange(event.currentTarget.checked)} />{children}</label>;
}

export function Row({ label, children, changed, title, onReset, mark }: { label?: string; children?: ComponentChildren; changed?: boolean; title?: string | undefined; onReset?: () => void; mark?: ComponentChildren }) {
  return (
    <div class="row" title={title}>
      {label !== undefined && (
        <span class={`label ${changed ? 'changed' : ''}`} onDblClick={onReset} title={[title, changed && onReset ? 'Double-click to go back to the first value' : ''].filter(Boolean).join('\n\n') || undefined}>{label}</span>
      )}
      {children}
      {mark}
    </div>
  );
}

interface ButtonProps extends Omit<ButtonHTMLAttributes, 'kind' | 'icon' | 'title'> { readonly icon?: IconName | undefined; readonly title?: string | undefined; readonly on?: boolean; readonly kind?: 'primary' | 'danger' | undefined; readonly small?: boolean; readonly flat?: boolean }

/** A button that is only an icon needs a title: it is the tip, and what screen readers say, up to the first bracket. */
export function Button({ children, icon, title, on, kind, small, flat, class: more, ...rest }: ButtonProps) {
  const isBare = icon !== undefined && children === undefined;
  return (
    <button type="button" title={title} class={`button ${on ? 'on' : ''} ${kind ?? ''} ${small ? 'small' : ''} ${flat && !on ? 'flat' : ''} ${isBare ? 'bare' : ''} ${more ?? ''}`} {...(isBare && { 'aria-label': title?.split(' (')[0] })} {...(on !== undefined && { 'aria-pressed': on })} {...rest}>{icon && <Icon name={icon} />}{children}</button>
  );
}

/** Switches something about a view on and off. */
export const Toggle = ({ icon, label, title, value, small = false, onChange = (next) => { value.value = next; } }: { small?: boolean; icon: IconName; label: string; title: string; value: { value: boolean }; onChange?: (next: boolean) => void }) => (
  <Button small={small} icon={icon} aria-label={label} title={title} on={value.value} onClick={() => onChange(!value.value)} />
);

/** The line between two panels. Drag it to change the size, double-click to fold the panel. */
export function Split({ size, side, min = 160, max = 720 }: { size: Signal<number>; side: 'left' | 'right' | 'bottom'; min?: number; max?: number }) {
  const before = useRef(size.value || 260);
  return (
    <div
      class={`split ${side === 'bottom' ? 'h' : 'v'}`} role="separator" aria-orientation={side === 'bottom' ? 'horizontal' : 'vertical'}
      onDblClick={() => { if (size.value > 0) { before.current = size.value; size.value = 0; } else size.value = before.current; }}
      onPointerDown={(event) => {
        event.preventDefault();
        const line = event.currentTarget;
        const from = side === 'bottom' ? event.clientY : event.clientX;
        const start = size.value;
        line.setPointerCapture(event.pointerId);
        const move = (next: PointerEvent): void => {
          const by = (side === 'bottom' ? next.clientY : next.clientX) - from;
          const wanted = start + (side === 'left' ? by : -by);
          size.value = wanted < min / 2 ? 0 : Math.min(Math.max(wanted, min), max);
        };
        line.addEventListener('pointermove', move);
        line.addEventListener('lostpointercapture', () => line.removeEventListener('pointermove', move), { once: true });
      }}
    />
  );
}

/** Calls back when the size of an element changes, and at the start. */
export function useSize(run: (width: number, height: number) => void) {
  const ref = useRef<HTMLDivElement>(null);
  const latest = useRef(run);
  latest.current = run;
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => latest.current(entry!.contentRect.width, entry!.contentRect.height));
    observer.observe(ref.current!);
    return () => observer.disconnect();
  }, []);
  return ref;
}

/** What stands in the place of something that isn't there yet. `keys` is the shortcut that adds it. */
export function Empty({ title, keys, over = false, children }: { title: string; keys?: string; /** Lies over something that can still be used. */ over?: boolean; children?: ComponentChildren }) {
  return (
    <div class={`empty ${over ? 'over' : ''}`}>
      <svg width="44" height="44" viewBox="0 0 18 18" aria-hidden="true"><path d="M9 2 L16.5 15.5 L1.5 15.5 Z" fill="none" stroke="currentColor" /></svg>
      <b>{title}</b>{children}{keys && <span class="mono keys">{keys}</span>}
    </div>
  );
}

/** A setting on a page, with its name on the left and words about it below. */
export const Line = ({ label, about, wide = false, children }: { label: string; about?: string; wide?: boolean; children: ComponentChildren }) => (
  <div style={`display: grid; grid-template-columns: 190px minmax(0, ${wide ? 660 : 420}px); gap: 4px 16px; align-items: center; min-height: 30px`}><span class="mut">{label}</span><div style="display: flex; gap: 8px; align-items: center">{children}</div>{about && <><span /><span class="mut" style="margin-bottom: 4px">{about}</span></>}</div>
);

/** Scrolls to something and lights it up for a moment, for what a message leads to. */
export function showBriefly(element: Element | null | undefined): void {
  element?.scrollIntoView({ block: 'center' });
  element?.animate([{ backgroundColor: 'rgb(255 178 36 / .4)' }, { backgroundColor: 'transparent' }], { duration: 1600, easing: 'ease-out' });
}
