/** Which of the pages with the menu on the left is open. They are there without a project, and over one. */
import { signal } from '@preact/signals';

export type Page = 'projects' | 'templates' | 'learn' | 'preferences' | 'credits';

/** Null for the open project, or for the list if there is none. */
export const page = signal<Page | null>(null);
export const openPage = (to: Page): void => void (page.value = to);
