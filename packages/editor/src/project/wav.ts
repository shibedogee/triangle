import type { Bytes } from './store.ts';

/** 16 bits a sample, which every browser reads. */
export function toWav(channels: readonly Float32Array[], rate: number): Bytes {
  const count = channels.length;
  const length = channels[0]!.length;
  const bytes = new Uint8Array(44 + length * count * 2);
  const data = new DataView(bytes.buffer);
  const text = (at: number, value: string): void => { for (let index = 0; index < value.length; index++) bytes[at + index] = value.charCodeAt(index); };
  text(0, 'RIFF'); data.setUint32(4, 36 + length * count * 2, true); text(8, 'WAVEfmt ');
  data.setUint32(16, 16, true); data.setUint16(20, 1, true); data.setUint16(22, count, true); data.setUint32(24, rate, true); data.setUint32(28, rate * count * 2, true); data.setUint16(32, count * 2, true); data.setUint16(34, 16, true);
  text(36, 'data'); data.setUint32(40, length * count * 2, true);
  for (let index = 0; index < length; index++) for (let channel = 0; channel < count; channel++) data.setInt16(44 + (index * count + channel) * 2, Math.round(Math.min(Math.max(channels[channel]![index]!, -1), 1) * 32_767), true);
  return bytes;
}
