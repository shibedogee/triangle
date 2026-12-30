/** Everything that menus, shortcuts and the command palette can do. */
import { batch } from '@preact/signals';
import { openPage } from './launcher/page.ts';
import { closeProject, downloadProject, newScene, newScript, newShader, newTimingTest, openFolder, save, saveAsPrefab, spawnerScript } from './files.ts';
import { ELEMENT_ORDER, ELEMENTS, PARTS, type PartName, partsOf } from './parts.ts';
import { type History, nameOf } from './project/project.ts';
import { liveTexturesOf, newTextureName } from './project/live-textures.ts';
import { walk } from './project/nodes.ts';
import { canOpenLast, canShowFolder, last, openLast, showLast } from './exporting/run.ts';
import { failure, game, restart, start, state, step, stop, togglePause } from './play/play.ts';
import { fromClipboard } from './scene/clipboard.ts';
import { chooseFile } from './scene/fields.tsx';
import { elementOf, holderFor } from './scene/prefabs.ts';
import { openTimeline, removeChosen } from './scene/timeline.ts';
import { shapesFor } from './scene/fit.ts';
import { attachScript, pickPart, pickScript } from './scene/inspector.tsx';
import { bakeMeshes, newMesh } from './scene/mesh-tool.ts';
import { pointIndex, removePoint } from './scene/path-tool.ts';
import { round, stage } from './scene/stage.ts';
import { type BoneMode, chooseBones, nextBones, nudge, type Tool, tool } from './scene/tools.ts';
import { focusFilter, renaming, setVisible, toggled } from './scene/tree.tsx';
import {
  active, addCommands, addNode, attempt, copySelected, deleteSelected, dockTab, duplicateSelected, editDef, project, scene, scenePath, select, selection, SHEET_ICONS, TABS, toast, view, type Workspace, workspace,
} from './state.ts';
import { draft, saveSettings } from './settings/unsaved.ts';
import { ADDING, type Choice, openPalette, pick } from './ui/overlays.tsx';
import type { NodeDef, UiType } from 'triangle/files';

const isOpen = (): boolean => project.value !== null;
/** Changes of the settings that aren't saved have steps of their own. */
const historyNow = (): History => (workspace.value === 'Settings' && (draft.history.canUndo || draft.history.canRedo) ? draft.history : project.value!.history);
const inScene = (): boolean => isOpen() && scene.value !== null && ['Scene', 'Physics'].includes(workspace.value) && game.value === null;
/** The Physics sheet has tools of its own. */
const hasTools = (): boolean => inScene() && workspace.value === 'Scene';
const hasNode = (): boolean => inScene() && active.value !== null;
const isRunning = (): boolean => game.value !== null;

const TOOLS: readonly (readonly [Tool, string, string])[] = [['select', 'Select', 'V'], ['move', 'Move', 'W'], ['rotate', 'Rotate', 'E'], ['scale', 'Scale', 'R'], ['paint', 'Paint tiles', 'B'], ['collider', 'Edit colliders', 'C'], ['path', 'Draw a path', 'P'], ['bones', 'Bones of a character', 'N']];

const BONES: readonly (readonly [BoneMode, string])[] = [['attach', 'Attach parts to each other'], ['joint', 'Move joints'], ['pose', 'Pose a character']];

/** As in `GoTo` for `scripts/go_to.ts`. */
const nodeNameOf = (path: string): string => nameOf(path).replace(/\.\w+$/, '').replace(/(^|[_-])([a-z])/g, (_, _line, letter: string) => letter.toUpperCase());

/** Kinds of nodes that are often needed, beside those of each part. */
export function pickNode(): void {
  const below = active.peek();
  const look = stage.view.peek()?.look ?? { x: 0, y: 0 };
  const add = (def: NodeDef): void => {
    const { x, y, width, height } = stage.frame;
    const isElement = elementOf({ def }) !== null;
    // Elements are on the screen, so they don't belong to a thing in the world. A plain node can hold them together.
    const inWorld = below !== null && elementOf(below) === null && (below.def.prefab !== undefined || partsOf(below.def).length > 0);
    const parent = isElement && inWorld ? null : holderFor(scene.peek()?.nodes ?? [], below?.id ?? null, { def });
    // A mesh is for all that the camera shows.
    const at = parent !== null ? { x: 0, y: 0 } : def.navmesh === undefined ? look : { x: x + width / 2, y: y + height / 2 };
    const id = addNode({ ...def, ...(!isElement && { position: [round(at.x, 2), round(at.y, 2)] as const }) }, parent, 'add');
    if (def.navmesh !== undefined) {
      editDef(id, 'Add', (each) => ({ ...each, navmesh: newMesh(id) }), 'add');
      tool.value = 'select';
    }
    project.peek()?.history.seal();
    if (def.path !== undefined) batch(() => { tool.value = 'path'; pointIndex.value = 1; });
    if (def.body !== undefined && def.sprite !== undefined) requestAnimationFrame(() => setTimeout(() => editDef(id, 'Fit shape', (each) => ({ ...each, body: { ...each.body!, shapes: shapesFor('box', id) } })), 100));
  };
  const withFile = (label: string, kinds: readonly string[], make: (file: string) => NodeDef) => (): void => chooseFile(label, kinds, (file) => add(make(file)), kinds.includes('texture'));
  const part = (name: PartName, def: Partial<NodeDef> = { [name]: PARTS[name].create() }): Choice => ({ label: PARTS[name].label, about: PARTS[name].about, icon: PARTS[name].icon, group: PARTS[name].group, run: () => add({ name: PARTS[name].label.replaceAll(' ', ''), ...def }) });
  const element = (type: UiType): Choice => {
    const { label, icon, about, create } = ELEMENTS[type];
    const make = (more: Partial<NodeDef> = {}) => add({ name: type, type, ...create, ...more });
    return { label, about, icon, group: 'Interface', run: type === 'Picture' ? () => chooseFile('Image of the picture', ['texture'], (texture) => make({ texture }), true) : () => make() };
  };
  const box = { shapes: [{ kind: 'box', width: 1, height: 1 }] } as const;
  const choices: readonly Choice[] = [
    { label: 'Empty node', about: 'A place for others, or for a script', group: 'Basics', icon: 'node', run: () => add({ name: 'Node' }) },
    { label: 'Sprite', about: PARTS.sprite.about, group: 'Basics', icon: 'sprite', run: withFile('Image of the sprite', ['texture'], (texture) => ({ name: 'Sprite', sprite: { texture } })) },
    { label: 'Sprite with a body', about: 'An image that falls and collides', group: 'Basics', icon: 'body', run: withFile('Image of the sprite', ['texture'], (texture) => ({ name: 'Body', sprite: { texture }, body: box })) },
    { label: 'Prefab', about: 'A copy of a prefab file', group: 'Basics', icon: 'prefab', run: withFile('Prefab', ['prefab'], (prefab) => ({ name: 'Prefab', prefab })) },
    { ...part('text'), label: 'Sprite text' }, part('camera'),
    { ...part('camera'), label: 'Camera on a texture', icon: 'camera-texture', about: 'What it sees is a texture, such as a small map or a screen in the game', run: () => add({ name: 'TextureCamera', camera: { texture: { name: newTextureName('Camera', liveTexturesOf(project.peek()!)), width: 256, height: 144 } } }) },
    part('tilemap'), part('particles'), part('light'), part('parallax'),
    { label: 'Wall', about: 'A body that never moves', group: 'Physics', icon: 'wall', run: () => add({ name: 'Wall', body: { type: 'static', ...box } }) },
    { label: 'Trigger area', about: 'Notices what comes in', group: 'Physics', icon: 'trigger', run: () => add({ name: 'Trigger', body: { type: 'static', shapes: [{ ...box.shapes[0], trigger: true }] } }) },
    part('mover'), part('path'), part('navmesh', { name: 'Navigation', navmesh: PARTS.navmesh.create() as NonNullable<NodeDef['navmesh']> }),
    { label: 'Spawner', about: 'Creates prefab instances', group: 'Logic', icon: 'node-script', run: () => chooseFile('Prefab that it creates', ['prefab'], (prefab) => void attempt('Could not add the spawner', async () => { const file = await spawnerScript(); if (file !== null) add({ name: 'Spawner', script: { file, props: { prefab } } }); })) },
    { label: 'Script', about: 'New or existing, in any of 4 languages', group: 'Logic', icon: 'script', run: () => pickScript('Script of the node', (file) => add({ name: nodeNameOf(file), script: { file } }), () => { add({ name: 'Node' }); return newScript(true); }) },
    { label: 'Audio emitter', about: PARTS.audio.about, icon: PARTS.audio.icon, group: 'Sound', run: withFile('Sound', ['sound'], (clip) => ({ name: 'Sound', audio: { clip } })) },
    ...ELEMENT_ORDER.map(element),
  ];
  pick(below === null ? 'Add a node' : `Add below ${below.def.name}`, choices.toSorted((a, b) => groups.indexOf(a.group!) - groups.indexOf(b.group!)), ADDING);
}
const groups = ['Basics', 'Drawing', 'Physics', 'Sound', 'Interface', 'Logic'];

export function registerCommands(): void {
  const go = (name: Workspace) => (): void => void (workspace.value = name);
  addCommands(
    { id: 'file.save', title: 'File: Save', icon: 'save', key: 'Ctrl+S', always: true, enabled: isOpen, run: async () => { if (workspace.peek() !== 'Settings' || (await saveSettings())) await save(); } },
    { id: 'file.newScene', title: 'File: New scene…', icon: 'file-scene', enabled: isOpen, run: newScene },
    { id: 'file.newScript', title: 'File: New script…', icon: 'script', enabled: isOpen, run: () => newScript() },
    { id: 'file.newShader', title: 'File: New shader…', icon: 'file-shader', enabled: isOpen, run: newShader },
    { id: 'file.newTiming', title: 'File: New timing test, for rhythm games', icon: 'tempo', enabled: isOpen, run: newTimingTest },
    { id: 'file.openFolder', title: 'File: Open folder…', icon: 'open-folder', run: async () => { if (await closeProject()) await openFolder(); } },
    { id: 'file.download', title: 'File: Download project as zip', icon: 'download', enabled: isOpen, run: downloadProject },
    { id: 'file.close', title: 'File: Close project', icon: 'close', enabled: isOpen, run: closeProject },
    { id: 'edit.undo', title: 'Edit: Undo', icon: 'undo', key: 'Ctrl+Z', enabled: () => isOpen() && historyNow().canUndo, run: () => { historyNow().undo(); } },
    { id: 'edit.redo', title: 'Edit: Redo', icon: 'redo', key: 'Ctrl+Shift+Z', enabled: () => isOpen() && historyNow().canRedo, run: () => { historyNow().redo(); } },
    { id: 'edit.redo2', title: 'Edit: Redo (as in Windows)', icon: 'redo', key: 'Ctrl+Y', enabled: () => isOpen() && historyNow().canRedo, run: () => { historyNow().redo(); } },
    { id: 'edit.cut', title: 'Edit: Cut', icon: 'cut', key: 'Ctrl+X', enabled: hasNode, run: () => { copySelected(); deleteSelected(); } },
    { id: 'edit.copy', title: 'Edit: Copy', icon: 'copy', key: 'Ctrl+C', enabled: hasNode, run: copySelected },
    { id: 'edit.paste', title: 'Edit: Paste', icon: 'paste', key: 'Ctrl+V', enabled: inScene, run: () => fromClipboard() },
    { id: 'edit.pasteBelow', title: 'Edit: Paste as child', icon: 'paste', enabled: hasNode, run: () => fromClipboard(true) },
    { id: 'edit.duplicate', title: 'Edit: Duplicate', icon: 'duplicate', key: 'Ctrl+D', enabled: hasNode, run: duplicateSelected },
    { id: 'edit.delete', title: 'Edit: Delete', icon: 'delete', key: 'Delete', enabled: hasNode, run: () => { if (!removeChosen() && !removePoint()) deleteSelected(); } },
    { id: 'edit.delete2', title: 'Edit: Delete with Backspace', icon: 'delete', key: 'Backspace', enabled: hasNode, run: () => { if (!removePoint()) deleteSelected(); } },
    { id: 'edit.selectAll', title: 'Edit: Select all', icon: 'select-all', key: 'Ctrl+A', enabled: inScene, run: () => select([...walk(scene.peek()!.nodes)].filter(({ depth }) => depth === 0).map(({ node }) => node.id)) },
    { id: 'edit.settings', title: 'Project: Open project settings', icon: 'settings', key: 'Ctrl+,', enabled: isOpen, run: go('Settings') },
    ...TABS.map((name, index) => ({ id: `view.${name}`, title: `View: ${name}`, icon: SHEET_ICONS[name], key: `Ctrl+${index + 1}`, always: true, enabled: isOpen, run: go(name) })),
    { id: 'view.palette', title: 'View: Command palette', icon: 'commands', key: 'Ctrl+Shift+P', always: true, run: () => openPalette('>') },
    { id: 'view.open', title: 'View: Open file…', icon: 'search', key: 'Ctrl+P', always: true, enabled: isOpen, run: () => openPalette('') },
    { id: 'view.dock', title: 'View: Show or hide the dock', icon: 'dock', key: 'Ctrl+J', always: true, enabled: isOpen, run: () => { view.bottom.value = view.bottom.value === 0 ? 220 : 0; } },
    { id: 'view.timeline', title: 'View: Timeline', icon: 'timeline', enabled: inScene, run: openTimeline },
    { id: 'view.console', title: 'View: Console', icon: 'console', enabled: isOpen, run: () => batch(() => { dockTab.value = 'Console'; if (view.bottom.value === 0) view.bottom.value = 220; }) },
    { id: 'view.fit', title: 'View: Show the selection, or everything', icon: 'fit', key: 'F', enabled: inScene, run: () => stage.fit() },
    { id: 'view.grid', title: 'View: Toggle grid', icon: 'grid', key: 'G', enabled: inScene, run: () => { view.grid.value = !view.grid.value; } },
    { id: 'view.colliders', title: 'View: Toggle colliders', icon: 'colliders', key: 'Alt+C', enabled: inScene, run: () => { view.colliders.value = !view.colliders.value; } },
    { id: 'view.navigation', title: 'View: Toggle navigation meshes', icon: 'navmesh', key: 'Alt+N', enabled: inScene, run: () => { view.navigation.value = !view.navigation.value; } },
    { id: 'view.bones', title: 'View: Toggle bones', icon: 'bones', key: 'Alt+B', enabled: inScene, run: () => { view.bones.value = !view.bones.value; } },
    { id: 'view.snap', title: 'View: Toggle snapping to the grid', icon: 'snap', key: 'S', enabled: inScene, run: () => { view.snap.value = !view.snap.value; } },
    ...TOOLS.map(([name, label, key]) => ({ id: `tool.${name}`, title: `Tool: ${label}`, icon: name, key, enabled: hasTools, run: () => { if (name === 'bones') nextBones(); else tool.value = name; } })),
    ...BONES.map(([mode, label]) => ({ id: `bones.${mode}`, title: `Bones: ${label}`, icon: mode, enabled: hasTools, run: () => chooseBones(mode) })),
    { id: 'node.add', title: 'Scene: Add node…', icon: 'add', key: 'Ctrl+Shift+A', enabled: inScene, run: pickNode },
    { id: 'node.filter', title: 'Scene: Filter nodes', icon: 'search', key: 'Ctrl+F', always: true, enabled: () => workspace.value === 'Scene' && inScene(), run: focusFilter },
    { id: 'node.component', title: 'Scene: Add component…', icon: 'add', enabled: hasNode, run: () => pickPart(active.peek()!) },
    { id: 'node.attach', title: 'Scene: Attach script…', icon: 'script', enabled: hasNode, run: attachScript },
    { id: 'node.rename', title: 'Scene: Rename node', icon: 'rename', key: 'F2', enabled: hasNode, run: () => { renaming.value = active.peek()!.id; } },
    { id: 'node.hide', title: 'Scene: Show or hide', icon: 'shown', key: 'H', enabled: hasNode, run: () => setVisible(selection.peek(), active.peek()!.def.visible === false) },
    { id: 'node.lock', title: 'Scene: Lock or unlock', icon: 'lock', key: 'L', enabled: hasNode, run: () => { stage.locked.value = selection.peek().reduce(toggled, stage.locked.peek()); } },
    { id: 'scene.bake', title: 'Scene: Bake navigation meshes', icon: 'navmesh', enabled: inScene, run: () => { const names = bakeMeshes(); toast(names.length === 0 ? 'info' : 'good', names.length === 0 ? 'There is no navigation mesh in this scene' : `Baked ${names.join(', ')}`); } },
    { id: 'node.prefab', title: 'Scene: Save as prefab…', icon: 'prefab', enabled: hasNode, run: saveAsPrefab },
    ...([['ArrowLeft', -1, 0], ['ArrowRight', 1, 0], ['ArrowUp', 0, -1], ['ArrowDown', 0, 1]] as const).flatMap(([key, x, y]) => [
      { id: `node.${key}`, title: `Scene: Move ${key.slice(5).toLowerCase()}`, key, enabled: hasNode, run: () => nudge(x, y, false) }, { id: `node.far${key}`, title: `Scene: Move ${key.slice(5).toLowerCase()} by a meter`, key: `Shift+${key}`, enabled: hasNode, run: () => nudge(x, y, true) },
    ]),
    { id: 'play.start', title: 'Play: Start', icon: 'play', key: 'F5', always: true, enabled: isOpen, run: () => start() },
    { id: 'play.scene', title: 'Play: Start with this scene', icon: 'scene', key: 'Ctrl+F5', always: true, enabled: () => isOpen() && scenePath.value?.endsWith('.scene') === true, run: () => start(true) },
    { id: 'play.pause', title: 'Play: Pause or go on', icon: 'pause', key: 'F6', always: true, enabled: isRunning, run: togglePause },
    { id: 'play.step', title: 'Play: One frame', icon: 'step', key: 'F10', always: true, enabled: isRunning, run: step },
    { id: 'play.restart', title: 'Play: Restart', icon: 'to-start', enabled: isRunning, run: restart },
    { id: 'play.stop', title: 'Play: Stop', icon: 'stop', key: 'Shift+F5', always: true, enabled: () => state.value !== 'stopped' || isRunning() || failure.value !== null, run: stop },
    { id: 'build.export', title: 'Export: Export for the web…', icon: 'export', key: 'Ctrl+Shift+E', always: true, enabled: isOpen, run: go('Export') },
    { id: 'build.openGame', title: 'Export: Run last export in browser', icon: 'play', enabled: () => isOpen() && canOpenLast(), run: openLast },
    { id: 'build.showFolder', title: 'Export: Open build folder', icon: 'open-folder', enabled: () => isOpen() && last.value !== null && canShowFolder(), run: showLast },
    { id: 'edit.preferences', title: 'Edit: Editor preferences', icon: 'editor', run: () => openPage('preferences') },
    { id: 'help.shortcuts', title: 'Help: Shortcuts', icon: 'shortcuts', key: '?', run: () => openPage('learn') },
    { id: 'help.credits', title: 'Help: Credits and licenses', icon: 'credits', run: () => openPage('credits') },
  );
}
