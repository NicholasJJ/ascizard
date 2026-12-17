// A beach at sundown, looking out to sea: the test piece for how the ocean
// between the islands should look (see world/sea.js, which draws it).
//
//   ?scene=beach        &sun=az,up to move the sun (degrees: east of north, and over the horizon)
//                      &from=x,z,yaw,pitch
//                      &via=ship: come in by sea, aboard your ship (level/aboard.js)
//
// North (-z) is out to sea. The shore curves away to the west, round a bay, to a
// headland with a castle on it; a lighthouse stands on the last of the rocks.
// The keeper's jetty runs out from the beach, and your ship lies at the end of it.
import { FLAG } from '../world/World.js';
import { boxPoints, rockPoints, ellipsoidPoints, fbm, smoothstep, mulberry32 } from '../world/shapes.js';
import { addSea } from '../world/sea.js';
import { CLEAN, SAIL, farOff, fleet, inkLight, paddling, sunAt, yawQuat } from './coast.js';
import { CASTLE, LIGHTHOUSE } from './landmarks.js';
import { CHART, travelled } from './voyage.js';
import { atJetty, berth } from './aboard.js';
import { WOOD, STONE } from './props.js';
import { COLOR } from '../config.js';
import { barrel, bird, cloud } from './models.js';
import { fishingBoat, rowingBoat, lighthouse, cottage, castle, palm, chest, tussock } from './seaside.js';

const SIZE = 640, SEGMENTS = 256;
const HEAD = { x: -84, z: -124 }, LIGHT = { x: -22, z: -92 };
const JETTY = { x: 14, z0: -5.5, z1: -26, w: 2.6, top: 0.55 }; // runs out to sea (north), its planks this high
const RAD = Math.PI / 180;

/** How far north the waterline is at each x. */
const shore = (x) => -11 + 0.0012 * x * x * (x > 0 ? 1 : 0) - 190 * smoothstep(-45, -150, x) + Math.sin(x * 0.11) * 1.8 + Math.sin(x * 0.31 + 1) * 0.7;

function height(x, z) {
  const s = z - shore(x); // metres inland
  // the sea bed; the beach; and the dune behind it that you look out from
  let h = s < 0 ? Math.max(-7, s * 0.11) : 0.085 * Math.min(s, 17) + 5.6 * smoothstep(15, 26, s) + 5 * smoothstep(40, 110, s);
  h += (fbm(x * 0.12, z * 0.12) - 0.5) * 0.8 * smoothstep(3, 14, s);
  // the headland: cliffs straight up out of the water
  const lump = (c, rx, rz, top, steep) => {
    const d = Math.hypot((x - c.x) / rx, (z - c.z) / rz) + (fbm(x * 0.045 + 9, z * 0.045) - 0.5) * 0.42;
    return (top + (fbm(x * 0.03, z * 0.03 + 5) - 0.5) * 5) * (1 - smoothstep(1 - steep, 1, d));
  };
  h = Math.max(h, lump(HEAD, 52, 34, 19, 0.2) - 3, lump(LIGHT, 13, 10, 9, 0.45) - 2.5, lump({ x: -42, z: -106 }, 22, 10, 7, 0.4) - 3);
  return h;
}

export function buildBeach(world, game) {
  const rng = mulberry32(8);
  const rand = (a, b) => a + rng() * (b - a);
  const terrain = world.addTerrain({ name: 'the shore', size: SIZE, segments: SEGMENTS, height, surface: () => 2 });
  const H = (x, z) => terrain.heightAt(x, z);
  const q = new URLSearchParams(location.search);
  const [az, up] = (q.get('sun') ?? '9.5,13').split(',').map(Number);
  const sea = addSea(world, { level: 0, sun: sunAt(az, up), terrain, size: SIZE });

  inkLight(game, sea);

  // ---- along the coast ---------------------------------------------------------------------
  const far = (name, x, z, pieces, o = {}) => world.addConvex({ name, position: [x, o.y ?? H(x, z) - 0.4, z], pieces, flags: CLEAN, ...STONE, anchored: false, ...o });
  for (const part of castle()) far('the castle', HEAD.x + 4, HEAD.z + 2, part, { y: 15.2, rotation: yawQuat(0.5) });
  const light = lighthouse();
  far('the lighthouse', LIGHT.x, LIGHT.z, light.tower, { y: 5.6 });
  far('the lighthouse', LIGHT.x, LIGHT.z, light.bands, { y: 5.6, flags: FLAG.FLAT, fill: '#', color: COLOR.DANGER });
  far('the lighthouse', LIGHT.x, LIGHT.z, light.top, { y: 5.6 });
  far('the keeper\'s cottage', LIGHT.x - 10, LIGHT.z - 3, cottage(), { y: 4.2, rotation: yawQuat(0.3) });
  // from far out, little drawings (landmarks.js)
  const named = (n) => [...world.entities.values()].filter((e) => n.includes(e.name));
  farOff(world, 'the castle', named(['the castle']), CASTLE, { above: 0 });
  farOff(world, 'the lighthouse', named(['the lighthouse', 'the keeper\'s cottage']), LIGHTHOUSE, { above: 0 });
  for (const [x, z, s] of [[-8, -90, 2], [-5, -93, 1.1], [30, -17, 1.2], [35, -20, 2], [28, -22, 0.7]]) {
    far('rock', x, z, [rockPoints(rng, s * 1.5, s * 1.3, s * 1.2, 14)], { y: -0.6 });
  }

  // ---- afloat --------------------------------------------------------------------------------
  const afloat = fleet(world, sea);
  const boat = fishingBoat();
  afloat('a fishing boat', -34, -40, -1.25, [[boat.hull, {}], [boat.sails, SAIL]], { roll: 0.08, scale: 0.5 });
  afloat('a fishing boat', 8, -190, 1.5, [[boat.hull.concat(boat.sails), { icons: [['/|']], iconCull: 0.2 }]], { roll: 0.08, scale: 0.5 });

  // ---- the jetty, and your ship at the end of it ----------------------------------------------
  const J = JETTY, len = J.z0 - J.z1;
  world.addConvex({ name: 'the jetty', position: [J.x, J.top - 0.12, (J.z0 + J.z1) / 2], pieces: [boxPoints(J.w, 0.24, len, 0, 0, 0)], ...WOOD, flags: CLEAN, hatch: '=', sliceable: false, backdrop: true });
  const posts = [];
  for (let z = J.z0 - 2; z >= J.z1 - 0.2; z -= 4) for (const x of [-1, 1]) posts.push(boxPoints(0.24, 6, 0.24, x * (J.w / 2 - 0.1), -3, z - (J.z0 + J.z1) / 2));
  world.addConvex({ name: 'jetty post', position: [J.x, J.top - 0.24, (J.z0 + J.z1) / 2], pieces: posts, ...WOOD, flags: CLEAN });
  const moor = berth(world, game, { sea, berth: atJetty({ x: J.x, z: J.z1 }, [0, -1], J.top), here: CHART.find((c) => c.id === 'quiet-shore'), arrive: 'She comes alongside the keeper\'s jetty, and the plank goes down. Nobody comes to take a rope.' });

  // ---- on the sand ------------------------------------------------------------------------------
  const stand = (name, x, z, pieces, o = {}) => world.addConvex({ name, position: [x, H(x, z) + (o.lift ?? -0.05), z], pieces, ...o });
  const row = rowingBoat(), hoard = chest();
  for (const part of [...row.sides, row.floor, row.fittings]) stand('rowing boat', -6, 0.6, part, { ...WOOD, flags: CLEAN, rotation: yawQuat(1.82) });
  for (const [part, o] of [[hoard.box, {}], [hoard.lid, {}], [hoard.gold, { flags: FLAG.FLAT | FLAG.EDGELESS | FLAG.GLYPH, fill: '$', color: COLOR.SUN }]]) stand('chest', 5, 1.4, part, { ...WOOD, flags: CLEAN, rotation: yawQuat(-0.5), ...o });
  stand('palm', 19, 6, palm(rng, 9, -1.6), { ...WOOD, fine: true });
  stand('palm', -25, 4, palm(rng, 8, 2), { ...WOOD, fine: true });
  stand('barrel', 7.6, 0.4, barrel(), { ...WOOD, flags: CLEAN, type: 'dynamic', lift: 0.03 });
  // long grass along the top of the dune, right under your nose
  for (const [x, z, tall] of [[-1.75, 11.5, 0.75], [-2.2, 11.2, 0.9], [-1.2, 11.7, 0.4], [1.95, 11.6, 0.9], [2.35, 11.4, 1.1], [1.5, 11.8, 0.55], [2.7, 11, 1.2], [-9, 10, 1.1], [9.5, 10.5, 1.2], [6.5, 9.6, 0.9], [-6, 9.4, 0.8]]) stand('long grass', x, z, tussock(rng, 14, tall), { ...WOOD, flammable: 3, toughness: 1, flags: FLAG.FLAT, fine: true, color: COLOR.SOFT });
  // somebody has walked down to the boat
  for (let i = 0; i < 12; i++) { const f = i / 11, x = -0.4 - 4.2 * f ** 1.3 + (i % 2 ? 0.16 : -0.16), z = 8.6 - 7.6 * f; stand('footprint', x, z, [ellipsoidPoints(0.12, 0.02, 0.22)], { flags: FLAG.FLAT, lift: 0.01, color: COLOR.DIM, sliceable: false, backdrop: true, noShadow: true, rotation: yawQuat(0.4 * f), fine: true }); }
  for (const [x, z, s] of [[-14, -8, 0.8], [-12.6, -9.2, 0.45], [10, -7.5, 0.6], [2.2, -7.5, 0.25]]) stand('rock', x, z, [rockPoints(rng, s, s * 0.7, s * 0.9)], { ...STONE, flags: CLEAN });

  // ---- in the air ---------------------------------------------------------------------------------
  for (const [x, y, z, s] of [[-58, 172, -500, 1.15], [-250, 150, -500, 0.9], [330, 60, -540, 1.1], [150, 205, -480, 0.8]]) {
    world.addConvex({
      name: 'cloud', position: [x, y, z], pieces: cloud(rng).map((p) => p.map((v) => v.set(v.x * s, Math.max(v.y, 0) * s, v.z * s))), anchored: false, flags: FLAG.FLAT, noShadow: true, color: COLOR.SOFT,
    });
  }
  for (let i = 0; i < 5; i++) {
    const r = rand(7, 14), h = rand(16, 22), a0 = rand(0, 6.28), w = rand(0.25, 0.45);
    let t = 0;
    world.addConvex({
      name: 'gull', position: [LIGHT.x, 30, LIGHT.z], pieces: bird(), anchored: false, fine: true, noShadow: true, icons: [['\\v/'], ['v']], iconCull: 0.1,
      update(ent, dt, wd) {
        t += dt;
        const a = a0 + t * w;
        ent.body.setTranslation({ x: -12 + i * 5 + Math.cos(a) * r, y: h - 8 + Math.sin(t * 0.9 + i) * 0.8, z: -38 + Math.sin(a) * r }, false);
        ent.body.setRotation(yawQuat(-a), false);
        wd._syncOne(ent);
      },
    });
  }

  // you can paddle, but not walk off along the bottom (standing on something, the jetty or the ship, you aren't paddling)
  terrain.update = paddling(game, (x, z, y) => (y > 0.3 ? -1 : -H(x, z)));

  if (moor.start) return { start: moor.start, yaw: moor.yaw, pitch: moor.pitch, intro: 'Land ahead: a low shore, and a lighthouse.' };
  // &from=x,z,yaw,pitch (degrees) to look from somewhere else
  const [fx, fz, yaw, pitch] = (q.get('from') ?? '0,14,0,-5.7').split(',').map(Number);
  return {
    start: { x: fx, y: Math.max(0.1, H(fx, fz)) + 0.05, z: fz }, yaw: (yaw ?? 0) * RAD, pitch: (pitch ?? 0) * RAD,
    intro: travelled() ? 'The quiet shore.' : 'A beach, at the end of the day.',
  };
}
