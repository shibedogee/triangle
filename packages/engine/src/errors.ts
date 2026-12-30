/** Errors that say more than their message, so that a tool can offer to fix them. For all parts of the engine. */

/** What a name should have stood for. */
export type Named =
  | 'key' | 'value' | 'field' | 'action' | 'animation' | 'bus' | 'camera' | 'class' | 'easing' | 'effect'
  | 'file' | 'layer' | 'node' | 'part' | 'region' | 'setting' | 'slice' | 'sound' | 'state' | 'terrain' | 'track';

/** A name that stands for nothing, and those that would have. With it, a tool can offer the one that was meant. */
export interface Unknown {
  readonly kind: Named;
  readonly name: string;
  readonly known: readonly string[];
  /** The node that should have it, for its parts. */
  readonly node?: string;
  /** The file that should have it, for the regions of a clip. */
  readonly file?: string;
}

/** Thrown for a name that a script or a file uses and that nothing has. */
export class NameError extends Error {
  readonly unknown: Unknown;

  constructor(message: string, kind: Named, name: string, known: Iterable<string>, owner: Pick<Unknown, 'node' | 'file'> = {}) {
    super(message);
    this.unknown = { kind, name, known: [...known], ...owner };
  }
}

/** Thrown when a file of the game can't be loaded, or not be used. */
export class LoadError extends Error {
  readonly path: string;
  /** Whether there is no such file, in place of one with something wrong in it. */
  readonly isMissing: boolean;
  /** The places that name it, such as `scenes/a.scene: nodes[3].sprite.texture`. */
  readonly usedIn: readonly string[];

  constructor(path: string, message: string, { isMissing = false, usedIn = [], ...options }: ErrorOptions & Partial<Pick<LoadError, 'isMissing' | 'usedIn'>> = {}) {
    super(message, options);
    this.path = path;
    this.isMissing = isMissing;
    this.usedIn = usedIn;
  }
}
