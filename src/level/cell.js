// What makes a dungeon cell the place the game begins: a jar on a shelf under
// a spout that foo drips from, and a sick old peddler outside. Seen from where
// the wizard starts, rooted and facing one wall square on, it reads as a flat
// drawing. What happens there (the foo, the shop, the cave button) is run by
// page/Home.js.
//
// A scene's builder calls furnishCell() and passes what it returns back as
// `home` in its scene info. For it to look flat from the start:
//  - the wall the wizard faces should be about `dist` metres away, and at
//    least 1.72 x dist wide, so its side walls are out of sight;
//  - whatever is in that wall (a door, bars) should be flush with it. Bars can
//    be seen through, and what is beyond them (a doorway's sides, a passage
//    floor) would give the depth away: pass `opening` and a blank sheet is hung
//    behind them until the wizard first moves;
//  - nothing else should stand between the wizard and the wall.
import { boxPoints, mulberry32 } from '../world/shapes.js';
import { FLAG } from '../world/World.js';
import { human } from './models.js';
import { COLS, VIEW_ROWS, FOV_Y } from '../config.js';
import { HOLE_X } from '../page/cave.js';

const WOOD = { toughness: 8, flammable: 1, density: 0.6 };
/** Soft earth: cheap to un-write, and dotted like the dirt in the cave so it reads as the same stuff. */
const DIRT = { toughness: 2, flammable: 0, density: 1.5 };

/**
 * How far along a wall (in metres right of straight ahead) a screen column
 * falls, seen square on from `dist` away. The spout is put under the cave's
 * hole with this, so that when the cave slides in above the cell (page/Home.js)
 * the foo comes out of the one and into the other.
 */
export function columnToU(col, dist) {
  const tx = Math.tan((FOV_Y * Math.PI) / 360) * (COLS / (2 * VIEW_ROWS));
  return (((col + 0.5) / COLS) * 2 - 1) * tx * dist;
}

/**
 * A wall of dirt, given on a wall frame: from u0 to u1 along it, `height`
 * high, its near face `v` out from the frame's wall and `thick` deep behind
 * that. `hole` = { u, y, w, h } leaves a gap through it.
 */
export function dirtWall(world, frame, { u0, u1, height, v = 0, thick = 0.3, hole = null, name = 'dirt wall' }) {
  const mid = v - thick / 2;
  const slab = (a, b, y0, y1) => frame.box(b - a, y1 - y0, thick, (a + b) / 2, (y0 + y1) / 2, mid);
  const pieces = [];
  if (!hole) pieces.push(slab(u0, u1, 0, height));
  else {
    const l = hole.u - hole.w / 2, r = hole.u + hole.w / 2, b = hole.y - hole.h / 2, t = hole.y + hole.h / 2;
    pieces.push(slab(u0, u1, 0, b), slab(u0, u1, t, height), slab(u0, l, b, t), slab(r, u1, b, t));
  }
  return world.addConvex({ name, pieces, ...DIRT, flags: FLAG.FLAT | FLAG.DOTS });
}
const FACING = {
  north: { f: { x: 0, z: -1 }, yaw: 0 },
  east: { f: { x: 1, z: 0 }, yaw: -Math.PI / 2 },
  south: { f: { x: 0, z: 1 }, yaw: Math.PI },
  west: { f: { x: -1, z: 0 }, yaw: Math.PI / 2 },
};

/**
 * Coordinates measured on a wall: u along it (to the right, as the wizard
 * looks at it), y up, v out of it into the room. `at` is the point on the
 * wall's face straight ahead of the wizard, at floor level.
 */
export function wallFrame(at, facing) {
  const { f, yaw } = FACING[facing];
  const r = { x: -f.z, z: f.x };
  return {
    yaw,
    /** World position of a point given on the wall. */
    world: (u, y, v) => ({ x: at.x + r.x * u - f.x * v, y, z: at.z + r.z * u - f.z * v }),
    /** { u, v } of a world position. */
    local: (p) => ({ u: (p.x - at.x) * r.x + (p.z - at.z) * r.z, v: -((p.x - at.x) * f.x + (p.z - at.z) * f.z) }),
    /** A box su along the wall, sy high and sv deep, centred on (u, y, v). */
    box: (su, sy, sv, u, y, v) => boxPoints(
      Math.abs(r.x) * su + Math.abs(f.x) * sv, sy, Math.abs(r.z) * su + Math.abs(f.z) * sv,
      at.x + r.x * u - f.x * v, y, at.z + r.z * u - f.z * v,
    ),
  };
}

/**
 * @param wall      { x, z }: the point on the inside face of the wall the wizard will face, straight ahead of them
 * @param facing    'north' | 'east' | 'south' | 'west': the way the wizard looks at it
 * @param dist      how far back from it the wizard stands (3 m shows a little floor; less shows less of the room)
 * @param ceiling   its height: the spout hangs from it
 * @param jarU      where along the wall the jar goes, in metres to the right of straight ahead. Left alone, it
 *                  goes where the hole in the cave's floor is on the cave screen (a little left of the middle).
 * @param shelfY    height of the shelf the jar stands on
 * @param spoutY    height of the spout's mouth: just inside the top of the view
 * @param peddlerAt { x, z, yaw }: where the peddler is, outside the cell and out of sight of the wizard, and the
 *                  way he faces (0 = south, pi = north)
 * @param knockAt   { x, y, z }: where his voice comes from (a hole in the wall): "knock knock" is written above it,
 *                  and the keyword hints rise from it
 * @param outside   { x, z }: somewhere just outside the cell, for the ?at=out cheat
 * @param opening   { u, width, height, behind }: a see-through gap in the wall (a barred doorway), `behind` metres
 *                  deep to the back of whatever fills it
 */
export function furnishCell(world, { wall, facing = 'north', dist = 3, ceiling, jarU = null, shelfY = 0.55, spoutY = 3.05, peddlerAt, knockAt, outside, opening = null }) {
  jarU ??= columnToU(HOLE_X, dist); // straight under the hole in the cave's floor
  const rng = mulberry32(7);
  const frame = wallFrame(wall, facing);
  world.addConvex({
    name: 'the shelf',
    pieces: [frame.box(1.1, 0.04, 0.12, jarU, shelfY - 0.02, 0.06)],
    ...WOOD,
    sliceable: false,
    backdrop: true,
  });
  // the spout the foo drips from, hanging from the ceiling over the jar
  world.addConvex({
    name: 'the spout',
    pieces: [
      frame.box(0.03, ceiling - spoutY, 0.1, jarU - 0.09, (ceiling + spoutY) / 2, 0.05),
      frame.box(0.03, ceiling - spoutY, 0.1, jarU + 0.09, (ceiling + spoutY) / 2, 0.05),
    ],
    sliceable: false,
    backdrop: true,
  });
  // the peddler, too sick to go anywhere
  const peddler = world.addConvex({
    name: 'the peddler',
    position: [peddlerAt.x, 0, peddlerAt.z],
    rotation: { x: 0, y: Math.sin((peddlerAt.yaw ?? 0) / 2), z: 0, w: Math.cos((peddlerAt.yaw ?? 0) / 2) },
    pieces: human(rng),
    fine: true,
    sliceable: false,
  });
  // A blank sheet just behind the opening. From the spot the wizard is rooted
  // to, it is exactly what the far wall of the passage would look like with
  // nothing else in view: Home takes it away the moment they first move.
  const blind = opening && world.addConvex({
    name: 'the dark beyond the bars',
    pieces: [frame.box(opening.width, opening.height, 0.04, opening.u, opening.height / 2, -(opening.behind + 0.04))],
    sliceable: false,
    backdrop: true,
    flags: FLAG.FLAT | FLAG.NO_DEPTH,
  });
  return {
    frame,
    blind,
    peddler,
    knockAt,
    jar: { u: jarU, y: shelfY }, // it stands against the wall, in a slot one orb deep
    spout: { u: jarU, y: spoutY, v: 0.05 },
    stand: frame.world(0, 0, dist), // where the wizard is rooted, square on to the wall
    outside: { x: outside.x, y: 0, z: outside.z },
  };
}
