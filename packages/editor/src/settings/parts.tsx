/** What the sections of the settings are made of. */
import { signal } from '@preact/signals';
import type { ComponentChildren } from 'preact';
import { type Section as Name, SETTINGS } from '../project/draft.ts';

export const search = signal('');

/** Whether the search finds a setting, by its own words or the name of its section. */
export function isFound(section: Name, label: string): boolean {
  const wanted = search.value.trim().toLowerCase();
  if (wanted === '' || section.toLowerCase().includes(wanted)) return true;
  return SETTINGS.some((each) => each.section === section && each.label === label && `${label} ${each.words}`.toLowerCase().includes(wanted));
}
export const isAnyFound = (section: Name): boolean => SETTINGS.some((each) => each.section === section && isFound(section, each.label));

export function Section({ name, title = name, tools, children }: { name: Name; title?: string; tools?: ComponentChildren; children: ComponentChildren }) {
  if (!isAnyFound(name)) return null;
  return (
    <section id={`settings-${name}`} aria-label={name}>
      <div class="title"><h2 class="grow">{title}</h2>{tools}</div>
      {children}
    </section>
  );
}

/** One setting, with its name on the left. `wide` takes both columns. */
export function Field({ section, label, title, wide = false, children }: { section: Name; label: string; title?: string | undefined; wide?: boolean; children: ComponentChildren }) {
  if (!isFound(section, label)) return null;
  return <div id={`settings-${label}`} class={`setting ${wide ? 'wide' : ''}`} title={title}><span class="label">{label}</span>{children}</div>;
}

interface CardProps { readonly isOn: boolean; readonly onClick: () => void; readonly children: ComponentChildren; readonly class?: string }
export const Card = ({ isOn, onClick, children, class: more = '' }: CardProps) => <button type="button" role="radio" aria-checked={isOn} class={`choice-card ${more}`} onClick={onClick}>{children}</button>;
