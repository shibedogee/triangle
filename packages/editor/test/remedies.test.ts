import { afterEach, describe, expect, test, vi } from 'vitest';
import { kindOf, LoadError, NameError, Place, readFile, readProject } from 'triangle/files';
import { formatJson } from '../src/project/format.ts';
import { mended } from '../src/project/mend.ts';
import { encode, OpenProject, PROJECT_FILE } from '../src/project/project.ts';
import { offsetIn, repaired, stepsOf } from '../src/project/spots.ts';
import type { Bytes, FileStore } from '../src/project/store.ts';
import { type About, remediesOf, troublesOf } from '../src/remedies.ts';
import { untangled } from '../src/scene/fit.ts';
import { shaderFile } from '../src/shader/by-hand.ts';
import { chosenFile, openArchive, openShader, project, revealed, revealedSetting, scenePath, selection, SolvableError, toast, toasts, workspace } from '../src/state.ts';

const PROJECT = { format: 1, name: 'Test', startScene: 'scenes/a.scene', layers: [{ name: 'Front', z: 10 }], input: { actions: { jump: { kind: 'button', bindings: [] } } } };
const sceneWith = (...nodes: object[]): string => formatJson({ format: 1, name: 'A', nodes });

async function open(files: Readonly<Record<string, string>>, settings: object = PROJECT): Promise<OpenProject> {
  const kept = new Map<string, Bytes>(Object.entries({ [PROJECT_FILE]: formatJson(settings), 'scenes/a.scene': sceneWith(), ...files }).map(([path, text]) => [path, encode(text)]));
  const store: FileStore = {
    readAll: async () => new Map(kept), read: async (path) => kept.get(path) ?? null,
    writeAll: async (some) => some.forEach((data, path) => void kept.set(path, data)), remove: async (path) => void kept.delete(path),
  };
  project.value = await OpenProject.open({ id: 'x', name: 'Test', kind: 'browser', opened: 0, renderer: 'auto' }, store);
  scenePath.value = 'scenes/a.scene';
  return project.value;
}
afterEach(() => { project.value = null; toasts.value = []; });

function errorOf(run: () => unknown): Error {
  try { run(); } catch (error) { return error as Error; }
  throw new Error('There was no error');
}
const reading = (path: string): Error => errorOf(() => readFile(path, kindOf(path) as 'scene', project.peek()!.text(path)!));
const labels = (error: unknown, about?: About): string[] => remediesOf(error, about).map(({ label }) => label);
const press = async (error: unknown, label: string, about?: About): Promise<void> => {
  const found = remediesOf(error, about).find((each) => each.label === label);
  expect(labels(error, about)).toContain(label);
  await found!.run();
};
const nodesOf = (path = 'scenes/a.scene'): any[] => JSON.parse(project.peek()!.text(path)!).nodes;

test('only what is done goes away by itself, what is left to do stays', () => {
  vi.useFakeTimers();
  try {
    for (const kind of ['good', 'info', 'warn', 'bad'] as const) toast(kind, kind, undefined, { label: 'Go on', run: () => {} });
    vi.advanceTimersByTime(60_000);
    expect(toasts.peek().map(({ kind }) => kind)).toEqual(['bad', 'warn']);
  } finally {
    vi.useRealTimers();
  }
});

describe('places in files', () => {
  const value = { audio: { clips: { 'sounds/a.b.wav': { bpm: 3 } } }, nodes: [{ name: 'x' }, { name: 'y', tags: ['a', '"]'] }] };
  test('have their steps, with keys that have dots', () => {
    expect(stepsOf(value, 'audio.clips.sounds/a.b.wav.bpm')).toEqual(['audio', 'clips', 'sounds/a.b.wav', 'bpm']);
    expect(stepsOf(value, 'nodes[1].tags[0]')).toEqual(['nodes', 1, 'tags', 0]);
  });
  test('are found in the text', () => {
    for (const text of [JSON.stringify(value), JSON.stringify(value, null, 2)]) {
      expect(text.slice(offsetIn(text, ['nodes', 1, 'tags', 1]))).toMatch(/^"\\"\]"/);
      expect(text.slice(offsetIn(text, ['audio', 'clips', 'sounds/a.b.wav', 'bpm']))).toMatch(/^"bpm"/);
      // What isn't there is shown where it would be.
      expect(text.slice(offsetIn(text, ['nodes', 0, 'position']))).toMatch(/^\{\s*"name":\s*"x"/);
    }
  });
});

test('a script that names a node that is not there gets the one that was meant, or none', async () => {
  const at = new Place('scenes/a.scene', 'nodes[1].script.props.target');
  const wrong = (name: string): Error => errorOf(() => at.fail(`names the node "${name}", which isn't in the scene`, undefined, { kind: 'node', name, known: [] }));
  const guard = (target: string): object => ({ name: 'Guard', script: { file: 'guard.ts', props: { target, speed: 2 } } });
  await open({ 'scenes/a.scene': sceneWith({ name: 'Door' }, guard('Dor')) });
  await press(wrong('Dor'), 'Change it to “Door”');
  expect(nodesOf()[1].script.props).toEqual({ target: 'Door', speed: 2 });
  await open({ 'scenes/a.scene': sceneWith({ name: 'Door' }, guard('Window')) });
  await press(wrong('Window'), 'Take “target” out');
  expect(nodesOf()[1].script.props).toEqual({ speed: 2 });
});

test('a color of a script that is none can be taken out', async () => {
  const wrong = errorOf(() => new Place('scenes/a.scene', 'nodes[0].script.props.color').fail('must be a color such as "#FF8800"'));
  await open({ 'scenes/a.scene': sceneWith({ name: 'Lamp', script: { file: 'lamp.ts', props: { color: 'white', speed: 2 } } }) });
  await press(wrong, 'Take “color” out');
  expect(nodesOf()[0].script.props).toEqual({ speed: 2 });
});

test('JSON with comments and commas too many is repaired, and texts stay as they are', () => {
  expect(JSON.parse(repaired('{ // one\n "a": "http://x, ]", /* two */ "b": [1, 2,], }')!)).toEqual({ a: 'http://x, ]', b: [1, 2] });
  expect(repaired('{ "a": 1 }')).toBeNull();
  expect(repaired('{ "a": ')).toBeNull();
});

describe('mistakes in a scene', () => {
  test('a key with a wrong letter gets its right name, and undo brings the old one back', async () => {
    const own = await open({ 'scenes/a.scene': sceneWith({ name: 'Hero', position: [1, 2], sprite: { textur: 'a.png' } }), 'a.png': '' });
    const error = reading('scenes/a.scene');
    expect(labels(error)).toEqual(['Change it to “texture”', 'Show Hero']);
    await press(error, 'Change it to “texture”');
    expect(nodesOf()[0].sprite).toEqual({ texture: 'a.png' });
    const [said] = toasts.peek();
    expect([said!.kind, said!.title]).toEqual(['good', 'Changed “textur” to “texture”']);
    await said!.actions[0]!.run();
    expect(nodesOf()[0].sprite).toEqual({ textur: 'a.png' });
    expect(own.history.canUndo).toBe(false);
  });

  test('a key that means nothing is taken out', async () => {
    await open({ 'scenes/a.scene': sceneWith({ name: 'Hero', wings: 2 }) });
    await press(reading('scenes/a.scene'), 'Take “wings” out');
    expect(nodesOf()).toEqual([{ name: 'Hero' }]);
  });

  test('a value that can’t be is taken out, or else its node is shown', async () => {
    await open({ 'scenes/a.scene': sceneWith({ name: 'Group', children: [{ name: 'Hero', opacity: 'much' }] }) });
    const error = reading('scenes/a.scene');
    expect(labels(error)).toEqual(['Take “opacity” out', 'Show Hero']);
    await press(error, 'Show Hero');
    expect(selection.peek()).toHaveLength(1);
    expect(revealed.peek()?.part).toBe('opacity');
    await press(error, 'Take “opacity” out');
    expect(nodesOf()[0].children).toEqual([{ name: 'Hero' }]);
  });

  test('in a prefab they are solved there', async () => {
    await open({ 'coin.prefab': formatJson({ format: 1, name: 'Coin', node: { name: 'Coin', visibl: true } }) });
    await press(reading('coin.prefab'), 'Change it to “visible”');
    expect(JSON.parse(project.peek()!.text('coin.prefab')!).node).toEqual({ name: 'Coin', visible: true });
  });

  test('a file that is no JSON is repaired, or shown at its line', async () => {
    await open({ 'scenes/a.scene': '{ "format": 1, "name": "A", "nodes": [], }', 'scenes/b.scene': '{ "format": 1,\n "name": "A"\n "nodes": [] }' });
    expect(labels(reading('scenes/b.scene'))).toEqual([expect.stringMatching(/^Open b\.scene:[23]$/)]);
    await press(reading('scenes/a.scene'), 'Repair it');
    expect(nodesOf()).toEqual([]);
  });
});

describe('names that nothing has', () => {
  test('a layer is meant, or it is added', async () => {
    const own = await open({ 'scenes/a.scene': sceneWith({ name: 'Hero', layer: 'Frnt' }) });
    const { id } = own.scene('scenes/a.scene').value.peek().nodes[0]!;
    const error = new NameError('There is no layer "Frnt"', 'layer', 'Frnt', ['Front']);
    const about = { node: { file: 'scenes/a.scene', id, part: 'layer' } };
    expect(labels(error, about)).toEqual(['Change it to “Front”', 'Add the layer “Frnt”', 'Show Hero']);
    await press(error, 'Add the layer “Frnt”', about);
    expect(own.settings.value.peek().layers).toEqual([{ name: 'Front', z: 10 }, { name: 'Frnt', z: 20 }]);
    await press(error, 'Change it to “Front”', about);
    expect(nodesOf()[0].layer).toBe('Front');
  });

  test('in a script, only the name on its line changes', async () => {
    const own = await open({ 'hero.ts': "export default class Hero extends Node2D {\n  // 'jmp' is wrong\n  onUpdate() { if (Input.pressed('jmp')) this.go('jmp'); }\n}\n" });
    const error = new NameError('There is no action "jmp"', 'action', 'jmp', ['jump']);
    const place = { path: 'hero.ts', line: 3, column: 20 };
    expect(labels(error, { place })).toEqual(['Change it to “jump”', 'Add “jmp” and choose its key', 'Open hero.ts:3']);
    await press(error, 'Change it to “jump”', { place });
    expect(own.text('hero.ts')).toContain("'jmp' is wrong\n  onUpdate() { if (Input.pressed('jump')) this.go('jmp'); }");
  });

  test('an action that is nothing like the others is added, and its keys are shown', async () => {
    const own = await open({ 'hero.ts': "Input.axis('fly')" });
    await press(new NameError('…', 'action', 'fly', ['jump']), 'Add “fly” and choose its key', { place: { path: 'hero.ts', line: 1, column: 1 } });
    expect(own.settings.value.peek().input!.actions!.fly).toEqual({ kind: 'axis', negative: [], positive: [] });
    expect([workspace.peek(), revealedSetting.peek()]).toEqual(['Settings', 'Input actions']);
  });

  test('a region that a sound lacks is marked by hand, and nearly the right one takes its place', async () => {
    const own = await open({ 'song.ogg': '', 'hero.ts': "Audio.play('song.ogg', { region: 'Chrous' })" });
    const place = { path: 'hero.ts', line: 1, column: 1 };
    const error = new NameError('…', 'region', 'Chrous', ['Chorus'], { file: 'song.ogg' });
    expect(labels(error, { place })).toEqual(['Change it to “Chorus”', 'Mark “Chrous” in song.ogg']);
    await press(error, 'Mark “Chrous” in song.ogg', { place });
    expect([workspace.peek(), chosenFile.peek()]).toEqual(['Audio', 'song.ogg']);
    await press(error, 'Change it to “Chorus”', { place });
    expect(own.text('hero.ts')).toContain("'Chorus'");
  });

  test('a sound that is in another folder takes the place of the wrong path, also from a constant', async () => {
    const clips = { 'sounds/song.flac': {}, 'sounds/music/sing.flac': {} };
    const own = await open({ 'sounds/song.flac': '', 'sounds/music/sing.flac': '', 'hero.ts': "const SONG = 'sounds/music/song.flac';\n\nAudio.playMusic(SONG);\n" }, { ...PROJECT, audio: { clips } });
    const place = { path: 'hero.ts', line: 3, column: 1 };
    const error = new NameError('…', 'sound', 'sounds/music/song.flac', Object.keys(clips));
    expect(labels(error, { place })).toEqual(['Change it to “sounds/song.flac”', 'Open hero.ts:3']);
    await press(error, 'Change it to “sounds/song.flac”', { place });
    expect(own.text('hero.ts')).toBe("const SONG = 'sounds/song.flac';\n\nAudio.playMusic(SONG);\n");
  });

  test('a sound that isn’t on the list of the project gets there, by its own path or by one that was meant for it', async () => {
    const own = await open({ 'sounds/ping.wav': '', 'hero.ts': "Audio.play('sounds/ping.wav')", 'door.ts': "Audio.play('sounds/pnig.wav')" });
    const clips = (): string[] => Object.keys(own.settings.value.peek().audio?.clips ?? {});
    const place = { path: 'door.ts', line: 1, column: 1 };
    await press(new NameError('…', 'sound', 'sounds/pnig.wav', []), 'Change it to “sounds/ping.wav”', { place });
    expect([own.text('door.ts'), clips()]).toEqual(["Audio.play('sounds/ping.wav')", ['sounds/ping.wav']]);
    own.history.undo();
    expect([own.text('door.ts'), clips()]).toEqual(["Audio.play('sounds/pnig.wav')", []]);
    const unlisted = new NameError('…', 'sound', 'sounds/ping.wav', []);
    await press(unlisted, 'Add ping.wav to the sounds', { place: { path: 'hero.ts', line: 1, column: 1 } });
    expect(clips()).toEqual(['sounds/ping.wav']);
    // It is there now, and the next start of the game has it.
    expect(labels(unlisted, { place: { path: 'hero.ts', line: 1, column: 1 } })).toEqual(['Open hero.ts:1']);
  });

  test('a node gets the part that its script asks for', async () => {
    await open({ 'hero.ts': '', 'scenes/a.scene': sceneWith({ name: 'Hero' }) });
    await press(new NameError('…', 'part', 'body', [], { node: 'Hero' }), 'Add “Physics body” to Hero', { place: { path: 'hero.ts', line: 1, column: 1 } });
    expect(nodesOf()[0].body).toBeDefined();
  });

  test('a script gets the class of its node', async () => {
    const own = await open({ 'hero.js': 'export default class Hero extends Node2D {}', 'scenes/a.scene': sceneWith({ name: 'Hero', type: 'Button', script: { file: 'hero.js' } }) });
    const { id } = own.scene('scenes/a.scene').value.peek().nodes[0]!;
    await press(new NameError('…', 'class', 'Node2D', ['Button']), 'Change the script to “extends Button”', { node: { file: 'scenes/a.scene', id, part: 'script' } });
    expect(own.text('hero.js')).toBe('export default class Hero extends Button {}');
  });
});

describe('files that are missing', () => {
  const missing = (path: string, ...usedIn: string[]): LoadError => new LoadError(path, `${path} is missing`, { isMissing: true, usedIn });

  test('one with nearly the same name takes its place wherever it is named', async () => {
    const own = await open({ 'art/hero.png': '', 'scenes/a.scene': sceneWith({ name: 'Hero', sprite: { texture: 'art/heros.png' } }), 'hero.ts': "Assets.texture('art/heros.png')" });
    const error = missing('art/heros.png', 'scenes/a.scene: nodes[0].sprite.texture');
    expect(labels(error)).toEqual(['Use hero.png', 'Choose a file for heros.png…', 'Show Hero']);
    await press(error, 'Use hero.png');
    expect(nodesOf()[0].sprite.texture).toBe('art/hero.png');
    expect(own.text('hero.ts')).toBe("Assets.texture('art/hero.png')");
  });

  test('the game starts with a scene that is there', async () => {
    const own = await open({}, { ...PROJECT, startScene: 'scenes/gone_with_the_wind.scene' });
    await press(missing('scenes/gone_with_the_wind.scene'), 'Start with a.scene');
    expect(own.settings.value.peek().startScene).toBe('scenes/a.scene');
  });

  test('several at once are told and helped one by one', async () => {
    await open({ 'scenes/a.scene': sceneWith({ name: 'One', sprite: { texture: 'x.png' } }, { name: 'Two', audio: { clip: 'y.wav' } }) });
    const all = new AggregateError([missing('x.png', 'scenes/a.scene: nodes[0].sprite.texture'), missing('y.wav', 'scenes/a.scene: nodes[1].audio.clip')], '2 files');
    const [one, two] = troublesOf(all);
    expect(labels(one!.error, one!.about).at(-1)).toBe('Show One');
    expect(labels(two!.error, two!.about).at(-1)).toBe('Show Two');
  });
});

test('a script that doesn’t export its class does so with one click', async () => {
  const own = await open({ 'a.ts': '/** A hero. */\nclass Hero extends Node2D {}\n', 'b.coffee': 'export class Hero extends Node2D' });
  await press(new LoadError('a.ts', '…'), 'Add “export default” to its class');
  await press(new LoadError('b.coffee', '…'), 'Add “export default” to its class');
  expect([own.text('a.ts'), own.text('b.coffee')]).toEqual(['/** A hero. */\nexport default class Hero extends Node2D {}\n', 'export default class Hero extends Node2D']);
});

test('what helps is found anew when it is pressed, so nothing newer is lost', async () => {
  const own = await open({ 'scenes/a.scene': sceneWith({ name: 'Hero', layer: 'Frnt' }) });
  const { id } = own.scene('scenes/a.scene').value.peek().nodes[0]!;
  const add = remediesOf(new NameError('…', 'layer', 'Frnt', ['Front']), { node: { file: 'scenes/a.scene', id, part: 'layer' } })[1]!;
  own.history.change(own.settings, 'Rename', { ...own.settings.value.peek(), name: 'Newer' });
  add.run();
  expect(own.settings.value.peek().name).toBe('Newer');
  expect(own.settings.value.peek().layers).toHaveLength(2);
});

test('an error that knows what helps is asked first', () => {
  const way = { label: 'Do it', run: () => {} };
  expect(labels(new Error('Outside', { cause: new SolvableError('Inside', way) }))).toEqual(['Do it']);
  expect(remediesOf(new Error('Nobody knows'))).toEqual([]);
});

describe('a project file that can’t be opened', () => {
  const better = (value: object | string): any => { const text = mended(typeof value === 'string' ? value : formatJson(value), 'Folder', 'scenes/b.scene'); if (text !== null) readProject(JSON.parse(text), PROJECT_FILE); return text === null ? null : JSON.parse(text); };
  test('loses only what is wrong in it', () => {
    expect(better({ ...PROJECT, display: { widht: 640, height: 'tall', background: '#000000' }, wings: 1 })).toEqual({ ...PROJECT, display: { width: 640, background: '#000000' } });
    expect(better({ format: 1, layers: [{ name: 'A', z: 'x' }, { name: 'B', z: 1 }] })).toMatchObject({ name: 'Folder', startScene: 'scenes/b.scene' });
    expect(better(`{ "format": 1, "name": "A", "startScene": "a.scene", }`)).toEqual({ format: 1, name: 'A', startScene: 'a.scene' });
  });
  test('stays as it is when it is from a newer version, or no JSON at all', () => {
    expect(better({ ...PROJECT, format: 99 })).toBeNull();
    expect(better('hello')).toBeNull();
  });
});

test('a line that crosses itself is untangled', () => {
  expect(untangled([[0, 0], [1, 1], [1, 0], [0, 1]])).toEqual([[0, 0], [1, 0], [1, 1], [0, 1]]);
  const square = [[0, 0], [1, 0], [1, 1], [0, 1]] as const;
  expect(untangled(square)).toBe(square);
});

describe('GLSL by hand that a graphics API doesn’t take', () => {
  const WGSL = 'fn apply(color: vec4f, uv: vec2f) -> vec4f { return color; }\n';
  const ONLY_GL = 'uniform sampler2D ramp;\nvec4 twice(sampler2D from, vec2 uv) {\n  return texture(from, uv) * 2.0;\n}\nvec4 apply(vec4 color, vec2 uv) {\n  return twice(ramp, uv);\n}\n';
  const failure = async (path: string): Promise<Error> => {
    const now = project.peek()!;
    const error = await shaderFile(path, (each) => now.text(each), ['webgpu', 'webgl2']).then(() => null, (reason: Error) => reason);
    // As the engine tells of it.
    return new LoadError('scenes/a.scene', 'scenes/a.scene could not be loaded', { cause: error });
  };

  test('gives way to the GLSL that is made from its WGSL', async () => {
    const now = await open({ 'b.wgsl': WGSL, 'b.wgsl.glsl': ONLY_GL });
    const error = await failure('b.wgsl.glsl.wgsl');
    expect(labels(error)).toEqual(['Use the generated GLSL', 'Switch to WebGL2 only', 'Open b.wgsl.glsl:2']);
    await press(error, 'Use the generated GLSL');
    expect(now.has('b.wgsl.glsl')).toBe(false);
    expect(now.text('b.wgsl.glsl.archived')).toBe(ONLY_GL);
    await toasts.peek()[0]!.actions[0]!.run();
    expect(now.text('b.wgsl.glsl')).toBe(ONLY_GL);
    expect(now.has('b.wgsl.glsl.archived')).toBe(false);
  });

  test('that has no WGSL is left out, or the project is switched, or its line is shown', async () => {
    const now = await open({ 'a.glsl': ONLY_GL });
    const error = await failure('a.glsl.wgsl');
    expect(labels(error)).toEqual(['Draw without the effect', 'Switch to WebGL2 only', 'Open a.glsl:2']);
    await press(error, 'Open a.glsl:2');
    expect([openShader.value, openArchive.value, workspace.value]).toEqual(['a.glsl', null, 'Shaders']);
    await press(error, 'Switch to WebGL2 only');
    expect(now.settings.value.value.rendering?.renderer).toBe('webgl2');
    expect(now.text('a.glsl')).toBe(ONLY_GL);
  });

  test('with a mistake in it is only shown, also in WGSL', async () => {
    await open({ 'a.glsl': 'uniform int a;\nvec4 apply(vec4 color, vec2 uv) {\n  return color;\n}\n', 'c.wgsl': 'fn apply(color: vec4f, uv: vec2f) -> vec4f {\n  return colour;\n}\n' });
    expect(labels(await failure('a.glsl.wgsl'))).toEqual(['Open a.glsl:1']);
    expect(labels(await failure('c.wgsl.glsl'))).toEqual(['Open c.wgsl:2']);
  });
});
