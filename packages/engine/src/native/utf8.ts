/** JavaScript engines without a browser around them have no `TextEncoder`. */
export function encodeUtf8(text: string): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(text.length * 3);
  let length = 0;
  for (let i = 0; i < text.length; i++) {
    let code = text.charCodeAt(i);
    if (code < 0x80) {
      bytes[length++] = code;
      continue;
    }
    if (code >= 0xd800 && code < 0xe000) {
      const next = text.charCodeAt(i + 1);
      if (code < 0xdc00 && next >= 0xdc00 && next < 0xe000) {
        code = 0x10000 + ((code - 0xd800) << 10) + (next - 0xdc00);
        i += 1;
      } else code = 0xfffd;
    }
    if (code < 0x800) bytes[length++] = 0xc0 | (code >> 6);
    else {
      if (code < 0x10000) bytes[length++] = 0xe0 | (code >> 12);
      else {
        bytes[length++] = 0xf0 | (code >> 18);
        bytes[length++] = 0x80 | ((code >> 12) & 0x3f);
      }
      bytes[length++] = 0x80 | ((code >> 6) & 0x3f);
    }
    bytes[length++] = 0x80 | (code & 0x3f);
  }
  return bytes.slice(0, length);
}

/** Texts are put together from pieces of this many characters. */
const PIECE = 8192;

/** What isn't UTF-8 becomes U+FFFD. A mark for the order of bytes at the start is left out, as browsers do it. */
export function decodeUtf8(bytes: Uint8Array): string {
  const codes = new Uint16Array(PIECE);
  let text = '';
  let count = 0;
  let i = bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf ? 3 : 0;
  while (i < bytes.length) {
    const first = bytes[i++]!;
    if (first < 0x80) codes[count++] = first;
    else {
      const more = first >= 0xc2 && first < 0xe0 ? 1 : first >= 0xe0 && first < 0xf0 ? 2 : first >= 0xf0 && first < 0xf5 ? 3 : 0;
      let code = more === 0 ? 0xfffd : first & (0x3f >> more);
      for (let k = 0; k < more; k++) {
        const next = bytes[i] ?? 0;
        const [low, high] = k > 0 ? [0x80, 0xbf] : [first === 0xe0 ? 0xa0 : first === 0xf0 ? 0x90 : 0x80, first === 0xed ? 0x9f : first === 0xf4 ? 0x8f : 0xbf];
        if (next < low || next > high) {
          code = 0xfffd;
          break;
        }
        code = (code << 6) | (next & 0x3f);
        i += 1;
      }
      if (code >= 0x10000) {
        codes[count++] = 0xd800 + ((code - 0x10000) >> 10);
        codes[count++] = 0xdc00 + ((code - 0x10000) & 0x3ff);
      } else codes[count++] = code;
    }
    if (count > PIECE - 2) {
      text += String.fromCharCode.apply(null, codes.subarray(0, count) as unknown as number[]);
      count = 0;
    }
  }
  return text + String.fromCharCode.apply(null, codes.subarray(0, count) as unknown as number[]);
}
