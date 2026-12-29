/** The files of the rhythm template, and those of the test of the timing, which any project can have. */
import type { ProjectFile, SceneFile } from 'triangle/files';
import type { Bytes } from '../store.ts';
import { chart, METRONOME, metronome, song, TEMPO, tick } from './music.ts';
import { ball, pictures } from './pictures.ts';
import pipScript from './pip.coffee?raw';
import radioScript from './radio.dart?raw';
import ringScript from './ring.js?raw';
import { ACTIONS, NOTE_PREFAB, scaleOf, stage, timing, TIMING_ACTIONS } from './scene.ts';
import stageScript from './stage.ts?raw';
import timingScript from './timing.ts?raw';

type Clips = NonNullable<NonNullable<ProjectFile['audio']>['clips']>;
type Actions = NonNullable<NonNullable<ProjectFile['input']>['actions']>;

/** What a project needs to be told about its new files. */
interface Parts {
  readonly files: Readonly<Record<string, Bytes | string | object>>;
  readonly clips: Clips;
  readonly actions: Actions;
}

/**
 * A scene in which the player taps along with a metronome, so that songs know how late the sound is. Its script isn't in
 * Dart, since a project without Dart would have to load that for it.
 */
export async function timingTest(height: number, pixelsPerMeter: number, next: string): Promise<Parts> {
  const scene: SceneFile = { format: 1, name: 'Timing', nodes: timing(scaleOf(height, pixelsPerMeter), next) };
  return {
    files: { 'scenes/timing.scene': scene, 'scripts/timing.ts': timingScript, 'sounds/metronome.wav': metronome(), 'sprites/ball.png': await ball() },
    clips: { 'sounds/metronome.wav': { ...METRONOME } },
    actions: TIMING_ACTIONS,
  };
}

export async function rhythm(height: number, pixelsPerMeter: number): Promise<Parts & { readonly scene: SceneFile }> {
  const test = await timingTest(height, pixelsPerMeter, 'scenes/main.scene');
  const { band, voice } = song();
  // One note in each line, so that it can be read and written by hand.
  const notes = chart().map((each) => `    ${JSON.stringify(each).replace(',', ', ')}`).join(',\n');
  return {
    scene: { format: 1, name: 'Main', nodes: stage(scaleOf(height, pixelsPerMeter)) },
    files: {
      ...test.files, ...(await pictures()),
      'prefabs/note.prefab': { format: 1, name: 'Note', node: NOTE_PREFAB },
      'scripts/stage.ts': stageScript, 'scripts/ring.js': ringScript, 'scripts/radio.dart': radioScript, 'scripts/pip.coffee': pipScript,
      'songs/pip-on-the-wire.json': `{\n  "about": "Each note is a beat of the song, and a lane from 0, the left one, to 3.",\n  "notes": [\n${notes}\n  ]\n}\n`,
      'sounds/band.wav': band, 'sounds/voice.wav': voice, 'sounds/tick.wav': tick(),
    },
    clips: { ...test.clips, 'sounds/band.wav': { bus: 'Music', ...TEMPO }, 'sounds/voice.wav': { bus: 'Music' }, 'sounds/tick.wav': {} },
    actions: { ...ACTIONS, ...test.actions },
  };
}
