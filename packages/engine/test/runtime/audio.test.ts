import { Audio, Events, Node2D, type RegionEvent } from 'incline';
import { expect, test } from 'vitest';
import type { AudioOptions } from '../../src/audio/types.ts';
import { AudioEmitter } from '../../src/runtime/audio-emitter.ts';
import { readProject } from '../../src/runtime/files/project-file.ts';
import { FakeAudio, projectFile, startTestGame } from './fakes.ts';

test('scripts reach the sound of their game, which follows the game', async () => {
  class Radio extends Node2D {
    override onReady() {
      Audio.playMusic('sounds/song.mp3');
    }
    override onUpdate() {
      Audio.playOneShot('sounds/tick.wav');
    }
  }
  const audio = new FakeAudio();
  let given: AudioOptions | undefined;
  const { game } = await startTestGame({
    project: { audio: { clips: { 'sounds/tick.wav': {} } } },
    nodes: [
      { name: 'Radio', script: { file: 'radio.ts' } },
      { name: 'Camera', position: [3, 4], camera: {} },
    ],
    scripts: { 'radio.ts': Radio },
    files: { 'sounds/tick.wav': 'tick' },
    platform: {
      createAudio: async (options) => {
        given = options;
        return audio;
      },
    },
  });
  expect(Object.keys(given!.mixer.clips)).toEqual(['sounds/tick.wav']);
  expect(new TextDecoder().decode(await given!.loadFile('sounds/tick.wav'))).toBe('tick');
  await expect(given!.loadFile('sounds/none.wav')).rejects.toThrow('sounds/none.wav could not be');

  game.advance(1 / 60);
  expect(audio.ear).toEqual({ x: 3, y: 4 });
  await game.restart();
  game.destroy();
  expect(audio.log).toEqual([
    'play sounds/song.mp3',
    'resume',
    'pause',
    'play sounds/tick.wav',
    'stop',
    'play sounds/song.mp3',
    'destroy',
  ]);
  expect(() => Audio.playing).toThrow('Audio can only be used while a game runs');
});

test('whoever starts the game hears why a sound can’t be played', async () => {
  const heard: string[] = [];
  const { game } = await startTestGame({
    options: { onWarning: ({ message }) => heard.push(message) },
    platform: {
      createAudio: async ({ onWarning }) => {
        onWarning!(new Error('song.flac is not a sound that the browser can read'));
        return new FakeAudio();
      },
    },
  });
  expect(heard).toEqual(['song.flac is not a sound that the browser can read']);
  game.destroy();
});

test('a node plays its sound where it is, until it is gone', async () => {
  const audio = new FakeAudio();
  const { game } = await startTestGame({
    nodes: [
      { name: 'Fire', position: [5, 0], audio: { clip: 'fire.wav', loop: true, autoplay: true, volume: 0.5, maxDistance: 9 } },
      { name: 'Radio', audio: { clip: 'song.mp3', spatial: false, bus: 'Music', region: 'verse' } },
    ],
    files: { 'sounds/fire.wav': '', 'song.mp3': '' },
    project: { files: ['sounds/fire.wav', 'song.mp3'] },
    platform: { createAudio: async () => audio },
  });
  const [fire, radio] = ['Fire', 'Radio'].map((name) => game.scene.find(name)!) as [Node2D, Node2D];
  expect(audio.log).toEqual(expect.arrayContaining(['load sounds/fire.wav', 'load song.mp3']));
  expect(audio.voices).toHaveLength(1);
  const [burning] = audio.voices as [(typeof audio.voices)[0]];
  expect(burning.clip).toBe('sounds/fire.wav');
  expect(burning.options).toEqual({ at: fire, loop: true, maxDistance: 9, pitch: 1, volume: 0.5 });

  fire.audio.volume = 0.2;
  fire.audio.pitch = 2;
  expect([burning.volume, burning.pitch]).toEqual([0.2, 2]);
  fire.audio.play();
  expect([burning.playing, fire.audio.playing]).toEqual([false, true]);
  fire.destroy();
  game.advance(1 / 60);
  expect(audio.voices.filter(({ playing }) => playing)).toEqual([]);

  expect(radio.audio).toBeInstanceOf(AudioEmitter);
  radio.audio.play();
  expect(audio.voices.at(-1)!.options).toEqual({ bus: 'Music', loop: false, pitch: 1, region: 'verse', volume: 1 });
  radio.removeComponent('audio');
  expect(audio.voices.at(-1)!.playing).toBe(false);
  game.destroy();
});

test('scripts name a sound by its file and a place as a point, a list or a node', async () => {
  const audio = new FakeAudio();
  const { game } = await startTestGame({
    nodes: [{ name: 'Bird' }],
    project: { files: ['sounds/tweet.wav'] },
    platform: { createAudio: async () => audio },
  });
  const bird = game.scene.find('Bird')!;
  for (const at of [bird, [1, 2] as const, { x: 3, y: 4 }]) Audio.play('tweet.wav', { at });
  Audio.listener = bird;
  expect(Audio.listener).toBe(bird);
  Audio.pauseAll('SFX');
  Audio.resumeAll();
  expect(audio.voices.map(({ clip, options }) => [clip, options.at])).toEqual([
    ['sounds/tweet.wav', bird],
    ['sounds/tweet.wav', { x: 1, y: 2 }],
    ['sounds/tweet.wav', { x: 3, y: 4 }],
  ]);
  expect(audio.listener).toBe(bird);
  expect(audio.log.slice(-2)).toEqual(['pause SFX', 'resume all']);
  game.destroy();
});

test('an emitter that can never be heard is a mistake', async () => {
  const nodes = [{ name: 'Fire', audio: { clip: 'a.wav', minDistance: 5, maxDistance: 1 } }];
  await expect(startTestGame({ nodes, files: { 'a.wav': '' } })).rejects.toThrow(
    'nodes[0].audio.maxDistance is 1, which is less than minDistance, 5',
  );
});

test('the mixer always has the buses Music and SFX', () => {
  const { buses } = readProject(projectFile({ audio: { buses: { Voices: { volume: 0.5 } } } })).audio;
  expect(buses).toEqual({ Music: {}, SFX: {}, Voices: { volume: 0.5 } });
  const mixer = readProject(projectFile({ audio: { buses: { Master: { volume: 1.5, ceiling: -3 } } } })).audio;
  expect(mixer).toEqual({ clips: {}, buses: { Music: {}, SFX: {} }, master: { volume: 1.5, ceiling: -3 } });
});

test.each([
  [{ clips: { 'a.wav': { bus: 'Sfx' } } }, 'audio.clips.a.wav.bus is "Sfx", but the buses are: Music, SFX'],
  [{ buses: { SFX: { duck: { by: 'None' } } } }, 'audio.buses.SFX.duck.by is "None", but'],
  [{ buses: { SFX: { duck: { by: 'Music' } }, Music: { duck: { by: 'SFX' } } } }, 'leads back to'],
  [{ buses: { SFX: { output: 'Music' }, Music: { output: 'SFX' } } }, 'output leads back to "Music"'],
  [{ buses: { SFX: { output: 'Music', duck: { by: 'Music' } } } }, 'output leads back to "SFX"'],
  [{ buses: { SFX: { output: 'Speech' } } }, 'output is "Speech", but the buses are: Music, SFX'],
  [{ buses: { Master: { pan: 1 } } }, 'pan is only for the buses that lead to it'],
  [{ buses: { SFX: { effects: [{ kind: 'delay', time: 3 }] } } }, 'effects[0].time must be a number from 0.001 to 2'],
  [{ buses: { SFX: { effects: [{ kind: 'lowPass', size: 1 }] } } }, 'has an unknown key "size"'],
  [{ clips: { 'a.wav': { bpm: 0 } } }, 'audio.clips.a.wav.bpm must be a positive number'],
  [{ buses: { SFX: { ceiling: -3 } } }, 'audio.buses.SFX.ceiling is only for "Master"'],
  [{ buses: { Master: { ceiling: 1 } } }, 'audio.buses.Master.ceiling must be a number from -40 to 0'],
  [{ buses: { Master: { maxVoices: 2 } } }, 'audio.buses.Master.maxVoices is only for the buses that lead to it'],
  [{ clips: { 'a.wav': { bus: 'Master' } } }, 'audio.clips.a.wav.bus is "Master", but the buses are: Music, SFX'],
  [{ buses: { SFX: { volume: 2.5 } } }, 'audio.buses.SFX.volume must be a number from 0 to 2'],
])('mistakes in the mixer are found: %o', (audio, message) => {
  expect(() => readProject(projectFile({ audio: audio as object }))).toThrow(message);
});

test('regions of the project are checked, and mistakes say where they are', () => {
  const read = (region: object) => readProject(projectFile({ audio: { clips: { 'song.ogg': { regions: { chorus: region } } } } } as object)).audio.clips['song.ogg']!.regions;
  expect(read({ from: 0, to: 2.5, event: 'chorus', color: '#FFB224' })).toEqual({ chorus: { from: 0, to: 2.5, event: 'chorus', color: '#FFB224' } });
  expect(() => read({ from: 3, to: 2 })).toThrow('audio.clips.song.ogg.regions.chorus.to is 2, but the region begins at 3');
  expect(() => read({ from: -1, to: 2 })).toThrow('regions.chorus.from must be 0 or more');
  expect(() => read({ from: 1 })).toThrow('regions.chorus');
  expect(() => read({ from: 1, to: 2, colour: 'red' })).toThrow('colour');
});

test('the event of a region reaches scripts with what plays, a voice or a song', async () => {
  const audio = new FakeAudio();
  const { game } = await startTestGame({ nodes: [{ name: 'Stage' }], platform: { createAudio: async () => audio } });
  const told: RegionEvent[] = [];
  Events.on('boss', (event: RegionEvent) => told.push(event));
  const voice = Audio.play('a.wav', { region: 'chorus' });
  const song = Audio.playSynced(['a.wav', 'b.wav']);
  const passing = { event: 'boss', region: 'chorus', clip: 'a.wav' };
  audio.passing = [{ ...passing, entered: true, sound: voice }, { ...passing, entered: true, sound: audio.songs[0]! }, { ...passing, entered: false, sound: voice }];
  game.advance(1 / 60);
  expect(told).toEqual([{ region: 'chorus', clip: 'a.wav', entered: true, sound: voice }, { region: 'chorus', clip: 'a.wav', entered: true, sound: song }, { region: 'chorus', clip: 'a.wav', entered: false, sound: voice }]);
  expect([told[0]!.sound, told[1]!.sound].map((sound, index) => sound === [voice, song][index])).toEqual([true, true]);
  // What a game that starts over has stopped tells nobody in the new one.
  audio.passing = [{ ...passing, entered: false, sound: voice }];
  await game.restart();
  Events.on('boss', (event: RegionEvent) => told.push(event));
  game.advance(1 / 60);
  expect(told).toHaveLength(3);
  game.destroy();
});
