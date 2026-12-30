import { expect, test } from 'vitest';
import { commonFolder, insideOf, isFolderName, movedWith, nearestFolder, parentOf, stepsTo, withFreeNames } from '../src/project/folders.ts';

const PATHS = ['scenes/a.scene', 'sounds/coin.wav', 'sounds/music/deep/song.ogg', 'sounds/music/theme.ogg', 'sounds/take 2.wav', 'sounds/take 10.wav', 'hero.png', 'project.triangle'];

test('a folder has its own files, and the folders right below it with how much is in them', () => {
  expect(insideOf('', PATHS)).toEqual({ folders: [{ path: 'scenes/', count: 1 }, { path: 'sounds/', count: 5 }], files: ['hero.png', 'project.triangle'] });
  expect(insideOf('sounds/', PATHS)).toEqual({ folders: [{ path: 'sounds/music/', count: 2 }], files: ['sounds/coin.wav', 'sounds/take 2.wav', 'sounds/take 10.wav'] });
  expect(insideOf('sounds/music/deep/', PATHS)).toEqual({ folders: [], files: ['sounds/music/deep/song.ogg'] });
});

test('folders that nothing is in yet are there too, in their place among the others', () => {
  expect(insideOf('', PATHS, ['prefabs/', 'sounds/music/live/']).folders).toEqual([{ path: 'prefabs/', count: 0 }, { path: 'scenes/', count: 1 }, { path: 'sounds/', count: 5 }]);
  expect(insideOf('sounds/music/', PATHS, ['prefabs/', 'sounds/music/live/']).folders).toEqual([{ path: 'sounds/music/deep/', count: 1 }, { path: 'sounds/music/live/', count: 0 }]);
});

test('a folder that is gone leads to the next one above it that is there', () => {
  expect(nearestFolder('sounds/music/', PATHS)).toBe('sounds/music/');
  expect(nearestFolder('sounds/music/old/one/', PATHS)).toBe('sounds/music/');
  expect(nearestFolder('prefabs/', PATHS)).toBe('');
  expect(nearestFolder('prefabs/', PATHS, ['prefabs/enemies/'])).toBe('prefabs/');
  expect(nearestFolder('', [])).toBe('');
});

test('the way to a folder starts at the top', () => {
  expect(stepsTo('')).toEqual(['']);
  expect(stepsTo('sounds/music/deep/')).toEqual(['', 'sounds/', 'sounds/music/', 'sounds/music/deep/']);
  expect(parentOf('sounds/music/')).toBe('sounds/');
  expect(parentOf('sounds/')).toBe('');
});

test('what moves with a file is what belongs to it', () => {
  const paths = ['art/hero.png', 'art/hero.sheet', 'fx/glow.wgsl', 'fx/glow.wgsl.glsl', 'art/lone.sheet'];
  expect(movedWith('art/hero.png', 'old/', paths)).toEqual(new Map([['art/hero.png', 'old/hero.png']]));
  // The parts of an image are only found beside it, so it comes along. So is GLSL beside its shader.
  expect(movedWith('art/hero.sheet', 'old/', paths)).toEqual(new Map([['art/hero.png', 'old/hero.png']]));
  expect(movedWith('fx/glow.wgsl.glsl', '', paths)).toEqual(new Map([['fx/glow.wgsl', 'glow.wgsl']]));
  expect(movedWith('art/lone.sheet', '', paths)).toEqual(new Map([['art/lone.sheet', 'lone.sheet']]));
});

test('a folder moves with all that is in it, but not into itself', () => {
  expect(movedWith('sounds/music/', '', PATHS)).toEqual(new Map([['sounds/music/deep/song.ogg', 'music/deep/song.ogg'], ['sounds/music/theme.ogg', 'music/theme.ogg']]));
  expect(movedWith('sounds/', 'sounds/music/', PATHS)).toBeNull();
  expect(movedWith('sounds/', 'sounds/', PATHS)).toBeNull();
});

test('nothing moves to where it is', () => {
  expect(movedWith('sounds/music/', 'sounds/', PATHS)).toBeNull();
  expect(movedWith('sounds/coin.wav', 'sounds/', PATHS)).toBeNull();
  expect(movedWith('hero.png', '', PATHS)).toBeNull();
  // The project is where its own file is.
  expect(movedWith('project.triangle', 'sounds/', PATHS)).toBeNull();
});

test('names of folders work on every computer', () => {
  expect(['music', 'My music', 'Музыка', 'v1.2'].map(isFolderName)).toEqual([true, true, true, true]);
  expect(['', ' ', '.git', 'a:b', 'what?', '/a', 'a//b', 'a/'].map(isFolderName)).toEqual([false, false, false, false, false, false, false, false]);
  expect(isFolderName('music/live')).toBe(true);
});

test('files whose place is taken get a number, so that both stay', () => {
  const taken = new Set(['b/coin.wav', 'b/coin_2.wav', 'b/readme']);
  const moves = new Map([['a/coin.wav', 'b/coin.wav'], ['a/ring.wav', 'b/ring.wav'], ['a/readme', 'b/readme']]);
  expect(withFreeNames(moves, (path) => taken.has(path))).toEqual(new Map([['a/coin.wav', 'b/coin_3.wav'], ['a/ring.wav', 'b/ring.wav'], ['a/readme', 'b/readme_2']]));
});

test('two files that move together don’t get the same name either', () => {
  const taken = new Set(['b/coin.wav']);
  const moves = new Map([['a/coin.wav', 'b/coin.wav'], ['a/coin_2.wav', 'b/coin_2.wav']]);
  expect(withFreeNames(moves, (path) => taken.has(path))).toEqual(new Map([['a/coin.wav', 'b/coin_3.wav'], ['a/coin_2.wav', 'b/coin_2.wav']]));
});

test('the folder that several files are in is the deepest one that has all of them', () => {
  expect(commonFolder(['sounds/music/a.ogg', 'sounds/music/deep/b.ogg'])).toBe('sounds/music/');
  expect(commonFolder(['sounds/a.ogg', 'soundscape/b.ogg'])).toBe('');
  expect(commonFolder(['sounds/a.ogg'])).toBe('sounds/');
});
