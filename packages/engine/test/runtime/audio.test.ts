import { Audio, Node2D } from 'incline';
import { expect, test } from 'vitest';
import type { AudioOptions } from '../../src/audio/types.ts';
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

test('the mixer always has the buses Music and SFX', () => {
  const { buses } = readProject(projectFile({ audio: { buses: { Voices: { volume: 0.5 } } } })).audio;
  expect(buses).toEqual({ Music: {}, SFX: {}, Voices: { volume: 0.5 } });
});

test.each([
  [{ clips: { 'a.wav': { bus: 'Sfx' } } }, 'audio.clips.a.wav.bus is "Sfx", but the buses are: Music, SFX'],
  [{ buses: { SFX: { duck: { by: 'None' } } } }, 'audio.buses.SFX.duck.by is "None", but'],
  [{ buses: { SFX: { duck: { by: 'Music' } }, Music: { duck: { by: 'SFX' } } } }, 'leads back to'],
  [{ buses: { SFX: { volume: 2 } } }, 'audio.buses.SFX.volume must be a number from 0 to 1'],
])('mistakes in the mixer are found: %o', (audio, message) => {
  expect(() => readProject(projectFile({ audio }))).toThrow(message);
});
