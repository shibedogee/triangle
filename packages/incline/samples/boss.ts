/** Loads a sound that no scene uses. The game goes on in the meantime. */
export default class Boss extends Node2D {
  private isReady = false;

  override async onReady() {
    await Assets.load('music/boss.ogg');
    if (!this.alive) return;
    this.own(Audio.play('music/boss.ogg', { loop: true }));
    this.isReady = true;
  }

  override onUpdate(dt: number) {
    if (this.isReady) this.rotation += dt;
  }
}
