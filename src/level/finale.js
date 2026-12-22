// How the getting away goes. Once the prize is taken the place turns against
// you, and there is nothing for it but to run for the ship. Four ways it can go:
// the dragon, unless ?finale=NAME or localStorage 'ascizard.finale' says otherwise
// (the others are kept, for islands still to come):
//
//   swarm    the alarm goes up. Every kobold on the island comes for you, and
//            more keep coming: out of the barracks, out of the tents, out of the
//            trees, and some of them are waiting for you at the jetty
//   fuse     the war chest was wired to the powder in the cellar. A minute and a
//            half, and the fort goes up; before that, bits of it go up, and rock
//            comes down off the cliff
//   fire     the warlord's candles go over. The keep burns, and the wind takes it
//            down into the forest: trees go up ahead of you, and come down across
//            the path
//   dragon   something has come back for its gold. It makes runs at you out of
//            the sky, and burns whatever it passes over. Get under something
//
// Whichever it is: get aboard, and she casts off by herself. Die, and you are
// back by the chest (or for the fire, out at the gate), and it carries on.
//
// A level calls begin(kind, ctx): ctx is { world, game, moor (from berth()), height(x, z), prize: { x, y, z },
// keep, walls (entities), trees, powder, tents, barracks, gate: { x, y, z }, path: [[x, z], ...] from the ship
// inland, jetty: { x, y, z } }. It returns { update(dt) }, to be called every step.
import * as THREE from 'three';
import { alert, spawn, KOBOLD } from '../combat/creatures.js';
import { rockPoints, mulberry32 } from '../world/shapes.js';
import { dragon, flap } from './models.js';
import { STONE } from './props.js';
import { QUERY_SOLID } from '../world/World.js';
import { COLOR, COLS } from '../config.js';

const KEY = 'ascizard.finale';
export const FINALES = {
  swarm: { title: 'THE ALARM IS UP', make: swarm },
  fuse: { title: 'THE FUSE IS LIT', make: fuse },
  fire: { title: 'FIRE', make: fire },
  dragon: { title: 'THE DRAGON', make: wyrm },
};
export const chosen = () => { try { return localStorage.getItem(KEY) || 'dragon'; } catch { return 'dragon'; } };

export function begin(kind, ctx) {
  if (!FINALES[kind]) kind = chosen();
  const { game, moor } = ctx;
  const run = { kind, t: 0, away: false, timer: null, flash: 0 };
  const act = FINALES[kind].make(ctx, run);
  // die, and you are back here (by the chest, unless it is no place to be)
  game.start = act.checkpoint ?? { x: ctx.prize.x, y: ctx.prize.y + 0.05, z: ctx.prize.z + 2.6 };
  const before = game.onDeath;
  game.onDeath = () => { before?.(); act.restart?.(); };
  game.drawn.push((screen) => {
    if (run.away && run.t - run.away > 6) return;
    const left = run.timer == null ? '' : `  ${Math.floor(Math.max(0, run.timer) / 60)}:${String(Math.floor(Math.max(0, run.timer) % 60)).padStart(2, '0')}`;
    const text = run.away ? '  AWAY  ' : `  ${FINALES[kind].title}: RUN FOR THE SHIP${left}  `;
    const hot = run.away || run.timer == null || run.timer > 15 || Math.floor(run.t * 3) % 2;
    screen.write(Math.floor((COLS - text.length) / 2), 0, text, hot ? COLOR.DANGER : COLOR.INK);
  });
  run.update = (dt) => {
    run.t += dt;
    if (!run.away && moor.vessel.holds() && moor.vessel.phase() === 'moored') {
      run.away = run.t;
      moor.vessel.castOff('');
      act.away?.();
    }
    act.update(dt);
  };
  act.start?.();
  ctx.opens?.(); // (the fort turns out after you: its gate is thrown open)
  return run;
}

// ---- things that happen in more than one of them -----------------------------------------

/** A fixed thing turned loose: it falls, or (given a push) flies. */
function loose(world, ent, v = null, w = null) {
  if (!ent || ent.removed || !ent.body) return;
  ent.type = 'dynamic';
  ent.anchored = false;
  ent.body.setBodyType(world.R.RigidBodyType.Dynamic, true);
  if (v) ent.body.setLinvel(v, true);
  if (w) ent.body.setAngvel(w, true);
}

/** Where a thing is (the middle of it). */
const mid = (ent) => { const t = ent.body.translation(), b = ent.box; return { x: t.x + (b.min.x + b.max.x) / 2, y: t.y + (b.min.y + b.max.y) / 2, z: t.z + (b.min.z + b.max.z) / 2 }; };

/** Something going off: fire and stones in every direction, everything shakes, and it hurts to be near. */
function bang(game, p, size = 1) {
  game.fx.burst(p, '*#*x+*', COLOR.FIRE, Math.round(26 * size), 9 * size, 1.2);
  game.fx.burst(p, '.:\'', COLOR.SOFT, Math.round(18 * size), 5 * size, 2.2);
  const me = game.player.position, d = Math.hypot(me.x - p.x, me.y - p.y, me.z - p.z);
  game.shake = Math.max(game.shake, Math.min(1, size * (1.4 - d / 120)));
  if (d < 9 * size) game.combat.hurtPlayer(Math.round(14 * size * (1 - d / (9 * size))) + 1, 'The blast throws you off your feet.');
}

/** Rock comes away from the cliff top somewhere along it, and falls. */
function rockfall(world, game, rng, { x0 = -90, x1 = 60, z = -64, top = 56 } = {}) {
  const x = x0 + rng() * (x1 - x0), s = 0.8 + rng() * 1.6;
  world.addConvex({ name: 'falling rock', type: 'dynamic', position: [x, top + 1, z - 1 + rng() * 2], pieces: [rockPoints(rng, s * 1.3, s, s * 1.1, 12)], ...STONE, linvel: { x: (rng() - 0.5) * 2, y: 0, z: 2 + rng() * 3 }, life: 30 });
}

/** Kobolds that know where you are. */
function rouse(game) {
  for (const ent of game.combat.creatures) if (!ent.creature.dead) alert(ent, game, false);
}
/** ...and go on knowing it: the hunt doesn't give up, for those within `r` metres. */
function hunt(game, r = 90) {
  const me = game.player.position;
  for (const ent of game.combat.creatures) {
    const c = ent.creature, t = ent.body.translation();
    if (c.dead || Math.hypot(t.x - me.x, t.z - me.z) > r) continue;
    if (!c.awake) alert(ent, game, false);
    c.lostT = 0;
    if (!c.sees) c.goal = { x: me.x, z: me.z };
  }
}

// ---- the alarm -------------------------------------------------------------------------------

function swarm(ctx, run) {
  const { world, game, height: H, path, jetty } = ctx;
  const spawned = [];
  let gap = 4, next = 2, ambush = false, rerouse = -1, tell = 0;
  const rng = mulberry32(7);
  // where more come from: the fort's doors, the tents in the camp, and the trees along the path
  const doors = [ctx.barracks, ctx.gate, ...ctx.tents];
  const trees = path.map(([x, z]) => ({ x: x + 12, z: z + 4 })).concat(path.map(([x, z]) => ({ x: x - 12, z: z - 4 })));
  const out = (p) => { const g = spawn(world, KOBOLD, p.x, p.z, rng() * 6.3, p.y ?? H(p.x, p.z)); g.creature.speed *= 1.1; alert(g, game, false); spawned.push(g); return g; };
  return {
    start() {
      game.shake = 0.5;
      game.say(ctx.where ? 'A horn goes up, and another answers it, and another, further off. The whole island knows.' : 'A horn goes up from the keep, and another answers it from the walls, and another from the camp. The whole island knows.', 8);
      rouse(game);
    },
    restart() { rerouse = 3; },
    update(dt) {
      if (rerouse > 0 && (rerouse -= dt) <= 0) rouse(game);
      if (run.away) return;
      if ((tell -= dt) <= 0) { tell = 1.5; if (rerouse <= 0) hunt(game); }
      const me = game.player.position;
      // they come, a few at a time, faster and faster, from wherever is near you and out of sight
      if ((next -= dt) <= 0 && spawned.filter((g) => !g.creature.dead).length < 24) {
        next = gap;
        gap = Math.max(1.8, gap * 0.93);
        // (ahead of you, mostly: nearer the ship than you are, so that they are in the way)
        const toShip = Math.hypot(me.x - jetty.x, me.z - jetty.z);
        const near = [...doors, ...trees].map((p) => ({ p, d: Math.hypot(p.x - me.x, p.z - me.z), s: Math.hypot(p.x - jetty.x, p.z - jetty.z) })).filter((o) => o.d > 14 && o.d < 60 && (o.s < toShip - 8 || rng() < 0.25));
        if (near.length) { const at = near[Math.floor(rng() * near.length)].p, n = 2 + Math.floor(rng() * 2); for (let i = 0; i < n; i++) out({ x: at.x + (rng() - 0.5) * 4, z: at.z + (rng() - 0.5) * 4, y: at.y }); }
      }
      // and some of them have gone round, and are waiting at the jetty
      if (!ambush && Math.hypot(me.x - jetty.x, me.z - jetty.z) < 75) {
        ambush = true;
        for (let i = 0; i < 4; i++) out({ x: jetty.x - 6 + i * 4, z: jetty.z - 8 - (i % 2) * 3 });
        game.say('There are kobolds on the beach, between you and the ship. They got there first.', 6);
      }
    },
    away() { game.say('The plank comes in with a kobold still on it, and goes into the sea with it. She stands out of the cove, with a beach full of kobolds shaking their spears behind her.', 10); },
  };
}

// ---- the fuse --------------------------------------------------------------------------------

function fuse(ctx, run) {
  const { world, game, powder } = ctx;
  const TIME = 90;
  const rng = mulberry32(11);
  const fort = [...ctx.walls, ...ctx.keep].filter((e) => e && !e.removed);
  const blasts = [62, 48, 38, 30, 24, 19, 15, 12, 9.5, 7.5, 6, 4.5, 3.5, 2.5, 1.8, 1.2, 0.7];
  let fired = 0, falls = 0, gone = false;
  run.timer = TIME;
  const chunk = (p) => {
    const s = 1.2 + rng() * 1.8, out = new THREE.Vector3(p.x - ctx.prize.x, 0, p.z - ctx.prize.z).normalize();
    world.addConvex({ name: 'a lump of the fort', type: 'dynamic', position: [p.x, p.y + 2, p.z], pieces: [rockPoints(rng, s * 1.3, s, s * 1.1, 10)], ...STONE, linvel: { x: out.x * 18 + (rng() - 0.5) * 10, y: 16 + rng() * 22, z: out.z * 18 + (rng() - 0.5) * 10 }, angvel: { x: rng() * 3, y: rng() * 3, z: rng() * 3 }, life: 25 });
  };
  const blowUp = (ent, k = 1) => {
    if (!ent || ent.removed) return;
    const p = mid(ent), out = new THREE.Vector3(p.x - ctx.prize.x, 0, p.z - ctx.prize.z).normalize();
    loose(world, ent, { x: out.x * 7 * k + (rng() - 0.5) * 4, y: (6 + rng() * 8) * k, z: out.z * 7 * k + (rng() - 0.5) * 4 }, { x: (rng() - 0.5) * 2 * k, y: (rng() - 0.5) * k, z: (rng() - 0.5) * 2 * k });
    bang(game, p, 0.9 * k);
  };
  return {
    start() {
      game.say('Under the gold, a wire. Something goes click, deep in the rock, and then you can hear it, coming up the stair: fizzing. The war chest was wired to the powder in the cellar.', 9);
      rouse(game);
    },
    restart() { run.timer = TIME; fired = blasts.findIndex((b) => b < TIME - 25); if (fired < 0) fired = 0; },
    update(dt) {
      if (gone) return;
      run.timer -= dt;
      // the fuse, burning along the cellar floor towards the kegs
      const k = 1 - Math.max(0, run.timer) / TIME, keg = powder.find((e) => !e.removed);
      if (keg && Math.random() < dt * 20) { const p = keg.body.translation(); game.fx.bit({ x: p.x + (1 - k) * 8, y: p.y + 0.1, z: p.z + (1 - k) * 10 }, '*', COLOR.FIRE, 0.25, { x: (Math.random() - 0.5) * 2, y: 1.5, z: (Math.random() - 0.5) * 2 }, 0, 4); }
      // bits of the fort going up first, closer and closer together
      while (fired < blasts.length && run.timer < blasts[fired]) { fired++; const left = fort.filter((e) => !e.removed && e.type !== 'dynamic'); blowUp(left[Math.floor(rng() * left.length)]); }
      // and rock coming down off the cliff
      if (run.timer < 45 && (falls -= dt) <= 0) { falls = 0.35 + rng() * 0.6; rockfall(world, game, rng, { top: (ctx.top ?? 54) + 2 }); }
      if (run.timer > 0) return;
      // and then all of it
      if (!run.away) {
        run.timer = 0;
        bang(game, ctx.prize, 3);
        game.combat.hurtPlayer(999, 'The powder goes up, and the crag with it, and you with the crag.');
        return;
      }
      gone = true;
      for (const keg of powder) if (!keg.removed) world.remove(keg);
      // (gone, all of it: and what comes down is a few great lumps of it, thrown far)
      for (const ent of fort) if (!ent.removed) { const p = mid(ent); world.remove(ent); if (rng() < 0.35) chunk(p); }
      for (let i = 0; i < 6; i++) bang(game, { x: ctx.prize.x + (rng() - 0.5) * 60, y: ctx.prize.y + rng() * 20, z: ctx.prize.z + (rng() - 0.5) * 40 }, 3);
      game.say('Behind you the crag goes up. The keep lifts off the top of it in one piece, comes apart in the air, and comes down in the forest, burning, a piece at a time.', 12);
    },
    away() {
      run.timer = Math.min(run.timer, 7); // (so that you are still near enough to see it)
      game.say('She stands out of the cove. Back on the crag, the fizzing is still going.', 6);
    },
  };
}

// ---- the fire --------------------------------------------------------------------------------

function fire(ctx, run) {
  const { world, game } = ctx;
  const rng = mulberry32(13);
  const trees = ctx.trees.filter((e) => !e.removed).map((ent) => { const t = ent.body.translation(); return { ent, x: t.x, z: t.z, lit: -1, felled: false, jitter: rng() * 14 }; });
  let front = null, sparks = 2, heat = 0, told = 0;
  const wooden = (list) => list.filter((e) => e && !e.removed && e.flammable >= 1);
  const light = (ent) => { if (ent && !ent.removed && !(ent.burn > 0)) game.fire.ignite(ent); };
  return {
    checkpoint: { ...ctx.gate },
    start() {
      game.say('Your elbow catches the warlord\'s candles. They go over into the rushes on the floor, and the rushes go up at once, and then the floor under them.', 9);
      for (const e of wooden(ctx.keep)) light(e);
      for (const e of [...world.entities.values()]) if (e.name === 'candelabra' || e.name === 'the banner' || e.name === 'a turret roof') light(e);
      rouse(game);
    },
    update(dt) {
      const t = run.t;
      // the barracks, the roofs, the gate: a few seconds later
      if (t > 8 && t - dt <= 8) for (const e of [...world.entities.values()]) if (['the barracks', 'the barracks roof', 'a tower roof', 'the gate', 'the gantry', 'the hoist hut', 'a bunk'].includes(e.name)) light(e);
      // and then the wind takes it over the edge, and south through the trees, faster than walking
      if (t > 14) {
        if (front === null) { front = -64; game.say('Sparks go up off the burning keep in a column, and the wind leans it south, over the cliff, and down into the trees.', 8); }
        front += dt * 3.2;
        for (const tr of trees) if (tr.lit < 0 && tr.z < front - tr.jitter) { tr.lit = t; light(tr.ent); }
        // sparks run on ahead of it: a tree catches here and there, nearer you than the front is
        if ((sparks -= dt) <= 0) {
          sparks = 1.1 + rng();
          const me = game.player.position;
          const ahead = trees.filter((tr) => tr.lit < 0 && tr.z > me.z + 6 && tr.z < me.z + 45 && Math.abs(tr.x - me.x) < 30);
          if (ahead.length) { const tr = ahead[Math.floor(rng() * ahead.length)]; tr.lit = t; light(tr.ent); }
        }
      }
      // a tree that has been burning a while comes down, which way it likes
      const me = game.player.position;
      heat = 0;
      for (const tr of trees) {
        if (tr.lit < 0 || tr.ent.removed) continue;
        if (!tr.felled && t - tr.lit > 6 + tr.jitter * 0.4 && tr.jitter < 7) {
          tr.felled = true;
          const a = rng() * 6.3;
          loose(world, tr.ent, { x: 0, y: 0, z: 0 }, { x: Math.cos(a) * 0.9, y: 0, z: Math.sin(a) * 0.9 });
        }
        const d = Math.hypot(me.x - tr.x, me.z - tr.z);
        if (d < 4) heat = Math.max(heat, 1 - d / 4);
        if (Math.random() < dt * 2) game.fx.bit({ x: tr.x + (rng() - 0.5) * 3, y: tr.ent.body.translation().y + 6 + rng() * 6, z: tr.z + (rng() - 0.5) * 3 }, rng() < 0.5 ? '.' : ':', COLOR.SOFT, 3, { x: 0.6, y: 2.2, z: 1 }); // (smoke)
      }
      if (heat > 0 && !run.away) { const say = heat > 0.4 && run.t - told > 4; if (say) told = run.t; game.combat.hurtPlayer(heat * 3 * dt, say ? 'The heat off the burning trees is too much to stand near.' : null); }
    },
    away() { game.say('She stands out of the cove. Behind her the whole island is burning, from the beach to the top of the crag, and the smoke goes up into the sky like a second crag.', 10); },
  };
}

// ---- the dragon ------------------------------------------------------------------------------

function wyrm(ctx, run) {
  const { world, game, height: H } = ctx;
  const rng = mulberry32(17);
  const pos = new THREE.Vector3(ctx.prize.x + 40, ctx.prize.y + 70, ctx.prize.z - 260), ahead = new THREE.Vector3();
  let mode = 'arriving', k = 0, wait = 0, pass = null, breathed = 0;
  const ent = world.addConvex({ name: 'the dragon', position: pos.toArray(), pieces: dragon(1.9), anchored: false, toughness: 4000, noShadow: true, icons: [[' __/^\\__ ', '<__ o __>', '   \\_/   '], ['~^v^~'], ['v']], iconCull: 0.03, sliceable: false });
  for (const piece of ent.pieces) piece.collider.setEnabled(false);
  flap(ent, 1.9);
  /** A run at a point: in from far off along a heading, down low over it, breathing, and up and away. */
  const plan = (at) => {
    // (at you, it comes along the face of the crag, not through it: across the line from you to the fort)
    const across = Math.atan2(at.x - ctx.prize.x, at.z - ctx.prize.z) + Math.PI / 2 + (rng() < 0.5 ? 0 : Math.PI) + (rng() - 0.5) * 0.9;
    const a = run.away ? rng() * 6.3 : across, dir = new THREE.Vector3(Math.sin(a), 0, Math.cos(a)), g = Math.max(H(at.x, at.z), at.y - 1);
    const from = new THREE.Vector3(at.x, g + 70, at.z).addScaledVector(dir, -150), to = new THREE.Vector3(at.x, g + 80, at.z).addScaledVector(dir, 150);
    return { curve: new THREE.QuadraticBezierCurve3(from, new THREE.Vector3(at.x, Math.max(g, at.y - 1) + 4, at.z), to), secs: 7.5, at: { ...at }, dir };
  };
  const breath = (p) => {
    // fire falls from its mouth; where it lands, it burns
    const drop = game.fire.drop({ x: p.x + (rng() - 0.5) * 2, y: p.y - 2, z: p.z + (rng() - 0.5) * 2 }, 0.22);
    drop.body.setLinvel({ x: (rng() - 0.5) * 3, y: -16, z: (rng() - 0.5) * 3 }, true);
    game.fire.ignite(drop);
    game.fx.bit({ x: p.x, y: p.y - 1.5, z: p.z }, rng() < 0.5 ? '*' : '^', COLOR.FIRE, 0.7, { x: 0, y: -12, z: 0 });
    const me = game.player.eye;
    // (unless there is something over you)
    if (Math.hypot(me.x - p.x, me.z - p.z) < 4.5 && me.y < p.y && !world.physics.castRay(new world.R.Ray(me, { x: 0, y: 1, z: 0 }), p.y - me.y - 2, true, undefined, QUERY_SOLID)) game.combat.hurtPlayer(0.6, 'Dragonfire!');
  };
  return {
    start() { game.say('A roar, from out over the sea, that you feel in your teeth. Something has come back for its gold.', 8); rouse(game); },
    restart() { mode = 'circling'; wait = 6; },
    update(dt) {
      const me = game.player.position;
      if (mode === 'arriving' || mode === 'circling') {
        // round and round, high up, over wherever you are
        k += dt * 0.35;
        const c = run.away ? ctx.prize : me;
        ahead.set(c.x + Math.cos(k) * 75, Math.max(c.y + 30, ctx.prize.y + 4) + Math.sin(k * 2) * 8, c.z + Math.sin(k) * 75); // (low enough to be seen for what it is, high enough to clear the crag)
        pos.lerp(ahead, Math.min(1, dt * (mode === 'arriving' ? 0.6 : 1.4)));
        if (mode === 'arriving' && (pos.distanceTo(ahead) < 70 || run.t > 6)) { mode = 'circling'; wait = 2; }
        if (mode === 'circling' && (wait -= dt) <= 0) {
          pass = plan(run.away ? { x: ctx.prize.x + (rng() - 0.5) * 50, y: ctx.prize.y, z: ctx.prize.z + (rng() - 0.5) * 40 } : { x: me.x, y: me.y - 0.85, z: me.z });
          mode = 'diving'; k = 0;
          game.say(run.away ? `It goes down on ${ctx.where ?? 'the crag'}, and ${ctx.where ?? 'the crag'} burns.` : 'It folds its wings, and comes down at you.', 3);
        }
      } else {
        k += dt / pass.secs;
        pass.curve.getPoint(Math.min(1, k), ahead);
        pos.copy(ahead);
        if (k > 0.36 && k < 0.64 && (breathed -= dt) <= 0) { breathed = 0.04; breath(pos); }
        if (k >= 1) { mode = 'circling'; wait = run.away ? 2 : 5 + rng() * 4; k = Math.atan2(pos.z - me.z, pos.x - me.x); }
      }
      pass?.curve.getPoint(Math.min(1, k + 0.02), ahead);
      const look = mode === 'diving' ? ahead : new THREE.Vector3(pos.x - Math.sin(k), pos.y, pos.z + Math.cos(k));
      ent.body.setTranslation(pos, false);
      const yaw = Math.atan2(look.x - pos.x, look.z - pos.z);
      ent.body.setRotation({ x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) }, false);
      world._syncOne(ent);
    },
    away() { game.say(`It doesn't follow you out to sea. It goes back to ${ctx.where ?? 'the crag'}, and takes what is left of its temper out on that.`, 9); },
  };
}
