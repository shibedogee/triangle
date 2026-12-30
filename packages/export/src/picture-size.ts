/** How large a picture is, from the first bytes of its file. */
export interface PictureSize {
  readonly width: number;
  readonly height: number;
}

/** Null for other files, and for formats that keep it somewhere else, such as AVIF. */
export function pictureSize(data: Uint8Array): PictureSize | null {
  if (data.length < 30) return null;
  const view = new DataView(data.buffer, data.byteOffset, data.length);
  const text = (at: number, length: number): string => String.fromCharCode(...data.subarray(at, at + length));
  if (text(1, 3) === 'PNG') return { width: view.getUint32(16), height: view.getUint32(20) };
  if (text(0, 3) === 'GIF') return { width: view.getUint16(6, true), height: view.getUint16(8, true) };
  if (text(0, 2) === 'BM') return { width: view.getInt32(18, true), height: Math.abs(view.getInt32(22, true)) };
  if (text(8, 4) === 'WEBP') {
    const kind = text(12, 4);
    if (kind === 'VP8X') return { width: (view.getUint32(24, true) & 0xffffff) + 1, height: (view.getUint32(26, true) >>> 8) + 1 };
    if (kind === 'VP8 ') return { width: view.getUint16(26, true) & 0x3fff, height: view.getUint16(28, true) & 0x3fff };
    const bits = view.getUint32(21, true);
    return { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 };
  }
  if (view.getUint16(0) !== 0xffd8) return null;
  // A JPEG is a row of parts, each with its length, and one of them says how large the picture is.
  for (let at = 2; at + 9 < data.length; ) {
    if (data[at] !== 0xff) return null;
    const marker = data[at + 1]!;
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) return { width: view.getUint16(at + 7), height: view.getUint16(at + 5) };
    at += marker === 0xff ? 1 : 2 + view.getUint16(at + 2);
  }
  return null;
}
