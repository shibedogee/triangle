import { Rectangle, type RenderOptions, type WebGLRenderer, type WebGPURenderer } from 'pixi.js';
import { DrawScene } from './drawScene.ts';
import { EffectProgram, type WithPixi } from './effects/effectProgram.ts';
import type { LibraryName } from './effects/library.ts';
import { PassScene } from './effects/passNode.ts';
import { type LightingPrograms, makeLightingPrograms } from './lighting/programs.ts';
import type { DrawnTexture, EffectSource, PaintDevice, PassPlace, Rgba, SceneKind, Surface } from './paintDevice.ts';
import { ParticleBuffers } from './particles/particleBuffers.ts';
import { ParticleNode } from './particles/particleNode.ts';
import type { PixiBackend } from './pixiBackend.ts';
import { type PairProgram, SpriteBatcher } from './spriteBatcher.ts';
import { SpriteTexture } from './spriteTexture.ts';
import { CanvasTexture, type TargetKind } from './targetTexture.ts';
import { type Quality, SPRITES_PER_BATCH, type Texture } from './types.ts';

/** Draws with PixiJS what the painter plans. All textures that it gets are its own. */
export class PixiDevice implements PaintDevice {
  readonly maxTextureSize: number;
  readonly white: SpriteTexture;
  readonly libraryGlsl: Readonly<Record<LibraryName, string>> | null;
  readonly #backend: PixiBackend;
  readonly #renderer: WebGLRenderer | WebGPURenderer;
  readonly #textures: ReadonlySet<unknown>;
  /** Made for the first light that falls on a normal map. */
  #lighting: LightingPrograms | null = null;
  readonly #pass = new PassScene();
  readonly #particles: ParticleBuffers;
  readonly #kind: TargetKind;
  readonly #spritesPerBatch: number;

  /** `textures` are the ones that sprites and meshes may use. */
  constructor(backend: PixiBackend, textures: ReadonlySet<unknown>, { antialias = false, spritesPerBatch = SPRITES_PER_BATCH }: Quality) {
    this.#kind = { format: backend.targetFormat, antialias };
    this.#spritesPerBatch = spritesPerBatch;
    this.#backend = backend;
    this.#renderer = backend.renderer;
    this.#textures = textures;
    this.maxTextureSize = backend.maxTextureSize;
    this.libraryGlsl = backend.libraryGlsl;
    this.#particles = new ParticleBuffers(backend.renderer);
    const data = new Uint8Array([255, 255, 255, 255]);
    this.white = new SpriteTexture({ width: 1, height: 1, data }, { filter: 'linear' }, backend, () => {});
  }

  createDrawnTexture(width: number, height: number): DrawnTexture {
    return new CanvasTexture(width, height, this.#kind);
  }

  readonly #makeParticles = (): ParticleNode => new ParticleNode(this.#particles, this.#backend.particlesGlsl);

  #programFor(kind: SceneKind): PairProgram | null {
    if (kind === 'picture') return null;
    return (this.#lighting ??= makeLightingPrograms(this.#backend.lightingGlsl))[kind];
  }

  createScene(kind: SceneKind): DrawScene {
    return new DrawScene(this.#textures, this.white, this.#makeParticles, this.#programFor(kind));
  }

  createProgram(source: EffectSource): EffectProgram {
    return new EffectProgram(source, this.#backend.name === 'webgpu', this.white);
  }

  drawScene(scene: DrawScene, surface: Surface, clear: Rgba | null): void {
    SpriteBatcher.most = this.#spritesPerBatch;
    this.#render(scene.container, surface, clear, scene.view);
  }

  drawEffect(program: EffectProgram, picture: Texture, other: Texture | null, place: PassPlace, surface: Surface): void {
    program.setPictures(picture, other);
    program.update(place, picture);
    this.#pass.shader = program.shader;
    this.#render(this.#pass.container, surface, [0, 0, 0, 0]);
  }

  #render(container: RenderOptions['container'], { target, area }: Surface, clear: Rgba | null, transform?: RenderOptions['transform']): void {
    // PixiJS passes `frame` on to where it picks the target, but its types don't know that.
    const options: RenderOptions & { frame: Rectangle } = {
      container,
      clear: clear !== null,
      clearColor: clear ?? [0, 0, 0, 0],
      frame: new Rectangle(area.x, area.y, area.width, area.height),
      ...(transform && { transform }),
      ...(target && { target: (target as Texture & WithPixi).pixi }),
    };
    this.#renderer.render(options);
    // WebGL2 keeps the samples of a texture until it is told that nothing more comes.
    if (target && this.#kind.antialias && this.#backend.name === 'webgl2') this.#renderer.renderTarget.finishRenderPass();
  }

  endPicture(): void {
    this.#particles.endPicture();
  }

  destroy(): void {
    for (const { shader } of Object.values(this.#lighting ?? {})) shader.destroy();
    this.#pass.destroy();
    this.#particles.destroy();
    this.white.destroy();
  }
}
