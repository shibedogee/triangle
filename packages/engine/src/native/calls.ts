/**
 * What the native library gives to scripts, as `core.c` in `packages/native` has it. Nothing else of a native game
 * reaches out of JavaScript.
 *
 * Bytes stay where they are, so the library reads and writes them directly. It keeps none of them after a call,
 * apart from `nativeDecode`.
 */
declare global {
  /** `level`: 0 debug, 1 info, 2 warning, 3 problem, 4 the game can't go on. */
  function nativeLog(level: number, text: string): void;
  /** Milliseconds, from the clock that all times here have. */
  function nativeNow(): number;
  function nativeAsk(what: 'width' | 'height' | 'pixelRatio' | 'fullscreen' | 'touch' | 'reducedMotion' | 'soundRate'): number;
  function nativeAsk(what: 'languages'): string;

  /** Bytes, or -1 if the game has no such file. */
  function nativeFileSize(path: string): number;
  function nativeReadFile(path: string, bytes: Uint8Array): void;
  /** Bytes, or -1 if nothing is saved there. Names have letters, digits, `-`, `_` and `.`. */
  function nativeSavedSize(name: string): number;
  /** These three give 0 if it didn't work. */
  function nativeLoad(name: string, bytes: Uint8Array): number;
  function nativeSave(name: string, bytes: Uint8Array): number;
  function nativeRemove(name: string): number;
  /** One name in each line. */
  function nativeList(): string;

  /** Reads an image or a sound on another thread, and gives the number of the job. Keep the bytes until it is done. */
  function nativeDecode(isSound: number, bytes: Uint8Array): number;
  /** 0 until it is done. Then `numbers` has the width and height, or the sound, its length and its channels. */
  function nativeDecoded(job: number, numbers: Float64Array): number;
  /** The pixels of the image that was done last: RGBA, not premultiplied. */
  function nativeTakePixels(pixels: Uint8Array): void;

  function nativeAddFont(family: string, bytes: Uint8Array): number;
  function nativeRemoveFont(family: string): void;
  /** `numbers` gets the width, and how far the font reaches above and below the line. */
  function nativeMeasureText(family: string, size: number, text: string, numbers: Float64Array): void;
  /** `outline` is the width of a line around the letters, or 0 for the letters. RGBA, not premultiplied. */
  function nativeWriteText(
    family: string,
    size: number,
    text: string,
    x: number,
    y: number,
    outline: number,
    color: number,
    pixels: Uint8Array | Uint8ClampedArray,
    width: number,
    height: number,
  ): void;

  /** `numbers` gets the language of shaders, the largest texture and the step between uniforms. Gives a name. */
  function nativeGraphics(numbers: Float64Array): string;
  /** 0 if there is no room for it. `flags` are from `textureFlag`. */
  function nativeMakeTexture(width: number, height: number, flags: number, pixels?: Uint8Array | Uint8ClampedArray): number;
  function nativeFreeTexture(texture: number): void;
  function nativeMakeProgram(
    name: string,
    vertex: string,
    fragment: string,
    vertexEntry: string,
    fragmentEntry: string,
    layout: Uint32Array,
    names: string,
  ): number;
  function nativeFreeProgram(program: number): void;
  /** Draws a frame. Gives 0 if the graphics card is lost. */
  function nativeDraw(
    data: ArrayBuffer,
    dataSize: number,
    passes: ArrayBuffer,
    passCount: number,
    draws: ArrayBuffer,
    drawCount: number,
    shows: number,
    samples: number,
  ): number;
  /** Gives 0 if it can't be read. */
  function nativeReadTexture(texture: number, width: number, height: number, pixels: Uint8Array): number;

  function nativeTitle(text: string): void;
  function nativeFullscreen(on: number): void;
  function nativeCursor(name: string): void;
  function nativeTyping(on: number, x: number, y: number, width: number, height: number): void;
  function nativeCopy(text: string): number | undefined;
  function nativeOpenUrl(url: string): void;
  function nativeRumble(gamepad: number, low: number, high: number, seconds: number): void;
  function nativeClose(): void;
  /** These two give 1 if the player is asked, and the answer comes as an event. A library that is older doesn't have them. */
  var nativeOpenFile: ((endings: string) => number | undefined) | undefined;
  var nativeSaveFile: ((name: string, bytes: Uint8Array) => number | undefined) | undefined;
  /** Reads the file of the event that is there right now. */
  function nativeTakeFile(bytes: Uint8Array): void;

  /** `action` is from `soundAction` in `sound.ts`. */
  function nativeSound(action: number, part: number, a?: number, b?: number, x?: number, y?: number, z?: number): number | undefined;
  function nativeEffects(part: number, effects: Float64Array, count: number, duck?: Float64Array): void;
  function nativeMeter(part: number, samples: Float32Array): void;
  /** The seconds of sound that were made. */
  function nativeSoundTime(): number;
  /** `numbers` gets a second of the sound, when the player hears it, and how many milliseconds sound takes to get there. */
  function nativeHeard(numbers: Float64Array): void;
  /** A source that has ended since the last call, or 0. */
  function nativeNextEnded(): number;
  /** One channel after the other. */
  function nativeMakeSound(channels: number, length: number, samples: Float32Array): number | undefined;
  function nativeReadSound(sound: number, channel: number, samples: Float32Array): void;
  function nativeFreeSound(sound: number): void;

  /** The library calls these three. */
  var triangleFrame: (now: number) => void;
  var triangleEvent: (...values: NativeEvent) => void;
  var triangleGamepad: (index: number, on: number, name: string, ...buttonsAndAxes: number[]) => void;
}

export type NativeEvent = [
  kind: number,
  time: number,
  on: number,
  code: number,
  x: number,
  y: number,
  width: number,
  height: number,
  pixelRatio: number,
  pointer: number,
  buttons: number,
  shift: number,
  command: number,
  text: string,
  length: number,
];

/** `TriangleEventKind` in `triangle_native.h`. */
export const eventKind = {
  resize: 1,
  fullscreen: 2,
  focus: 3,
  visible: 4,
  key: 5,
  text: 6,
  edit: 7,
  pointer: 8,
  pointerLeave: 9,
  wheel: 10,
  online: 12,
  file: 13,
} as const;

export const textureFlag = {
  /** Smooth between pixels. */
  smooth: 1,
  /** Passes draw on it. */
  drawable: 2,
  /** The pixels aren't premultiplied yet. */
  straight: 4,
  /** It begins again beyond its edges. */
  repeats: 8,
  /** Its pixels have 4 samples while passes draw on it. */
  fine: 16,
} as const;
