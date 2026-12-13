// Spells: edits to the text on screen that are turned into edits to the world.
import * as THREE from 'three';
import { carve } from './world/carve.js';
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
 * Glyph spells: a character the player has collected. Typing it into a cell
 * conjures its material wherever that cell's view ray lands in the world.
 * `at` = { origin, dir, dist (along ray, or null for open sky), cellW (metres) }
 */
export const GLYPHS = {
  '#': {
    name: 'water',
    filter: QUERY_WET,
    radius: (cellW) => clamp(cellW * 0.48, 0.07, 0.6),
    conjure(game, at) {
      const r = this.radius(at.cellW);
      const d = Math.max(0.5, (at.dist ?? 14) - r * 1.4);
      const drop = game.world.addBall({
        name: 'water',
        radius: r,
        visualScale: 1.6,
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
  }

  /**
   * Erase: delete the text in a rectangle of cells. Every sliceable entity
   * visible in those cells loses the part of itself that lies inside the
   * rectangle's view frustum (all the way through - you are deleting the
   * thing, not painting on it).
   */
  erase({ c0, r0, c1, r1 }, sweep = 1) {
    const { view, world } = this.game;
    const side = new THREE.Vector3(sweep, 0, 0).transformDirection(this.game.camera.matrixWorld);
    side.y = 0;
    side.normalize();
    let cut = 0, broke = 0, held = 0, gone = 0;
    for (const id of view.idsInRect(c0, r0, c1, r1)) {
      const ent = world.get(id);
      if (!ent) continue;
      if (ent.kind === 'ball') { world.remove(ent); gone++; continue; }
      if (ent.kind !== 'convex') continue;
      if (!ent.sliceable) { held++; continue; }
      // If the entity doesn't visibly continue past an edge of the selection,
      // widen the cut by a cell on that side so no invisible sliver survives.
      const l = view.presentIn(id, c0 - 1, r0, c0 - 1, r1) ? 0 : 1;
      const r = view.presentIn(id, c1 + 1, r0, c1 + 1, r1) ? 0 : 1;
      const t = view.presentIn(id, c0, r0 - 1, c1, r0 - 1) ? 0 : 1;
      const b = view.presentIn(id, c0, r1 + 1, c1, r1 + 1) ? 0 : 1;
      const planes = view.frustumPlanes(c0 - l, r0 - t, c1 + 1 + r, r1 + 1 + b);
      const wasStanding = ent.type === 'fixed';
      const res = carve(world, ent, planes);
      if (res.changed) { cut++; broke += res.chunks.length; }
      if (wasStanding) for (const chunk of res.chunks) world.lean(chunk, side, TOPPLE_ACCEL, TOPPLE_TIME);
    }
    if (broke) this.game.say('The text is gone. Something above it is no longer held up.');
    else if (cut || gone) this.game.say('The text is gone, and so is what it described.');
    else if (held) this.game.say('That text is written too deep to erase.');
    else this.game.say('There is nothing there to erase.');
    return { cut, broke, held, gone };
  }

  /**
   * Indent / dedent: shift lines r0..r1 right (dir = 1) or left (dir = -1) by
   * one column, starting at column `col`. Only things that are exactly one
   * text line tall on screen can ride along; anything taller pins itself.
   */
  indent({ r0, r1 }, col, dir) {
    const { view, world, camera } = this.game;
    const right = new THREE.Vector3(1, 0, 0).transformDirection(camera.matrixWorld);
    right.y = 0;
    right.normalize();
    let moved = 0, held = 0;
    for (const [id, e] of view.extents()) {
      const ent = world.get(id);
      if (!ent || !ent.pushable || !ent.body) continue;
      if (e.r1 < r0 || e.r0 > r1 || e.c1 < col) continue;
      if (e.lines > 1 || e.c0 < col) { held++; continue; }
      const depth = view.depthOf(ent.body.translation());
      world.shove(ent, right.clone().multiplyScalar(view.cellWidthAt(depth) * dir));
      moved++;
    }
    if (moved) this.game.say(`The line shifts ${dir > 0 ? 'right' : 'left'}, and ${moved === 1 ? 'something slides' : `${moved} things slide`} with it.`);
    else if (held) this.game.say('Something there is taller than one line of text. It will not shift.');
    else this.game.say('Nothing on that line can move.');
    return { moved, held };
  }

  /** Write a glyph into each of the given cells. Returns false if unknown. */
  write(glyph, cells) {
    const { game } = this;
    const def = GLYPHS[glyph];
    if (!def || !game.glyphs.has(glyph)) {
      game.say(def ? `You have not found the glyph ${glyph} yet.` : `${glyph} is just a letter. Nothing happens.`);
      return false;
    }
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
