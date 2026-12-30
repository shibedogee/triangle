/** Where the sound of a bus goes, and how loud it is on the way. */

/** The highest samples of the last 20 ms, left and right. Until it is read for the first time, it costs nothing. */
export class StereoMeter {
  readonly #node: AudioNode;
  readonly #samples = new Float32Array(1024);
  #sides: readonly AnalyserNode[] | null = null;

  constructor(node: AudioNode) {
    this.#node = node;
  }

  #open(): readonly AnalyserNode[] {
    const { context } = this.#node;
    // What is mono is heard on both sides.
    const both = new GainNode(context, { channelCount: 2, channelCountMode: 'explicit' });
    const splitter = new ChannelSplitterNode(context, { numberOfOutputs: 2 });
    this.#node.connect(both).connect(splitter);
    return [0, 1].map((side) => {
      const analyser = new AnalyserNode(context, { fftSize: this.#samples.length });
      splitter.connect(analyser, side);
      return analyser;
    });
  }

  read(): readonly [number, number] {
    const [left, right] = (this.#sides ??= this.#open()).map((analyser) => {
      analyser.getFloatTimeDomainData(this.#samples);
      return this.#samples.reduce((most, sample) => Math.max(most, Math.abs(sample)), 0);
    });
    return [left!, right!];
  }
}

/** Puts a bus between left and right, and leads it to another one instead of the master. */
export class Route {
  readonly #node: StereoPannerNode;
  readonly #meter: StereoMeter;
  #pan: number;

  /** `times` is how many times as loud it is behind `from`. */
  constructor(from: AudioNode, { pan, usual, to, times }: { readonly pan: number; readonly usual: AudioNode; readonly to: AudioNode; readonly times: number }) {
    this.#pan = pan;
    // A mono sound would lose 3 dB in the middle.
    this.#node = new StereoPannerNode(from.context, { pan, channelCount: 2, channelCountMode: 'explicit' });
    from.disconnect(usual);
    from.connect(new GainNode(from.context, { gain: times })).connect(this.#node).connect(to);
    this.#meter = new StereoMeter(this.#node);
  }

  get pan(): number {
    return this.#pan;
  }

  set pan(pan: number) {
    this.#pan = pan;
    this.#node.pan.setTargetAtTime(pan, this.#node.context.currentTime, 0.01);
  }

  levels(): readonly [number, number] {
    return this.#meter.read();
  }
}
