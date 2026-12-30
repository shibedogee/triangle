/** The list of the nodes of the scene, and its layers. */
import { signal } from '@preact/signals';
import { useEffect, useRef } from 'preact/hooks';
import { changeNode, contains, type EditNode, findNode, findParent, keepNames, walk, withKey } from '../project/nodes.ts';
import { typeOf } from '../parts.ts';
import { editNodes, moveNodes, project, runCommand, scene, scenePath, select, selection, written } from '../state.ts';
import { Button } from '../ui/controls.tsx';
import { Icon } from '../ui/icon.tsx';
import { tagsOf } from './prefabs.ts';
import { DRAG_FILE, openNodeMenu, placeFile } from './viewport.tsx';
import { stage } from './stage.ts';

const folded = signal<ReadonlySet<string>>(new Set());
/** The row of the scene itself, above its nodes. */
const TOP = 'the scene';
const filter = signal('');
/** The node whose name is being typed. */
export const renaming = signal<string | null>(null);
/** Shows only the nodes that fit, such as those with a `#tag`. */
export const filterNodes = (text: string): void => { filter.value = text; };
/** The field of the filter, for Ctrl+F. */
let filterField: HTMLInputElement | null = null;
export function focusFilter(): void {
  filterField?.focus();
  filterField?.select();
}
const target = signal<{ readonly id: string; readonly where: 'before' | 'into' | 'after' } | null>(null);
let dragged: readonly string[] = [];

export const toggled = (set: ReadonlySet<string>, id: string): ReadonlySet<string> => {
  const next = new Set(set);
  if (!next.delete(id)) next.add(id);
  return next;
};

export const setVisible = (ids: readonly string[], visible: boolean): void =>
  editNodes(visible ? 'Show' : 'Hide', (nodes) => ids.reduce((all, id) => {
    const change = (node: EditNode): EditNode => (node.id === id ? { ...node, def: withKey(node.def, 'visible', visible ? undefined : false) } : { ...node, children: node.children.map(change) });
    return all.map(change);
  }, nodes));

export function rename(id: string, name: string): void {
  renaming.value = null;
  const model = scene.peek();
  const trimmed = name.trim().replaceAll('/', ' ');
  if (model === null || trimmed === '' || findNode(model.nodes, id)?.def.name === trimmed) return;
  editNodes('Rename', (nodes) => keepNames(nodes, changeNode(nodes, id, (node) => ({ ...node, def: { ...node.def, name: trimmed } }))));
}

export function SceneTree() {
  const model = written.value;
  const list = useRef<HTMLDivElement>(null);
  const chosen = selection.value;
  useEffect(() => {
    // What was chosen in the picture shows up here.
    const last = chosen.at(-1);
    if (last === undefined || model === null) return;
    const hidden = new Set(folded.peek());
    hidden.delete(TOP);
    for (let parent = findParent(model.nodes, last); parent !== null; parent = findParent(model.nodes, parent.id)) hidden.delete(parent.id);
    if (hidden.size !== folded.peek().size) folded.value = hidden;
    requestAnimationFrame(() => list.current?.querySelector(`[data-id="${last}"]`)?.scrollIntoView({ block: 'nearest' }));
  }, [chosen]);
  const search = filter.value.trim().toLowerCase();
  const rows: { node: EditNode; depth: number }[] = [];
  const add = (nodes: readonly EditNode[], depth: number): void => {
    for (const node of nodes) {
      const { def, children } = node;
      const fits = search === '' || def.name.toLowerCase().includes(search) || typeOf(def).label.toLowerCase().includes(search) || tagsOf(def).some((tag) => `#${tag}`.toLowerCase().includes(search));
      if (fits) rows.push({ node, depth: search === '' ? depth : 0 });
      if (search !== '' || !folded.value.has(node.id)) add(children, depth + 1);
    }
  };
  // A prefab has one node at the top, which stands for it.
  const isScene = model?.kind === 'scene';
  if (search !== '' || !folded.value.has(TOP)) add(model?.nodes ?? [], isScene ? 1 : 0);
  const last = chosen.at(-1);
  return (
    <>
      <div class="head"><span class="grow">Scene tree</span>
        <Button small icon="add" title="Add a node (Ctrl+Shift+A)" disabled={model === null} onClick={() => runCommand('node.add')}>Node</Button></div>
      <div style="padding: 8px 12px"><input ref={(field) => { filterField = field; }} class="field" type="search" placeholder="Filter nodes  Ctrl+F" title="By name, type or #tag" aria-label="Filter nodes" value={filter.value} onInput={(event) => { filter.value = event.currentTarget.value; }} /></div>
      <div
        ref={list} class="scroll tree" role="tree" aria-label="Nodes" aria-multiselectable="true" tabIndex={0}
        onPointerDown={(event) => { if (event.target === event.currentTarget) select([]); }}
        onContextMenu={(event) => { event.preventDefault(); openNodeMenu(event); }}
        onKeyDown={(event) => {
          if ((event.target as HTMLElement).tagName === 'INPUT') return;
          const at = rows.findIndex(({ node }) => node.id === last);
          const go = (index: number): void => { const row = rows[Math.min(Math.max(index, 0), rows.length - 1)]; if (row) select([row.node.id]); };
          const node = rows[at]?.node;
          if (event.ctrlKey || event.metaKey || event.altKey) return;
          if (event.key === 'ArrowDown') go(at + 1);
          else if (event.key === 'ArrowUp') go(at - 1);
          else if (event.key === 'Home') go(0);
          else if (event.key === 'End') go(rows.length - 1);
          else if (event.key === 'ArrowRight' && node) { if (folded.value.has(node.id)) folded.value = toggled(folded.value, node.id); else if (node.children.length > 0) go(at + 1); }
          else if (event.key === 'ArrowLeft' && node) {
            if (node.children.length > 0 && !folded.value.has(node.id)) folded.value = toggled(folded.value, node.id);
            else { const parent = findParent(model!.nodes, node.id); if (parent) select([parent.id]); }
          } else if (event.key === 'Enter' && node) renaming.value = node.id;
          else return;
          event.preventDefault();
          event.stopPropagation();
        }}
        onDragOver={(event) => { if (event.target === event.currentTarget) { event.preventDefault(); target.value = null; } }}
        onDrop={(event) => { if (event.target === event.currentTarget) { event.preventDefault(); if (dragged.length > 0) moveNodes(dragged, null, Infinity); dragged = []; } }}
      >
        {isScene && (
          <div class={`item ${chosen.length === 0 ? 'selected' : ''}`} role="treeitem" aria-level={1} aria-selected={chosen.length === 0} aria-expanded={model.nodes.length > 0 ? !folded.value.has(TOP) : undefined} title={scenePath.value ?? undefined}
            onPointerDown={(event) => { if (!(event.target as Element).closest('button')) select([]); }}>
            {model.nodes.length > 0 ? <button type="button" class="caret" tabIndex={-1} aria-label={folded.value.has(TOP) ? 'Unfold' : 'Fold'} onClick={() => { folded.value = toggled(folded.value, TOP); }}><Icon name={folded.value.has(TOP) ? 'fold' : 'unfold'} /></button> : <span class="caret" />}
            <Icon name="scene" /><span class="cut grow">{model.name}</span>{' '}<span class="kind">Scene</span>
          </div>
        )}
        {rows.map(({ node, depth }) => <TreeRow key={node.id} node={node} depth={depth} rows={rows} />)}
        {model !== null && rows.length === 0 && search !== '' && <div class="row mut">No node fits</div>}
      </div>
      <Layers />
    </>
  );
}

function TreeRow({ node, depth, rows }: { node: EditNode; depth: number; rows: readonly { node: EditNode }[] }) {
  const { id, def, children } = node;
  const { label, icon } = typeOf(def);
  const where = target.value?.id === id ? target.value.where : '';
  const isLocked = stage.locked.value.has(id);
  const isHidden = def.visible === false;
  const tags = tagsOf(def);
  return (
    <div
      title={[def.script?.file, tags.map((tag) => `#${tag}`).join(' ')].filter(Boolean).join('\n') || undefined}
      class={`item ${selection.value.includes(id) ? 'selected' : ''} ${isHidden || def.enabled === false ? 'off' : ''} ${where}`} style={`padding-left: ${10 + depth * 14}px`} data-id={id}
      role="treeitem" aria-level={depth + 1} aria-selected={selection.value.includes(id)} aria-expanded={children.length > 0 ? !folded.value.has(id) : undefined} draggable={renaming.value !== id}
      onPointerDown={(event) => {
        if (event.button === 2 && !selection.value.includes(id)) return select([id]);
        if (event.button !== 0 || (event.target as Element).closest('button, input')) return;
        if (event.shiftKey && selection.value.length > 0) {
          const [from, to] = [rows.findIndex((row) => row.node.id === selection.value.at(-1)), rows.findIndex((row) => row.node.id === id)].sort((a, b) => a - b) as [number, number];
          select([...new Set([...rows.slice(from, to + 1).map((row) => row.node.id).filter((each) => each !== id), id])]);
        } else if (event.ctrlKey || event.metaKey) select([id], true);
        else if (!selection.value.includes(id)) select([id]);
      }}
      onClick={(event) => { if (!event.shiftKey && !event.ctrlKey && !event.metaKey && selection.value.length > 1 && !(event.target as Element).closest('button')) select([id]); }}
      onDblClick={(event) => { if (!(event.target as Element).closest('button, input')) renaming.value = id; }}
      onDragStart={(event) => { dragged = selection.value.includes(id) ? selection.value : [id]; event.dataTransfer!.setData('text/plain', def.name); event.dataTransfer!.effectAllowed = 'move'; }}
      onDragEnd={() => { dragged = []; target.value = null; }}
      onDragOver={(event) => {
        const file = event.dataTransfer!.types.includes(DRAG_FILE);
        const model = written.value!;
        if (!file && (dragged.length === 0 || dragged.some((each) => { const from = findNode(model.nodes, each); return from !== null && contains(from, id); }))) return;
        event.preventDefault();
        event.stopPropagation();
        const { top, height } = event.currentTarget.getBoundingClientRect();
        const at = (event.clientY - top) / height;
        const isTop = model.kind === 'prefab' && depth === 0;
        const next = file || isTop ? 'into' : at < 0.27 ? 'before' : at > 0.73 ? 'after' : 'into';
        if (target.value?.id !== id || target.value.where !== next) target.value = { id, where: next };
      }}
      onDragLeave={() => { if (target.value?.id === id) target.value = null; }}
      onDrop={(event) => {
        event.preventDefault();
        event.stopPropagation();
        const place = target.value?.where ?? 'into';
        target.value = null;
        const file = event.dataTransfer!.getData(DRAG_FILE);
        if (file) {
          select([id]);
          return placeFile(file, { x: 0, y: 0 }, true);
        }
        const model = written.value!;
        const parent = place === 'into' ? node : findParent(model.nodes, id);
        const siblings = parent?.children ?? model.nodes;
        moveNodes(dragged, parent?.id ?? null, place === 'into' ? Infinity : siblings.indexOf(node) + (place === 'after' ? 1 : 0));
        dragged = [];
      }}
    >
      {children.length > 0 ? <button type="button" class="caret" tabIndex={-1} aria-label={folded.value.has(id) ? 'Unfold' : 'Fold'} onClick={() => { folded.value = toggled(folded.value, id); }}><Icon name={folded.value.has(id) ? 'fold' : 'unfold'} /></button> : <span class="caret" />}
      <Icon name={def.script === undefined ? icon : 'node-script'} />
      {renaming.value === id
        ? <input class="field" style="height: 20px" aria-label="Name" value={def.name} ref={(field) => { if (field && document.activeElement !== field) { field.focus(); field.select(); } }}
          onKeyDown={(event) => { event.stopPropagation(); if (event.key === 'Enter') rename(id, event.currentTarget.value); if (event.key === 'Escape') { event.currentTarget.value = def.name; renaming.value = null; } }} onBlur={(event) => { if (renaming.value === id) rename(id, event.currentTarget.value); }} />
        : <span class="cut grow">{def.name}{tags.map((tag) => <span key={tag} class="mut small">&nbsp; #{tag}</span>)}</span>}
      {' '}<span class="kind">{label}</span>
      <span class={`acts ${isLocked || isHidden ? 'set' : ''}`}><button type="button" tabIndex={-1} class={`act ${isLocked ? 'set' : ''}`} title={isLocked ? 'Unlock' : 'Lock against clicks in the picture'} onClick={() => { stage.locked.value = toggled(stage.locked.value, id); }}><Icon name={isLocked ? 'lock' : 'unlock'} size={14} /></button>
      <button type="button" tabIndex={-1} class={`act ${isHidden ? 'set' : ''}`} title={isHidden ? 'Show' : 'Hide (also in the game)'} onClick={() => setVisible([id], isHidden)}><Icon name={isHidden ? 'hidden' : 'shown'} size={14} /></button></span>
    </div>
  );
}

function Layers() {
  const layers = project.value?.settings.value.value.layers ?? [];
  if (layers.length === 0 || scenePath.value === null) return null;
  const counts = new Map<string, number>();
  for (const { node } of walk(written.value?.nodes ?? [])) if (node.def.layer !== undefined) counts.set(node.def.layer, (counts.get(node.def.layer) ?? 0) + 1);
  return (
    <div style="flex: none; max-height: 34%; overflow: auto; border-top: 1px solid var(--line); padding-bottom: 8px">
      <div class="head" title="Hiding and locking them is only for the editor"><Icon name="layers" /><span class="grow title">Layers</span></div>
      {layers.toSorted((a, b) => b.z - a.z).map(({ name, z }) => {
        const [isHidden, isLocked] = [stage.hiddenLayers.value.has(name), stage.locked.value.has(`layer ${name}`)];
        return (
          <div key={name} class={`item layer ${isHidden ? 'off' : ''}`} title={`${counts.get(name) ?? 0} nodes are on it`}>
            <span class="grow cut">{name}</span>{' '}<span class="kind">order {z}</span>
            <button type="button" class={`act ${isHidden ? 'set' : ''}`} title={isHidden ? 'Show' : 'Hide in the editor'} onClick={() => { stage.hiddenLayers.value = toggled(stage.hiddenLayers.value, name); }}><Icon name={isHidden ? 'hidden' : 'shown'} size={14} /></button>
            <button type="button" class={`act ${isLocked ? 'set' : ''}`} title={isLocked ? 'Unlock' : 'Lock'} onClick={() => { stage.locked.value = toggled(stage.locked.value, `layer ${name}`); }}><Icon name={isLocked ? 'lock' : 'unlock'} size={14} /></button>
          </div>
        );
      })}
    </div>
  );
}
