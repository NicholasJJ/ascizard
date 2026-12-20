// Things that fight back.
//
// A creature is one dynamic body made of named convex parts ("legL", "head").
// Spells cut it like anything else; what matters afterwards is which parts are
// still attached. Each kind says what losing a part does to it.
import * as THREE from 'three';
import { boxPoints, ellipsoidPoints, rotatePoints, offsetPoints as at } from '../world/shapes.js';
import { QUERY_SOLID, GROUP, groups } from '../world/World.js';
import { COLOR } from '../config.js';
import { addLegs } from './legs.js';
import { cling, crawl, fall, letGo } from './climb.js';

const TURN = 7; // radians per second
const SEE_EVERY = 0.15;
const ALERT = 8; // metres within which one creature noticing you rouses the others
const SENSE = 1.1; // metres: this close it knows you are there, whichever way it faces
const SUSPICIOUS = 0.3; // awareness at which it starts looking for what bothered it
const FORGET = 7; // seconds without sight of you before it gives up the hunt
const LUNGE_GAP = 2.5; // seconds between one creature starting a lunge and the next being allowed to

/** Name the part a piece belongs to (and, for a piece that is posed, the bone that moves it). */
const part = (name, points, bone) => { points.part = name; if (bone) points.bone = bone; return points; };

/** A box-section beam from a to b ([x, y, z]), running a little past both ends so joints overlap. */
function beam(a, b, thick, over = 0.04) {
  const A = new THREE.Vector3(...a), B = new THREE.Vector3(...b);
  const len = A.distanceTo(B) + over * 2;
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), B.clone().sub(A).normalize());
  const mid = A.add(B).multiplyScalar(0.5);
  return boxPoints(thick, len, thick).map((p) => p.applyQuaternion(q).add(mid));
}

// ---- goblin ----------------------------------------------------------------------

function goblinModel() {
  const arm = (side, swing) => at(rotatePoints(boxPoints(0.1, 0.55, 0.11, 0, -0.275, 0), 'x', swing), side * 0.26, 0.95, 0);
  const ear = (side) => at(rotatePoints(boxPoints(0.17, 0.05, 0.03), 'z', side * 0.45), side * 0.23, 1.16, 0);
  return [
    part('legL', boxPoints(0.14, 0.52, 0.16, -0.11, 0.26, 0)),
    part('legR', boxPoints(0.14, 0.52, 0.16, 0.11, 0.26, 0)),
    part('torso', boxPoints(0.44, 0.5, 0.26, 0, 0.73, 0)),
    part('head', at(ellipsoidPoints(0.17, 0.16, 0.17), 0, 1.1, 0.02)),
    part('head', ear(-1)),
    part('head', ear(1)),
    part('head', boxPoints(0.05, 0.05, 0.1, 0, 1.08, 0.2)), // nose
    part('armL', arm(-1, 0.15)),
    part('armR', arm(1, -1.0)), // sword arm, held out in front
    part('sword', boxPoints(0.035, 0.7, 0.08, 0.26, 0.98, 0.48)),
    part('sword', boxPoints(0.2, 0.04, 0.06, 0.26, 0.68, 0.48)), // crossguard
  ];
}

export const GOBLIN = {
  kind: 'goblin',
  model: goblinModel,
  icons: [[' o ', '/H\\', '/ \\'], ['g']],
  hp: 30,
  toughness: 950,
  partTough: { head: 2, sword: 5 },
  core: ['torso'],
  flammable: 0.5,
  // senses: how far it sees, the full angle of what it can see in front of it, and how sharp its ears are
  sight: 15,
  fov: 2.3,
  hearing: 1,
  eye: 1.1,
  shouts: ['Oi! You!', 'Prisoner!', 'Get it!'],
  speed: 2.3,
  // how it fights: keeps `standoff` metres away, then lunges in at `lunge` x its speed
  standoff: 4.5,
  lunge: 3,
  // windup = the warning before a lunge (it turns red); rest = how long it hangs back after one
  attack: { reach: 1.5, damage: 4, windup: 0.6, rest: 4.5, text: "The goblin's blade bites into you." },
  limbs: { head: { vital: true }, legL: { bonus: 5 }, legR: { bonus: 5 }, armL: { bonus: 4 }, armR: { bonus: 4 } },
  vitalText: () => 'The goblin loses its head.',
  /** Work out what it can still do from what it has lost. Returns something to tell the player. */
  adapt(c) {
    const lost = (p) => c.limbs[p].lost;
    const legs = (lost('legL') ? 0 : 1) + (lost('legR') ? 0 : 1);
    const msg = [];
    const speed = [0.45, 1.0, 2.3][legs];
    if (speed !== c.speed) msg.push(legs ? 'The goblin hops on, slower, on one leg.' : 'The goblin drags itself along the floor.');
    c.speed = speed;
    if (lost('armR') && c.attack.reach > 1) {
      c.attack = { reach: 0.95, damage: 2, windup: 0.6, rest: 4, text: 'The goblin sinks its teeth into you.' };
      msg.push('Its sword arm falls away. It bares its teeth instead.');
    }
    return msg.join(' ');
  },
  chunkName(chunk) {
    const p = mainPart(chunk);
    const what = { legL: 'leg', legR: 'leg', armL: 'arm', armR: 'sword arm', head: 'head', sword: 'sword', torso: 'half' }[p] ?? 'piece';
    return p === 'sword' ? "goblin's sword" : `severed goblin ${what}`;
  },
};


/**
 * A goblin with a bow, at a post it doesn't leave (the top of a tower, a wall):
 * it sees a long way, and shoots instead of closing in. Knock its post out from
 * under it and it comes down with it.
 */
function archerModel() {
  const body = goblinModel().filter((p) => p.part !== 'sword' && p.part !== 'armR');
  const bow = [];
  for (let i = 0; i < 6; i++) { // a bow, held out in front: a curve of short staves
    const a0 = -0.9 + (i * 1.8) / 6, a1 = -0.9 + ((i + 1) * 1.8) / 6;
    const p0 = [0.22, 0.98 + Math.sin(a0) * 0.5, 0.42 + Math.cos(a0) * 0.12 - 0.12], p1 = [0.22, 0.98 + Math.sin(a1) * 0.5, 0.42 + Math.cos(a1) * 0.12 - 0.12];
    bow.push(part('bow', beam(p0, p1, 0.035, 0.01)));
  }
  return [...body, part('armR', at(rotatePoints(boxPoints(0.1, 0.55, 0.11, 0, -0.275, 0), 'x', -1.4), 0.26, 0.95, 0)), ...bow];
}

export const ARCHER = {
  ...GOBLIN,
  kind: 'goblin archer',
  model: archerModel,
  partTough: { head: 2, bow: 3 },
  sight: 30,
  fov: 2.6,
  shouts: ['Up there! No - down there!', 'Intruder!', 'In the trees!'],
  ranged: { every: 2.4, speed: 30, damage: 3, text: 'An arrow finds you!' },
  limbs: { head: { vital: true }, legL: { bonus: 5 }, legR: { bonus: 5 }, armL: { bonus: 4 }, armR: { bonus: 4 } },
  adapt(c) {
    const msg = GOBLIN.adapt.call(this, c);
    if (c.limbs.armR.lost && c.ranged !== false) { c.ranged = false; return 'Its drawing arm falls away. It has nothing to shoot with now.'; }
    return msg;
  },
  chunkName(chunk) { return mainPart(chunk) === 'bow' ? "goblin's bow" : GOBLIN.chunkName(chunk); },
};

// ---- kobold ----------------------------------------------------------------------
//
// Lanky, stooped and quick: long thin legs, long arms that hang to its knees
// (a spear in one, claws on both), a snouted head with horns, and a long tail
// in four pieces. Every piece of the tail can be cut off; each one gone leaves
// it worse balanced, and slower. (The crag's: level/crag.js.)

const TAIL = ['tail0', 'tail1', 'tail2', 'tail3'];

function koboldModel() {
  const pieces = [];
  // legs: hip, a knee out in front, and the foot back under it, with long toes forward
  for (const [name, sx] of [['legL', -1], ['legR', 1]]) {
    const hip = [sx * 0.1, 0.86, -0.02], knee = [sx * 0.12, 0.48, 0.13], ankle = [sx * 0.11, 0.1, -0.06];
    pieces.push(part(name, beam(hip, knee, 0.09)), part(name, beam(knee, ankle, 0.07)), part(name, boxPoints(0.08, 0.06, 0.24, sx * 0.11, 0.03, 0.04)));
  }
  // a narrow body, leaning forward
  pieces.push(part('torso', at(rotatePoints(boxPoints(0.3, 0.5, 0.2), 'x', 0.3), 0, 1.1, 0.06)));
  pieces.push(part('torso', boxPoints(0.24, 0.16, 0.18, 0, 0.86, -0.01))); // (its hips)
  // the head, well forward on a thin neck: a skull, a long snout, two horns swept back
  pieces.push(part('head', beam([0, 1.3, 0.15], [0, 1.45, 0.24], 0.08)));
  pieces.push(part('head', at(ellipsoidPoints(0.11, 0.1, 0.12), 0, 1.5, 0.26)));
  pieces.push(part('head', boxPoints(0.09, 0.07, 0.2, 0, 1.46, 0.44)));
  for (const sx of [-1, 1]) pieces.push(part('head', beam([sx * 0.06, 1.58, 0.22], [sx * 0.1, 1.7, 0.04], 0.035, 0.01)));
  // arms: shoulder, elbow, a hand down by the knee, and claws
  for (const [name, sx, reach] of [['armL', -1, 0.12], ['armR', 1, 0.34]]) {
    const sh = [sx * 0.13, 1.27, 0.1], el = [sx * 0.27, 0.96, 0.14 + reach * 0.4], hand = [sx * 0.26, 0.66, 0.2 + reach]; // (the shoulder inside the body, or a cut anywhere would leave the arm loose)
    pieces.push(part(name, beam(sh, el, 0.07)), part(name, beam(el, hand, 0.06)));
    for (const k of [-1, 0, 1]) pieces.push(part(name, beam(hand, [hand[0] + k * 0.035, hand[1] - 0.12, hand[2] + 0.05], 0.022, 0.005)));
  }
  // a spear, in the right hand, held low and pointing ahead
  pieces.push(part('spear', beam([0.26, 0.5, -0.3], [0.26, 0.82, 1.25], 0.04, 0)));
  pieces.push(part('spear', beam([0.26, 0.8, 1.2], [0.26, 0.86, 1.45], 0.07, 0)));
  // the tail: down from the hips, along the ground behind, and the tip curling up
  const path = [[0, 0.84, -0.1], [0, 0.66, -0.46], [0, 0.46, -0.84], [0, 0.36, -1.22], [0, 0.46, -1.56]];
  TAIL.forEach((name, k) => pieces.push(part(name, beam(path[k], path[k + 1], 0.12 - k * 0.022, 0.03))));
  return pieces;
}

export const KOBOLD = {
  kind: 'kobold',
  model: koboldModel,
  icons: [['  o>', ' /|\\', '_/ \\'], ['k']],
  hp: 26,
  toughness: 900,
  partTough: { head: 2, spear: 4, tail0: 0.8, tail1: 0.6, tail2: 0.5, tail3: 0.5 },
  core: ['torso'],
  flammable: 0.6,
  sight: 16,
  fov: 2.4,
  hearing: 1.2,
  eye: 1.5,
  shouts: ['Yip! Yip!', 'Thief! Thief!', 'Stick it! Stick it!'],
  speed: 2.7,
  standoff: 5,
  lunge: 3.2,
  attack: { reach: 2.1, damage: 4, windup: 0.55, rest: 4.5, text: "The kobold's spear finds you." },
  limbs: {
    head: { vital: true }, legL: { bonus: 5 }, legR: { bonus: 5 }, armL: { bonus: 4 }, armR: { bonus: 4 },
    ...Object.fromEntries(TAIL.map((t) => [t, { bonus: 2, keep: 0.5 }])),
  },
  vitalText: () => 'The kobold loses its head.',
  adapt(c) {
    const lost = (p) => c.limbs[p].lost;
    const msg = [];
    const legs = (lost('legL') ? 0 : 1) + (lost('legR') ? 0 : 1);
    const tail = TAIL.filter((t) => !lost(t)).length; // (pieces of it it still has)
    const had = c.tailLeft ?? TAIL.length;
    if (tail < had) msg.push(tail ? 'A length of its tail drops off and lies there twitching. The kobold wobbles.' : 'The last of its tail comes off. It reels about, all its balance gone.');
    c.tailLeft = tail;
    const speed = this.speed * [0.2, 0.45, 1][legs] * (0.55 + 0.45 * (tail / TAIL.length));
    if (legs < (c.legsLeft ?? 2)) msg.push(legs ? 'The kobold hops on, on one long leg.' : 'The kobold drags itself along on its long arms.');
    c.legsLeft = legs;
    c.speed = speed;
    if (lost('armR') && c.attack.reach > 1.5) {
      c.attack = lost('armL')
        ? { reach: 0.9, damage: 2, windup: 0.6, rest: 4, text: 'The kobold snaps at you with its snout.' }
        : { reach: 1.5, damage: 3, windup: 0.5, rest: 4, text: 'The kobold rakes you with its claws.' };
      msg.push(lost('armL') ? 'Its spear arm falls away. It has only its teeth now.' : 'Its spear arm falls away. It comes at you with the claws of the other.');
    } else if (lost('armL') && lost('armR') && c.attack.reach > 1) {
      c.attack = { reach: 0.9, damage: 2, windup: 0.6, rest: 4, text: 'The kobold snaps at you with its snout.' };
      msg.push('No arms left. It snaps at you instead.');
    }
    return msg.join(' ');
  },
  chunkName(chunk) {
    const p = mainPart(chunk);
    if (p === 'spear') return "kobold's spear";
    if (TAIL.includes(p)) return 'twitching length of kobold tail';
    const what = { legL: 'leg', legR: 'leg', armL: 'arm', armR: 'spear arm', head: 'head', torso: 'half' }[p] ?? 'piece';
    return `severed kobold ${what}`;
  },
};

/** A kobold with a bow, at a post it doesn't leave (a watchtower, a wall), as the goblin archer is. */
function koboldArcherModel() {
  const body = koboldModel().filter((p) => p.part !== 'spear');
  const bow = [];
  for (let i = 0; i < 6; i++) {
    const a0 = -0.9 + (i * 1.8) / 6, a1 = -0.9 + ((i + 1) * 1.8) / 6;
    const p0 = [0.26, 1.15 + Math.sin(a0) * 0.5, 0.62 + Math.cos(a0) * 0.12 - 0.12], p1 = [0.26, 1.15 + Math.sin(a1) * 0.5, 0.62 + Math.cos(a1) * 0.12 - 0.12];
    bow.push(part('bow', beam(p0, p1, 0.035, 0.01)));
  }
  return [...body, ...bow];
}

export const KOBOLD_ARCHER = {
  ...KOBOLD,
  kind: 'kobold archer',
  model: koboldArcherModel,
  partTough: { ...KOBOLD.partTough, bow: 3 },
  sight: 30,
  fov: 2.6,
  shouts: ['Yip! Down there!', 'Intruder! Intruder!', 'In the trees!'],
  ranged: { every: 2.4, speed: 30, damage: 3, text: 'An arrow finds you!' },
  adapt(c) {
    const msg = KOBOLD.adapt.call(this, c);
    if (c.limbs.armR.lost && c.ranged !== false) { c.ranged = false; return 'Its drawing arm falls away. It has nothing to shoot with now.'; }
    return msg;
  },
  chunkName(chunk) { return mainPart(chunk) === 'bow' ? "kobold's bow" : KOBOLD.chunkName(chunk); },
};

// ---- spiders ---------------------------------------------------------------------
//
// One build at any size: a giant one to fight, and little ones that come with it.

const SPIDER_LEGS = ['leg0', 'leg1', 'leg2', 'leg3', 'leg4', 'leg5', 'leg6', 'leg7'];

/**
 * Four legs a side, fanned from front to back; each goes up to a knee and down
 * to a foot. Neighbouring legs step in opposite sets, and so do the two legs
 * of a pair, so there are always four feet on the ground. `s` = size.
 */
function spiderJoints(s) {
  const fan = [1.05, 0.4, -0.25, -0.9]; // radians forward of straight out sideways
  const joints = [];
  for (const side of [-1, 1]) {
    for (let i = 0; i < 4; i++) {
      const dx = side * Math.cos(fan[i]), dz = Math.sin(fan[i]);
      const hip = [side * 0.16, 0.52, 0.08 + dz * 0.12];
      const n = joints.length;
      joints.push({
        part: `leg${n}`, upper: `leg${n}u`, lower: `leg${n}l`,
        hip: hip.map((v) => v * s),
        knee: [hip[0] + dx * 0.42, 0.86, hip[2] + dz * 0.42].map((v) => v * s),
        foot: [hip[0] + dx * 0.88, 0, hip[2] + dz * 0.88].map((v) => v * s),
        set: (i + (side > 0 ? 1 : 0)) % 2,
        front: i === 0,
      });
    }
  }
  return joints;
}

function spiderModel(s, joints) {
  const pieces = [
    part('abdomen', at(ellipsoidPoints(0.36 * s, 0.29 * s, 0.44 * s), 0, 0.56 * s, -0.46 * s)),
    part('thorax', at(ellipsoidPoints(0.25 * s, 0.19 * s, 0.3 * s), 0, 0.5 * s, 0.1 * s)),
    part('fangs', boxPoints(0.05 * s, 0.2 * s, 0.06 * s, -0.08 * s, 0.36 * s, 0.36 * s)),
    part('fangs', boxPoints(0.05 * s, 0.2 * s, 0.06 * s, 0.08 * s, 0.36 * s, 0.36 * s)),
  ];
  // each leg is two segments, each on a bone of its own so the leg can step (see legs.js)
  for (const j of joints) {
    pieces.push(part(j.part, beam(j.hip, j.knee, 0.07 * s, 0.04 * s), j.upper), part(j.part, beam(j.knee, j.foot, 0.06 * s, 0.04 * s), j.lower));
  }
  return pieces;
}

/**
 * A kind of spider. o: { kind, scale, hp, toughness, speed, sight, standoff,
 * lunge, attack, stumps (its attack once the fangs are gone), bonus: { leg, abdomen, fangs }, icons,
 * legTough (how much tougher than its body its legs are, volume for volume) }
 */
function spiderKind(o) {
  const s = o.scale;
  const joints = spiderJoints(s);
  return {
    kind: o.kind,
    scale: s,
    model: () => spiderModel(s, joints),
    joints,
    icons: o.icons,
    hp: o.hp,
    toughness: o.toughness,
    partTough: Object.fromEntries([...SPIDER_LEGS.map((l) => [l, o.legTough]), ['thorax', 2.5], ['fangs', 4]]),
    core: ['thorax', 'abdomen'],
    flammable: 0.8,
    // poor eyes, but it feels footsteps through the floor
    sight: o.sight,
    fov: 3.4,
    hearing: 1.6,
    eye: 0.6 * s,
    top: 0.95 * s, // where the ? and ! go: just over its knees
    speed: o.speed,
    standoff: o.standoff,
    lunge: o.lunge,
    attack: o.attack,
    limbs: {
      thorax: { vital: true },
      abdomen: { bonus: o.bonus.abdomen },
      fangs: { bonus: o.bonus.fangs },
      // a walking leg is no use once it can't reach the floor: lose the lower half of the shin and it's gone
      ...Object.fromEntries(SPIDER_LEGS.map((l) => [l, { bonus: o.bonus.leg, keep: 0.8 }])),
    },
    vitalText: () => `The ${o.kind} is cut in two.`,
    adapt(c) {
      const legs = SPIDER_LEGS.filter((l) => !c.limbs[l].lost).length;
      const msg = [];
      const speed = legs <= 1 ? 0.25 : o.speed * (legs / 8) ** 1.4;
      if (speed < c.speed - 1e-6) msg.push(legs <= 1 ? `The ${o.kind} can only twitch where it lies.` : `The ${o.kind} scuttles on ${legs} legs, slower.`);
      c.speed = speed;
      if (c.limbs.fangs.lost && c.attack !== o.stumps) {
        c.attack = o.stumps;
        msg.push('Its fangs are gone.');
      }
      return msg.join(' ');
    },
    chunkName(chunk) {
      const p = mainPart(chunk);
      return `severed ${o.kind} ${p.startsWith('leg') ? 'leg' : p === 'fangs' ? 'fang' : p}`;
    },
  };
}

/**
 * The giant spider: its back is about head height and it is over four metres
 * across the legs. Far too much of it to un-write, or even to slice through
 * the body - but each leg is a target of its own.
 */
export const GIANT_SPIDER = spiderKind({
  kind: 'giant spider',
  scale: 2.2,
  icons: [['/\\/\\(OO)/\\/\\'], ['M']],
  hp: 90,
  toughness: 260,
  legTough: 2.5, // thick legs: at this size a slice through one is a lot of leg
  speed: 3,
  sight: 14,
  standoff: 7,
  lunge: 2.4,
  attack: { reach: 3, damage: 7, windup: 0.9, rest: 5, text: 'The giant spider sinks its fangs into you.' },
  stumps: { reach: 2.8, damage: 3, windup: 0.8, rest: 4.5, text: 'The giant spider batters you with the stumps of its fangs.' },
  bonus: { leg: 8, abdomen: 30, fangs: 6 },
});

/** Its young: the same animal at a quarter of the bulk. Quick, fragile, and never alone. */
export const SPIDERLING = spiderKind({
  kind: 'spiderling',
  scale: 1,
  icons: [['/\\(oo)/\\'], ['m']],
  hp: 16,
  toughness: 260,
  legTough: 5,
  speed: 3.3,
  sight: 10,
  standoff: 5,
  lunge: 2.6,
  attack: { reach: 1.5, damage: 2, windup: 0.7, rest: 4, text: 'The spiderling bites you.' },
  stumps: { reach: 1.3, damage: 1, windup: 0.6, rest: 3.5, text: 'The spiderling batters at you with its stumps.' },
  bonus: { leg: 3, abdomen: 8, fangs: 2 },
});

// ---- rats ---------------------------------------------------------------------------

/**
 * A rat, nose to +z, standing on 0, its rump at the origin's end: the tail comes
 * out of it at (0, 0.1 s, 0). `s` = size (1 is a big rat already). Without its
 * own tail (`tail` false) it is one of the rat king's (ratking.js), whose tail is
 * a tentacle of the king.
 */
export function ratModel(s = 1, tail = true) {
  const pieces = [
    part('body', at(ellipsoidPoints(0.12 * s, 0.1 * s, 0.13 * s), 0, 0.11 * s, 0.08 * s)), // (its haunches)
    part('body', at(ellipsoidPoints(0.1 * s, 0.09 * s, 0.17 * s), 0, 0.12 * s, 0.2 * s)),
    part('head', at(ellipsoidPoints(0.07 * s, 0.065 * s, 0.1 * s), 0, 0.14 * s, 0.38 * s)),
    part('head', at(ellipsoidPoints(0.035 * s, 0.035 * s, 0.06 * s), 0, 0.12 * s, 0.47 * s)), // (the snout)
  ];
  for (const sx of [-1, 1]) {
    pieces.push(part('head', at(ellipsoidPoints(0.035 * s, 0.04 * s, 0.014 * s), sx * 0.05 * s, 0.21 * s, 0.34 * s))); // ears
    pieces.push(part('body', beam([sx * 0.07 * s, 0.1 * s, 0.07 * s], [sx * 0.08 * s, 0, 0.03 * s], 0.035 * s, 0.01))); // back legs
    pieces.push(part('body', beam([sx * 0.05 * s, 0.1 * s, 0.29 * s], [sx * 0.06 * s, 0, 0.32 * s], 0.03 * s, 0.01))); // front
  }
  if (tail) {
    const path = [[0, 0.1, 0.02], [0, 0.05, -0.18], [0.03, 0.02, -0.36], [0.08, 0.02, -0.52]].map((p) => p.map((v) => v * s));
    for (let k = 1; k < path.length; k++) pieces.push(part('tail', beam(path[k - 1], path[k], (0.035 - k * 0.006) * s, 0.01)));
  }
  return pieces;
}

const RAT_S = 1.5; // (cellar rats: the size of a small dog)

/** A rat: quick, fragile, and not alone. Its bite is nothing much; it is that there are so many. */
export const RAT = {
  kind: 'rat',
  model: () => ratModel(RAT_S),
  icons: [['~(__)<'], ['~r'], ['r']],
  hp: 6,
  toughness: 520,
  partTough: { tail: 0.6 },
  core: ['body'],
  flammable: 0.9,
  sight: 9,
  fov: 3,
  hearing: 1.8,
  eye: 0.22 * RAT_S,
  top: 0.32 * RAT_S,
  shouts: ['Squeak!', 'Skree!', 'Chitter chitter!'],
  speed: 3.6,
  standoff: 2,
  lunge: 2.6,
  attack: { reach: 0.85, damage: 1, windup: 0.35, rest: 2.2, text: 'A rat bites your ankle.' },
  limbs: { head: { vital: true }, tail: { bonus: 1, keep: 0.4 } },
  vitalText: () => 'The rat loses its head.',
  adapt(c) {
    if (c.limbs.tail.lost && !c.noTail) { c.noTail = true; return 'Its tail drops off. The rat does not seem to mind.'; }
    return '';
  },
  chunkName(chunk) {
    const p = mainPart(chunk);
    return p === 'tail' ? "a rat's tail" : p === 'head' ? "a rat's head" : 'a piece of rat';
  },
};

/** The part most of a chunk is made of. */
function mainPart(ent) {
  const vol = {};
  let best = 'piece';
  for (const piece of ent.pieces) {
    const p = piece.hull.part ?? 'piece';
    vol[p] = (vol[p] ?? 0) + piece.hull.volume;
    if (vol[p] > (vol[best] ?? 0)) best = p;
  }
  return best;
}

// ---- spawning ----------------------------------------------------------------------

const yawQuat = (yaw) => ({ x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) });
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

/**
 * Put a creature in the world, feet at (x, y, z), facing `yaw` (0 = towards +z).
 * opts: { asleep, route: [{ x, y, z }, ...] (points it walks round, over and over), climb: a direction - it starts out on the first rock that way
 * from (x, y, z), and goes about on the walls until something rouses it }
 */
export function spawn(world, def, x, z, yaw = 0, y = 0, opts = {}) {
  const ent = world.addConvex({
    name: def.kind,
    type: 'dynamic',
    upright: true,
    fine: true,
    pieces: def.model(),
    position: [x, y + 0.03, z],
    rotation: yawQuat(yaw),
    toughness: def.toughness,
    partTough: def.partTough,
    core: def.core,
    flammable: def.flammable,
    friction: 0.3,
    icons: def.icons,
    update: think,
  });
  const limbs = {};
  for (const [name, limb] of Object.entries(def.limbs)) limbs[name] = { ...limb, volume: 0, lost: false };
  for (const piece of ent.pieces) if (limbs[piece.hull.part]) limbs[piece.hull.part].volume += piece.hull.volume;
  ent.creature = {
    kind: def.kind, def, hp: def.hp, maxHp: def.hp, limbs,
    speed: def.speed, attack: def.attack,
    yaw, home: { x, y: y + 0.03, z }, homeYaw: yaw, sway: Math.random() * 6,
    // what it knows: aware runs 0..1 while it is working out that you are there; awake = it has
    asleep: !!opts.asleep, // sees nothing until something wakes it; it can still hear
    aware: 0, awake: false, sees: false, seeT: Math.random() * SEE_EVERY, look: null, investigate: null, calmT: 0, alertT: 0,
    // the hunt
    goal: null, lostT: 0, phase: null, windup: 0, restT: 0, lungeT: 0, lungeLeft: 0, lungeDir: null, side: 1, sideT: 0,
    panicT: 0, dead: false,
  };
  if (def.joints) addLegs(ent, world, def.joints, def.scale ?? 1);
  world.game.combat.creatures.push(ent);
  if (opts.route?.length > 1) ent.creature.route = opts.route;
  if (opts.climb) ent.creature.mount = { from: { x, y, z }, dir: opts.climb }; // (rays see nothing until the world has taken its first step)
  return ent;
}

// ---- what it knows ------------------------------------------------------------------

/** It knows you are there. `shout` rouses the others within earshot too. */
export function alert(ent, game, shout = true) {
  const c = ent.creature;
  if (c.dead || c.awake) return;
  const pl = game.player.position;
  c.awake = true;
  c.asleep = false;
  c.aware = 1;
  c.alertT = 1.3;
  if (c.def.shouts) game.fx.say(ent, c.def.shouts[(Math.random() * c.def.shouts.length) | 0], c.def.eye + 0.6);
  c.goal = { x: pl.x, z: pl.z };
  c.lostT = 0;
  c.phase = null;
  c.investigate = null;
  c.lungeT = 2 + Math.random() * 1.5; // you get a moment before the first one comes in
  c.restT = 0;
  if (!shout) return;
  game.say(`A ${c.kind} has noticed you.`, 3);
  const t = ent.body.translation();
  for (const other of game.combat.creatures) {
    const o = other.body.translation();
    if (other !== ent && Math.hypot(o.x - t.x, o.z - t.z) < ALERT) alert(other, game, false);
  }
}

/**
 * Something odd has happened to it or near it (oil on its back, a crash across
 * the room): it grows warier and looks towards `at`. Enough of that and it is alert.
 */
export function disturb(ent, game, amount, at, investigate = false) {
  const c = ent.creature;
  if (c.dead || c.awake) return;
  c.aware = Math.min(1, c.aware + amount);
  if (c.asleep && c.aware > 0.5) c.asleep = false; // that woke it
  c.look = { x: at.x, z: at.z };
  if (investigate && amount > 0.3) {
    // worth a look: it stays wary for as long as it is poking about
    c.aware = Math.max(c.aware, 0.55);
    c.investigate = c.look;
    c.pokeT = 3;
    c.seekT = 7; // ...and if it can't get there (a wall in the way), it gives up
  }
  if (c.aware >= 1) alert(ent, game);
}

const _from = { x: 0, y: 0, z: 0 };

/** Look and listen (a few times a second). */
function perceive(ent, c, world, t, dx, dz, dist, dy) {
  const game = world.game;
  const player = game.player;
  const def = c.def;
  const range = def.sight * (c.awake ? 1.6 : player.sneaking ? 0.7 : 1) * (c.climb ? 0.6 : 1); // (one on a wall is minding its feet)
  // until it knows about you it only sees what is in front of it
  const inView = c.awake || (!c.asleep && (dist < SENSE || Math.abs(wrap(Math.atan2(dx, dz) - c.yaw)) < def.fov / 2));
  c.sees = false;
  if (inView && dist < range && Math.abs(dy) < 5) {
    const e = player.eye;
    const n = c.climb?.n; // its eyes are on the side away from what it is standing on
    _from.x = t.x + (n ? n.x * def.eye : 0); _from.y = t.y + def.eye * (n ? n.y : 1); _from.z = t.z + (n ? n.z * def.eye : 0);
    const d = { x: e.x - _from.x, y: e.y - _from.y, z: e.z - _from.z };
    const len = Math.hypot(d.x, d.y, d.z) || 1;
    d.x /= len; d.y /= len; d.z /= len;
    // other creatures don't block the view
    const hit = world.physics.castRay(
      new world.R.Ray(_from, d), len, true, undefined, QUERY_SOLID, undefined, ent.body,
      (col) => !world.entOf(col)?.creature,
    );
    c.sees = !hit;
  }
  if (c.awake) {
    if (c.sees) c.goal = { x: player.position.x, z: player.position.z };
    return;
  }
  let gain = 0;
  if (c.sees) {
    // noticing takes a moment: longer from far off, longer still if you are sneaking
    const far = clamp((dist - 3) / Math.max(1, def.sight - 3), 0, 1);
    gain += SEE_EVERY / ((0.35 + 1.9 * far) * (player.sneaking ? 1.8 : 1));
  }
  const loud = player.noise * def.hearing; // how far your footsteps carry to these ears
  if (dist < loud && Math.abs(dy) < 3) { // (not through a floor)
    // footsteps: at once it knows something is there, and the nearer they are the sooner it knows what
    c.aware = Math.max(c.aware, SUSPICIOUS + 0.1);
    gain += SEE_EVERY * 2 * (1 - dist / loud);
  }
  if (gain > 0) {
    c.aware = Math.min(1, c.aware + gain);
    if (c.asleep && c.aware > 0.5) c.asleep = false;
    c.look = { x: player.position.x, z: player.position.z };
    if (c.aware >= 1) alert(ent, game);
  } else if (!c.investigate) {
    c.aware = Math.max(0, c.aware - SEE_EVERY * 0.2);
  }
}

// ---- what it does -------------------------------------------------------------------

function think(ent, dt, world) {
  const c = ent.creature;
  if (c.dead) return;
  const game = world.game;
  const body = ent.body;
  const t = body.translation();
  const pl = game.player.position;
  const dx = pl.x - t.x, dz = pl.z - t.z;
  const dist = Math.hypot(dx, dz);
  const dy = pl.y - 0.8 - t.y; // player's feet against ours

  if ((c.seeT -= dt) <= 0) {
    c.seeT = SEE_EVERY;
    perceive(ent, c, world, t, dx, dz, dist, dy);
  }
  c.alertT -= dt;

  if (c.mount && (cling(ent, world, c.mount.from, c.mount.dir) || (c.mount.tries = (c.mount.tries ?? 0) + 1) > 5)) c.mount = null;
  if (c.climb) {
    if (c.awake || ent.burn > 0 || (ent.legs && Object.keys(c.limbs).filter((l) => l.startsWith('leg') && c.limbs[l].lost).length > 2)) letGo(ent, world);
    else {
      crawl(ent, dt, world);
      c.yaw = Math.atan2(c.climb.fwd.x, c.climb.fwd.z);
      return;
    }
  }

  // a long fall hurts when it ends (off a tower that has gone out from under it, say)
  const vy = body.linvel().y;
  if (c.fallV < -13 && vy > c.fallV * 0.4) game.combat.damage(ent, (-c.fallV - 12) * 14, 'blow'); // (off a wall it is hurt; off a tower, dead)
  c.fallV = vy;
  if (c.dead) return;

  if (c.leap) {
    // in mid-air: nothing to be done about it until it lands
    fall(ent, dt, world);
    return;
  }

  // each branch decides a velocity, a direction to face and how fast it may turn
  const out = { vx: 0, vz: 0, face: null, turn: TURN };
  if (ent.burn > 0) {
    // on fire: no thought but running
    if ((c.panicT -= dt) <= 0) { c.panicT = 0.4 + Math.random() * 0.4; c.panic = Math.random() * Math.PI * 2; }
    const s = c.speed * 1.4;
    out.vx = Math.sin(c.panic) * s; out.vz = Math.cos(c.panic) * s;
    out.face = c.panic;
    if (c.phase) { c.phase = null; c.windup = 0; game.combat.retint(ent); }
    if (!c.awake) alert(ent, game);
  } else if (c.awake) {
    fight(ent, c, game, t, dx, dz, dist, dy, dt, out);
  } else {
    idle(c, game, t, dt, out);
  }

  const v = body.linvel();
  body.setLinvel({ x: out.vx, y: ent.legs ? v.y : unsnag(c, v, out, dt), z: out.vz }, true);
  if (out.face !== null) {
    const d = wrap(out.face - c.yaw);
    c.yaw += clamp(d, -out.turn * dt, out.turn * dt);
  }
  body.setRotation(yawQuat(c.yaw), true);
  body.setAngvel({ x: 0, y: 0, z: 0 }, true);
}

/**
 * Feet catch on the seam between two pieces of a floor, though it is dead
 * flat. One that is trying to walk and getting nowhere gives a hop of a few
 * centimetres (and if that doesn't do it, it is a wall: it stops trying for a
 * bit). Returns how fast it should be going up.
 */
function unsnag(c, v, out, dt) {
  const was = c.wanted ?? 0;
  c.wanted = Math.hypot(out.vx, out.vz);
  c.hopT = (c.hopT ?? 0) - dt;
  if (was < 0.3 || Math.hypot(v.x, v.z) > was * 0.25) { c.snagT = 0; if (c.hopT <= 0) c.hops = 0; return v.y; }
  c.snagT = (c.snagT ?? 0) + dt;
  if (c.snagT < 0.12 || c.hopT > 0 || Math.abs(v.y) > 0.5) return v.y;
  c.hops = (c.hops ?? 0) + 1;
  c.hopT = c.hops > 3 ? 2 : 0.25;
  return 1;
}

/** Walk towards a point; returns true once there. */
function walkTo(t, to, speed, out, near = 0.4) {
  const gx = to.x - t.x, gz = to.z - t.z;
  const gd = Math.hypot(gx, gz);
  if (gd < near) return true;
  out.vx = (gx / gd) * speed; out.vz = (gz / gd) * speed;
  out.face = Math.atan2(gx, gz);
  return false;
}

/** Not hunting: at its post, or looking into something, or on its way back. */
function idle(c, game, t, dt, out) {
  if (c.investigate) {
    // it heard something worth the walk: go and see, stand about a bit, give up
    out.turn = 1.6;
    if (!walkTo(t, c.investigate, c.speed * 0.5, out, 1.6)) {
      if ((c.seekT -= dt) <= 0) c.investigate = null;
      return;
    }
    out.face = Math.atan2(c.look.x - t.x, c.look.z - t.z);
    if ((c.pokeT -= dt) <= 0) c.investigate = null;
  } else if (c.aware > SUSPICIOUS && c.look) {
    // something's up: turn towards it, slowly
    c.calmT = 2.5;
    out.turn = 1.6;
    out.face = Math.atan2(c.look.x - t.x, c.look.z - t.z);
  } else if (c.calmT > 0) {
    c.calmT -= dt; // stands a while longer, looking where it was looking
  } else {
    out.turn = 2.5;
    const there = walkTo(t, c.home, c.speed * (c.route ? 0.5 : 0.6), out, 0.5);
    if (there || (c.route && (c.legT = (c.legT ?? 0) + dt) > 45)) { // (something is in the way: on to the next)
      if (c.route && (c.waitT = (c.waitT ?? 1) - dt) <= 0) {
        // on its rounds: the next point of them is its post now
        c.waitT = 0.8 + Math.random();
        c.legT = 0;
        c.leg = ((c.leg ?? 0) + 1) % c.route.length;
        c.home = { ...c.route[c.leg] };
        c.homeYaw = Math.atan2(c.home.x - t.x, c.home.z - t.z);
      }
      // at its post, glancing about (unless it is asleep)
      out.turn = 0.8;
      out.face = c.homeYaw + (c.asleep ? 0 : Math.sin(game.time * 0.7 + c.sway) * 0.45);
    }
  }
}


/** One with a bow: stays where it is, turns to you, and looses an arrow every so often while it can see you. */
function shoot(ent, c, game, t, dx, dz, dist, dt, out) {
  const r = c.def.ranged;
  c.lostT = c.sees ? 0 : c.lostT + dt;
  if (c.lostT > FORGET * 2) { c.awake = false; c.aware = 0.3; c.look = null; c.goal = null; return; }
  out.face = Math.atan2(dx, dz);
  out.turn = 3;
  c.reload = (c.reload ?? 1.2) - dt;
  if (!c.sees || c.reload > 0 || dist > c.def.sight * 1.6) return;
  c.reload = r.every * (0.8 + Math.random() * 0.4);
  const from = { x: t.x + Math.sin(c.yaw) * 0.5, y: t.y + 1.05, z: t.z + Math.cos(c.yaw) * 0.5 };
  const e = game.player.eye, tx = e.x - from.x, ty = e.y - 0.4 - from.y, tz = e.z - from.z, flat = Math.hypot(tx, tz);
  const g = 9.81 * 0.3, time = flat / r.speed;
  const aim = (ty + 0.5 * g * time * time) / Math.max(0.1, flat); // lobbed a little, to come down where you are
  const n = Math.hypot(1, aim), wob = (Math.random() - 0.5) * 0.05;
  const dir = { x: (tx / flat + wob) / n, y: aim / n, z: (tz / flat - wob) / n };
  game.world.addBall({
    name: 'arrow', radius: 0.12, visualScale: 1.4, glyph: '-', color: COLOR.DANGER,
    position: { x: from.x + dir.x * 0.4, y: from.y + dir.y * 0.4, z: from.z + dir.z * 0.4 },
    linvel: { x: dir.x * r.speed, y: dir.y * r.speed, z: dir.z * r.speed },
    gravityScale: 0.3, ccd: true, life: 4, pushable: false,
    groups: groups(GROUP.PROJECTILE, GROUP.WORLD),
    update(arrow, dt2, world) {
      const p = arrow.body.translation(), eye = world.game.player.eye;
      if (Math.hypot(p.x - eye.x, p.y - (eye.y - 0.5), p.z - eye.z) < 0.75) {
        world.game.combat.hurtPlayer(r.damage, r.text);
        arrow.update = null;
        world.dead.push(arrow);
        return;
      }
      const v = arrow.body.linvel();
      if (Math.hypot(v.x, v.y, v.z) < 8) arrow.life = Math.min(arrow.life, 0.6); // it has struck something
    },
  });
}

/**
 * Hunting. It doesn't crowd you: it holds off at its standoff distance, circling
 * a little, and every so often commits to a lunge - a warning, a dash in a
 * straight line at where you were, a blow if it gets there - then backs off.
 */
function fight(ent, c, game, t, dx, dz, dist, dy, dt, out) {
  const a = c.attack;
  const def = c.def;
  if (def.ranged && c.ranged !== false) return shoot(ent, c, game, t, dx, dz, dist, dt, out);
  const toPlayer = Math.atan2(dx, dz);
  const reachable = dist < a.reach && Math.abs(dy) < 1.6;

  c.lostT = c.sees ? 0 : c.lostT + dt;
  if (c.lostT > FORGET && !c.phase) {
    // lost you: back to its post, still on edge
    c.awake = false;
    c.aware = 0.25;
    c.look = null;
    c.goal = null;
    return;
  }

  if (c.phase === 'windup') {
    out.face = toPlayer;
    if ((c.windup -= dt) <= 0) {
      const n = dist || 1;
      c.phase = 'lunge';
      c.lungeDir = { x: dx / n, z: dz / n };
      c.lungeLeft = Math.min(1.2, (dist + 0.6) / (c.speed * def.lunge));
    }
    return;
  }
  if (c.phase === 'lunge') {
    const s = c.speed * def.lunge;
    out.vx = c.lungeDir.x * s; out.vz = c.lungeDir.z * s;
    out.face = Math.atan2(c.lungeDir.x, c.lungeDir.z);
    c.lungeLeft -= dt;
    if (reachable) {
      game.combat.hurtPlayer(a.damage, a.text);
      c.phase = null;
      c.restT = a.rest;
      game.combat.retint(ent);
    } else if (c.lungeLeft <= 0) {
      c.phase = 'recover'; // missed: off balance for a moment
      c.restT = 0.7;
      game.combat.retint(ent);
    }
    return;
  }
  if (c.phase === 'recover') {
    if ((c.restT -= dt) <= 0) { c.phase = null; c.restT = a.rest; }
    return;
  }

  if (!c.sees) {
    // go to where it last saw you
    if (c.goal) walkTo(t, c.goal, c.speed, out);
    return;
  }
  // a creature that can barely move can't hold much of a distance
  const S = Math.min(def.standoff, a.reach + c.speed * 1.3);
  const n = dist || 1;
  const ux = dx / n, uz = dz / n;
  let radial = 0;
  if (dist > S + 0.5) radial = c.speed;
  else if (dist < S - 0.5) radial = -c.speed * 0.85;
  if ((c.sideT -= dt) <= 0) { c.sideT = 1.5 + Math.random() * 2.5; c.side = Math.random() < 0.5 ? -1 : 1; }
  const around = dist < S + 1.5 ? c.side * c.speed * 0.35 : 0;
  out.vx = ux * radial - uz * around;
  out.vz = uz * radial + ux * around;
  out.face = toPlayer;

  c.restT -= dt;
  if (dist < S + 1.5) c.lungeT -= dt;
  if (c.restT <= 0 && c.lungeT <= 0 && game.time - game.combat.lastLunge > LUNGE_GAP) {
    // they take turns
    game.combat.lastLunge = game.time;
    c.phase = 'windup';
    c.windup = a.windup;
    c.lungeT = 0.5 + Math.random() * 1.5;
    game.combat.retint(ent);
  }
}
