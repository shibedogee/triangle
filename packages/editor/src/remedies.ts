/**
 * Finds what helps against an error: a change that solves it with one click, or else the way to where it
 * is. All changes to files that are open can be undone.
 */
import { batch } from '@preact/signals';
import { ExportError, UnreadError } from '@triangle/export';
import { SCRIPT_ENDINGS, ScriptBuildError } from '@triangle/scripts';
import { asDrawOrder, FileError, isUiType, kindOf, LoadError, NameError, Place, type ProjectFile, type Unknown } from 'triangle/files';
import { bytesOf, chooseFiles, listClip, openFile } from './files.ts';
import { PARTS, type PartName } from './parts.ts';
import { changeNode, findNode, walk } from './project/nodes.ts';
import { nameOf, type OpenProject, PROJECT_FILE } from './project/project.ts';
import { useInstead } from './project/instead.ts';
import { changeAt, helps, offsetIn, repaired, type Spot, spotAt, spotOnNode, valueAt } from './project/spots.ts';
import { chooseFile } from './scene/fields.tsx';
import { openTimeline, showAnimation } from './scene/timeline.ts';
import type { Place as ScriptPlace } from './scripts/build.ts';
import { goTo } from './scripts/goto.ts';
import { archive, type Mistake, mistakeIn, putBack, shaderMistake, shaderOf } from './shader/by-hand.ts';
import { switchGraphics } from './shader/switching.ts';
import { rendererOf } from './project/graphics.ts';
import { meant, meantFile } from './scripts/spelling.ts';
import { helping, messageOf, openScene, project, type Remedy, revealed, revealedText, scenePath, select, showSetting, SolvableError, toast, workspace } from './state.ts';

/** What is known about an error apart from what it says itself. */
export interface About {
  /** The line of a script that it comes from. */
  readonly place?: ScriptPlace | null;
  /** The node that has the problem, and the part of it. */
  readonly node?: { readonly file: string; readonly id: string; readonly part: string };
}

const escaped = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const isScript = (path: string): boolean => kindOf(path) === 'script' || SCRIPT_ENDINGS.some((ending) => path.endsWith(ending));

/** Changes something for good, says so, and offers the way back. */
function fix(open: OpenProject, label: string, done: string, change: () => void): Remedy {
  return {
    label, fixes: true,
    run: () => {
      open.history.together(change);
      const now = open.history.version.peek();
      // Scripts are built with it at once, and the running game gets them.
      const use = (): void => { open.asked.value += 1; };
      use();
      toast('good', done, undefined, { label: 'Undo', run: () => { if (open.history.version.peek() === now) open.history.undo(); use(); } });
    },
  };
}

// Going to where it is

const goToScript = (place: ScriptPlace): Remedy => ({ label: `Open ${nameOf(place.path)}:${place.line}`, run: () => goTo(place) });

/** Shows a file as text. `at` counts its letters. */
function showText(open: OpenProject, path: string, at: number): Remedy {
  const before = (open.text(path) ?? '').slice(0, at).split('\n');
  const place = { path, line: before.length, column: before.at(-1)!.length + 1 };
  return { label: `Open ${nameOf(path)}:${place.line}`, run: () => batch(() => { openFile(path); workspace.value = 'Assets'; revealedText.value = place; }) };
}

const SETTINGS: Readonly<Record<string, string>> = { display: 'Display', rendering: 'Rendering', world: 'Physics', input: 'Input actions', layers: 'Layers' };

function showSpot(open: OpenProject, { file, node, steps }: Spot): Remedy {
  const [first, second, third] = steps.map(String);
  if (node !== null) {
    return {
      label: `Show ${node.def.name}`,
      run: () => batch(() => {
        openScene(file);
        workspace.value = 'Scene';
        select([node.id]);
        revealed.value = { id: node.id, part: first ?? '' };
        if (first !== 'timeline' || second !== 'animations' || third === undefined) return;
        openTimeline();
        showAnimation(third);
      }),
    };
  }
  if (file !== PROJECT_FILE) return kindOf(file) === 'sheet' ? { label: `Open ${nameOf(file)}`, run: () => openFile(file) } : showText(open, file, offsetIn(open.text(file) ?? '', steps));
  if (first !== 'audio') return { label: 'Open the settings', run: () => showSetting(SETTINGS[first ?? ''] ?? 'General') };
  if (second === 'clips' && third !== undefined && open.has(third)) return { label: `Show ${nameOf(third)}`, run: () => openFile(third) };
  return { label: 'Open Audio', run: () => { workspace.value = 'Audio'; } };
}

// Files that are missing, or that nobody can read

const ENDINGS: Readonly<Record<string, string>> = { texture: '.png,.jpg,.jpeg,.webp,.gif,.avif,.bmp', sound: '.mp3,.wav,.ogg,.m4a,.aac,.flac,.opus,.webm', font: '.ttf,.otf,.woff,.woff2', bitmapFont: '.fnt' };

/** Puts a file of the disk in the place of one that is missing or broken. */
export function replaceFile(path: string, label = 'Choose another file…', accept = ENDINGS[kindOf(path)] ?? ''): Remedy {
  const open = project.peek()!;
  return {
    label, fixes: true,
    run: async () => {
      const [file] = await chooseFiles({ accept, multiple: false });
      if (file === undefined || project.peek() !== open) return;
      const ending = /\.\w+$/.exec(file.name)?.[0].toLowerCase() ?? '';
      const to = path.replace(/\.\w+$/, ending);
      const isOther = to !== path && open.has(to);
      const target = isOther ? path.replace(/\.\w+$/, `_new${ending}`) : to;
      await open.write(target, await bytesOf(file));
      if (target !== path) useInstead(open, path, target);
      if (kindOf(target) === 'sound') listClip(target);
      toast('good', `${nameOf(path)} is ${file.name} now`);
    },
  };
}

/** The file that was meant: one with the same name in another folder, or else with a name like it. */
const nearFile = (path: string, files: readonly string[]): string | null =>
  files.find((each) => nameOf(each).toLowerCase() === nameOf(path).toLowerCase()) ?? meantFile(path, files);

function forMissing(open: OpenProject, path: string, usedIn: readonly string[]): Remedy[] {
  const kind = kindOf(path);
  const { settings } = open;
  const file = settings.value.peek();
  const alike = open.paths.peek().filter((each) => kindOf(each) === kind && !each.endsWith('.d.ts'));
  const near = nearFile(path, alike);
  const found: Remedy[] = [];
  const isOnList = isListed(open, path);
  if (isOnList && open.usersOf(path).length === 0) {
    found.push(fix(open, 'Take it off the list', `Took ${nameOf(path)} off the list of sounds`, () => open.history.change(settings, `Remove ${nameOf(path)}`, changeAt(file, ['audio', 'clips', path], () => undefined) as ProjectFile)));
  }
  if (near !== null) found.push(fix(open, `Use ${nameOf(near)}`, `${nameOf(near)} is used for ${nameOf(path)} now`, () => useInstead(open, path, near)));
  else if (kind === 'scene' && path === file.startScene && alike[0] !== undefined) {
    const [first] = alike;
    found.push(fix(open, `Start with ${nameOf(first)}`, `The game starts with ${nameOf(first)} now`, () => open.history.change(settings, 'Change startScene', { ...file, startScene: first })));
  }
  if (kind in ENDINGS) found.push(replaceFile(path, `Choose a file for ${nameOf(path)}…`));
  if (near === null) {
    const spot = usedIn[0] === undefined ? null : spotAt(open, Place.parse(usedIn[0]));
    if (spot?.node != null) found.push(...takeOut(open, { ...spot, steps: spot.steps.slice(0, 1) }));
    else if (spot?.steps[0] === 'export') found.push(...takeOut(open, spot, true));
  }
  return found;
}

/** A shader that one of the graphics APIs doesn't take. What someone wrote in GLSL is never lost. */
function forShader(open: OpenProject, { path, line, column, api }: Mistake & { readonly path: string }): Remedy[] {
  const found: Remedy[] = [];
  const shader = shaderOf(path);
  const glsl = open.text(path);
  // Where only an export or a test wants WebGPU, the project is fine as it is.
  const isNeeded = api === 'webgl2' || rendererOf(open.settings.value.peek()) !== 'webgl2';
  if (glsl !== null && isNeeded && (shader !== path || (api === 'webgpu' && path.endsWith('.glsl')))) {
    const done = shader === path ? `${nameOf(path)} draws the picture as it is now` : `${nameOf(shader)} uses the GLSL that is made from its WGSL now`;
    found.push({
      label: shader === path ? 'Draw without the effect' : 'Use the generated GLSL', fixes: true,
      run: async () => {
        const to = await archive(open, path);
        toast('good', done, `What was written is in ${nameOf(to)}.`, { label: 'Undo', run: () => putBack(open, to) });
      },
    });
  }
  if (glsl !== null && isNeeded && api === 'webgpu' && mistakeIn(path, glsl, ['webgl2']) === null) found.push({ label: 'Switch to WebGL2 only', fixes: true, run: async () => { await switchGraphics(open, 'webgl2'); } });
  if (open.has(path)) found.push(line > 0 ? goToScript({ path, line, column }) : { label: `Open ${nameOf(path)}`, run: () => openFile(path) });
  return found;
}

// Names that nothing has

/** The changes to a file that solve a wrong name in it. */
function inData(open: OpenProject, spot: Spot, unknown: Unknown): Remedy[] {
  const { kind, name, known } = unknown;
  const { steps, whole } = spot;
  const last = steps.at(-1);
  if (kind === 'key' || kind === 'field') {
    const [holder, key] = kind === 'key' ? [steps, name] : [steps.slice(0, -1), String(last)];
    const value = valueAt(whole, holder);
    if (typeof value !== 'object' || value === null || !(key in value)) return [];
    const near = meant(key, known.filter((each) => !(each in value)));
    const renamed = (each: unknown): unknown => changeAt(each, holder, (object) => Object.fromEntries(Object.entries(object as object).map(([own, item]) => [own === key ? near! : own, item])));
    if (near !== null && (kind === 'field' || helps(open, spot, renamed))) return [fix(open, `Change it to “${near}”`, `Changed “${key}” to “${near}”`, () => spot.change(`Change ${key} to ${near}`, renamed))];
    return takeOut(open, { ...spot, steps: [...holder, key] }, true);
  }
  const names = kind !== 'node' ? known : spot.node === null ? [] : [...walk(open.scene(spot.file).value.peek().nodes)].filter(({ node: { id, def } }) => id !== spot.node!.id && (steps[0] !== 'follower' || def.path !== undefined || def.prefab !== undefined) && (steps[0] !== 'body' || def.body !== undefined || def.tilemap !== undefined || def.prefab !== undefined)).map(({ node }) => node.def.name);
  const near = kind === 'file' ? null : meant(name, names);
  const instead = (to: string) => (each: unknown): unknown => changeAt(each, steps, (value) => withName(withName(value, name, to), `camera:${name}`, `camera:${to}`));
  const choices = kind === 'file' ? known.slice(0, 2) : near === null ? [] : [near];
  const found = choices.filter((to) => instead(to)(whole) !== whole).map((to) => fix(open, kind === 'file' ? `Use ${to}` : `Change it to “${to}”`, `Changed “${name}” to “${to}”`, () => spot.change(`Change ${name} to ${to}`, instead(to))));
  return [...found, ...additions(open, unknown), ...(found.length > 0 ? [] : takeOut(open, spot))];
}

function withName(value: unknown, from: string, to: string): unknown {
  if (value === from) return to;
  if (Array.isArray(value)) return value.includes(from) ? value.map((each: unknown) => (each === from ? to : each)) : value;
  if (typeof value !== 'object' || value === null) return value;
  let result = value;
  for (const [key, each] of Object.entries(value)) if (key !== 'name') result = changeAt(result, [key], () => withName(each, from, to)) as object;
  return result;
}

/** Takes something out that isn't needed, if the file is fine without it. A `leaf` goes whatever it is. */
function takeOut(open: OpenProject, spot: Spot, leaf = false): Remedy[] {
  const { steps, whole, node } = spot;
  const last = steps.at(-1);
  const value = valueAt(whole, steps);
  if (typeof last !== 'string' || value === undefined) return [];
  if (!leaf && steps.length > 1 && typeof value === 'object' && value !== null && !Array.isArray(value)) return [];
  const without = (each: unknown): unknown => changeAt(each, steps, () => undefined);
  if (!helps(open, spot, without)) return [];
  const label = steps.length === 1 && node !== null ? (PARTS[last as PartName]?.label ?? last) : last;
  return [fix(open, `Take “${label}” out`, `Took “${label}” out${node === null ? '' : ` of ${node.def.name}`}`, () => spot.change(`Remove ${label}`, without))];
}

/** Whether games can play a sound, from their next start on. */
const isListed = (open: OpenProject, sound: string): boolean => open.settings.value.peek().audio?.clips?.[sound] !== undefined;

/** The sound that was meant, of those that games can play before the others. */
function nearSound(open: OpenProject, name: string): string | null {
  const sounds = open.filesOfKind('sound');
  return nearFile(name, [...sounds.filter((each) => isListed(open, each)), ...sounds.filter((each) => !isListed(open, each))]);
}

/** Adds to the project what a script or a node asks for. */
function additions(open: OpenProject, { kind, name, file: owner }: Unknown, line = ''): Remedy[] {
  const { settings, history } = open;
  const file = settings.value.peek();
  switch (kind) {
    case 'layer': {
      const layers = file.layers ?? [];
      return [fix(open, `Add the layer “${name}”`, `The project has the layer “${name}” now`, () => history.change(settings, 'Add layer', { ...file, layers: [...layers, { name, z: asDrawOrder(Math.max(0, ...layers.map(({ z }) => z)) + 10) }] }))];
    }
    case 'bus': return [fix(open, `Add the bus “${name}”`, `The mixer has the bus “${name}” now`, () => history.change(settings, 'Add bus', { ...file, audio: { ...file.audio, buses: { ...file.audio?.buses, [name]: {} } } }))];
    case 'action': return [{
      label: `Add “${name}” and choose its key`, fixes: true,
      run: () => {
        const action = /\baxis|\bvector/.test(line) ? { kind: 'axis' as const, negative: [], positive: [] } : { kind: 'button' as const, bindings: [] };
        history.change(settings, 'Add action', { ...file, input: { ...file.input, actions: { ...file.input?.actions, [name]: action } } });
        showSetting('Input actions');
      },
    }];
    case 'sound': return !open.has(name) || isListed(open, name) ? [] : [fix(open, `Add ${nameOf(name)} to the sounds`, `Games can play ${nameOf(name)} now`, () => listClip(name))];
    // Only someone who hears the sound can say where it is.
    case 'region': return owner === undefined || !open.has(owner) ? [] : [{ label: `Mark “${name}” in ${nameOf(owner)}`, run: () => openFile(owner) }];
    default: return [];
  }
}

/** Gives a node the part that a script asks it for. */
function addPart(open: OpenProject, name: string, node: string): Remedy[] {
  const info = PARTS[name as PartName] as (typeof PARTS)[PartName] | undefined;
  if (info === undefined) return [];
  const paths = open.filesOfKind('scene', 'prefab');
  for (const path of [...paths.filter((each) => each === scenePath.peek()), ...paths.filter((each) => each !== scenePath.peek())]) {
    let found;
    try { found = [...walk(open.scene(path).value.peek().nodes)].find(({ node: { def } }) => def.name === node && !isUiType(def.type)); } catch { continue; }
    if (found === undefined) continue;
    const { id } = found.node;
    const add = (file?: string): void => {
      const doc = open.scene(path);
      const model = doc.value.peek();
      fix(open, '', `${node} has the part “${info.label}” now`, () => open.history.change(doc, `Add ${info.label}`, { ...model, nodes: changeNode(model.nodes, id, (each) => ({ ...each, def: { ...each.def, [name]: info.create(file) } })) })).run();
    };
    return [{ label: `Add “${info.label}” to ${node}`, fixes: true, run: () => (info.needs === undefined ? add() : chooseFile(info.label, info.needs, add)) }];
  }
  return [];
}

/** Changes a wrong name in the code of a script. */
function inScript(open: OpenProject, place: ScriptPlace, unknown: Unknown): Remedy[] {
  const { kind, name, known, node } = unknown;
  if (kind === 'part') return node === undefined ? [] : addPart(open, name, node);
  // It has the right name, and is only not on the list.
  if (kind === 'sound' && open.has(name)) return additions(open, unknown);
  const text = open.text(place.path) ?? '';
  const lines = text.split('\n');
  const line = lines[place.line - 1] ?? '';
  const near = kind === 'file' ? (known[0] ?? null) : kind === 'sound' ? nearSound(open, name) : meant(name, known);
  const more = additions(open, unknown, line);
  if (near === null) return more;
  const before = lines.slice(0, place.line - 1).join('\n').length + (place.line > 1 ? 1 : 0);
  const word = escaped(name);
  const pattern = new RegExp(kind === 'setting' ? `\\b${word}\\b` : `(?<=["'\`])(?:camera:)?${word}(?=["'\`])`, 'g');
  const all = [...text.matchAll(pattern)];
  // The name can also be in a variable, which is only clear if there is one.
  const match = all.find(({ index }) => index >= before && index <= before + line.length) ?? (all.length === 1 ? all[0] : undefined);
  if (match === undefined) return more;
  const from = match.index + match[0].length - name.length;
  return [fix(open, `Change it to “${near}”`, `Changed “${name}” to “${near}” in ${nameOf(place.path)}`, () => {
    open.history.change(open.textDoc(place.path), `Change ${name} to ${near}`, text.slice(0, from) + near + text.slice(from + name.length));
    if (kind === 'sound') listClip(near);
  }), ...more];
}

/** Makes the class of a script be for another kind of node. */
export function changeBase(open: OpenProject, path: string, from: string, to: string): Remedy | null {
  const text = open.text(path);
  const match = text === null ? null : /\bclass\b[^{\n]*?\bextends\s+(\w+)/.exec(text);
  if (match === null || match[1] !== from) return null;
  const end = match.index + match[0].length;
  return fix(open, `Change the script to “extends ${to}”`, `${nameOf(path)} is for a ${to} now`, () => open.history.change(open.textDoc(path), `Extend ${to}`, text!.slice(0, end - from.length) + to + text!.slice(end)));
}

/** A script that has a class but doesn't export it. */
function exportClass(open: OpenProject, path: string): Remedy[] {
  const text = open.text(path) ?? '';
  if (path.endsWith('.dart') || /\bexport\s+default\b/.test(text)) return [];
  const match = /^(?:export\s+)?(?=class\s+[\w$]+)/m.exec(text);
  return match === null ? [] : [fix(open, 'Add “export default” to its class', `${nameOf(path)} exports its class now`, () => open.history.change(open.textDoc(path), 'Export the class', `${text.slice(0, match.index)}export default ${text.slice(match.index + match[0].length)}`))];
}

// All together

/** An error with those behind it, for each of the errors that came together. */
function branches(error: unknown): Error[][] {
  const chain: Error[] = [];
  for (let each = error; each instanceof Error && !chain.includes(each); each = each.cause) {
    if (each instanceof AggregateError && each.errors.length > 0) return each.errors.flatMap(branches).map((branch) => [...chain, ...branch]);
    chain.push(each);
  }
  return chain.length === 0 ? [] : [chain];
}

function solve(open: OpenProject | null, chain: readonly Error[], { place, node }: About): Remedy[] {
  const known = chain.find((each) => each instanceof SolvableError);
  // All that it names is meant to be offered.
  if (known !== undefined) return known.remedies.map((each) => ({ ...each, fixes: true }));
  if (open === null) return [];
  const built = chain.find((each) => each instanceof ScriptBuildError)?.problems.find(({ path }) => path !== '');
  if (built !== undefined) return [goToScript(built)];

  const shader = shaderMistake(chain);
  if (shader !== null) return forShader(open, shader);

  const found: Remedy[] = [];
  const loads = chain.filter((each) => each instanceof LoadError);
  const usedIn = loads.flatMap((each) => each.usedIn);
  const load = loads.at(-1);
  const bad = chain.findLast((each) => each instanceof FileError && each.place !== null) as FileError | undefined;
  const unknown = chain.flatMap((each) => (each instanceof NameError || each instanceof FileError) && each.unknown !== null ? [each.unknown] : []).at(-1);

  let spot = bad?.place == null ? null : spotAt(open, bad.place);
  if (spot === null && node !== undefined) {
    const own = findNode(open.scene(node.file).value.peek().nodes, node.id);
    // What is wrong further inside of an instance is in its prefab.
    const isInside = own?.def.prefab !== undefined && (bad?.place == null ? !(node.part in own.def) : bad.place.file !== own.def.name || valueAt(own.def, [/^\w*/.exec(bad.place.path)![0]]) === undefined);
    if (!isInside) spot = spotOnNode(open, node.file, node.id, bad?.place?.path ?? (own !== null && node.part in own.def ? node.part : ''));
    else if (node.part === 'layer' || node.part === 'prefab') spot = spotOnNode(open, node.file, node.id, node.part);
    else found.push({ label: `Open ${nameOf(own.def.prefab!)}`, run: () => openFile(own.def.prefab!) });
  }

  const unread = chain.find((each) => each instanceof UnreadError);
  if (unread !== undefined) return [replaceFile(unread.path, `Choose another ${kindOf(unread.path) === 'font' ? 'font' : 'file'}…`, unread.endings.join(','))];
  if (load?.isMissing && !load.path.endsWith('.glsl')) found.push(...forMissing(open, load.path, usedIn));
  else if (load !== undefined && kindOf(load.path) in ENDINGS && open.has(load.path) && unknown === undefined) found.push(replaceFile(load.path));
  if (load !== undefined && !load.isMissing && isScript(load.path)) found.push(...exportClass(open, load.path));
  if (unknown !== undefined) {
    if (unknown.kind === 'class') {
      const script = spot?.node?.def.script?.file;
      const change = script === undefined ? null : changeBase(open, script, unknown.name, unknown.known[0]!);
      if (change !== null) found.push(change);
    } else if (spot !== null) found.push(...inData(open, spot, unknown));
    else if (place != null) found.push(...inScript(open, place, unknown));
    else if (unknown.kind === 'sound') found.push(...additions(open, unknown));
  } else if (spot !== null && bad !== undefined && bad.cause === undefined && load?.isMissing !== true) found.push(...takeOut(open, spot));

  // Where it is, from the most exact place on.
  if (place != null) found.push(goToScript(place));
  if (spot !== null) found.push(showSpot(open, spot));
  else if (bad?.place != null && open.has(bad.place.file)) {
    const { file } = bad.place;
    const text = open.text(file) ?? '';
    const next = repaired(text);
    if (next !== null) found.push({ label: 'Repair it', fixes: true, run: async () => { await open.write(file, next); toast('good', `Repaired ${nameOf(file)}`, 'Comments, and commas after the last item, are no part of JSON.'); } });
    found.push(isScript(file) || kindOf(file) === 'shader' ? { label: `Open ${nameOf(file)}`, run: () => openFile(file) } : showText(open, file, placeInJson(text, chain)));
  }
  for (const each of usedIn) {
    const at = spotAt(open, Place.parse(each));
    if (at !== null) found.push(showSpot(open, at));
    else if (open.has(Place.parse(each).file)) found.push({ label: `Open ${nameOf(Place.parse(each).file)}`, run: () => openFile(Place.parse(each).file) });
  }
  if (load !== undefined && open.has(load.path)) found.push({ label: `Open ${nameOf(load.path)}`, run: () => openFile(load.path) });
  const script = chain[0]?.name === 'ScriptError' ? (chain[0] as Error & { readonly script?: string | null }).script : null;
  if (script != null && open.has(script)) found.push({ label: `Open ${nameOf(script)}`, run: () => openFile(script) });
  return found;
}

/** Browsers say in different words where JSON has a mistake, and some don't say it at all. */
export function placeInJson(text: string, chain: readonly Error[]): number {
  for (const { message } of chain) {
    const [, line, column] = /line (\d+) column (\d+)/.exec(message) ?? [];
    if (line !== undefined) return text.split('\n').slice(0, Number(line) - 1).join('\n').length + (Number(line) > 1 ? 1 : 0) + Number(column) - 1;
    const [, position] = /position (\d+)/.exec(message) ?? [];
    if (position !== undefined) return Number(position);
  }
  return 0;
}

function find(error: unknown, about: About): readonly Remedy[] {
  const chains = branches(error);
  const all = (chains.length === 0 ? [[]] : chains).flatMap((chain) => solve(project.peek(), chain, about));
  const once = all.filter(({ label }, index) => all.findIndex((each) => each.label === label) === index);
  return [...once.filter(({ fixes }) => fixes).slice(0, 3), ...once.filter(({ fixes }) => !fixes).slice(0, 1)];
}

/** What helps against an error, the best first: at most three changes that solve it, and one way to where it is. */
export function remediesOf(error: unknown, about: About = {}): readonly Remedy[] {
  const open = project.peek();
  return find(error, about).map((each) => ({
    ...each,
    // Messages stay for a while, so it is found anew for how the files are by then.
    run: () => {
      const now = project.peek() === open ? find(error, about).find(({ label }) => label === each.label) : undefined;
      return now === undefined ? toast('info', 'This has changed since then') : now.run();
    },
  }));
}

/** One of the problems that an error tells of. */
export interface Trouble {
  readonly message: string;
  readonly error: unknown;
  readonly about: About;
}

/** The problems of an error one by one, since each needs help of its own. */
export function troublesOf(error: unknown, about: About = {}): readonly Trouble[] {
  if (error instanceof ExportError) return error.problems.map(({ message, error: reason = null, place = null }) => ({ message, error: reason, about: { place } }));
  if (error instanceof ScriptBuildError) return error.problems.map((each) => ({ message: each.message, error: null, about: { place: each.path === '' ? null : each } }));
  if (error instanceof AggregateError && error.errors.length > 0) return error.errors.flatMap((each) => troublesOf(each, about));
  return [{ message: messageOf(error), error, about }];
}

helping.remediesOf = remediesOf;
