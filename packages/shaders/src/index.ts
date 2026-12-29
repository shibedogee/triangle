import { type Module, type ModuleInfo, parseGlsl, parseWgsl, translate, validate, writeWgsl } from 'naga-wasm';
import { effectModule, FRAGMENT_ENTRY, GLSL_HELP, GLSL_MAIN, GLSL_PASS, VERTEX_ENTRY, VERTEX_MODULE } from '../../engine/src/render/effects/module.ts';
import { blockOf, takeApart } from '../../engine/src/runtime/files/glsl-file.ts';

export { isGenerated, linesBefore, readGlsl } from '../../engine/src/runtime/files/glsl-file.ts';
export { glslFromWgsl, type Renamed } from './by-hand.ts';
export * from './words.ts';

/** Thrown when a shader has a mistake in it. The message says where. */
export class ShaderError extends Error {
  override readonly name = 'ShaderError';
  /** From 1, in the author's part of the shader. 0 if it isn't known. */
  readonly line: number;
  readonly column: number;
  /** The graphics API that doesn't take GLSL that was written by hand. */
  readonly api: 'webgpu' | 'webgl2' | null;

  constructor(message: string, line = 0, column = 0, { api = null, ...options }: ErrorOptions & { readonly api?: ShaderError['api'] } = {}) {
    super(line === 0 ? message : `${message} (line ${line}, column ${column})`, options);
    this.line = line;
    this.column = column;
    this.api = api;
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
    throw placed(cause, module.slice(0, Math.max(module.indexOf(own), 0)).split('\n').length - 1);
  }
}

/** What naga says of a function that has something wrong in it is about its own numbers. */
function inFunction(formatted: string): { readonly line: string; readonly column: string; readonly message: string } | null {
  let line = '';
  let place: { line: string; column: string } | null = null;
  for (const row of formatted.split('\n')) {
    const [, number, marks] = /^\s*(\d*) │ (.*)$/.exec(row) ?? [];
    if (number) line = number;
    // The first is the function, and what is wrong in it comes after.
    else if (marks !== undefined && /^\s*\^/.test(marks)) place = { line, column: String(marks.indexOf('^') + 1) };
  }
  if (place === null) return null;
  const reason = formatted.match(/^\s*= .*$/gm)?.at(-1)?.replace(/^\s*= /, '') ?? '';
  const [, operation, left = '', right = ''] = /Operation (\w+) can't work with (.*) and (.*)$/.exec(reason) ?? [];
  const typeOf = (text: string): string => {
    const [, size] = /Vector \{ size: (\w+)/.exec(text) ?? [];
    const kind = /kind: (\w+)/.exec(text)?.[1] ?? '';
    const start = { Float: '', Sint: 'i', Uint: 'u', Bool: 'b' }[kind] ?? '';
    return size === undefined ? { Float: 'float', Sint: 'int', Uint: 'uint', Bool: 'bool' }[kind] ?? 'this' : `${start}vec${{ Bi: 2, Tri: 3, Quad: 4 }[size] ?? ''}`;
  };
  const message = operation !== undefined ? `${operation} can’t work with ${typeOf(left)} and ${typeOf(right)}`
    : reason.startsWith('The `return`') ? 'What is returned has another type than the function'
      : reason.includes("doesn't match the type stored") ? 'The value has another type than what it is for'
        : `This can’t work: ${reason}`;
  return { ...place, message };
}

/** naga counts lines in the whole text. */
function placed(cause: unknown, linesBefore: number, api: ShaderError['api'] = null): ShaderError {
  const { message, formatted = '' } = cause as Error & { formatted?: string };
  const [, first, start] = /(?:wgsl|glsl):(\d+):(\d+)/.exec(formatted) ?? [];
  const { line, column, message: text } = (/^Function \[\d+\] .* is invalid$/.test(message) ? inFunction(formatted) : null) ?? { line: first, column: start, message };
  return line === undefined || Number(line) <= linesBefore ? new ShaderError(text, 0, 0, { cause, api }) : new ShaderError(text, Number(line) - linesBefore, Number(column), { cause, api });
}

const SIGNS: Readonly<Record<string, string>> = { LeftParen: '(', RightParen: ')', LeftBrace: '{', RightBrace: '}', LeftBracket: '[', RightBracket: ']', LeftAngle: '<', RightAngle: '>', Comma: ',', Semicolon: ';', Colon: ':', Dot: '.', Assign: '=' };

/** naga tells of mistakes in GLSL by its own names for the parts of a text. */
function inWords(message: string): string {
  if (/^Expected RightParen, found Identifier\("sampler/.test(message)) return 'A function can’t take a texture there. Use the texture by its name in the function';
  if (message === 'UnexpectedCharacter') return 'There is a character in it that GLSL doesn’t have';
  const [, wanted, found] = /^Expected (.+), found (.+)$/.exec(message) ?? [];
  if (wanted === undefined || found === undefined) return message;
  const read = (part: string): string => {
    const [, name = '', value] = /^(\w+)(?:\((.*)\))?$/.exec(part) ?? [];
    const own = /^"(.*)"$/.exec(value ?? '')?.[1] ?? /value: ([\w.-]+)/.exec(value ?? '')?.[1];
    const sign = own ?? SIGNS[name] ?? (/^(Return|If|Else|For|While|Do|Switch|Case|Default|Break|Continue|Discard|Struct|Uniform|Const|Void|In|Out|InOut)$/.test(name) ? name.toLowerCase() : null);
    return sign === null ? part : `“${sign}”`;
  };
  return `Expected ${wanted.split(/, | or /).map(read).join(' or ')}, found ${read(found)}`;
}

/** Reads a module, looks if it is right, and gives back its memory after `use`. */
function checked<T>(read: () => Module, use: (module: Module, info: ModuleInfo) => T): T {
  const module = read();
  try {
    const info = validate(module);
    try {
      return use(module, info);
    } finally {
      info.free();
    }
  } finally {
    module.free();
  }
}

/** Throws if WebGPU doesn't take a shader. For projects that need no GLSL. */
export function checkWgsl(wgsl: string): void {
  const text = effectModule(wgsl);
  try {
    checked(() => parseWgsl(text), () => {});
  } catch (cause) {
    throw placed(cause, text.slice(0, text.indexOf(wgsl)).split('\n').length - 1);
  }
}

/**
 * Makes the whole module for WebGPU from a shader that someone wrote in GLSL. `path` is for messages.
 * The engine expects it beside the file, with `.wgsl` after its name.
 */
export function glslToWgsl(path: string, glsl: string): string {
  const { settings, textures, body } = takeApart(path, glsl);
  // naga reads the GLSL of Vulkan, where a texture and its sampler are apart.
  const head = `#version 450
layout(set = 0, binding = 0) ${GLSL_PASS}
layout(set = 0, binding = 1) uniform texture2D triangle_image;
layout(set = 0, binding = 2) uniform sampler triangle_sampler;
#define triangle_texture sampler2D(triangle_image, triangle_sampler)
${settings.length === 0 ? '' : `layout(set = 1, binding = 0) ${blockOf(settings)}`}${textures.map(({ name, binding, sampler }) => `layout(set = 1, binding = ${binding}) uniform texture2D triangle_image_${binding};
layout(set = 1, binding = ${sampler}) uniform sampler triangle_sampler_${binding};
#define ${name} sampler2D(triangle_image_${binding}, triangle_sampler_${binding})
`).join('')}layout(location = 0) in vec2 triangle_corner;
layout(location = 0) out vec4 triangle_color;
${GLSL_HELP}`;
  // It knows these words, but not everywhere where they are allowed. WebGPU has only the highest precision.
  const plain = body.replace(/\bprecision\s+(?:highp|mediump|lowp)\s+\w+\s*;|\b(?:highp|mediump|lowp)\b/g, (text) => text.replace(/[^\n]/g, ' '));
  try {
    const wgsl = checked(() => parseGlsl(`${head}${plain}\n${GLSL_MAIN}`, { stage: 'fragment' }), writeWgsl).replace(/(@fragment\s+fn )main\(/, `$1${FRAGMENT_ENTRY}(`);
    // GLSL reads textures in branches too, and leaves the borders of these to chance.
    return `diagnostic(off, derivative_uniformity);\n${wgsl}\n${VERTEX_MODULE}`;
  } catch (cause) {
    const { message, line, column } = placed(cause, head.split('\n').length - 1);
    const text = message.replace(/ \(line \d+, column \d+\)$/, '');
    // naga can count on after the end.
    const isInside = line <= plain.split('\n').length;
    throw new ShaderError(inWords(text), isInside ? line : 0, isInside ? column : 0, { cause, api: 'webgpu' });
  }
}
