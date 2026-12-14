// How the page's economy becomes the wizard's body in the 3D game.
//
// Each stat has a cup in the cave (cave.js). What matters is not how much foo
// a cup has swallowed but how fast it is being fed: the stat follows the cup's
// intake, in orbs a second, smoothed over a few seconds.
//
// The page writes the result to localStorage whenever it saves; the 3D game
// reads it when it is arrived at from the page (/?from=page), so playing the
// page never changes the numbers the 3D scenes are tested with otherwise.

export const STATS_KEY = 'ascizard.stats';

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
    const v = s.base + s.per * Math.max(0, rates[s.id] ?? 0);
    out[s.id] = s.per >= 1 ? Math.round(v) : Math.round(v * 100) / 100;
  }
  return out;
}

export function writeStats(storage, stats) {
  try { storage?.setItem(STATS_KEY, JSON.stringify(stats)); } catch { /* private mode, or full */ }
}

/** The stats the page last wrote, or null if there are none (or they can't be read). */
export function readStats(storage) {
  try {
    const s = JSON.parse(storage?.getItem(STATS_KEY) ?? 'null');
    if (!s) return null;
    const out = {};
    for (const { id } of STATS) {
      if (!Number.isFinite(s[id]) || s[id] <= 0) return null;
      out[id] = s[id];
    }
    return out;
  } catch {
    return null;
  }
}

/** Was the 3D game walked into from the page? */
export function cameFromPage(search) {
  return new URLSearchParams(search).get('from') === 'page';
}
