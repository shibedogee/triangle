/** Everything that menus, shortcuts and the command palette can do. */
import { batch } from '@preact/signals';
import { closeProject, downloadProject, newScene, newScript, newShader, newTimingTest, openFolder, save, saveAsPrefab } from './files.ts';
import { ELEMENT_COLOR, ELEMENT_ORDER, ELEMENTS, PARTS, type PartName, partsOf } from './parts.ts';
import { liveTexturesOf, newTextureName } from './project/live-textures.ts';
import { walk } from './project/nodes.ts';
import { failure, game, restart, start, state, step, stop, togglePause } from './play/play.ts';
import { fromClipboard } from './scene/clipboard.ts';
import { chooseFile } from './scene/fields.tsx';
import { elementOf, holderFor } from './scene/prefabs.ts';
import { openTimeline, removeChosen } from './scene/timeline.ts';
import { shapesFor } from './scene/fit.ts';
import { pickPart } from './scene/inspector.tsx';
import { bakeMeshes, newMesh } from './scene/mesh-tool.ts';
import { pointIndex, removePoint } from './scene/path-tool.ts';
import { round, stage } from './scene/stage.ts';
import { type BoneMode, chooseBones, nextBones, nudge, type Tool, tool } from './scene/tools.ts';
import { renaming, setVisible, toggled } from './scene/tree.tsx';
import {
  active, addCommands, addNode, copySelected, deleteSelected, dockTab, duplicateSelected, editDef, project, scene, scenePath, select, selection, TABS, toast, view, type Workspace, workspace,
} from './state.ts';
import { type Choice, openPalette, pick } from './ui/overlays.tsx';
import type { NodeDef, UiType } from 'triangle/files';

const isOpen = (): boolean => project.value !== null;
const inScene = (): boolean => isOpen() && scene.value !== null && ['Scene', 'Physics'].includes(workspace.value) && game.value === null;
const hasNode = (): boolean => inScene() && active.value !== null;
const isRunning = (): boolean => game.value !== null;

const TOOLS: readonly (readonly [Tool, string, string])[] = [['select', 'Select', 'V'], ['move', 'Move', 'W'], ['rotate', 'Rotate', 'E'], ['scale', 'Scale', 'R'], ['paint', 'Paint tiles', 'B'], ['collider', 'Edit colliders', 'C'], ['path', 'Draw a path', 'P'], ['bones', 'Bones of a character', 'T']];

const BONES: readonly (readonly [BoneMode, string])[] = [['attach', 'Attach parts to each other'], ['joint', 'Move joints'], ['pose', 'Pose a character']];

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
  const part = (name: PartName, def: Partial<NodeDef> = { [name]: PARTS[name].create() }): Choice => ({ label: PARTS[name].label, about: PARTS[name].about, color: PARTS[name].color, group: PARTS[name].group, run: () => add({ name: PARTS[name].label.replaceAll(' ', ''), ...def }) });
  const element = (type: UiType): Choice => {
    const { label, about, create } = ELEMENTS[type];
    const make = (more: Partial<NodeDef> = {}) => add({ name: type, type, ...create, ...more });
    return { label, about, color: ELEMENT_COLOR, group: 'Interface', run: type === 'Picture' ? () => chooseFile('Image of the picture', ['texture'], (texture) => make({ texture }), true) : () => make() };
  };
  const box = { shapes: [{ kind: 'box', width: 1, height: 1 }] } as const;
  pick(below === null ? 'Add a node' : `Add below ${below.def.name}`, [
    { label: 'Empty node', about: 'A place for others, or for a script', group: 'Basics', color: '#9AA1B2', run: () => add({ name: 'Node' }) },
    { label: 'Sprite', about: 'An image', group: 'Basics', color: '#E97B5A', run: withFile('Image of the sprite', ['texture'], (texture) => ({ name: 'Sprite', sprite: { texture } })) },
    { label: 'Sprite with a body', about: 'An image that falls and collides', group: 'Basics', color: '#5BD68A', run: withFile('Image of the sprite', ['texture'], (texture) => ({ name: 'Body', sprite: { texture }, body: box })) },
    { label: 'Prefab', about: 'A copy of a prefab file', group: 'Basics', color: '#7BC96F', run: withFile('Prefab', ['prefab'], (prefab) => ({ name: 'Prefab', prefab })) },
    part('text'), part('camera'),
    { ...part('camera'), label: 'Camera on a texture', about: 'What it sees is a texture, such as a small map or a screen in the game', run: () => add({ name: 'TextureCamera', camera: { texture: { name: newTextureName('Camera', liveTexturesOf(project.peek()!)), width: 256, height: 144 } } }) },
    part('tilemap'), part('particles'), part('light'), part('parallax'),
    { label: 'Wall', about: 'A body that never moves', group: 'Physics', color: '#5BD68A', run: () => add({ name: 'Wall', body: { type: 'static', ...box } }) },
    { label: 'Trigger area', about: 'Notices what comes in', group: 'Physics', color: '#5BD68A', run: () => add({ name: 'Trigger', body: { type: 'static', shapes: [{ ...box.shapes[0], trigger: true }] } }) },
    part('mover'), part('path'), part('navmesh', { name: 'Navigation', navmesh: PARTS.navmesh.create() as NonNullable<NodeDef['navmesh']> }),
    { label: 'Audio emitter', about: PARTS.audio.about, color: PARTS.audio.color, group: 'Sound', run: withFile('Sound', ['sound'], (clip) => ({ name: 'Sound', audio: { clip } })) },
    ...ELEMENT_ORDER.map(element),
  ].toSorted((a, b) => groups.indexOf(a.group!) - groups.indexOf(b.group!)));
}
const groups = ['Basics', 'Drawing', 'Physics', 'Sound', 'Interface', 'Logic'];

export function registerCommands(credits: () => void, shortcuts: () => void): void {
  const go = (name: Workspace) => (): void => void (workspace.value = name);
  addCommands(
    { id: 'file.save', title: 'File: Save', key: 'Ctrl+S', always: true, enabled: isOpen, run: save },
    { id: 'file.newScene', title: 'File: New scene…', enabled: isOpen, run: newScene },
    { id: 'file.newScript', title: 'File: New script…', enabled: isOpen, run: () => newScript() },
    { id: 'file.newShader', title: 'File: New shader…', enabled: isOpen, run: newShader },
    { id: 'file.newTiming', title: 'File: New timing test, for rhythm games', enabled: isOpen, run: newTimingTest },
    { id: 'file.openFolder', title: 'File: Open folder…', run: async () => { if (await closeProject()) await openFolder(); } },
    { id: 'file.download', title: 'File: Download project as zip', enabled: isOpen, run: downloadProject },
    { id: 'file.close', title: 'File: Close project', enabled: isOpen, run: closeProject },
    { id: 'edit.undo', title: 'Edit: Undo', key: 'Ctrl+Z', enabled: () => isOpen() && project.value!.history.canUndo, run: () => { project.peek()!.history.undo(); } },
    { id: 'edit.redo', title: 'Edit: Redo', key: 'Ctrl+Shift+Z', enabled: () => isOpen() && project.value!.history.canRedo, run: () => { project.peek()!.history.redo(); } },
    { id: 'edit.redo2', title: 'Edit: Redo (as in Windows)', key: 'Ctrl+Y', enabled: () => isOpen() && project.value!.history.canRedo, run: () => { project.peek()!.history.redo(); } },
    { id: 'edit.cut', title: 'Edit: Cut', key: 'Ctrl+X', enabled: hasNode, run: () => { copySelected(); deleteSelected(); } },
    { id: 'edit.copy', title: 'Edit: Copy', key: 'Ctrl+C', enabled: hasNode, run: copySelected },
    { id: 'edit.paste', title: 'Edit: Paste', key: 'Ctrl+V', enabled: inScene, run: fromClipboard },
    { id: 'edit.duplicate', title: 'Edit: Duplicate', key: 'Ctrl+D', enabled: hasNode, run: duplicateSelected },
    { id: 'edit.delete', title: 'Edit: Delete', key: 'Delete', enabled: hasNode, run: () => { if (!removeChosen() && !removePoint()) deleteSelected(); } },
    { id: 'edit.delete2', title: 'Edit: Delete with Backspace', key: 'Backspace', enabled: hasNode, run: () => { if (!removePoint()) deleteSelected(); } },
    { id: 'edit.selectAll', title: 'Edit: Select all', key: 'Ctrl+A', enabled: inScene, run: () => select([...walk(scene.peek()!.nodes)].filter(({ depth }) => depth === 0).map(({ node }) => node.id)) },
    { id: 'edit.settings', title: 'Edit: Project settings', key: 'Ctrl+,', enabled: isOpen, run: go('Settings') },
    ...TABS.map((name, index) => ({ id: `view.${name}`, title: `View: ${name}`, key: `Ctrl+${index + 1}`, always: true, enabled: isOpen, run: go(name) })),
    { id: 'view.palette', title: 'View: Command palette', key: 'Ctrl+Shift+P', always: true, run: () => openPalette('>') },
    { id: 'view.open', title: 'View: Open file…', key: 'Ctrl+P', always: true, enabled: isOpen, run: () => openPalette('') },
    { id: 'view.dock', title: 'View: Show or hide the dock', key: 'Ctrl+J', always: true, enabled: isOpen, run: () => { view.bottom.value = view.bottom.value === 0 ? 220 : 0; } },
    { id: 'view.timeline', title: 'View: Timeline', enabled: inScene, run: openTimeline },
    { id: 'view.console', title: 'View: Console', enabled: isOpen, run: () => batch(() => { dockTab.value = 'Console'; if (view.bottom.value === 0) view.bottom.value = 220; }) },
    { id: 'view.fit', title: 'View: Show the selection, or everything', key: 'F', enabled: inScene, run: () => stage.fit() },
    { id: 'view.grid', title: 'View: Grid', key: 'G', enabled: inScene, run: () => { view.grid.value = !view.grid.value; } },
    { id: 'view.colliders', title: 'View: Colliders', key: 'Alt+C', enabled: inScene, run: () => { view.colliders.value = !view.colliders.value; } },
    { id: 'view.navigation', title: 'View: Navigation meshes', key: 'Alt+N', enabled: inScene, run: () => { view.navigation.value = !view.navigation.value; } },
    { id: 'view.bones', title: 'View: Bones', key: 'Alt+B', enabled: inScene, run: () => { view.bones.value = !view.bones.value; } },
    { id: 'view.snap', title: 'View: Snap to grid', key: 'S', enabled: inScene, run: () => { view.snap.value = !view.snap.value; } },
    ...TOOLS.map(([name, label, key]) => ({ id: `tool.${name}`, title: `Tool: ${label}`, key, enabled: inScene, run: () => { if (name === 'bones') nextBones(); else tool.value = name; } })),
    ...BONES.map(([mode, label]) => ({ id: `bones.${mode}`, title: `Bones: ${label}`, enabled: inScene, run: () => chooseBones(mode) })),
    { id: 'node.add', title: 'Scene: Add node…', key: 'Ctrl+Shift+A', enabled: inScene, run: pickNode },
    { id: 'node.component', title: 'Scene: Add component…', enabled: hasNode, run: () => pickPart(active.peek()!) },
    { id: 'node.attach', title: 'Scene: New script for the node…', enabled: hasNode, run: () => newScript(true) },
    { id: 'node.rename', title: 'Scene: Rename node', key: 'F2', enabled: hasNode, run: () => { renaming.value = active.peek()!.id; } },
    { id: 'node.hide', title: 'Scene: Show or hide', key: 'H', enabled: hasNode, run: () => setVisible(selection.peek(), active.peek()!.def.visible === false) },
    { id: 'node.lock', title: 'Scene: Lock or unlock', key: 'L', enabled: hasNode, run: () => { stage.locked.value = selection.peek().reduce(toggled, stage.locked.peek()); } },
    { id: 'scene.bake', title: 'Scene: Bake navigation meshes', enabled: inScene, run: () => { const names = bakeMeshes(); toast(names.length === 0 ? 'info' : 'good', names.length === 0 ? 'There is no navigation mesh in this scene' : `Baked ${names.join(', ')}`); } },
    { id: 'node.prefab', title: 'Scene: Save as prefab…', enabled: hasNode, run: saveAsPrefab },
    ...([['ArrowLeft', -1, 0], ['ArrowRight', 1, 0], ['ArrowUp', 0, -1], ['ArrowDown', 0, 1]] as const).flatMap(([key, x, y]) => [
      { id: `node.${key}`, title: `Scene: Move ${key.slice(5).toLowerCase()}`, key, enabled: hasNode, run: () => nudge(x, y, false) }, { id: `node.far${key}`, title: `Scene: Move ${key.slice(5).toLowerCase()} by a meter`, key: `Shift+${key}`, enabled: hasNode, run: () => nudge(x, y, true) },
    ]),
    { id: 'play.start', title: 'Play: Start', key: 'F5', always: true, enabled: isOpen, run: () => start() },
    { id: 'play.scene', title: 'Play: Start with this scene', key: 'Ctrl+F5', always: true, enabled: () => isOpen() && scenePath.value?.endsWith('.scene') === true, run: () => start(true) },
    { id: 'play.pause', title: 'Play: Pause or go on', key: 'F6', always: true, enabled: isRunning, run: togglePause },
    { id: 'play.step', title: 'Play: One frame', key: 'F10', always: true, enabled: isRunning, run: step },
    { id: 'play.restart', title: 'Play: Restart', enabled: isRunning, run: restart },
    { id: 'play.stop', title: 'Play: Stop', key: 'Shift+F5', always: true, enabled: () => state.value !== 'stopped' || isRunning() || failure.value !== null, run: stop },
    { id: 'build.export', title: 'Build: Export…', key: 'Ctrl+Shift+E', always: true, enabled: isOpen, run: go('Export') },
    { id: 'help.shortcuts', title: 'Help: Shortcuts', key: '?', run: shortcuts },
    { id: 'help.credits', title: 'Help: Credits and licenses', run: credits },
  );
}
