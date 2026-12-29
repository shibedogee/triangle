/** One note of a song, which has to be hit on beat 8. The voice falls silent if it isn't. */
export default class Singer extends Node2D {
  private song!: Song;

  override onReady() {
    this.song = this.own(Audio.playSynced(['band.ogg', { clip: 'voice.ogg', name: 'voice' }], { delay: 2, tempo: { bpm: 120 } }));
    this.own(this.song.onBeat((beat) => this.nod(beat)));
    this.song.playAt(this.song.beatToTime(16), 'cheer.wav');
  }

  override onUpdate() {
    this.find('Note')!.position.y = (this.song.beatToTime(8) - this.song.time) * 10;
    for (const press of Input.events('left', 'right')) {
      if (!press.down) continue;
      const late = this.song.timeOf(press) - this.song.beatToTime(8);
      this.song.track('voice').muted = Math.abs(late) > 0.1;
      Debug.log(`${Math.round(late * 1000)} ms`);
    }
  }

  nod(beat: number) {
    this.rotation = beat % 2 === 0 ? 0.1 : -0.1;
    this.tween(this, { rotation: 0 }, { duration: 0.2 });
  }
}
