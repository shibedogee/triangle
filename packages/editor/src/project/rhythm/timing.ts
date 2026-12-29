// The test of the timing: the player taps along with a metronome.

/** How many taps it takes. */
const TAPS = 12;

/**
 * Finds out how much later than the browser says the sound reaches the player's ears, as with wireless headphones.
 * The player taps along with a metronome, and `Audio.offset` becomes what they are off by. All songs count
 * with it from then on, also on the next visit.
 */
export default class Timing extends Node2D {
  /** Where it goes afterwards. */
  @expose({ type: 'scene' }) next = 'scenes/main.scene';

  private song!: Song;
  /** Seconds by which each tap came after its beat. */
  private late: number[] = [];

  override onReady() {
    this.song = this.own(Audio.playSynced(['sounds/metronome.wav'], { loop: true, delay: 0.6 }));
    this.show('Close your eyes and tap along with the sound.\nSpace, a click, or a finger.');
    this.scene.find<Button>('Again')!.clicked.on(() => this.start());
    this.scene.find<Button>('Reset')!.clicked.on(() => {
      Audio.offset = 0;
      this.start();
    });
    this.scene.find<Button>('Back')!.clicked.on(() => this.leave());
  }

  override onUpdate() {
    const { song } = this;
    if (Input.pressed('timing_back')) this.leave();
    for (const tap of Input.events('timing_tap')) {
      if (!tap.down || song.time < 0 || this.late.length === TAPS) continue;
      // Where the song was when the player tapped, and how far that is from the nearest beat.
      const beat = song.timeToBeat(song.timeOf(tap));
      this.late.push(((beat - Math.round(beat)) * 60) / song.bpm);
      if (this.late.length === TAPS) this.take();
      else this.show(`${TAPS - this.late.length} more`);
    }
    // A ball that jumps with the beat, once it is measured. Before that it would only be in the way.
    const ball = this.scene.find('Ball')!;
    ball.visible = this.late.length === TAPS && song.time >= 0;
    ball.position.y = -1 - 3 * Math.sin(Math.PI * (song.beat - Math.floor(song.beat)));
  }

  /** The first taps still look for the beat, and the one in the middle isn't moved by a slip. */
  private take() {
    const sorted = this.late.slice(2).sort((one, other) => one - other);
    const middle = (sorted[4]! + sorted[5]!) / 2;
    const spread = sorted[7]! - sorted[2]!;
    if (spread > 0.08) {
      this.late = [];
      this.show('That was too uneven to tell. Try once more.');
      return;
    }
    Audio.offset += middle;
    this.show(`Done. The timing is moved by ${Math.round(Audio.offset * 1000)} ms.\nDoes the ball land with the sound?`);
  }

  private start() {
    this.late = [];
    this.show(`Tap along with the sound, ${TAPS} times.\nThe timing is moved by ${Math.round(Audio.offset * 1000)} ms now.`);
  }

  private leave() {
    Scenes.load(this.next, { transition: 'fade' });
  }

  private show(text: string) {
    this.scene.find<Label>('Words')!.text = text;
  }
}
