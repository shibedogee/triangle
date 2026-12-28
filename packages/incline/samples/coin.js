import { Audio, Events, Game, Node2D } from 'incline';

export default class Coin extends Node2D {
  static exposed = { worth: { min: 1, max: 10 } };
  worth = 1;

  onReady() {
    this.tween(this.position, { y: this.position.y - 0.2 }, { duration: 0.6, yoyo: true, repeat: Infinity });
    this.body.onContact((other) => {
      if (!other.hasTag('player')) return;
      Game.state.coins += this.worth;
      Events.emit('coin', this.worth);
      Audio.playOneShot('coin.wav');
      this.destroy();
    });
  }
}
