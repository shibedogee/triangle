import { Node2D } from 'incline';

/** Turns a node. Scripts of all three languages extend it. */
export class Turning extends Node2D {
  /** Turns in a second. */
  turns = 0.1;

  override onUpdate(dt: number): void {
    this.rotation += this.turns * 2 * Math.PI * dt;
  }
}
