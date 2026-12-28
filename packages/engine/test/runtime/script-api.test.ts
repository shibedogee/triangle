import { expose, exposedFields, Input, Node2D } from 'triangle';
import { expect, test } from 'vitest';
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
          jump: { kind: 'button', keys: ['Space'] },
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
      // @ts-expect-error The compiler refuses it too.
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
