/** naga reads and writes the languages of shaders. It is loaded when it is first needed. */
import { init } from 'naga-wasm';
import nagaUrl from 'naga-wasm/naga_bg.wasm?url';

let naga: Promise<unknown> | null = null;
export const startNaga = (): Promise<unknown> => (naga ??= init({ module_or_path: nagaUrl }));
