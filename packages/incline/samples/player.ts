import { Audio, Effects, Game, Input, Node2D, Physics, Scenes, Signal, expose } from 'incline';

export default class Player extends Node2D {
  @expose speed = 6.9;
  @expose({ min: 0, max: 30, unit: 'N s' }) jumpForce = 15;
  readonly died = new Signal<number>();
  private grounded = false;

  override onReady() {
    this.body.onContact((other, contact) => {
      if (other.hasTag('ground') && contact.normal.y > 0.5) this.grounded = true;
    });
    this.body.onHit((_, hit) => Audio.play('land.wav', { at: this, volume: hit.speed / 10 }));
  }

  override onUpdate() {
    const dir = Input.axis('move_x');
    this.body.velocity.x = dir * this.speed;
    if (Input.pressed('jump') && this.grounded) {
      this.body.applyImpulse(0, -this.jumpForce);
      Audio.play('jump.wav', { vary: { pitch: 0.1 } });
      this.grounded = false;
    }
    if (dir !== 0) this.sprite.flipX = dir < 0;
    void this.animator.play(this.grounded ? (dir === 0 ? 'idle' : 'run') : 'jump');
  }

  async hurt() {
    const flash = this.effects.add(Effects.flash({ color: 0xffffff, amount: 1 }));
    this.camera.shake({ strength: 0.3 });
    await this.tween(flash, { amount: 0 }, { duration: 0.2 }).finished;
    this.effects.remove(flash);
    Game.state.lives -= 1;
    if (Game.state.lives > 0) return;
    this.died.emit(Game.state.coins);
    await Scenes.load('scenes/menu.scene', { transition: 'fade' });
  }

  aim() {
    const { x, y } = this.worldPosition;
    const { world } = Input.pointer;
    return Physics.raycast(x, y, world.x, world.y, { ignore: this })?.other ?? null;
  }
}
