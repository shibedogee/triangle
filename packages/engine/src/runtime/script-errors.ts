import type { NodeState } from './node-state.ts';

export type HookName =
  | 'onReady'
  | 'onUpdate'
  | 'onFixedUpdate'
  | 'onDestroy'
  | 'onContact'
  | 'onContactEnd';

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

  constructor(report: (error: ScriptError) => void) {
    this.#report = report;
  }

  run(state: NodeState, hook: 'onReady' | 'onDestroy'): void;
  run(state: NodeState, hook: 'onUpdate' | 'onFixedUpdate', dt: number): void;
  run(state: NodeState, hook: 'onReady' | 'onDestroy' | 'onUpdate' | 'onFixedUpdate', dt = 0): void {
    try {
      const result: unknown = state.node[hook](dt);
      // A hook can be an async function, whose errors arrive later.
      if (result instanceof Promise) {
        result.catch((error: unknown) => {
          this.add(state, hook, error);
        });
      }
    } catch (error) {
      this.add(state, hook, error);
    }
  }

  /** Reports an error, unless the same line has failed in the same hook and node before. */
  add(state: NodeState, hook: HookName, error: unknown): void {
    const key = [state.script, state.name, hook, originOf(error)].join('\n');
    if (this.#seen.has(key)) return;
    this.#seen.add(key);
    this.#report(new ScriptError(state.script, state.name, hook, error));
  }

  /** Lets errors that were reported before be reported again. */
  forget(): void {
    this.#seen.clear();
  }
}
