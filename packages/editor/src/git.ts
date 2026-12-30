/** What git says about a project in a folder: for the bar at the bottom, the settings, and the list of projects. */
import { effect, signal, type Signal } from '@preact/signals';
import { type GitStatus, readGit } from './project/git.ts';
import type { OpenProject } from './project/project.ts';
import { openDatabase } from './project/store.ts';
import { project } from './state.ts';

/** Null while nobody knows, and for projects without a repository. */
export const git: Signal<GitStatus | null> = signal(null);

let isLooking = false;
let again = false;

export async function lookAtGit(open: OpenProject): Promise<void> {
  const { folder, id } = open.info;
  if (folder === undefined) return;
  again = isLooking;
  if (isLooking) return;
  isLooking = true;
  try {
    const now = await readGit(folder);
    if (project.peek() !== open) return;
    if (JSON.stringify(now) === JSON.stringify(git.peek())) return;
    git.value = now;
    await (await openDatabase()).changeProjects([id], ({ uncommitted: _, ...info }) => (now === null ? info : { ...info, uncommitted: now.changed.length }));
  } catch (error) {
    // Git may be writing right now, or the browser has to be asked for the folder again.
    console.warn(error);
  } finally {
    isLooking = false;
    if (again) void lookAtGit(open);
  }
}

export function followGit(open: OpenProject): () => void {
  const end = effect(() => { void open.savedAt.value; void lookAtGit(open); });
  return () => { end(); git.value = null; };
}
