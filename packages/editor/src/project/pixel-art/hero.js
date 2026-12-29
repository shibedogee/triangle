/** Walks around in the museum. It moves as smoothly as any body, and only its picture stays on whole pixels. */
export default class Hero extends Node2D {
  /** How fast it walks. */
  @expose({ min: 0, max: 20, unit: 'm/s' }) speed = 5;

  onFixedUpdate() {
    const x = Input.axis('move_x');
    const y = Input.axis('move_y');
    // Walking diagonally is not faster.
    const length = Math.max(Math.hypot(x, y), 1);
    this.body.velocity.x = (x / length) * this.speed;
    this.body.velocity.y = (y / length) * this.speed;
  }

  onUpdate() {
    const { x, y } = this.body.velocity;
    if (Math.abs(x) > 0.1) this.sprite.flipX = x < 0;
    this.animator.play(Math.hypot(x, y) > 0.1 ? 'walk' : 'idle');
  }
}
