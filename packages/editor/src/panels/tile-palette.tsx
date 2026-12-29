/** The tiles of the map that is selected, to paint with, and what is known about each. */
import { signal } from '@preact/signals';
import { useEffect, useRef, useState } from 'preact/hooks';
import { DIRECTIONS } from 'triangle/editor';
import { project } from '../state.ts';
import { FileField } from '../scene/fields.tsx';
import { Button, Check, Empty, NumberField, TextField } from '../ui/controls.tsx';
import { Icon } from '../ui/icon.tsx';
import { fromFile, toFile } from '../project/references.ts';
import { brush, mode, openMap, type PaintMode, type TileDef, type Tileset } from '../scene/tiles.ts';
import { tool } from '../scene/tools.ts';

const MODES: readonly (readonly [PaintMode, string])[] = [['pen', 'Pen'], ['rectangle', 'Rectangle'], ['fill', 'Fill'], ['erase', 'Rub out'], ['pick', 'Pick']];
const chosen = signal<number | null>(null);
const zoom = signal(2);

export function TilePalette() {
  const map = openMap.value;
  if (map === null) return <Empty title="No tile map"><span>Select a node with a tile map, or add the Tile map component to one.</span></Empty>;
  if (map.foreign) return <Empty title="This map comes from Tiled"><span>Change {map.path} in Tiled and add it again. The game reads it as it is.</span></Empty>;
  return <Palette map={map} key={map.setPath} />;
}

type OwnMap = Extract<NonNullable<typeof openMap.value>, { foreign: false }>;

function Palette({ map }: { map: OwnMap }) {
  const { set, image } = map;
  const { grid, normalMap, tiles = {} } = set.value.value;
  const { width, height, spacing = 0, margin = 0 } = grid;
  const canvas = useRef<HTMLCanvasElement>(null);
  const [picture, setPicture] = useState<HTMLImageElement | null>(null);
  const from = useRef<{ column: number; row: number } | null>(null);
  const url = project.value?.url(image) ?? '';
  useEffect(() => {
    const next = new Image();
    next.onload = () => setPicture(next);
    next.src = url;
  }, [url]);
  const columns = picture === null ? 1 : Math.max(Math.floor((picture.width - 2 * margin + spacing) / (width + spacing)), 1);
  const rows = picture === null ? 1 : Math.max(Math.floor((picture.height - 2 * margin + spacing) / (height + spacing)), 1);
  const place = (tile: number): [number, number] => [margin + (tile % columns) * (width + spacing), margin + Math.floor(tile / columns) * (height + spacing)];
  const { cells } = brush.value;
  useEffect(() => {
    const element = canvas.current;
    if (element === null || picture === null) return;
    [element.width, element.height] = [picture.width * zoom.value, picture.height * zoom.value];
    const context = element.getContext('2d')!;
    context.imageSmoothingEnabled = false;
    context.scale(zoom.value, zoom.value);
    context.drawImage(picture, 0, 0);
    context.lineWidth = 1 / zoom.value;
    for (let tile = 0; tile < columns * rows; tile++) {
      const [x, y] = place(tile);
      const def = tiles[tile];
      context.strokeStyle = 'rgb(255 255 255 / .16)';
      context.strokeRect(x, y, width, height);
      if (def?.solid || def?.oneWay) { context.fillStyle = 'rgb(91 214 138 / .9)'; context.fillRect(x + 1, def.oneWay ? y + 1 : y + height - 3, width - 2, 2); }
      if (def?.terrain) { context.fillStyle = 'rgb(255 178 36 / .9)'; context.fillRect(x + 1, y + 1, 3, 3); }
    }
    context.strokeStyle = '#ffb224';
    context.lineWidth = 2 / zoom.value;
    for (const cell of cells) if (cell > 0) { const [x, y] = place((cell & 0x1fffffff) - 1); context.strokeRect(x, y, width, height); }
  }, [picture, zoom.value, set.value.value, brush.value]);
  const cellOf = (event: PointerEvent): { column: number; row: number } => {
    const { left, top } = canvas.current!.getBoundingClientRect();
    return {
      column: Math.min(Math.max(Math.floor(((event.clientX - left) / zoom.value - margin) / (width + spacing)), 0), columns - 1),
      row: Math.min(Math.max(Math.floor(((event.clientY - top) / zoom.value - margin) / (height + spacing)), 0), rows - 1),
    };
  };
  const choose = (event: PointerEvent): void => {
    const [a, b] = [from.current!, cellOf(event)];
    const [left, top] = [Math.min(a.column, b.column), Math.min(a.row, b.row)];
    const [across, down] = [Math.abs(a.column - b.column) + 1, Math.abs(a.row - b.row) + 1];
    brush.value = { width: across, cells: Array.from({ length: across * down }, (_, index) => (top + Math.floor(index / across)) * columns + left + (index % across) + 1) };
    chosen.value = brush.value.cells[0]! - 1;
    if (mode.value === 'erase' || mode.value === 'pick') mode.value = 'pen';
    tool.value = 'paint';
  };
  const change = (label: string, next: Tileset, key: string | null = null): void => project.peek()!.history.change(set, label, next, key);
  const setTile = (tile: number, next: Partial<Record<keyof TileDef, unknown>>): void => {
    const def = Object.fromEntries(Object.entries({ ...tiles[tile], ...next }).filter(([, value]) => value !== undefined && value !== false && value !== ''));
    const { [tile]: _old, ...others } = tiles;
    change('Change tile', { ...set.value.peek(), tiles: Object.keys(def).length === 0 ? others : { ...others, [tile]: def } });
  };
  const setNormalMap = (path: string | undefined): void => {
    const { format, image, normalMap: _old, ...others } = set.value.peek();
    change('Change normal map', { format, image, ...(path !== undefined && { normalMap: toFile(map.setPath, path) }), ...others });
  };
  const terrains = [...new Set(Object.values(tiles).map(({ terrain }) => terrain).filter((each) => each !== undefined))];
  const tile = chosen.value;
  const def = tile === null ? undefined : (tiles[tile] ?? {});
  return (
    <div style="display: flex; flex: 1; min-height: 0">
      <div style="flex: 1; min-width: 0; display: flex; flex-direction: column">
        <div class="row" style="flex: none; padding: 4px 10px">
          {MODES.map(([name, label]) => <Button key={name} small icon={name} on={tool.value === 'paint' && mode.value === name} onClick={() => { mode.value = name; tool.value = 'paint'; }}>{label}</Button>)}
          <span class="grow" />
          {terrains.map((name) => <button key={name} type="button" class={`chip ${brush.value.terrain === name ? 'on' : ''}`} title="Paints and picks the fitting tiles by itself" onClick={() => { const first = Object.entries(tiles).find(([, each]) => each.terrain === name)![0]; brush.value = { width: 1, cells: [Number(first) + 1], terrain: name! }; mode.value = 'pen'; tool.value = 'paint'; }}><Icon name="tiles" size={14} />{name}</button>)}
          <Button small flat icon="zoom-out" title="Zoom out" onClick={() => { zoom.value = Math.max(zoom.value / 2, 0.5); }} /><Button small flat icon="zoom-in" title="Zoom in" onClick={() => { zoom.value = Math.min(zoom.value * 2, 8); }} />
        </div>
        <div class="scroll" style="padding: 8px; background: var(--well)">
          <canvas ref={canvas} style="cursor: crosshair; touch-action: none; image-rendering: pixelated" onPointerDown={(event) => { event.currentTarget.setPointerCapture(event.pointerId); from.current = cellOf(event); choose(event); }} onPointerMove={(event) => { if (from.current) choose(event); }} onPointerUp={() => { from.current = null; }} />
        </div>
      </div>
      <div class="scroll" style="width: 250px; flex: none; border-left: 1px solid var(--line); padding: 6px 0">
        <div class="row"><span class="label">Tile size</span><NumberField label="Tile width" unit="px" step={1} min={1} value={width} onChange={(value) => change('Change tile size', { ...set.value.peek(), grid: { ...grid, width: Math.round(value ?? width) } }, 'tile size')} /><NumberField label="Tile height" unit="px" step={1} min={1} value={height} onChange={(value) => change('Change tile size', { ...set.value.peek(), grid: { ...grid, height: Math.round(value ?? height) } }, 'tile size')} /></div>
        <div class="row"><span class="label">Gap, edge</span><NumberField label="Spacing" unit="px" step={1} min={0} value={spacing} onChange={(value) => change('Change tile size', { ...set.value.peek(), grid: { ...grid, spacing: Math.round(value ?? 0) } }, 'tile size')} /><NumberField label="Margin" unit="px" step={1} min={0} value={margin} onChange={(value) => change('Change tile size', { ...set.value.peek(), grid: { ...grid, margin: Math.round(value ?? 0) } }, 'tile size')} /></div>
        <div class="row" title="An image laid out like the tiles, whose colors say which way they face. Lights use it. Green is up"><span class="label">Normal map</span><FileField label="Normal map" kinds={['texture']} value={normalMap === undefined ? undefined : fromFile(map.setPath, normalMap)} onChange={setNormalMap} /></div>
        {tile !== null && def !== undefined && (
          <>
            <div class="section">Tile {tile}</div>
            <div class="row"><Check value={def.solid === true} onChange={(value) => setTile(tile, { solid: value, oneWay: false })}>Solid</Check><Check value={def.oneWay === true} onChange={(value) => setTile(tile, { oneWay: value, solid: false })}>One way</Check></div>
            <div class="row"><span class="label">Terrain</span><TextField label="Terrain" list={terrains as string[]} value={def.terrain ?? ''} onChange={(value) => setTile(tile, { terrain: value.trim(), joins: value.trim() === '' ? undefined : (def.joins ?? []) })} /></div>
            {def.terrain !== undefined && (
              <div class="row"><span class="label">Goes on at</span>
                <div style="display: grid; grid-template-columns: repeat(3, 20px); gap: 2px">
                  {(['topLeft', 'top', 'topRight', 'left', null, 'right', 'bottomLeft', 'bottom', 'bottomRight'] as const).map((side) => side === null ? <span key="center" style="background: var(--accent); border-radius: 3px" /> : <button key={side} type="button" title={side} aria-pressed={def.joins?.includes(side) ?? false} style={`height: 20px; border: 1px solid var(--border); border-radius: 3px; cursor: pointer; background: ${def.joins?.includes(side) ? 'var(--accent)' : 'var(--well)'}`} onClick={() => { const joins = new Set(def.joins); if (!joins.delete(side)) joins.add(side); setTile(tile, { joins: DIRECTIONS.filter((each) => joins.has(each)) }); }} />)}
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
