import type { TextureSource } from '../render/types.ts';

type Area = readonly [x: number, y: number, width: number, height: number];

/** Pictures that an export has put together into larger ones, which are only kept while files are loading. */
export class Atlases {
  readonly #read: (file: string) => Promise<TextureSource>;
  readonly #cut: (picture: TextureSource, area: Area) => Promise<TextureSource>;
  readonly #open = new Map<string, Promise<TextureSource>>();
  #users = 0;

  constructor(read: (file: string) => Promise<TextureSource>, cut: (picture: TextureSource, area: Area) => Promise<TextureSource>) {
    this.#read = read;
    this.#cut = cut;
  }

  /** Keeps what it reads until `run` is done, since the next picture is most likely in the same file. */
  async during<T>(run: () => Promise<T>): Promise<T> {
    this.#users += 1;
    try {
      return await run();
    } finally {
      this.#users -= 1;
      if (this.#users === 0) this.#close();
    }
  }

  async picture(file: string, area: Area): Promise<TextureSource> {
    return this.during(async () => {
      let opening = this.#open.get(file);
      if (opening === undefined) {
        opening = this.#read(file);
        this.#open.set(file, opening);
        // One that failed is tried again the next time.
        opening.catch(() => this.#open.delete(file));
      }
      return this.#cut(await opening, area);
    });
  }

  #close(): void {
    for (const opening of this.#open.values()) void opening.then((picture) => { if ('close' in picture) picture.close(); }, () => {});
    this.#open.clear();
  }
}
