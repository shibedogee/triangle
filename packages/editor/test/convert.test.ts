import { expect, test } from 'vitest';
import type { NodeDef } from 'triangle/files';
import { startTestGame } from '../../engine/test/runtime/fakes.ts';
import { convertProject } from '../src/project/convert.ts';

const scene = (...nodes: object[]): string => JSON.stringify({ format: 1, name: 'Main', nodes });
const prefab = (node: object): string => JSON.stringify({ format: 1, name: 'P', node });

/** The nodes of the converted files, and what was left. */
function convert(files: Record<string, string>) {
  const { files: changed, left } = convertProject(new Map(Object.entries(files)));
  const read = (path: string): readonly NodeDef[] => {
    const file = JSON.parse(changed.get(path)!) as { nodes?: NodeDef[]; node?: NodeDef };
    return file.nodes ?? [file.node!];
  };
  return { changed, left, read };
}

test('a part called "ui" becomes the node itself, with the names of the properties', async () => {
  const { read, left, changed } = convert({
    'scenes/main.scene': scene(
      { name: 'MainCamera', camera: {} },
      {
        name: 'Hud', children: [
          {
            name: 'Menu', position: [3, 4], layer: 'UI', z: 2, ui: { kind: 'column', anchor: 'center', offset: [0, 12], size: [300, 200], gap: 8 },
            children: [
              { name: 'Title', ui: { kind: 'label', text: 'Hello', fontSize: 40, columns: 3 }, tags: ['big'] },
              { name: 'Start', ui: { kind: 'button', text: 'Start', focused: true, enabled: false }, script: { file: 'scripts/start.ts', props: { a: 1 } } },
              { name: 'Face', enabled: false, ui: { kind: 'image', background: 'sprites/face.png' } },
              { name: 'Volume', ui: { kind: 'slider', value: 0.5, fontSize: 30 } },
              { name: 'Life', ui: { kind: 'progress', width: 90, fontSize: 30, background: '#102030' } },
              { name: 'Name', ui: { kind: 'input', placeholder: 'Your name' }, sprite: { texture: 'a.png' } },
            ],
          },
        ],
      },
    ),
  });
  expect(left).toEqual([]);
  const nodes = read('scenes/main.scene');
  expect(nodes).toEqual([
    { name: 'MainCamera', camera: {} },
    {
      name: 'Hud', children: [
        {
          name: 'Menu', type: 'Column', anchor: 'center', y: 12, width: 300, height: 200, gap: 8, z: 2,
          children: [
            { name: 'Title', type: 'Label', tags: ['big'], text: 'Hello', fontSize: 40 },
            { name: 'Start', type: 'Button', text: 'Start', autofocus: true, enabled: false, script: { file: 'scripts/start.ts', props: { a: 1 } } },
            { name: 'Face', type: 'Picture', visible: false, texture: 'sprites/face.png' },
            { name: 'Volume', type: 'Slider', value: 0.5, height: 30 },
            { name: 'Life', type: 'ProgressBar', width: 90, height: 15, background: '#102030' },
            { name: 'Name', type: 'TextInput', placeholder: 'Your name' },
          ],
        },
      ],
    },
  ]);
  // The engine takes the result, and there is nothing more to convert.
  const { type, children, ...menu } = nodes[1]!.children![0]!;
  await startTestGame({ nodes: [{ type: type!, ...menu, children: children!.filter(({ script, texture }) => script === undefined && texture === undefined) }] });
  expect(convertProject(changed).files.size).toBe(0);
});

test('a node that had more to do keeps that, and gets the element below it', () => {
  const { read, left } = convert({
    'a.scene': scene({
      name: 'Start', position: [1, 2], rotation: 0.1, audio: { clip: 'click.wav' }, sprite: { texture: 'never-seen.png' }, script: { file: 's.js' }, ui: { kind: 'button', text: 'Go' },
      timeline: { animations: { pop: { tracks: [{ property: 'ui.x', keys: [] }, { property: 'audio.volume', keys: [] }] } } },
      children: [{ name: 'Button', audio: { clip: 'b.wav' } }, { name: 'Icon', ui: { kind: 'image' } }],
    }),
    's.js': "import { Node2D } from 'incline';\nexport default class S extends Node2D {\n  onReady() {\n    this.ui.onClick(() => this.audio.play());\n    this.ui.text = 'Go!';\n    this.enabled = false;\n  }\n}\n",
  });
  expect(left).toEqual([]);
  expect(read('a.scene')).toEqual([{
    name: 'Start', position: [1, 2], audio: { clip: 'click.wav' }, script: { file: 's.js' },
    timeline: { animations: { pop: { tracks: [{ node: 'Button 2', property: 'x', keys: [] }, { property: 'audio.volume', keys: [] }] } } },
    children: [
      { name: 'Button', audio: { clip: 'b.wav' } },
      { name: 'Button 2', type: 'Button', text: 'Go', rotation: 0.1, children: [{ name: 'Icon', type: 'Picture' }] },
    ],
  }]);
  expect(convert({
    'a.scene': scene({ name: 'Start', audio: { clip: 'click.wav' }, script: { file: 's.js' }, ui: { kind: 'button' } }),
    's.js': "import { Node2D } from 'incline';\nexport default class S extends Node2D {\n  onReady() { this.ui.onClick(() => this.audio.play()); }\n}\n",
  }).changed.get('s.js')).toContain("extends Node2D {\n  onReady() { this.find('Button').clicked.on(() => this.audio.play()); }");
});

test('what a scene changes about a prefab, and about the nodes in it', () => {
  const { read } = convert({
    'prefabs/dialog.prefab': prefab({
      name: 'Dialog', ui: { kind: 'panel', offset: [5, 5], background: '#111111' },
      children: [{ name: 'Words', ui: { kind: 'label', text: '…' } }, { name: 'Ok', prefab: 'prefabs/button.prefab', ui: { text: 'OK' } }],
    }),
    'prefabs/button.prefab': prefab({ name: 'Button', audio: { clip: 'click.wav' }, ui: { kind: 'button', text: '?' } }),
    'main.scene': scene({
      name: 'Welcome', prefab: 'prefabs/dialog.prefab', position: [1, 1], enabled: false, ui: { offset: [0, 40] },
      children: [{ name: 'Words', ui: { text: 'Welcome!' } }, { name: 'Ok', visible: false, ui: { text: 'Fine' } }, { name: 'Extra', ui: { kind: 'label', text: 'New' } }],
    }),
  });
  expect(read('prefabs/dialog.prefab')).toEqual([{
    name: 'Dialog', type: 'Panel', x: 5, y: 5, background: '#111111',
    children: [{ name: 'Words', type: 'Label', text: '…' }, { name: 'Ok', prefab: 'prefabs/button.prefab', children: [{ name: 'Button', text: 'OK' }] }],
  }]);
  expect(read('prefabs/button.prefab')).toEqual([{ name: 'Button', audio: { clip: 'click.wav' }, children: [{ name: 'Button', type: 'Button', text: '?' }] }]);
  expect(read('main.scene')).toEqual([{
    name: 'Welcome', prefab: 'prefabs/dialog.prefab', visible: false, x: 0, y: 40,
    children: [{ name: 'Words', text: 'Welcome!' }, { name: 'Ok', visible: false, children: [{ name: 'Button', text: 'Fine' }] }, { name: 'Extra', type: 'Label', text: 'New' }],
  }]);
});

test('timelines go on moving the elements', () => {
  const track = (property: string, node?: string) => ({ ...(node !== undefined && { node }), property, keys: [{ time: 0, value: 0 }] });
  const { read } = convert({
    'a.scene': scene({
      name: 'Hud', timeline: { autoplay: 'in', animations: { in: { duration: 2, tracks: [track('ui.x', 'Menu/Start'), track('enabled', 'Start'), track('ui.background', 'Face'), track('rotation')] } } },
      children: [{ name: 'Menu', ui: { kind: 'row' }, children: [{ name: 'Start', ui: { kind: 'button' } }, { name: 'Face', ui: { kind: 'image' } }] }],
    }),
  });
  expect(read('a.scene')[0]!.timeline).toEqual({
    autoplay: 'in', animations: { in: { duration: 2, tracks: [track('x', 'Menu/Start'), track('visible', 'Start'), track('texture', 'Face'), track('rotation')] } },
  });
});

const hud = scene(
  { name: 'Start', script: { file: 'scripts/start.ts' }, ui: { kind: 'button' } }, { name: 'Quit', script: { file: 'scripts/quit.coffee' }, ui: { kind: 'button' } },
  { name: 'Coins', ui: { kind: 'label' } }, { name: 'Music', ui: { kind: 'toggle' } }, { name: 'Beep', audio: {}, ui: { kind: 'button' } }, { name: 'Face', ui: { kind: 'image' } },
  { name: 'Game', script: { file: 'scripts/game.ts' } }, { name: 'Lamp', script: { file: 'scripts/lamp.js' } },
);

test('scripts of elements extend their class, and all scripts reach elements directly', () => {
  const { changed, left } = convert({
    'main.scene': hud,
    'scripts/start.ts': `import { expose, Node2D, Scenes } from 'incline';

// Sets this.ui.text.
export default class Start extends Node2D {
  @expose words = 'Start';

  override onReady() {
    this.ui.text = this.words;
    this.own(this.ui.onClick(() => void Scenes.load('hud.ui.scene')));
    if (!this.ui.enabled) this.enabled = false;
    const me = this.ui;
    me.onClick(() => me.focus());
  }
}
`,
    'scripts/quit.coffee': `import { Node2D } from 'incline'
export default class Button extends Node2D
  onReady: ->
    @ui.text = "Quit"
    @ui.onClick => @done = true
    console.log "It says #{@ui.text}"
`,
    'scripts/game.ts': `import { Node2D, type UiElement } from 'incline';
export default class Game extends Node2D {
  label: UiElement | null = null;
  override onReady() {
    this.label = this.scene.find('Coins')!.ui;
    this.scene.find<Node2D>("Coins")!.ui.text = '3';
    const music = this.scene.find('Menu/Music')?.ui;
    music?.onChange(({ checked }) => { this.label!.text = String(checked); });
    this.scene.find('Beep')!.ui.onClick(() => {});
    this.scene.find('Face')!.ui.background = 'a.png';
    this.scene.find('Coins')!.enabled = false;
    this.pointer.onClick(() => {});
    if (this.children[0]!.ui.hovered) return;
    this.addComponent('ui', { kind: 'label' });
  }
}
`,
    'scripts/lamp.js': `import { Node2D } from 'incline';
export default class Lamp extends Node2D {
  ui = this.make();
  onReady() { this.ui.show(); }
}
`,
  });
  expect(changed.get('scripts/start.ts')).toBe(`import { expose, Button, Scenes } from 'incline';

// Sets this.text.
export default class Start extends Button {
  @expose words = 'Start';

  override onReady() {
    this.text = this.words;
    this.own(this.clicked.on(() => void Scenes.load('hud.ui.scene')));
    if (!this.enabled) this.visible = false;
    const me = this;
    me.clicked.on(() => me.focus());
  }
}
`);
  expect(changed.get('scripts/quit.coffee')).toBe(`import { Button as ButtonElement } from 'incline'
export default class Button extends ButtonElement
  onReady: ->
    @text = "Quit"
    @clicked.on => @done = true
    console.log "It says #{@text}"
`);
  expect(changed.get('scripts/game.ts')).toBe(`import { Node2D, type UiElement } from 'incline';
export default class Game extends Node2D {
  label: UiElement | null = null;
  override onReady() {
    this.label = this.scene.find('Coins')!;
    this.scene.find("Coins")!.text = '3';
    const music = this.scene.find('Menu/Music');
    music?.changed.on(({ checked }) => { this.label!.text = String(checked); });
    this.scene.find('Beep')!.find('Button')!.clicked.on(() => {});
    this.scene.find('Face')!.texture = 'a.png';
    this.scene.find('Coins')!.visible = false;
    this.pointer.onClick(() => {});
    if (this.children[0]!.hovered) return;
    this.addComponent('ui', { kind: 'label' });
  }
}
`);
  expect(changed.has('scripts/lamp.js')).toBe(false);
  expect(left).toEqual([{ path: 'scripts/game.ts', line: 14, text: "this.addComponent('ui', { kind: 'label' });" }]);
});

test('says what someone has to look at', () => {
  const script = (body: string): string => `import { Node2D } from 'incline';\nexport default class A extends Node2D {\n${body}\n}\n`;
  const { left, changed } = convert({
    'main.scene': scene(
      { name: 'One', ui: { kind: 'label' }, script: { file: 'both.js' } }, { name: 'Two', ui: { kind: 'button' }, script: { file: 'both.js' } },
      { name: 'Three', ui: { kind: 'button' }, script: { file: 'own.js' } },
    ),
    'odd.scene': scene({ name: 'What', ui: { kind: 'carousel' } }),
    'broken.scene': '{ "ui": ',
    'both.js': script("  onReady() { this.ui.text = 'a'; }"),
    'own.js': script("  text = 'a';\n  onClick() {}\n  onReady() { this.ui.onClick(() => this.onClick()); }"),
  });
  expect(left.map(({ path, line, text }) => `${path}:${line} ${text}`)).toEqual([
    'odd.scene:0 odd.scene: "What" has a user interface of the kind "carousel", which is not known',
    'both.js:0 is the script of nodes of different kinds: “One” (Label), “Two” (Button). A script can extend only one of their classes',
    "both.js:3 onReady() { this.ui.text = 'a'; }",
    'own.js:3 “text” is now a setting of the Button itself',
    'own.js:4 onClick is now called by the engine when that happens to the Button',
  ]);
  expect([...changed.keys()]).toEqual(['main.scene', 'own.js']);
});

test('a script that others extend is converted with them, and files without elements stay as they are', () => {
  const { changed } = convert({
    'main.scene': scene({ name: 'A', ui: { kind: 'button' }, script: { file: 'scripts/blue.js' } }),
    'other.scene': scene({ name: 'B', sprite: { texture: 'a.png' } }),
    'scripts/blue.js': "import Base from './base';\nexport default class Blue extends Base { onReady() { super.onReady(); this.ui.color = 255; } }\n",
    'scripts/base.js': "import { Node2D } from 'incline';\nexport default class Base extends Node2D { onReady() { this.ui.text = 'a'; } }\n",
    'scripts/math.js': 'export const twice = (x) => 2 * x;\n',
  });
  expect(changed.get('scripts/blue.js')).toContain('extends Base { onReady() { super.onReady(); this.color = 255; } }');
  expect(changed.get('scripts/base.js')).toBe("import { Button } from 'incline';\nexport default class Base extends Button { onReady() { this.text = 'a'; } }\n");
  expect([...changed.keys()].sort()).toEqual(['main.scene', 'scripts/base.js', 'scripts/blue.js']);
  expect(convertProject(new Map([['a.scene', scene({ name: 'A', properties: { ui: 'mine' } })]])).files.size).toBe(0);
});

test('a script without an import, whose class is called like its element, gets the element under another name', () => {
  const { changed } = convert({
    'a.scene': scene(
      { name: 'Go', ui: { kind: 'button' }, script: { file: 'button.js' } },
      { name: 'Stop', ui: { kind: 'button' }, script: { file: 'stop.js' } },
    ),
    'button.js': "export default class Button extends Node2D {\n  onReady() { this.ui.text = 'Go'; }\n}\n",
    'stop.js': "export default class Stop extends Node2D {\n  onReady() { this.ui.text = 'Stop'; }\n}\n",
  });
  expect(changed.get('button.js')).toBe("import { Button as ButtonElement } from 'incline';\n\nexport default class Button extends ButtonElement {\n  onReady() { this.text = 'Go'; }\n}\n");
  expect(changed.get('stop.js')).toBe("export default class Stop extends Button {\n  onReady() { this.text = 'Stop'; }\n}\n");
});
