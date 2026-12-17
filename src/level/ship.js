// Your ship, out on the open sea, between one island and the next.
//
//   ?scene=ship        &via=ID&bound=ID: under way from that island to that one
//                      &meet=kraken to have it happen here and now (&meet=kraken,24: from 24 seconds in)
//
// There is nothing in sight here but the sea: the islands are a long way apart.
// Plot a course on the chart (the table behind the wheel: F there), or say
// where you are bound (E, then type its name), and she sails for it; when she
// is near enough, the island's own scene carries on where this leaves off, with
// it coming up over the horizon ahead (level/aboard.js). She doesn't really
// move here: the deck never does, so that you can walk about on it in peace.
// The ocean and the sun turn and slide past her instead (world/sea.js has her
// place on it). What there is to sail to is the chart, in voyage.js.
//
// On board, forward is north (-z) and the deck's planks are at y = DECK.
import * as THREE from 'three';
import { FLAG } from '../world/World.js';
import { addSea } from '../world/sea.js';
import { mulberry32 } from '../world/shapes.js';
import { CHART, PRISON, boarding, chartPos, dealtWith, go, known, met, prizes, prompt } from './voyage.js';
import { Kraken } from './kraken.js';
import { inkLight, sunAt, yawQuat } from './coast.js';
import { bird, cloud } from './models.js';
import { STONE } from './props.js';
import { BOW, beam, deckAt, rigShip, chartTable, Vessel } from './aboard.js';
import { COLOR } from '../config.js';

const RAD = Math.PI / 180;
const OCEAN = 900; // metres across
const SUN = [41, 13]; // bearing, and height
const SPEED = 24, TURN = 0.55; // metres a second; radians a second at most
const K = 3; // metres of open sea to every metre on the chart
const LEG = [480, 900]; // how far she sails here on the way from one island to another: at least, and at most

const ISLES = CHART.map((c) => { const p = chartPos(c); return { ...c, x: p.x * K, z: p.z * K }; });
const from0 = (id) => { const c = [...CHART, PRISON].find((i) => i.id === id); if (!c) return null; const p = chartPos(c); return { ...c, x: p.x * K, z: p.z * K }; };

// ---- the scene --------------------------------------------------------------------------------

export function buildShip(world, game) {
  const rng = mulberry32(12);
  let fled = 0; // how far the gulls have gone
  const q = new URLSearchParams(location.search);
  const won = prizes();
  for (const g of known() ?? '#~^@') game.glyphs.add(g); // (opened on its own, to try it: the lot)

  // the ocean: everything in this group is where it is on the ocean; the group is then moved round the ship
  const ocean = new THREE.Group();
  world.scene.add(ocean);
  const lost = []; // [something on the ocean, how thick a mist hides it]
  const afar = (ent, mist = 0.3) => { ocean.add(ent.group); lost.push([ent, mist]); return ent; };
  const terrain = afar(world.addTerrain({ name: 'the sea bed', size: OCEAN, segments: 8, height: () => -60, surface: () => 0 }), 0.8);
  const far = { sliceable: false, backdrop: true, anchored: false, noShadow: true, ...STONE };
  const clouds = new THREE.Group(); // (they go along with the ship, as far-off things seem to)
  world.scene.add(clouds);
  for (const [b, d, y, s] of [[-40, 560, 150, 1], [6, 520, 190, 0.9], [70, 560, 130, 1.1], [130, 520, 170, 1], [-120, 540, 140, 1.2], [-170, 560, 160, 0.9], [200, 530, 150, 1]]) {
    const ent = world.addConvex({ name: 'cloud', position: [Math.sin(b * RAD) * d, y, -Math.cos(b * RAD) * d], rotation: yawQuat(-b * RAD), pieces: cloud(rng).map((pts) => pts.map((v) => v.set(v.x * s, Math.max(v.y, 0) * s, v.z * s))), ...far, flags: FLAG.FLAT, color: COLOR.SOFT });
    clouds.add(ent.group);
    lost.push([ent, 0.3]);
  }

  const sea = addSea(world, { level: 0, sun: sunAt(...SUN), terrain, size: OCEAN, tide: 0.2 });
  inkLight(game, sea, 34);
  const rig = rigShip(world, { won: won.size });
  const her = new Vessel(world, game, rig, 0);
  game.vessel = her; // (for poking at from the console)
  const { wheel } = rig;
  for (let i = 0; i < 4; i++) {
    let t = rng() * 60;
    const r = 13 + rng() * 10, y = 13 + rng() * 8, w = 0.2 + rng() * 0.15;
    world.addConvex({ name: 'gull', position: [r, y, 0], pieces: bird(), anchored: false, fine: true, noShadow: true, icons: [['\\v/'], ['v']], iconCull: 0.1,
      update(ent, dt, wd) { t += dt; const a = t * w; const off = fled * 60; if (fled > 0.98) { ent.body.setTranslation({ x: 0, y: -60, z: 0 }, false); wd._syncOne(ent); return; } ent.body.setTranslation({ x: Math.cos(a) * (r + off), y: y + off * 0.6 + Math.sin(t * 0.8) * 0.9, z: -8 + Math.sin(a) * (r * 1.3 + off) }, false); ent.body.setRotation(yawQuat(-a), false); wd._syncOne(ent); } });
  }

  // ---- under way -----------------------------------------------------------------------------
  // Where the ship is on the ocean, and which way she is heading (radians, clockwise from north).
  const from = from0(q.get('via')), to = ISLES.find((i) => i.id === q.get('bound'));
  const ship = { x: 0, z: 0, heading: 0, speed: 0 };
  let bound = null, litAt = 99, spray = 0, beast = null, sailed = 0, tries = 0;
  if (from && to) {
    // she has come out from one island, and has only the open sea between her and the next to go
    const dx = to.x - from.x, dz = to.z - from.z, d = Math.hypot(dx, dz) || 1, leg = Math.max(LEG[0], Math.min(LEG[1], d - 480));
    Object.assign(ship, { x: to.x - (dx / d) * leg, z: to.z - (dz / d) * leg, heading: Math.atan2(dx, -dz), speed: SPEED * 0.85 });
    bound = to;
  }
  her.sails(!!bound);

  function settle() {
    const c = Math.cos(ship.heading), s = Math.sin(ship.heading);
    sea.ship.set(ship.x, ship.z, ship.heading);
    ocean.rotation.y = ship.heading;
    ocean.position.set(-(ship.x * c + ship.z * s), 0, ship.x * s - ship.z * c);
    ocean.updateMatrixWorld(true);
    clouds.rotation.y = ship.heading;
    clouds.updateMatrixWorld(true);
    sea.sun.set(...sunAt(SUN[0] - ship.heading / RAD, SUN[1]));
    if (Math.abs(ship.heading - litAt) > 0.06) { litAt = ship.heading; inkLight(game, sea, 34); } // (the sun has moved round: the hatching has to follow it)
  }
  settle();

  function sail(isle) {
    if (beast && !beast.ended) { game.say('There is no wind.', 3); return; }
    if (game.leaving || bound === isle) return;
    sailed = 0;
    bound = isle;
    her.sails(true);
    game.say(`The sails drop and fill, and she comes round for ${isle.name}.`, 6);
  }

  /** Something comes up out of the sea, on the way to somewhere. */
  function meet(at = 0) {
    let drawing = true;
    beast = game.beast = new Kraken(world, game, {
      sea, beam, deckAt,
      calm(k) { // the wind goes, and the way goes off her
        fled += Math.max(-0.01, Math.min(0.01, k - fled));
        ship.speed *= 1 - k * 0.05;
        for (const [ent, mist] of lost) ent.group.visible = k < mist;
        if ((k < 0.5) !== drawing) { drawing = k < 0.5; her.sails(drawing && !!bound); }
      },
      over(won) {
        if (won) dealtWith('kraken');
        sailed = -1e9;
        if (won) { if (bound) her.sails(true); return; }
        // it has got you: the ship lies becalmed where she was, and can go some other way instead
        bound = null; ship.speed = 0; her.sails(false); settle();
        game.say('You die. The page turns back: the ship lies becalmed, the sea is flat, and nothing has happened yet.', 8);
      },
    }, at);
  }
  game.onDeath = () => { if (beast && !beast.ended) beast.end(false); };
  const asked = q.get('meet')?.split(',');
  if (asked?.[0] === 'kraken') meet(Number(asked[1] ?? 0));

  // the chart: plot a course on it, and she sails
  const table = chartTable(game, her, { at: () => ({ x: ship.x / K, z: ship.z / K }), choose: (id) => { const isle = ISLES.find((i) => i.id === id); if (isle) sail(isle); } });

  terrain.update = (ent, dt) => {
    table.update(dt);
    const me = game.player?.position;
    if (me && me.y < 1) { // over the side
      const z = Math.max(-16, Math.min(12, me.z));
      game.player.moveTo({ x: 0, y: deckAt(z), z });
      game.say('You go over the side, and come back up it, dripping.', 4);
      if (beast && !beast.ended) game.combat.hurtPlayer(3, 'Something has a good feel of you before you get back aboard.');
    }
    if (beast && !beast.ended && me) beast.update(dt);
    if (!bound || game.leaving) return;
    if (beast && !beast.ended && ship.speed < 0.3) return;
    sailed += ship.speed * dt;
    if ((!beast || beast.ended) && bound.meets === 'kraken' && sailed > 38 && !met().has('kraken')) meet(tries++ ? 13 : 0); // (it doesn't make such a business of it the second time)
    const dx = bound.x - ship.x, dz = bound.z - ship.z, dist = Math.hypot(dx, dz);
    const off = Math.atan2(Math.sin(Math.atan2(dx, -dz) - ship.heading), Math.cos(Math.atan2(dx, -dz) - ship.heading));
    const turn = Math.max(-TURN, Math.min(TURN, off * 1.1));
    ship.heading += turn * dt;
    if (!beast || beast.ended) ship.speed += ((Math.abs(off) < 0.5 ? SPEED : SPEED * 0.25) - ship.speed) * Math.min(1, dt * 0.6);
    ship.x += Math.sin(ship.heading) * ship.speed * dt;
    ship.z -= Math.cos(ship.heading) * ship.speed * dt;
    if (!wheel.removed) { wheel.spin = (wheel.spin ?? 0) - turn * dt * 5; wheel.body.setRotation({ x: 0, y: 0, z: Math.sin(wheel.spin / 2), w: Math.cos(wheel.spin / 2) }, false); world._syncOne(wheel); }
    settle();
    // spray off the bow
    if ((spray -= dt) <= 0) {
      spray = 0.05;
      for (const s of [-1, 1]) game.fx.bit({ x: s * (1 + Math.random() * 2), y: 0.5 + Math.random(), z: -19 + Math.random() * 3 }, "'.,`"[(Math.random() * 4) | 0], COLOR.SHALLOW, 0.9, { x: s * (2 + Math.random() * 3), y: 2.5 + Math.random() * 3, z: ship.speed * 0.5 });
    }
    // near enough: the island's own scene takes over, with it coming up over the horizon
    if (dist < 8 && Math.abs(off) < 0.6) go(game, `${bound.scene}&via=ship`, { quiet: true, pose: her.pose() });
  };

  // ---- choosing --------------------------------------------------------------------------------
  game.use = () => { if (table.near()) table.use(); };
  game.usable = () => table.near();
  game.hear = (text) => {
    const words = text.toLowerCase().match(/[a-z]+/g) ?? [];
    const isle = ISLES.find((i) => words.some((w) => i.hear.includes(w)));
    if (isle) sail(isle);
    return !!isle;
  };
  game.drawn.push((screen) => {
    if (game.wave || game.menu || (beast && !beast.ended)) return;
    if (game.mode === 'walk' && table.near()) prompt(screen, `F: ${table.label()}`);
  });

  const pose = boarding();
  const [fx, fz, yaw, pitch] = (q.get('from') ?? '').split(',').map(Number);
  const at = Number.isFinite(fz) ? { x: fx, y: deckAt(fz), z: fz, yaw: (yaw ?? 0) * RAD, pitch: (pitch ?? 0) * RAD } : pose ?? { ...BOW };
  return {
    start: { x: at.x, y: at.y + 0.05, z: at.z }, yaw: at.yaw, pitch: at.pitch,
    intro: bound ? `Open sea, and nothing in sight. ${bound.name[0].toUpperCase()}${bound.name.slice(1)} is somewhere ahead.` : 'Your ship, on the open sea. The chart is on the table behind the wheel: F there to plot a course on it. Or press E and say where you are bound.',
  };
}
