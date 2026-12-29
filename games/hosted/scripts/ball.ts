import { Game, Host, Input, Node2D } from 'incline';

/** Tells the program that runs the game of each hit, and does what it says. */
export default class Ball extends Node2D {
  override onReady() {
    Game.state.hits ??= 0;
    this.scene.find('Floor')!.drawing.rect(-9, -0.25, 18, 0.5, { fill: 0x3a4468 });
    this.paint(0xffb224);
    this.body.onHit((_other, { speed }) => {
      Game.state.hits += 1;
      Host.send('hit', { count: Game.state.hits, speed });
    });
    this.own(Host.on('kick', ({ x = 0, y = -6 } = {}) => this.body.applyImpulse(x, y)));
    this.own(Host.on('color', (color) => this.paint(color)));
    Host.send('hello', { player: Game.state.player ?? 'nobody', connected: Host.connected });
  }

  override onUpdate() {
    if (Input.pressed('kick')) this.body.applyImpulse(0, -6);
    this.scene.find('Label')!.text.text = `${Game.state.player ?? 'No host'}: ${Game.state.hits} hits`;
  }

  paint(color: number) {
    this.drawing.clear().circle(0, 0, 0.6, { fill: color });
  }
}
