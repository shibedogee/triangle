/** Shows where the notes of a lane have to be hit. It gives way while its key is held, and lights up with a hit. */
export default class Ring extends Node2D {
  /** Counted from the left: 0 to 3. */
  @expose lane = 0;

  onReady() {
    this.own(Events.on('hit', (lane) => lane === this.lane && this.flash()));
  }

  onUpdate() {
    const held = [Input.down('left'), Input.down('down'), Input.down('up'), Input.down('right')];
    const size = held[this.lane] ? 0.86 : 1;
    this.scale.set(size, size);
  }

  flash() {
    const light = this.find('Light');
    light.opacity = 0.9;
    light.scale.set(0.8, 0.8);
    this.tween(light, { opacity: 0 }, { duration: 0.3 });
    this.tween(light.scale, { x: 1.5, y: 1.5 }, { duration: 0.3 });
  }
}
