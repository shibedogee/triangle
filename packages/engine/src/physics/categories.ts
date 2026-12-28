/** 64 bits, one per category, as two halves. */
export interface CategoryMask {
  readonly low: number;
  readonly high: number;
}

const everything: CategoryMask = { low: 0xffffffff, high: 0xffffffff };
const limit = 64;

/** The collision categories of one world. Each name gets a bit when a shape first uses it. */
export class Categories {
  readonly #bits = new Map<string, number>();

  /** The mask of the named categories. Default all of them, also those that are added later. */
  define(names: readonly string[] | undefined, field: string): CategoryMask {
    return combine(names, field, (name) => this.#bits.get(name) ?? this.#add(name));
  }

  /** The same for a query. A name that no shape uses matches nothing. */
  find(names: readonly string[] | undefined, field: string): CategoryMask {
    return combine(names, field, (name) => this.#bits.get(name));
  }

  #add(name: string): number {
    const bit = this.#bits.size;
    if (bit === limit) {
      throw new Error(
        `The collision category "${name}" is one too many: a physics world can have ${limit}. ` +
          `It has ${[...this.#bits.keys()].join(', ')}.`,
      );
    }
    this.#bits.set(name, bit);
    return bit;
  }
}

function combine(
  names: readonly string[] | undefined,
  field: string,
  bitOf: (name: string) => number | undefined,
): CategoryMask {
  if (names === undefined) return everything;
  if (!Array.isArray(names)) {
    throw new TypeError(`${field} must be a list of category names, such as ["Player"].`);
  }
  let low = 0;
  let high = 0;
  for (const name of names) {
    const bit = bitOf(name);
    if (bit === undefined) continue;
    if (bit < 32) low |= 1 << bit;
    else high |= 1 << (bit - 32);
  }
  return { low, high };
}
