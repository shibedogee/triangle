/**
 * The places that a search has reached and still has to go on from. It is what A* and Dijkstra's
 * algorithm have in common: with an estimate of the rest of the way it is A*, without one Dijkstra's.
 * Places are numbers from 0 on. Its lists are used again for the next search, because a map can have
 * millions of places while most searches only see a few.
 */
export class Frontier {
  #costs = new Float64Array(0);
  #before = new Int32Array(0);
  /** The search that reached a place, times 2, and 1 more once the search has gone on from it. */
  #marks = new Uint32Array(0);
  #search = 0;
  // A heap: the smallest score comes first. A place can be in it several times.
  readonly #scores: number[] = [];
  readonly #places: number[] = [];

  /** Starts a new search among this many places. */
  begin(count: number): void {
    if (this.#costs.length < count) {
      this.#costs = new Float64Array(count);
      this.#before = new Int32Array(count);
      this.#marks = new Uint32Array(count);
      this.#search = 0;
    }
    this.#search += 1;
    this.#scores.length = this.#places.length = 0;
  }

  /** What it costs to get to a place, as far as is known. Infinity if it wasn't reached. */
  costOf(place: number): number {
    return this.#marks[place]! >> 1 === this.#search ? this.#costs[place]! : Infinity;
  }

  /** Where the search came from to this place, or -1 for a start. */
  beforeOf(place: number): number {
    return this.#before[place]!;
  }

  /** The places from the start to this one. */
  trace(place: number): number[] {
    const places: number[] = [];
    for (let at = place; at >= 0; at = this.#before[at]!) places.push(at);
    return places.reverse();
  }

  /**
   * A place can be reached at this cost, from another one or, with -1, from a start. `rest` is the
   * least that the way from there to the goal can cost. Returns whether that is the best so far.
   */
  reach(place: number, cost: number, from: number, rest: number): boolean {
    const mark = this.#marks[place]!;
    if (mark >> 1 === this.#search && ((mark & 1) === 1 || cost >= this.#costs[place]!)) return false;
    this.#marks[place] = this.#search * 2;
    this.#costs[place] = cost;
    this.#before[place] = from;
    this.#push(cost + rest, place);
    return true;
  }

  /** The most promising place to go on from, or -1 if there is none left. Each comes once. */
  next(): number {
    for (;;) {
      const place = this.#pop();
      if (place < 0) return -1;
      if ((this.#marks[place]! & 1) === 1) continue;
      this.#marks[place]! |= 1;
      return place;
    }
  }

  #push(score: number, place: number): void {
    const scores = this.#scores;
    const places = this.#places;
    let index = scores.length;
    while (index > 0) {
      const above = (index - 1) >> 1;
      if (scores[above]! <= score) break;
      scores[index] = scores[above]!;
      places[index] = places[above]!;
      index = above;
    }
    scores[index] = score;
    places[index] = place;
  }

  #pop(): number {
    const scores = this.#scores;
    const places = this.#places;
    if (scores.length === 0) return -1;
    const first = places[0]!;
    const score = scores.pop()!;
    const place = places.pop()!;
    const count = scores.length;
    if (count === 0) return first;
    let index = 0;
    for (;;) {
      let below = 2 * index + 1;
      if (below >= count) break;
      if (below + 1 < count && scores[below + 1]! < scores[below]!) below += 1;
      if (scores[below]! >= score) break;
      scores[index] = scores[below]!;
      places[index] = places[below]!;
      index = below;
    }
    scores[index] = score;
    places[index] = place;
    return first;
  }
}
