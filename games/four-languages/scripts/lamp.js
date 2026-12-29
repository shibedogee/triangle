import { Turning } from './turning';

/** Glows by a shader, and flashes with a sound every second. */
export default class Lamp extends Turning {
  static exposed = { shader: { type: 'shader' } };
  shader = 'shaders/glow.wgsl';
  @expose({ type: 'color' }) color = 0xffffff;
  /** How often it has flashed. */
  flashes = 0;

  onReady() {
    this.turns = 0;
    this.drawing.circle(0, 0, 3, { fill: this.color });
    this.effects.add(new ShaderEffect(this.shader, { strength: 0.8 }));
    this.every(1, () => this.flash());
  }

  flash() {
    this.flashes += 1;
    Audio.play('ping.wav', { at: this, volume: 0.3 });
    this.tween(this.scale, { x: 1.15, y: 1.15 }, { duration: 0.15, yoyo: true, repeat: 1 });
  }
}
