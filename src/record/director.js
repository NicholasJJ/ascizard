// Filming the game, for looking at a scene without having to play it.
//
//   npm run record -- kraken way-out     (or: tools/record.sh, which is what that runs)
//
// opens the game in a browser nobody sees, at /?record=NAME. The shot of that
// name (shots.js) drives the player like a person would, through the keys and
// the editor, while time is stepped by hand, a thirtieth of a second a frame,
// and every frame is sent to the dev server, which makes a video of them in
// recordings/review/ (editor/recordPlugin.js). So the video plays at the real
// speed however long each frame took to draw.
import { SHOTS } from './shots.js';

export const FPS = 30;
const DT = 1 / FPS;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));

const post = async (what, data, query = '') => {
  const res = await fetch(`/__record/${what}${query}`, { method: 'POST', body: data });
  const out = await res.json();
  if (!res.ok) throw new Error(out.error);
  return out;
};

export async function record(game, name) {
  const shot = SHOTS[name];
  const say = (text) => { document.title = text; console.log(`[record] ${text}`); };
  if (!shot) return say(`no shot called ${name}: ${Object.keys(SHOTS).join(', ')}`);
  // every shot starts at its own place
  const want = new URLSearchParams(shot.query);
  const here = new URLSearchParams(location.search);
  if ([...want].some(([k, v]) => here.get(k) !== v)) { want.set('record', name); location.search = `?${want}`; return; }

  game.recording = true;
  const rec = new Camera(game);
  try {
    await new Promise((ok) => setTimeout(ok, 1500)); // models still being fetched
    await rec.wait(0.2, false); // (settle, unfilmed)
    await post('start', null, `?name=${name}&fps=${FPS}`);
    rec.filming = true;
    await shot.run(rec, game);
    const { file, frames } = await post('end');
    say(`done: ${file}, ${frames} frames`);
  } catch (err) {
    say(`failed: ${err.message}`);
    console.error(err);
  }
}

/**
 * The person holding the controls. Tell it where to look and where to go, and
 * let time pass: it eases the view round and works the movement keys.
 */
class Camera {
  constructor(game) {
    this.game = game;
    this.t = 0;
    this.filming = false;
    this.aim = null; // () => [yaw, pitch] wanted, or null to look where it is going
    this.turn = 1.6; // radians a second, at most
    this.to = null; // { x, z, r, run }: where to walk
    this.stuck = 0;
    this.left = false; // has the scene asked to go somewhere else (that is the end of the shot)
    game.onLeave = () => { this.left = true; };
  }

  get p() { return this.game.player.position; }

  /** Look at a point in the world (or keep looking at one that moves: a function giving it). */
  face(at, turn = 1.6) {
    const where = typeof at === 'function' ? at : () => at;
    this.turn = turn;
    this.aim = () => {
      const q = where(), e = this.game.player.eye;
      if (!q) return null;
      return [Math.atan2(-(q.x - e.x), -(q.z - e.z)), Math.atan2(q.y - e.y, Math.hypot(q.x - e.x, q.z - e.z))];
    };
  }

  /** Look that way: degrees clockwise from north, and up. */
  look(bearing, up = 0, turn = 1.2) {
    this.turn = turn;
    this.aim = () => [-(bearing * Math.PI) / 180, (up * Math.PI) / 180];
  }

  walk(x, z, { r = 1, run = false } = {}) { this.to = { x, z, r, run }; this.stuck = 0; }
  /** Under water: swim to a point, looking where you are going (as swimming has it: you go the way you look). */
  swimTo(x, y, z, { r = 1.2, run = false } = {}) { this.aim = null; this.to = { x, y, z, r, run }; this.stuck = 0; }
  async swim(x, y, z, o = {}) { this.swimTo(x, y, z, o); await this.until(() => !this.to, o.most ?? 40, o.each); }
  stop() { this.to = null; }
  get walking() { return !!this.to; }

  /** One frame. */
  async frame(each) {
    const { game } = this;
    each?.(this);
    this.steer();
    game.advance(DT);
    this.t += DT;
    if (this.filming) await post('frame', await new Promise((ok) => game.canvas.toBlob(ok, 'image/png')));
  }

  async wait(seconds, film = true, each) {
    const was = this.filming;
    this.filming = was && film;
    for (let i = Math.round(seconds * FPS); i > 0 && !this.left; i--) await this.frame(each);
    this.filming = was;
  }

  /** Let time go by until something is so (or `most` seconds have gone). */
  async until(done, most = 30, each) {
    for (let i = Math.round(most * FPS); i > 0 && !this.left && !done(); i--) await this.frame(each);
  }

  /** Walk there, and wait until it has. */
  async go(x, z, o = {}) { this.walk(x, z, o); await this.until(() => !this.to, o.most ?? 40, o.each); }

  /** Press a key for a moment, as the player would. */
  press(code) {
    window.dispatchEvent(new KeyboardEvent('keydown', { code, key: code.replace(/^Key/, '').toLowerCase() }));
    window.dispatchEvent(new KeyboardEvent('keyup', { code }));
  }

  steer() {
    const { game } = this, pl = game.player, keys = game.keys;
    for (const k of ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ShiftLeft', 'Space']) keys.delete(k);
    if (game.mode !== 'walk') return;
    let want = this.aim?.();
    if (this.to && this.to.y !== undefined) {
      const e = pl.eye, dx = this.to.x - e.x, dy = this.to.y - e.y, dz = this.to.z - e.z, d = Math.hypot(dx, dy, dz);
      if (d < this.to.r) this.to = null;
      else {
        want = [Math.atan2(-dx, -dz), Math.atan2(dy, Math.hypot(dx, dz))];
        this.turn = Math.max(this.turn, 1.4);
        if (Math.abs(wrap(want[0] - pl.yaw)) < 0.5 && Math.abs(want[1] - pl.pitch) < 0.5) keys.add('KeyW');
        if (this.to.run) keys.add('ShiftLeft');
      }
    } else if (this.to) {
      const p = this.p, dx = this.to.x - p.x, dz = this.to.z - p.z, d = Math.hypot(dx, dz);
      if (d < this.to.r) this.to = null;
      else {
        if (!want) want = [Math.atan2(-dx, -dz), pl.pitch * 0.9];
        // which keys take you that way, facing the way you are
        const f = (-Math.sin(pl.yaw) * dx - Math.cos(pl.yaw) * dz) / d, s = (Math.cos(pl.yaw) * dx - Math.sin(pl.yaw) * dz) / d;
        if (f > 0.38) keys.add('KeyW');
        if (f < -0.38) keys.add('KeyS');
        if (s > 0.38) keys.add('KeyD');
        if (s < -0.38) keys.add('KeyA');
        if (this.to.run) keys.add('ShiftLeft');
        // stuck on something: hop
        const moved = Math.hypot(p.x - (this.was?.x ?? 0), p.z - (this.was?.z ?? 0));
        this.stuck = moved < 0.02 ? this.stuck + DT : 0;
        if (this.stuck > 0.4) { keys.add('Space'); this.stuck = 0; }
        this.was = { x: p.x, z: p.z };
      }
    }
    if (want) {
      // eased round, quick to begin with and slow to finish
      const dy = wrap(want[0] - pl.yaw), dp = want[1] - pl.pitch, k = Math.min(1, DT * 3.2), most = this.turn * DT;
      pl.look(clamp(dy * k, -most, most), clamp(dp * k, -most * 0.7, most * 0.7));
    }
  }

  /**
   * Cut through something on screen the way a player would: look at it, go into
   * the editor, drag over the part of it at `point` (a function: it may be
   * moving), and delete. `wide`: columns either side of the middle.
   */
  async cut(ent, point, { wide = 0, settle = 0.5, row = false } = {}) {
    const { game } = this;
    this.face(point, 3);
    await this.until(() => { const w = this.aim(); return w && Math.abs(wrap(w[0] - game.player.yaw)) < 0.05 && Math.abs(w[1] - game.player.pitch) < 0.05; }, settle);
    if (ent.removed) return false;
    const at = game.view.project(point());
    if (!at) return false;
    game.setMode('edit');
    const c = Math.round(at.c), cols = game.view.cols, rows = [];
    for (let r = 0; r < game.view.rows; r++) if (game.view.owner[r * cols + c] === ent.id) rows.push(r);
    if (!rows.length) { game.setMode('walk'); return false; }
    let r0 = Math.max(0, rows[0] - 1), r1 = Math.min(game.view.rows - 1, rows[rows.length - 1] + 1);
    if (row) r0 = r1 = Math.floor(at.r); // one line through it, there
    // the drag, a few rows at a time
    for (let r = r0; r <= r1; r += 2) { game.editor.select(c - wide, r0, c + wide, Math.min(r, r1)); await this.frame(); }
    game.editor.select(c - wide, r0, c + wide, r1);
    await this.wait(0.35);
    game.spells.erase(game.editor.rect, 1);
    game.editor.anchor = null;
    await this.wait(0.55);
    game.setMode('walk');
    return true;
  }

  /** Write a glyph at a point, as a player would. */
  async write(glyph, point) {
    const { game } = this;
    this.face(point, 3);
    await this.wait(0.5);
    const at = game.view.project(point());
    if (!at) return;
    game.setMode('edit');
    const cell = { c: Math.round(at.c), r: Math.round(at.r) };
    game.editor.select(cell.c, cell.r);
    await this.wait(0.3);
    game.spells.write(glyph, [cell]);
    game.editor.anchor = null;
    await this.wait(0.6);
    game.setMode('walk');
  }
}
