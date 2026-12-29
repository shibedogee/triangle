/** Makes long messages short enough to read. Names can have any length, and scripts can log a whole file. */

/** Longer names than this are shortened. */
const LONGEST_NAME = 60;
const LONG_NAMES = new RegExp(`[\\p{L}\\p{N}_$]{${LONGEST_NAME + 1},}`, 'gu');
/** How many letters of a message are shown at first. */
export const MOST = 400;

/** The text with very long names shortened in the middle, so that what is said about them can still be read. */
export const shortNames = (text: string): string =>
  (text.length <= LONGEST_NAME ? text : text.replace(LONG_NAMES, (name) => `${name.slice(0, 24).toWellFormed()}…${name.slice(-12).toWellFormed()}`));

/** The start of a message, with short names. It ends with "…" where something is missing, if possible after a word. */
export function brief(text: string, most = MOST): string {
  const short = shortNames(text);
  // Nobody is helped by a button for the last few words.
  if (short.length <= most * 1.25) return short;
  const start = short.slice(0, most).toWellFormed();
  return `${start.replace(/\s+\S{0,30}$/, '')}…`;
}
