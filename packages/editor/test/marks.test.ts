/**
 * What the script editor marks, and how strongly: nothing that can be understood as right, a warning for what
 * will run but looks wrong, and an error for what certainly fails. The same scripts also run in a game, which
 * shows that those without a mark work, and that those with an error don't.
 */
import type { NodeDef, ProjectFile } from 'triangle/files';
import { beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { startTestGame } from '../../engine/test/runtime/fakes.ts';
import { answers } from '../src/scripts/answers.ts';
import { namedIn, namesFile } from '../src/scripts/names.ts';
import type { TextEdit } from '../src/scripts/protocol.ts';
import { typeFiles } from '../static-files.ts';
import { classesOf } from './built.ts';

const button = (key: string) => ({ kind: 'button', bindings: [{ key }] }) as const;
const axis = { kind: 'axis', negative: [{ key: 'KeyA' }], positive: [{ key: 'KeyD' }] } as const;
const PROJECT = {
  input: { actions: { left: button('ArrowLeft'), right: button('ArrowRight'), jump: button('Space'), lane_1: button('Digit1'), lane_2: button('Digit2'), move_x: axis, move_y: axis } },
  layers: [{ name: 'Back', z: -1 }, { name: 'Main', z: 0 }, { name: 'Front', z: 1 }],
  audio: { clips: { 'sounds/music.ogg': { regions: { verse: { from: 0, to: 4 }, chorus: { from: 4, to: 8, event: 'loud' } } } } },
} as unknown as ProjectFile;
const nodesWith = (file: string): NodeDef[] => [
  { name: 'Player', script: { file: 'scripts/player.js' }, children: [{ name: 'Coins', type: 'Label' }, { name: 'Mute', type: 'Button' }] },
  { name: 'Rock' },
  { name: 'Coin', sprite: { texture: 'sprites/coin.png' }, body: { type: 'dynamic', shapes: [{ kind: 'circle', radius: 0.5 }] }, script: { file } } as NodeDef,
];
const OTHERS: Readonly<Record<string, string>> = {
  'scripts/player.js': 'export default class Player extends Node2D {\n  health = 5;\n  hurt(amount) { this.health -= amount; }\n}\n',
  'scripts/enemy.ts': 'export default class Enemy extends Node2D {\n  speed = 1;\n  attack(): void {}\n}\n',
  'scripts/tools.js': 'export const help = 1;\nexport const setUp = () => { globalThis.score = 0; window.settings = {}; };\n',
};
const FILES = ['sprites/coin.png', 'sounds/coin.wav', 'sounds/music.ogg', 'prefabs/Coin.prefab', ...Object.keys(OTHERS)];

/** The lines are in `onReady`, and what is above a line with `---` is at the top of the script. */
const parts = (lines: string): [string, string] => { const [top, body] = lines.split('\n---\n'); return body === undefined ? ['', top!] : [`${top}\n`, body]; };
const FIELDS = [['worth', '1'], ['button', "'jump'"], ['names', "['a']"]] as const;
const SCRIPTS = {
  js(lines: string): string {
    const [top, body] = parts(lines);
    return `${top}export default class Coin extends Node2D {\n${FIELDS.map(([name, value]) => `  ${name} = ${value};\n`).join('')}\n  async onReady() {\n${body.replaceAll(/^/gm, '    ')}\n  }\n}\n`;
  },
  coffee(lines: string): string {
    const [top, body] = parts(lines);
    return `${top}export default class Coin extends Node2D\n${FIELDS.map(([name, value]) => `  ${name}: ${value}\n`).join('')}\n  onReady: ->\n${body.replaceAll(/^/gm, '    ')}\n    return\n`;
  },
  ts: (lines: string): string => SCRIPTS.js(lines),
};
type Language = keyof typeof SCRIPTS;
type Mark = [strength: string, place: string, message: string];

function marks(language: Language, lines: string): Mark[] {
  const path = `scripts/coin.${language}`;
  const code = SCRIPTS[language](lines);
  answers.update({ [path]: code });
  // What is never used is a hint in all of these small scripts.
  return answers.check(path).filter(({ severity }) => severity !== 'info').map(({ from, to, severity, message }) => [severity, code.slice(from, to), message]);
}

/** What goes wrong when a game with this script is built and started. */
async function mistakesOf(language: Language, lines: string): Promise<unknown[]> {
  const file = `scripts/coin.${language}`;
  try {
    const scripts = await classesOf({ ...OTHERS, [file]: SCRIPTS[language](lines) });
    const { errors, game } = await startTestGame({ project: { ...PROJECT, world: { gravity: [0, 0] } } as never, nodes: nodesWith(file), scripts, images: { 'sprites/coin.png': [32, 32] } });
    await new Promise((resolve) => setTimeout(resolve));
    game.destroy();
    return errors;
  } catch (error) { return [error]; }
}

beforeAll(() => { answers.start(typeFiles()); });
beforeEach(() => {
  answers.clear();
  const scene = JSON.stringify({ format: 1, name: 'Test', nodes: nodesWith('scripts/none.js') });
  answers.update({ 'triangle-names.d.ts': namesFile(PROJECT, FILES, new Map([['scenes/test.scene', namedIn(scene)]])), ...OTHERS });
});

/** `NO_PAGE` marks lines that need a real page, or a node that isn't there, so they can't run here. */
const NO_PAGE = 'can’t run here';
type Fine = [js: string, coffee: string, note?: typeof NO_PAGE];
type Wrong = [js: string, coffee: string, place: string, message: RegExp, coffeePlace?: string];

function describeFine(title: string, cases: readonly Fine[]): void {
  describe(title, () => {
    test.each(cases)('%s', async (js, coffee, note) => {
      expect(marks('js', js)).toEqual([]);
      expect(marks('coffee', coffee)).toEqual([]);
      if (note === NO_PAGE) return;
      expect(await mistakesOf('js', js)).toEqual([]);
      expect(await mistakesOf('coffee', coffee)).toEqual([]);
    });
  });
}

function describeWrong(title: string, strength: 'error' | 'warning', cases: readonly Wrong[]): void {
  describe(title, () => {
    test.each(cases)('%s', async (js, coffee, place, message, coffeePlace = place) => {
      expect(marks('js', js)).toEqual([[strength, place, expect.stringMatching(message)]]);
      expect(marks('coffee', coffee)).toEqual([[strength, coffeePlace, expect.stringMatching(message)]]);
      if (strength === 'warning') return;
      expect(await mistakesOf('js', js)).not.toEqual([]);
      expect(await mistakesOf('coffee', coffee)).not.toEqual([]);
    });
  });
}

describeFine('names that can only be right have no mark', [
  ["Input.down(['left', 'right'][this.worth])", "Input.down ['left', 'right'][@worth]"],
  ["const keys = ['left', 'right'];\nInput.down(keys[this.worth])", "keys = ['left', 'right']\nInput.down keys[@worth]"],
  ["const KEYS = ['left', 'right'];\n---\nInput.down(KEYS[this.worth])", "KEYS = ['left', 'right']\n---\nInput.down KEYS[@worth]"],
  ["for (const key of ['left', 'right']) Input.down(key)", "Input.down key for key in ['left', 'right']"],
  ["for (const key of ['left', 'right']) Input.down(key)", "for key from ['left', 'right']\n  Input.down key"],
  ["['left', 'right'].forEach((key) => Input.down(key))", "['left', 'right'].forEach (key) -> Input.down key"],
  ["const held = ['left', 'right'].filter((key) => Input.down(key));\nheld.some((key) => Input.pressed(key))", "held = (key for key in ['left', 'right'] when Input.down key)\nheld.some (key) -> Input.pressed key"],
  ['Input.down(this.button)', 'Input.down @button'],
  ["Input.down('lane_' + this.worth)", "Input.down 'lane_' + @worth"],
  ['Input.down(`lane_${this.worth}`)', 'Input.down "lane_#{@worth}"'],
  ["const lanes = [{ key: 'left', x: 1 }, { key: 'right', x: 2 }];\nfor (const lane of lanes) Input.down(lane.key);\nfor (const { key } of lanes) Input.down(key)", "lanes = [{ key: 'left', x: 1 }, { key: 'right', x: 2 }]\nInput.down lane.key for lane in lanes\nInput.down key for { key } in lanes"],
  ["const keys = { up: 'jump', back: 'left' };\nfor (const way in keys) Input.down(keys[way]);\nInput.down(keys.up)", "keys = { up: 'jump', back: 'left' }\nInput.down key for way, key of keys\nInput.down keys.up"],
  ['for (const key in { left: 1, right: 2 }) Input.down(key)', 'Input.down key for key of { left: 1, right: 2 }'],
  ["Object.keys({ left: 1 }).filter((key) => Input.down(key))", 'Object.keys({ left: 1 }).filter (key) -> Input.down key'],
  ["Object.entries({ left: -1, right: 1 }).forEach(([key, way]) => { if (Input.down(key)) this.position.x += way; })", 'for [key, way] in Object.entries { left: -1, right: 1 }\n  @position.x += way if Input.down key'],
  ["let key = 'left';\nif (this.worth > 1) key = 'right';\nInput.down(key)", "key = 'left'\nkey = 'right' if @worth > 1\nInput.down key"],
  ["const held = (key = 'left') => Input.down(key);\nheld();\nheld('right')", "held = (key = 'left') -> Input.down key\nheld()\nheld 'right'"],
  ["const next = () => { return 'left'; };\nInput.down(next())", "next = -> 'left'\nInput.down next()"],
  ["const key = Random.pick(['left', 'right']);\nInput.down(key);\nInput.down(['left', 'jump'].at(-1))", "key = Random.pick ['left', 'right']\nInput.down key\nInput.down ['left', 'jump'].at(-1)"],
  ["const keys = [];\nkeys.push('left', 'right');\nInput.down(keys[0])", "keys = []\nkeys.push 'left', 'right'\nInput.down keys[0]"],
  ["const options = { ease: 'quadOut', duration: 1 };\nthis.tween(this.position, { x: 1 }, options)", "options = { ease: 'quadOut', duration: 1 }\n@tween @position, { x: 1 }, options"],
  ["const modes = ['add', 'normal'];\nthis.sprite.blend = modes[0]", "modes = ['add', 'normal']\n@sprite.blend = modes[0]"],
  ["this.layer = ['Back', 'Front'][this.worth]", "@layer = ['Back', 'Front'][@worth]"],
  ["Audio.play('sounds/music.ogg', { region: ['verse', 'chorus'][this.worth] }).goTo({ from: 1, to: 2 }, { when: 'end' })", "Audio.play('sounds/music.ogg', region: ['verse', 'chorus'][@worth]).goTo { from: 1, to: 2 }, when: 'end'"],
  ["Events.on('loud', ({ region, entered }) => { this.visible = entered && region === 'chorus'; });\nEvents.emit('loud', 5)", "Events.on 'loud', ({ region, entered }) => @visible = entered and region is 'chorus'\nEvents.emit 'loud', 5"],
  ["Audio.play('sounds/coin.wav');\nAudio.play('coin.wav');\nAudio.play('res://sounds/coin.wav')", "Audio.play 'sounds/coin.wav'\nAudio.play 'coin.wav'\nAudio.play 'res://sounds/coin.wav'"],
]);

describeWrong('names that look wrong have a warning, and the one that was probably meant', 'warning', [
  ["Input.down('jmp')", "Input.down 'jmp'", "'jmp'", /There is no 'jmp'.* Did you mean 'jump'\?/],
  ["Input.down('Jump')", "Input.down 'Jump'", "'Jump'", /Did you mean 'jump'\?/],
  ["Input.down('swim')", "Input.down 'swim'", "'swim'", /There is no 'swim'.* It can be 'jump', 'lane_1', 'lane_2', 'left' or 'right'\.$/],
  ["Input.events(...['left', 'rigth'])", "Input.events ['left', 'rigth']...", "...['left', 'rigth']", /'rigth'.* Did you mean 'right'\?/, "['left', 'rigth']..."],
  ["Input.down(['left', 'rigth'][this.worth])", "Input.down ['left', 'rigth'][@worth]", "['left', 'rigth'][this.worth]", /'rigth'.* Did you mean 'right'\?/, "['left', 'rigth'][@worth]"],
  ["Input.down(this.name)", 'Input.down @name', 'this.name', /any text.* 'left' and 'right' work here/, '@name'],
  ["Input.down('lan_' + this.worth)", "Input.down 'lan_' + @worth", "'lan_' + this.worth", /There is no 'lan_1'.* Did you mean 'lane_1'\?/, "'lan_' + @worth"],
  ["Input.down('lan_' + Random.int(1, 2))", "Input.down 'lan_' + Random.int 1, 2", "'lan_' + Random.int(1, 2)", /Nothing here is called 'lan_…'/, "'lan_' + Random.int 1, 2"],
  ["Input.axis('move')", "Input.axis 'move'", "'move'", /Did you mean 'move_x'\?/],
  ["this.sprite.blend = 'ad'", "@sprite.blend = 'ad'", 'this.sprite.blend', /There is no 'ad'.* Did you mean 'add'\?/, '@sprite.blend'],
  ["this.layer = 'Frnt'", "@layer = 'Frnt'", 'this.layer', /Did you mean 'Front'\?/, '@layer'],
  ["this.has('bdy')", "@has 'bdy'", "'bdy'", /Did you mean 'body'\?/],
  ["if (Input.device === 'gamepd') this.worth = 2", "@worth = 2 if Input.device is 'gamepd'", "Input.device === 'gamepd'", /Did you mean 'gamepad'\?/, "Input.device is 'gamepd'"],
  ["const options = { ease: 'quadOot', duration: 1 };\nthis.tween(this.position, { x: 1 }, options)", "options = { ease: 'quadOot', duration: 1 }\n@tween @position, { x: 1 }, options", 'options', /'quadOot'.* Did you mean 'quadOut'\?/],
  ["Audio.play('sounds/coim.wav')", "Audio.play 'sounds/coim.wav'", "'sounds/coim.wav'", /no file 'sounds\/coim\.wav'.* Did you mean 'sounds\/coin\.wav'\?/],
  ["Audio.play('coim')", "Audio.play 'coim'", "'coim'", /no file 'coim'.* Did you mean 'sounds\/coin\.wav'\?/],
  ["Audio.play('sounds/music.ogg', { region: 'chrous' })", "Audio.play 'sounds/music.ogg', region: 'chrous'", 'region', /Did you mean 'chorus'\?/],
  ["this.own(Audio.play('sounds/music.ogg')).goTo('vers')", "@own(Audio.play 'sounds/music.ogg').goTo 'vers'", "'vers'", /Did you mean 'verse'\?/],
  ["this.scene.find('Playr')", "@scene.find 'Playr'", "'Playr'", /No scene has a node 'Playr'\. Did you mean 'Player'\?/],
  ["this.find('Player/coins')", "@find 'Player/coins'", "'Player/coins'", /No scene has a node 'coins'\. Did you mean 'Coins'\?/],
  ["this.tween(this.scale, { x: 2 }, { reepat: 1 })", "@tween @scale, { x: 2 }, reepat: 1", 'reepat', /'reepat'.* Did you mean 'repeat'\?/],
  ["const end = [1, 2];\nthis.drawing?.line([[0, 0], end], { storke: 5 })", "end = [1, 2]\n@drawing?.line [[0, 0], end], storke: 5", 'storke', /'storke'.* Did you mean 'stroke'\?/],
  ["for (const press of Input.events('jump')) if (press.donw) this.worth = 2", "for press in Input.events 'jump' when press.donw\n  @worth = 2", 'donw', /'donw' does not exist.* Did you mean 'down'\?/],
  ["this.scene.spawn('prefabs/Dragon.prefab')", "@scene.spawn 'prefabs/Dragon.prefab'", "'prefabs/Dragon.prefab'", /no file 'prefabs\/Dragon\.prefab' in the project\.$/],
]);

describeFine('names that scripts make themselves have no mark', [
  ["const rock = new Node2D('Rock2');\nthis.scene.root.add(rock);\nthis.scene.find('Rock2').z = 5", "rock = new Node2D 'Rock2'\n@scene.root.add rock\n@scene.find('Rock2').z = 5"],
  ["const label = new Label();\nlabel.name = 'Coin';\nthis.scene.root.add(label);\nthis.scene.find('Coin').text = 'x'", "label = new Label\nlabel.name = 'Coin'\n@scene.root.add label\n@scene.find('Coin').text = 'x'", NO_PAGE],
  ["this.scene.find('Somewhere')?.destroy()", "@scene.find('Somewhere')?.destroy()"],
]);
describeFine('what JavaScript does without harm has no mark', [
  ["const coins = this.scene.find('Coins');\ncoins.text = this.worth", "coins = @scene.find 'Coins'\ncoins.text = @worth"],
  ["parseInt(this.worth / 2) + parseFloat('5') + Math.max('1', 2);\nisNaN('x') || isFinite('5')", "parseInt(@worth / 2) + parseFloat('5') + Math.max '1', 2\nisNaN('x') or isFinite '5'"],
  ["'5'.padStart(3, 0) + 'a1'.replace('1', 5)", "'5'.padStart(3, 0) + 'a1'.replace '1', 5"],
  ['new Set([1]).union(new Set([2]))', 'new Set([1]).union new Set [2]'],
  ["this.position.x += Input.down('right') - Input.down('left')", "@position.x += Input.down('right') - Input.down 'left'"],
  ["this.position.x += Input.down('right') * 5 + (this.worth > 3)", "@position.x += Input.down('right') * 5 + (@worth > 3)"],
  ['[3, 1].sort((a, b) => (a > b) - (a < b))', '[3, 1].sort (a, b) -> (a > b) - (a < b)'],
  ['this.age = new Date() - new Date(0);\nthis.late = new Date() > 5;\nthis.age + this.late', '@age = new Date() - new Date(0)\n@late = new Date() > 5\n@age + @late'],
  ["this.half = '5' * 2;\nthis.half + 1", "@half = '5' * 2\n@half + 1"],
  ['let hit = false;\nhit |= this.worth > 0;\nhit', 'hit = false\nhit |= @worth > 0\nhit'],
  ["let found = false;\nfound = this.scene.find('Rock');\nif (found) found.position.x = 1", "found = false\nfound = @scene.find 'Rock'\nfound.position.x = 1 if found"],
  ["const list = [1];\nlist.push('a');\nlist.unshift({ x: 1 })", "list = [1]\nlist.push 'a'\nlist.unshift { x: 1 }"],
  ["const enemies = [{ x: 1, y: 1 }];\nenemies.push({ x: 2 });\nenemies.push({ x: 2, y: 2, name: 'a' })", "enemies = [{ x: 1, y: 1 }]\nenemies.push { x: 2 }\nenemies.push { x: 2, y: 2, name: 'a' }"],
  ["let place = { x: 1 };\nplace = { x: 1, y: 2 };\nplace = {}", 'place = { x: 1 }\nplace = { x: 1, y: 2 }\nplace = {}'],
  ["const f = ({ speed = 1, name } = {}) => `${speed} ${name}`;\nf();\nf({ speed: 2, name: 'a' })", "f = ({ speed = 1, name } = {}) -> \"#{speed} #{name}\"\nf()\nf { speed: 2, name: 'a' }"],
  ['const place = [1, 2];\nthis.position.set(...place)', 'place = [1, 2]\n@position.set place...'],
  ["if (typeof nowhere !== 'undefined') nowhere.go()", "nowhere.go() if typeof nowhere isnt 'undefined'"],
  ['await new Promise((resolve) => { resolve(); })', 'await new Promise (resolve) -> resolve()'],
  ["this.done = false;\nconst go = () => { this.done = true; };\nif (this.done === false) { go(); if (this.done === true) this.worth = 2; }", '@done = false\ngo = => @done = true\nif @done is false\n  go()\n  @worth = 2 if @done is true'],
  ["const LEVEL = 'easy';\n---\nif (LEVEL === 'hard') this.worth = 5", "LEVEL = 'easy'\n---\n@worth = 5 if LEVEL is 'hard'"],
  ["function Old(x) { this.x = x; }\n---\nthis.old = new Old(1);\nthis.old.x", 'Old = (x) -> @x = x; return\n---\n@old = new Old 1\n@old.x'],
  ["const texts = { a: 1 };\ntexts.b = 'x';\ntexts['c'] = 2;\ntexts.b", "texts = { a: 1 }\ntexts.b = 'x'\ntexts['c'] = 2\ntexts.b"],
]);

describeFine('members that something of this kind can have are no mistake', [
  ["this.scene.find('Player').health -= 1;\nthis.scene.find('Player').hurt(1)", "@scene.find('Player').health -= 1\n@scene.find('Player').hurt 1"],
  ['for (const node of this.scene.root.children) if (node.name === "Player") node.hurt(1)', "for node in @scene.root.children when node.name is 'Player'\n  node.hurt 1"],
  ["this.scene.find('Boss').attack();\nthis.scene.find('Boss').speed = 2", "@scene.find('Boss').attack()\n@scene.find('Boss').speed = 2", NO_PAGE],
  ["const rock = this.scene.find('Rock');\nrock.weight = 5;\nrock.weight += 1", "rock = @scene.find 'Rock'\nrock.weight = 5\nrock.weight += 1"],
  ["const rock = this.scene.find('Rock');\nif (rock.explode) rock.explode();\nrock.crumble?.()", "rock = @scene.find 'Rock'\nrock.explode() if rock.explode\nrock.crumble?()"],
  ["const rock = this.scene.find('Rock');\nif (typeof rock.explode === 'function') rock.explode();\nif ('melt' in rock) rock.melt()", "rock = @scene.find 'Rock'\nrock.explode() if typeof rock.explode is 'function'\nrock.melt() if 'melt' of rock"],
  ["document.getElementById('name').value.trim();\naddEventListener('keydown', (event) => event.detail)", "document.getElementById('name').value.trim()\naddEventListener 'keydown', (event) -> event.detail", NO_PAGE],
  ['score += 1;\nwindow.settings.volume = 1', 'window.score += 1\nwindow.settings.volume = 1', NO_PAGE],
  ["class Shape { draw() { return this.points(); } }\nclass Square extends Shape { points() { return 4; } }\n---\nnew Square().draw()", 'class Shape\n  draw: -> @points()\nclass Square extends Shape\n  points: -> 4\n---\nnew Square().draw()'],
]);

describeWrong('members that nothing uses, but which are nearly called like those of Incline, have a warning', 'warning', [
  ['class Rock extends Node2D { onReday() {} }\n---\nnew Rock()', 'class Rock extends Node2D\n  onReday: -> 1\n---\nnew Rock()', 'onReday', /Nothing uses 'onReday'\. Did you mean 'onReady'\?/],
  ['class Rock extends Node2D { onupdate(dt) {} }\n---\nnew Rock()', 'class Rock extends Node2D\n  onupdate: (dt) -> dt\n---\nnew Rock()', 'onupdate', /Did you mean 'onUpdate'\?/],
  ["class Rock extends Node2D { static exposd = ['size']; size = 1; }\n---\nnew Rock()", "class Rock extends Node2D\n  @exposd: ['size']\n  size: 1\n---\nnew Rock()", 'exposd', /Did you mean 'exposed'\?/],
  ['class Rock extends Node2D { visble = false; }\n---\nnew Rock()', 'class Rock extends Node2D\n  visble: no\n---\nnew Rock()', 'visble', /Did you mean 'visible'\?/],
  ['this.rotaton = 5', '@rotaton = 5', 'rotaton', /Nothing uses 'rotaton'\. Did you mean 'rotation'\?/],
  ["class Rock extends Node2D { picture = 'spritse/coin.png'; }\n---\nnew Rock()", "class Rock extends Node2D\n  picture: 'spritse/coin.png'\n---\nnew Rock()", "'spritse/coin.png'", /no file 'spritse\/coin\.png'.* Did you mean 'sprites\/coin\.png'\?/],
]);
describeFine('members and texts of a script itself have no mark', [
  ['class Rock extends Node2D { onReach() {} go() { this.onReach(); } }\n---\nnew Rock()', 'class Rock extends Node2D\n  onReach: -> 1\n  go: -> @onReach()\n---\nnew Rock()'],
  ["class Rock extends Node2D { player = null; sprites = []; states = 1; static exposed = ['scales']; scales = 1; }\n---\nnew Rock()", "class Rock extends Node2D\n  player: null\n  sprites: []\n  states: 1\n  @exposed: ['scales']\n  scales: 1\n---\nnew Rock()"],
  ["this.player = 1;\nthis.speed = 2;\nthis.score = 3;\nthis.later = 4", '@player = 1\n@speed = 2\n@score = 3\n@later = 4'],
  ["const page = 'https://example.com/coin.png';\nconst text = 'and/or, 5.5';\npage + text", "page = 'https://example.com/coin.png'\ntext = 'and/or, 5.5'\npage + text"],
]);
describeWrong('what runs but looks wrong has a warning', 'warning', [
  ["Random.range(1, 'two')", "Random.range 1, 'two'", "'two'", /'string' is not assignable to parameter of type 'number'/],
  ['Random.range(1)', 'Random.range 1', 'range', /Expected 2 arguments, but got 1/],
  ["Audio.play('sounds/coin.wav', { volum: 1 })", "Audio.play 'sounds/coin.wav', volum: 1", 'volum', /Did you mean to write 'volume'\?/],
  ['if (this.wort > 1) this.worth = 1', '@worth = 1 if @wort > 1', 'wort', /'wort' does not exist.*Did you mean 'worth'\?/],
  ['this.sprite.visble = false', '@sprite.visble = false', 'visble', /'visble' does not exist on type 'Sprite'/],
  ['this.position = { x: 1, y: 2 }', '@position = { x: 1, y: 2 }', 'position', /read-only/],
  ["this.position.x = 'a'", "@position.x = 'a'", 'this.position.x', /'string' is not assignable to type 'number'/, '@position.x'],
  ["this.worth = 'much'", "@worth = 'much'", 'this.worth', /'string' is not assignable to type 'number'/, '@worth'],
  ["const x = 'five' * this.worth;\nx", "x = 'five' * @worth\nx", "'five'", /number/],
  ['const twice = { a: 1, a: 2 };\ntwice', 'twice = { a: 1, a: 2 }\ntwice', 'a', /multiple properties with the same name/],
  ["const rock = this.scene.find('Rock');\nrock.weight > 2", "rock = @scene.find 'Rock'\nrock.weight > 2", 'weight', /'weight' does not exist on type 'Node2D'/],
  ['[1, 2].lenght', '[1, 2].lenght', 'lenght', /Did you mean 'length'\?/],
]);

describeWrong('what certainly fails has an error', 'error', [
  ['Random.rang(1, 2)', 'Random.rang 1, 2', 'rang', /'rang' does not exist.*Did you mean 'range'\?/],
  ['Rando.range(1, 2)', 'Rando.range 1, 2', 'Rando', /Cannot find name 'Rando'. Did you mean 'Random'\?/],
  ['this.jmp()', '@jmp()', 'jmp', /'jmp' does not exist on type 'Coin'/],
  ["this.scene.find('Player').hrt(1)", "@scene.find('Player').hrt 1", 'hrt', /'hrt' does not exist on type 'Player'/],
  ["this.scene.find('Rock').explode()", "@scene.find('Rock').explode()", 'explode', /'explode' does not exist on type 'Node2D'/],
  ['this.wort.toFixed()', '@wort.toFixed()', 'wort', /'wort' does not exist/],
  ['this.worth()', '@worth()', 'worth', /not callable/],
  ['new this.worth()', 'new @worth()', 'this.worth', /not constructable/, '@worth'],
  ['Node2D()', 'Node2D()', 'Node2D()', /include 'new'/],
  ["this.worth.trim()", '@worth.trim()', 'trim', /'trim' does not exist on type 'number'/],
  ['nowhere + 1', 'nowhere + 1', 'nowhere', /Cannot find name 'nowhere'/],
  ['[...5]', '[5...]', '5', /iterator/],
  ["import { helpp } from './tools';\n---\nhelpp", "import { helpp } from './tools'\n---\nhelpp", 'helpp', /no exported member.*Did you mean 'help'\?/],
  ["import tools from './tols';\n---\ntools", "import tools from './tols'\n---\ntools", "'./tols'", /Cannot find module/],
  ["class Slow extends Node2D { constructor() { this.a = 1; super(); } }\n---\nnew Slow()", 'class Slow extends Node2D\n  constructor: ->\n    @a = 1\n    super()\n---\nnew Slow()', 'this', /super/, '@'],
]);

describe('errors that only JavaScript can have', () => {
  test.each<[line: string, place: string, message: RegExp]>([
    ['const c = 1;\nc = 2;', 'c', /because it is a constant/],
    ['for (const x of { a: 1 }) this.worth = x;', '{ a: 1 }', /iterator/],
    ["this.worth: number = 1;", ':', /expected/],
    ['const f = () => { await this.wait(1); };\nf();', 'await', /only allowed within async functions/],
    ['nowhere = 1;', 'nowhere', /Cannot find name/],
    ['5++;', '5', /increment or decrement/],
  ])('%s', async (line, place, message) => {
    const found = marks('js', line);
    expect(found[0]).toEqual(['error', place, expect.stringMatching(message)]);
    expect(await mistakesOf('js', line)).not.toEqual([]);
  });

  test('types in comments are only for the editor, so a mistake in them is a warning', async () => {
    const line = '/** @type {Lable} */\nconst score = null;\nscore';
    expect(marks('js', line)).toEqual([['warning', 'Lable', expect.stringMatching(/Cannot find name 'Lable'. Did you mean 'Label'\?/)]]);
    expect(await mistakesOf('js', line)).toEqual([]);
    expect(marks('js', '/** @type {Label} */\nconst label = this.scene.find("Rock");\nlabel.opacity = "x";')).toEqual([['warning', 'label.opacity', expect.stringMatching(/'string' is not assignable to type 'number'/)]]);
  });
});

describe('TypeScript keeps its strict errors', () => {
  test.each<[line: string, place: string, message: RegExp]>([
    ["this.position.x = Number(Input.down('right')) - Input.down('left');", "Input.down('left')", /arithmetic/],
    ['let found = false;\nfound = this.scene.find("Rock");\nfound;', 'found', /not assignable to type 'boolean'/],
    ["const list = [1];\nlist.push('a');", "'a'", /not assignable to parameter of type 'number'/],
    ["const node = new Node2D();\nnode.weight = 5;", 'weight', /does not exist on type 'Node2D'/],
    ['const place = [1, 2];\nthis.position.set(...place);', '...place', /spread argument/],
    ['if (this.wort > 1) this.worth = 1;', 'wort', /Did you mean 'worth'/],
    ["this.scene.find('Rock').rotation = 1;", "this.scene.find('Rock')", /possibly 'null'/],
    ["const kinds: { mode: 'a' | 'b' } = { mode: 'a' };\nconst list = ['a', 'b'];\nkinds.mode = list[0]!;", 'kinds.mode', /'string' is not assignable/],
    ['const held = (name: string) => Input.down(name);\nheld("left");', 'name', /'string' is not assignable/],
  ])('%s', (line, place, message) => expect(marks('ts', line)).toEqual([['error', place, expect.stringMatching(message)]]));

  test.each([
    "Input.down(['left', 'right'][this.worth]!);",
    "const keys = ['left', 'right'];\nfor (const key of keys) Input.down(key);",
    'Input.down(this.button);',
    'Input.down(`lane_${this.worth}`);',
    "const options = { ease: 'quadOut', duration: 1 };\nthis.tween(this.position, { x: 1 }, options);",
    "this.layer = ['Back', 'Front'][this.worth]!;",
    "const player = this.scene.find('Player')!;\nplayer.hurt(1);\nplayer.health += 1;",
  ])('but names of Incline and of the project that can only be right are none: %s', (line) => expect(marks('ts', line)).toEqual([]));

  test('and a misspelled one says which was probably meant', () => {
    expect(marks('ts', "Input.down('jmp');")).toEqual([['error', "'jmp'", expect.stringMatching(/There is no 'jmp'.* Did you mean 'jump'\?/)]]);
    expect(marks('ts', "Input.down(['left', 'rigth'][this.worth]!);")).toEqual([['error', "['left', 'rigth'][this.worth]!", expect.stringMatching(/Did you mean 'right'\?/)]]);
    // A file can also be made while the game runs, so this is no error in any language.
    expect(marks('ts', "Audio.play('sounds/coim.wav');")).toEqual([['warning', "'sounds/coim.wav'", expect.stringMatching(/Did you mean 'sounds\/coin\.wav'\?/)]]);
  });
});

test.each<[Language, string, string]>([
  ['js', "Input.down('jmp');", "Input.down('jump');"], ['ts', 'Input.down("jmp");', 'Input.down("jump");'], ['coffee', "Input.down 'jmp'", "Input.down 'jump'"],
  ['js', "Audio.play('sounds/coim.wav');", "Audio.play('sounds/coin.wav');"], ['js', "Input.down(['left', 'rigth'][this.worth]);", "Input.down(['left', 'right'][this.worth]);"],
])('a misspelled name can be corrected with a click: %s: %s', (language, line, fixed) => {
  const path = `scripts/coin.${language}`;
  const code = SCRIPTS[language](line);
  answers.update({ [path]: code });
  const [problem] = answers.check(path);
  const apply = (edits: readonly TextEdit[]): string => edits.reduce((text, { from, to, text: next }) => text.slice(0, from) + next + text.slice(to), code);
  const fixes = answers.fixes(path, problem!.from, problem!.to, problem!.code);
  expect(fixes.map(({ title, edits }) => [title, apply(edits)])).toContainEqual([expect.stringMatching(/^Change to '/), SCRIPTS[language](fixed)]);
});

test.each(['let 1 = 2;', '1 = 2;', "'a' = 1;", '1 += 2;', '5++;', 'make() = 2;', 'this. = 2;', 'this[] = 1;', '[1, make()] = [2];', '({ a: 1 } = {});', 'for (1 of [2]) {}'])('a line that is only half written, or wrong, keeps the marks of the others: %s', (line) => {
  for (const language of ['js', 'ts'] as const) {
    expect(marks(language, line).filter(([severity]) => severity === 'error'), language).not.toEqual([]);
    // Also those of other scripts, which are looked at together.
    answers.update({ 'scripts/other.js': "export default class Other extends Node2D {\n  onReady() { Input.down('jmp'); }\n}\n" });
    expect(answers.check('scripts/other.js'), language).toHaveLength(1);
  }
});
