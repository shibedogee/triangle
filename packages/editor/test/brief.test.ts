import { describe, expect, it } from 'vitest';
import { brief, MOST, shortNames } from '../src/brief.ts';
import { distance, isSlip, meant } from '../src/scripts/spelling.ts';

const HUGE = 'e'.repeat(388_360);

describe('messages that are too long', () => {
  it('shortens long names in the middle, and leaves the words around them', () => {
    expect(shortNames(`Cannot find name '${HUGE}'. Did you mean 'speed'?`)).toBe(`Cannot find name '${'e'.repeat(24)}…${'e'.repeat(12)}'. Did you mean 'speed'?`);
    expect(shortNames(`${'a'.repeat(100)}.${'b'.repeat(100)}`)).toBe(`${'a'.repeat(24)}…${'a'.repeat(12)}.${'b'.repeat(24)}…${'b'.repeat(12)}`);
    expect(shortNames(`ñ${'é'.repeat(70)}`)).toHaveLength(37);
  });

  it('leaves names alone that one can read', () => {
    const text = 'theLongestNameThatAnyoneWouldWriteInAScriptOfTheirOwnGame is not a function';
    expect(shortNames(text)).toBe(text);
    expect(brief(text)).toBe(text);
  });

  it('cuts long messages after a word, and not for a few letters', () => {
    const words = 'one two three '.repeat(100);
    const short = brief(words);
    expect(short).toMatch(/(one|two|three)…$/);
    expect(short.length).toBeLessThanOrEqual(MOST + 1);
    expect(brief(words.slice(0, MOST + 50))).toBe(words.slice(0, MOST + 50));
    expect(brief('{"a":1},'.repeat(1000))).toHaveLength(MOST + 1);
  });

  it('never cuts a letter in two', () => {
    expect(brief('🙂'.repeat(1000), 301).isWellFormed()).toBe(true);
  });

  it('doesn’t spend time on what a huge name could have meant', () => {
    const start = performance.now();
    expect(meant(HUGE, [`${HUGE}s`, 'speed'])).toBeNull();
    expect(meant('sped', [HUGE, 'speed'])).toBe('speed');
    expect(isSlip(HUGE, `${HUGE.slice(1)}s`)).toBe(false);
    expect(performance.now() - start).toBeLessThan(500);
    expect(distance('sped', 'speed')).toBe(1);
  });
});
