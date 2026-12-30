export const encode = (text: string): Uint8Array<ArrayBuffer> => new TextEncoder().encode(text);

export const counted = (count: number, one: string): string => `${count} ${one}${count === 1 ? '' : 's'}`;

/** Licenses of more parts, after those that a file of them has already. */
export const withNotice = (notices: Uint8Array, name: string, license: string): Uint8Array<ArrayBuffer> =>
  encode(`${new TextDecoder().decode(notices).trimEnd()}\n\n${'-'.repeat(80)}\n\n${name === '' ? '' : `${name}\n\n`}${license.trim()}\n`);
