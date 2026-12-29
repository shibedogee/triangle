import { Audio, Button, type Label, Slider } from 'incline';

/** A slider for how loud the game is, with a label and a button beside it. */
export default class Volume extends Slider {
  override onReady() {
    this.value = Audio.master.volume;
    this.show();
    // The names of `names.d.ts` need no type. In a real project the editor writes them.
    this.own(this.scene.find('Mute')!.clicked.on(() => {
      this.value = 0;
      this.onChange();
    }));
    for (const button of this.scene.findAll({ script: Button })) button.color = 0xffcc00;
  }

  override onChange() {
    Audio.master.volume = this.value;
    this.show();
  }

  show() {
    this.scene.find<Label>('Percent')!.text = `${Math.round(this.value * 100)} %`;
  }
}
