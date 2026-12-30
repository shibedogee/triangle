import type { Page } from './display.ts';

/** Seconds for which a browser may still read a file that it saves. */
const READING = 60;

/** Lets the player choose a file with the dialog of the browser. */
export const openFile: Page['openFile'] = (endings) =>
  new Promise((resolve, reject) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = endings.map((ending) => `.${ending}`).join();
    const read = async (): Promise<void> => {
      const file = input.files?.[0];
      resolve(file === undefined ? null : { name: file.name, bytes: new Uint8Array(await file.arrayBuffer()) });
    };
    input.addEventListener('change', () => void read().catch(reject));
    input.addEventListener('cancel', () => resolve(null));
    input.click();
  });

/** Puts a file where the browser puts downloads. It doesn't tell if the player stops that. */
export const saveFile: Page['saveFile'] = async (name, bytes) => {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([bytes]));
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), READING * 1000);
  return true;
};
