// The island a level stands on, when it says there is sea round it
// (`sea` in its file: how high the water is). The level itself is a flat-topped
// block of land (blocks.js, dig()); this grows a shore on to its four sides -
// rough ground, then beach, then sea bed - and puts the ocean round that. The
// biggest jetty out from it is where your ship lies (level/aboard.js): the
// shore gives way along there, so that she has water enough to come and go.
import { addSea } from '../world/sea.js';
import { rockPoints, fbm, smoothstep, mulberry32 } from '../world/shapes.js';
import { CLEAN, sunAt, inkLight, paddling, yawQuat } from './coast.js';
import { atJetty } from './aboard.js';
import { palm, tussock } from './seaside.js';
import { WOOD, STONE } from './props.js';
import { FLAG } from '../world/World.js';
import { COLOR } from '../config.js';

const SIZE = 440, SEGMENTS = 220; // squares of 2 m

/**
 * level: { sea, sun: [bearing, height] }; rock: from dig(). Returns
 * { sea, update(), depth(x, z, y), over(x, z): is this point off the block of land?, dock: where the ship lies (aboard.js's
 * atJetty()), if there is a jetty for her, top: the height of the island's ground }.
 */
export function growIsle(world, game, level, rock) {
  const [x0, x1, z0, z1] = [rock.xs[0], rock.xs[rock.nx], rock.zs[0], rock.zs[rock.nz]];
  const top = rock.ys[rock.ys.indexOf(Math.max(...level.blocks.filter((b) => b.of === 'air' && b.look === 'sky').map((b) => b.y)))] ?? 0;
  const out = (x, z) => Math.hypot(Math.max(x0 - x, x - x1, 0), Math.max(z0 - z, z - z1, 0)); // how far off the block
  const jetties = level.blocks.filter((b) => b.of === 'wood' && b.y < top && (b.z + b.d > z1 + 4 || b.z < z0 - 4 || b.x < x0 - 4 || b.x + b.w > x1 + 4));
  // the ship lies across the end of the biggest jetty
  const j = [...jetties].sort((a, b) => b.w * b.d - a.w * a.d)[0];
  let dock = null;
  if (j) {
    const c = { x: j.x + j.w / 2, z: j.z + j.d / 2 }, s = Math.abs(c.z - (z0 + z1) / 2) / (z1 - z0) > Math.abs(c.x - (x0 + x1) / 2) / (x1 - x0) ? [0, Math.sign(c.z - (z0 + z1) / 2)] : [Math.sign(c.x - (x0 + x1) / 2), 0];
    dock = atJetty(s[1] ? { x: c.x, z: s[1] > 0 ? j.z + j.d : j.z } : { x: s[0] > 0 ? j.x + j.w : j.x, z: c.z }, s, j.y + j.h);
  }
  // ...and along the shore from there, deep water, for her to come in and go out by
  const lane = (x, z) => {
    if (!dock) return 0;
    const bx = Math.sin(dock.heading), bz = -Math.cos(dock.heading), dx = x - dock.x, dz = z - dock.z;
    const t = Math.max(-70, Math.min(90, dx * bx + dz * bz)), off = Math.hypot(dx - bx * t, dz - bz * t);
    return 1 - smoothstep(5, 20, off);
  };
  const landing = (x, z) => Math.max(lane(x, z), jetties.reduce((n, b) => Math.max(n, 1 - smoothstep(3, 16, Math.hypot(Math.max(b.x - x, x - b.x - b.w, 0), Math.max(b.z - z, z - b.z - b.d, 0)))), 0));
  const height = (x, z) => {
    const d = out(x, z), by = landing(x, z); // the land gives way where a jetty goes out
    const wide = 2 + 15 * smoothstep(0.32, 0.7, fbm(x * 0.022 + 4, z * 0.022 + 9, 3)) * (1 - by);
    const hump = 5.5 * smoothstep(1.5, 9, d) * (1 - smoothstep(wide - 5, wide + 1, d)) * smoothstep(0.35, 0.65, fbm(x * 0.06, z * 0.06 + 3, 3));
    const down = Math.max(0, d - wide);
    return top - 0.1 + hump - (down < 9 ? down * 0.13 : 1.17 + (down - 9) * 0.3) - by * 2 * smoothstep(1, 5, d);
  };
  const bounded = (x, z) => Math.max(top - 8, height(x, z));
  const inland = 2; // squares this far in from the edge of the block aren't there: the level has its own floor
  const terrain = world.addTerrain({
    name: 'the shore', size: SIZE, segments: SEGMENTS, height: bounded,
    surface: (x, z) => (bounded(x, z) < level.sea + 1.6 ? 2 : 0),
    hole: (x, z) => x > x0 + inland && x < x1 - inland && z > z0 + inland && z < z1 - inland,
  });
  const sea = addSea(world, { level: level.sea, sun: sunAt(...(level.sun ?? [-32, 14])), terrain, size: SIZE });
  inkLight(game, sea, 60);

  const rng = mulberry32(41), H = (x, z) => terrain.heightAt(x, z);
  const around = (n, near, far, put) => {
    for (let i = 0, tries = 0; i < n && tries < n * 30; tries++) {
      const x = x0 - far + rng() * (x1 - x0 + 2 * far), z = z0 - far + rng() * (z1 - z0 + 2 * far), d = out(x, z), h = H(x, z);
      if (d < near || d > far || landing(x, z) > 0.3) continue;
      if (put(x, z, h)) i++;
    }
  };
  around(8, 3, 20, (x, z, h) => h > level.sea + 0.9 && world.addConvex({ name: 'palm', position: [x, h - 0.1, z], rotation: yawQuat(rng() * 6.3), pieces: palm(rng, 7 + rng() * 4, 1 + rng() * 2, 7, 3), ...WOOD, fine: true, noMirror: true }));
  around(16, 4, 34, (x, z, h) => { const s = 0.7 + rng() * 1.8; return h < level.sea + 0.8 && h > level.sea - 2 && world.addConvex({ name: 'rock', position: [x, h - 0.2, z], pieces: [rockPoints(rng, s * 1.4, s * 1.1, s * 1.2, 14)], ...STONE, flags: CLEAN }); });
  around(22, 1, 12, (x, z, h) => h > level.sea + 0.8 && world.addConvex({ name: 'long grass', position: [x, h, z], pieces: tussock(rng, 10, 0.8 + rng() * 0.6), ...WOOD, flammable: 3, toughness: 1, flags: FLAG.FLAT, fine: true, color: COLOR.SOFT, noShadow: true, noMirror: true }));

  const depth = (x, z, y) => (out(x, z) < 1 || y > level.sea - 0.3 ? -1 : level.sea - H(x, z));
  return { sea, depth, out, dock, top, update: paddling(game, depth) };
}
