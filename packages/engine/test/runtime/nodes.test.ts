import { beforeEach, describe, expect, test } from 'vitest';
import { AssetFiles as Assets } from '../../src/runtime/asset-files.ts';
import { Node2D } from '../../src/runtime/node.ts';
import type { NodeDef } from '../../src/runtime/files/scene-file.ts';
import { ScriptError } from '../../src/runtime/script-errors.ts';
import { STEP, startTestGame } from './fakes.ts';

const log: string[] = [];
beforeEach(() => {
  log.length = 0;
});

/** Writes down each hook. */
class Logger extends Node2D {
  override onReady() {
    log.push(`ready ${this.name}`);
  }
  override onUpdate() {
    log.push(`update ${this.name}`);
  }
  override onFixedUpdate() {
    log.push(`fixed ${this.name}`);
  }
  override onDestroy() {
    log.push(`destroy ${this.name}`);
  }
}

const logger = (name: string, ...children: NodeDef[]): NodeDef => ({
  name,
  script: { file: 'logger.ts' },
  children,
});

/** A game whose scripts are `logger.ts` and the given ones. */
const start = (nodes: NodeDef[], scripts: Record<string, unknown> = {}) =>
  startTestGame({ nodes, scripts: { 'logger.ts': Logger, ...scripts } });

describe('hooks', () => {
  test('onReady goes from the children up, once, and the others from the parents down', async () => {
    const { game } = await start([logger('A', logger('B', logger('C')), logger('D')), logger('E')]);
    expect(log).toEqual(['ready C', 'ready B', 'ready D', 'ready A', 'ready E']);
    log.length = 0;
    game.advance(STEP);
    expect(log).toEqual([
      ...['fixed A', 'fixed B', 'fixed C', 'fixed D', 'fixed E'],
      ...['update A', 'update B', 'update C', 'update D', 'update E'],
    ]);
  });

  test('in onReady the whole scene can be found', async () => {
    class Looker extends Node2D {
      override onReady() {
        log.push(String(this.scene.find('Late/Inner')?.name), String(this.parent?.name));
      }
    }
    await start(
      [{ name: 'First', script: { file: 'looker.ts' } }, { name: 'Late', children: [{ name: 'Inner' }] }],
      { 'looker.ts': Looker },
    );
    expect(log).toEqual(['Inner', 'Root']);
  });

  test('a script that throws is reported once, and the others go on', async () => {
    class Broken extends Node2D {
      count = 0;
      override onReady() {
        throw new Error('no ready');
      }
      override onUpdate() {
        this.count += 1;
        throw new Error(`frame ${this.count}`);
      }
    }
    const { game, errors } = await start(
      [{ name: 'Bad', script: { file: 'broken.ts' } }, logger('Good')],
      { 'broken.ts': Broken },
    );
    for (let frame = 0; frame < 3; frame++) game.advance(STEP);
    expect((game.scene.find('Bad') as Broken).count).toBe(3);
    expect(log.filter((line) => line === 'update Good')).toHaveLength(3);
    expect(errors.map((error) => error.message)).toEqual([
      'broken.ts: onReady of "Bad" failed: no ready',
      'broken.ts: onUpdate of "Bad" failed: frame 1',
    ]);
    expect(errors[1]).toBeInstanceOf(ScriptError);
    expect(errors[1]).toMatchObject({ script: 'broken.ts', node: 'Bad', hook: 'onUpdate' });
    expect(errors[1]?.cause).toBeInstanceOf(Error);
  });

  test('two mistakes in one hook are both reported, and so are errors of async hooks', async () => {
    class Broken extends Node2D {
      frame = 0;
      override async onReady() {
        await Promise.resolve();
        throw new Error('late');
      }
      override onUpdate() {
        this.frame += 1;
        if (this.frame === 1) throw new Error('one');
        if (this.frame === 2) throw 'two';
      }
    }
    const { game, errors } = await start([{ name: 'Bad', script: { file: 'b.ts' } }], {
      'b.ts': Broken,
    });
    for (let frame = 0; frame < 4; frame++) game.advance(STEP);
    await new Promise((resolve) => setTimeout(resolve));
    expect(errors.map((error) => error.message.split('failed: ')[1]).sort()).toEqual([
      'late',
      'one',
      'two',
    ]);
  });
});

describe('the tree', () => {
  test('find looks for names on all levels and for paths from the children', async () => {
    const { game } = await start([
      { name: 'House', children: [{ name: 'Door' }] },
      { name: 'House', tags: ['big'], children: [{ name: 'Door', children: [{ name: 'Handle' }] }] },
    ]);
    const { scene } = game;
    expect(scene.find('Handle')?.parent?.name).toBe('Door');
    // The first house has no handle, so the second one is tried.
    expect(scene.find('House/Door/Handle')).toBe(scene.find('Handle'));
    expect(scene.find('Door/Handle')).toBeNull();
    expect(scene.find('House')?.find('Door')).toBe(scene.root.children[0]?.children[0]);
    expect(scene.find('Window')).toBeNull();
    expect(scene.find('House')).not.toBe(scene.find('House')?.find('House'));
  });

  test('tags can be read and changed', async () => {
    const { game } = await start([{ name: 'Coin', tags: ['gold', 'round'] }]);
    const coin = game.scene.find('Coin')!;
    expect(coin.hasTag('gold')).toBe(true);
    expect(coin.hasTag('silver')).toBe(false);
    coin.tags.delete('gold');
    expect(coin.hasTag('gold')).toBe(false);
  });

  test('add moves a node with its children, and refuses loops', async () => {
    const { game } = await start([logger('A', logger('B')), logger('C')]);
    const [a, b, c] = ['A', 'B', 'C'].map((name) => game.scene.find(name)!) as [Node2D, Node2D, Node2D];
    log.length = 0;
    c.add(b);
    expect(b.parent).toBe(c);
    expect(a.children).toEqual([]);
    expect(c.children).toEqual([b]);
    c.add(a);
    game.advance(STEP);
    // Moving is not a new start.
    expect(log).toEqual(['fixed C', 'fixed B', 'fixed A', 'update C', 'update B', 'update A']);
    expect(() => a.add(a)).toThrow('itself or below');
    expect(() => b.add(c)).toThrow('Can\'t add "C" to "B"');
    expect(() => new Node2D('Loose').add(a)).toThrow("isn't in the same scene");
  });

  test('a node built with new comes to life when it is added, children first', async () => {
    const { game } = await start([]);
    const parent = new Logger('P');
    const child = parent.add(new Logger('C'));
    expect(log).toEqual([]);
    expect(() => child.scene).toThrow(`"C" isn't in a scene yet`);
    game.scene.root.add(parent);
    expect(log).toEqual(['ready C', 'ready P']);
    expect(child.scene).toBe(game.scene);
  });

  test('sprite, body and camera say what is missing, and can be asked for', async () => {
    const { game } = await start([{ name: 'Bare' }]);
    const bare = game.scene.find('Bare')!;
    expect([bare.has('body'), bare.has('sprite'), bare.has('camera')]).toEqual([false, false, false]);
    expect(() => bare.body).toThrow('"Bare" has no body');
    expect(() => bare.sprite).toThrow('"Bare" has no sprite');
    expect(() => bare.camera).toThrow('"Bare" has no camera');
  });

  test('a body that is used too early says when it exists', async () => {
    class Hasty extends Node2D {
      override onReady() {
        log.push(String(this.has('body')));
      }
    }
    await start(
      [{ name: 'H', script: { file: 'h.ts' }, body: { shapes: [{ kind: 'circle', radius: 1 }] } }],
      { 'h.ts': Hasty },
    );
    expect(log).toEqual(['true']);
  });
});

describe('spawning', () => {
  test('a node that is spawned in onUpdate is ready at once and updated from the next frame on', async () => {
    class Spawner extends Node2D {
      override onUpdate() {
        if (this.scene.find('New')) return;
        const made = this.scene.spawn(logger('New', logger('Child')));
        log.push(`spawned ${made.name} with ${made.children.length}`);
      }
    }
    const { game } = await start([{ name: 'S', script: { file: 's.ts' } }, logger('Old')], {
      's.ts': Spawner,
    });
    log.length = 0;
    game.advance(STEP);
    expect(log).toEqual([
      ...['fixed Old', 'ready Child', 'ready New', 'spawned New with 1', 'update Old'],
    ]);
    log.length = 0;
    game.advance(0);
    expect(log).toEqual(['update Old', 'update New', 'update Child']);
  });

  test('nodes that are spawned in onReady get their own onReady once', async () => {
    class Spawner extends Node2D {
      override onReady() {
        this.scene.spawn(logger('Top'));
        this.scene.spawn(logger('Below'), { parent: this });
        this.parent?.add(new Logger('Sibling'));
        log.push('ready S');
      }
    }
    const { game, errors } = await start(
      [{ name: 'S', script: { file: 's.ts' } }, logger('Last')],
      { 's.ts': Spawner },
    );
    expect(log).toEqual(['ready Top', 'ready Below', 'ready Sibling', 'ready S', 'ready Last']);
    expect(game.scene.find('S/Below')).not.toBeNull();
    expect(errors).toEqual([]);
  });

  test('spawn puts the node where its options say, and leaves the description alone', async () => {
    const { game } = await start([{ name: 'Holder', position: [5, 0] }]);
    const parent = game.scene.find('Holder')!;
    const def: NodeDef = { name: 'Coin', position: [9, 9], rotation: 1 };
    const node = game.scene.spawn(def, { parent, position: { x: 1, y: 2 }, rotation: 0.5 });
    expect(node.parent).toBe(parent);
    expect(node.worldPosition).toEqual({ x: 6, y: 2 });
    expect(node.rotation).toBe(0.5);
    expect(game.scene.spawn(def).worldPosition).toEqual({ x: 9, y: 9 });
  });

  test('a description with a mistake is refused and leaves nothing behind', async () => {
    const { game, world } = await start([]);
    const spawn = (def: unknown) => () => game.scene.spawn(def as NodeDef);
    expect(spawn({ name: 'X', postion: [0, 0] })).toThrow('scene.spawn: has an unknown key "postion"');
    expect(spawn({ name: 'X', sprite: { texture: 'x.png' } })).toThrow("x.png isn't loaded");
    const body = { shapes: [{ kind: 'circle', radius: 1 }] };
    const refused = { shapes: [{ kind: 'circle', radius: 1, category: 'refused' }] };
    expect(
      spawn({ name: 'X', body, children: [{ name: 'Y', body: refused }] }),
    ).toThrow('scene.spawn: children[0].body: No room left.');
    expect(game.scene.root.children).toEqual([]);
    expect(world.bodies).toEqual([]);
  });

  test('preload brings images and scripts that the scene does not use', async () => {
    const { game, requests } = await startTestGame({
      images: { 'coin.png': [32, 32] },
      scripts: { 'logger.ts': Logger },
    });
    const coin: NodeDef = { ...logger('Coin'), sprite: { texture: 'coin.png' } };
    await Promise.all([game.scene.preload(coin), game.scene.preload(coin)]);
    const node = game.scene.spawn(coin);
    expect(node.sprite.texture).toBe(Assets.texture('coin.png'));
    expect(log).toEqual(['ready Coin']);
    expect(requests.filter((url) => url.endsWith('coin.png'))).toHaveLength(1);
    await expect(game.scene.preload({ name: 'X', sprite: { texture: 'no.png' } })).rejects.toThrow(
      'no.png could not be loaded: the server answered 404. It is used in scene.preload[0].sprite.texture',
    );
  });
});

describe('destroying', () => {
  /** Calls `act` once, in the given hook. */
  function actor(hook: 'onReady' | 'onUpdate' | 'onFixedUpdate' | 'onDestroy', act: (self: Node2D) => void) {
    return class Actor extends Node2D {
      done = false;
      override onReady() {
        this.act('onReady');
      }
      override onUpdate() {
        this.act('onUpdate');
      }
      override onFixedUpdate() {
        this.act('onFixedUpdate');
      }
      override onDestroy() {
        this.act('onDestroy');
      }
      act(now: string) {
        if (now !== hook || this.done) return;
        this.done = true;
        act(this);
      }
    };
  }
  const actorNode: NodeDef = { name: 'Actor', script: { file: 'actor.ts' } };
  const ball: NodeDef = {
    ...logger('Ball', logger('Child')),
    body: { shapes: [{ kind: 'circle', radius: 1 }] },
  };

  test.each(['onUpdate', 'onFixedUpdate'] as const)(
    'in %s, a node, its children and its body go, and get no more hooks',
    async (hook) => {
      const kill = actor(hook, (self) => {
        const target = self.scene.find('Ball')!;
        target.destroy();
        target.destroy();
        log.push(`alive ${target.alive} ${target.children[0]?.alive}`);
        log.push(`found ${self.scene.find('Ball')} ${self.scene.find('Child')}`);
      });
      const { game, world, errors } = await start([actorNode, ball, logger('Other')], {
        'actor.ts': kill,
      });
      const target = game.scene.find('Ball')!;
      log.length = 0;
      game.advance(STEP);
      expect(log.filter((line) => !line.startsWith('fixed'))).toEqual([
        'alive false false',
        'found null null',
        ...(hook === 'onUpdate'
          ? ['update Other', 'destroy Child', 'destroy Ball']
          : ['destroy Child', 'destroy Ball', 'update Other']),
      ]);
      expect(world.bodies).toEqual([]);
      expect(target.body.alive).toBe(false);
      expect(game.scene.root.children).toHaveLength(2);
      log.length = 0;
      game.advance(STEP);
      expect(log).toEqual(['fixed Other', 'update Other']);
      expect(errors).toEqual([]);
    },
  );

  test('a node destroyed in onReady before its own turn gets no hooks at all', async () => {
    const kill = actor('onReady', (self) => self.scene.find('Ball')?.destroy());
    const { game, world } = await start([actorNode, ball], { 'actor.ts': kill });
    expect(log).toEqual([]);
    expect(world.bodies).toEqual([]);
    game.advance(STEP);
    expect(log).toEqual([]);
  });

  test('onDestroy can use the body and the scene, spawn, and destroy others', async () => {
    const last = actor('onDestroy', (self) => {
      log.push(`at ${self.position.x} with ${self.body.alive}`);
      self.scene.spawn(logger('Smoke'));
      self.scene.find('Other')?.destroy();
    });
    const { game, errors } = await start(
      [
        { ...actorNode, position: [4, 0], body: { type: 'static', shapes: [{ kind: 'circle', radius: 1 }] } },
        logger('Other'),
      ],
      { 'actor.ts': last },
    );
    game.scene.find('Actor')?.destroy();
    log.length = 0;
    game.advance(0);
    expect(log).toEqual(['update Other', 'at 4 with true', 'ready Smoke', 'destroy Other']);
    expect(game.scene.root.children.map((node) => node.name)).toEqual(['Smoke']);
    expect(errors).toEqual([]);
  });

  test('a node that destroys itself in every hook leaves once', async () => {
    class Doomed extends Logger {
      override onUpdate() {
        super.onUpdate();
        this.destroy();
      }
      override onDestroy() {
        super.onDestroy();
        this.destroy();
      }
    }
    const { game } = await start([{ name: 'D', script: { file: 'd.ts' } }], { 'd.ts': Doomed });
    game.advance(0);
    game.advance(0);
    expect(log).toEqual(['ready D', 'update D', 'destroy D']);
  });

  test('a child and its parent destroyed in the same frame both leave once', async () => {
    const kill = actor('onUpdate', (self) => {
      self.scene.find('Child')?.destroy();
      self.scene.find('Ball')?.destroy();
    });
    const { game } = await start([actorNode, ball], { 'actor.ts': kill });
    log.length = 0;
    game.advance(0);
    expect(log).toEqual(['destroy Child', 'destroy Ball']);
  });

  test('a child that is moved out before its parent is destroyed lives on', async () => {
    const kill = actor('onUpdate', (self) => {
      const target = self.scene.find('Ball')!;
      self.scene.root.add(target.find('Child')!);
      target.destroy();
      expect(() => target.add(new Node2D('Late'))).toThrow('"Ball" has been destroyed');
      expect(() => self.add(target)).toThrow('"Ball" has been destroyed');
    });
    const { game, errors } = await start([actorNode, ball], { 'actor.ts': kill });
    log.length = 0;
    game.advance(0);
    game.advance(0);
    expect(errors).toEqual([]);
    expect(log).toEqual(['update Child', 'destroy Ball', 'update Child']);
  });

  test('moving a node to a later parent during onUpdate updates each node once', async () => {
    const move = actor('onUpdate', (self) => self.scene.find('Z')?.add(self.scene.find('A')!));
    const { game } = await start([actorNode, logger('A'), logger('B'), logger('Z')], {
      'actor.ts': move,
    });
    log.length = 0;
    game.advance(0);
    expect(log.sort()).toEqual(['update A', 'update B', 'update Z']);
  });

  test('inside contact listeners it waits until all listeners have run', async () => {
    const { game, world, errors } = await start([ball, { ...ball, name: 'Wall', children: [] }]);
    const [one, wall] = [game.scene.find('Ball')!, game.scene.find('Wall')!];
    let ended = 0;
    one.body.onContact((other) => {
      log.push('one');
      one.destroy();
      other.destroy();
      expect(world.bodies).toHaveLength(2);
    });
    one.body.onContact(() => log.push('not called any more'));
    wall.body.onContact(() => log.push('not called either'));
    wall.body.onContactEnd(() => (ended += 1));
    log.length = 0;
    world.touch(one.body, wall.body);
    game.advance(STEP);
    expect(log.slice(0, 5)).toEqual([
      ...['fixed Ball', 'fixed Child', 'fixed Wall', 'one', 'destroy Child'],
    ]);
    expect(world.bodies).toEqual([]);
    expect(ended).toBe(0);
    expect(errors).toEqual([]);
  });

  test('a contact listener that throws is reported, and the others still run', async () => {
    const { game, world, errors } = await start([ball, { ...ball, name: 'Wall', children: [] }]);
    const [one, wall] = [game.scene.find('Ball')!, game.scene.find('Wall')!];
    one.body.onContact(() => {
      throw new Error('ouch');
    });
    const stop = one.body.onContact((other) => log.push(`touched ${other.name}`));
    log.length = 0;
    world.touch(one.body, wall.body);
    game.advance(STEP);
    expect(log).toContain('touched Wall');
    expect(errors.map((error) => error.message)).toEqual([
      'logger.ts: onContact of "Ball" failed: ouch',
    ]);
    stop();
    log.length = 0;
    world.touch(one.body, wall.body);
    game.advance(STEP);
    expect(log).not.toContain('touched Wall');
  });

  test('the root stays', async () => {
    const { game } = await start([]);
    expect(() => game.scene.root.destroy()).toThrow("can't be destroyed");
  });
});

test('nodes keep the values that the scene gives them, also over those of a prefab', async () => {
  const points = [{ x: 1, y: 2 }];
  const prefab = { format: 1, node: { name: 'Lift', properties: { speed: 1, points, label: 'up' } } };
  const { game } = await startTestGame({
    nodes: [{ name: 'A', prefab: 'lift.prefab', properties: { speed: 3 } }, { name: 'B', prefab: 'lift.prefab' }, { name: 'C' }],
    files: { 'lift.prefab': JSON.stringify(prefab) },
  });
  const [a, b, c] = ['A', 'B', 'C'].map((name) => game.scene.find(name)!);
  expect(a!.properties).toEqual({ speed: 3, points, label: 'up' });
  expect(c!.properties).toEqual({});
  // Each node has its own.
  a!.properties.points[0].x = 9;
  expect(b!.properties).toEqual({ speed: 1, points, label: 'up' });
});

describe('parts that are turned off', () => {
  const crate: NodeDef = { name: 'Crate', sprite: { texture: 'crate.png' }, body: { shapes: [{ kind: 'box', width: 1, height: 1 }] }, script: { file: 'logger.ts' } };

  test('are left out of the game, and nothing is loaded for them', async () => {
    const { game } = await startTestGame({ nodes: [{ ...crate, off: ['body', 'sprite', 'script'] }], });
    const node = game.scene.find('Crate')!;
    expect(node).toBeInstanceOf(Node2D);
    expect([node.has('sprite'), node.has('body')]).toEqual([false, false]);
  });

  test('come back with their settings, and a prefab can be told which ones to leave out', async () => {
    const { game } = await startTestGame({
      nodes: [{ name: 'One', prefab: 'crate.prefab', off: [] }, { name: 'Two', prefab: 'crate.prefab' }],
      files: { 'crate.prefab': JSON.stringify({ format: 1, node: { ...crate, off: ['body'] } }) },
      images: { 'crate.png': [32, 32] },
      scripts: { 'logger.ts': Logger },
    });
    expect(game.scene.find('One')!.has('body')).toBe(true);
    expect(game.scene.find('Two')!.has('body')).toBe(false);
  });

  test('have to be known', async () => {
    await expect(startTestGame({ nodes: [{ name: 'Odd', off: ['bodies'] } as unknown as NodeDef] })).rejects.toThrow(/nodes\[0\]\.off\[0\]/);
  });
});
