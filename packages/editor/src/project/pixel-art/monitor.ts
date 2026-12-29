/** The screen of the security cameras. The space bar switches to the other camera. */
export default class Monitor extends Node2D {
  /** The textures that the cameras in the scene draw on. */
  private readonly cameras = ['Vault', 'Garden'];
  private index = 0;

  override onReady() {
    const lamp = this.find('Lamp')!;
    this.every(0.5, () => { lamp.visible = !lamp.visible; });
  }

  override onUpdate() {
    if (!Input.pressed('switch')) return;
    this.index = (this.index + 1) % this.cameras.length;
    const name = this.cameras[this.index]!;
    // What a camera draws is a texture like any other. Nobody looks at the other one now, so it isn't drawn at all.
    this.find('Screen')!.sprite.texture = Assets.texture(`camera:${name}`);
    this.find('Name')!.text.text = name;
  }
}
