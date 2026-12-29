/// Goes from one region of a sound to another, and hears when it comes to one.
class Music extends Node2D {
  late final Voice music;

  @override
  void onReady() {
    music = own(Audio.play('theme.ogg', region: 'calm', loop: true));
    own(Events.on('drums', (event) => find('Lights')!.visible = event['entered']));
  }

  void fight() => music.goTo('fight', when: .bar);

  void win() => music.goTo('fanfare', when: .end, loop: false);
}
