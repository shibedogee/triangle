/** Bumps on each beat that is heard, and more so when a bar begins. */
export default class Radio extends Node2D {
  onReady() {
    this.own(
      Events.on('song', (song) => {
        this.own(song.onBeat(() => this.bump(0.05)));
        this.own(song.onBar(() => this.bump(0.1)));
      }),
    );
  }

  bump(amount) {
    for (const cone of [this.find('Left'), this.find('Right')]) {
      cone.scale.set(1 + 2 * amount, 1 + 2 * amount);
      this.tween(cone.scale, { x: 1, y: 1 }, { duration: 0.25 });
    }
    this.scale.set(1 + amount / 2, 1 - amount / 2);
    this.tween(this.scale, { x: 1, y: 1 }, { duration: 0.2 });
  }
}
