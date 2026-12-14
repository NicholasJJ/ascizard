// How the foo economy becomes the wizard's body.
//
// Each stat has a cup in the cave (cave.js). What matters is not how much foo
// a cup has swallowed but how fast it is being fed: the stat follows the cup's
// intake, in orbs a second, smoothed over a few seconds.
//
// The home controller (Home.js) reads the cups every frame and sets the
// wizard's hp and magic from them.

/** The cups, in the order they stand in the cave. `per` = what one orb a second is worth. */
export const STATS = [
  { id: 'maxHp', label: 'max hp', base: 5, per: 5, unit: 'hp' },
  { id: 'maxMagic', label: 'max magic', base: 5, per: 5, unit: 'magic' },
  { id: 'magicRegen', label: 'magic recharge', base: 0.25, per: 0.4, unit: 'magic a second' },
];

/** @param rates { maxHp, maxMagic, magicRegen }: orbs a second into each cup */
export function statsFromRates(rates) {
  const out = {};
  for (const s of STATS) {
    // to the nearest quarter of an orb a second: a steady drip measures a little unsteady, and the stat shouldn't flicker
    const v = s.base + s.per * Math.round(Math.max(0, rates[s.id] ?? 0) * 4) / 4;
    out[s.id] = s.per >= 1 ? Math.round(v) : Math.round(v * 100) / 100;
  }
  return out;
}
