import { expose, Input, Node2D, NodePool, Physics } from 'incline';
import { type Exposed, exposedFields } from '../../src/runtime/expose.ts';
import type { NodeDef } from '../../src/runtime/files/scene-file.ts';
import { describe, expect, test } from 'vitest';
import { STEP, startTestGame } from './fakes.ts';

// The script of the editor design, word for word.
class Player extends Node2D {
  @expose speed = 6.9;
  @expose jumpForce = 15;
  private grounded = false;
  override onReady() {
    this.body.onContact((other) => { if (other.hasTag('ground')) this.grounded = true; });
  }
  // @ts-ignore: this repository's settings complain that dt isn't used.
  override onUpdate(dt: number) {
    const dir = Input.axis('move_x');
    this.body.velocity.x = dir * this.speed;
    if (Input.pressed('jump') && this.grounded) { this.body.applyImpulse(0, -this.jumpForce); this.grounded = false; }
    this.sprite.flipX = dir < 0;
  }
}

function startPlayer() {
  return startTestGame({
    project: {
      world: { gravity: [0, 0] },
      input: {
        actions: {
          move_x: { kind: 'axis', negative: ['KeyA', 'ArrowLeft'], positive: ['KeyD'] },
          jump: { kind: 'button', bindings: ['Space'] },
        },
      },
    },
    images: { 'images/player.png': [64, 32] },
    scripts: { 'scripts/player.ts': Player },
    nodes: [
      {
        name: 'Player',
        sprite: { texture: 'images/player.png' },
        body: { shapes: [{ kind: 'circle', radius: 0.5 }] },
        script: { file: 'scripts/player.ts', props: { speed: 3 } },
      },
      {
        name: 'Ground',
        tags: ['ground'],
        body: { type: 'static', shapes: [{ kind: 'box', width: 10, height: 1 }] },
      },
    ],
  });
}

test('the script of the editor design runs as written', async () => {
  const { game, world, window, renderer, errors } = await startPlayer();
  const player = game.scene.find('Player') as Player;
  expect(player).toBeInstanceOf(Player);
  expect(player.speed).toBe(3);
  expect(player.jumpForce).toBe(15);

  window.key('keydown', 'ArrowLeft');
  game.advance(STEP);
  expect(player.body.velocity.x).toBe(-3);
  expect(renderer.lastFrame.sprites[0]).toMatchObject({ flipX: true, width: 2, height: 1 });

  window.key('keydown', 'Space');
  game.advance(STEP);
  expect(player.body.velocity.y).toBe(0);
  window.key('keyup', 'Space');

  world.touch(player.body, game.scene.find('Ground')!.body);
  game.advance(STEP);
  window.key('keydown', 'Space');
  game.advance(STEP);
  expect(player.body.velocity.y).toBe(-15);
  game.advance(STEP);
  expect(player.body.velocity.y).toBe(-15);
  expect(errors).toEqual([]);
});

test('exposed fields are listed with those of the classes above first, each once', () => {
  class Runner extends Player {
    @expose stamina = 1;
    @expose override speed = 9;
  }
  class Plain extends Runner {}
  expect(exposedFields(Player)).toEqual(['speed', 'jumpForce']);
  expect(exposedFields(Runner)).toEqual(['speed', 'jumpForce', 'stamina']);
  expect(exposedFields(Plain)).toEqual(['speed', 'jumpForce', 'stamina']);
  expect(exposedFields(Node2D)).toEqual([]);
  expect(new Runner().speed).toBe(9);
});

test('static exposed works without decorators, as a list or with settings, beside @expose', async () => {
  class Listed extends Node2D {
    static override exposed: Exposed = ['speed'];
    speed = 1;
  }
  class Mixed extends Listed {
    static override exposed: Exposed = { range: { min: 0, max: 10 } };
    range = 2;
    @expose lives = 3;
  }
  class Plain extends Mixed {}
  expect(exposedFields(Listed)).toEqual(['speed']);
  expect(exposedFields(Mixed)).toEqual(['speed', 'lives', 'range']);
  expect(exposedFields(Plain)).toEqual(['speed', 'lives', 'range']);

  const { game } = await startTestGame({
    scripts: { 'mixed.js': Mixed },
    nodes: [{ name: 'M', script: { file: 'mixed.js', props: { speed: 5, range: 7 } } }],
  });
  expect(game.scene.find('M')).toMatchObject({ speed: 5, range: 7, lives: 3 });
});

test('static exposed with something else in it says what it must be', () => {
  for (const exposed of ['speed', [1], 5]) {
    class Wrong extends Node2D {
      static override exposed = exposed as never;
    }
    expect(() => exposedFields(Wrong)).toThrow('"static exposed" of Wrong must be a list');
  }
});

test('Physics is the world of the running scene, also after a restart', async () => {
  const { game, worlds } = await startTestGame();
  expect(Physics.gravity).toBe(worlds[0]!.gravity);
  expect(Physics.raycast(0, 0, 1, 0)).toBeNull();
  await game.restart();
  expect(Physics.gravity).toBe(worlds[1]!.gravity);
  game.destroy();
  expect(() => Physics.gravity).toThrow('Physics can only be used while a game runs');
});

test('@expose refuses what a scene file could not set', () => {
  expect(() => {
    class Secret extends Node2D {
      @expose #hidden = 1;
      override onReady() {
        this.#hidden += 1;
      }
    }
    return Secret;
  }).toThrow('"#hidden" is a # private field');
  expect(() => {
    class Shared extends Node2D {
      @expose static count = 1;
    }
    return Shared;
  }).toThrow('"count" is static');
});

test('a prop that the script does not expose is an error that names it and what there is', async () => {
  const start = (props: Record<string, unknown>) =>
    startTestGame({
      scripts: { 'scripts/player.ts': Player },
      nodes: [{ name: 'P', script: { file: 'scripts/player.ts', props } }],
    });
  await expect(start({ sped: 1 })).rejects.toThrow(
    'scenes/test.scene: nodes[0].script.props.sped is not a field that scripts/player.ts exposes. ' +
      'It exposes: speed, jumpForce',
  );
  await expect(start({ grounded: true })).rejects.toThrow('nodes[0].script.props.grounded');
  await expect(start({ speed: 'fast' })).rejects.toThrow(
    'nodes[0].script.props.speed must be a number, like its initial value 6.9',
  );
});

test('nodes made from the same scene do not share the lists in their props', async () => {
  class Bag extends Node2D {
    @expose items: string[] = [];
    override onReady() {
      this.items.push('sword');
    }
  }
  const { game } = await startTestGame({
    scripts: { 'bag.ts': Bag },
    nodes: [{ name: 'Bag', script: { file: 'bag.ts', props: { items: ['coin'] } } }],
  });
  await game.restart();
  expect((game.scene.find('Bag') as Bag).items).toEqual(['coin', 'sword']);
});

describe('a field for a node', () => {
  class Guard extends Node2D {
    @expose({ type: 'node' }) target: Node2D | null = null;
    @expose({ type: 'node' }) byName = '';
    seen: string[] = [];
    override onReady() {
      this.seen.push(this.target?.name ?? 'nobody');
    }
  }
  /** As CoffeeScript writes its classes, with `static exposed` and the first value in the class. */
  class Listed extends Node2D {
    static override exposed: Exposed = { target: { type: 'node' } };
    declare target: Node2D | null;
  }
  Object.assign(Listed.prototype, { target: null });
  const scripts = { 'guard.ts': Guard, 'listed.coffee': Listed };
  const guard = (name: string, props: object, file = 'guard.ts'): NodeDef => ({ name, script: { file, props: props as Record<string, unknown> } });

  test('holds the node that the scene names, from onReady on', async () => {
    const { game, errors } = await startTestGame({
      scripts,
      nodes: [
        guard('A', { target: 'House/Door' }), guard('B', { target: 'Door', byName: 'House/Door' }), guard('C', {}), guard('D', { target: 'Door' }, 'listed.coffee'),
        { name: 'House', children: [{ name: 'Door' }] },
      ],
    });
    const { scene } = game;
    const door = scene.find('Door');
    expect(door).not.toBeNull();
    for (const name of ['A', 'B', 'D']) expect((scene.find(name) as Guard).target, name).toBe(door);
    expect((scene.find('A') as Guard).seen).toEqual(['Door']);
    // A text to start with says that the script wants the name.
    expect((scene.find('B') as Guard).byName).toBe('House/Door');
    expect((scene.find('C') as Guard).target).toBeNull();
    expect((scene.find('C') as Guard).seen).toEqual(['nobody']);
    expect(errors).toEqual([]);
  });

  test('finds what is near first, so that each instance of a prefab has its own', async () => {
    const { game } = await startTestGame({
      scripts,
      files: { 'post.prefab': JSON.stringify({ format: 1, node: { name: 'Post', children: [guard('Guard', { target: 'Lamp' }), { name: 'Lamp' }] } }) },
      nodes: [{ name: 'Lamp' }, { name: 'One', prefab: 'post.prefab' }, { name: 'Two', prefab: 'post.prefab' }],
    });
    for (const name of ['One', 'Two']) {
      expect((game.scene.find(`${name}/Guard`) as Guard).target).toBe(game.scene.find(`${name}/Lamp`));
    }
  });

  test('says which name is wrong, and where', async () => {
    const start = (target: unknown) => startTestGame({ scripts, nodes: [guard('A', { target })] });
    await expect(start('Door')).rejects.toThrow('scenes/test.scene: nodes[0].script.props.target names the node "Door", which isn\'t in the scene');
    await expect(start('Door')).rejects.toMatchObject({ unknown: { kind: 'node', name: 'Door' } });
    await expect(start(5)).rejects.toThrow('nodes[0].script.props.target must be the name of a node');
  });

  test('takes a node or a name when a script makes the node, also from a pool', async () => {
    const { game } = await startTestGame({ scripts, nodes: [guard('First', { target: 'Door' }), { name: 'Door' }, { name: 'Gate' }] });
    const { scene } = game;
    const [door, gate] = [scene.find('Door'), scene.find('Gate')];
    const what = guard('Made', { target: 'Door' });
    expect(scene.spawn<Guard>(what).target).toBe(door);
    expect(scene.spawn<Guard>(what, { props: { target: 'Gate' } }).target).toBe(gate);
    expect(scene.spawn<Guard>(what, { props: { target: gate } }).target).toBe(gate);
    expect(scene.spawn<Guard>(what, { props: { target: null } }).target).toBeNull();

    const pool = new NodePool<Guard>(what, { size: 1, max: 1 });
    for (const [props, expected] of [[{}, door], [{ target: 'Gate' }, gate], [{ target: gate }, gate], [{ target: null }, null], [{}, door]] as const) {
      const taken = pool.take({ props })!;
      expect(taken.target).toBe(expected);
      expect(taken.seen.at(-1)).toBe(expected?.name ?? 'nobody');
      taken.destroy();
      game.advance(STEP);
    }
  });
});

describe('a field for a color', () => {
  class Lamp extends Node2D {
    @expose({ type: 'color' }) color = 0xffd342;
    @expose({ type: 'color' }) written = '#FFD342';
    @expose count = 1;
  }
  const start = (props: Record<string, unknown>) => startTestGame({ scripts: { 'lamp.ts': Lamp }, nodes: [{ name: 'Lamp', script: { file: 'lamp.ts', props } }] });

  test('can be written as in the rest of the file, and the script gets what it starts with', async () => {
    for (const [color, expected] of [['#FFFFFF', 0xffffff], ['#0a0B0c', 0x0a0b0c], [255, 255]] as const) {
      const { game } = await start({ color, written: '#FFFFFF' });
      expect(game.scene.find('Lamp')).toMatchObject({ color: expected, written: '#FFFFFF' });
    }
  });

  test('says what a color looks like, and is no way to write other numbers', async () => {
    await expect(start({ color: 'white' })).rejects.toThrow('nodes[0].script.props.color must be a color such as "#FF8800"');
    await expect(start({ color: true })).rejects.toThrow('nodes[0].script.props.color must be a color such as "#FF8800"');
    await expect(start({ count: '#FFFFFF' })).rejects.toThrow('nodes[0].script.props.count must be a number, like its initial value 1');
  });

  test('is the same when a script makes the node, also from a pool', async () => {
    const { game } = await start({});
    const what = { name: 'Made', script: { file: 'lamp.ts', props: { color: '#000001' } } };
    expect(game.scene.spawn<Lamp>(what).color).toBe(1);
    expect(game.scene.spawn<Lamp>(what, { props: { color: '#000002' } }).color).toBe(2);
    expect(new NodePool<Lamp>(what).take({ props: { color: '#000003' } })!.color).toBe(3);
  });
});
