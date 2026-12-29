/** Runs code that was made in the page, and finds the way back from it to the scripts. */
import { messageOf } from '../state.ts';

/** Runs the text of a module. The names in the source map make the browser's own tools show the scripts. */
export async function loadModule(code: string, map: string | null, onAddress?: (url: string) => void): Promise<object> {
  const text = map === null ? code : `${code}//# sourceMappingURL=data:application/json;base64,${toBase64(map)}\n`;
  const url = URL.createObjectURL(new Blob([text], { type: 'text/javascript' }));
  onAddress?.(url);
  try {
    return (await import(/* @vite-ignore */ url)) as object;
  } catch (error) {
    // A page may forbid modules from such addresses, but allow them in the page itself.
    if (!/fetch|import|load/i.test(messageOf(error))) throw error;
    return await loadInPage(text);
  } finally {
    URL.revokeObjectURL(url);
  }
}

function loadInPage(code: string): Promise<object> {
  return new Promise((resolve, reject) => {
    const key = `triangle-${crypto.randomUUID()}`;
    const shared = globalThis as unknown as Record<string, unknown>;
    const script = document.createElement('script');
    script.type = 'module';
    const done = (run: () => void): void => {
      delete shared[key];
      removeEventListener('error', failed);
      script.remove();
      run();
    };
    const failed = (event: ErrorEvent): void => done(() => reject(event.error ?? new Error(event.message)));
    shared[key] = (module: object) => done(() => resolve(module));
    addEventListener('error', failed);
    script.textContent = code.replace(/\nexport \{([^}]*)\};?/, (_all, names: string) =>
      `\nglobalThis[${JSON.stringify(key)}]({ ${names.split(',').map((each) => { const [own, as] = each.trim().split(' as '); return `${as ?? own}: ${own}`; }).join(', ')} });`);
    document.head.append(script);
  });
}

function toBase64(text: string): string {
  let binary = '';
  for (const byte of new TextEncoder().encode(text)) binary += String.fromCharCode(byte);
  return btoa(binary);
}

// From the built code back to the scripts

export interface Place { readonly path: string; readonly line: number; readonly column: number }

/** For code that isn't in the module with all scripts, by its address. */
const others = new Map<string, Places>();
export const registerPlaces = (url: string, places: Places): void => void others.set(url, places);

const DIGITS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

/** Reads a source map, to say where in the scripts an error comes from. */
export class Places {
  readonly #map: { readonly sources: readonly string[]; readonly mappings: string } | null;
  #lines: (readonly [column: number, source: number, line: number, from: number])[][] | null = null;

  readonly #lengths: readonly number[];

  /** `lengths` has the number of lines of each script. Behind them, there is only what the build has added. */
  constructor(map: string | null, lengths: readonly number[] = []) {
    this.#lengths = lengths;
    this.#map = map === null ? null : JSON.parse(map);
  }

  /** Counts from 1, as the browser does. */
  find(line: number, column: number): Place | null {
    if (this.#map === null) return null;
    this.#lines ??= decode(this.#map.mappings);
    const segment = this.#lines[line - 1]?.findLast(([at]) => at <= column - 1);
    if (segment === undefined || segment[2] >= (this.#lengths[segment[1]] ?? Infinity)) return null;
    const source = this.#map.sources[segment[1]] ?? '';
    const path = source.replace(/^.*?(project|incline):/, '');
    return source.includes('incline:') ? null : { path, line: segment[2] + 1, column: segment[3] + 1 };
  }

  /** The first place in a script that the stack of an error names. */
  ofError(error: unknown): Place | null {
    for (let each = error; each instanceof Error; each = each.cause) {
      if (each.cause instanceof Error) continue;
      for (const [, url, line, column] of (each.stack ?? '').matchAll(/(blob:[^\s)]*?):(\d+):(\d+)/g)) {
        const place = (others.get(url!) ?? this).find(Number(line), Number(column));
        if (place !== null) return place;
      }
    }
    return null;
  }
}

function decode(mappings: string): (readonly [number, number, number, number])[][] {
  let [source, line, from] = [0, 0, 0];
  return mappings.split(';').map((row) => {
    let column = 0;
    const segments: [number, number, number, number][] = [];
    for (const text of row.split(',')) {
      if (text === '') continue;
      const values: number[] = [];
      let [value, shift] = [0, 0];
      for (const letter of text) {
        const digit = DIGITS.indexOf(letter);
        value += (digit & 31) << shift;
        shift += 5;
        if (digit & 32) continue;
        values.push(value & 1 ? -(value >> 1) : value >> 1);
        [value, shift] = [0, 0];
      }
      column += values[0]!;
      if (values.length < 4) continue;
      source += values[1]!;
      line += values[2]!;
      from += values[3]!;
      segments.push([column, source, line, from]);
    }
    return segments;
  });
}
