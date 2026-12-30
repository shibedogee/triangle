import type { AudioEffectKind, DuckDef } from '../audio/types.ts';
import { readSettings } from '../audio/effects.ts';
import type { EffectsOptions, EffectState } from '../audio/effects.worklet.ts';
import { nextTurn } from './turns.ts';

/**
 * Web Audio as far as Triangle and zvuk use it, on top of the mixer in `packages/native/src/mixer.c`.
 *
 * The nodes here know what is connected and what is planned. A part of the mixer stands for a node only while
 * sound can come through it, that is from the start of a source to its end. So nothing has to be freed by hand, as
 * in a browser, where a node that nobody hears simply goes away.
 */
const partKind = { gain: 1, source: 2, pan: 3, meter: 4, effects: 5 } as const;
/** `MixerSides`. */
const sides = { any: 0, both: 1, left: 2, right: 3 } as const;
/** `MixerAction` in `mixer.h`. */
const soundAction = {
  make: 1,
  free: 2,
  connect: 3,
  disconnect: 4,
  set: 5,
  ramp: 6,
  cancel: 7,
  start: 8,
  loop: 9,
  stop: 10,
  suspend: 11,
  resume: 12,
  target: 13,
} as const;

/** The loudspeaker. */
const SPEAKER = 0;
/** What a buffer of the browser is mixed in, as a rule. */
const BLOCK = 128;
/** A curve is drawn with at most so many straight lines, and one that is exponential with exactly so many. */
const MOST_LINES = 32;
/** Whatever is planned for later than this many changes ago can't matter any more. */
const NEVER = 1e9;

const sampleRate = nativeAsk('soundRate') || 48000;

/** The clock of the sound, which stands still while scripts run. */
let currentTime = nativeSoundTime();

const freeNumbers: number[] = [];
let lastNumber = 0;
const takeNumber = (): number => freeNumbers.shift() ?? ++lastNumber;

interface Change {
  readonly action: 5 | 6 | 13;
  readonly time: number;
  readonly value: number;
  readonly slowness: number;
}

/** A number that changes over time: a gain, a side or a speed. */
class Param {
  readonly #part: () => number;
  readonly #before: number;
  /** In the order of their times. */
  #changes: Change[] = [];

  constructor(part: () => number, value: number) {
    this.#part = part;
    this.#before = value;
  }

  get start(): number {
    return this.#before;
  }

  get value(): number {
    return this.#at(currentTime);
  }

  set value(value: number) {
    this.setValueAtTime(value, currentTime);
  }

  #at(time: number): number {
    let value = this.#before;
    let since = -Infinity;
    for (const [index, { action, time: at, value: goal, slowness }] of this.#changes.entries()) {
      if (action === soundAction.ramp) {
        if (time >= at) value = goal;
        else return since === -Infinity ? value : value + ((goal - value) * Math.max(time - since, 0)) / (at - since);
      } else if (time < at) return value;
      else if (action === soundAction.set) value = goal;
      else {
        const end = Math.min(this.#changes[index + 1]?.time ?? Infinity, time);
        value = goal + (value - goal) * Math.exp(-(end - at) / Math.max(slowness, 1e-9));
        since = end;
        continue;
      }
      since = at;
    }
    return value;
  }

  #add(action: Change['action'], value: number, time: number, slowness = 0): this {
    if (!Number.isFinite(value) || !Number.isFinite(time)) throw new TypeError('The value and its time have to be numbers');
    // Of what is over, only the last change still counts, since the next one goes on from there.
    const passed = this.#changes.findLastIndex((change) => change.time <= currentTime);
    if (passed > 1 && this.#changes[passed]!.action !== soundAction.target) this.#changes.splice(0, passed);
    const place = this.#changes.findLastIndex((change) => change.time <= time) + 1;
    this.#changes.splice(place, 0, { action, value, time, slowness });
    const part = this.#part();
    if (part !== 0) nativeSound(action, part, 0, 0, value, time, slowness);
    return this;
  }

  /** Tells a new part what is planned. */
  replay(part: number): void {
    for (const { action, value, time, slowness } of this.#changes) nativeSound(action, part, 0, 0, value, time, slowness);
  }

  setValueAtTime(value: number, time: number): this {
    return this.#add(soundAction.set, value, Math.max(time, currentTime));
  }

  linearRampToValueAtTime(value: number, time: number): this {
    // Without anything before it, a line begins where the value is now.
    if (this.#changes.length === 0) this.setValueAtTime(this.#before, currentTime);
    return this.#add(soundAction.ramp, value, Math.max(time, currentTime));
  }

  setTargetAtTime(value: number, time: number, slowness: number): this {
    if (slowness <= 0) return this.setValueAtTime(value, time);
    return this.#add(soundAction.target, value, Math.max(time, currentTime), slowness);
  }

  exponentialRampToValueAtTime(value: number, time: number): this {
    const { time: since = currentTime, value: from = this.#before } = this.#changes.at(-1) ?? {};
    if (from * value <= 0) return this.setValueAtTime(value, time);
    for (let line = 1; line <= MOST_LINES; line++) {
      const part = line / MOST_LINES;
      this.linearRampToValueAtTime(from * (value / from) ** part, since + (time - since) * part);
    }
    return this;
  }

  setValueCurveAtTime(values: ArrayLike<number>, time: number, seconds: number): this {
    const start = Math.max(time, currentTime);
    const last = values.length - 1;
    const lines = Math.min(last, MOST_LINES);
    this.setValueAtTime(values[0]!, start);
    for (let line = 1; line <= lines; line++) {
      const place = (line / lines) * last;
      const [low, part] = [Math.floor(place), place % 1];
      const value = values[low]! + ((values[low + 1] ?? values[low]!) - values[low]!) * part;
      this.linearRampToValueAtTime(value, start + (seconds * line) / lines);
    }
    return this;
  }

  cancelScheduledValues(time: number): this {
    this.#changes = this.#changes.filter((change) => change.time < time);
    const part = this.#part();
    if (part !== 0) nativeSound(soundAction.cancel, part, 0, 0, 0, time);
    return this;
  }

  cancelAndHoldAtTime(time: number): this {
    const at = Math.max(time, currentTime);
    const value = this.#at(at);
    const isOnLine = this.#changes.find((change) => change.time >= at)?.action === soundAction.ramp;
    this.cancelScheduledValues(at);
    return isOnLine ? this.linearRampToValueAtTime(value, at) : this.setValueAtTime(value, at);
  }
}

interface Edge {
  readonly to: Node;
  readonly input: number;
}

abstract class Node {
  readonly context: NativeAudioContext;
  /** What the mixer calls the part that stands for it, or 0 while there is none. */
  part = 0;
  /** The parts that send their sound here. */
  #feeds = 0;
  #edges: Edge[] = [];

  constructor(context: unknown) {
    this.context = context as NativeAudioContext;
  }

  /** Makes the part. */
  protected abstract make(): number;

  /** Whether there is sound although nothing comes in. */
  protected get isSource(): boolean {
    return false;
  }

  protected get isConnected(): boolean {
    return this.#edges.length > 0;
  }

  connect<To extends Node>(to: To, _output = 0, input = 0): To {
    if (this.#edges.some((edge) => edge.to === to && edge.input === input)) return to;
    const edge = { to, input };
    this.#edges.push(edge);
    if (this.part !== 0) this.#join(edge);
    this.check();
    return to;
  }

  disconnect(to?: Node, _output?: number, input?: number): void {
    const isMeant = (edge: Edge): boolean => (to === undefined || edge.to === to) && (input === undefined || edge.input === input);
    const cut = this.#edges.filter(isMeant);
    if (to !== undefined && cut.length === 0) throw new Error('These two aren’t connected');
    this.#edges = this.#edges.filter((edge) => !isMeant(edge));
    if (this.part !== 0) for (const edge of cut) this.#part(edge);
    this.check();
  }

  #join({ to, input }: Edge): void {
    to.#feeds += 1;
    to.check();
    nativeSound(soundAction.connect, this.part, to.part, input);
  }

  #part({ to, input }: Edge): void {
    nativeSound(soundAction.disconnect, this.part, to.part, input);
    to.#feeds -= 1;
    to.check();
  }

  /** Makes the part when sound can come, and frees it when none can. */
  check(): void {
    const isNeeded = this.#feeds > 0 || this.isSource;
    if (isNeeded === (this.part !== 0) || this === (this.context.destination as Node)) return;
    if (isNeeded) {
      this.part = this.make();
      for (const edge of this.#edges) this.#join(edge);
      return;
    }
    for (const edge of this.#edges) this.#part(edge);
    nativeSound(soundAction.free, this.part);
    freeNumbers.push(this.part);
    this.part = 0;
  }
}

function makePart(kind: number, param?: Param, side: number = sides.any): number {
  const part = takeNumber();
  nativeSound(soundAction.make, part, kind, side, param?.start ?? 0);
  param?.replay(part);
  return part;
}

class Speaker extends Node {
  override part: number = SPEAKER;

  protected make(): number {
    return SPEAKER;
  }
}

class NativeGainNode extends Node {
  readonly gain: Param;

  constructor(context: unknown, { gain = 1 }: { readonly gain?: number } = {}) {
    super(context);
    this.gain = new Param(() => this.part, gain);
  }

  protected make(): number {
    return makePart(partKind.gain, this.gain);
  }
}

class NativeStereoPannerNode extends Node {
  readonly pan: Param;
  readonly #side: number;

  constructor(context: unknown, { pan = 0, channelCount, channelCountMode }: Pick<StereoPannerOptions, 'pan' | 'channelCount' | 'channelCountMode'> = {}) {
    super(context);
    this.pan = new Param(() => this.part, pan);
    this.#side = channelCount === 2 && channelCountMode === 'explicit' ? sides.both : sides.any;
  }

  protected make(): number {
    return makePart(partKind.pan, this.pan, this.#side);
  }
}

class NativeAnalyserNode extends Node {
  fftSize: number;
  /** Behind a splitter, it hears one side. */
  side: number = sides.any;

  constructor(context: unknown, { fftSize = 2048 }: { readonly fftSize?: number } = {}) {
    super(context);
    this.fftSize = fftSize;
  }

  protected make(): number {
    return makePart(partKind.meter, undefined, this.side);
  }

  getFloatTimeDomainData(samples: Float32Array): void {
    if (this.part === 0) samples.fill(0);
    else nativeMeter(this.part, samples);
  }
}

/** Leads to meters, which take one of its sides by themselves. */
class NativeChannelSplitterNode extends NativeGainNode {
  override connect<To extends Node>(to: To, output = 0, input = 0): To {
    if (!(to instanceof NativeAnalyserNode)) throw new Error('Only a meter can hear one side of a sound here');
    to.side = output === 0 ? sides.left : sides.right;
    return super.connect(to, 0, input);
  }
}

/** zvuk puts one at its end until Triangle's own limiter takes the place. */
class PassingNode extends NativeGainNode {
  readonly threshold = new Param(() => 0, -24);
  readonly knee = new Param(() => 0, 30);
  readonly ratio = new Param(() => 0, 12);
  readonly attack = new Param(() => 0, 0.003);
  readonly release = new Param(() => 0, 0.25);
}

/** Frees the sounds of buffers that are gone. */
const buffers = typeof FinalizationRegistry === 'function' ? new FinalizationRegistry((sound: number) => nativeFreeSound(sound)) : null;

class NativeAudioBuffer {
  readonly length: number;
  readonly sampleRate: number;
  readonly numberOfChannels: number;
  /** What the mixer calls it. A buffer that scripts fill has none until it is played. */
  #sound = 0;
  readonly #channels: (Float32Array<ArrayBuffer> | undefined)[] = [];

  constructor({ length, sampleRate: rate, numberOfChannels = 1, sound = 0 }: { length: number; sampleRate: number; numberOfChannels?: number; sound?: number }) {
    if (numberOfChannels > 2) throw new RangeError('Sounds can have one or two channels here');
    this.length = length;
    this.sampleRate = rate;
    this.numberOfChannels = numberOfChannels;
    if (sound !== 0) this.#keep(sound);
  }

  #keep(sound: number): number {
    buffers?.register(this, sound, this);
    return (this.#sound = sound);
  }

  get duration(): number {
    return this.length / this.sampleRate;
  }

  /** Of a sound from a file it is a copy, which counts when the sound is played the next time. */
  getChannelData(channel: number): Float32Array<ArrayBuffer> {
    let samples = this.#channels[channel];
    if (samples === undefined) {
      samples = this.#channels[channel] = new Float32Array(this.length);
      if (this.#sound !== 0) nativeReadSound(this.#sound, channel, samples);
    }
    return samples;
  }

  copyToChannel(source: Float32Array, channel: number, start = 0): void {
    this.getChannelData(channel).set(source.subarray(0, this.length - start), start);
  }

  copyFromChannel(target: Float32Array, channel: number, start = 0): void {
    target.set(this.getChannelData(channel).subarray(start, start + target.length));
  }

  get sound(): number {
    if (this.#sound !== 0 && this.#channels.length === 0) return this.#sound;
    const samples = new Float32Array(this.length * this.numberOfChannels);
    for (let channel = 0; channel < this.numberOfChannels; channel++) samples.set(this.getChannelData(channel), channel * this.length);
    if (this.#sound !== 0) {
      buffers?.unregister(this);
      nativeFreeSound(this.#sound);
    }
    // The mixer has its own copy from here on.
    this.#channels.length = 0;
    return this.#keep(nativeMakeSound(this.numberOfChannels, this.length, samples) ?? 0);
  }
}

/** The sources that play, by their numbers. */
const playing = new Map<number, NativeSourceNode>();

class NativeSourceNode extends Node {
  buffer: NativeAudioBuffer | null;
  readonly playbackRate: Param;
  onended: ((event: Event) => void) | null = null;
  #loop: boolean;
  #loopStart: number;
  #loopEnd: number;
  #state: 'new' | 'started' | 'ended' = 'new';
  #start: readonly [when: number, offset: number] = [0, 0];

  constructor(
    context: unknown,
    { buffer = null, loop = false, loopStart = 0, loopEnd = 0, playbackRate = 1 }: { buffer?: unknown; loop?: boolean; loopStart?: number; loopEnd?: number; playbackRate?: number } = {},
  ) {
    super(context);
    this.buffer = buffer as NativeAudioBuffer | null;
    this.#loop = loop;
    this.#loopStart = loopStart;
    this.#loopEnd = loopEnd;
    this.playbackRate = new Param(() => this.part, playbackRate);
  }

  protected override get isSource(): boolean {
    return this.#state === 'started';
  }

  get loop(): boolean {
    return this.#loop;
  }

  set loop(loop: boolean) {
    this.#loop = loop;
  }

  get loopStart(): number {
    return this.#loopStart;
  }

  set loopStart(seconds: number) {
    this.#loopStart = seconds;
    this.#tellLoop();
  }

  get loopEnd(): number {
    return this.#loopEnd;
  }

  set loopEnd(seconds: number) {
    this.#loopEnd = seconds;
    this.#tellLoop();
  }

  #tellLoop(): void {
    if (this.part !== 0 && this.#loopEnd > this.#loopStart) nativeSound(soundAction.loop, this.part, 0, 0, this.#loopStart, this.#loopEnd);
  }

  protected make(): number {
    const part = makePart(partKind.source, this.playbackRate);
    playing.set(part, this);
    return part;
  }

  start(when = 0, offset = 0, seconds = Infinity): void {
    if (this.#state !== 'new') throw new Error('A source can only be started once');
    this.#state = 'started';
    this.#start = [Math.max(when, currentTime), Math.max(offset, 0)];
    this.check();
    this.#tellLoop();
    const sound = this.buffer?.sound ?? 0;
    if (sound === 0) {
      // Without anything to play, it ends at once.
      nextTurn(() => this.end());
      return;
    }
    nativeSound(soundAction.start, this.part, sound, this.#loop ? 1 : 0, ...this.#start);
    if (seconds < NEVER) this.stop(this.#start[0] + seconds / this.playbackRate.value);
  }

  stop(when = 0): void {
    if (this.#state === 'new') throw new Error('A source has to be started first');
    if (this.#state === 'started' && when < NEVER) nativeSound(soundAction.stop, this.part, 0, 0, Math.max(when, currentTime));
  }

  /** The mixer is done with it. */
  end(): void {
    if (this.#state !== 'started') return;
    this.#state = 'ended';
    playing.delete(this.part);
    this.check();
    this.onended?.({ type: 'ended', target: this } as unknown as Event);
  }
}

const EFFECT_KINDS: Readonly<Record<AudioEffectKind, readonly [kind: number, ...settings: string[]]>> = {
  lowPass: [1, 'cutoff'],
  highPass: [2, 'cutoff'],
  reverb: [3, 'size', 'mix'],
  delay: [4, 'time', 'feedback', 'mix'],
  compressor: [5, 'threshold', 'ratio'],
  limiter: [6, 'ceiling'],
};

/** How `Ducker` in `effects.ts` goes down and comes back, for each sample. */
const duckNumbers = ({ db = 9, attack = 0.05, release = 0.4 }: Omit<DuckDef, 'by'>): Float64Array => {
  const share = (seconds: number): number => 1 - Math.exp(-1 / (Math.max(seconds, 0.001) * sampleRate));
  return new Float64Array([10 ** (-Math.abs(db) / 20), share(attack), share(release)]);
};

/** Triangle's effects of a bus, which the mixer has itself. */
class NativeEffectsNode extends Node {
  readonly port = { postMessage: (effects: readonly EffectState[]): void => this.#set(effects) };
  readonly #duck: Float64Array | undefined;
  #effects: readonly EffectState[];

  constructor(context: unknown, name: string, { processorOptions: { effects, duck } }: { processorOptions: EffectsOptions }) {
    super(context);
    if (name !== 'triangle-effects') throw new Error(`There is no "${name}" for sound here`);
    this.#effects = effects;
    this.#duck = duck === null ? undefined : duckNumbers(duck);
  }

  /** Echoes still ring out when nothing plays. */
  protected override get isSource(): boolean {
    return this.isConnected;
  }

  protected make(): number {
    const part = makePart(partKind.effects);
    this.#tell(part);
    return part;
  }

  #set(effects: readonly EffectState[]): void {
    this.#effects = effects;
    if (this.part !== 0) this.#tell(this.part);
  }

  #tell(part: number): void {
    const numbers = this.#effects.flatMap(({ id, kind, enabled, settings }) => {
      const [number, ...names] = EFFECT_KINDS[kind];
      const known = readSettings(kind, settings);
      return [id, number, enabled ? 1 : 0, ...[0, 1, 2].map((index) => known[names[index] ?? ''] ?? 0)];
    });
    nativeEffects(part, new Float64Array(numbers), this.#effects.length, this.#duck);
  }
}

/** Reads a sound file. The mixer gets it with the rate that the loudspeaker has. */
export type DecodeSound = (bytes: Uint8Array) => Promise<{ readonly sound: number; readonly length: number; readonly channels: number }>;
let decodeSound: DecodeSound = () => Promise.reject(new Error('Sounds can’t be read yet'));

/** The contexts that run. A script can have one beside the engine's, and there is only one loudspeaker. */
const running = new Set<NativeAudioContext>();
let isOn = true;

/** The loudspeaker rests only while no context runs. */
function turnSpeaker(): void {
  if (isOn === running.size > 0) return;
  isOn = !isOn;
  nativeSound(isOn ? soundAction.resume : soundAction.suspend, SPEAKER);
}

class NativeAudioContext {
  readonly destination: Speaker = new Speaker(this);
  readonly sampleRate = sampleRate;
  readonly baseLatency = BLOCK / sampleRate;
  readonly audioWorklet = { addModule: async (): Promise<void> => {} };
  readonly listener = {};
  #state: AudioContextState = 'running';
  readonly #listeners = new Set<() => void>();
  readonly #heard = new Float64Array(3);

  constructor() {
    running.add(this);
    turnSpeaker();
  }

  get state(): AudioContextState {
    return this.#state;
  }

  get currentTime(): number {
    return currentTime;
  }

  get outputLatency(): number {
    nativeHeard(this.#heard);
    return Math.max(this.#heard[2]! / 1000 - this.baseLatency, 0);
  }

  getOutputTimestamp(): { contextTime: number; performanceTime: number } {
    nativeHeard(this.#heard);
    return { contextTime: this.#heard[0]!, performanceTime: this.#heard[1]! };
  }

  addEventListener(_type: 'statechange', listener: () => void): void {
    this.#listeners.add(listener);
  }

  removeEventListener(_type: 'statechange', listener: () => void): void {
    this.#listeners.delete(listener);
  }

  #turn(state: AudioContextState): Promise<void> {
    if (state !== this.#state && this.#state !== 'closed') {
      this.#state = state;
      if (state === 'running') running.add(this);
      else running.delete(this);
      turnSpeaker();
      nextTurn(() => { for (const listener of this.#listeners) listener(); });
    }
    return Promise.resolve();
  }

  suspend = (): Promise<void> => this.#turn('suspended');
  resume = (): Promise<void> => this.#turn('running');
  close = (): Promise<void> => this.#turn('closed');

  async decodeAudioData(file: ArrayBuffer): Promise<NativeAudioBuffer> {
    const { sound, length, channels } = await decodeSound(new Uint8Array(file));
    return new NativeAudioBuffer({ length, sampleRate, numberOfChannels: channels, sound });
  }

  createBuffer = (numberOfChannels: number, length: number, rate: number): NativeAudioBuffer => new NativeAudioBuffer({ numberOfChannels, length, sampleRate: rate });
  createGain = (): NativeGainNode => new NativeGainNode(this);
  createStereoPanner = (): NativeStereoPannerNode => new NativeStereoPannerNode(this);
  createAnalyser = (): NativeAnalyserNode => new NativeAnalyserNode(this);
  createBufferSource = (): NativeSourceNode => new NativeSourceNode(this);
  createDynamicsCompressor = (): PassingNode => new PassingNode(this);
}

/** Gives scripts the names of Web Audio. */
export function installSound(decode: DecodeSound): void {
  decodeSound = decode;
  Object.assign(globalThis, {
    AudioContext: NativeAudioContext,
    BaseAudioContext: NativeAudioContext,
    AudioNode: Node,
    AudioParam: Param,
    AudioBuffer: NativeAudioBuffer,
    GainNode: NativeGainNode,
    StereoPannerNode: NativeStereoPannerNode,
    AnalyserNode: NativeAnalyserNode,
    ChannelSplitterNode: NativeChannelSplitterNode,
    AudioBufferSourceNode: NativeSourceNode,
    AudioWorkletNode: NativeEffectsNode,
    DynamicsCompressorNode: PassingNode,
  });
}

/** Looks at the clock of the sound, at the start of each frame. */
export function beginSoundFrame(): void {
  currentTime = nativeSoundTime();
  for (let part = nativeNextEnded(); part !== 0; part = nativeNextEnded()) playing.get(part)?.end();
}
