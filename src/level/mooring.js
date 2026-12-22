// Where the ship lies at an island drawn in the level editor: wherever the
// level's `ship` was put. Shared by the editor, which draws her there and says
// what is wrong with the place, and level/sketch.js, which berths her.
//
// The thing marks her gangway, and its yaw the way her bow points. She looks
// for somewhere to put her plank down within a few metres on either side - a
// jetty, a quay, a rock, the shore itself - and comes in against it.
import { spanAt, isDug } from './blocks.js';

const SIDE = 4.65; // from her middle to the outside of her planking, amidships
const REACH = 14; // how far off her middle she will look for a landing
const LOWEST = 0.3, HIGHEST = 3.6; // what a plank can come down on, in metres over the water
export const DRAUGHT = 2.6; // she needs this much water under her
const GANGWAY = 0.7; // her gangway is this far aft of her middle (level/aboard.js)

/**
 * level: { blocks, sea }; ship: the thing; rock, land: from dig() and landOf() (either may be null).
 * Returns { x, z, heading, side (1: the landing is to starboard, -1: to port), dock (the height the plank comes
 * down on, or null: there is nowhere), out: [x, z] the way out to sea, landing: { x, z } where the plank comes down }.
 */
export function mooring(level, ship, rock = null, land = null) {
  const sea = level.sea ?? 0, yaw = ((ship.yaw ?? 0) * Math.PI) / 180;
  const bow = { x: Math.sin(yaw), z: Math.cos(yaw) }; // (a thing's yaw 0 faces south)
  const heading = Math.atan2(bow.x, -bow.z);
  const starboard = { x: Math.cos(heading), z: Math.sin(heading) };
  const blocks = level.blocks.filter((b) => !isDug(b) && b.of !== 'water' && b.of !== 'web' && b.shape !== 'bars');
  /** The height of something to stand on at a point, if it is a height a plank could come down on. */
  const landingAt = (x, z) => {
    let top = -Infinity;
    const ok = (y) => y >= sea + LOWEST && y <= sea + HIGHEST;
    for (const b of blocks) { const s = spanAt(b, x, z); if (s && ok(s[1])) top = Math.max(top, s[1]); }
    if (rock && !(rock.land && rock.nx === 1)) {
      const i = rock.xs.findIndex((v, n) => n < rock.nx && x >= v && x < rock.xs[n + 1]), k = rock.zs.findIndex((v, n) => n < rock.nz && z >= v && z < rock.zs[n + 1]);
      if (i >= 0 && k >= 0) for (let j = 0; j < rock.ny; j++) if (rock.solid[(k * rock.ny + j) * rock.nx + i] && ok(rock.ys[j + 1]) && !(j + 1 < rock.ny && rock.solid[(k * rock.ny + j + 1) * rock.nx + i])) top = Math.max(top, rock.ys[j + 1]);
    }
    if (land && ok(land.at(x, z))) top = Math.max(top, land.at(x, z));
    return top > -Infinity ? top : null;
  };
  let best = null;
  for (const side of [1, -1]) {
    for (let d = 1.5; d <= REACH; d += 0.25) {
      const x = ship.x + starboard.x * side * d, z = ship.z + starboard.z * side * d, y = landingAt(x, z);
      if (y === null) continue;
      if (!best || d < best.d) best = { side, d, y, x, z };
      break;
    }
  }
  if (!best) return { x: ship.x + bow.x * GANGWAY, z: ship.z + bow.z * GANGWAY, heading, side: 1, dock: null, out: [-starboard.x, -starboard.z], landing: null };
  // in against it: her side a hand's breadth off its edge
  const off = best.d - SIDE - 0.05;
  const x = ship.x + starboard.x * best.side * off + bow.x * GANGWAY, z = ship.z + starboard.z * best.side * off + bow.z * GANGWAY;
  return { x, z, heading, side: best.side, dock: best.y, out: [-starboard.x * best.side, -starboard.z * best.side], landing: { x: best.x, y: best.y, z: best.z } };
}
