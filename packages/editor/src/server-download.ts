/** Downloads that the editor's own server does, since a page can't put files where all copies of Triangle find them. */

export const megabytes = (bytes: number): string => (bytes / 1e6).toFixed(0);

/** The server stops when `end` is aborted, or the page is closed. */
export async function downloadBy(address: string, onProgress: (bytes: number, all: number) => void, end: AbortSignal): Promise<void> {
  const silent = new Error('The editor’s own server doesn’t answer');
  const response = await fetch(address, { method: 'POST', signal: end }).catch(() => { throw silent; });
  if (!response.ok || response.body === null) throw new Error(`The editor’s own server refuses the download (${response.status})`);
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let rest = '';
  for (;;) {
    const { done, value = '' } = await reader.read().catch(() => { throw silent; });
    const lines = (rest + value).split('\n');
    rest = done ? '' : lines.pop()!;
    for (const line of lines) {
      if (line === '') continue;
      const said = JSON.parse(line) as readonly [number, number] | 'done' | { readonly error: string };
      if (said === 'done') return;
      if ('error' in said) throw new Error(said.error);
      onProgress(...said);
    }
    if (done) throw silent;
  }
}
