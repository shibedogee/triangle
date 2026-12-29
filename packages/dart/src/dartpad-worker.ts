/** Starts Dart in its worker. The page tells where its files are. */
interface Dart { readonly Worker: { create(): Promise<{ session(port: MessagePort): void }> } }

onmessage = async ({ data: { address, port } }: MessageEvent<{ address: string; port: MessagePort }>) => {
  try {
    const { Worker } = (await import(/* @vite-ignore */ `${address}worker.js`)) as Dart;
    (await Worker.create()).session(port);
  } catch (error) {
    postMessage({ error: error instanceof Error ? error.message : String(error) });
  }
};
