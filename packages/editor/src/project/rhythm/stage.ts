// The song of the game, its notes, and what judges the player.

/** The actions of the lanes, from the left. */
const LANES = ['left', 'down', 'up', 'right'] as const;
/** The lanes are this far apart, in meters. */
const WIDTH = 3.2;
/** Where a note has to be hit. */
const GOAL = -7;
/** How far off a press can be, in seconds, what it is called, and its points. */
const JUDGEMENTS = [[0.04, 'Perfect', 100], [0.08, 'Great', 60], [0.13, 'Okay', 30]] as const;

interface Note {
  /** Seconds into the song. */
  readonly time: number;
  readonly lane: number;
  node: Node2D | null;
}

/**
 * Plays the song and brings in its notes. Each press is judged by the moment in which it really happened, and not by
 * the frame that hears of it. The voice falls silent after a miss, until the next hit.
 *
 * It sends the events `song`, `hit` and `miss`, to which Pip, his radio and the rings listen.
 */
export default class Stage extends Node2D {
  /** How fast the notes rise. */
  @expose({ min: 4, max: 30, unit: 'm/s' }) speed = 11;
  @expose({ type: 'prefab' }) note = 'prefabs/note.prefab';

  private song: Song | null = null;
  /** Those that are still to come, the next one first. */
  private notes: Note[] = [];
  private points = 0;
  private combo = 0;
  /** Seconds by which each hit was late. Early ones are negative. */
  private late: number[] = [];
  private misses = 0;

  override onReady() {
    void Assets.load('songs/pip-on-the-wire.json');
  }

  override onUpdate() {
    if (Input.pressed('timing')) Scenes.load('scenes/timing.scene', { transition: 'fade' });
    const { song } = this;
    if (song === null) {
      if (Input.pressed('start') && Assets.has('songs/pip-on-the-wire.json')) this.begin();
      return;
    }
    if (Input.pressed('pause')) song.paused = !song.paused;
    if (!song.paused) {
      for (const press of Input.events(...LANES)) {
        if (press.down) this.judge(LANES.findIndex((lane) => lane === press.button), song.timeOf(press));
      }
      for (const finger of Input.pointers) {
        const lane = Math.floor((finger.world.x - this.position.x) / WIDTH + 2);
        if (finger.pressed && lane >= 0 && lane < 4) this.judge(lane, song.timeOf(finger));
      }
    }
    for (const note of [...this.notes]) {
      // Seconds until it has to be hit, as the player hears the song.
      const left = note.time - song.time;
      if (left > 24 / this.speed) break;
      if (left < -JUDGEMENTS[2][0]) this.miss(note);
      else this.show(note, left);
    }
    if (!song.playing) this.end();
  }

  private begin() {
    // Both begin on the same sample and stay together, so the voice can be silenced and come back in its place.
    const song = Audio.playSynced(['sounds/band.wav', { clip: 'sounds/voice.wav', name: 'voice' }], { delay: 2.5 });
    this.song = song;
    const { notes } = Assets.json<{ notes: [beat: number, lane: number][] }>('songs/pip-on-the-wire.json');
    this.notes = notes.map(([beat, lane]) => ({ time: song.beatToTime(beat), lane, node: null }));
    // Four knocks before the first beat, each at its exact moment.
    for (let beat = -4; beat < 0; beat++) song.playAt(song.beatToTime(beat), 'sounds/tick.wav');
    this.own(song.onBeat((beat) => this.count(beat)));
    this.own(song);
    this.say('');
    Events.emit('song', song);
  }

  /** Counts in. */
  private count(beat: number) {
    if (beat < 0) this.say(beat === -1 ? 'Go!' : `${-1 - beat}`);
    if (beat === 0) this.say('');
  }

  private show(note: Note, left: number) {
    if (note.node === null) {
      note.node = this.scene.spawn(this.note, { parent: this });
      note.node.position.x = (note.lane - 1.5) * WIDTH;
      note.node.rotation = [Math.PI, Math.PI / 2, -Math.PI / 2, 0][note.lane]!;
      note.node.sprite.tint = [0xff8a5c, 0x4cc9f0, 0x7bd88f, 0xffc94d][note.lane]!;
    }
    note.node.position.y = GOAL + left * this.speed;
  }

  /** `time` is where the player heard the song when they pressed. */
  private judge(lane: number, time: number) {
    const note = this.notes.find((each) => each.lane === lane && Math.abs(each.time - time) <= JUDGEMENTS[2][0]);
    if (note === undefined) return;
    const late = time - note.time;
    const [, name, points] = JUDGEMENTS.find(([most]) => Math.abs(late) <= most)!;
    this.remove(note);
    this.late.push(late);
    this.combo += 1;
    this.points += points;
    const ms = Math.round(Math.abs(late) * 1000);
    this.report(name, ms === 0 ? 'on the dot' : `${ms} ms ${late < 0 ? 'early' : 'late'}`);
    this.song!.track('voice').muted = false;
    Events.emit('hit', lane);
  }

  private miss(note: Note) {
    this.remove(note);
    this.misses += 1;
    this.combo = 0;
    this.report('Missed', '');
    this.song!.track('voice').muted = true;
    Events.emit('miss', note.lane);
  }

  private remove(note: Note) {
    this.notes.splice(this.notes.indexOf(note), 1);
    note.node?.destroy();
  }

  private report(name: string, more: string) {
    this.scene.find<Label>('Judgement')!.text = name;
    this.scene.find<Label>('Exactly')!.text = more;
    this.scene.find<Label>('Points')!.text = `${this.points}`;
    this.scene.find<Label>('Combo')!.text = this.combo > 1 ? `${this.combo} in a row` : '';
  }

  private end() {
    this.song = null;
    const all = this.late.length + this.misses;
    const average = Math.round((1000 * this.late.reduce((sum, each) => sum + each, 0)) / Math.max(this.late.length, 1));
    const lines = [`${this.late.length} of ${all} notes, ${this.points} points`];
    if (this.late.length > 0) lines.push(`On average ${Math.abs(average)} ms ${average < 0 ? 'early' : 'late'}`);
    // So much on average is more likely the headphones than the player.
    lines.push(Math.abs(average) > 35 ? 'Press T to set the timing, or Enter to play again' : 'Press Enter to play again');
    this.say(lines.join('\n'));
    this.points = this.misses = this.combo = 0;
    this.late = [];
  }

  private say(text: string) {
    this.scene.find<Label>('Message')!.text = text;
  }
}
