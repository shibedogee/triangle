/** How far a project is that is being opened. */
import { signal } from '@preact/signals';
import { Progress } from '../ui/overlays.tsx';

export const opening = signal<{ readonly name: string; readonly text: string; readonly done: number } | null>(null);

export function Opening() {
  const { value: now } = opening;
  if (now === null) return null;
  const title = `Opening ${now.name}…`;
  return <div class="veil waits"><div class="opening" role="status"><b>{title}</b><span class="mut">{now.text}</span><Progress label={title} done={now.done} /></div></div>;
}
