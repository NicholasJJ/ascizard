// The kobold town, on the crag's island: a square with a well, houses round it,
// and the kobolds who live in them. Not the kobolds of the fort: these were here
// first (their grandmothers built the fort), and they would like it back.
// They know the way in, more or less (dialogue/kobold-*.txt).
//
// Old Grisk, whose house is on the north side of the square, has rats. Down the
// steps by her door is her cellar: a store, an old cistern hall, and through a
// hole gnawed in its wall the den of the rat king (combat/ratking.js). Clear it,
// and she sells you a sharper delete (page/abilities.js: it is fed with bar in
// the cave, as every upgrade is).
//
// The cellar is under the ground. The ground is a heightfield, so it is dug out
// of it (height()), and a paved yard is laid over the top, flush with the
// ground: Grisk's yard, with a low wall round it. North is -z, as in crag.js.
import { boxPoints, gablePoints, prismPoints, ellipsoidPoints, offsetPoints as at, smoothstep } from '../world/shapes.js';
import { FLAG } from '../world/World.js';
import * as model from './models.js';
import { WOOD, STONE, candelabra } from './props.js';
import { KOBOLD, RAT, spawn } from '../combat/creatures.js';
import { ratKing } from '../combat/ratking.js';
import { COLOR } from '../config.js';

export const TOWN = { x: 96, z: 58, r: 20, y: 5.2 }; // (on the lowland south-east of the crag, clear of the spur the fort's road climbs)
const TY = TOWN.y, CF = TY - 3.4, CC = TY - 0.3; // the ground, the cellar's floor, the underside of the yard over it
/** The cellar: all of it, inside these. The rooms are in ROOMS. */
const CELLAR = { x0: 84, x1: 113.5, z0: 11.5, z1: 38.5 };
const ROOMS = {
  store: { x0: 88, x1: 100, z0: 26, z1: 38 },
  hall: { x0: 84, x1: 102, z0: 14, z1: 23 },
  den: { x0: 103, x1: 113, z0: 12, z1: 22 },
};
const STAIR = { x0: 88, x1: 89.8, z0: 30, z1: 38 }; // down from the yard into the store, along its west wall
const YARD = { x0: CELLAR.x0 - 6, x1: CELLAR.x1 + 6, z0: CELLAR.z0 - 6, z1: CELLAR.z1 + 6 }; // (over the cellar, and the slope of the hole it is dug in)
const KING = { x: 108.5, z: 17 };
/** The lane in: off the path up from the jetty, east across the meadow behind the beach. */
export const LANE = [[-22, 96], [20, 86], [55, 74], [80, 64], [88, 61]];

const ICON = {
  house: [['  ____  ', ' /    \\ ', '/______\\', '|_[]_n_|'], [' __ ', '/__\\', '|__|'], ['/\\', '[]'], ['n']],
  well: [[' _ ', '(_)'], ['u']],
  stall: [['.--.', '|  |'], ['m']],
  hen: [['hen']],
  barrel: [['()']],
  crate: [['[]']],
};

const ramp = (a, b, x) => Math.max(0, Math.min(1, (x - a) / (b - a)));
/** How far (x, z) is outside a rectangle (0 inside it). */
const outside = (r, x, z) => Math.hypot(Math.max(0, r.x0 - x, x - r.x1), Math.max(0, r.z0 - z, z - r.z1));
const lerp = (a, b, k) => a + (b - a) * k;

/** The ground with the town in it: level round the square and the yard, and the cellar dug out under the yard. */
export function townHeight(x, z, h) {
  const flat = Math.max(1 - smoothstep(TOWN.r, TOWN.r + 12, Math.hypot(x - TOWN.x, z - TOWN.z)), 1 - smoothstep(0, 10, outside(YARD, x, z)));
  h = lerp(h, TY, flat);
  // (flat a grid square and more past the cellar's walls, so the slope of the hole is all under the yard)
  const dig = 1 - ramp(3, 5.5, outside(CELLAR, x, z));
  return lerp(h, CF, dig);
}

/** Bare earth, not grass: the square, the lane, and the cellar's floor. */
export function townSurface(x, z) {
  if (Math.hypot(x - TOWN.x, z - TOWN.z) < 9) return 1;
  if (outside(CELLAR, x, z) < 4) return 1;
  return null;
}

/** Keep the trees off: the town, the yard, and the lane. */
export const TOWN_CLEAR = [{ x: TOWN.x, z: TOWN.z, r: TOWN.r + 8 }, { x: (YARD.x0 + YARD.x1) / 2, z: (YARD.z0 + YARD.z1) / 2, r: 27 }];

/** Is this eye down in the cellar? (No daylight down there.) */
export const inCellar = (eye) => eye.y < TY - 0.2 && outside(CELLAR, eye.x, eye.z) < 0.5;

/** A kobold who lives here: as the fort's, without the spear. */
export function townKobold(world, name, talk, x, z, yaw, y, o = {}) {
  const pieces = KOBOLD.model().filter((pts) => pts.part !== 'spear');
  if (o.stick) pieces.push(boxPoints(0.05, 1.4, 0.05, 0.3, 0.7, 0.3));
  if (o.shawl) pieces.push(at(ellipsoidPoints(0.2, 0.12, 0.17), 0, 1.24, 0.05));
  if (o.apron) pieces.push(boxPoints(0.28, 0.45, 0.04, 0, 0.98, 0.17));
  return world.addConvex({
    name, talk, type: 'dynamic', upright: true, fine: true, pieces, icons: KOBOLD.icons, iconCull: 0.2,
    position: [x, y + 0.03, z], rotation: { x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) }, friction: 0.6,
  });
}

/**
 * Build it. kit: the crag's own helpers { H, rng, make, stone, wood, P, holed, slab, flight }.
 * Returns { update(dt), inCellar, king }.
 */
export function buildTown(world, game, kit) {
  const { H, rng, stone, wood, P, holed, slab, flight } = kit;
  const rand = (a, b) => a + rng() * (b - a);
  const yawQ = (a) => ({ x: 0, y: Math.sin(a / 2), z: 0, w: Math.cos(a / 2) });
  const loose = (name, x, z, pieces, icons, extra = {}) => world.addConvex({ name, type: 'dynamic', position: [x, (extra.y ?? H(x, z)) + 0.02, z], pieces, icons, iconCull: 0.2, fine: true, ...WOOD, ...extra });

  // ---- the houses round the square ----
  const house = (x, z, yaw, w = rand(4.5, 6), d = rand(5, 6.5), y = H(x, z)) => {
    const hh = rand(2.6, 3.4), rh = rand(2.2, 3);
    return world.addConvex({
      name: 'a kobold house', position: [x, y, z], rotation: yawQ(yaw), ...WOOD, toughness: 12, hatch: '=',
      pieces: [boxPoints(w, hh + 0.5, d, 0, hh / 2 - 0.25, 0), gablePoints(w, d, rh, hh), boxPoints(0.6, rh * 0.5 + 1.1, 0.6, w * 0.22, hh + rh * 0.75 + 0.3, d * 0.2)],
      icons: ICON.house,
    });
  };
  const deg = Math.PI / 180;
  for (const a of [2, 40, 80, 120, 200, 335]) {
    const ang = (a + rand(-5, 5)) * deg, r = rand(13.5, 15);
    house(TOWN.x + Math.cos(ang) * r, TOWN.z + Math.sin(ang) * r, Math.PI / 2 - ang + Math.PI + rand(-0.15, 0.15)); // (facing in)
  }
  // the square: a well, a stall or two, the things kobolds leave about
  const W = { x: TOWN.x, y: TY, z: TOWN.z };
  stone('the well', [
    prismPoints(1.1, 1.1, 1.2, 10, -0.3).map((p) => p.add(W)),
    P(W.x - 1, W.x - 0.85, TY, TY + 2.2, W.z - 0.08, W.z + 0.08), P(W.x + 0.85, W.x + 1, TY, TY + 2.2, W.z - 0.08, W.z + 0.08),
    gablePoints(2.2, 1.2, 0.7, 2.2, 0.2).map((p) => p.add(W)),
  ], { icons: ICON.well, sliceable: false });
  for (const [dx, dz] of [[-6, 4], [6.5, 3.5]]) {
    const x = TOWN.x + dx, z = TOWN.z + dz;
    wood('a market stall', [P(x - 1.2, x + 1.2, TY, TY + 0.9, z - 0.55, z + 0.55), ...[[-1.15, -0.5], [1.15, -0.5], [-1.15, 0.5], [1.15, 0.5]].map(([px, pz]) => P(x + px - 0.06, x + px + 0.06, TY, TY + 2.2, z + pz - 0.06, z + pz + 0.06)), gablePoints(2.4, 1.1, 0.7, 2.2, 0.25).map((p) => p.add({ x, y: TY, z }))], { icons: ICON.stall });
  }
  for (const [dx, dz] of [[-7.6, 5.2], [-7.4, 6.1], [7.8, 5], [3, -6.5]]) loose('barrel', TOWN.x + dx, TOWN.z + dz, model.barrel(), ICON.barrel);
  for (const [dx, dz] of [[5.2, 6.2], [5.8, 6.6], [-3.5, -6.8]]) loose('crate', TOWN.x + dx, TOWN.z + dz, [boxPoints(0.6, 0.6, 0.6, 0, 0.3, 0)], ICON.crate);
  for (const [dx, dz, yaw] of [[-3, 9, 0.4], [-2.3, 9.8, 2], [-3.8, 10.2, -1]]) loose('hen', TOWN.x + dx, TOWN.z + dz, model.hen(), ICON.hen, { rotation: yawQ(yaw), upright: true, flammable: 1, toughness: 4 });
  loose('a handcart', TOWN.x + 9, TOWN.z - 4, model.cart(), null, { rotation: yawQ(1.2) });

  // ---- Grisk's yard, over the cellar: paved, with a low wall round it and a gate onto the square ----
  const Y = YARD;
  stone("Grisk's yard", slab(Y.x0, Y.x1, Y.z0, Y.z1, CC, TY + 0.05, [STAIR]), { sliceable: false });
  const wallH = TY + 0.95, gate = [90.5, 96.5];
  stone("Grisk's yard wall", [
    P(Y.x0, gate[0], TY, wallH, Y.z1 - 0.5, Y.z1), P(gate[1], Y.x1, TY, wallH, Y.z1 - 0.5, Y.z1),
    P(Y.x0, Y.x1, TY, wallH, Y.z0, Y.z0 + 0.5), P(Y.x0, Y.x0 + 0.5, TY, wallH, Y.z0, Y.z1), P(Y.x1 - 0.5, Y.x1, TY, wallH, Y.z0, Y.z1),
    // and round the top of her cellar steps
    P(STAIR.x0 - 0.3, STAIR.x0, TY, wallH, STAIR.z0 - 0.3, STAIR.z1), P(STAIR.x1, STAIR.x1 + 0.3, TY, wallH, STAIR.z0 - 0.3, STAIR.z1), P(STAIR.x0 - 0.3, STAIR.x1 + 0.3, TY, wallH, STAIR.z0 - 0.3, STAIR.z0),
  ], { sliceable: false, hatch: ':' });
  house(105, 38, Math.PI, 6, 6, TY + 0.05); // her house
  wood('a woodpile', Array.from({ length: 6 }, (_, i) => P(110, 113, TY + 0.05 + Math.floor(i / 3) * 0.4, TY + 0.4 + Math.floor(i / 3) * 0.4, 32 + (i % 3) * 0.45, 32.38 + (i % 3) * 0.45)));
  wood('a cellar door', [P(STAIR.x0 - 0.9, STAIR.x0 - 0.35, TY + 0.05, TY + 1.9, STAIR.z1 - 1.8, STAIR.z1 - 0.1)]); // (thrown open, leant against the wall)

  // ---- the cellar ----
  const wall = (along, a0, a1, c0, c1, holes = []) => stone('a cellar wall', holed(along, a0, a1, c0, c1, CF - 0.3, CC, holes.map(([h0, h1, top = CC]) => ({ a0: h0, a1: h1, y0: CF - 0.5, y1: top }))), { sliceable: false, hatch: ':' });
  const S = ROOMS.store, B = ROOMS.hall, D = ROOMS.den, T = 0.5;
  // the store: the steps come down along its west wall; a way through to the hall in the north wall
  wall('x', S.x0 - T, S.x1 + T, S.z1, S.z1 + T);
  wall('x', S.x0 - T, S.x1 + T, S.z0 - T, S.z0, [[93, 95]]);
  wall('z', S.z0, S.z1, S.x0 - T, S.x0);
  wall('z', S.z0, S.z1, S.x1, S.x1 + T);
  stone('steps', flight('z', STAIR.z0, STAIR.z1, STAIR.x0, STAIR.x1, CF, TY + 0.05, CF - 0.1), { sliceable: false });
  // the passage, and the hall
  wall('z', B.z1 + T, S.z0 - T, 92.5, 93); wall('z', B.z1 + T, S.z0 - T, 95, 95.5);
  wall('x', B.x0 - T, B.x1, B.z1, B.z1 + T, [[93, 95]]);
  wall('x', B.x0 - T, B.x1, B.z0 - T, B.z0);
  wall('z', B.z0 - T, B.z1 + T, B.x0 - T, B.x0);
  // between the hall and the den: the hole the rats have gnawed, low
  wall('z', D.z0 - T, Math.max(B.z1, D.z1) + T, B.x1, D.x0, [[16.4, 18.4, CF + 1.9]]);
  wall('x', D.x0, D.x1 + T, D.z0 - T, D.z0);
  wall('x', D.x0, D.x1 + T, D.z1, D.z1 + T);
  wall('z', D.z0 - T, D.z1 + T, D.x1, D.x1 + T);
  for (const x of [89.5, 96.5]) stone('a pillar', [P(x - 0.35, x + 0.35, CF - 0.2, CC, 18.1, 18.8)], { sliceable: false, hatch: ':' });
  // what is kept down here (and what the rats have been at)
  for (const [x, z] of [[99.2, 37], [99.2, 36], [98.2, 37.1], [99.3, 34.6], [91, 26.8]]) loose('barrel', x, z, model.barrel(), ICON.barrel, { y: CF });
  for (const [x, z, y] of [[94, 36.8, 0], [95, 37.1, 0], [94.5, 37, 0.6], [85, 15, 0], [85.2, 16.1, 0], [101, 22, 0]]) loose('crate', x, z, [boxPoints(0.6, 0.6, 0.6, 0, 0.3, 0)], ICON.crate, { y: CF + y });
  for (const [x, z] of [[97, 28], [86.5, 22]]) wood('a shelf', [P(x - 1, x + 1, CF, CF + 1.6, z - 0.2, z + 0.2), ...[0.5, 1.05].map((h) => P(x - 1, x + 1, CF + h, CF + h + 0.05, z - 0.25, z + 0.25))]);
  // gnawed bones and what not in the den
  for (let i = 0; i < 14; i++) {
    const a = rand(0, 6.3), r = rand(2.2, 4.4);
    world.addConvex({ name: 'a gnawed bone', type: 'dynamic', position: [KING.x + Math.cos(a) * r, CF + 0.05, KING.z + Math.sin(a) * r], rotation: yawQ(rand(0, 6.3)), pieces: [boxPoints(0.05, 0.05, rand(0.2, 0.45))], fine: true, color: COLOR.SOFT, flags: FLAG.FLAT, toughness: 4 });
  }
  candelabra(world, 93, CC, 18.4, 1.2);
  candelabra(world, KING.x, CC, KING.z, 1.1);

  // the rats: a few about the store, more in the hall, and the king
  const rats = [];
  for (const [x, z, yaw, asleep] of [[94, 32, 1, false], [98, 29, -2, true], [91.5, 35, 3, false]]) rats.push(spawn(world, RAT, x, z, yaw, CF, { asleep }));
  for (const [x, z, yaw, asleep] of [[88, 21, 0.4, false], [93, 16, 2.2, false], [99, 20, -1.4, true], [86, 15.5, 1, true], [97.5, 15.5, 3, false]]) rats.push(spawn(world, RAT, x, z, yaw, CF, { asleep }));
  rats.push(spawn(world, RAT, 98, 17.5, 1.5, CF, { route: [[98, 17.5], [90, 17.5], [90, 21], [98, 21]].map(([x, z]) => ({ x, y: CF, z })) }));
  const king = ratKing(world, game, { x: KING.x, z: KING.z, floor: CF, yaw: -Math.PI / 2 });

  // ---- the townsfolk ----
  townKobold(world, 'the elder', 'kobold-elder', TOWN.x - 1.8, TOWN.z + 1.5, 2.4, TY, { stick: true, shawl: true });
  townKobold(world, 'the hunter', 'kobold-hunter', TOWN.x - 9.5, TOWN.z - 1.8, -1.9, TY);
  const grisk = townKobold(world, 'old Grisk', 'grisk', 92, 41.6, 0.3, TY + 0.05, { shawl: true, apron: true });
  // she sells the sharp delete, once her cellar is clear: a topic of hers with "> sell: sharp" and "> price: N" (dialogue/grisk.txt)
  grisk.respond = (topic, lines, said) => {
    const home = game.home, id = topic.meta?.sell, cost = Number(topic.meta?.price ?? 0);
    const fill = (list) => list.map((l) => l.replace(/\{(\w+)\}/g, (all, k) => ({ cost, foo: home?.econ.foo ?? 0, short: cost - (home?.econ.foo ?? 0) })[k] ?? all));
    if (!id) return fill(lines);
    if (home?.won(id)) return fill([topic.meta.gone ?? 'You have it already.']);
    if (/\b(how much|price|cost)\b/i.test(said)) return fill([topic.meta.quote ?? '{cost} foo.']);
    if (!home || !home.econ.spend(cost)) return fill([topic.meta.else ?? '{cost} foo. You have {foo}.']);
    home.award(id);
    game.say('Sharp delete: there is a new chamber in the cave, top right, with bar in it. While its bar reaches a sink, erasing costs a third less.', 10);
    return fill(lines);
  };
  for (const [x, z, yaw] of [[TOWN.x + 5.5, TOWN.z + 2.2, -1.2], [TOWN.x + 2, TOWN.z + 8.5, 3.1], [TOWN.x - 5, TOWN.z + 5.6, 0.6]]) townKobold(world, 'a kobold', 'kobold', x, z, yaw, TY, { apron: rng() < 0.5 });
  wood('a signpost', [P(LANE[1][0] - 0.07, LANE[1][0] + 0.07, H(...LANE[1]), H(...LANE[1]) + 2.1, LANE[1][1] - 2.2, LANE[1][1] - 2.06), P(LANE[1][0] - 0.5, LANE[1][0] + 0.9, H(...LANE[1]) + 1.7, H(...LANE[1]) + 2, LANE[1][1] - 2.17, LANE[1][1] - 2.09)]);

  // ---- as it goes ----
  const said = new Set();
  const once = (key, when, text, secs = 7) => { if (!said.has(key) && when) { said.add(key); game.say(text, secs); } };
  let cleared = game.flags.has('rats-cleared');
  return {
    king,
    update() {
      const me = game.player.position;
      once('town', Math.hypot(me.x - TOWN.x, me.z - TOWN.z) < TOWN.r && me.y > TY - 1, 'A town. Kobolds, looking up from their doorways at you: smaller ones than at the fort, and none of them armed. Nobody runs.', 8);
      once('steps', outside(STAIR, me.x, me.z) < 2.5 && me.y > TY - 0.5, 'Steps down into a cellar. From somewhere under the yard: squeaking. A great deal of squeaking.', 7);
      once('den', outside(ROOMS.den, me.x, me.z) < 0.5 && me.y < TY - 1, 'A den, floored with gnawed bones. In the middle of it, a knot of rats grown together by their tails, wearing a crown. Every one of them turns to look at you.', 9);
      if (!cleared && king.dead() && !rats.some((r) => !r.creature.dead && !r.removed) && !king.rats().length) {
        cleared = true;
        game.flags.add('rats-cleared');
        game.home?.save();
        game.say('The cellar is quiet. Not a squeak. Old Grisk will want to hear about it.', 7);
      }
    },
  };
}
