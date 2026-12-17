// The country outside: a rough first pass, to be filled in later.
//
// The starter dungeon is inside a mountain on the south edge of it, and its
// cave mouth opens onto a ledge at (MOUTH_X, 0, 0) looking north, so the first thing
// the player sees of the world is most of it: the long slope down to a bay with
// a ship in it, a village, a castle on its hill, and out on the water an island that
// is all one mountain: the dragon's, and where the peddler's treasure is buried
// (the map of it is page/MapScreen.js, drawn from the numbers in this file).
import * as THREE from 'three';
import { FLAG } from '../world/World.js';
import { boxPoints, prismPoints, gablePoints, rockPoints, fbm, smoothstep, mulberry32 } from '../world/shapes.js';
import * as model from './models.js';
import { addSea } from '../world/sea.js';
import { CLEAN, yawQuat, brigParts, fleet, sunAt } from './coast.js';
import { rowingBoat } from './seaside.js';
import { CASTLE } from './landmarks.js';
import { COLOR } from '../config.js';

const SIZE = 1400, SEGMENTS = 280; // squares of 5 m: the cave mouth below is laid out on that grid
/**
 * Where the cave mouth is, east-west. Everything else here is placed relative
 * to it. (Not zero, because the world's origin is the cell the game starts in:
 * see escape.js. It has to be a multiple of 5.)
 */
export const MOUTH_X = 20;
export const VALLEY = -110; // how far below the cave mouth the valley floor is
export const PLACES = {
  lair: { x: MOUTH_X + 170, z: -560 }, // the dragon's mountain: an island in the sea the lake opens into
  village: { x: MOUTH_X - 110, z: -430 },
  castle: { x: MOUTH_X - 250, z: -350 },
  lake: { x: MOUTH_X + 60, z: -350 },
  forest: { x: MOUTH_X + 280, z: -420 },
};
/** The island the lair stands on is this far across at the waterline, and the sea round it reaches this far out. */
export const ISLAND_R = 130, SEA_R = 245;
export const LAKE_R = 112, FOREST_R = 150;
/** Height of the sea's surface. It is in everywhere the land is lower than this. */
export const WATER = VALLEY - 6;
export const wet = (x, z) => height(x, z) < WATER;
/** The ship lies here (from the shore: against the open sky, with the sun behind her), and this is the boat on the shore that would get you to her. */
export const SHIP = { x: MOUTH_X + 14, z: -342 }, ASHORE = { x: MOUTH_X + 22, z: -266 };
/** The cliff over the cave mouth rises this much in its first 5 m. The dungeon's rock is cut to match. */
export const CLIFF = 30;

const ICON = {
  pine: [[' ^ ', '/^\\', '/^\\', ' | '], ['^', '^', '|'], ['^', '|'], ['^']],
  house: [['  ____  ', ' /    \\ ', '/______\\', '|_[]_n_|'], [' __ ', '/__\\', '|__|'], ['/\\', '[]'], ['n']],
  chapel: [['   +   ', '   A   ', '  /_\\  ', ' _|_|__', '/      \\', '|_n__[]|'], [' + ', ' A ', '/_\\', '|_|'], ['+', 'A'], ['t']],
  castle: CASTLE,
  cloud: [['    .--.     ', ' .-(    ).-. ', '(___.__)____)'], [' .--. ', '(____)'], ['~~']],
  dragon: [['\\\\_/^\\_//', '    V~~   '], ['~^v^~'], ['w']],
};

const near = (x, z, p) => Math.hypot(x - p.x, z - p.z);

/** Height of the land. z < 0 is the country; z > 0 is the mountain the dungeon is in. */
export function height(x, z) {
  if (z >= 0) {
    // the cliff over the cave mouth, then the mountain's back
    const back = smoothstep(5, 170, z);
    return CLIFF * Math.min(1, z / 5) + 75 * back + (fbm(x * 0.012, z * 0.012) - 0.5) * 44 * smoothstep(8, 70, z);
  }
  // a ledge along the foot of the cliff, then one long slope down to the valley
  // (steepest at the top, easing out: from the lip of the ledge nothing is hidden behind the slope's own shoulder)
  const down = 1 - (1 - Math.min(1, Math.max(0, (-18 - z) / 272))) ** 1.6;
  let h = VALLEY * down;
  const sea = 1 - smoothstep(SEA_R - 45, SEA_R + 10, near(x, z, PLACES.lair)); // 1 out on the sea, 0 ashore
  h += (fbm(x * 0.006 + 3, z * 0.006) - 0.5) * 34 * smoothstep(-40, -150, z) * (1 - sea); // rolling ground, none near the ledge
  h -= 24 * sea; // the sea bed
  h += 300 * (1 - smoothstep(0, ISLAND_R + 14, near(x, z, PLACES.lair))) ** 1.3; // the dragon's mountain, straight up out of the water
  h += 20 * (1 - smoothstep(10, 70, near(x, z, PLACES.castle))); // the castle's hill
  h -= 12 * (1 - smoothstep(70, 125, near(x, z, PLACES.lake))); // the bay's hollow
  h += 10 * (1 - smoothstep(44, 90, near(x, z, PLACES.village))); // the village keeps its feet dry
  const gap = 1 - smoothstep(90, 190, Math.abs(x + 30)); // low country to the north, so that the ship has the sky behind her
  h += 150 * smoothstep(500, 690, Math.max(Math.abs(x), -z)) * (1 - sea) * (1 - gap * 0.93); // mountains round the rim (the sea runs out between them)
  return h;
}

export function buildOverworld(world) {
  const rng = mulberry32(21);
  const rand = (a, b) => a + rng() * (b - a);
  const terrain = world.addTerrain({
    name: 'the land',
    size: SIZE,
    segments: SEGMENTS,
    height,
    // the two squares of cliff the cave mouth comes out through
    hole: (x, z) => Math.abs(x - MOUTH_X) < 5 && z > 0 && z < 5,
  });
  const H = (x, z) => terrain.heightAt(x, z);
  const fixed = (name, x, z, pieces, icons, extra = {}) => world.addConvex({ name, position: [x, H(x, z) - 0.2, z], pieces, icons, flags: FLAG.TONE, noMirror: name === 'pine', ...extra });

  // ---- the sea, and the sun over it -------------------------------------------------------
  // None of it can be seen from in the mountain, so it sleeps until you come out (escape.js).
  const sea = addSea(world, { level: WATER, sun: sunAt(-13, 15), terrain, size: SIZE });
  sea.sleep(true);
  const dry = (x, z) => H(x, z) > WATER + 1.5;
  const afloat = fleet(world, sea, 5);
  afloat('a ship', SHIP.x, SHIP.z, 1.35, brigParts());
  const boat = rowingBoat();
  for (const part of [...boat.sides, boat.floor, boat.fittings]) world.addConvex({ name: 'rowing boat', position: [ASHORE.x, H(ASHORE.x, ASHORE.z) - 0.05, ASHORE.z], rotation: yawQuat(0.5), pieces: part, flags: CLEAN, toughness: 8, flammable: 1 });

  // ---- a village ----------------------------------------------------------------------
  const { village } = PLACES;
  for (let i = 0; i < 11; i++) {
    const a = (i / 11) * Math.PI * 2 + rand(-0.2, 0.2), r = i < 4 ? rand(12, 16) : rand(26, 40);
    const x = village.x + Math.cos(a) * r, z = village.z + Math.sin(a) * r * 0.8;
    const w = rand(5, 7.5), d = rand(6, 8.5), hh = rand(3.2, 4.4), rh = rand(2.4, 3.6);
    fixed('house', x, z, [boxPoints(w, hh + 0.5, d, 0, hh / 2, 0), gablePoints(w, d, rh, hh + 0.25)], ICON.house, { rotation: yawQuat(a + Math.PI / 2) });
  }
  fixed('chapel', village.x, village.z, [
    boxPoints(7, 6, 11, 0, 3, 0), gablePoints(7, 11, 4, 6),
    boxPoints(3.2, 13, 3.2, 0, 6.5, -6.5), prismPoints(2.6, 0, 6, 4, 13).map((p) => p.set(p.x, p.y, p.z - 6.5)),
  ], ICON.chapel);

  // ---- a castle on its hill -----------------------------------------------------------
  const { castle } = PLACES;
  const tower = (x, z) => [prismPoints(3.2, 3.2, 15, 10, 0).map((p) => p.set(p.x + x, p.y, p.z + z)), prismPoints(3.9, 0, 5, 10, 15).map((p) => p.set(p.x + x, p.y, p.z + z))];
  fixed('the castle', castle.x, castle.z, [
    boxPoints(34, 9, 2.4, 0, 4.5, 14), boxPoints(34, 9, 2.4, 0, 4.5, -14), boxPoints(2.4, 9, 28, 16, 4.5, 0), boxPoints(2.4, 9, 28, -16, 4.5, 0),
    boxPoints(12, 20, 12, 0, 10, 0), // the keep
    ...tower(16, 14), ...tower(-16, 14), ...tower(16, -14), ...tower(-16, -14),
  ], ICON.castle, { toughness: 25 });

  // ---- forest: a wood to the east, and stragglers on the slope -------------------------
  const pine = (x, z, s) => fixed('pine', x, z, [prismPoints(0.22 * s, 0.16 * s, 2.2 * s, 6, 0), prismPoints(1.4 * s, 0, 5 * s, 12, 1.9 * s)], ICON.pine);
  const { forest } = PLACES;
  for (let i = 0; i < 210; i++) {
    const a = rand(0, Math.PI * 2), r = Math.sqrt(rng()) * FOREST_R;
    const x = forest.x + Math.cos(a) * r * 1.2, z = forest.z + Math.sin(a) * r, size = rand(1.6, 2.6);
    if (dry(x, z)) pine(x, z, size);
  }
  for (let i = 0; i < 70; i++) {
    const x = MOUTH_X + rand(-420, 420), z = rand(-300, -40);
    if (Math.abs(x - MOUTH_X) < 26 && z > -70) continue; // keep the way down from the ledge clear
    const size = rand(1.4, 2.4);
    if (dry(x, z)) pine(x, z, size);
  }
  // something in the foreground: a few boulders and wind-bent pines about the ledge
  for (const [dx, z, s] of [[-9, -13, 1.1], [11, -15, 0.8], [-14, -6, 1.4], [15, -5, 1.0], [7, -19, 0.6], [-5, -21, 0.7]]) {
    fixed('boulder', MOUTH_X + dx, z, [rockPoints(rng, s, s * 0.7, s * 0.9)], null, { toughness: 25 });
  }
  pine(MOUTH_X - 17, -14, 1.2);
  pine(MOUTH_X + 19, -11, 1.5);
  pine(MOUTH_X + 13, -24, 1.3);

  // ---- sky ------------------------------------------------------------------------------
  for (let i = 0; i < 10; i++) {
    const wind = rand(2, 4);
    world.addConvex({
      name: 'cloud',
      position: [rand(-640, 640), rand(170, 260), rand(-680, -150)],
      pieces: model.cloud(rng),
      anchored: false,
      flags: FLAG.FLAT,
      icons: ICON.cloud,
      noShadow: true,
      update(ent, dt, w) {
        const t = ent.body.translation();
        ent.body.setTranslation({ x: t.x > 720 ? t.x - 1440 : t.x + wind * dt, y: t.y, z: t.z }, false);
        w._syncOne(ent);
      },
    });
  }
  return { terrain, H, sea };
}

/**
 * The dragon comes over the mountain from behind the player, low enough to
 * duck from, and beats away north to its island, where it stays, circling the
 * peak. Or (away) out to sea, low over the water and then climbing, until it is gone.
 */
export function dragonFlyover(world, game, { away = false } = {}) {
  const p = game.player.position;
  const { lair } = PLACES;
  const top = height(lair.x, lair.z);
  const path = new THREE.CatmullRomCurve3([
    new THREE.Vector3(p.x - 10, 60, p.z + 36), // over the mountain behind
    new THREE.Vector3(p.x - 3, CLIFF + 12, p.z + 10), // clearing the lip of the cliff over the cave mouth...
    new THREE.Vector3(p.x + 1, p.y + 12, p.z - 4), // ...and diving: right overhead
    ...(away ? [
      new THREE.Vector3(p.x + 14, p.y - 6, p.z - 90), // down the cove, over the ship's masts
      new THREE.Vector3(p.x + 40, p.y + 6, p.z - 330), // out over the sea
      new THREE.Vector3(p.x + 90, p.y + 150, p.z - 900), // and up, and away
    ] : [
      new THREE.Vector3(p.x + 22, p.y + 4, p.z - 90), // out over the slope
      new THREE.Vector3(p.x + (lair.x - p.x) * 0.55, -20, lair.z * 0.5),
      new THREE.Vector3(lair.x - 50, top + 20, lair.z + 45), // up to the peak
    ]),
  ]);
  const at = [0, 1.1, 2, 5.3, 11.8, 19.3]; // seconds at each of those
  let t = 0, circle = 0;
  const pos = new THREE.Vector3(), ahead = new THREE.Vector3();
  const along = (time) => {
    let i = 0;
    while (i < at.length - 2 && time > at[i + 1]) i++;
    const u = Math.min(1, (time - at[i]) / (at[i + 1] - at[i]));
    return (i + u) / (at.length - 1);
  };
  game.say('A shadow slides over the ledge from behind you.', 3);
  let told = false;
  const ent = world.addConvex({
    name: 'the dragon',
    position: path.getPoint(0),
    pieces: model.dragon(),
    anchored: false,
    toughness: 4000,
    icons: ICON.dragon,
    iconCull: 0.03,
    noShadow: true,
    update(ent, dt, w) {
      t += dt;
      const end = at[at.length - 1];
      if (t < end) {
        path.getPoint(along(t), pos);
        path.getPoint(along(Math.min(end, t + 0.1)), ahead);
      } else if (away) {
        w.dead.push(ent); // (gone)
        return;
      } else {
        // home: round and round the peak
        circle += (16 / 75) * dt;
        const a = circle + 2.45;
        pos.set(lair.x + Math.cos(a) * 65, top + 22 + Math.sin(a * 2) * 6, lair.z + Math.sin(a) * 65);
        ahead.set(lair.x + Math.cos(a + 0.02) * 65, pos.y, lair.z + Math.sin(a + 0.02) * 65);
      }
      ent.body.setTranslation(pos, false);
      ent.body.setRotation(yawQuat(Math.atan2(ahead.x - pos.x, ahead.z - pos.z)), false); // nose along its path
      w._syncOne(ent);
      if (!told && t > 2.2) {
        told = true;
        game.flags.add('saw-dragon');
        game.say(away ? 'A dragon. It passes close enough to count the scales, and beats away north, out over the sea, until it is gone.' : 'A dragon. It passes close enough to count the scales, and beats away north, to the mountain that stands in the sea.', 10);
      }
    },
  });
  model.flap(ent);
  return ent;
}
