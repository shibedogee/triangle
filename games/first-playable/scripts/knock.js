// Makes things knock when they are hit.

/** m/s. Softer hits than this make no sound, so that things can come to rest quietly. */
const SOFTEST = 1.5;
const HARDEST = 9;

/** Makes a thing knock when it is hit, louder the harder the hit is. */
export default class Knock extends Node2D {
  /** How high it sounds. 1 is as the file is, and less is lower. */
  @expose pitch = 1;

  before = { x: 0, y: 0 };

  onReady() {
    this.body.onContact((_, { isTrigger }) => {
      if (isTrigger) return;
      const { x, y } = this.body.velocity;
      const hit = Math.hypot(x - this.before.x, y - this.before.y);
      if (hit < SOFTEST) return;
      const volume = Math.min(hit / HARDEST, 1);
      Audio.play('sounds/knock.wav', { at: this, volume, pitch: this.pitch, vary: { pitch: 0.12 } });
    });
  }

  /** The velocity before the physics step, in which a hit changes it. */
  onFixedUpdate() {
    const { x, y } = this.body.velocity;
    this.before = { x, y };
  }
}
