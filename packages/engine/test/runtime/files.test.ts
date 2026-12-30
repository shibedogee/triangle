import { describe, expect, test } from 'vitest';
import { FileError } from '../../src/runtime/files/check.ts';
import { readProject } from '../../src/runtime/files/project-file.ts';
import { readScene } from '../../src/runtime/files/scene-file.ts';
import { projectFile, sceneFile } from './fakes.ts';

const FILE = 'scenes/level_01.scene';

const readNodes = (...nodes: unknown[]) => () => readScene({ ...sceneFile([]), nodes }, FILE);
const readShape = (shape: unknown) => readNodes({ name: 'A', body: { shapes: [shape] } });
const readWith = (changes: object) => () => readProject({ ...projectFile(), ...changes });

describe('scene files', () => {
  test('a file that uses everything is accepted', () => {
    const scene = sceneFile([
      {
        name: 'Player',
        tags: ['hero'],
        position: [1, -2.5],
        rotation: 0.5,
        scale: [1, 1],
        layer: 'Front',
        z: -1,
        visible: false,
        sprite: {
          texture: 'a.png',
          frame: { x: 0, y: 16, width: 16, height: 16 },
          size: [1, 2],
          anchor: [0.5, 1],
          flipX: true,
          flipY: false,
          tint: '#ff00AA',
          alpha: 0.5,
        },
        body: {
          type: 'kinematic',
          fixedRotation: true,
          bullet: true,
          gravityScale: -1,
          linearDamping: 0,
          angularDamping: 1,
          canSleep: false,
          shapes: [
            { kind: 'box', width: 1, height: 1, offset: [0, 1], angle: 1, density: 0 },
            { kind: 'circle', radius: 1, friction: 0, bounce: 1, trigger: true },
            { kind: 'capsule', radius: 1, height: 2.5, category: 'A', collidesWith: [] },
            { kind: 'polygon', points: [[0, 0], [1, 0], [0, 1]] },
            { kind: 'chain', loop: true, points: [[0, 0], [1, 0], [1, 1], [0, 1]] },
          ],
        },
        script: { file: 'a.ts', props: { any: [{ thing: null }] } },
        children: [
          {
            name: 'Camera',
            camera: {
              zoom: 2,
              follow: 'Player',
              smoothing: 0.1,
              limits: { x: -1, y: -1, width: 9, height: 9 },
            },
          },
        ],
      },
    ]);
    expect(readScene(JSON.parse(JSON.stringify(scene)), FILE)).toEqual(scene);
  });

  test('a mistake names the file and the place in it', () => {
    const circle = { kind: 'circle', radius: 0 };
    const nodes = [{ name: 'A' }, { name: 'B' }, { name: 'C' }, { name: 'D', body: { shapes: [circle] } }];
    const read = readNodes(...nodes);
    expect(read).toThrow(FileError);
    expect(read).toThrow(
      /^scenes\/level_01\.scene: nodes\[3\]\.body\.shapes\[0\]\.radius must be a positive number$/,
    );
  });

  test.each([
    ['an unknown key', { name: 'A', postion: [0, 0] }, 'nodes[0] has an unknown key "postion". The known keys are: name, type, tags, position'],
    ['a missing name', {}, 'nodes[0].name is missing'],
    ['a name that looks like a path', { name: 'a/b' }, 'nodes[0].name must not contain "/"'],
    ['a point with 3 numbers', { name: 'A', position: [1, 2, 3] }, 'nodes[0].position must be a list of 2 numbers'],
    ['a point with a text', { name: 'A', position: [1, '2'] }, 'nodes[0].position[1] must be a number'],
    ['a scaled body', { name: 'A', scale: [2, 1], body: { shapes: [{ kind: 'circle', radius: 1 }] } }, 'nodes[0].scale must be [1, 1] or left out on a node with a body'],
    ['a body without shapes', { name: 'A', body: { shapes: [] } }, 'nodes[0].body.shapes must have at least 1 item'],
    ['a color by name', { name: 'A', sprite: { texture: 'a', tint: 'red' } }, 'nodes[0].sprite.tint must be a color such as "#FF8800"'],
    ['too much alpha', { name: 'A', sprite: { texture: 'a', alpha: 2 } }, 'nodes[0].sprite.alpha must be a number from 0 to 1'],
    ['no camera zoom', { name: 'A', camera: { zoom: 0 } }, 'nodes[0].camera.zoom must be a positive number'],
    ['a mistake far down', { name: 'A', children: [{ name: 'B' }, { name: 'C', script: {} }] }, 'nodes[0].children[1].script.file is missing'],
    ['no object', 'A', 'nodes[0] must be an object'],
  ])('%s', (_name, node, message) => {
    expect(readNodes(node)).toThrow(`${FILE}: ${message}`);
  });

  test.each([
    [{ kind: 'triangle' }, '.kind must be one of "box", "circle", "capsule", "polygon", "chain"'],
    [{ radius: 1 }, '.kind must be one of'],
    [{ kind: 'box', width: 1, height: 1, radius: 1 }, ' has an unknown key "radius"'],
    [{ kind: 'capsule', radius: 1, height: 1.5 }, '.height must be at least twice the radius'],
    [{ kind: 'polygon', points: [[0, 0], [1, 1]] }, '.points must have at least 3 items'],
    [{ kind: 'chain', points: [[0, 0]] }, '.points must have at least 2 items'],
    [{ kind: 'circle', radius: 1, friction: -1 }, '.friction must be 0 or more'],
    [{ kind: 'circle', radius: 1, collidesWith: 'all' }, '.collidesWith must be a list'],
  ])('shape %o', (shape, message) => {
    expect(readShape(shape)).toThrow(`${FILE}: nodes[0].body.shapes[0]${message}`);
  });

  test.each([
    [{ kind: 'gear' }, '.kind must be one of "revolute", "distance", "prismatic", "weld", "wheel", "mouse"'],
    [{ kind: 'weld', a: 'B' }, ' has an unknown key "a"'],
    [{ kind: 'weld', b: 3 }, '.b must be a text'],
    [{ kind: 'revolute', limits: [1, -1] }, '.limits must go from the smaller to the larger number, but they are 1 and -1'],
    [{ kind: 'revolute', motor: { speed: 1 } }, '.motor.maxTorque is missing'],
    [{ kind: 'distance' }, ' needs "b", the name of the other node, or "anchorB"'],
    [{ kind: 'prismatic' }, '.axis is missing'],
    [{ kind: 'prismatic', axis: [0, 0] }, '.axis must have a direction, but is [0, 0]'],
    [{ kind: 'mouse', b: 'B' }, '.b must be left out'],
  ])('joint %o', (joint, message) => {
    expect(readNodes({ name: 'A', body: { shapes: [{ kind: 'circle', radius: 1 }], joints: [joint] } })).toThrow(`${FILE}: nodes[0].body.joints[0]${message}`);
  });

  test('the file itself has a format and known keys', () => {
    expect(() => readScene({ ...sceneFile([]), format: 2 }, FILE)).toThrow(`${FILE}: format must be 1`);
    expect(() => readScene({ ...sceneFile([]), node: [] }, FILE)).toThrow(`${FILE}: has an unknown key "node"`);
    expect(() => readScene([], FILE)).toThrow(`${FILE}: must be an object`);
  });
});

describe('project files', () => {
  test('what is left out gets its default value', () => {
    expect(readProject(projectFile())).toEqual({
      name: 'Test',
      version: '1.0',
      id: 'Test',
      files: [],
      packed: new Map(),
      text: { font: 'sans-serif' },
      startScene: 'scenes/test.scene',
      audio: { clips: {}, buses: { Music: {}, SFX: {} }, master: {} },
      display: { width: 1280, height: 720, background: 0, aspect: 'forced', cropLimit: 0.07, beyondLimit: 'black', wholeScale: false, frameRate: Infinity },
      rendering: { renderer: 'auto', textureFilter: 'nearest', snapToPixels: false, antialias: false, spritesPerBatch: 4096 },
      world: { pixelsPerMeter: 32, gravity: [0, 9.81], subSteps: 4 },
      layers: new Map(),
      actions: {},
    });
  });

  test('what is there is taken over', () => {
    const actions = {
      move: { kind: 'axis', negative: ['KeyA'], positive: ['KeyD'], analog: [{ gamepadAxis: 0 }] },
      jump: { kind: 'button', bindings: ['Space', 'Digit1', { gamepadButton: 0 }, { mouse: 2 }, { touch: 'left' }] },
    } as const;
    const project = readWith({
      display: { width: 640, height: 360, background: '#123456', aspect: 'adaptive', cropLimit: 0, beyondLimit: 'extend' },
      rendering: { renderer: 'webgl2', textureFilter: 'linear' },
      world: { pixelsPerMeter: 16, gravity: [1, 2], subSteps: 8 },
      layers: [{ name: 'Back', z: -5 }],
      input: { actions },
    })();
    expect(project).toMatchObject({
      display: { width: 640, height: 360, background: 0x123456, aspect: 'adaptive', cropLimit: 0, beyondLimit: 'extend' },
      rendering: { renderer: 'webgl2', textureFilter: 'linear' },
      world: { pixelsPerMeter: 16, gravity: [1, 2], subSteps: 8 },
      actions,
    });
    expect(project.layers.get('Back')).toEqual({ z: -5, sortBy: 'z' });
  });

  test.each([
    [{ startScene: undefined }, 'startScene is missing'],
    [{ display: { widht: 1 } }, 'display has an unknown key "widht"'],
    [{ display: { aspect: 'wide' } }, 'display.aspect must be one of "forced", "adaptive"'],
    [{ display: { cropLimit: 0.3 } }, 'display.cropLimit must be a number from 0 to 0.25'],
    [{ display: { beyondLimit: 'crop' } }, 'display.beyondLimit must be one of "black", "extend"'],
    [{ rendering: { renderer: 'opengl' } }, 'rendering.renderer must be one of "auto", "webgpu", "webgl2"'],
    [{ world: { subSteps: 1.5 } }, 'world.subSteps must be a whole number of at least 1'],
    [{ layers: [{ name: 'A', z: 1 }, { name: 'A', z: 2 }] }, 'layers[1].name "A" is used twice'],
    [{ input: { actions: { jump: { kind: 'key' } } } }, 'input.actions.jump.kind must be one of "button", "axis"'],
    [{ input: { actions: { jump: { kind: 'button', bindings: ['a'] } } } }, 'input.actions.jump.bindings[0] must be a KeyboardEvent.code'],
    [{ input: { actions: { jump: { kind: 'button', bindings: [{ gamepadButton: 17 }] } } } }, 'input.actions.jump.bindings[0].gamepadButton must be a whole number from 0 to 16'],
    [{ input: { actions: { jump: { kind: 'button', bindings: [{ gamepadAxis: 0 }] } } } }, 'input.actions.jump.bindings[0] is a stick, which only an axis can have'],
    [{ input: { actions: { jump: { kind: 'button', bindings: [{ button: 0 }] } } } }, 'input.actions.jump.bindings[0] must be a key such as "KeyA", or an object with one of: key, mouse'],
    [{ input: { actions: { x: { kind: 'axis', analog: ['KeyA'] } } } }, 'input.actions.x.analog[0] must be a stick'],
    [{ input: { actions: { x: { kind: 'axis', bindings: [] } } } }, 'input.actions.x has an unknown key "bindings"'],
  ])('%j', (changes, message) => {
    expect(readWith(changes)).toThrow(`project.triangle: ${message}`);
  });
});
