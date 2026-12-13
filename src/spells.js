// Spells: edits to the text on screen that are turned into edits to the world.
import * as THREE from 'three';
import { carve, slideRegion } from './world/carve.js';
import { GROUP, groups, QUERY_SOLID } from './world/World.js';
import { icoPoints } from './world/shapes.js';
import { COLOR } from './config.js';

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
/** Ray filter that also stops on water, so new water lands on old water. */
const QUERY_WET = groups(GROUP.WATER, GROUP.WORLD | GROUP.WATER);
const MAX_WATER = 700;
/**
 * Game-feel fudge: a chunk severed from a standing structure would usually just
 * drop one text line and sit on the stump. So for a moment after the cut,
 * something leans on its top (m/s^2, seconds) - enough to topple a tall chunk,
 * not a squat one - towards the side the selection was swept to.
 */
const TOPPLE_ACCEL = 4;
const TOPPLE_TIME = 1.2;
/**
 * "Coyote time": how long an edit stays plain text on the screen before the
 * world catches up with it (seconds since the last edit).
 */
export const COYOTE_TIME = 0.5;

/**
 * Glyph spells: a character the player has collected. Typing it into a cell
 * conjures its material wherever that cell's view ray lands in the world.
 * `at` = { origin, dir, dist (along ray, or null for open sky), cellW (metres) }
 */
export const GLYPHS = {
  '#': {
    name: 'water',
    color: COLOR.WATER,
    filter: QUERY_WET,
    radius: (cellW) => clamp(cellW * 0.48, 0.07, 0.6),
    conjure(game, at) {
      const r = this.radius(at.cellW);
      const d = Math.max(0.5, (at.dist ?? 14) - r * 1.4);
      const drop = game.world.addBall({
        name: 'water',
        radius: r,
        visualScale: 1.25,
        glyph: '#',
        color: COLOR.WATER,
        position: at.origin.clone().addScaledVector(at.dir, d),
        friction: 0.05,
        damping: 1.5,
        groups: groups(GROUP.WATER, GROUP.WORLD | GROUP.WATER),
      });
      game.water.push(drop);
      while (game.water.length > MAX_WATER) game.world.remove(game.water.shift());
    },
  },
  o: {
    name: 'stone',
    filter: QUERY_SOLID,
    conjure(game, at) {
      const r = clamp(at.cellW, 0.15, 2.5); // a cell is two columns tall
      const d = Math.max(r + 0.6, (at.dist ?? 14) - r * 1.2);
      game.world.addConvex({
        name: 'boulder',
        type: 'dynamic',
        pieces: [icoPoints(r, 1)],
        position: at.origin.clone().addScaledVector(at.dir, d),
        density: 2.5,
      });
    },
  },
};

export class Spells {
  constructor(game) {
    this.game = game;
    this.pending = []; // edits made to the text that the world hasn't caught up with yet
    this.timer = 0;
  }

  // ---- making edits: these only touch the text -----------------------------

  _queue(op) {
    this.pending.push(op);
    this.timer = COYOTE_TIME;
  }

  /** Erase: blank a rectangle of cells. */
  erase(rect, sweep = 1) {
    this._queue({ type: 'erase', c0: rect.c0, r0: rect.r0, c1: rect.c1, r1: rect.r1, sweep });
  }

  /**
   * Indent (dir = 1): insert a blank at column `col` of lines r0..r1, pushing
   * the rest of each line right. Dedent (dir = -1): delete the character left
   * of `col` and pull the rest of each line left.
   */
  indent({ r0, r1 }, col, dir) {
    this._queue({ type: 'indent', r0, r1, col, dir });
  }

  /** Write a collected glyph into each of the given cells. Returns false if unknown. */
  write(glyph, cells) {
    const { game } = this;
    const def = GLYPHS[glyph];
    if (!def || !game.glyphs.has(glyph)) {
      game.say(def ? `You have not found the glyph ${glyph} yet.` : `${glyph} is just a letter. Nothing happens.`);
      return false;
    }
    this._queue({ type: 'write', glyph, cells });
    return true;
  }

  /**
   * Apply the pending edits to the screen as pure text edits, on top of the
   * freshly rendered view. Until they are committed this is all an edit is.
   */
  overlay(screen) {
    const { chars, fg, cols } = screen;
    for (const op of this.pending) {
      if (op.type === 'erase') {
        for (let r = op.r0; r <= op.r1; r++) chars.fill(32, r * cols + op.c0, r * cols + op.c1 + 1);
      } else if (op.type === 'indent') {
        for (let r = op.r0; r <= op.r1; r++) {
          const b = r * cols;
          if (op.dir > 0) {
            chars.copyWithin(b + op.col + 1, b + op.col, b + cols - 1);
            fg.copyWithin(b + op.col + 1, b + op.col, b + cols - 1);
            chars[b + op.col] = 32;
          } else if (op.col > 0) {
            chars.copyWithin(b + op.col - 1, b + op.col, b + cols);
            fg.copyWithin(b + op.col - 1, b + op.col, b + cols);
            chars[b + cols - 1] = 32;
          }
        }
      } else {
        const code = op.glyph.charCodeAt(0);
        const color = GLYPHS[op.glyph].color ?? COLOR.INK;
        for (const { c, r } of op.cells) {
          chars[r * cols + c] = code;
          fg[r * cols + c] = color;
        }
      }
    }
  }

  /** Called once per frame, after the view has been rendered. Returns true if the world changed. */
  update(dt) {
    if (!this.pending.length) return false;
    this.timer -= dt;
    if (this.timer > 0) return false;
    this.commit();
    return true;
  }

  // ---- the world catching up ------------------------------------------------

  /** Turn every pending text edit into its effect on the world, in order. */
  commit() {
    if (!this.pending.length) return;
    const ops = coalesce(this.pending);
    this.pending = [];
    const { game } = this;
    const tally = { cut: 0, broke: 0, gone: 0, moved: 0, loose: 0, held: 0 };
    let stale = false; // has the world changed since the id buffer was rendered?
    for (const op of ops) {
      if (stale && op.type !== 'write') {
        game.view.render();
        stale = false;
      }
      if (op.type === 'erase') stale = this._erase(op, tally) || stale;
      else if (op.type === 'indent') stale = this._indent(op, tally) || stale;
      else stale = this._write(op) || stale;
    }
    if (tally.broke) game.say('The text is gone. Something above it is no longer held up.');
    else if (tally.loose) game.say('The line slides out from under what it was holding.');
    else if (tally.cut || tally.gone) game.say('The text is gone, and so is what it described.');
    else if (tally.moved) game.say('The line shifts, and the world shifts with it.');
    else if (tally.held) game.say('That text is written too deep to change.');
    else if (ops.some((op) => op.type !== 'write')) game.say('Nothing was written there. The page settles.');
  }

  /**
   * Every sliceable entity visible in the erased cells loses the part of
   * itself inside the rectangle's view frustum (all the way through - you are
   * deleting the thing, not painting on it).
   */
  _erase({ c0, r0, c1, r1, sweep }, tally) {
    const { view, world } = this.game;
    const side = new THREE.Vector3(sweep, 0, 0).transformDirection(this.game.camera.matrixWorld);
    side.y = 0;
    side.normalize();
    let changed = false;
    for (const id of view.idsInRect(c0, r0, c1, r1)) {
      const ent = world.get(id);
      if (!ent || ent.backdrop) continue;
      if (ent.kind === 'ball') { world.remove(ent); tally.gone++; changed = true; continue; }
      if (ent.kind !== 'convex') continue;
      if (!ent.sliceable) { tally.held++; continue; }
      // If the entity doesn't visibly continue past an edge of the selection,
      // widen the cut by a cell on that side so no invisible sliver survives.
      const l = view.presentIn(id, c0 - 1, r0, c0 - 1, r1) ? 0 : 1;
      const r = view.presentIn(id, c1 + 1, r0, c1 + 1, r1) ? 0 : 1;
      const t = view.presentIn(id, c0, r0 - 1, c1, r0 - 1) ? 0 : 1;
      const b = view.presentIn(id, c0, r1 + 1, c1, r1 + 1) ? 0 : 1;
      const planes = view.frustumPlanes(c0 - l, r0 - t, c1 + 1 + r, r1 + 1 + b);
      const wasStanding = ent.type === 'fixed';
      const res = carve(world, ent, planes);
      if (!res.changed) continue;
      changed = true;
      tally.cut++;
      tally.broke += res.chunks.length;
      if (wasStanding) for (const chunk of res.chunks) world.lean(chunk, side, TOPPLE_ACCEL, TOPPLE_TIME);
    }
    return changed;
  }

  /**
   * Everything on lines r0..r1 at or right of `col` moves one column.
   *  - something that sits wholly on those lines moves as a whole
   *  - something taller has just that slab of itself cut loose and slid over
   *    (if it can be cut at all; otherwise it stays put)
   */
  _indent({ r0, r1, col, dir }, tally) {
    const { view, world, camera } = this.game;
    let changed = false;
    if (dir < 0) {
      if (col <= 0) return false;
      // the character left of the caret is deleted before the line closes up
      changed = this._erase({ c0: col - 1, r0, c1: col - 1, r1, sweep: -1 }, tally);
      if (changed) view.render();
    }
    const right = new THREE.Vector3(dir, 0, 0).transformDirection(camera.matrixWorld);
    const deltaAt = (p) => right.clone().multiplyScalar(view.cellWidthAt(view.depthOf(p)));
    const ext = view.extents();
    const [bottom, top, left] = view.frustumPlanes(col, r0, view.cols, r1 + 1);
    for (const id of view.idsInRect(col, r0, view.cols - 1, r1)) {
      const ent = world.get(id);
      const e = ext.get(id);
      if (!ent || !e || ent.backdrop || !ent.body) continue;
      const whole = e.r0 >= r0 && e.r1 <= r1 && e.c0 >= col;
      if (whole && (ent.pushable || (ent.type === 'fixed' && ent.sliceable))) {
        if (world.slide(ent, deltaAt(ent.body.translation())) > 0.05) { tally.moved++; changed = true; }
        else tally.held++;
      } else if (ent.kind === 'convex' && ent.sliceable) {
        const res = slideRegion(world, ent, [bottom, top, left], deltaAt);
        if (res.changed) { tally.moved++; tally.loose += res.chunks.length; changed = true; }
      } else if (ent.kind === 'convex') {
        tally.held++;
      }
    }
    return changed;
  }

  _write({ glyph, cells }) {
    const { game } = this;
    const def = GLYPHS[glyph];
    const R = game.world.R;
    const fwd = new THREE.Vector3(0, 0, -1).transformDirection(game.camera.matrixWorld);
    const c0 = cells[0].c, r0 = cells[0].r;
    for (const { c, r } of cells) {
      const { origin, dir } = game.view.cellRay(c, r);
      const hit = game.world.physics.castRay(new R.Ray(origin, dir), 120, true, undefined, def.filter);
      const dist = hit ? hit.timeOfImpact : null;
      const cellW = game.view.cellWidthAt((dist ?? 14) * dir.dot(fwd));
      if (def.radius) {
        // Up close a cell is smaller than the smallest drop; when filling a
        // block, skip cells so neighbouring drops don't spawn inside each other.
        const k = Math.ceil((def.radius(cellW) * 2) / cellW - 1e-6);
        if ((c - c0) % k || (r - r0) % Math.ceil(k / 2)) continue;
      }
      def.conjure(game, { origin, dir, dist, cellW });
    }
    return true;
  }
}

/**
 * Merge runs of erases that together form one rectangle (e.g. backspacing
 * along a line) so the world gets one clean cut instead of many small ones.
 */
function coalesce(ops) {
  const out = [];
  for (const op of ops) {
    const last = out[out.length - 1];
    if (op.type === 'erase' && last && last.type === 'erase') {
      const sameRows = op.r0 === last.r0 && op.r1 === last.r1 && op.c0 <= last.c1 + 1 && op.c1 >= last.c0 - 1;
      const sameCols = op.c0 === last.c0 && op.c1 === last.c1 && op.r0 <= last.r1 + 1 && op.r1 >= last.r0 - 1;
      if (sameRows || sameCols) {
        last.c0 = Math.min(last.c0, op.c0);
        last.c1 = Math.max(last.c1, op.c1);
        last.r0 = Math.min(last.r0, op.r0);
        last.r1 = Math.max(last.r1, op.r1);
        continue;
      }
    }
    out.push({ ...op });
  }
  return out;
}
