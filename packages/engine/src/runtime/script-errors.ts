import type { NodeState } from './node-state.ts';

export type HookName =
  | 'onReady'
  | 'onUpdate'
  | 'onFixedUpdate'
  | 'onDestroy'
  | 'onHotReload'
  | 'onContact'
  | 'onContactEnd'
  | 'onHit'
  | 'onClick'
  | 'onChange'
  | 'onSubmit'
  | 'a listener'
  | 'a timer'
  | 'a tween'
  | 'an animation event'
  | 'a timeline'
  | 'a watched value';

type LifeHook = 'onReady' | 'onDestroy' | 'onHotReload' | 'onUpdate' | 'onFixedUpdate';

/** An error that a script threw. `cause` is what it threw. */
export class ScriptError extends Error {
  override readonly name = 'ScriptError';
  /** Path of the script, or null for a node that another script made with `new`. */
  readonly script: string | null;
  readonly node: string;
  readonly hook: HookName;

  constructor(script: string | null, node: string, hook: HookName, cause: unknown) {
    const reason = cause instanceof Error ? cause.message : String(cause);
    super(`${script ?? 'A script'}: ${hook} of "${node}" failed: ${reason}`, { cause });
    this.script = script;
    this.node = node;
    this.hook = hook;
  }
}

/** Where in the code an error comes from: its stack without the message, which may vary. */
function originOf(error: unknown): string {
  if (!(error instanceof Error) || error.stack === undefined) return String(error);
  return error.stack.replace(error.message, '');
}

/** Runs the hooks of scripts, so that one that throws doesn't stop the others. */
export class ScriptErrors {
  readonly #report: (error: ScriptError) => void;
  readonly #seen = new Set<string>();
  /** The node whose code runs now, or null between hooks. */
  active: NodeState | null = null;

  constructor(report: (error: ScriptError) => void) {
    this.#report = report;
  }

  run(state: NodeState, hook: LifeHook, dt = 0): void {
    const before = this.active;
    this.active = state;
    try {
      const result: unknown = state.node[hook](dt);
      if (result instanceof Promise) this.#watch(state, hook, result);
    } catch (error) {
      this.add(state, hook, error);
    } finally {
      this.active = before;
    }
  }

  /** Calls something that a script handed over. `state` is the node that did, if it is known. */
  call(state: NodeState | null, hook: HookName, run: () => unknown): void {
    const before = this.active;
    this.active = state;
    try {
      const result = run();
      if (result instanceof Promise) this.#watch(state, hook, result);
    } catch (error) {
      this.add(state, hook, error);
    } finally {
      this.active = before;
    }
  }

  /** A hook can be an async function, whose errors arrive later. */
  #watch(state: NodeState | null, hook: HookName, result: Promise<unknown>): void {
    result.catch((error: unknown) => {
      this.add(state, hook, error);
    });
  }

  /** Reports an error, unless the same line has failed in the same hook and node before. */
  add(state: NodeState | null, hook: HookName, error: unknown): void {
    const script = state?.script ?? null;
    const name = state?.name ?? 'the game';
    const key = [script, name, hook, originOf(error)].join('\n');
    if (this.#seen.has(key)) return;
    this.#seen.add(key);
    this.#report(new ScriptError(script, name, hook, error));
  }

  /** Lets errors that were reported before be reported again. */
  forget(): void {
    this.#seen.clear();
  }
}
