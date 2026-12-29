import { Turning } from './turning.ts';

/** A wheel with spokes, drawn by the script. */
export default class Wheel extends Turning {
  @expose({ min: 3, max: 12, step: 1 }) spokes = 5;
  @expose override turns = 0.2;
  readonly #radius: number = 3;

  override onReady(): void {
    this.drawing.circle(0, 0, this.#radius, { stroke: 0x7ad1ff, lineWidth: 0.3 });
    for (let index = 0; index < this.spokes; index++) {
      const angle = (index / this.spokes) * 2 * Math.PI;
      const end = [Math.cos(angle) * this.#radius, Math.sin(angle) * this.#radius] as const;
      this.drawing.line([[0, 0], end], { stroke: 0x7ad1ff, lineWidth: 0.2 });
    }
  }
}
