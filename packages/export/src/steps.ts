/** What an export does, one thing after the other, for whoever waits for it. */
import { ExportError, type GameFiles, type Problem, type ReadOptions } from './project.ts';
import { counted, encode } from './texts.ts';

export type StepKind = 'check' | 'scripts' | 'textures' | 'audio' | 'licenses' | 'program' | 'copies' | 'write';

export interface ExportStep {
  readonly kind: StepKind;
  /** Such as `Build 7 scripts · 41 KB`. What was found out is only in it when the step is done. */
  readonly text: string;
  /** Such as `Building scripts`. */
  readonly doing: string;
  readonly state: 'next' | 'now' | 'done' | 'failed';
  /** From 0 to 1. */
  readonly part: number;
}

/** Can give a promise, so that a page gets the time to show it. */
export type OnSteps = (steps: readonly ExportStep[]) => void | Promise<void>;

const DOING: Readonly<Record<StepKind, string>> = {
  check: 'Checking the project',
  scripts: 'Building scripts',
  textures: 'Packing textures',
  audio: 'Encoding audio',
  licenses: 'Adding licenses',
  program: 'Putting the game into the program',
  copies: 'Compressing copies',
  write: 'Writing the game',
};

export class Steps {
  #steps: readonly ExportStep[] = [];
  readonly #tell: OnSteps;
  readonly #signal: AbortSignal | undefined;

  constructor(tell: OnSteps = () => {}, signal?: AbortSignal) {
    this.#tell = tell;
    this.#signal = signal;
  }

  /** Those that are already there keep what is known about them. */
  plan(steps: readonly (readonly [kind: StepKind, text: string])[]): void {
    const known = new Map(this.#steps.map((step) => [step.kind, step]));
    this.#steps = steps.map(([kind, text]) => {
      const step = known.get(kind);
      return step !== undefined && step.state !== 'next' ? step : { kind, text, doing: DOING[kind], state: 'next', part: 0 };
    });
  }

  /** Runs one step. `run` gives what the step did, if that says more than the plan. */
  async run(kind: StepKind, run: (tell: (part: number) => Promise<void>) => Promise<string | void>): Promise<void> {
    await this.#change(kind, { state: 'now' });
    try {
      const text = await run((part) => this.#change(kind, { part }));
      await this.#change(kind, { state: 'done', part: 1, ...(typeof text === 'string' && { text }) });
    } catch (error) {
      // Whoever canceled it knows.
      if (this.#signal?.aborted !== true) await this.#change(kind, { state: 'failed' });
      throw error;
    }
  }

  async #change(kind: StepKind, change: Partial<ExportStep>): Promise<void> {
    this.#steps = this.#steps.map((step) => (step.kind === kind ? { ...step, ...change } : step));
    await this.#tell(this.#steps);
    this.#signal?.throwIfAborted();
  }
}

/**
 * The steps that each export begins with. The check goes on while the scripts are built, so the second step ends the first.
 * `plan` is called with what there is, once that is known.
 */
export async function readInSteps(
  steps: Steps,
  plan: (scripts: number, checked: Pick<GameFiles, 'files' | 'problems'>) => void,
  read: (onChecked: NonNullable<ReadOptions['onChecked']>) => Promise<GameFiles>,
): Promise<GameFiles> {
  const textOf = (problems: readonly Problem[]): string => {
    const errors = problems.filter(({ kind }) => kind === 'error').length;
    return `${counted(errors, 'error')}, ${counted(problems.length - errors, 'warning')}`;
  };
  let game!: GameFiles;
  let reading!: Promise<GameFiles>;
  let build = (): void => {};
  await steps.run('check', async () => {
    const building = new Promise<void>((resolve) => { build = resolve; });
    const text = await new Promise<string>((resolve, reject) => {
      reading = read(async (checked, scripts) => {
        plan(scripts, checked);
        resolve(`Check project · ${textOf(checked.problems)}`);
        await building;
      });
      reading.catch(reject);
    });
    return text;
  });
  await steps.run('scripts', async () => {
    build();
    game = await reading;
    const errors = game.problems.filter(({ kind }) => kind === 'error');
    if (errors.length > 0) throw new ExportError(errors);
    const { files, code } = game.scripts;
    return `Build ${counted(files.length, 'script')} · ${Math.ceil(encode(code).length / 1024)} KB`;
  });
  return game;
}
