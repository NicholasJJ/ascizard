// Getting about between the ship and the islands.
//
// Every place is a scene of its own (a page of its own, in fact), so going from
// one to another is leaving one page and opening the next; a curtain of waves
// comes up over the view as you go and falls away as you arrive.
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
  { id: 'quiet-shore', name: 'the quiet shore', at: [-58, 205], hear: ['shore', 'beach', 'lighthouse', 'quiet'], scene: 'scene=beach', about: 'a lighthouse, and nobody about' },
  { id: 'the-standing-keep', name: 'the standing keep', at: [-21, 195], hear: ['keep', 'standing', 'castle'], scene: 'scene=sketch&name=the-standing-keep', about: 'a strongroom on four tall pillars', gives: '@' },
  { id: 'the-counting-house', name: 'the counting house', at: [24, 215], hear: ['counting', 'bank', 'house', 'vault'], scene: 'scene=sketch&name=the-counting-house', about: 'a goblin bank, and what is in it' },
  { id: 'the-drowned-temple', name: 'the drowned temple', at: [57, 190], hear: ['temple', 'drowned'], scene: 'scene=sketch&name=the-drowned-temple', about: 'half of it is under water', meets: 'kraken' },
  { id: 'the-sunken-shrine', name: 'the sunken shrine', at: [104, 178], hear: ['shrine', 'sunken', 'dive', 'deep', 'stones'], scene: 'scene=deep', about: 'a ring of stones, and the sea very dark inside it' },
];

const PRIZES = 'ascizard.prizes', GLYPHS = 'ascizard.glyphs', DONE = 'ascizard.met', WAVE = 'ascizard.wave';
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
export function forget() { for (const key of [PRIZES, GLYPHS, DONE]) try { localStorage.removeItem(key); } catch { /* private mode */ } }

/** Did the player come here from the ship (or to the ship from somewhere)? */
export const travelled = () => new URLSearchParams(location.search).has('via');

/** Leave for another scene, under a wave. */
export function go(game, query) {
  if (game.wave?.up) return;
  game.wave = new Wave(true, () => {
    if (game.onLeave) return game.onLeave(query);
    keep(sessionStorage, WAVE, '1');
    location.search = `?${query}`;
  });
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
