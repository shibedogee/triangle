/** The pages that don't belong to a project, with the menu that they share. */
import { useEffect, useState } from 'preact/hooks';
import { version } from '../../../../package.json';
import { closeProject } from '../files.ts';
import { CreditsPage } from '../panels/credits.tsx';
import { attempt, project } from '../state.ts';
import { Button } from '../ui/controls.tsx';
import { Logo } from '../ui/icon.tsx';
import type { IconName } from '../ui/icons.ts';
import { type Page, page } from './page.ts';
import { LearnPage, PreferencesPage, TemplatesPage } from './pages.tsx';
import { ProjectsPage } from './projects.tsx';

const PAGES: readonly (readonly [Page, title: string, IconName])[] = [
  ['projects', 'Projects', 'projects'], ['templates', 'Templates', 'duplicate'], ['learn', 'Learn', 'info'], ['preferences', 'Editor preferences', 'editor'], ['credits', 'Credits', 'credits'],
];
const VIEWS = { projects: ProjectsPage, templates: TemplatesPage, learn: LearnPage, preferences: PreferencesPage, credits: CreditsPage };

/** What this browser can draw with. */
async function graphicsHere(): Promise<readonly string[]> {
  const adapter = await navigator.gpu?.requestAdapter().catch(() => null);
  const context = document.createElement('canvas').getContext('webgl2');
  // Browsers only allow a few at once.
  context?.getExtension('WEBGL_lose_context')?.loseContext();
  return [`WebGPU ${adapter ? '' : 'not '}available`, `WebGL2 ${context ? '' : 'not '}available`];
}
let graphics: Promise<readonly string[]> | null = null;

export function Frame() {
  const at = page.value ?? 'projects';
  const View = VIEWS[at];
  return (
    <div class="body launcher">
      <Menu at={at} />
      <View />
    </div>
  );
}

function Menu({ at }: { at: Page }) {
  const [lines, setLines] = useState<readonly string[]>([]);
  useEffect(() => void (graphics ??= graphicsHere()).then(setLines), []);
  const go = (to: Page): void => void attempt('Could not close the project', async () => {
    // Both make or open other projects.
    if ((to === 'projects' || to === 'templates') && project.peek() !== null && !(await closeProject())) return;
    page.value = to;
  });
  return (
    <nav class="panel" aria-label="Triangle">
      <div class="sign"><Logo size={22} />Triangle</div>
      {PAGES.map(([id, title, icon]) => <Button key={id} flat={id !== at} icon={icon} aria-current={id === at ? 'page' : undefined} onClick={() => go(id)}>{title}</Button>)}
      <span class="grow" />
      <div class="mono mut">Triangle {version} · in your browser{lines.map((line) => <div key={line}>{line}</div>)}</div>
    </nav>
  );
}
