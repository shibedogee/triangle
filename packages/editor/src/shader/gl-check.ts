/** Asks WebGL2 itself what it says to GLSL that someone wrote, since only the browser knows. */
import { linesBefore, readGlsl, ShaderError } from '@triangle/shaders';
import { GL_VERTEX } from '../../../engine/src/render/effects/module.ts';

let known: WebGL2RenderingContext | null = null;

/** One for all, since browsers allow only some at a time. It is null where there is no WebGL2. */
function context(): WebGL2RenderingContext | null {
  if (known === null || known.isContextLost()) known = typeof OffscreenCanvas === 'undefined' ? null : new OffscreenCanvas(1, 1).getContext('webgl2');
  return known;
}

/**
 * The first mistake in what a browser says. Each graphics driver has its own form for that. `before`
 * is how many lines are above those of the author, whose text is `glsl`.
 */
export function fromLog(log: string, before: number, glsl: string): ShaderError {
  const text = log.replaceAll('\0', '').trim();
  const match = /^(?:ERROR:\s*)?\d+(?::(\d+)(?:\((\d+)\))?|\((\d+)\))\s*:\s*(?:error\b[^:]*:\s*)?(.*)$/m.exec(text);
  if (match === null) return new ShaderError(text.split('\n')[0] || 'WebGL2 doesn’t take it, and the browser doesn’t say why', 0, 0, { api: 'webgl2' });
  const [, first, exact, other, words = ''] = match;
  const line = Number(first ?? other) - before;
  const message = words.replace(/^''\s*:\s*/, '').replace(/^('[^']*')\s*:\s*/, '$1: ');
  const row = glsl.split('\n')[line - 1];
  if (row === undefined) return new ShaderError(message, 0, 0, { api: 'webgl2' });
  // Some only name the line, but it has the word in it.
  const word = /['"`]([^'"`]+)['"`]/.exec(words)?.[1];
  const at = word === undefined ? -1 : row.indexOf(word);
  return new ShaderError(message, line, exact !== undefined ? Number(exact) : (at >= 0 ? at : /^\s*/.exec(row)![0].length) + 1, { api: 'webgl2' });
}

/** Throws a `ShaderError` if WebGL2 doesn't take a shader. Without WebGL2, nothing can be said. */
export function checkGlsl(path: string, glsl: string): void {
  const program = readGlsl(path, glsl, null).glsl!;
  const gl = context();
  if (gl === null) return;
  const made = gl.createProgram();
  const parts = ([[gl.VERTEX_SHADER, GL_VERTEX], [gl.FRAGMENT_SHADER, program]] as const).map(([kind, text]) => {
    const shader = gl.createShader(kind)!;
    gl.shaderSource(shader, text);
    gl.compileShader(shader);
    gl.attachShader(made, shader);
    return shader;
  });
  gl.linkProgram(made);
  const isFine = gl.getProgramParameter(made, gl.LINK_STATUS) === true || gl.isContextLost();
  const log = isFine ? '' : gl.getShaderInfoLog(parts[1]!) || gl.getProgramInfoLog(made) || '';
  gl.deleteProgram(made);
  for (const part of parts) gl.deleteShader(part);
  if (!isFine) throw fromLog(log, linesBefore(program), glsl);
}
