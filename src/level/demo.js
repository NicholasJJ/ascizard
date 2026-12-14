// A small sandbox with one set-piece for each spell.
// The player starts at the origin looking down -z.
import { FLAG, GROUP, groups } from '../world/World.js';
import { boxPoints, prismPoints, rockPoints, mulberry32 } from '../world/shapes.js';
import { COLOR } from '../config.js';

export function buildDemo(world) {
  const rng = mulberry32(11);

  world.addConvex({
    name: 'ground',
    pieces: [boxPoints(800, 2, 800, 0, -1, 0)],
    cuboid: [400, 1, 400, 0, -1, 0],
    sliceable: false,
    backdrop: true,
    flags: FLAG.NO_DEPTH | FLAG.DOTS,
  });

  // --- indent puzzle: a walled yard whose only door is blocked by a crate ----
  // You can't shove the crate by walking into it, and it can't be cut. Back
  // away until it fits on one line of text, put the caret left of it, and
  // indent the line.
  const T = 0.5, HGT = 2.6;
  world.addConvex({
    name: 'yard wall',
    sliceable: false,
    pieces: [
      boxPoints(4.5, HGT, T, -2.75, HGT / 2, -12), // front, left of the door
      boxPoints(4.5, HGT, T, 2.75, HGT / 2, -12), // front, right of the door
      boxPoints(1.0, 0.6, T, 0, 2.3, -12), // lintel
      boxPoints(10.5, HGT, T, 0, HGT / 2, -24),
      boxPoints(T, HGT, 12, -5, HGT / 2, -18),
      boxPoints(T, HGT, 12, 5, HGT / 2, -18),
    ],
  });
  // The crate is iron: it can't be cut or slid apart, only moved as a whole.
  world.addConvex({ name: 'iron crate', type: 'dynamic', sliceable: false, pieces: [boxPoints(0.7, 0.7, 0.7)], position: [0, 0.36, -12.72], density: 0.6 });
  pickup(world, '@', [3, 1.1, -20]); // tucked out of sight of the doorway

  // --- glyph spell: a water glyph to pick up and a basin to fill -------------
  pickup(world, '#', [-2.5, 1.1, -5]);
  world.addConvex({
    name: 'basin',
    position: [-7, 0, -8],
    pieces: [
      boxPoints(2.6, 0.6, 0.3, 0, 0.3, -1.15),
      boxPoints(2.6, 0.6, 0.3, 0, 0.3, 1.15),
      boxPoints(0.3, 0.6, 2.0, -1.15, 0.3, 0),
      boxPoints(0.3, 0.6, 2.0, 1.15, 0.3, 0),
    ],
  });

  // --- erase spell: a tower with an archer on top ----------------------------
  world.addConvex({
    name: 'tower',
    position: [-15, 0, -27],
    density: 2,
    pieces: [boxPoints(3, 10, 3, 0, 5, 0), boxPoints(4.2, 1.2, 4.2, 0, 10.6, 0)],
  });
  const archer = world.addConvex({
    name: 'archer',
    type: 'dynamic',
    position: [-14, 11.2 + 0.68, -25.7],
    pieces: [boxPoints(0.6, 1.3, 0.6)],
  });
  archer.update = archerAI;
  archer.cool = 3;
  archer.homeY = 11.85;

  world.addConvex({
    name: 'round tower',
    position: [14, 0, -30],
    density: 2,
    pieces: [prismPoints(1.8, 1.5, 11, 16, 0), prismPoints(2.3, 2.3, 1, 16, 11)],
  });

  // loose crates to cut up / push around
  for (const [x, y] of [[5.6, 0.36], [6.4, 0.36], [6.0, 1.08]]) {
    world.addConvex({ name: 'wooden crate', type: 'dynamic', pieces: [boxPoints(0.7, 0.7, 0.7)], position: [x, y, -6], density: 0.6 });
  }

  // --- scenery, mostly so that moving around reads as movement ---------------
  const clear = (x, z) => {
    if (Math.abs(x) < 9 && z > -30 && z < 45) return false; // the lane to the yard door
    if (Math.hypot(x + 15, z + 27) < 7 || Math.hypot(x - 14, z + 30) < 6) return false;
    if (Math.hypot(x + 7, z + 8) < 5 || Math.hypot(x - 6, z + 6) < 3) return false;
    return true;
  };
  for (let i = 0, placed = 0; placed < 18 && i < 400; i++) {
    const x = (rng() * 2 - 1) * 70, z = 40 - rng() * 120;
    if (!clear(x, z)) continue;
    const s = 0.8 + rng() * 0.7;
    world.addConvex({
      name: 'tree',
      position: [x, 0, z],
      pieces: [prismPoints(0.22 * s, 0.18 * s, 2.2 * s, 8, 0), prismPoints(1.3 * s, 0, 3.6 * s, 12, 1.9 * s)],
    });
    placed++;
  }
  for (let i = 0, placed = 0; placed < 12 && i < 400; i++) {
    const x = (rng() * 2 - 1) * 55, z = 35 - rng() * 100;
    if (!clear(x, z)) continue;
    const s = 0.5 + rng() * 1.2;
    world.addConvex({ name: 'rock', position: [x, 0, z], pieces: [rockPoints(rng, s, s * 0.7, s * 0.9)] });
    placed++;
  }
}

/** A floating glyph; walk into it to learn the glyph. */
function pickup(world, glyph, pos) {
  let t = 0;
  world.addGhost({
    name: `the glyph ${glyph}`,
    glyph,
    size: 0.32,
    color: glyph === '#' ? COLOR.WATER : COLOR.INK,
    position: pos,
    update(ent, dt, w) {
      t += dt;
      ent.group.rotation.y = t * 1.5;
      ent.group.position.y = pos[1] + Math.sin(t * 2) * 0.12;
      const p = w.game.player.position;
      if (Math.hypot(p.x - pos[0], p.z - pos[2]) < 1.2 && Math.abs(p.y - pos[1]) < 2) {
        w.game.learn(glyph);
        w.dead.push(ent);
      }
    },
  });
}

function archerAI(ent, dt, world) {
  const game = world.game;
  const t = ent.body.translation();
  const q = ent.body.rotation();
  const upY = 1 - 2 * (q.x * q.x + q.z * q.z);
  if (upY < 0.6 || t.y < ent.homeY - 1.2) {
    ent.update = null;
    ent.name = 'fallen archer';
    game.say('The archer tumbles from the tower.', 6);
    return;
  }
  ent.cool -= dt;
  if (ent.cool > 0) return;
  const e = game.player.eye;
  const from = { x: t.x, y: t.y + 0.45, z: t.z };
  const dx = e.x - from.x, dy = e.y - 0.3 - from.y, dz = e.z - from.z;
  const dist = Math.hypot(dx, dy, dz);
  if (dist > 50) { ent.cool = 0.5; return; }
  ent.cool = 4;
  const speed = 22, gScale = 0.25;
  const time = dist / speed;
  const ay = dy + 0.5 * 9.81 * gScale * time * time; // lob it a little
  const len = Math.hypot(dx, ay, dz);
  const dir = { x: dx / len, y: ay / len, z: dz / len };
  world.addBall({
    name: 'arrow',
    radius: 0.2,
    visualScale: 1.3,
    glyph: '*',
    color: COLOR.DANGER,
    position: { x: from.x + dir.x * 0.9, y: from.y + dir.y * 0.9, z: from.z + dir.z * 0.9 },
    linvel: { x: dir.x * speed, y: dir.y * speed, z: dir.z * speed },
    gravityScale: gScale,
    ccd: true,
    life: 5,
    pushable: false,
    groups: groups(GROUP.PROJECTILE, GROUP.WORLD),
    update: arrowAI,
  });
}

function arrowAI(ent, dt, world) {
  const p = ent.body.translation();
  const e = world.game.player.eye;
  if (Math.hypot(p.x - e.x, p.y - (e.y - 0.5), p.z - e.z) < 0.8) {
    world.game.onHit();
    ent.update = null;
    world.dead.push(ent);
    return;
  }
  const v = ent.body.linvel();
  if (Math.hypot(v.x, v.y, v.z) < 6) ent.life = Math.min(ent.life, 0.3); // it hit something
}
