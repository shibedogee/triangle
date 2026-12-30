import { paste } from '../state.ts';

/** Takes what another window has copied, if the browser lets the page read it, or else the editor's own copy. */
export async function fromClipboard(below?: boolean): Promise<void> {
  let text: string | undefined;
  try {
    text = await navigator.clipboard.readText();
  } catch { /* Many browsers ask or refuse. */ }
  if (text === undefined || !paste(text, below)) paste(undefined, below);
}
