// The player of the platformer: runs, jumps and collects coins.

/** The parts of its picture. */
const IDLE = { x: 0, y: 0, width: 32, height: 56 };
const RUN = [
  { x: 32, y: 0, width: 32, height: 56 },
  { x: 64, y: 0, width: 32, height: 56 },
];
const AIR = { x: 96, y: 0, width: 32, height: 56 };

/** What the player can stand on. The player itself is not in it, so rays don't hit it. */
const SOLID = { collidesWith: ['World', 'Crate'] };
/** Meters from the center of the body to its feet. */
const FEET = 0.875;
/** m/s. Coming down slower than this is no landing. */
const SOFTEST_LANDING = 3;

/** Runs and jumps by the actions of the project, and is carried along by what it stands on. */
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
    const flying = this.ground === null;
    this.ground = this.findGround();
    if (flying && this.ground !== null && velocity.y > SOFTEST_LANDING) {
      Audio.playOneShot('sounds/land.wav', Math.min(velocity.y / 15, 1));
    }
    const carried = this.ground?.has('body') ? this.ground.body.velocity.x : 0;
    const missing = Input.axis('move_x') * this.speed + carried - velocity.x;
    const most = this.acceleration * dt;
    velocity.x += Math.max(-most, Math.min(most, missing));

    if (this.ground !== null && Input.pressed('jump')) {
      velocity.y = 0;
      this.body.applyImpulse(0, -this.jumpForce);
      Audio.play('sounds/jump.wav', { vary: { pitch: 0.05 } });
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
    const stride = Math.floor(this.strides);
    this.strides += Math.abs(this.body.velocity.x) * dt;
    // Every other picture has a foot on the ground.
    if (this.ground !== null && direction !== 0 && Math.floor(this.strides / 2) > Math.floor(stride / 2)) {
      Audio.play('sounds/step.wav', { vary: { pitch: 0.2, volume: 0.3 }, volume: 0.7 });
    }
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
    Audio.playOneShot('sounds/coin.wav');
    const slot = this.scene.find('Coins')?.children.find(({ sprite }) => sprite.alpha < 1);
    if (slot) slot.sprite.alpha = 1;
  }
}
