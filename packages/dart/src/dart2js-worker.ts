/** Compiles for exported games. That takes a second or two, so it doesn't happen in the page. */
import { type Dart2js, startDart2js } from './dart2js.ts';

type Compile = Awaited<ReturnType<typeof startDart2js>>;
let compile: Promise<Compile> | null = null;

async function start(address: string): Promise<Compile> {
  const bytes = async (name: string): Promise<ArrayBuffer> => {
    const response = await fetch(address + name);
    if (!response.ok) throw new Error(`${name}: ${response.status}`);
    return response.arrayBuffer();
  };
  const [module, wasm, platform] = await Promise.all([import(/* @vite-ignore */ `${address}dart2js.js`) as Promise<Dart2js['module']>, bytes('dart2js.wasm'), bytes('dart2js_platform.dill')]);
  return startDart2js({ module, wasm, platform: new Uint8Array(platform) });
}

onmessage = async ({ data: { address, input } }: MessageEvent<{ address: string; input: Parameters<Compile> }>) => {
  try {
    compile ??= start(address);
    postMessage({ result: await (await compile)(...input) });
  } catch (error) {
    postMessage({ error: error instanceof Error ? error.message : String(error) });
  }
};
