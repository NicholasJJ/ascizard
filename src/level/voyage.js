// Getting about between the ship and the islands.
//
// Every place is a scene of its own (a page of its own, in fact), so going from
// one to another is leaving one page and opening the next. Going by sea, that
// happens out on the water with nothing in sight but the sea, and the next page
// carries on from the last: the screen is held up until it is ready, and you are
// standing where you stood on deck (level/aboard.js). Otherwise a curtain of
// waves comes up over the view as you go and falls away as you arrive.
import { COLS, VIEW_ROWS, COLOR } from '../config.js';

/**
 * The chart: what there is to sail to.
 *   at      where it lies on the ocean: [bearing, distance] from the middle of it, degrees clockwise from north and metres
 *   hear    words that mean it, when you say where you are bound
 *   scene   what its page is asked for
 *   about   a line to go under its name
 *   gives   the glyph that comes with its prize, if one does
 *   meets   what lies in wait on the way there, the first time (level/kraken.js)
 */
export const CHART = [
  { id: 'the-crag', name: 'the crag', at: [-82, 150], hear: ['crag', 'fort', 'cliff', 'forest', 'cherry', 'blossom', 'pines', 'kobold', 'kobolds'], scene: 'scene=crag', about: 'a kobold fort on a cliff, over a forest of cherry blossom', gives: '@' },
  { id: 'quiet-shore', name: 'the quiet shore', at: [-58, 205], hear: ['shore', 'beach', 'lighthouse', 'quiet'], scene: 'scene=beach', about: 'a lighthouse, and nobody about' },
  { id: 'the-standing-keep', name: 'the standing keep', at: [-21, 195], hear: ['keep', 'standing', 'castle'], scene: 'scene=sketch&name=the-standing-keep', about: 'a strongroom on four tall pillars', gives: '@' },
  { id: 'the-counting-house', name: 'the counting house', at: [24, 215], hear: ['counting', 'bank', 'house', 'vault'], scene: 'scene=sketch&name=the-counting-house', about: 'a goblin bank, and what is in it' },
  { id: 'the-drowned-temple', name: 'the drowned temple', at: [57, 190], hear: ['temple', 'drowned'], scene: 'scene=sketch&name=the-drowned-temple', about: 'half of it is under water', meets: 'kraken' },
  { id: 'the-sunken-shrine', name: 'the sunken shrine', at: [104, 178], hear: ['shrine', 'sunken', 'dive', 'deep', 'stones'], scene: 'scene=deep', about: 'a ring of stones, and the sea very dark inside it' },
];

/** Where you set out from, which there is no going back to: on the chart, but not to be sailed to. */
export const PRISON = { id: 'the-dons-prison', name: "the Don's prison", at: [176, 72], about: 'where you set out from' };
/** And somewhere there is no chart of yet: where the dragon went. */
export const MOUNTAIN = { id: 'the-dragons-mountain', name: "the dragon's mountain", at: [12, 470], about: 'off the chart, to the north' };

/** Where something on the chart is: metres east and south of its middle. */
export const chartPos = ({ at: [bearing, d] }) => ({ x: Math.sin((bearing * Math.PI) / 180) * d, z: -Math.cos((bearing * Math.PI) / 180) * d });
/** How far the chart reaches, in those metres: [west, east, north, south]. */
export const CHART_SPAN = [-205, 205, -240, 105];
/** Where something on the chart is drawn on a chart w across and d high, about its middle. */
export function chartAt(c, w, d) {
  const p = chartPos(c), [x0, x1, z0, z1] = CHART_SPAN;
  return { x: ((p.x - x0) / (x1 - x0) - 0.5) * w, z: ((p.z - z0) / (z1 - z0) - 0.5) * d };
}

const PRIZES = 'ascizard.prizes', GLYPHS = 'ascizard.glyphs', DONE = 'ascizard.met', WAVE = 'ascizard.wave', HELD = 'ascizard.held', ABOARD = 'ascizard.aboard';
const keep = (store, key, value) => { try { store.setItem(key, value); } catch { /* private mode */ } };

/** The places whose prize has been taken. */
export function prizes() {
  try { return new Set(JSON.parse(localStorage.getItem(PRIZES) ?? '[]')); } catch { return new Set(); }
}
export function takePrize(id) { keep(localStorage, PRIZES, JSON.stringify([...prizes().add(id)])); }

/**
 * The glyphs the wizard has found, anywhere: they go along from place to place.
 * Nothing is ever locked for want of one, but each makes other places easier.
 * Null if nobody is playing (a place opened on its own, to try it); empty if they
 * are, and have found none.
 */
export function known() {
  try { return JSON.parse(localStorage.getItem(GLYPHS)); } catch { return null; }
}
export function remember(glyph) { keep(localStorage, GLYPHS, JSON.stringify([...new Set([...(known() ?? []), glyph])])); }
/** Setting out with whatever has been found, even if that is nothing. */
export function setOut() { if (!known()) keep(localStorage, GLYPHS, '[]'); }
/** What has been met with at sea and dealt with, for good. */
export function met() {
  try { return new Set(JSON.parse(localStorage.getItem(DONE) ?? '[]')); } catch { return new Set(); }
}
export function dealtWith(id) { keep(localStorage, DONE, JSON.stringify([...met().add(id)])); }
/** A new game: none of it has happened. */
export function forget() { for (const key of [PRIZES, GLYPHS, DONE, 'ascizard.chart']) try { localStorage.removeItem(key); } catch { /* private mode */ } }

/** Did the player come here from the ship (or to the ship from somewhere)? */
export const travelled = () => new URLSearchParams(location.search).has('via');

/**
 * Leave for another scene, under a wave; or (quiet) as you are, the screen held
 * up until the next is ready. pose: where the player is on board, to carry on from.
 */
export function go(game, query, { quiet = false, pose = null } = {}) {
  if (game.wave?.up || game.leaving) return;
  const leave = () => {
    if (game.onLeave) return game.onLeave(query);
    if (pose) keep(sessionStorage, ABOARD, JSON.stringify(pose));
    if (quiet) keep(sessionStorage, HELD, JSON.stringify({ chars: String.fromCharCode(...game.screen.chars), fg: Array.from(game.screen.fg).join(',') }));
    else keep(sessionStorage, WAVE, '1');
    location.search = `?${query}`;
  };
  if (quiet) { game.leaving = true; leave(); } else game.wave = new Wave(true, leave);
}

/** Where the player was standing on board in the last scene, if they came here aboard (and only the once). */
export function boarding() {
  try { const pose = JSON.parse(sessionStorage.getItem(ABOARD)); sessionStorage.removeItem(ABOARD); return pose; } catch { return null; }
}

/** The screen as the last scene left it, if it went quietly: put it up while this one gets ready. */
export function holdOver(screen) {
  let held = null;
  try { held = JSON.parse(sessionStorage.getItem(HELD)); sessionStorage.removeItem(HELD); } catch { /* private mode */ }
  if (!held || held.chars.length !== screen.chars.length) return false;
  for (let i = 0; i < held.chars.length; i++) screen.chars[i] = held.chars.charCodeAt(i);
  screen.fg.set(held.fg.split(',').map(Number));
  screen.draw();
  return true;
}
export const toShip = (game, from) => go(game, `scene=ship&via=${encodeURIComponent(from)}`);

/** The wave falls away, as on arriving by sea. */
export function landed(game) { game.wave = new Wave(false, () => { game.wave = null; }); }

/** On arriving somewhere by sea: the wave falls away. */
export function arrive(game) {
  let wet = null;
  try { wet = sessionStorage.getItem(WAVE); sessionStorage.removeItem(WAVE); } catch { /* private mode */ }
  if (wet) game.wave = new Wave(false, () => { game.wave = null; });
}

const CREST = "_.-~'~-._", BODY = '~-_ = ~- _~ ';

/** The sea coming up over the view (`up`), or going down again. Drawn over everything but the status lines. */
class Wave {
  constructor(up, then) { this.up = up; this.then = then; this.t = 0; }

  overlay(screen, dt) {
    this.t += dt;
    const k = Math.min(1, this.t / (this.up ? 1.5 : 1.7)), ease = k * k * (3 - 2 * k), beat = Math.floor(this.t * 9);
    const line = VIEW_ROWS + 4 - (this.up ? ease : 1 - ease) * (VIEW_ROWS + 9); // the row its edge is at
    for (let c = 0; c < COLS; c++) {
      const edge = Math.round(line + Math.sin(c * 0.13 + beat * 0.5) * 2 + Math.sin(c * 0.31 - beat * 0.8) * 1.1);
      for (let r = Math.max(0, edge); r < VIEW_ROWS; r++) {
        const i = r * screen.cols + c, deep = r - edge;
        screen.shade[i] = 0;
        screen.chars[i] = (deep === 0 ? CREST[(c + beat) % CREST.length] : deep === 1 ? ' ' : BODY[(c * 3 + r * 7 + (r % 2 ? beat : -beat) + 600) % BODY.length]).charCodeAt(0);
        screen.fg[i] = deep < 2 ? COLOR.WATER : deep < 7 ? COLOR.SHALLOW : deep < 16 ? COLOR.WATER : COLOR.DEEP;
      }
    }
    if (k >= 1 && this.then) { const { then } = this; this.then = null; then(); }
  }
}

/** A line of the view written in the middle, for what a key would do here: "F: row out to the ship". */
export function prompt(screen, text, row = VIEW_ROWS - 3) {
  const s = `[ ${text} ]`;
  screen.write(Math.round((COLS - s.length) / 2), row, s, COLOR.INK);
}
