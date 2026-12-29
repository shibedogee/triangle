/** Goes from one region of a sound to another, and hears when it comes to one. */
export default class Music extends Node2D {
  private music!: Voice;

  override onReady() {
    this.music = this.own(Audio.play('theme.ogg', { region: 'calm', loop: true }));
    this.own(Events.on('drums', ({ entered }) => { this.find('Lights')!.visible = entered; }));
  }

  fight() {
    this.music.goTo('fight', { when: 'bar' });
  }

  win() {
    this.music.goTo('fanfare', { when: 'end', loop: false });
  }
}
