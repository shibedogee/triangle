/** What the list of projects shows, and in which order. Nothing here changes what is kept. */
import type { Category, ProjectInfo } from '../project/store.ts';

const DAY = 86_400_000;
/** For how many days a deleted project can be restored. */
export const KEPT_DAYS = 30;

/** One that was used after it was deleted, such as in another window, is back. */
export const isDeleted = ({ deleted, opened }: ProjectInfo): boolean => deleted !== undefined && deleted >= opened;
export const isOver = (info: ProjectInfo, now = Date.now()): boolean => isDeleted(info) && now - info.deleted! > KEPT_DAYS * DAY;
export const daysLeft = ({ deleted = 0 }: ProjectInfo, now = Date.now()): number => Math.max(Math.ceil(KEPT_DAYS - (now - deleted) / DAY), 0);

export type Sort = 'opened' | 'name' | 'category';

export interface Look {
  readonly text: string;
  /** The name of a category, '' for projects without one, or null for all. */
  readonly category: string | null;
  readonly sort: Sort;
}

const compare = new Intl.Collator('en', { numeric: true, sensitivity: 'base' }).compare;

export function listed(projects: readonly ProjectInfo[], { text, category, sort }: Look): ProjectInfo[] {
  const words = text.toLowerCase().split(/\s+/);
  const found = projects.filter((info) => {
    const inside = `${info.name} ${info.category?.name ?? ''}`.toLowerCase();
    return (category === null || (info.category?.name ?? '') === category) && words.every((word) => inside.includes(word));
  });
  // Any name comes before U+FFFF, which stands for none.
  const groupOf = (info: ProjectInfo): string => info.category?.name ?? '\uFFFF';
  return found.sort((a, b) => (sort === 'name' ? compare(a.name, b.name) : sort === 'category' ? compare(groupOf(a), groupOf(b)) : 0) || b.opened - a.opened);
}

/** Those that projects have, by name. */
export function categoriesOf(projects: readonly ProjectInfo[]): (Category & { readonly count: number })[] {
  const found = new Map<string, Category & { count: number }>();
  for (const { category } of projects) {
    if (category === undefined) continue;
    const known = found.get(category.name);
    if (known === undefined) found.set(category.name, { ...category, count: 1 });
    else known.count += 1;
  }
  return [...found.values()].sort((a, b) => compare(a.name, b.name));
}

/** Easy to tell apart, and to see on the dark cards. */
export const COLORS: readonly string[] = ['#FFB224', '#4CC9F0', '#5BD68A', '#FF6B6B', '#B79CFF', '#F58AC8', '#3FC7B5', '#FF8F4C', '#C3D94E', '#7C9BFF'];

/** For a new category: the first that is used least. */
export function freeColor(categories: readonly Category[]): string {
  const uses = COLORS.map((color) => categories.filter((each) => each.color === color).length);
  return COLORS[uses.indexOf(Math.min(...uses))]!;
}

/** Names for several projects. `#` stands for the number, and `##` for one with two digits. Without it, the number comes last. */
export function numbered(pattern: string, count: number): string[] {
  const name = pattern.trim();
  if (count === 1) return [name];
  const full = name.includes('#') ? name : `${name} #`;
  return Array.from({ length: count }, (_, index) => full.replace(/#+/g, (signs) => String(index + 1).padStart(signs.length, '0')));
}

/** `My game` for `My game` and `My game 2`, or nothing if they are not alike. */
export function commonName(names: readonly string[]): string {
  const [first = '', ...rest] = new Set(names.map((name) => name.replace(/ \d+$/, '')));
  return rest.length === 0 ? first : '';
}

/** `2 minutes ago`, `yesterday`, `3 weeks ago`, `last month`, `in October` or `in October 2025`. */
export function ago(time: number, now = Date.now()): string {
  const minutes = (now - time) / 60_000;
  const days = Math.round(minutes / 1440);
  const words = new Intl.RelativeTimeFormat('en', { numeric: 'auto' });
  if (minutes < 2) return 'just now';
  if (minutes < 60) return words.format(-Math.round(minutes), 'minute');
  if (minutes < 1440) return words.format(-Math.round(minutes / 60), 'hour');
  if (days < 14) return words.format(-days, 'day');
  if (days < 31) return words.format(-Math.round(days / 7), 'week');
  const [then, today] = [new Date(time), new Date(now)];
  const months = (today.getFullYear() - then.getFullYear()) * 12 + today.getMonth() - then.getMonth();
  if (months <= 1) return 'last month';
  return `in ${new Intl.DateTimeFormat('en', { month: 'long', ...(then.getFullYear() !== today.getFullYear() && { year: 'numeric' }) }).format(then)}`;
}
