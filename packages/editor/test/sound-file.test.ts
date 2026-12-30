import { expect, test } from 'vitest';
import { asLength, readSoundFacts } from '../src/project/sound-file.ts';
import { toWav } from '../src/project/wav.ts';

test('a file says how long it is, without reading all of it', () => {
  const wav = toWav([new Float32Array(22_050), new Float32Array(22_050)], 44_100);
  expect(readSoundFacts(wav)).toEqual({ seconds: 0.5, rate: 44_100, channels: 2 });
  // One that was cut off has less than it says.
  expect(readSoundFacts(wav.subarray(0, wav.length / 2))!.seconds).toBeLessThan(0.26);

  const ogg = new Uint8Array(200);
  const view = new DataView(ogg.buffer);
  const text = (at: number, letters: string): void => ogg.set(new TextEncoder().encode(letters), at);
  text(0, 'OggS');
  ogg.set([1, 30], 26);
  text(29, 'vorbis');
  ogg[28 + 11] = 1;
  view.setUint32(28 + 12, 48_000, true);
  text(120, 'OggS');
  view.setBigInt64(126, 96_000n, true);
  expect(readSoundFacts(ogg)).toEqual({ seconds: 2, rate: 48_000, channels: 1 });

  const flac = new Uint8Array(60);
  text(0, 'OggS');
  flac.set(new TextEncoder().encode('fLaC'));
  // 48 000 Hz, 2 channels, 16 bits, 144 000 samples.
  flac.set([0x0b, 0xb8, 0x02, 0xf0, 0x00, 0x02, 0x32, 0x80], 18);
  expect(readSoundFacts(flac)).toEqual({ seconds: 3, rate: 48_000, channels: 2 });

  const mp3 = new Uint8Array(300);
  mp3.set([0x49, 0x44, 0x33, 3, 0, 0, 0, 0, 0, 100]);
  mp3.set([0xff, 0xfb, 0x90, 0xc4], 110);
  expect(readSoundFacts(mp3)).toEqual({ seconds: null, rate: 44_100, channels: 1 });
  expect(readSoundFacts(new Uint8Array(500))).toBeNull();
  expect(readSoundFacts(new Uint8Array(3))).toBeNull();
});

test('lengths are short to read', () => {
  expect([0.375, 9.99, 9.996, 20, 59.7, 134].map(asLength)).toEqual(['0.38', '9.99', '0:10', '0:20', '1:00', '2:14']);
});
