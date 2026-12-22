// Walking round a level from the level editor (/editor.html, saved in
// sketches/levels/): bare blocks, with whatever furniture and creatures the
// game already has standing where they were put. It is for judging sizes, sight
// lines and routes, not looks, but everything in it can be cut, burnt, shoved
// and dropped on things as it could be anywhere else.
//
//   ?scene=sketch&name=NAME            &from=x,y,z to start somewhere else in it
//                                      &via=ship to come in to it by sea, aboard your ship
//
// The level is looked for in sketches/levels/ (through the dev server), then
// among the ones saved in this browser by the editor, then among the ones that
// were in sketches/levels/ when the site was built (editor/library.js). What a
// level file means is in blocks.js; what holds things up and what moves them is
// in works.js; an island's drawn ground is land.js, and its ship mooring.js.
import * as THREE from 'three';
import { FLAG } from '../world/World.js';
import { boxPoints, prismPoints, rockPoints, mulberry32 } from '../world/shapes.js';
import { human } from './models.js';
import { spawn, GOBLIN, GIANT_SPIDER, SPIDERLING, KOBOLD, KOBOLD_ARCHER, RAT } from '../combat/creatures.js';
import { ratKing } from '../combat/ratking.js';
import { crate, table, oilBarrel, candelabra, brazier, pickup, IRON, STONE, WOOD } from './props.js';
import { asLevel, dig, surfaces, surfaceGeometry, rockBoxes, solidAt, piecesOf, middle, turned, isDug, MATERIALS } from './blocks.js';
import { Structures, Water, Works } from './works.js';
import { growIsle, growLand } from './isle.js';
import { mooring } from './mooring.js';
import { plantCherry, addBloom, CHERRY_OUTLINE } from './bloom.js';
import { pine, PINE_OUTLINE, sprites, watchtower } from './crag.js';
import { townKobold } from './koboldtown.js';
import { library } from '../editor/library.js';
import { fleet, farOff, madeSince, yawQuat } from './coast.js';
import { LANDMARKS } from './landmarks.js';
import { rowingBoat, palm } from './seaside.js';
import { CHART, known, takePrize, travelled } from './voyage.js';
import { berth } from './aboard.js';
import { GLYPHS } from '../spells.js';
import { COLOR } from '../config.js';

/** A speck of floor far underground, so that the mesh everything bumps into has something in it even if a level is all out of doors. */
const NOWHERE = { axis: 1, at: -500, dir: 1, u0: 0, u1: 0.1, v0: 0, v1: 0.1, by: -1 };
const CREATURES = { goblin: GOBLIN, 'giant spider': GIANT_SPIDER, spiderling: SPIDERLING, kobold: KOBOLD, 'kobold archer': KOBOLD_ARCHER, rat: RAT };
const turn = (a) => ({ x: 0, y: Math.sin(a / 2), z: 0, w: Math.cos(a / 2) });

/** The `sketch` scene: fetch the level named in the address and build it. */
export async function loadSketch(world, game) {
  const name = new URLSearchParams(location.search).get('name') ?? '';
  if (!name) return nothing(world, 'No level was named. Open one in /editor.html and press "walk it".');
  try {
    let json = null;
    if (import.meta.env.DEV) {
      const res = await fetch(`/__sketches/levels/${encodeURIComponent(name)}`).catch(() => null);
      if (res?.ok && res.headers.get('content-type')?.includes('json')) json = await res.json();
    }
    json ??= library.load('levels', name);
    if (!json) throw new Error();
    return buildSketch(world, game, asLevel(json));
  } catch (err) {
    if (err.message) console.error(err); // it was there, but something in it couldn't be built
    return nothing(world, err.message ? `The level "${name}" could not be built: ${err.message}` : `There is no level called "${name}" here. Open it in the level editor and press "walk it".`);
  }
}

/** Somewhere to stand while being told what went wrong. */
function nothing(world, intro) {
  world.addConvex({ name: 'floor', pieces: [boxPoints(40, 1, 40, 0, -0.5, 0)], cuboid: [20, 0.5, 20, 0, -0.5, 0], sliceable: false, backdrop: true, flags: FLAG.NO_DEPTH | FLAG.DOTS });
  return { intro };
}

export function buildSketch(world, game, level) {
  const drawn = !!level.land; // its ground was drawn in the editor: an island with no rock but what was put there
  const rock = dig(level.blocks, level.sea !== undefined, drawn);
  if (!rock) return nothing(world, 'That level has no spaces in it yet: it is solid rock all through.');

  // ---- the rock -------------------------------------------------------------------------
  const faces = surfaces(rock);
  const up = (f) => f.axis === 1 && f.dir > 0;
  const isle = drawn ? growLand(world, game, level, rock) : level.sea !== undefined ? growIsle(world, game, level, rock) : null;
  const land = isle?.land ?? null;
  // out of doors, the sun gets at it (if there is one)
  const outside = (f) => isle && (f.by < 0 || level.blocks[f.by]?.look === 'sky');
  const mesh = (name, list, o) => (list.length ? world.addMesh({ name, geometry: surfaceGeometry(list), ...o }) : null);
  const floors = faces.filter(up), walls = faces.filter((f) => !up(f));
  // (on an island, what stands up off its ground is a building, and is drawn apart from it: see farOff below)
  const raised = (f) => !!isle && (drawn || (f.axis === 1 ? f.at : f.axis === 0 ? f.u1 : f.v1) > isle.top + 0.05);
  const floor = world.addMesh({ name: 'floor', geometry: surfaceGeometry([...floors.filter((f) => !outside(f)), NOWHERE]), boxes: rockBoxes(rock), flags: FLAG.DOTS | FLAG.INDOORS, backdrop: true });
  const built = world.nextId; // (from here on, what is made is the level itself, as opposed to the island it stands on)
  const indoors = mesh('rock', walls.filter((f) => !outside(f)), { collide: false });
  const ground = [false, true].flatMap((up) => [
    mesh('floor', floors.filter((f) => outside(f) && raised(f) === up), { collide: false, flags: FLAG.DOTS, backdrop: true }),
    mesh('rock', walls.filter((f) => outside(f) && raised(f) === up), { collide: false, flags: FLAG.TONE }),
  ].filter((e) => e && !up));
  const standing = new Structures(world, rock, land ? isle.H : null), water = new Water(world), works = new Works(world);
  if (isle) water.pools.push({ b: { x: -1e4, z: -1e4, w: 2e4, d: 2e4, h: 20 }, ent: { body: { translation: () => ({ y: isle.sea.level - 10 }) } }, get top() { return isle.sea.level; }, dry: isle.dry });

  // ---- blocks -----------------------------------------------------------------------------
  const pieces = new Map(); // blocks joined into one piece: group name -> blocks
  for (const b of level.blocks) {
    if (isDug(b) || !(b.w > 0 && b.h > 0 && b.d > 0)) continue;
    if (b.of === 'water') pool(b);
    else if (b.group) pieces.set(b.group, [...(pieces.get(b.group) ?? []), b]);
    else block([b]);
  }
  for (const list of pieces.values()) block(list);

  function pool(b) {
    const m = middle(b);
    const ent = world.addConvex({ name: b.name || 'water', position: m, pieces: piecesOf({ ...b, shape: undefined }), sliceable: false, backdrop: true, fill: '~', color: COLOR.WATER, flags: FLAG.FLAT | FLAG.NO_DEPTH });
    for (const piece of ent.pieces) piece.collider.setEnabled(false); // seen but not felt: something to wade through
    water.add(ent, b);
    if (b.when) works.mover(ent, b);
  }

  /** One thing made of one or more blocks. */
  function block(list) {
    const b = list[0], at = middle(b), mat = MATERIALS[b.of] ?? MATERIALS.stone;
    const solid = b.of === 'rock';
    const hulls = list.flatMap((o) => {
      const m = middle(o);
      return piecesOf(o.of === 'web' ? thinned(o) : o).map((pts) => { for (const p of pts) p.add(_v.set(m.x - at.x, m.y - at.y, m.z - at.z)); if (list.length > 1) pts.part = o.of; return pts; });
    });
    const mixed = list.length > 1;
    const vol = list.map((o) => o.w * o.h * o.d * (o.shape === 'bars' ? 0.02 : 1)), all = vol.reduce((p, q) => p + q, 0);
    const loose = list.some((o) => o.held === 'loose');
    const ent = world.addConvex({
      name: b.name || { dirt: 'dirt wall', web: 'spider web', stone: 'stonework', rock: 'rock', iron: b.shape === 'bars' ? 'bars' : 'iron' }[b.of] || mat.name,
      position: loose ? { ...at, y: at.y + 0.02 } : at, pieces: hulls, type: loose ? 'dynamic' : 'fixed', sliceable: !solid,
      toughness: mixed ? 1 : mat.toughness, partTough: mixed ? Object.fromEntries(list.map((o) => [o.of, MATERIALS[o.of].toughness])) : undefined,
      flammable: Math.min(...list.map((o) => MATERIALS[o.of].flammable ?? 0)),
      density: list.reduce((s, o, i) => s + (MATERIALS[o.of].density ?? 2.4) * vol[i], 0) / all,
      flags: b.of === 'dirt' ? FLAG.FLAT | FLAG.DOTS : 0, color: b.of === 'web' ? COLOR.SOFT : undefined,
      web: b.of === 'web' && !mixed ? sheet(b) : undefined,
    });
    if (!ent) return;
    works.name(ent, b.name);
    if (b.when) works.mover(ent, b);
    if (!loose) standing.add(ent, b.held ?? '', solid);
  }

  // ---- things -----------------------------------------------------------------------------
  const rng = mulberry32(5);
  const id = new URLSearchParams(location.search).get('name');
  let won = false; // has the prize been taken
  const watch = []; // things that wait for the player to come near
  let start = null;
  const rockAt = (r, x, y, z) => solidAt(r, land, x, y, z);
  const roofOver = (x, y, z) => { let h = y + 0.2; while (h < y + 40 && !rockAt(rock, x, h, z)) h += 0.1; return h; };
  const floorUnder = (x, y, z) => { let h = y - 0.2; while (h > y - 40 && !rockAt(rock, x, h, z)) h -= 0.1; return h; };
  const crowns = [...(isle?.crowns ?? [])], spots = []; // the cherries; and where its creatures began
  let ship = null;
  /** The nearest wall to a point: the direction to it. */
  const wallFrom = (x, y, z) => [[1, 0], [-1, 0], [0, 1], [0, -1]].map(([dx, dz]) => { let d = 0.3; while (d < 12 && !rockAt(rock, x + dx * d, y, z + dz * d)) d += 0.2; return { d, x: dx, y: 0.2, z: dz }; }).reduce((a, b) => (b.d < a.d ? b : a));
  const rounds = (level.paths ?? []).filter((p) => p.kind === 'patrol' && p.points.length > 1);

  for (const it of level.things ?? []) {
    const { x, z } = it, yaw = ((it.yaw ?? 0) * Math.PI) / 180, note = it.note ?? '';
    // (what was put down on drawn ground stands on the ground as it was made, which is a hair off the editor's)
    const y = land && Math.abs(it.y - land.at(x, z)) < 0.5 ? isle.H(x, z) : it.y;
    /** Most furniture is made standing on a floor at 0, facing south: put it where it belongs. */
    const place = (ent, lift = y) => {
      const t = ent.body.translation();
      ent.body.setTranslation({ x: t.x, y: t.y + lift, z: t.z }, true);
      if (yaw) ent.body.setRotation(turn(yaw), true);
      world._syncOne(ent);
      return ent;
    };
    if (it.kind === 'player start') start = { at: { x, y, z }, yaw: yaw + Math.PI }; // (the player's yaw 0 is north; everything else's is south)
    else if (it.kind === 'ship') ship = it;
    else if (it.kind === 'rat king') ratKing(world, game, { x, z, floor: y, yaw });
    else if (it.kind === 'kobold villager') {
      const who = [...game.dialogue.scripts.keys()].find((id) => note.toLowerCase().includes(id));
      townKobold(world, it.name || 'a kobold', who, x, z, yaw, y);
    } else if (it.kind === 'cherry tree') crowns.push(plantCherry(world, rng, x, y - 0.1, z, 7 + rng() * 3, yawQuat(yaw), WOOD, sprites(null, CHERRY_OUTLINE, CHERRY_OUTLINE)));
    else if (it.kind === 'pine') world.addConvex({ name: 'pine', position: [x, y - 0.3, z], rotation: yawQuat(yaw), pieces: pine(rng, 9 + rng() * 5), ...WOOD, toughness: 6, flags: FLAG.FLAT | FLAG.RIMS, noMirror: true, icons: sprites(null, PINE_OUTLINE, PINE_OUTLINE) });
    else if (it.kind === 'palm') world.addConvex({ name: 'palm', position: [x, y - 0.1, z], rotation: yawQuat(yaw), pieces: palm(rng, 7 + rng() * 4, 1 + rng() * 2, 7, 3), ...WOOD, fine: true, noMirror: true });
    else if (it.kind === 'watchtower') {
      // on four legs of wood, cheap to cut; with an archer on top, unless its note says it is empty
      const { pieces, deck } = watchtower();
      standing.add(world.addConvex({ name: 'a watchtower', position: [x, y - 0.2, z], rotation: yawQuat(yaw), pieces, ...WOOD, toughness: 6, flags: FLAG.TONE | FLAG.FLAT }), 'foot');
      if (!/\bempty\b/i.test(note)) spawn(world, KOBOLD_ARCHER, x, z, yaw, y - 0.2 + deck);
    } else if (CREATURES[it.kind]) {
      spots.push({ x, y, z });
      const round = rounds.find((p) => Math.hypot(p.points[0][0] - x, p.points[0][2] - z) < 2.5 && Math.abs(p.points[0][1] - y) < 2);
      const wall = it.kind === 'spiderling' && /\bwall\b/i.test(note);
      spawn(world, CREATURES[it.kind], x, z, yaw, wall ? y + 2 : y, {
        asleep: /\basleep\b/i.test(note), climb: wall ? wallFrom(x, y + 2, z) : undefined, route: round?.points.map(([a, b, c]) => ({ x: a, y: b + 0.03, z: c })),
      });
    } else if (it.kind === 'npc') {
      const who = [...game.dialogue.scripts.keys()].find((id) => note.toLowerCase().includes(id));
      world.addConvex({ name: note || 'someone', type: 'dynamic', upright: true, fine: true, position: [x, y + 0.02, z], rotation: turn(yaw), pieces: human(rng), talk: who, toughness: 950 });
    } else if (it.kind === 'candelabra') standing.add(candelabra(world, x, y, z, Math.max(0.6, y - floorUnder(x, y, z) - 3.4)), 'top');
    else if (it.kind === 'brazier') standing.add(place(brazier(world, x, z, 1)), 'foot');
    else if (it.kind === 'oil barrel') oilBarrel(world, x, z, y);
    else if (it.kind === 'crate') crate(world, x, y, z);
    else if (it.kind === 'table') standing.add(place(table(world, x, z, y), 0), 'foot');
    else if (it.kind === 'stalactite') {
      const h = Math.min(3, (y - floorUnder(x, y, z)) * 0.45);
      standing.add(world.addConvex({ name: 'stalactite', position: [x, y, z], pieces: [prismPoints(0.05, 0.16 * h, h, 8, -h)], ...STONE, toughness: 5, hang: true }), 'top');
    } else if (it.kind === 'boulder') world.addConvex({ name: 'boulder', type: 'dynamic', position: [x, y + 0.02, z], pieces: [rockPoints(rng, 0.7, 0.6, 0.65)], ...STONE });
    else if (it.kind === 'weight plate') works.plate(world.addConvex({ name: it.name || 'weight plate', position: [x, y, z], pieces: tray(), ...IRON, sliceable: false }), it);
    else if (it.kind === 'prize') prize(it);
    else if (it.kind === 'boat') boat(it);
    else if (it.kind?.startsWith('glyph ')) pickup(world, it.kind.slice(6), [x, y + 1.1, z]);
    else if (it.kind === 'trigger') watch.push({ x, y, z, r: 2, text: note || 'A trigger.' });
    else {
      // nothing the game knows how to make: a block that says what it stands for
      const ent = world.addConvex({ name: it.kind || 'something', position: [x, y, z], rotation: turn(yaw), pieces: [boxPoints(0.8, 1.2, 0.8, 0, 0.6, 0)], ...STONE });
      let wait = 0;
      ent.update = (self, dt) => {
        const p = game.player.position;
        if ((wait -= dt) > 0 || Math.hypot(p.x - x, p.y - y, p.z - z) > 9) return;
        wait = 5;
        game.fx.say(self, note ? `${it.kind}: ${note}` : it.kind, 1.5);
      };
    }
  }

  /** A rowing boat, tied up somewhere. */
  function boat({ x, z, yaw = 0 }) {
    const b = rowingBoat(), level0 = isle ? isle.sea : { level: floorUnder(x, 2, z) };
    fleet(world, level0, 3)('rowing boat', x, z, (yaw * Math.PI) / 180, [...b.sides, b.floor, b.fittings].map((part) => [part, { noShadow: false }]), { roll: 0.05, scale: 0.3 });
  }

  /** What the level is about getting: a strongbox, which falls if what it stands on does. Reach it and that is that. */
  function prize({ x, y, z, note }) {
    const box = world.addConvex({ name: 'the prize', type: 'dynamic', position: [x, y + 0.02, z], pieces: [boxPoints(0.6, 0.4, 0.4, 0, 0.2, 0), boxPoints(0.64, 0.08, 0.44, 0, 0.42, 0)], ...IRON, sliceable: false });
    let t = 0;
    world.addGhost({
      name: 'the prize', glyph: '$', size: 0.4, color: COLOR.FIRE, position: [x, y + 1.1, z],
      update(ent, dt) {
        t += dt;
        const p = box.body.worldCom(), me = game.player.position;
        ent.group.position.set(p.x, p.y + 0.95 + Math.sin(t * 2) * 0.08, p.z);
        ent.group.rotation.y = t * 1.5;
        if (Math.hypot(p.x - me.x, p.z - me.z) > 1.3 || Math.abs(p.y + 0.6 - me.y) > 1.3) return;
        world.dead.push(ent, box);
        if (id) takePrize(id);
        const gift = CHART.find((c) => c.id === id)?.gives;
        won = true;
        flee({ x: p.x, y: p.y, z: p.z });
        const n = game.combat.deaths;
        game.say(`You have it: ${note || 'the prize'}. ${Math.floor(game.time / 60)} min ${Math.round(game.time % 60)} s${n ? `, and ${n} ${n === 1 ? 'death' : 'deaths'}` : ''}.`, 20);
        if (gift && !game.glyphs.has(gift)) { game.learn(gift); game.say(`You have it: ${note || 'the prize'}. And written on its lid, the glyph ${gift}: ${GLYPHS[gift].name}.`, 20); }
      },
    });
  }

  // (whoever is building it wants to hear the notes pinned about the place; somebody playing it doesn't)
  const playing = travelled();
  for (const n of playing ? [] : level.notes ?? []) if (n.text) watch.push({ x: n.x, y: n.y - 1, z: n.z, r: 2, text: `(note) ${n.text}` });

  // ---- as it goes ----------------------------------------------------------------------------
  const rooms = level.blocks.filter((b) => b.of === 'air' && b.name);
  let room = null;
  floor.update = (ent, dt) => {
    standing.update(dt);
    works.sync(); // (where the physics left them last step)
    works.update(dt);
    water.update(dt);
    isle?.update();
    const p = game.player.position, feet = p.y - 0.8;
    getaway?.update(dt);
    if (feet < (drawn ? isle.bed : rock.ys[0]) - 8) { game.player.moveTo(game.start); game.say('You fall off the edge of the page, and are back where you began.', 6); return; }
    for (const w of watch) {
      const inside = Math.hypot(p.x - w.x, p.z - w.z) < w.r && Math.abs(feet - w.y) < 2.5;
      if (inside && !w.in) game.say(w.text.replace(/\s+/g, ' '), 4 + w.text.length * 0.05);
      w.in = inside;
    }
    // the name of a place, on coming into it (the smallest one, where they are one inside another)
    const now = rooms.filter((b) => p.x > b.x && p.x < b.x + b.w && p.z > b.z && p.z < b.z + b.d && feet > b.y - 0.3 && (feet < b.y + b.h || b.look === 'sky')).reduce((a, b) => (!a || b.w * b.d < a.w * a.d ? b : a), null);
    if (now && now !== room) { if (game.msgT < 1 || !room) game.say(`(${now.name})${now.note ? ` ${now.note}` : ''}`, 4); room = now; }
  };
  // Your ship lies at the jetty (level/aboard.js): you leave as you came, by plotting a course on her chart.
  const here = CHART.find((c) => c.id === id) ?? { id: id ?? 'somewhere', name: (level.name ?? 'somewhere').replace(/-/g, ' '), about: '' };
  // From out at sea, what is built on the island is one little drawing (landmarks.js). The ground it stands on
  // stays as it is, like the island round it. (What is indoors goes with the building, but isn't measured.)
  if (isle && LANDMARKS[here.id]) {
    const made = madeSince(world, built).filter((e) => !ground.includes(e));
    farOff(world, here.name, [floor, ...made], LANDMARKS[here.id], { above: isle.top - 0.5, measure: made.filter((e) => e !== indoors) });
  }
  // She lies where the level's ship was put; or, on an island with none, across the end of its biggest jetty.
  const dock = isle && ship ? mooring(level, ship, rock, land) : isle?.dock;
  const moor = dock ? berth(world, game, { sea: isle.sea, berth: dock, here }) : null;
  if (crowns.length && isle?.terrain) addBloom(world, game, { terrain: isle.terrain, H: isle.H, crowns });

  // The getting away (level/finale.js), if the level says there is one: take the prize, and it is a run for the ship.
  let getaway = null;
  function flee(prize) {
    if (!moor || !level.getaway || level.getaway === 'none') return;
    const groundAt = (x, z) => { let h = Math.max(prize.y, isle.top) + 30; while (h > isle.sea.level - 12 && !rockAt(rock, x, h, z) && !(isle.H && !drawn && isle.H(x, z) > h)) h -= 0.25; return h; };
    const way = (level.paths ?? []).find((q) => q.kind === 'the way through')?.points.map(([a, , c]) => [a, c]);
    const jetty = dock.landing ?? { x: dock.x, y: dock.dock ?? isle.sea.level, z: dock.z };
    const line = Array.from({ length: 9 }, (_, i) => [jetty.x + ((prize.x - jetty.x) * i) / 8, jetty.z + ((prize.z - jetty.z) * i) / 8]);
    import('./finale.js').then((m) => {
      getaway = m.begin(level.getaway, { world, game, moor, height: groundAt, prize, barracks: spots[0] ?? prize, gate: spots[1] ?? prize, tents: spots.slice(2, 8), path: way?.length > 1 ? way : line, jetty, where: 'the island' });
    });
  }

  // somebody playing brings what they have found so far; somebody trying the level out has what it says in its file
  for (const ch of (playing && known()) || (level.knows ?? '')) game.glyphs.add(ch);
  Object.assign(game, { standing, works }); // for poking at from the console

  const from = new URLSearchParams(location.search).get('from')?.split(',').map(Number);
  if (from?.length === 3 && from.every(Number.isFinite)) start = { at: { x: from[0], y: from[1], z: from[2] }, yaw: start?.yaw ?? 0 };
  if (!start) {
    const b = level.blocks.find((o) => o.of === 'air');
    start = b ? { at: { x: b.x + b.w / 2, y: b.y, z: b.z + b.d / 2 }, yaw: 0 } : { at: { x: 0, y: isle?.H?.(0, 0) ?? 0, z: 0 }, yaw: 0 };
  }
  if (moor?.start) return { start: moor.start, yaw: moor.yaw, pitch: moor.pitch, intro: `Land ahead: ${here.name}.` };
  return { start: start.at, yaw: start.yaw, intro: playing ? `This is ${here.name}.` : `"${level.name}", blocked out. ${level.about ?? ''}` };
}

const _v = new THREE.Vector3();

/** A weight plate: a shallow tray, so that a stone or a splash of water dropped on it stays there. */
function tray() {
  const rim = (w, d, x, z) => boxPoints(w, 0.26, d, x, 0.13, z);
  return [boxPoints(1.4, 0.1, 1.4, 0, 0.05, 0), rim(1.4, 0.08, 0, 0.66), rim(1.4, 0.08, 0, -0.66), rim(0.08, 1.4, 0.66, 0), rim(0.08, 1.4, -0.66, 0)];
}

/** A web is no thicker than it needs to be, however thick it was drawn. */
function thinned(b) {
  const flat = b.h <= b.w && b.h <= b.d ? ['y', 'h'] : b.d <= b.w ? ['z', 'd'] : ['x', 'w'];
  return { ...b, [flat[0]]: b[flat[0]] + b[flat[1]] / 2 - 0.008, [flat[1]]: 0.016 };
}
/** How its threads lie (see World.js). */
function sheet(b) {
  const lying = b.h <= b.w && b.h <= b.d, wide = b.d <= b.w;
  const [ux, uz] = turned(b, lying || wide ? 1 : 0, lying || wide ? 0 : 1), [vx, vz] = lying ? turned(b, 0, 1) : [0, 0];
  return { hub: [0, 0, 0], u: [ux, 0, uz], v: lying ? [vx, 0, vz] : [0, 1, 0], spokes: 16, ring: 0.17, seed: (b.x * 3.1 + b.z * 7.7) % 50 };
}
