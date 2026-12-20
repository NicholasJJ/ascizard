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
/** Magic it takes to un-write (or shove along) one drop of water or oil. */
const DROP_COST = 0.03;
/** What the sharp delete leaves of the cost of an erase. */
const SHARP = 2 / 3;

/**
 * Glyph spells: a character the player has collected. They are symbols, never
 * letters or digits: those are speech (see dialogue/Dialogue.js).
 * Typing it into a cell
 * conjures its material wherever that cell's view ray lands in the world.
 * `at` = { origin, dir, dist (along ray, or null for open sky), cellW (metres), hit (entity, if any) }
 * `cost` is the magic each one takes to write.
 */
export const GLYPHS = {
  '#': {
    name: 'water',
    color: COLOR.WATER,
    cost: 0.15,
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
      drop.wet = true; // puts fires out
      if (at.hit?.burn > 0) game.fire.douse(at.hit, 1.2); // thrown straight onto something burning
      game.water.push(drop);
      while (game.water.length > MAX_WATER) game.world.remove(game.water.shift());
    },
  },
  '~': {
    // Oil: lies where it lands, coats what it is thrown at, and burns.
    name: 'oil',
    color: COLOR.OIL,
    cost: 0.4,
    filter: QUERY_WET,
    radius: (cellW) => clamp(cellW * 0.48, 0.09, 0.3),
    conjure(game, at) {
      const r = this.radius(at.cellW);
      const d = Math.max(0.5, (at.dist ?? 10) - r * 1.4);
      game.fire.drop(at.origin.clone().addScaledVector(at.dir, d), r, at.hit);
    },
  },
  '^': {
    // Fire bolt: unlike every other spell this one has to fly there, so it can miss.
    name: 'fire bolt',
    color: COLOR.FIRE,
    cost: 5,
    filter: QUERY_SOLID,
    conjure(game, at) {
      game.fire.bolt(at.origin, at.dir);
    },
  },
  '@': {
    name: 'stone',
    cost: 3,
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
    const no = game.refuse?.(glyph); // a place may have its own ideas (under water, fire won't light)
    if (no) { game.say(no, 4); return false; }
    this._queue({ type: 'write', glyph, cells });
    return true;
  }

  /**
   * Apply the pending edits to the screen as pure text edits, on top of the
   * freshly rendered view. Until they are committed this is all an edit is.
   *
   * Only text that the edit can really change is touched: characters belonging
   * to something that can't be erased stay put under an erase, and characters
   * belonging to something that won't move stay put under an indent.
   */
  overlay(screen) {
    if (!this.pending.length) return;
    const { view, world } = this.game;
    const { chars, fg, cols } = screen;
    // Whose text is in each cell changes as the edits are applied one after
    // another, so work on copies. Each cell has a main character and possibly a
    // second thing's outline "under" it (see AsciiView).
    const copy = (key, src) => {
      const dst = (this[key] ??= new src.constructor(src.length));
      dst.set(src);
      return dst;
    };
    const who = copy('_who', view.charId), far = copy('_far', view.charDepth), solo = copy('_solo', view.soloChar);
    const uWho = copy('_uWho', view.underId), uChar = copy('_uChar', view.underChar), uFar = copy('_uFar', view.underDepth);
    const ext = view.extents();
    const shifted = new Map(); // entity id -> columns earlier pending edits have already moved it
    const TYPED = -1; // a glyph typed during this coyote time; not a thing in the world yet

    const erasable = (id) => {
      if (id === TYPED) return true;
      const ent = world.get(id);
      return !!ent && !ent.backdrop && (ent.kind === 'ball' || (ent.kind === 'convex' && ent.sliceable));
    };

    /** Take out of cell i whatever text `pred` selects; returns it as [char, colour, id, depth, ...]. */
    const take = (i, pred, out) => {
      const a = who[i] !== 0 && pred(who[i]);
      const b = uWho[i] !== 0 && pred(uWho[i]);
      if (a && (b || uWho[i] === 0)) {
        if (out) out.push(chars[i], fg[i], who[i], far[i]);
        chars[i] = 32; who[i] = 0; far[i] = Infinity; uWho[i] = 0;
      } else if (a) {
        // the other thing's outline is left behind on its own
        if (out) out.push(solo[i], fg[i], who[i], far[i]);
        chars[i] = solo[i] = uChar[i]; fg[i] = COLOR.INK; who[i] = uWho[i]; far[i] = uFar[i]; uWho[i] = 0;
      } else if (b) {
        if (out) out.push(uChar[i], COLOR.INK, uWho[i], uFar[i]);
        chars[i] = solo[i]; uWho[i] = 0;
      }
    };
    /** Set a character down in cell i, in front of or behind what is already there. */
    const put = (i, ch, color, id, depth) => {
      if (who[i] === 0) {
        chars[i] = solo[i] = ch; fg[i] = color; who[i] = id; far[i] = depth;
      } else if (depth <= far[i]) {
        uWho[i] = who[i]; uChar[i] = solo[i]; uFar[i] = far[i];
        chars[i] = solo[i] = ch; fg[i] = color; who[i] = id; far[i] = depth;
      } else if (uWho[i] === 0) {
        uWho[i] = id; uChar[i] = ch; uFar[i] = depth;
      }
    };
    const eraseCells = (c0, r0, c1, r1) => {
      for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) take(r * cols + c, erasable, null);
    };

    for (const op of this.pending) {
      if (op.type === 'erase') {
        eraseCells(op.c0, op.r0, op.c1, op.r1);
      } else if (op.type === 'indent') {
        const { r0, r1, col, dir } = op;
        if (dir < 0) {
          if (col <= 0) continue;
          eraseCells(col - 1, r0, col - 1, r1);
        }
        // the same test _indent() will apply when the world catches up
        const verdict = new Map();
        const movable = (id) => {
          let m = verdict.get(id);
          if (m === undefined) {
            const ent = world.get(id);
            if (!ent || ent.backdrop || !ent.body) m = false;
            else if (ent.kind === 'convex' && ent.sliceable) m = true;
            else if (!ent.pushable) m = false;
            else {
              const e = ext.get(id);
              m = !!e && e.r0 >= r0 && e.r1 <= r1 && e.c0 + (shifted.get(id) ?? 0) >= col;
            }
            verdict.set(id, m);
          }
          return m;
        };
        const lifted = [];
        const from = [];
        for (let r = r0; r <= r1; r++) {
          const b = r * cols;
          // lift the movable text off the line...
          lifted.length = 0;
          from.length = 0;
          for (let c = col; c < cols; c++) {
            const before = lifted.length;
            take(b + c, movable, lifted);
            for (let k = before; k < lifted.length; k += 4) from.push(c);
          }
          // ...and set it down one column over
          for (let k = 0; k < from.length; k++) {
            const c = from[k] + dir;
            if (c < 0 || c >= cols) continue;
            const i = b + c, depth = lifted[k * 4 + 3];
            // slid in behind something that is staying put (a crate going behind a wall)
            if (view.ownerDepth[i] * 1.02 < depth && !movable(view.owner[i])) continue;
            put(i, lifted[k * 4], lifted[k * 4 + 1], lifted[k * 4 + 2], depth);
          }
        }
        for (const [id, m] of verdict) if (m) shifted.set(id, (shifted.get(id) ?? 0) + dir);
      } else {
        const code = op.glyph.charCodeAt(0);
        const color = GLYPHS[op.glyph].color ?? COLOR.INK;
        for (const { c, r } of op.cells) {
          const i = r * cols + c;
          chars[i] = solo[i] = code;
          fg[i] = color;
          who[i] = TYPED;
          far[i] = 0;
          uWho[i] = 0;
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
    const tally = { cut: 0, broke: 0, gone: 0, moved: 0, loose: 0, held: 0, short: 0 };
    const said = game.said;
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
    game.view.refreshShadows();
    // something more particular has already been said about what happened (a limb lost, a death)
    if (game.said !== said && !tally.short) return;
    if (tally.short) game.say(`Not enough magic (it wanted ${tally.short.toFixed(1)}). The text writes itself back, a little thinner.`);
    else if (tally.broke) game.say('The text is gone. Something above it is no longer held up.');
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
  _erase(op, tally) {
    const { world, combat } = this.game;
    const { bill, total, held } = this._eraseBill(op);
    tally.held += held;
    if (!bill.length) return false;
    if (!combat.spend(total)) {
      combat.backfire(bill, total);
      tally.short += total;
      return false;
    }
    const side = new THREE.Vector3(op.sweep ?? 1, 0, 0).transformDirection(this.game.camera.matrixWorld);
    side.y = 0;
    side.normalize();
    const away = new THREE.Vector3(0, 0, -1).transformDirection(this.game.camera.matrixWorld); // straight ahead of the caster
    away.y = 0;
    away.normalize();
    let changed = false;
    for (const { ent, planes, raw } of bill) {
      if (ent.removed) continue;
      if (ent.kind === 'ball') { world.remove(ent); tally.gone++; changed = true; continue; }
      const wasStanding = ent.type === 'fixed';
      const res = carve(world, ent, planes);
      if (!res.changed) continue;
      world.stripIcons(ent); // what's left is no longer the thing its icon showed
      changed = true;
      tally.cut++;
      tally.broke += res.chunks.length;
      if (wasStanding) for (const chunk of res.chunks) world.lean(chunk, flatOn(chunk, side) ? away : side, TOPPLE_ACCEL, TOPPLE_TIME);
      combat.afterCut(ent, raw, res.chunks);
    }
    return changed;
  }

  /**
   * What erasing these cells would act on, and what it would cost:
   * { bill: [{ ent, planes, raw, cost }], total, held }. Changes nothing.
   */
  _eraseBill({ c0, r0, c1, r1 }) {
    const { view, world, combat } = this.game;
    const bill = [];
    let total = 0, held = 0;
    const sharp = this.game.home?.has('sharp') ? SHARP : 1; // (the sharp delete, while its bar is flowing: page/abilities.js)
    for (const id of view.idsInRect(c0, r0, c1, r1)) {
      const ent = world.get(id);
      if (!ent || ent.backdrop) continue;
      if (ent.kind === 'ball') { bill.push({ ent, raw: DROP_COST, cost: DROP_COST }); total += DROP_COST; continue; }
      if (ent.kind !== 'convex') continue;
      if (!ent.sliceable) { held++; continue; }
      let planes;
      const icon = view.iconRegion(id, c0, r0, c1, r1);
      if (icon) {
        // drawn as an icon: the erased part of the icon is scaled onto the real thing
        planes = view.frustumPlanes(icon.x0, icon.y0, icon.x1, icon.y1);
      } else {
        // If the entity doesn't visibly continue past an edge of the selection,
        // widen the cut by a cell on that side so no invisible sliver survives.
        const l = view.presentIn(id, c0 - 1, r0, c0 - 1, r1) ? 0 : 1;
        const r = view.presentIn(id, c1 + 1, r0, c1 + 1, r1) ? 0 : 1;
        const t = view.presentIn(id, c0, r0 - 1, c1, r0 - 1) ? 0 : 1;
        const b = view.presentIn(id, c0, r1 + 1, c1, r1 + 1) ? 0 : 1;
        planes = view.frustumPlanes(c0 - l, r0 - t, c1 + 1 + r, r1 + 1 + b);
      }
      const { raw, cost: full } = combat.regionCost(ent, planes);
      const cost = full * sharp;
      bill.push({ ent, planes, raw, cost });
      total += cost;
    }
    return { bill, total, held };
  }

  /**
   * Everything on lines r0..r1 at or right of `col` moves one column.
   *  - something that sits wholly on those lines moves as a whole
   *  - something taller has just that slab of itself cut loose and slid over
   *    (if it can be cut at all; otherwise it stays put)
   */
  _indent({ r0, r1, col, dir }, tally) {
    const { view, world, combat } = this.game;
    let changed = false;
    if (dir < 0) {
      if (col <= 0) return false;
      // the character left of the caret is deleted before the line closes up
      changed = this._erase({ c0: col - 1, r0, c1: col - 1, r1, sweep: -1 }, tally);
      if (changed) view.render();
    }
    const { bill, total, held, deltaAt } = this._indentBill({ r0, r1, col, dir });
    tally.held += held;
    if (!bill.length) return changed;
    if (!combat.spend(total)) {
      combat.backfire(bill, total);
      tally.short += total;
      return changed;
    }
    for (const { ent, planes, icon, raw } of bill) {
      if (ent.removed) continue;
      if (!planes) {
        if (world.slide(ent, deltaAt(ent.body.translation())) > 0.05) { tally.moved++; changed = true; }
        else tally.held++;
        continue;
      }
      const res = slideRegion(world, ent, planes, icon ? (p) => deltaAt(p).multiplyScalar(icon.scale) : deltaAt);
      if (!res.changed) continue;
      world.stripIcons(ent);
      tally.moved++;
      tally.loose += res.chunks.length;
      changed = true;
      combat.afterCut(ent, raw, res.chunks);
    }
    return changed;
  }

  /**
   * What indenting would act on and cost: entries without `planes` move as a
   * whole, the others have the slab inside `planes` slid over. Changes nothing.
   */
  _indentBill({ r0, r1, col, dir }) {
    const { view, world, camera, combat } = this.game;
    const right = new THREE.Vector3(dir, 0, 0).transformDirection(camera.matrixWorld);
    const deltaAt = (p) => right.clone().multiplyScalar(view.cellWidthAt(view.depthOf(p)));
    const ext = view.extents();
    const [bottom, top, left] = view.frustumPlanes(col, r0, view.cols, r1 + 1);
    const bill = [];
    let total = 0, held = 0;
    for (const id of view.idsInRect(col, r0, view.cols - 1, r1)) {
      const ent = world.get(id);
      const e = ext.get(id);
      if (!ent || !e || ent.backdrop || !ent.body) continue;
      const whole = e.r0 >= r0 && e.r1 <= r1 && e.c0 >= col;
      let entry = null;
      if (whole && (ent.pushable || (ent.type === 'fixed' && ent.sliceable))) {
        entry = { ent, ...(ent.kind === 'convex' ? combat.wholeCost(ent) : { raw: DROP_COST, cost: DROP_COST }) };
      } else if (ent.kind === 'convex' && ent.sliceable) {
        // for an icon, the line through it is scaled onto the real thing, as in _erase
        const icon = view.iconRegion(id, col, r0, view.cols, r1);
        const planes = icon ? view.frustumPlanes(icon.x0, icon.y0, icon.x1, icon.y1).slice(0, 3) : [bottom, top, left];
        entry = { ent, planes, icon, ...combat.regionCost(ent, planes) };
      } else if (ent.kind === 'convex') {
        held++;
      }
      if (entry) { bill.push(entry); total += entry.cost; }
    }
    return { bill, total, held, deltaAt };
  }

  /** What erasing / indenting the selection would cost right now (for the HUD and the highlight). */
  quote(rect) {
    return {
      erase: this._eraseBill(rect).total,
      indent: this._indentBill({ r0: rect.r0, r1: rect.r1, col: rect.c0, dir: 1 }).total,
    };
  }

  _write({ glyph, cells }) {
    const { game } = this;
    const def = GLYPHS[glyph];
    const R = game.world.R;
    const fwd = new THREE.Vector3(0, 0, -1).transformDirection(game.camera.matrixWorld);
    const c0 = cells[0].c, r0 = cells[0].r;
    for (const { c, r } of cells) {
      const { origin, dir } = game.view.cellRay(c, r);
      const hit = game.world.physics.castRay(new R.Ray(origin, dir), 800, true, undefined, def.filter); // far enough to reach a cloud
      const dist = hit ? hit.timeOfImpact : null;
      const target = hit ? game.world.entOf(hit.collider) : null;
      const cellW = game.view.cellWidthAt((dist ?? 14) * dir.dot(fwd));
      if (def.radius) {
        // Up close a cell is smaller than the smallest drop; when filling a
        // block, skip cells so neighbouring drops don't spawn inside each other.
        const k = Math.ceil((def.radius(cellW) * 2) / cellW - 1e-6);
        if ((c - c0) % k || (r - r0) % Math.ceil(k / 2)) continue;
      }
      if (!game.combat.spend(def.cost ?? 0)) {
        game.say(`Not enough magic left to write ${glyph} (${def.name} takes ${def.cost}).`);
        break;
      }
      def.conjure(game, { origin, dir, dist, cellW, hit: target });
    }
    return true;
  }
}

const _corner = new THREE.Vector3();

/**
 * Is this thing a panel seen face on (a door, a grille): much wider across
 * the view than it is deep? Pushed sideways such a thing just stands there, so
 * it is pushed over backwards instead.
 */
function flatOn(ent, side) {
  let a0 = Infinity, a1 = -Infinity, d0 = Infinity, d1 = -Infinity;
  for (const piece of ent.pieces) {
    for (const p of piece.hull.points) {
      _corner.copy(p).applyMatrix4(piece.mesh.matrixWorld);
      const across = _corner.x * side.x + _corner.z * side.z, deep = _corner.z * side.x - _corner.x * side.z;
      if (across < a0) a0 = across;
      if (across > a1) a1 = across;
      if (deep < d0) d0 = deep;
      if (deep > d1) d1 = deep;
    }
  }
  return d1 - d0 < 0.4 * (a1 - a0);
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
