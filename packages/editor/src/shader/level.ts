/** What a shader is shown on: a level behind a sprite, or the whole picture of the game. */
import { useEffect, useState } from 'preact/hooks';
import { pictureOf } from '../launcher/pictures.ts';
import type { OpenProject } from '../project/project.ts';

/** For projects whose first scene shows nothing yet. */
const LANDSCAPE = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="600" height="368" viewBox="0 0 300 184"><path fill="#1A2233" d="M0 0h300v184H0z"/><path d="M0 130 L70 70 L130 120 L200 56 L300 124 L300 184 L0 184" fill="#222C42"/><path fill="#3B4A3A" d="M0 158h300v26H0z"/><path fill="#5E8F55" d="M0 158h300v5H0z"/></svg>')}`;

export async function load(address: string): Promise<HTMLImageElement> {
  const image = new Image();
  image.src = address;
  await image.decode();
  return image;
}

/** Whether a picture has one color everywhere. */
function isPlain(image: HTMLImageElement): boolean {
  const context = new OffscreenCanvas(32, 18).getContext('2d')!;
  context.drawImage(image, 0, 0, 32, 18);
  const { data } = context.getImageData(0, 0, 32, 18);
  return data.every((value, index) => Math.abs(value - data[index % 4]!) < 3);
}

async function levelOf(open: OpenProject): Promise<string> {
  try {
    const picture = await pictureOf(open.stored);
    return picture === null || isPlain(await load(picture)) ? LANDSCAPE : picture;
  } catch (error) {
    // A scene with a mistake says so where it is edited.
    console.info('No picture of the first scene:', error);
    return LANDSCAPE;
  }
}

/** The address of a picture of the project's first scene, or null until there is one. */
export function useLevel(open: OpenProject): string | null {
  const [level, setLevel] = useState<string | null>(null);
  useEffect(() => {
    let isOver = false;
    void levelOf(open).then((next) => { if (!isOver) setLevel(next); });
    return () => { isOver = true; };
  }, [open]);
  return level;
}
