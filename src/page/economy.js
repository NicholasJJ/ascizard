// The economy: foo, the jar it collects in, and what can be bought.
// No drawing and no browser APIs in here, so it can be run and tested alone.
//
// Foo arrives one orb at a time, through the hole in the cave floor (see
// cave.js); an orb that lands in a full jar is lost. Everything the player owns
// is a count in `owned`, and every number is worked out from those counts.
//
// Pacing (for now a quick introduction): the cave within a minute or two,
// legs within five to ten. Played without a wasted second it is 40 seconds to
// the cave and a little under four minutes to the legs.

/**
 * What the peddler sells. `cost(n)` is the price of the next one when n are
 * already owned; `max` is how many can be owned.
 */
export const ITEMS = {
  eyes: { name: 'a pair of eyes', max: 1, cost: () => 5 },
  jar: { name: 'a bigger jar', max: 4, cost: (n) => [8, 25, 90, 300][n] },
  cave: { name: 'foo generation management', max: 1, cost: () => 25 },
  legs: { name: 'a pair of legs', max: 1, cost: () => 1500 },
};

const JAR_SIZES = [10, 30, 100, 400, 1500];
/** Foo to erase one character of dirt. */
export const DIG_COST = 3;
/** Foo to erase one character of stone: dear enough that it is slid aside instead. */
export const STONE_COST = 50;
/** Foo for each character of dirt or stone moved by an indent. */
export const SLIDE_COST = 1;
/** Foo for each character of dirt typed into the cave (a bridge, a ramp). */
export const PLACE_COST = 4;

export class Economy {
  constructor(saved = null) {
    this.foo = 0;
    this.earned = 0; // all the foo ever caught: used to pace what happens when
    this.spilled = 0;
    this.owned = Object.fromEntries(Object.keys(ITEMS).map((id) => [id, 0]));
    if (saved) this.load(saved);
  }

  get capacity() { return JAR_SIZES[this.owned.jar]; }
  get full() { return this.foo >= this.capacity; }

  /** An orb reaches the jar. Returns whether it went in. */
  catch() {
    if (this.full) { this.spilled++; return false; }
    this.foo++;
    this.earned++;
    return true;
  }

  /** Pay for something that isn't an item (digging). Returns whether there was enough. */
  spend(n) {
    if (this.foo < n) return false;
    this.foo -= n;
    return true;
  }

  /** What the next one of these costs, or null if there are no more to buy. */
  price(id) {
    const item = ITEMS[id];
    if (!item || this.owned[id] >= item.max) return null;
    return item.cost(this.owned[id]);
  }

  /** @returns {'ok' | 'poor' | 'sold-out' | 'unknown'} */
  buy(id) {
    if (!ITEMS[id]) return 'unknown';
    const cost = this.price(id);
    if (cost === null) return 'sold-out';
    if (this.foo < cost) return 'poor';
    this.foo -= cost;
    this.owned[id]++;
    return 'ok';
  }

  save() {
    return { foo: this.foo, earned: this.earned, spilled: this.spilled, owned: { ...this.owned } };
  }

  load(s) {
    const n = (v) => (Number.isFinite(v) && v >= 0 ? Math.floor(v) : 0);
    this.earned = n(s.earned);
    this.spilled = n(s.spilled);
    for (const id of Object.keys(this.owned)) this.owned[id] = Math.min(n(s.owned?.[id]), ITEMS[id].max);
    this.foo = Math.min(n(s.foo), this.capacity);
  }
}
