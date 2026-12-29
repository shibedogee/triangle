/// Opens and closes with the space bar.
class Gate extends Node2D {
  @override
  void onUpdate(double dt) {
    if (!Input.pressed('gate')) return;
    final bars = find<Node2D>('Bars')!;
    bars.enabled = !bars.enabled;
    bars.visible = bars.enabled;
    // The ground is another one now, so everyone on the way looks for a better one.
    scene.find<Node2D>('Ground')!.navmesh.bake();
  }
}
