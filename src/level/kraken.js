// The kraken: what is in the sea on the way to the drowned temple.
//
// It takes its time. The wind drops, the gulls leave, a mist hides the islands; something long and dark
// goes round the ship underneath the water, something knocks on the hull. Then
// the arms come up, and then the rest of it.
//
// It can't be killed, only made to let go: take off all its arms. An arm cut low
// is gone; cut high, it is only shorter. They stand up over the rail, thick and far off
// and so dear to cut, until one is brought down across the deck. Then it lies
// there for a moment, close to, where a line through it costs next to nothing.
// Meanwhile the head draws breath and blows water at whoever it is looking at.
// Both are announced: the deck is marked where they will land. A bolt of fire in the
// eye, or on an arm, makes it lose its place.
//
// Modelled in Blender (art/kraken.py). The head is one piece of scenery, and
// can't be cut. An arm is a row of lengths, each a bone (see World._bone),
// bent by giving each one an angle: 0 is straight up, a quarter turn is flat
// along the deck.
import * as THREE from 'three';
import { FLAG, GROUP, groups } from '../world/World.js';
import { loadArt } from './art.js';
import { CLEAN } from './coast.js';
import ART from './kraken.art.json?url';
import { COLOR, COLS, VIEW_ROWS } from '../config.js';

const ARMS = [[-1, -18], [1, -14], [-1, -8], [1, -19], [-1, -13], [1, -7.5]]; // which side of the ship, and where along it: in the order they come up
const ROOT = -1.2; // how far under water an arm starts
const GONE = 0.72; // less of an arm left than this, and it is no use to it any more
const TEARS = 0.75; // once less than this is left of any one length of an arm, the rest of it goes there
const REAR = 1.0, LOCK = 0.5, LIE = 3.2; // seconds: rearing up before a blow, how much of that it still follows you for, lying on the deck after
const BLOW = 4, SPOUT = 3; // damage
const BREATH = 1.3, FLIGHT = 0.4, SPOT = 1.6; // seconds from the mark appearing to the water leaving, and in the air; how wide it lands
const SWIM = 1.6; // how fast an arm works its way along the ship towards you, metres a second

const WATERY = groups(GROUP.WATER, GROUP.WORLD | GROUP.WATER);
const UP = new THREE.Vector3(0, 1, 0), RIGHT = new THREE.Vector3(1, 0, 0), BACK = new THREE.Vector3(0, 0, 1);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const ease = (k) => { k = clamp(k, 0, 1); return k * k * (3 - 2 * k); };
const rand = (a, b) => a + Math.random() * (b - a);
/** A value read off a list of [at, value], straight lines between. */
const along = (table, s) => {
  for (let i = 1; i < table.length; i++) if (s < table[i][0]) { const [a, u] = table[i - 1], [b, v] = table[i]; return u + ((v - u) * (s - a)) / (b - a); }
  return table[table.length - 1][1];
};
const _q = new THREE.Quaternion(), _yaw = new THREE.Quaternion(), _p = new THREE.Vector3(), _v = new THREE.Vector3();

export class Kraken {
  /**
   * about: { sea, beam: (z) => half the width of the deck, deckAt: (z) => how high it is,
   *          calm(k): called with how far the wind has dropped and the mist come down, 0..1, over(won): when it has gone, or has got you }
   * at: seconds into the beginning to start from (to try it out)
   */
  constructor(world, game, about, at = 0) {
    Object.assign(this, about, { world, game, t: at, arms: [], head: null, shots: [], rest: 3, ended: false, going: 0, hurt: 0 });
    this.said = new Set();
    loadArt(ART).then((art) => { if (!this.ended) this.make(art); });
    this.draw = (screen) => this.marks(screen);
    game.drawn.push(this.draw);
  }

  make({ shells, props }) {
    const { world } = this;
    const of = (kind) => props.filter((p) => p.kind === kind);
    const still = { sliceable: false, anchored: false, noShadow: true, flags: CLEAN };
    const put = (kind, o) => of(kind).map((p) => world.addConvex({ name: 'the kraken', pieces: p.pieces.map((pts) => pts.map((q) => q.add(_v.set(...p.at)))), ...still, ...o }));
    // the head: skin, eyes, and the spout it blows through, all moved together
    const flinch = (amount, kind) => { if (kind === 'fire') this.blink(); };
    const skin = world.addMesh({ name: 'the kraken', geometry: shells[0].geometry, flags: FLAG.TONE, hatch: ':', noShadow: true });
    const eyes = put('eye', { flags: FLAG.FLAT, fine: true }), siphon = put('siphon', { hatch: '=' });
    this.pupils = put('pupil', { flags: FLAG.FLAT | FLAG.EDGELESS | FLAG.GLYPH, fill: '#', fine: true });
    const mouth = put('mouth', { flags: FLAG.FLAT | FLAG.EDGELESS | FLAG.GLYPH, fill: '#' });
    for (const ent of [...eyes, ...siphon, ...this.pupils, ...mouth]) ent.onHurt = flinch;
    this.head = { parts: [skin, ...eyes, ...siphon, ...this.pupils, ...mouth], at: new THREE.Vector3(-9, -30, -34), yaw: 0.4, up: 0, bearing: -0.3, wants: -0.3, swell: 0 };
    this.poseHead(0);

    const [limb] = of('arm'), [cups] = of('suckers');
    const n = limb.segments, step = limb.length / n;
    const middle = (pts) => pts.reduce((s, p) => s + p.y, 0) / pts.length;
    const boned = (pieces) => pieces.map((pts) => Object.assign(pts.map((p) => p.clone()), { bone: `b${clamp(Math.floor(middle(pts) / step), 0, n - 1)}` }));
    for (const [side, z] of ARMS) {
      const arm = { side, z, n, step, length: limb.length, left: limb.length, phase: 'under', t: 0, deep: -limb.length - 3, yaw: -side * Math.PI / 2, bend: new Float32Array(n), seed: rand(0, 9), joints: Array.from({ length: n + 1 }, () => new THREE.Vector3()) };
      arm.ent = world.addConvex({ name: 'an arm of the kraken', pieces: boned(limb.pieces), position: [0, -30, 0], flags: CLEAN, hatch: ':', noShadow: true, toughness: 26, density: 0.3, bendy: true, onCut: (ent, chunks) => this.cut(arm, chunks) });
      arm.ent.onHurt = (amount, kind) => { if (kind === 'fire') this.flinch(arm); };
      arm.cups = world.addConvex({ name: 'suckers', pieces: boned(cups.pieces), position: [0, -30, 0], flags: FLAG.FLAT | FLAG.EDGELESS | FLAG.GLYPH, fill: 'o', color: COLOR.SOFT, noShadow: true, noMirror: true, sliceable: false, backdrop: true, fine: true });
      for (const piece of arm.cups.pieces) { world.physics.removeCollider(piece.collider, false); piece.collider = null; piece.y = middle(piece.hull.points); } // (only there to be seen)
      arm.whole = this.flesh(arm);
      this.arms.push(arm);
      this.pose(arm, 0, 1);
    }
  }

  get left() { return this.arms.filter((a) => a.left > 0).length; }
  once(key, when, what) { if (when && !this.said.has(key)) { this.said.add(key); what(); } }

  // ---- what happens, in order ---------------------------------------------------------------

  update(dt) {
    if (this.ended) return;
    const { game } = this, t = (this.t += dt), feet = this.feet();
    // the light goes out of the day, and comes back
    if (this.going) this.going += dt;
    const lifts = this.going ? 1 - ease((this.going - 4.5) / 4) : 1; // (only once it has sunk out of sight)
    this.sea.gloom.value = ease(t / 6) * lifts;
    this.calm(ease(t / 7) * lifts);

    this.once('wind', t > 0.5, () => game.say('The wind drops, and the gulls leave. A mist is coming down on the water: one by one the islands go out.', 7));
    this.once('under', t > 8, () => game.say('Something goes by under the keel. It takes a long time to go by.', 6));
    this.once('knock', t > 14.5, () => { game.shake = 0.5; game.say('A knock on the hull, from underneath.', 4); this.froth(0, -10, 14); });
    this.once('knock again', t > 17, () => { game.shake = 0.8; this.froth(0, -14, 14); });

    // the shape of it under the water, going round; gone once it has come up
    const a = t * 0.42 - 1.2, r = 18 - ease((t - 14) / 4) * 4; // (far enough out to be seen over the rail)
    const shown = ease((t - 4) / 2) * (1 - ease((t - 18) / 2));
    this.sea.lurk.set(Math.sin(a) * r, -8 - Math.cos(a) * r * 1.3, a + Math.PI / 2, this.going ? 0 : shown);
    if (shown > 0.5 && Math.random() < dt * 7) this.bubble(Math.sin(a) * r + rand(-2, 2), -8 - Math.cos(a) * r * 1.3 + rand(-3, 3));

    if (!this.head) return; // (still being fetched)
    this.arms.forEach((arm, i) => { if (arm.phase === 'under' && t > 18.5 + i * 0.8 + (i > 1 ? 1.5 : 0)) this.go(arm, 'rise'); });
    this.once('head', t > 24.5, () => { this.head.rising = true; game.shake = 1; game.say('It comes up off the bow, and goes on coming up, and opens its eyes.', 6); });
    this.once('how', t > 31, () => game.say('It has the ship in its arms. Un-write them. One lying flat across the deck is close enough to cut cheaply.', 8));
    if (this.head.rising && !this.going) this.head.up = Math.min(1, this.head.up + dt / 3.2);
    if (this.going) { this.head.up = Math.max(0, this.head.up - dt / 4.2); if (lifts <= 0) return this.end(true); }

    for (const arm of this.arms) this.move(arm, dt, feet);
    if (!this.ended) this.poseHead(dt, feet);
    if (!this.ended) this.water(dt, feet);
    if (t > 29 && !this.going && !this.ended) // (any of those may have been the end of you)
      this.choose(dt, feet);
  }

  /** What to do next, when it has got its breath back. */
  choose(dt, feet) {
    const left = this.left, furious = left <= ARMS.length / 2;
    const busy = this.arms.filter((a) => ['rear', 'slam', 'lie'].includes(a.phase)).length;
    // Nobody can dodge while they are busy with the text. So to begin with it does one thing at a time; and it never
    // blows water while an arm is lying there to be cut.
    // (Angry, it sends a second arm after the first, but not before there has been time for one cut.)
    if (busy && !furious) return;
    if (this.arms.some((a) => a.phase === 'rear' || a.phase === 'slam' || (a.phase === 'lie' && a.t < 1.4))) return;
    if ((this.rest -= dt) > 0 || this.hurt > 0) return;
    const near = this.arms.filter((a) => a.phase === 'idle' && Math.abs(a.z - feet.z) < 6).sort((a, b) => Math.abs(a.z - feet.z) - Math.abs(b.z - feet.z));
    if (this.shots.length) return;
    if (near.length && busy < (furious ? 2 : 1) && (this.last !== 'arm' || Math.random() < 0.45)) {
      this.go(near[0], 'rear');
      this.last = 'arm';
    } else if (!busy) {
      // it draws breath: one spout to begin with, and later on three, each where you are by then
      for (let i = 0; i < (furious ? 3 : 1); i++) this.shots.push({ wait: i * 0.7, t: 0, at: null });
      this.last = 'spout';
    } else return;
    this.rest = furious ? 1.4 : 1.8;
  }

  /** It lets go: the last arm is off. */
  beaten() {
    if (this.going) return;
    this.going = 0.01; // seconds since
    this.shots = [];
    this.game.shake = 1;
    this.game.say('It lets go. The eyes look at you for a while longer, and then there is only ink in the water, and then there is wind.', 10);
    for (let i = 0; i < 90; i++) this.drop(this.head.at.x + rand(-7, 7), rand(0, 3), this.head.at.z + rand(-4, 7), '#', COLOR.INK, 1.6, rand(1, 6), 2);
  }

  end(won) {
    if (this.ended) return;
    this.ended = true;
    const { world, game } = this;
    for (const ent of [...(this.head?.parts ?? []), ...this.arms.flatMap((a) => [a.ent, a.cups])]) if (!ent.removed) world.remove(ent);
    this.sea.lurk.w = this.sea.gloom.value = 0;
    this.calm(0);
    game.shake = 0;
    game.drawn = game.drawn.filter((f) => f !== this.draw);
    this.over(won);
  }

  // ---- the arms -----------------------------------------------------------------------------

  go(arm, phase) {
    arm.phase = phase;
    arm.t = 0;
    if (!arm.ent.removed) this.world.tint(arm.ent, phase === 'rear' || phase === 'slam' ? COLOR.DANGER : COLOR.INK);
    if (phase === 'rise') this.froth(this.foot(arm).x, arm.z, 26);
  }

  flinch(arm) {
    if (arm.left <= 0 || arm.phase === 'under' || arm.phase === 'rise') return;
    this.go(arm, 'flinch');
  }

  /** Where an arm comes out of the water: just clear of the ship's side. */
  foot(arm) { return { x: arm.side * (this.beam(arm.z) + 1.9), z: arm.z }; }

  move(arm, dt, feet) {
    if (arm.phase === 'under' || arm.phase === 'gone') return;
    const at = this.foot(arm);
    arm.t += dt;
    if (arm.ent.burn > 0 && arm.phase !== 'flinch' && arm.phase !== 'sink') this.flinch(arm);
    const ahead = -arm.side * Math.PI / 2; // straight across the deck
    const toYou = Math.atan2(feet.x - at.x, feet.z - at.z);
    const aim = ahead + clamp(Math.atan2(Math.sin(toYou - ahead), Math.cos(toYou - ahead)), -0.75, 0.75);
    const turn = (to, rate) => { arm.yaw += clamp(to - arm.yaw, -rate * dt, rate * dt); };
    let quick = 3; // how fast it gets to the shape it wants
    switch (arm.phase) {
      case 'rise':
        arm.deep = Math.min(ROOT, arm.deep + dt * 11);
        if (Math.random() < dt * 30) this.froth(at.x, at.z, 1);
        if (arm.deep >= ROOT) this.go(arm, 'idle');
        break;
      case 'idle': {
        turn(aim, 1.2);
        // it works its way along to wherever you are, keeping off the others on its side
        const mates = this.arms.filter((o) => o !== arm && o.left > 0 && o.side === arm.side);
        let pull = clamp(feet.z - arm.z, -1, 1) * (Math.abs(feet.z - arm.z) > 2.5 ? 1 : 0);
        for (const o of mates) if (Math.abs(o.z - arm.z) < 4) pull += arm.z > o.z ? 1.2 : -1.2;
        arm.z = clamp(arm.z + clamp(pull, -1, 1) * SWIM * dt, -19.5, 12);
        break;
      }
      case 'rear':
        quick = 6;
        if (arm.t < LOCK) turn(aim, 4);
        if (arm.t > REAR) this.go(arm, 'slam');
        break;
      case 'slam':
        quick = 15;
        if (arm.t > 0.26) { this.land(arm, at, feet); this.go(arm, 'lie'); }
        break;
      case 'lie':
        quick = 15;
        if (arm.t > LIE) this.go(arm, 'idle');
        break;
      case 'flinch':
        quick = 7;
        if (arm.t > 1.8 && !(arm.ent.burn > 0)) this.go(arm, 'idle');
        break;
      case 'sink':
        arm.deep -= dt * (2 + arm.t * 5);
        if (Math.random() < dt * 20) this.froth(at.x, at.z, 1);
        if (arm.deep < -arm.length) {
          arm.phase = 'gone';
          for (const ent of [arm.ent, arm.cups]) if (!ent.removed) this.world.remove(ent);
          return;
        }
        break;
    }
    if (Math.random() < dt * 3) this.drop(at.x + rand(-1, 1), 0.1, at.z + rand(-1, 1), "o'~."[(Math.random() * 4) | 0], COLOR.SHALLOW, 0.8, rand(0.5, 1.5), 1);
    this.pose(arm, dt, 1 - Math.exp(-quick * dt));
  }

  /** The angle an arm wants to be at, s metres along it. */
  angle(arm, s) {
    const t = this.t * 1.3 + arm.seed, k = s / arm.length, curl = Math.max(0, (k - 0.62) / 0.38) ** 2;
    if (arm.phase === 'rear') return -0.3 - 0.45 * k + curl * 2.4 + 0.05 * Math.sin(this.t * 40 + s);
    if (arm.phase === 'slam' || arm.phase === 'lie') {
      // up the side, over the rail, down on to the deck and flat along it
      const rise = this.deckAt(arm.z) + 0.97 - ROOT;
      return along([[0, 0.05], [rise - 0.6, 0.12], [rise + 1.1, 1.5], [rise + 2, 2.15], [rise + 3.3, 1.9], [rise + 4.2, 1.57]], s) + (arm.phase === 'lie' ? curl * 0.5 * Math.sin(t * 5 + s) : 0);
    }
    if (arm.phase === 'flinch') return -0.5 + 0.7 * Math.sin(this.t * 13 + s * 0.8) * k + curl * 2;
    return -0.12 + 0.75 * k * k + 0.3 * Math.sin(t - s * 0.42) * Math.min(1, k * 2.5) + curl * 2.3;
  }

  pose(arm, dt, k) {
    const at = this.foot(arm), { n, step, joints } = arm;
    _yaw.setFromAxisAngle(UP, arm.yaw);
    joints[0].set(0, 0, 0);
    const bones = [arm.ent, arm.cups].filter((e) => !e.removed);
    for (let i = 0; i < n; i++) {
      arm.bend[i] += (this.angle(arm, (i + 0.5) * step) - arm.bend[i]) * k;
      const sway = arm.phase === 'lie' || arm.phase === 'slam' ? 0 : 0.14 * Math.sin(this.t * 0.9 + arm.seed * 2 + i * 0.35) * (i / n);
      const q = new THREE.Quaternion().copy(_yaw).multiply(_q.setFromAxisAngle(RIGHT, arm.bend[i])).multiply(_q.setFromAxisAngle(BACK, sway));
      joints[i + 1].copy(UP).multiplyScalar(step).applyQuaternion(q).add(joints[i]);
      for (const ent of bones) {
        const { group } = this.world._bone(ent, `b${i}`);
        group.quaternion.copy(q);
        group.position.copy(joints[i]).sub(_v.set(0, i * step, 0).applyQuaternion(q));
      }
    }
    for (const ent of bones) {
      ent.body.setTranslation({ x: at.x, y: arm.deep, z: at.z }, false);
      this.world._syncOne(ent);
      this.world.poseBones(ent);
    }
  }

  /** It comes down across the deck. */
  land(arm, at, feet) {
    const { game, world } = this, dir = { x: Math.sin(arm.yaw), z: Math.cos(arm.yaw) }, reach = this.reach(arm);
    game.shake = Math.max(game.shake ?? 0, 0.8);
    /** How far along it a point is, and how far to the side. */
    const off = (p) => ({ far: (p.x - at.x) * dir.x + (p.z - at.z) * dir.z, aside: (p.x - at.x) * dir.z - (p.z - at.z) * dir.x });
    for (let s = 1.5; s < reach; s += 0.4) {
      const x = at.x + dir.x * s, z = at.z + dir.z * s;
      for (const k of [-1, 1]) this.drop(x, this.deckAt(z) + 0.1, z, "'.,*"[(Math.random() * 4) | 0], COLOR.SOFT, 0.5, rand(1, 3.5), 1.5, { x: dir.z * k * 3, z: -dir.x * k * 3 });
    }
    const you = off(feet);
    if (you.far > 0 && you.far < reach + 0.3 && Math.abs(you.aside) < 1.0 && feet.y < this.deckAt(feet.z) + 1.1) {
      // knocked out from under it, to whichever side is nearer (and not over the rail)
      const k = you.aside < 0 ? -1 : 1, x = feet.x + dir.z * k * 1.2, z = clamp(feet.z - dir.x * k * 1.2, -19.5, 13.3), wide = Math.max(0, this.beam(z) - 0.6);
      game.player.moveTo({ x: clamp(x, -wide, wide), y: Math.max(this.deckAt(z), this.deckAt(feet.z)), z });
      game.player.knock(dir.z * k * 7, -dir.x * k * 7);
      game.combat.hurtPlayer(BLOW, 'The arm comes down on you!');
    }
    for (const ent of world.entities.values()) { // whatever is lying about jumps
      if (ent.type !== 'dynamic' || !ent.body || ent.upright || ent.talk) continue;
      const p = off(ent.body.worldCom());
      if (p.far < 0 || p.far > reach || Math.abs(p.aside) > 1.2) continue;
      const m = ent.body.mass(), k = p.aside < 0 ? -1 : 1;
      ent.body.applyImpulse({ x: dir.z * k * m * 2, y: m * 2.4, z: -dir.x * k * m * 2 }, true); // (not so hard that it hurts anyone coming down)
    }
  }

  /** How much there is of each length of an arm. */
  flesh(arm) {
    const v = new Float32Array(arm.n);
    for (const { hull } of arm.ent.pieces) v[Number(hull.bone.slice(1))] += hull.volume;
    return v;
  }

  /** How far from the water's edge an arm comes when it lies across the deck. */
  reach(arm) { return Math.max(0, arm.left - (this.deckAt(arm.z) + 0.97 - ROOT) - 0.6); }

  /** A spell has been through it. */
  cut(arm, chunks) {
    const { game, world } = this;
    // Slit along instead of across, it stays in one piece; but wounds add up, and where it has been worn thin it tears.
    if (!arm.ent.removed) {
      const flesh = this.flesh(arm), i = flesh.findIndex((v, k) => v < arm.whole[k] * TEARS && arm.left > (k + 1) * arm.step);
      if (i >= 0) chunks = chunks.concat(world.recut(arm.ent, arm.ent.pieces.map((p) => p.hull).filter((h) => h.bone !== `b${i}`)));
    }
    let top = 0;
    if (!arm.ent.removed) for (const piece of arm.ent.pieces) for (const p of piece.hull.points) top = Math.max(top, p.y);
    if (top > arm.left - 0.15) return; // only a notch
    for (const chunk of chunks) { chunk.name = 'a piece of an arm'; chunk.life = 12; chunk.soft = true; }
    // its suckers go with it
    arm.cups.pieces = arm.cups.pieces.filter((piece) => piece.y < top - 0.1 || (piece.mesh.parent?.remove(piece.mesh), piece.hull.geometry.dispose(), false));
    const i = clamp(Math.floor(top / arm.step), 0, arm.n), at = this.foot(arm), j = arm.joints[i];
    for (let k = 0; k < 30; k++) this.drop(at.x + j.x + rand(-0.4, 0.4), arm.deep + j.y, at.z + j.z + rand(-0.4, 0.4), "#*'."[k % 4], COLOR.INK, 0.9, rand(0, 4), 2.5);
    game.shake = Math.max(game.shake ?? 0, 0.5);
    if (top < arm.length * GONE) {
      arm.left = 0;
      this.go(arm, 'sink');
      const n = this.left;
      if (!n) this.beaten();
      else game.say(n === ARMS.length / 2 ? 'Half its arms are gone. It has stopped being curious and started being angry.' : `The arm goes slack and slides back over the side. ${['', 'One', 'Two', 'Three', 'Four', 'Five'][n]} left.`, 5);
      if (n === ARMS.length / 2) this.head.wants = 0.55; // it goes round to the other bow
    } else {
      arm.left = top;
      this.go(arm, 'flinch');
      game.say('The end of it comes off. The rest snatches itself back, shorter.', 4);
    }
    world.tint(arm.ent, COLOR.INK);
  }

  // ---- the head, and the water ---------------------------------------------------------------

  blink() {
    if (this.hurt <= 0) this.game.say('It shuts its eyes, and loses the breath it was holding.', 4);
    this.hurt = 2.5;
    this.shots = this.shots.filter((s) => s.t > BREATH);
  }

  poseHead(dt, feet) {
    const h = this.head, drawing = this.shots.some((s) => s.at && s.t < BREATH);
    this.hurt -= dt;
    h.bearing += clamp(h.wants - h.bearing, -dt * 0.25, dt * 0.25); // round the bow, as seen from the deck
    const far = 21;
    h.at.set(Math.sin(h.bearing) * far, -27 + 26.6 * ease(h.up) + 0.35 * Math.sin(this.t * 0.8), -17 - Math.cos(h.bearing) * far);
    if (feet) h.yaw += clamp(Math.atan2(feet.x - h.at.x, feet.z - h.at.z) - h.yaw, -dt * 0.8, dt * 0.8);
    h.swell += ((drawing ? 1 : 0) - h.swell) * Math.min(1, dt * 4);
    const size = 1 + 0.07 * h.swell + 0.012 * Math.sin(this.t * 1.7);
    _q.setFromAxisAngle(UP, h.yaw);
    for (const ent of h.parts) {
      ent.body.setTranslation(h.at, false);
      ent.body.setRotation(_q, false);
      ent.group.scale.setScalar(size);
      ent.group.visible = h.up > 0;
      this.world._syncOne(ent);
    }
    const open = this.hurt <= 0 && h.up > 0.75 && (this.t % 5.3) > 0.14;
    for (const ent of this.pupils) { ent.group.visible = open; this.world.tint(ent, drawing ? COLOR.DANGER : COLOR.INK); }
    if (h.up > 0 && h.up < 1) for (let i = 0; i < 3; i++) this.drop(h.at.x + rand(-7, 7), 0.2, h.at.z + rand(0, 7), "'.o~"[i], COLOR.SHALLOW, 1, rand(1, 4), 1);
    this.spout = _p.set(0, 7.4, 7.8).multiplyScalar(size).applyQuaternion(_q).add(h.at).clone();
  }

  water(dt, feet) {
    for (const shot of this.shots) {
      if ((shot.wait -= dt) > 0) continue;
      if (!shot.at) { // where you are now is where it will land
        const wide = Math.max(0, this.beam(feet.z) - 0.4);
        shot.at = new THREE.Vector3(clamp(feet.x, -wide, wide), this.deckAt(feet.z), feet.z);
      }
      shot.t += dt;
      if (shot.t > BREATH && !shot.from) shot.from = this.spout.clone();
      if (shot.t > BREATH + FLIGHT && !shot.landed) { shot.landed = true; this.splash(shot, feet); }
    }
    this.shots = this.shots.filter((s) => s.t < BREATH + FLIGHT + 0.55);
  }

  splash({ at, from }, feet) {
    const { game, world } = this;
    game.shake = Math.max(game.shake ?? 0, 0.35);
    for (let i = 0; i < 46; i++) { const a = rand(0, 6.3), v = rand(1, 5); this.drop(at.x, at.y + 0.2, at.z, "#~'.o"[i % 5], i % 2 ? COLOR.WATER : COLOR.SHALLOW, 0.8, rand(2, 6), 0, { x: Math.cos(a) * v, z: Math.sin(a) * v }); }
    for (let i = 0; i < 10; i++) { // and some of it stays, and is water
      const a = rand(0, 6.3), r = rand(0.1, SPOT * 0.8);
      const drop = world.addBall({ name: 'water', radius: 0.13, visualScale: 1.25, glyph: '#', color: COLOR.WATER, position: _v.set(at.x + Math.cos(a) * r, at.y + rand(0.3, 1), at.z + Math.sin(a) * r).clone(), friction: 0.05, damping: 1.5, groups: WATERY });
      drop.wet = true;
      drop.life = rand(5, 9);
    }
    for (const ent of [...game.fire.burning]) { const p = ent.body?.translation(); if (p && Math.hypot(p.x - at.x, p.z - at.z) < SPOT + 0.5) game.fire.douse(ent, 4); }
    if (Math.hypot(feet.x - at.x, feet.z - at.z) > SPOT || feet.y > at.y + 2) return;
    const d = Math.hypot(at.x - from.x, at.z - from.z) || 1;
    game.player.knock(((at.x - from.x) / d) * 11, ((at.z - from.z) / d) * 11);
    game.combat.hurtPlayer(SPOUT, 'The water hits you like a door.');
  }

  // ---- small things ---------------------------------------------------------------------------

  feet() { const p = this.game.player.position; return { x: p.x, y: p.y - 0.83, z: p.z }; }

  /** A character thrown up from a point, that falls again. */
  drop(x, y, z, ch, color, life, up, out = 1, v = null) {
    this.game.fx.bit({ x, y, z }, ch, color, life * rand(0.6, 1.2), { x: v?.x ?? rand(-out, out), y: up, z: v?.z ?? rand(-out, out) }, 0, 9);
  }
  froth(x, z, n) { for (let i = 0; i < n; i++) this.drop(x + rand(-1.4, 1.4) + (x ? 0 : Math.sign(Math.random() - 0.5) * 5), 0.1, z + rand(-1.4, 1.4), "'.o~*"[i % 5], i % 3 ? COLOR.SHALLOW : COLOR.WATER, 1.1, rand(1, 6), 1.4); }
  bubble(x, z) { this.game.fx.bit({ x, y: 0.1, z }, 'oO.'[(Math.random() * 3) | 0], COLOR.SHALLOW, 0.9, { x: 0, y: 0.25, z: 0 }); }

  /** Drawn over the view: where the next blow or spout will land, and the water in the air. */
  marks(screen) {
    const { view } = this.game;
    const put = (p, ch, color, near = 0.4) => {
      const at = view.project(p);
      if (!at) return;
      const c = Math.floor(at.c), r = Math.floor(at.r);
      if (c < 0 || c >= COLS || r < 0 || r >= VIEW_ROWS || at.depth > view.cellFar[r * view.cols + c] * 1.03 + near) return;
      screen.chars[r * screen.cols + c] = ch.charCodeAt(0);
      screen.fg[r * screen.cols + c] = color;
    };
    const beat = Math.floor(this.t * 8);
    for (const arm of this.arms) {
      if (arm.phase !== 'rear' && arm.phase !== 'slam') continue;
      const at = this.foot(arm), dir = { x: Math.sin(arm.yaw), z: Math.cos(arm.yaw) }, reach = this.reach(arm);
      for (let s = 1.6; s < reach; s += 0.22) for (const k of [-0.8, 0.8]) {
        const x = at.x + dir.x * s + dir.z * k, z = at.z + dir.z * s - dir.x * k;
        if (Math.abs(x) < this.beam(z)) put({ x, y: this.deckAt(z) + 0.05, z }, arm.t > LOCK || arm.phase === 'slam' ? '!' : beat % 2 ? '.' : ':', COLOR.DANGER);
      }
    }
    for (const { at, t, from } of this.shots) {
      if (!at) continue;
      if (t < BREATH + FLIGHT) { // a ring on the planks, with another closing in on it
        const k = 1 - t / (BREATH + FLIGHT);
        for (const [r, ch, color] of [[SPOT, t > BREATH * 0.6 ? '!' : 'o', COLOR.DANGER], [SPOT * k, '~', COLOR.WATER]]) {
          const n = Math.ceil(r * 22) + 3;
          for (let i = 0; i < n; i++) { const a = (i / n) * Math.PI * 2; put({ x: at.x + Math.cos(a) * r, y: at.y + 0.05, z: at.z + Math.sin(a) * r }, ch, color); }
        }
      }
      if (!from) continue;
      const head = (t - BREATH) / FLIGHT;
      for (let i = 0; i < 90; i++) { // the jet: thick, ragged, and arching over
        const u = head - (i / 90) * 1.35;
        if (u < 0 || u > 1) continue;
        const wide = 0.2 + u * 0.35, lift = 4 * 2.6 * u * (1 - u);
        for (let k = 0; k < 4; k++) put({ x: from.x + (at.x - from.x) * u + rand(-wide, wide), y: from.y + (at.y - from.y) * u + lift + rand(-wide, wide), z: from.z + (at.z - from.z) * u }, '#~=#'[(i + k) % 4], k % 2 ? COLOR.WATER : COLOR.DEEP, 1);
      }
    }
  }
}
