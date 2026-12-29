import { translate } from 'naga-wasm';
import { effectModule, FRAGMENT_ENTRY, VERTEX_ENTRY } from '../../engine/src/render/effects/module.ts';

/** Thrown when a shader has a mistake in it. The message says where. */
export class ShaderError extends Error {
  override readonly name = 'ShaderError';
  /** From 1, in the author's part of the shader. 0 if it isn't known. */
  readonly line: number;
  readonly column: number;

  constructor(message: string, line = 0, column = 0, options?: ErrorOptions) {
    super(line === 0 ? message : `${message} (line ${line}, column ${column})`, options);
    this.line = line;
    this.column = column;
  }
}

/**
 * Makes the GLSL for WebGL2 from a shader file of a project, which has a function `apply`. The
 * engine expects it beside the file, with `.glsl` after its name.
 *
 * In a browser, call `init` of `naga-wasm` first.
 */
export function shaderToGlsl(wgsl: string): string {
  return toGlsl(effectModule(wgsl), wgsl);
}

/** `own` is the part of the module that the author wrote, for messages. */
export function toGlsl(module: string, own = module, stage: 'fragment' | 'vertex' = 'fragment'): string {
  try {
    const { code } = translate({
      from: 'wgsl',
      to: 'glsl',
      source: module,
      writeOptions: {
        version: '300 es',
        stage,
        entryPoint: stage === 'fragment' ? FRAGMENT_ENTRY : VERTEX_ENTRY,
        flags: { adjustCoordinateSpace: false },
      },
    });
    return `${code.replace(/\n{2,}/g, '\n').trim()}\n`;
  } catch (cause) {
    const { message, formatted = '' } = cause as Error & { formatted?: string };
    // naga counts lines in the whole module.
    const linesBefore = module.slice(0, Math.max(module.indexOf(own), 0)).split('\n').length - 1;
    const [, line, column] = /wgsl:(\d+):(\d+)/.exec(formatted) ?? [];
    throw line === undefined ? new ShaderError(message, 0, 0, { cause }) : new ShaderError(message, Number(line) - linesBefore, Number(column), { cause });
  }
}
