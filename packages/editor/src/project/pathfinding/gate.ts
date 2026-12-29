import { Input, Node2D } from 'incline';

/** Opens and closes with the space bar. */
export default class Gate extends Node2D {
  override onUpdate() {
    if (!Input.pressed('gate')) return;
    const bars = this.find('Bars')!;
    bars.enabled = bars.visible = !bars.enabled;
    // The ground is another one now, so everyone on the way looks for a better one.
    this.scene.find('Ground')!.navmesh.bake();
  }
}
