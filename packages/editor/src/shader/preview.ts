/**
 * Draws a shader on a picture, with WebGL2 or with WebGPU. Both programs are the same as those that
 * the engine uses.
 */
import type { readShader } from 'triangle/editor';
import { GL_VERTEX } from '../../../engine/src/render/effects/module.ts';

export type Source = ReturnType<typeof readShader>;
export type Values = Readonly<Record<string, number | readonly number[]>>;

export interface Preview {
  /** Throws, or rejects, if the shader doesn't build. */
  use(source: Source): Promise<void>;
  show(picture: ImageBitmap, pixelsPerMeter: number, isSmooth: boolean): void;
  /** Draws into a canvas of its own and copies that to the given one. */
  draw(target: HTMLCanvasElement, values: Values, time: number): void;
  destroy(): void;
}

function fill(source: Source, values: Values, time: number): Float32Array<ArrayBuffer> {
  const data = new Float32Array(source.size);
  for (const { name, offset, count, first } of source.settings) {
    const value = values[name] ?? (name === 'time' ? time : first) ?? 0;
    data.set(typeof value === 'number' ? [value] : value.slice(0, count), offset);
  }
  return data;
}

/** Its layout is that of `TrianglePass`. */
const passOf = (width: number, height: number, meter: number, time: number): Float32Array<ArrayBuffer> => new Float32Array([0, 0, width, height, width, height, 1 / width, 1 / height, meter, time, 0, 0]);
const hasSettings = ({ settings }: Source): boolean => settings.length > 0;

function copy(from: HTMLCanvasElement | ImageBitmap, target: HTMLCanvasElement, isUpsideDown: boolean): void {
  const context = target.getContext('2d')!;
  context.setTransform(1, 0, 0, isUpsideDown ? -1 : 1, 0, isUpsideDown ? target.height : 0);
  context.clearRect(0, 0, target.width, target.height);
  context.imageSmoothingEnabled = target.width < from.width;
  context.drawImage(from, 0, 0, target.width, target.height);
}

/** The most pixels at a side. A larger picture is made smaller. */
const LIMIT = 512;
const sizeOf = ({ width, height }: ImageBitmap, least: number): readonly [number, number] => {
  const scale = Math.min(LIMIT / Math.max(width, height), Math.max(Math.floor(least / Math.max(width, height)), 1));
  return [Math.max(Math.round(width * scale), 1), Math.max(Math.round(height * scale), 1)];
};

export function createGlPreview(): Preview | null {
  const canvas = document.createElement('canvas');
  const gl = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: true, antialias: false, preserveDrawingBuffer: true });
  if (gl === null) return null;
  const [pass, own, corners] = [gl.createBuffer(), gl.createBuffer(), gl.createBuffer()];
  const texture = gl.createTexture();
  gl.bindBuffer(gl.ARRAY_BUFFER, corners);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW);
  let program: WebGLProgram | null = null;
  let now: Source | null = null;
  let meter = 32;
  let size: readonly [number, number] = [1, 1];
  const compile = (kind: number, text: string): WebGLShader => {
    const shader = gl.createShader(kind)!;
    gl.shaderSource(shader, text);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(`WebGL2: ${gl.getShaderInfoLog(shader)}`);
    return shader;
  };
  return {
    async use(source) {
      const next = gl.createProgram();
      const parts = [compile(gl.VERTEX_SHADER, GL_VERTEX), compile(gl.FRAGMENT_SHADER, source.glsl!)];
      for (const part of parts) gl.attachShader(next, part);
      gl.bindAttribLocation(next, 0, 'aCorner');
      gl.linkProgram(next);
      if (!gl.getProgramParameter(next, gl.LINK_STATUS)) throw new Error(`WebGL2: ${gl.getProgramInfoLog(next)}`);
      for (const part of parts) gl.deleteShader(part);
      if (program !== null) gl.deleteProgram(program);
      program = next;
      now = source;
      const blocks = gl.getProgramParameter(program, gl.ACTIVE_UNIFORM_BLOCKS) as number;
      for (let index = 0; index < blocks; index++) gl.uniformBlockBinding(program, index, gl.getActiveUniformBlockName(program, index)!.startsWith('TrianglePass') ? 0 : 1);
    },
    show(picture, pixelsPerMeter, isSmooth) {
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, picture);
      const filter = isSmooth ? gl.LINEAR : gl.NEAREST;
      for (const [key, value] of [[gl.TEXTURE_MIN_FILTER, filter], [gl.TEXTURE_MAG_FILTER, filter], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]] as const) gl.texParameteri(gl.TEXTURE_2D, key, value);
      [size, meter] = [sizeOf(picture, 128), pixelsPerMeter];
      [canvas.width, canvas.height] = size;
      meter = pixelsPerMeter * (size[0] / picture.width);
    },
    draw(target, values, time) {
      if (program === null || now === null) return;
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.useProgram(program);
      for (const [index, buffer, data] of [[0, pass, passOf(size[0], size[1], meter, time)], [1, own, fill(now, values, time)]] as const) {
        gl.bindBufferBase(gl.UNIFORM_BUFFER, index, buffer);
        gl.bufferData(gl.UNIFORM_BUFFER, data, gl.DYNAMIC_DRAW);
      }
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.bindBuffer(gl.ARRAY_BUFFER, corners);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      copy(canvas, target, true);
    },
    destroy() {
      gl.getExtension('WEBGL_lose_context')?.loseContext();
    },
  };
}

export async function createGpuPreview(): Promise<Preview | null> {
  const adapter = await navigator.gpu?.requestAdapter();
  const device = await adapter?.requestDevice();
  if (!device) return null;
  // Chrome without a real graphics card copies nothing from a canvas on the page, but it does from this kind.
  const canvas = new OffscreenCanvas(1, 1);
  const context = canvas.getContext('webgpu');
  if (context === null) return null;
  const format = navigator.gpu.getPreferredCanvasFormat();
  const buffer = (data: Float32Array<ArrayBuffer>, usage: number): GPUBuffer => { const made = device.createBuffer({ size: data.byteLength, usage: usage | GPUBufferUsage.COPY_DST }); device.queue.writeBuffer(made, 0, data); return made; };
  const corners = buffer(new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), GPUBufferUsage.VERTEX);
  const pass = buffer(new Float32Array(12), GPUBufferUsage.UNIFORM);
  let own: GPUBuffer | null = null;
  let pipeline: GPURenderPipeline | null = null;
  let texture: GPUTexture | null = null;
  let sampler: GPUSampler | null = null;
  let now: Source | null = null;
  let groups: GPUBindGroup[] = [];
  let size: readonly [number, number] = [1, 1];
  let meter = 32;
  const join = (): void => {
    if (pipeline === null || texture === null || now === null) return;
    const view = texture.createView();
    groups = [
      device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer: pass } }, { binding: 1, resource: view }, { binding: 2, resource: sampler! }] }),
      device.createBindGroup({ layout: pipeline.getBindGroupLayout(1), entries: [...(hasSettings(now) ? [{ binding: 0, resource: { buffer: own! } }] : []), ...now.textures.flatMap((each) => [{ binding: each.binding, resource: view }, { binding: each.sampler, resource: sampler! }])] }),
    ];
  };
  return {
    async use(source) {
      device.pushErrorScope('validation');
      const visibility = GPUShaderStage.FRAGMENT;
      const module = device.createShaderModule({ code: source.wgsl! });
      const layout = device.createPipelineLayout({ bindGroupLayouts: [
        device.createBindGroupLayout({ entries: [{ binding: 0, visibility, buffer: {} }, { binding: 1, visibility, texture: {} }, { binding: 2, visibility, sampler: {} }] }),
        device.createBindGroupLayout({ entries: [...(hasSettings(source) ? [{ binding: 0, visibility, buffer: {} }] : []), ...source.textures.flatMap((each) => [{ binding: each.binding, visibility, texture: {} }, { binding: each.sampler, visibility, sampler: {} }])] }),
      ] });
      const next = device.createRenderPipeline({
        layout, primitive: { topology: 'triangle-strip' },
        vertex: { module, entryPoint: 'triangle_vertex', buffers: [{ arrayStride: 8, attributes: [{ shaderLocation: 0, offset: 0, format: 'float32x2' }] }] },
        fragment: { module, entryPoint: 'triangle_fragment', targets: [{ format }] },
      });
      const error = await device.popErrorScope();
      if (error !== null) throw new Error(`WebGPU: ${error.message}`);
      own?.destroy();
      own = buffer(new Float32Array(source.size), GPUBufferUsage.UNIFORM);
      [pipeline, now] = [next, source];
      join();
    },
    show(picture, pixelsPerMeter, isSmooth) {
      texture?.destroy();
      texture = device.createTexture({ size: [picture.width, picture.height], format: 'rgba8unorm', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT });
      device.queue.copyExternalImageToTexture({ source: picture }, { texture, premultipliedAlpha: true }, [picture.width, picture.height]);
      const filter = isSmooth ? 'linear' : 'nearest';
      sampler = device.createSampler({ magFilter: filter, minFilter: filter });
      size = sizeOf(picture, 128);
      [canvas.width, canvas.height] = size;
      meter = pixelsPerMeter * (size[0] / picture.width);
      join();
    },
    draw(target, values, time) {
      if (pipeline === null || now === null || groups.length === 0) return;
      device.queue.writeBuffer(pass, 0, passOf(size[0], size[1], meter, time));
      device.queue.writeBuffer(own!, 0, fill(now, values, time));
      // Each time, since Firefox forgets this when the picture is handed over below.
      context.configure({ device, format, alphaMode: 'premultiplied' });
      const encoder = device.createCommandEncoder();
      const run = encoder.beginRenderPass({ colorAttachments: [{ view: context.getCurrentTexture().createView(), loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 0] }] });
      run.setPipeline(pipeline);
      groups.forEach((group, index) => run.setBindGroup(index, group));
      run.setVertexBuffer(0, corners);
      run.draw(4);
      run.end();
      device.queue.submit([encoder.finish()]);
      const picture = canvas.transferToImageBitmap();
      copy(picture, target, false);
      picture.close();
    },
    destroy() {
      // Firefox can stand still if the device goes while it still draws, as in the engine.
      void device.queue.onSubmittedWorkDone().finally(() => device.destroy());
    },
  };
}

/** Something to look at in projects without pictures. */
export function samplePicture(): Promise<ImageBitmap> {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 128;
  const context = canvas.getContext('2d')!;
  const oval = (x: number, y: number, width: number, height: number, color: string): void => { context.fillStyle = color; context.beginPath(); context.ellipse(x, y, width, height, 0, 0, 7); context.fill(); };
  context.fillStyle = '#5FA854';
  context.beginPath();
  context.moveTo(10, 100); context.bezierCurveTo(10, 48, 38, 30, 64, 30); context.bezierCurveTo(90, 30, 118, 48, 118, 100); context.quadraticCurveTo(118, 114, 102, 114); context.lineTo(26, 114); context.quadraticCurveTo(10, 114, 10, 100);
  context.fill();
  context.save(); context.clip(); oval(64, 74, 58, 46, '#7BC96F'); context.restore();
  oval(42, 52, 13, 8, '#B4E5AB'); oval(48, 80, 7, 9, '#1A2233'); oval(80, 80, 7, 9, '#1A2233'); oval(50, 77, 2.4, 3, '#FFFFFF'); oval(82, 77, 2.4, 3, '#FFFFFF');
  return createImageBitmap(canvas);
}
