import { expose, Input, Node2D, Physics } from 'incline';

const IDLE = { x: 0, y: 0, width: 32, height: 56 };
const RUN = [
  { x: 32, y: 0, width: 32, height: 56 },
  { x: 64, y: 0, width: 32, height: 56 },
];
const AIR = { x: 96, y: 0, width: 32, height: 56 };

/** What the player can stand on. The player itself is not in it, so rays don't hit it. */
const SOLID = ['World', 'Crate'];
/** Meters from the center of the body to its feet. */
const FEET = 0.875;

export default class Player extends Node2D {
  /** m/s. */
  @expose speed = 6.9;
  /** Newton seconds. */
  @expose jumpForce = 20;
  /** m/s². */
  @expose acceleration = 60;
  /** Below this height, the player starts again. */
  @expose fallLimit = 26;

  private start = { x: 0, y: 0 };
  private ground: Node2D | null = null;
  private strides = 0;

  override onReady() {
    this.start = this.worldPosition;
    this.body.onContact((other) => {
      if (other.hasTag('coin')) this.collect(other);
    });
  }

  override onFixedUpdate(dt: number) {
    const { velocity } = this.body;
    this.ground = this.findGround();
    const carried = this.ground?.has('body') ? this.ground.body.velocity.x : 0;
    const missing = Input.axis('move_x') * this.speed + carried - velocity.x;
    const most = this.acceleration * dt;
    velocity.x += Math.max(-most, Math.min(most, missing));

    if (this.ground !== null && Input.pressed('jump')) {
      velocity.y = 0;
      this.body.applyImpulse(0, -this.jumpForce);
    }
    if (this.position.y > this.fallLimit) {
      this.body.teleport(this.start.x, this.start.y);
      velocity.x = 0;
      velocity.y = 0;
    }
  }

  override onUpdate(dt: number) {
    const direction = Input.axis('move_x');
    if (direction !== 0) this.sprite.flipX = direction < 0;
    this.strides += Math.abs(this.body.velocity.x) * dt;
    if (this.ground === null) this.sprite.frame = AIR;
    else if (direction === 0) this.sprite.frame = IDLE;
    else this.sprite.frame = RUN[Math.floor(this.strides) % RUN.length]!;
  }

  /** Looks a little below the feet: left, middle and right. */
  private findGround(): Node2D | null {
    const { x, y } = this.body.position;
    for (const side of [0, -0.35, 0.35]) {
      const hit = Physics.raycast(x + side, y, x + side, y + FEET + 0.1, SOLID);
      if (hit !== null && hit.normal.y < -0.5) return hit.other;
    }
    return null;
  }

  /** Lights up the next coin at the top of the screen. */
  private collect(coin: Node2D) {
    coin.destroy();
    const slot = this.scene.find('Coins')?.children.find(({ sprite }) => sprite.alpha < 1);
    if (slot) slot.sprite.alpha = 1;
  }
}
