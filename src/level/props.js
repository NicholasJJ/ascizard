// Things to furnish a dungeon with. Each is made of what it looks like it is
// made of: toughness is the magic it takes to un-write a cubic metre of it.
import { boxPoints, prismPoints } from '../world/shapes.js';
import { barrel } from './models.js';
import { COLOR } from '../config.js';

export const WOOD = { toughness: 8, flammable: 1, density: 0.6 };
export const STONE = { toughness: 25, flammable: 0, density: 2.4 };
export const IRON = { toughness: 300, flammable: 0, density: 7 };

const part = (name, points) => { points.part = name; return points; };

export function crate(world, x, y, z) {
  return world.addConvex({ name: 'crate', type: 'dynamic', pieces: [boxPoints(0.7, 0.7, 0.7)], position: [x, y + 0.36, z], ...WOOD });
}

export function table(world, x, z, y = 0) {
  const leg = (sx, sz) => boxPoints(0.12, 0.8, 0.12, sx * 1.0, 0.4, sz * 0.45);
  return world.addConvex({
    name: 'table',
    position: [x, y, z],
    ...WOOD,
    pieces: [boxPoints(2.4, 0.1, 1.2, 0, 0.84, 0), leg(-1, -1), leg(1, -1), leg(-1, 1), leg(1, 1)],
  });
}

/** A barrel of lamp oil: cut it open (or burn it through) and the oil runs out. */
export function oilBarrel(world, x, z, y = 0) {
  const spill = (ent, chunks, wld) => {
    if (ent.spilt) return;
    ent.spilt = true;
    const p = ent.removed ? { x, y: y + 0.4, z } : ent.body.translation();
    wld.game.fire.spill({ x: p.x, y: p.y + 0.2, z: p.z }, 26);
    wld.game.say('Lamp oil runs out across the floor.', 4);
  };
  const ent = world.addConvex({ name: 'oil barrel', type: 'dynamic', position: [x, y + 0.02, z], pieces: barrel(), ...WOOD, flammable: 3, density: 0.9, onCut: spill }); // soaked through: it goes up fast
  ent.onBurnt = (e, wld) => spill(e, [], wld);
  return ent;
}

/**
 * A ring of candles on a chain, hung from a ceiling at height y. Held up by
 * the top of the chain: cut the chain and the rest comes down, still alight.
 */
export function candelabra(world, x, y, z, drop) {
  const d = -drop;
  const pieces = [
    part('chain', boxPoints(0.06, drop, 0.06, 0, d / 2, 0)),
    prismPoints(0.12, 0.12, 0.16, 8, d - 0.1),
    boxPoints(1.3, 0.06, 0.09, 0, d - 0.02, 0),
    boxPoints(0.09, 0.06, 1.3, 0, d - 0.02, 0),
  ];
  for (const [sx, sz] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
    pieces.push(part('candle', boxPoints(0.08, 0.24, 0.08, sx * 0.6, d + 0.11, sz * 0.6)));
    pieces.push(part('flame', boxPoints(0.05, 0.08, 0.05, sx * 0.6, d + 0.25, sz * 0.6)));
  }
  return world.addConvex({ name: 'candelabra', position: [x, y, z], pieces, ...IRON, hang: true, lit: true, fine: true });
}

/** A stone pillar with a bowl of fire on top. `tall` is the height of the pillar. */
export function brazier(world, x, z, tall = 2.3) {
  return world.addConvex({
    name: 'brazier',
    position: [x, 0, z],
    ...STONE,
    lit: true,
    pieces: [
      prismPoints(0.38, 0.32, tall, 10, 0),
      prismPoints(0.3, 0.5, 0.28, 10, tall),
      part('flame', boxPoints(0.5, 0.12, 0.5, 0, tall + 0.32, 0)),
    ],
  });
}

/** What spider webs and the things wrapped in them are made of: next to nothing, and it goes up like tinder. */
export const SILK = { toughness: 20, flammable: 4, density: 0.2, color: COLOR.SOFT };

/**
 * A spider web right across a passage: `across` = 'x' or 'z', the axis it
 * spans. The sheet is solid; only its threads are drawn (see World.js).
 */
export function web(world, x, z, across, height, width = 2) {
  const thick = 0.016;
  const sheet = across === 'z' ? boxPoints(thick, height, width, 0, height / 2, 0) : boxPoints(width, height, thick, 0, height / 2, 0);
  return world.addConvex({
    name: 'spider web', position: [x, 0, z], pieces: [sheet], ...SILK, anchored: false,
    web: { hub: [0, height * 0.48, 0], u: across === 'z' ? [0, 0, 1] : [1, 0, 0], v: [0, 1, 0], spokes: 16, ring: 0.17, seed: (x * 3.1 + z * 7.7) % 50 },
  });
}

const GLYPH_COLOR = { '#': COLOR.WATER, '~': COLOR.OIL, '^': COLOR.FIRE };

/** A glyph hanging in the air; walk into it to learn it. */
export function pickup(world, glyph, pos) {
  let t = 0;
  return world.addGhost({
    name: `the glyph ${glyph}`,
    glyph,
    size: 0.32,
    color: GLYPH_COLOR[glyph] ?? COLOR.INK,
    position: pos,
    update(ent, dt, w) {
      t += dt;
      ent.group.rotation.y = t * 1.5;
      ent.group.position.y = pos[1] + Math.sin(t * 2) * 0.12;
      const p = w.game.player.position;
      if (Math.hypot(p.x - pos[0], p.z - pos[2]) < 1.1 && Math.abs(p.y - pos[1]) < 1.8) {
        if (!w.game.glyphs.has(glyph)) w.game.learn(glyph);
        w.dead.push(ent);
      }
    },
  });
}
