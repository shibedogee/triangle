/** The regions of a clip, as the project file has them. */
import type { ClipDef, RegionDef, RegionSpan } from 'triangle/editor';
import { mapDefs, withKey } from './nodes.ts';
import type { OpenProject } from './project.ts';

export type Regions = Readonly<Record<string, RegionDef>>;

/** For regions and buses, one after the other. */
export const COLORS = ['#FFB224', '#B79CFF', '#4CC9F0', '#7BC96F', '#E97B5A', '#C9CEDA'] as const;
/** No region is shorter, in seconds. */
export const SHORTEST = 0.01;

export const colorOf = (regions: Regions, name: string): string => regions[name]!.color ?? COLORS[Object.keys(regions).indexOf(name) % COLORS.length]!;

/** Times in the project file are whole hundred-thousandths of a second, which is less than a sample. */
export const tidy = ({ from, to }: RegionSpan): { from: number; to: number } => ({ from: Number(from.toFixed(5)), to: Number(to.toFixed(5)) });

/** Without `regions` if none is left. */
export const withRegions = (def: ClipDef, regions: Regions): ClipDef => withKey(def, 'regions', Object.keys(regions).length === 0 ? undefined : regions);

/** The clip with one region more, and what that is called. */
export function addRegion(def: ClipDef, span: RegionSpan): { readonly name: string; readonly def: ClipDef } {
  const { regions = {} } = def;
  let count = 1;
  while (Object.hasOwn(regions, `Region ${count}`)) count++;
  const name = `Region ${count}`;
  // The first color that no other region has.
  const used = Object.keys(regions).map((each) => colorOf(regions, each));
  const color = COLORS.find((each) => !used.includes(each)) ?? COLORS[used.length % COLORS.length]!;
  return { name, def: { ...def, regions: { ...regions, [name]: { ...tidy(span), color } } } };
}

/** It keeps its place among the others. */
export const renamed = (regions: Regions, from: string, to: string): Regions => Object.fromEntries(Object.entries(regions).map(([name, region]) => [name === from ? to : name, region]));

/** Regions one below the other where they overlap: the row of each. */
export function rowsOf(regions: Regions): { readonly rows: ReadonlyMap<string, number>; readonly count: number } {
  const ends: number[] = [];
  const rows = new Map<string, number>();
  for (const [name, { from, to }] of Object.entries(regions).sort(([, a], [, b]) => a.from - b.from || b.to - a.to)) {
    const free = ends.findIndex((end) => end <= from);
    const row = free < 0 ? ends.length : free;
    ends[row] = to;
    rows.set(name, row);
  }
  return { rows, count: ends.length };
}

/** Where they are in a clip of which only the part from `from` to `to` is left. Those outside of it are gone. */
export function regionsIn(regions: Regions, { from, to }: RegionSpan): Regions {
  const kept = Object.entries(regions).map(([name, region]) => [name, { ...region, ...tidy({ from: Math.max(region.from, from) - from, to: Math.min(region.to, to) - from }) }] as const);
  return Object.fromEntries(kept.filter(([, region]) => region.to - region.from >= SHORTEST));
}

/** The nearest of some places, or the time itself if none is within `reach` seconds. */
export function snapped(time: number, places: readonly number[], reach: number): number {
  const near = places.reduce((best, place) => (Math.abs(place - time) < Math.abs(best - time) ? place : best), Infinity);
  return Math.abs(near - time) <= reach ? near : time;
}

/** Audio emitters that play a region go on with its new name. */
export function renameInNodes(open: OpenProject, clip: string, from: string, to: string): void {
  for (const path of open.filesOfKind('scene', 'prefab')) {
    let doc;
    // One that can't be read is reported where it is opened.
    try { doc = open.scene(path); } catch { continue; }
    const model = doc.value.peek();
    const nodes = mapDefs(model.nodes, (def) => (def.audio?.clip === clip && def.audio.region === from ? { ...def, audio: { ...def.audio, region: to } } : def));
    if (nodes !== model.nodes) open.history.change(doc, `Rename ${from}`, { ...model, nodes });
  }
}
