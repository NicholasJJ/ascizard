// Your ship: the one thing that goes everywhere with you.
//
// She is the same ship wherever she is. Out on the open sea (ship.js) she never
// moves: the ocean goes round her instead, so that you can walk about on her in
// peace. Everywhere else she lies at a landing place (berth(), below). Come to
// one by sea and the scene begins out on the water, with you aboard her and the
// island a speck ahead; she sails in, comes alongside and puts her plank down.
// Leaving is the same the other way about. Moving her moves you, and whatever
// else is loose on deck.
//
// Her chart is on a table on the quarterdeck, behind the wheel. The first time
// you come aboard it is rolled up; F unrolls it, and after that F at the table
// puts it up full size (page/ChartScreen.js) for you to plot a course on.
//
// On board, forward is -z, the waterline is y = 0, and the main deck's planks are at y = DECK.
import * as THREE from 'three';
import { FLAG } from '../world/World.js';
import { boxPoints, prismPoints, ellipsoidPoints, rotatePoints, offsetPoints as at } from '../world/shapes.js';
import { CLEAN, yawQuat } from './coast.js';
import { spar, chest } from './seaside.js';
import { barrel, cat } from './models.js';
import { WOOD, IRON } from './props.js';
import { CHART, PRISON, boarding, chartAt, go, known, prizes, prompt, setOut } from './voyage.js';
import { ChartScreen } from '../page/ChartScreen.js';
import { COLOR } from '../config.js';

const V = (x, y, z) => new THREE.Vector3(x, y, z);
export const DECK = 3, HELM = 5.1, FORE = 4.1; // the main deck, the quarterdeck you steer from, and the forecastle
/** The gap in her bulwarks, on both sides, that the plank goes down from: from z0 to z1 along her. */
export const GANGWAY = { z0: -0.3, z1: 1.7, z: 0.7 };
/** Where the chart table stands. */
export const TABLE = { x: 1.7, y: HELM, z: 10.9 };
const CHART_KEY = 'ascizard.chart'; // set once the chart has been unrolled

/** Half the width of the deck at each point along it. */
export const beam = (z) => (z < -3 ? 4.3 * Math.sqrt(Math.max(0, 1 - ((-3 - z) / 18.5) ** 2)) : z > 6 ? 4.3 - (z - 6) * 0.09 : 4.3);
/** The height of the deck at a point along her. */
export const deckAt = (z) => (z > 5.1 ? HELM : z < -12 ? FORE : DECK);
/** Is a point, in her own frame, on board? (Anywhere over her decks and up to the mastheads.) */
export const onBoard = (p) => p.z > -21.5 && p.z < 14.5 && Math.abs(p.x) < beam(p.z) + 0.3 && p.y > DECK - 1.6 && p.y < 32;

/** A slab of deck between two points along the ship, its top at y. */
const slab = (z0, z1, y, thick = 0.3) => [z0, z1].flatMap((z) => [-1, 1].flatMap((s) => [V(s * Math.max(0.08, beam(z)), y, z), V(s * Math.max(0.08, beam(z)), y - thick, z)]));
/** A stretch of the ship's side on one hand (s = -1 or 1), from y0 up to y1, `out` metres outside the deck's edge. */
const side = (s, z0, z1, y0, y1, thick = 0.14, out = 0) => [z0, z1].flatMap((z) => [0, thick].flatMap((t) => [y0, y1].map((y) => V(s * (Math.max(0.05, beam(z)) + out + t), y, z))));
const cross = (w, r) => rotatePoints(prismPoints(r, r * 0.8, w, 7, -w / 2), 'z', Math.PI / 2); // a yard

/**
 * Build the ship, at the origin and heading north, her waterline at y = 0.
 * o: { won: how many prizes are in the chest }.
 * Returns { parts: every fixed piece of her, cargo: what is loose on deck, deck, furled, set, wheel, chart }:
 * `furled` and `set` are the sails rolled up and the sails drawing, one lot of which shows at a time.
 */
export function rigShip(world, { won = 0 } = {}) {
  const parts = [], cargo = [];
  const part = (name, pieces, o = {}) => { const ent = world.addConvex({ name, pieces, ...WOOD, flags: CLEAN, anchored: false, ...o }); if (ent) parts.push(ent); return ent; };
  const along = (from, to, n) => Array.from({ length: n }, (_, i) => [from + ((to - from) * i) / n, from + ((to - from) * (i + 1)) / n]);

  // decks and sides. The decks are the ground here, so they can't be cut from under you.
  const flat = { sliceable: false, backdrop: true, flags: FLAG.FLAT | FLAG.INDOORS, noShadow: true };
  const deck = part('deck', along(5.2, -12, 4).map(([a, b]) => slab(a, b, DECK)), flat);
  part('deck', [slab(5, 14, HELM)], flat);
  part('deck', along(-12, -21.2, 4).map(([a, b]) => slab(a, b, FORE)), flat);
  part('bulkhead', [boxPoints(8.4, HELM - DECK, 0.16, 0, (HELM + DECK) / 2 - 0.15, 5.1), boxPoints(beam(-12) * 2, FORE - DECK, 0.16, 0, (FORE + DECK) / 2 - 0.15, -12.06)], { hatch: '=' });
  // seams between planks, running away to the bow
  for (const [y, z0, z1] of [[DECK, 4.9, -11.9], [HELM, 13.8, 5.2], [FORE, -12.3, -17]]) {
    part('seam', [-3.3, -2.2, -1.1, 0, 1.1, 2.2, 3.3].filter((x) => Math.abs(x) < beam(z1) - 0.2).map((x) => boxPoints(0.035, 0.012, Math.abs(z1 - z0), x, y + 0.006, (z0 + z1) / 2)), { flags: FLAG.FLAT, color: COLOR.FAINT, sliceable: false, backdrop: true, noShadow: true, fine: true });
  }
  for (const s of [-1, 1]) {
    const runs = [...along(-12, -21.2, 4).map((r) => [...r, FORE]), [14, 5, HELM]];
    const waist = [[5, GANGWAY.z1], ...along(GANGWAY.z0, -12, 3)].map((r) => [...r, DECK]); // (with the gangway left open)
    part('hull', [...along(5, -12, 4).map(([a, b]) => [a, b, DECK]), ...runs].map(([a, b, y]) => side(s, a, b, -1.2, y)), { hatch: '=', noShadow: true });
    part('bulwark', [...waist, ...runs].map(([a, b, y]) => side(s, a, b, y, y + 0.85)));
    part('rail', [...waist, ...runs].map(([a, b, y]) => side(s, a, b, y + 0.85, y + 0.97, 0.3, -0.08)));
  }
  part('taffrail', [boxPoints(7.3, 0.85, 0.16, 0, HELM + 0.42, 14), boxPoints(7.5, 0.13, 0.34, 0, HELM + 0.91, 14)]);
  part('stern', [boxPoints(7.1, HELM + 1.2, 0.2, 0, HELM / 2 - 0.6, 14.1)], { hatch: '=', noShadow: true });
  part('stern lantern', [boxPoints(0.1, 1.1, 0.1, 0, HELM + 1.4, 14), prismPoints(0.2, 0.26, 0.5, 6, HELM + 1.95).map((p) => p.add(V(0, 0, 14))), prismPoints(0.32, 0, 0.3, 6, HELM + 2.45).map((p) => p.add(V(0, 0, 14)))], IRON);

  // steps down from the quarterdeck on either side, and up to the forecastle; a balustrade between them
  const stair = (x, z0, z1, y0, y1, n) => Array.from({ length: n }, (_, i) => { const a = z0 + ((z1 - z0) * i) / n, b = z0 + ((z1 - z0) * (i + 1)) / n, y = y0 + ((y1 - y0) * (i + 1)) / n; return boxPoints(1.15, y - DECK, Math.abs(b - a), x, (y + DECK) / 2, (a + b) / 2); });
  for (const x of [-3.5, 3.5]) part('steps', stair(x, 1.9, 5, DECK, HELM, 8), { noShadow: true });
  part('steps', stair(0, -10.2, -12, DECK, FORE, 4), { noShadow: true });
  part('balustrade', [boxPoints(5.6, 0.12, 0.2, 0, HELM + 0.92, 5.15), ...[-2.75, 2.75].map((x) => boxPoints(0.13, 0.86, 0.13, x, HELM + 0.43, 5.15))]);

  // the wheel
  const rim = [], hub = V(0, HELM + 1.02, 7.7);
  for (let i = 0; i < 12; i++) { const a = (i * Math.PI) / 6, b = ((i + 1) * Math.PI) / 6, p = (t) => [Math.cos(t) * 0.62, Math.sin(t) * 0.62, 0]; rim.push(spar(p(a), p(b), 0.055)); }
  const spokes = Array.from({ length: 4 }, (_, i) => { const a = (i * Math.PI) / 4 + 0.2; return spar([Math.cos(a) * -0.84, Math.sin(a) * -0.84, 0], [Math.cos(a) * 0.84, Math.sin(a) * 0.84, 0], 0.04); });
  const wheel = part('the wheel', [...rim, ...spokes, rotatePoints(prismPoints(0.12, 0.12, 0.16, 8, -0.08), 'x', Math.PI / 2)], { position: hub, fine: true });
  part('wheel stand', [boxPoints(0.16, 0.95, 0.3, 0, HELM + 0.47, 7.45), boxPoints(0.9, 0.12, 0.4, 0, HELM + 0.06, 7.45)]);

  // masts and rigging
  const furled = [], set = [];
  const bellied = (z, top, foot, w0, w1, belly) => { // a sail filled from behind: its middle swells forward
    const pts = [];
    for (const [f, k] of [[0, 0], [0.4, 0.9], [0.75, 1], [1, 0.55]]) for (const u of [-1, -0.55, 0.55, 1]) pts.push(V((u * (w0 + (w1 - w0) * f)) / 2, top + (foot - top) * f, z - 0.2 - belly * k * (1 - u * u * 0.8)));
    return pts;
  };
  for (const [name, z, base, yards] of [['mainmast', -2, DECK, [[13.6, 13, 9.4], [21, 9.6, 14.2]]], ['foremast', -10.5, DECK, [[12.6, 11, 9], [19, 8, 13.2]]]]) {
    const top = yards[1][0] + 5;
    part(name, [prismPoints(0.36, 0.3, 14.5, 9, base).map((p) => p.add(V(0, 0, z))), prismPoints(0.2, 0.1, top - base - 13.5, 7, base + 13.5).map((p) => p.add(V(0, 0, z)))], { hatch: ':' });
    part('top', [prismPoints(1, 1.25, 0.35, 10, base + 13.6).map((p) => p.add(V(0, 0, z)))]);
    yards.forEach(([y, w, foot], i) => {
      part('yard', [at(cross(w, 0.15), 0, y, z - 0.42)], { noShadow: true });
      furled.push(part('furled sail', Array.from({ length: 7 }, (_, k) => at(ellipsoidPoints(w / 12, 0.3 + (k % 2) * 0.07, 0.3), ((k - 3) / 7) * w * 0.94, y - 0.36, z - 0.42)), { noShadow: true, toughness: 2, flammable: 2 }));
      set.push(part('sail', [bellied(z - 0.4, y - 0.1, foot, w * 0.94, (i ? yards[0][1] : w * 1.02) * 0.95, i ? 1.5 : 2)], { noShadow: true, toughness: 0.1, flammable: 2, density: 0.05 }));
    });
    part('pennant', [[V(0, top, z), V(0, top - 1.2, z), V(0.05, top - 0.45, z - 4.5), V(-0.05, top - 0.75, z - 4.5)]], { color: COLOR.DANGER, noShadow: true });
    // shrouds: ropes from the rail to the mast
    for (const x of [-1, 1]) part('shrouds', [-0.2, 1.5].map((k) => spar([x * (beam(z + k) + 0.15), base + 0.9, z + k], [x * 0.35, base + 13.4, z + k * 0.15], 0.035)), { color: COLOR.DIM, noShadow: true, fine: true, flags: FLAG.FLAT, toughness: 4 });
  }
  part('bowsprit', [spar([0, FORE + 0.5, -18.5], [0, FORE + 5, -30], 0.28, 0.12, 8)]);
  part('stays', [spar([0, 23.5, -10.6], [0, FORE + 5, -29.8], 0.035), spar([0, 16, -10.6], [0, FORE + 3, -25], 0.035), spar([0, 25.5, -2], [0, 17, -10.4], 0.035)], { color: COLOR.SOFT, noShadow: true, flags: FLAG.FLAT });

  // about the deck
  for (const s of [-1, 1]) for (const z of [-5, -8.2]) {
    const x = s * (beam(z) - 0.75);
    part('cannon', [rotatePoints(prismPoints(0.2, 0.13, 1.5, 8, -0.6), 'z', -s * Math.PI / 2).map((p) => p.add(V(x, DECK + 0.62, z)))], IRON);
    part('gun carriage', [boxPoints(0.95, 0.3, 0.6, x - s * 0.15, DECK + 0.3, z), ...[-1, 1].map((k) => boxPoints(0.26, 0.26, 0.72, x - s * 0.15 + k * 0.32, DECK + 0.13, z))]);
  }
  for (const [x, z] of [[-3.4, -10.9], [-2.7, -11.3], [3.1, -11.1]]) cargo.push(world.addConvex({ name: 'barrel', type: 'dynamic', position: [x, DECK + 0.02, z], pieces: barrel(), ...WOOD, flags: CLEAN }));

  // what you have brought back so far, where you can see it
  const hoard = chest();
  const box = (pieces, o = {}) => part('your chest', pieces, { position: [-2.3, HELM, 13.1], rotation: yawQuat(Math.PI - 0.3), ...o });
  box(hoard.box); box(hoard.lid);
  if (won) box([ellipsoidPoints(0.14 + 0.1 * won, 0.06 + 0.06 * won, 0.3, 1).map((p) => p.add(V(0, 0.62, 0)))], { name: 'treasure', flags: FLAG.FLAT | FLAG.EDGELESS | FLAG.GLYPH, fill: '$', color: COLOR.SUN });
  cargo.push(world.addConvex({ name: 'the ship\'s cat', type: 'dynamic', upright: true, fine: true, position: [-2.2, HELM + 0.02, 7.2], rotation: yawQuat(2.6), pieces: cat(), talk: 'cat', toughness: 950 }));

  // the chart table, and the chart on it: a sheet between two rollers
  const T = TABLE, top = T.y + 0.9;
  part('chart table', [boxPoints(1.5, 0.07, 1.0, 0, 0.865, 0), ...[-1, 1].flatMap((a) => [-1, 1].map((b) => boxPoints(0.08, 0.83, 0.08, a * 0.64, 0.415, b * 0.4)))], { position: [T.x, T.y, T.z] });
  const W = 1.3, D = 0.84;
  const sheet = part('the chart', [boxPoints(W, 0.01, D, 0, 0, 0)], { position: [T.x, top + 0.005, T.z], flags: FLAG.FLAT, fill: '~', color: COLOR.WATER, sliceable: false, noShadow: true, fine: true });
  // the islands drawn on it, where they lie (not to scale: so that each is a mark you can see)
  const blot = (x, z, r) => boxPoints(r * 2.4, 0.012, r * 1.6, x, 0.008, z);
  const marks = part('the chart', [...CHART, PRISON].map((c) => { const p = chartAt(c, W - 0.2, D - 0.16); return blot(p.x, p.z, c === PRISON ? 0.03 : 0.035); }), { position: [T.x, top + 0.005, T.z], flags: FLAG.FLAT | FLAG.EDGELESS | FLAG.GLYPH, fill: '#', color: COLOR.INK, sliceable: false, noShadow: true, fine: true });
  const roller = (x) => part('the chart', [rotatePoints(prismPoints(0.035, 0.035, D + 0.06, 8, -(D + 0.06) / 2), 'x', Math.PI / 2)], { position: [T.x + x, top + 0.035, T.z], sliceable: false, noShadow: true, fine: true });
  const rollers = [roller(-W / 2), roller(W / 2)];
  const chart = { sheet, marks, rollers, W, open: 1 };
  /** How far unrolled the chart is: 0 to 1. The sheet is scaled (it is only drawn), the right-hand roller moved. */
  chart.unroll = (k) => {
    chart.open = k;
    const right = -W / 2 + 0.02 + (W - 0.02) * k;
    for (const ent of [sheet, marks]) { ent.group.scale.x = (right + W / 2) / W; ent.local.p.x = T.x + (right - W / 2) / 2; }
    // (the roll that goes across is the whole chart, rolled up, to begin with: it gets thinner as it goes)
    const fat = 1 + 1.8 * (1 - k);
    rollers[1].group.scale.set(fat, fat, 1);
    rollers[1].local.p.set(T.x + right, top + 0.035 * fat, T.z);
  };
  return { parts, cargo, deck, furled, set, wheel, chart };
}

const _p = new THREE.Vector3(), _q = new THREE.Quaternion(), _r = new THREE.Quaternion(), _L = new THREE.Vector3();
const FEET = 0.85; // from the player's feet to the middle of their body

/**
 * Her place in the world, and what moving her does: everything on board goes
 * with her. Her heading is in radians, clockwise from north.
 */
export class Vessel {
  constructor(world, game, rig, level = 0) {
    Object.assign(this, { world, game, rig, x: 0, y: level, z: 0, heading: 0 });
    for (const ent of rig.parts) {
      const t = ent.body.translation(), r = ent.body.rotation();
      ent.local = { p: V(t.x, t.y, t.z), q: new THREE.Quaternion(r.x, r.y, r.z, r.w) };
    }
  }

  get quat() { return _r.set(0, Math.sin(-this.heading / 2), 0, Math.cos(-this.heading / 2)); }
  /** From her frame to the world's. */
  toWorld(p, out = V()) { const c = Math.cos(this.heading), s = Math.sin(this.heading); return out.set(this.x + p.x * c - p.z * s, this.y + p.y, this.z + p.x * s + p.z * c); }
  /** From the world's frame to hers. */
  toLocal(p, out = V()) { const c = Math.cos(this.heading), s = Math.sin(this.heading), dx = p.x - this.x, dz = p.z - this.z; return out.set(dx * c + dz * s, p.y - this.y, -dx * s + dz * c); }
  /** Which way, in the world, a direction in her frame is. */
  dir(x, z) { const c = Math.cos(this.heading), s = Math.sin(this.heading); return { x: x * c - z * s, z: x * s + z * c }; }

  /** Put one piece of her where it belongs, wherever she is. */
  placePart(ent) {
    if (ent.removed) return;
    this.toWorld(ent.local.p, _p);
    _q.copy(this.quat).multiply(ent.local.q);
    ent.body.setTranslation(_p, false);
    ent.body.setRotation(_q, false);
    this.world._syncOne(ent);
  }

  /** Is the player on board? */
  holds(player = this.game.player) { return !!player && onBoard(this.toLocal(player.body.translation(), _L)); }

  /**
   * Move her (and so everything on board) to a place and a heading. Called while
   * the world steps: the player has already said where they mean to go this step,
   * and that is moved along with her.
   */
  moveTo(x, z, heading) {
    const { game } = this, pl = game.player;
    const take = [];
    if (pl) { const n = pl.body.nextTranslation(); if (onBoard(this.toLocal(n, _L))) take.push([pl, _L.clone()]); }
    for (const ent of this.rig.cargo) {
      if (ent.removed) continue;
      const local = this.toLocal(ent.body.translation());
      if (!onBoard(local)) continue;
      const r = ent.body.rotation();
      take.push([ent, local, this.quat.clone().invert().multiply(_q.set(r.x, r.y, r.z, r.w))]);
    }
    const turn = heading - this.heading;
    Object.assign(this, { x, z, heading });
    for (const ent of this.rig.parts) this.placePart(ent);
    for (const [who, local, q] of take) {
      const p = this.toWorld(local);
      if (who === pl) { pl.body.setNextKinematicTranslation(p); pl.yaw -= turn; continue; }
      who.body.setTranslation(p, true);
      who.body.setRotation(this.quat.clone().multiply(q), true);
      this.world._syncOne(who);
    }
  }

  /** Where the player is on board, to carry on from in another scene: null if they aren't. */
  pose() {
    const pl = this.game.player;
    if (!this.holds(pl)) return null;
    const p = this.toLocal(pl.body.translation());
    return { x: p.x, y: p.y - FEET, z: p.z, yaw: pl.yaw + this.heading, pitch: pl.pitch };
  }

  /** The world's end of a pose: where the player's feet go, and which way they face. */
  place(pose) {
    const p = this.toWorld(V(pose.x, pose.y, pose.z));
    return { start: { x: p.x, y: p.y, z: p.z }, yaw: pose.yaw - this.heading, pitch: pose.pitch ?? 0 };
  }

  /** Show the sails drawing, or rolled up. */
  sails(up) { for (const s of this.rig.furled) if (!s.removed) s.group.visible = !up; for (const s of this.rig.set) if (!s.removed) s.group.visible = up; }
}

/** Where you are put when you come aboard from somewhere, if nothing says otherwise: on the forecastle, looking ahead. */
export const BOW = { x: 0.4, y: FORE, z: -16.5, yaw: 0, pitch: -0.04 };

/** Has the chart been unrolled? (If nobody is playing, opened on its own to try it: yes.) */
export function unrolled() {
  if (!known()) return true;
  try { return !!localStorage.getItem(CHART_KEY); } catch { return true; }
}

/**
 * The chart table: F there unrolls the chart the first time, and after that
 * puts it up full size. `choose(id)`: what to do once a course is plotted.
 * `here`: the chart entry of where she is lying, if anywhere. Returns
 * { near(): is the player at the table, use(), label() }.
 */
export function chartTable(game, vessel, { here = null, at = null, choose }) {
  const { chart } = vessel.rig;
  let rolling = -1; // seconds into unrolling it, while that is going on
  if (!unrolled()) chart.unroll(0);
  for (const ent of [chart.sheet, chart.marks, ...chart.rollers]) vessel.placePart(ent);
  const near = () => {
    const pl = game.player;
    if (!pl || game.menu) return false;
    const p = vessel.toLocal(pl.body.translation(), _L);
    return Math.hypot(p.x - TABLE.x, p.z - TABLE.z) < 2.2 && Math.abs(p.y - FEET - TABLE.y) < 0.6;
  };
  const open = () => {
    game.menu = new ChartScreen(game, { here, at: at?.(), close: () => { game.menu = null; game.lockPointer(); }, choose: (id) => { game.menu = null; game.lockPointer(); choose(id); } });
    if (document.pointerLockElement) document.exitPointerLock();
  };
  const use = () => {
    if (rolling >= 0) return;
    if (chart.open < 1) { rolling = 0; game.say('You unroll the chart, and weight its corners.', 4); return; }
    open();
  };
  const update = (dt) => {
    if (rolling < 0) return;
    rolling += dt;
    const k = Math.min(1, rolling / 1.4);
    chart.unroll(k * k * (3 - 2 * k));
    for (const ent of [chart.sheet, chart.marks, chart.rollers[1]]) vessel.placePart(ent);
    if (k >= 1) {
      rolling = -1;
      try { localStorage.setItem(CHART_KEY, '1'); } catch { /* private mode */ }
      game.say('A chart of the islands round about, with their names. Somebody has been using it: there are pencil marks on it, and rings from a cup.', 8);
      open();
    }
  };
  return { near: () => rolling < 0 && near(), use, update, label: () => (chart.open < 1 ? 'unroll the chart' : 'look at the chart') };
}

// ---- lying at a landing place ------------------------------------------------------------------

/**
 * Where to lie at a jetty: broadside on to its end, her gangway at it.
 * tip: the middle of the jetty's far end; out: [x, z], the way the jetty points
 * (out to sea, a unit vector along x or z); top: the height of its planks.
 */
export function atJetty(tip, out, top) {
  const bow = { x: out[1], z: -out[0] }; // (along the shore)
  const heading = Math.atan2(bow.x, -bow.z);
  const c = { x: tip.x + out[0] * 4.65 + bow.x * GANGWAY.z, z: tip.z + out[1] * 4.65 + bow.z * GANGWAY.z };
  const starboard = { x: Math.cos(heading), z: Math.sin(heading) };
  return { x: c.x, z: c.z, heading, side: -Math.sign(out[0] * starboard.x + out[1] * starboard.z), dock: top, out };
}

/** A line along her path, as points close together, from a straight run and a bend. */
function polyline(parts) {
  const pts = [];
  for (const [a, b, ta, tb] of parts) {
    const n = 60, d = Math.hypot(b.x - a.x, b.z - a.z);
    if (!ta) { for (let i = pts.length ? 1 : 0; i <= n; i++) pts.push({ x: a.x + ((b.x - a.x) * i) / n, z: a.z + ((b.z - a.z) * i) / n }); continue; }
    const k = d * 0.39, p1 = { x: a.x + ta.x * k, z: a.z + ta.z * k }, p2 = { x: b.x - tb.x * k, z: b.z - tb.z * k };
    for (let i = pts.length ? 1 : 0; i <= n; i++) {
      const u = i / n, v = 1 - u;
      pts.push({ x: v * v * v * a.x + 3 * v * v * u * p1.x + 3 * v * u * u * p2.x + u * u * u * b.x, z: v * v * v * a.z + 3 * v * v * u * p1.z + 3 * v * u * u * p2.z + u * u * u * b.z });
    }
  }
  let s = 0;
  pts[0].s = 0;
  for (let i = 1; i < pts.length; i++) pts[i].s = s += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z);
  return pts;
}

/** Where along a polyline she is after `s` metres: { x, z, heading }. */
function along(pts, s) {
  let i = 1;
  while (i < pts.length - 1 && pts[i].s < s) i++;
  const a = pts[i - 1], b = pts[i], u = Math.max(0, Math.min(1, (s - a.s) / Math.max(1e-6, b.s - a.s)));
  return { x: a.x + (b.x - a.x) * u, z: a.z + (b.z - a.z) * u, heading: Math.atan2(b.x - a.x, -(b.z - a.z)) };
}

const IN = 300, TURN_R = 45, CRUISE = 15, SLOW = 95; // metres of sea she comes in over; the bend at the end; speed; how far out she starts to slow
const OUT = 280;

/**
 * The ways in to a berth and out again, as lines of points ({ x, z, s: metres along }): in from out at sea,
 * straight for the land, then round to lie along it; out on along the shore, and round and away.
 */
export function lanes(B) {
  const s = { x: B.out[0], z: B.out[1] }, bow = { x: Math.sin(B.heading), z: -Math.cos(B.heading) };
  const P = (p, ...more) => { const q = { x: p.x, z: p.z }; for (let i = 0; i < more.length; i += 2) { q.x += more[i].x * more[i + 1]; q.z += more[i].z * more[i + 1]; } return q; };
  const back = { x: -s.x, z: -s.z };
  return {
    inward: polyline([[P(B, s, IN, bow, -TURN_R), P(B, s, TURN_R, bow, -TURN_R)], [P(B, s, TURN_R, bow, -TURN_R), P(B), back, bow]]),
    outward: polyline([[P(B), P(B, s, TURN_R, bow, TURN_R), bow, s], [P(B, s, TURN_R, bow, TURN_R), P(B, s, OUT, bow, TURN_R)]]),
  };
}

/**
 * Your ship, lying at a landing place, and her comings and goings.
 * o: {
 *   sea: whose level she floats at,
 *   berth: { x, z, heading, side: which of her sides is to the landing (1 starboard, -1 port), dock: the height of
 *            what the plank comes down on (null: there is none; you go over the side), out: [x, z] the way out to sea },
 *   here: this place's chart entry,
 *   arrive: what to say once she is in,
 * }
 * Returns { vessel, start, yaw, pitch } if the player begins aboard (they came by sea), or { vessel } if not.
 */
export function berth(world, game, o) {
  const { berth: B, here } = o;
  const won = prizes();
  const rig = rigShip(world, { won: won.size });
  const vessel = new Vessel(world, game, rig, o.sea.level);
  game.vessel = vessel; // (for poking at from the console)
  const { inward, outward } = lanes(B);
  let phase = 'moored', sailed = 0, speed = 0, plank = null, bound = null, fell = 0;

  const lay = () => { // the plank, down to the landing
    if (B.dock == null || plank) return;
    // (flat across the top of her side, so that there is no edge to trip on, and then down)
    const top = DECK + 0.09, drop = top - (B.dock - o.sea.level), run = drop / Math.tan((30 * Math.PI) / 180), h = 0.08;
    const x0 = B.side * 3.4, x1 = B.side * 4.75, x2 = B.side * (4.75 + run);
    const board = (a, ya, b, yb) => { const pts = []; for (const [x, y] of [[a, ya], [b, yb]]) for (const z of [GANGWAY.z - 0.6, GANGWAY.z + 0.6]) pts.push(V(x, y, z), V(x, y - h, z)); return pts.map((p) => vessel.toWorld(p)); };
    plank = world.addConvex({ name: 'the plank', pieces: [board(x0, top, x1, top), board(x1, top, x2, top - drop + 0.04)], ...WOOD, flags: CLEAN, anchored: false, noShadow: true, hatch: '=' });
  };
  const stow = () => { if (plank && !plank.removed) world.remove(plank); plank = null; };

  const drive = (dt) => {
    if (phase === 'in') {
      const left = inward[inward.length - 1].s - sailed;
      speed = left > SLOW ? CRUISE : Math.max(0.7, CRUISE * Math.sqrt(left / SLOW));
      sailed = Math.min(inward[inward.length - 1].s, sailed + speed * dt);
      const at = along(inward, sailed);
      vessel.moveTo(at.x, at.z, at.heading);
      if (left < 60 && !vessel.furling) { vessel.furling = true; vessel.sails(false); game.say(B.dock == null ? 'The sails come in. She drifts the last of the way in among the stones.' : 'The sails come in, and she carries her way in towards the landing.', 6); }
      if (left <= 0.01) {
        phase = 'moored';
        vessel.moveTo(B.x, B.z, B.heading);
        lay();
        game.start = vessel.place({ x: B.side * 2.2, y: DECK, z: GANGWAY.z, yaw: 0 }).start; // (where you come back to, if you die: not out at sea)
        game.say(o.arrive ?? (B.dock == null ? 'The anchor goes down.' : 'She comes alongside, and the plank goes down.'), 7);
      }
    } else if (phase === 'out') {
      speed = Math.min(CRUISE * 1.4, speed + dt * 1.6);
      sailed += speed * dt;
      const at = along(outward, Math.min(sailed, outward[outward.length - 1].s));
      vessel.moveTo(at.x, at.z, at.heading);
      if (sailed >= outward[outward.length - 1].s - 0.01) {
        phase = 'gone';
        go(game, `scene=ship&via=${encodeURIComponent(here.id)}&bound=${encodeURIComponent(bound)}`, { quiet: true, pose: vessel.pose() });
      }
    }
    if (phase === 'in' || phase === 'out') {
      // fall over the side while she is under way, and you are hauled back aboard
      if (game.player && !vessel.holds() && (fell += dt) > 1.2) {
        fell = 0;
        const p = vessel.place({ ...BOW, z: 6.5, y: HELM, x: -1.5 });
        game.player.moveTo(p.start);
        game.say('You go over the side. Somebody must have thrown you a rope: you are back on deck, dripping.', 5);
      } else if (vessel.holds()) fell = 0;
    }
  };

  /** Away from here, for somewhere (a chart id, or '' for the open sea): the plank comes in, and out she goes. */
  const castOff = (id) => {
    if (phase !== 'moored') return false;
    bound = id; phase = 'out'; sailed = 0; speed = 0;
    stow();
    vessel.sails(true);
    return true;
  };
  const table = chartTable(game, vessel, {
    here,
    choose(id) {
      if (phase !== 'moored') return;
      const dest = CHART.find((c) => c.id === id);
      if (!dest) return;
      if (here === PRISON) setOut();
      if (game.player && !vessel.holds()) { game.say('She will not sail without you. Get aboard first.', 4); return; }
      castOff(id);
      game.say(`You plot a course for ${dest.name}. The plank comes in, the sails drop and fill, and she stands out to sea.`, 7);
    },
  });
  vessel.castOff = castOff;

  rig.deck.update = (ent, dt) => { drive(dt); table.update(dt); };
  vessel.phase = () => phase; // 'in', 'moored', 'out' or 'gone'
  vessel.berth = B;
  const before = game.use;
  game.use = () => { if (table.near()) table.use(); else before?.(); };
  const usable = game.usable;
  game.usable = () => table.near() || !!usable?.();
  game.drawn.push((screen) => { if (game.mode === 'walk' && !game.menu && !game.wave && table.near() && phase === 'moored') prompt(screen, `F: ${table.label()}`); });

  // came by sea: begin out on the water, aboard her
  if (new URLSearchParams(location.search).get('via') === 'ship') {
    phase = 'in';
    const at0 = along(inward, 0);
    vessel.moveTo(at0.x, at0.z, at0.heading);
    vessel.sails(true);
    return { vessel, phase: () => phase, ...vessel.place(boarding() ?? BOW) };
  }
  vessel.moveTo(B.x, B.z, B.heading);
  vessel.sails(false);
  lay();
  return { vessel, phase: () => phase };
}
