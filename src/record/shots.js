// The shots director.js can film: where each starts (`query`), and what the
// player does in it (`run`, given the camera and the game). Each is a little
// tour, played the way a person would play it, for looking at how a place reads.
import { TOP, LEDGE } from '../level/crag.js';
const find = (game, test) => [...game.world.entities.values()].find(test);
const at = (ent, lift = 0) => () => { if (!ent || ent.removed) return null; const t = ent.body.translation(); return { x: t.x, y: t.y + lift, z: t.z }; };

/** Walk about the deck of your ship by points in her own frame ([x, z]: x to starboard, z aft), looking where you go. */
async function deckTo(cam, game, points, o = {}) {
  const v = game.vessel;
  for (const [x, z] of points) {
    const p = v.toWorld({ x, y: 0, z });
    cam.aim = null;
    await cam.go(p.x, p.z, { r: 0.45, most: 12, ...o });
  }
}

/** Sail in to a landing place, aboard: on the forecastle, watching the land come up ahead (`look`, a point on it). */
async function comeIn(cam, game, look) {
  cam.face(look, 0.5);
  await cam.wait(3);
  await cam.until(() => game.vessel.phase() === 'moored', 60);
  await cam.wait(2);
}

/** Off the ship at the berth: aft from the forecastle, to the gangway, and down the plank to the landing. */
async function ashore(cam, game) {
  const s = game.vessel.berth.side;
  await deckTo(cam, game, [[0, -9.5], [s * 2, -1.5], [s * 2.6, 0.7], [s * 9.5, 0.7]]);
}

/** Come in by sea to a sketched island, go ashore, look round, and make for the prize. */
const island = (name) => ({
  query: `scene=sketch&name=${name}&via=ship`,
  async run(cam, game) {
    const prize = find(game, (e) => e.name === 'the prize' && e.body);
    const land = prize ? at(prize, 4) : { x: game.vessel.berth.x - game.vessel.berth.out[0] * 40, y: 6, z: game.vessel.berth.z - game.vessel.berth.out[1] * 40 };
    await comeIn(cam, game, land);
    await ashore(cam, game);
    const start = game.player.yaw * -57.3;
    for (const turn of [-60, 50, 0]) { cam.look(start + turn, 4, 0.7); await cam.wait(2.4); }
    if (prize) {
      cam.face(at(prize, 0.5), 0.8);
      await cam.wait(2.5);
      const t = prize.body.translation();
      cam.aim = null;
      await cam.go(t.x, t.z, { r: 3, most: 16 });
      cam.face(at(prize, 0.5), 1);
      await cam.wait(3);
    }
  },
});


// ---- the crag ---------------------------------------------------------------------------------
const ground = (game) => [...game.world.entities.values()].find((e) => e.kind === 'terrain');
const named = (game, name) => [...game.world.entities.values()].filter((e) => e.name === name);
/** For filming only: nobody is at the keys to dodge, so whoever is filmed can take a beating. */
const tough = (game) => { game.combat.hp = game.combat.maxHp = 600; };
/** Walk a line of points, [x, z] each (run: at a sprint). */
async function along(cam, points, o = {}) { for (const [x, z] of points) { cam.aim = o.look ?? null; await cam.go(x, z, { r: 1.2, most: 20, ...o }); } }
/** From the strongroom at the top of the keep, down through it and out of its door. */
async function downTheKeep(cam) {
  await along(cam, [[-13.2, -122.4], [-13.2, -133.4], [-26.5, -131], [-28.8, -127.8], [-28.8, -116.6], [-21, -116.6], [-21, -110]], { r: 0.6, run: true });
}
/** From the keep's door, out of the gate (thrown open), down the road and through the forest to the ship. */
async function toTheShip(cam, game) {
  await along(cam, [[0, -118], [26, -126], [36, -126], [46, -134], [66, -141], [82, -134], [85, -112], [86, -90], [87, -74], [88, -44], [84, -18], [64, -8], [40, 10], [16, 36], [-4, 66], [-22, 96], [-30, 118], [-30, 140.6]], { run: true });
  const v = game.vessel;
  const p = v.toWorld({ x: v.berth.side * 2.4, y: 0, z: 0.7 });
  await cam.go(p.x, p.z, { r: 0.8, most: 8 });
}
/** Aboard, and away: looking back at the island as she goes. */
async function lookBack(cam, game, secs = 22) {
  cam.face({ x: -10, y: TOP + 6, z: -110 }, 0.8);
  await cam.until(() => cam.left, secs);
}
const finaleShot = (kind) => ({
  query: `scene=crag&finale=${kind}&from=-21,${TOP + 14.1},-123.4`,
  async run(cam, game) {
    tough(game);
    cam.face({ x: -21, y: TOP + 14.6, z: -128 }, 2);
    await cam.wait(1.5);
    await cam.go(-21, -126.8, { r: 0.3, most: 4 });
    await cam.wait(4);
    cam.aim = null;
    await downTheKeep(cam);
    await toTheShip(cam, game);
    await lookBack(cam, game);
  },
});

export const SHOTS = {
  /** The dive: the reef, the drop, the ruins, the face, in through its mouth, and what is kept inside. */
  'sunken-shrine': {
    query: 'scene=deep&via=ship',
    async run(cam, game) {
      await comeIn(cam, game, { x: 2, y: 2, z: 10 });
      // over the side
      const v = game.vessel, w = (x, z) => v.toWorld({ x, y: 0, z });
      await deckTo(cam, game, [[0, -9.5], [2.5, -2], [3, 0.7]]);
      const out = w(9, 0.7);
      cam.face({ x: out.x, y: -2, z: out.z }, 1.2);
      await cam.go(out.x, out.z, { r: 0.5, most: 4 });
      await cam.until(() => game.player.eye.y < -1.5, 4);
      cam.look(0, 75, 0.7); // the ship, overhead
      await cam.wait(3.5);
      cam.look(-20, -25, 0.7);
      await cam.wait(2.5);
      await cam.swim(-6, -5.5, 3, { most: 10 });
      await cam.swim(-10, -6, -3, { most: 10 });
      cam.face({ x: -15, y: -6, z: -9 }, 0.8); // the wreck
      await cam.wait(3.5);
      await cam.swim(0, -9, -15, { most: 12 });
      cam.look(0, -35, 0.6); // over the edge
      await cam.wait(3.5);
      await cam.swim(1, -30, -38, { most: 14, run: true });
      await cam.swim(1, -36.5, -50, { most: 10 });
      cam.face({ x: -11, y: -36, z: -60 }, 0.8); // a monolith, written on
      await cam.wait(3);
      await cam.swim(0.5, -36.5, -72, { most: 14 });
      cam.face({ x: 0, y: -30, z: -90 }, 0.6); // the face opens its eyes
      await cam.wait(5);
      // three of the feelers across its mouth, cut through high up
      const bars = [...game.world.entities.values()].filter((e) => e.name === 'a stone feeler' && e.type === 'fixed' && Math.abs(e.body.translation().x) < 1.5);
      await cam.swim(0, -38, -84, { most: 8 });
      for (const bar of bars) {
        const t = bar.body.translation();
        await cam.cut(bar, () => ({ x: t.x, y: -36.6, z: t.z }), { row: true, settle: 0.8 });
      }
      await cam.wait(2.5);
      await cam.swim(0, -39, -93, { most: 10 });
      await cam.swim(0, -39.5, -100.5, { most: 10 });
      cam.face({ x: -5.3, y: -40, z: -103.5 }, 0.8); // the writing
      await cam.wait(3);
      cam.face({ x: 6.2, y: -37.5, z: -100 }, 0.8); // and an eye in the wall
      await cam.wait(2.5);
      await cam.swim(4, -41, -106, { most: 8 });
      await cam.swim(8.5, -46, -109.5, { most: 8 });
      await cam.swim(11, -49.5, -110, { most: 8 });
      cam.face({ x: 28.5, y: -44, z: -110 }, 0.5); // the idol
      await cam.wait(5);
      await cam.swim(23.6, -52.4, -110, { most: 12, r: 0.8 });
      cam.face({ x: 19, y: -68, z: -110 }, 0.9); // down into the pit
      await cam.wait(5);
      cam.face({ x: 28.5, y: -44, z: -110 }, 0.9);
      await cam.wait(3);
    },
  },



  /** Out of the mountain, the dragon, down to the cove and the ship; aboard, the chart, and away. */
  'way-out': {
    query: 'scene=escape&home=off',
    async run(cam, game) {
      // (as if playing: the chart has not been unrolled yet)
      const { chart } = game.vessel.rig;
      chart.unroll(0);
      for (const ent of [chart.sheet, chart.marks, ...chart.rollers]) game.vessel.placePart(ent);
      game.player.moveTo({ x: 20, y: 0, z: 8 });
      game.player.yaw = 0; game.player.pitch = 0;
      cam.look(0, 0);
      await cam.go(20, -9, { r: 0.6 });
      // the dragon comes over: watch it go
      const dragon = () => find(game, (e) => e.name === 'the dragon');
      await cam.until(() => dragon(), 3);
      if (dragon()) { cam.face(at(dragon()), 2.2); await cam.until(() => !dragon(), 9); }
      cam.look(-2, -14, 0.5);
      await cam.go(20, -16, { r: 0.6 });
      await cam.wait(4);
      // down the path to the cove, and along the jetty
      cam.aim = null;
      await cam.go(20, -60, { r: 1.5, run: true, most: 20 });
      await cam.go(20, -81, { r: 0.6, most: 12 });
      // up the plank, and aboard
      const s = game.vessel.berth.side;
      await deckTo(cam, game, [[s * 6, 0.7], [s * 2.4, 0.7], [s * 3.5, 1.2], [s * 3.5, 6.2], [1.7, 9.3]]);
      cam.face(game.vessel.toWorld({ x: 1.7, y: 5.6, z: 10.9 }), 1.2);
      await cam.wait(2.5);
      cam.press('KeyF'); // unroll the chart
      await cam.until(() => game.menu, 4);
      await cam.wait(3);
      for (let i = 0; i < 2; i++) { cam.press('ArrowRight'); await cam.wait(1.6); }
      cam.press('Enter'); // a course for wherever that is
      cam.look(-game.vessel.heading * 57.3 + 180, 2, 0.4);
      await cam.wait(3);
      cam.aim = null;
      await cam.until(() => cam.left, 40, () => cam.face(() => game.vessel.toWorld({ x: 0, y: 6, z: -60 }), 0.6));
    },
  },

  /** On the open sea between one island and the next: the deck, the chart, and on until the next comes up ahead. */
  'open-sea': {
    query: 'scene=ship&via=the-dons-prison&bound=the-standing-keep',
    async run(cam, game) {
      cam.look(0, 1, 0.4);
      await cam.wait(3);
      for (const [b, up] of [[-70, 2], [-160, -14], [150, -6]]) { cam.look(b, up, 0.6); await cam.wait(3); }
      await deckTo(cam, game, [[0, -9.5], [1.8, -2], [3.5, 1.5], [3.5, 6.2], [1.7, 9.3]]);
      cam.face({ x: 1.7, y: 5.6, z: 10.9 }, 1.2);
      await cam.wait(1.5);
      cam.press('KeyF');
      await cam.wait(4);
      cam.press('Escape');
      cam.look(0, 2, 0.5);
      await cam.until(() => cam.left, 40);
    },
  },

  'quiet-shore': {
    query: 'scene=beach&via=ship',
    async run(cam, game) {
      await comeIn(cam, game, { x: -22, y: 12, z: -92 });
      await ashore(cam, game);
      cam.look(-40, 4, 0.4); // the lighthouse
      await cam.wait(3);
      cam.look(-80, 3, 0.4); // the castle on the headland
      await cam.wait(3);
      cam.aim = null;
      await cam.go(12, -4, { r: 1, most: 12 });
      cam.look(0, -4, 0.5);
      await cam.go(4, 4, { r: 1, most: 12 });
      cam.look(-10, 2, 0.4);
      await cam.wait(3);
    },
  },

  /** The crag, coming in by sea: ashore, into the forest, a watchtower brought down, and up the cliff by the goblins' own lift. */
  'crag-arrival': {
    query: 'scene=crag&via=ship',
    async run(cam, game) {
      tough(game);
      await comeIn(cam, game, { x: -10, y: TOP + 6, z: -110 });
      await ashore(cam, game);
      cam.look(10, 12, 0.4);
      await cam.wait(3);
      cam.press('KeyC'); // (crouched, from here on)
      await along(cam, [[-30, 118], [-22, 96], [-6, 66], [6, 48], [14, 38]]);
      // the watchtower over the path: cut through its legs
      const T = ground(game), tower = named(game, 'a watchtower')[0], tp = tower.body.translation();
      cam.face({ x: tp.x, y: T.heightAt(tp.x, tp.z) + 11, z: tp.z }, 0.8);
      await cam.wait(2.5);
      await cam.cut(tower, () => ({ x: tp.x, y: T.heightAt(tp.x, tp.z) + 9.2, z: tp.z }), { row: true, wide: 10, settle: 1 }); // (just under its platform: there is only sky behind)
      cam.face({ x: tp.x, y: T.heightAt(tp.x, tp.z) + 6, z: tp.z }, 0.8);
      await cam.wait(4);
      // on through the trees, to the foot of the cliff and the hoist
      cam.aim = null;
      await along(cam, [[-4, 22], [-4, 0], [0, -30], [1, -54]]);
      cam.face({ x: 1, y: TOP - 10, z: -70 }, 0.5);
      await cam.wait(3.5);
      cam.aim = null;
      await cam.go(1, -68.2, { r: 0.3, most: 10 });
      const tie = named(game, 'the tie-down rope')[0];
      await cam.cut(tie, () => { const t = tie.body.translation(); return { x: t.x, y: t.y, z: t.z }; }, { settle: 1.2, wide: 1 });
      // up she goes: look out over the forest on the way
      cam.look(170, -8, 0.35);
      await cam.wait(9);
      cam.look(170, -22, 0.3); // (down, at how far it is now)
      await cam.wait(9.5);
      cam.aim = null;
      await along(cam, [[1, -73.5], [1, -77.1], [2.6, -77.1]], { r: 0.4 });
      cam.look(-20, -10, 0.5);
      await cam.wait(4);
      cam.look(-60, -4, 0.4);
      await cam.wait(3);
    },
  },

  /** The other way in: the fallen rock up to the ledge, the drain, the cellar, and up through the keep to the strongroom. */
  'crag-keep': {
    query: 'scene=crag&finale=none&from=-16,11,-58',
    async run(cam, game) {
      tough(game);
      cam.look(-60, 18, 0.5);
      await cam.wait(3);
      cam.press('KeyC');
      await along(cam, [[-30, -58], [-60, -57], [-80, -56], [-92, -56], [-93, -62], [-80, -68], [-50, -68.5], [-26, -68.5], [-26, -72]]); // (along the top of the fallen rock)
      const grate = named(game, 'a rusted grate')[0];
      await cam.cut(grate, () => ({ x: -26, y: LEDGE + 0.2, z: -74 }), { row: true, wide: 52, settle: 1 });
      await cam.wait(1.5);
      cam.aim = null;
      await along(cam, [[-26, -78], [-26, -112], [-20, -118]]);
      cam.look(170, 6, 0.6);
      await cam.wait(2.5);
      cam.aim = null;
      // up the stairwell, to and fro, and out into the hall
      await along(cam, [[-14.5, -123], [-14.5, -133.6], [-17.5, -133.6], [-17.5, -122.4], [-14.5, -122.4], [-14.5, -133.6], [-17.5, -133.6], [-17.5, -122.4]], { r: 0.5 });
      await along(cam, [[-18.4, -120], [-21, -119.4], [-27, -119], [-27, -117.2], [-28.8, -116.6], [-28.8, -127.6], [-26, -131], [-13.2, -133.6], [-13.2, -122.6]], { r: 0.6 });
      cam.face({ x: -21, y: TOP + 14.8, z: -128 }, 0.6);
      await cam.wait(3);
      await cam.go(-21, -126.8, { r: 0.3, most: 6 });
      await cam.wait(5);
    },
  },

  /** The crag's meadow in the wind, and in under the cherries. */
  'crag-bloom': {
    query: 'scene=crag&finale=none&from=-26,9,104',
    async run(cam, game) {
      tough(game);
      cam.look(0, 6, 0.5);
      await cam.wait(7);
      cam.look(-40, 2, 0.4); // (downwind: the gusts going away over the grass)
      await cam.wait(5);
      cam.look(0, 6, 0.4);
      await cam.wait(2);
      cam.press('KeyC');
      await along(cam, [[-14, 96], [-4, 84], [-2, 70], [2, 58], [6, 48]]);
      cam.look(0, 30, 0.35); // (up, into the blossom)
      await cam.wait(6);
      cam.look(-80, 4, 0.4);
      await cam.wait(5);
      cam.look(0, 14, 0.4); // (and the cliff, over the trees)
      await cam.wait(5);
    },
  },

  /** The same, with the far-off trees as sprites from as soon as they fit (?sprites=outline). */
  get 'crag-bloom-outline'() { return { ...this['crag-bloom'], query: this['crag-bloom'].query + '&sprites=outline' }; },

  'crag-swarm': finaleShot('swarm'),
  'crag-fuse': finaleShot('fuse'),
  'crag-fire': finaleShot('fire'),
  'crag-dragon': {
    query: `scene=crag&finale=dragon&from=-21,${TOP + 14.1},-123.4`,
    async run(cam, game) {
      tough(game);
      cam.face({ x: -21, y: TOP + 14.6, z: -128 }, 2);
      await cam.wait(1.5);
      await cam.go(-21, -126.8, { r: 0.3, most: 4 });
      await cam.wait(3);
      cam.aim = null;
      await downTheKeep(cam);
      // out in the courtyard: watch it come
      const wyrm = named(game, 'the dragon')[0], it = () => { const t = wyrm.body.translation(); return { x: t.x, y: t.y, z: t.z }; };
      await cam.go(-8, -100, { r: 1, most: 6 });
      cam.face(it, 2.2);
      await cam.wait(14);
      cam.aim = null;
      await toTheShip(cam, game);
      cam.face(it, 1.2);
      await cam.until(() => cam.left, 22);
    },
  },

  'standing-keep': island('the-standing-keep'),
  'counting-house': island('the-counting-house'),
  'drowned-temple': island('the-drowned-temple'),

  /** The whole thing: the build-up, the fight, and the end of it. */
  kraken: {
    query: 'scene=ship&meet=kraken&via=quiet-shore&bound=the-drowned-temple',
    async run(cam, game) {
      const b = game.beast;
      game.player.moveTo({ x: 0.5, y: 4.15, z: -15 });
      cam.look(10, 2, 0.4);
      await cam.wait(4);
      // over the side, to see what is going round under the ship
      cam.look(80, -10, 0.6);
      await cam.go(2.6, -12, { r: 0.4 });
      cam.face(() => ({ x: b.sea.lurk.x, y: -1, z: b.sea.lurk.y }), 0.9);
      await cam.until(() => b.t > 14, 12);
      cam.look(0, -20, 1.5);
      await cam.until(() => b.t > 18.4, 6);
      // the arms come up, one after another
      cam.face(() => { const a = b.arms.find((x) => x.phase === 'rise') ?? b.arms[0]; const f = b.foot(a); return { x: f.x, y: 4, z: a.z }; }, 1.4);
      await cam.until(() => b.t > 24.3, 8);
      cam.face(() => ({ x: b.head.at.x, y: b.head.at.y + 8, z: b.head.at.z }), 0.9);
      await cam.until(() => b.t > 31, 8);
      await fight(cam, game, b);
      cam.face(() => ({ x: b.head?.at.x ?? 0, y: 2, z: b.head?.at.z ?? -40 }), 0.5);
      await cam.until(() => b.ended, 14);
      cam.look(30, 2, 0.3);
      await cam.wait(4);
    },
  },
};

/** Playing the fight: out of the way of anything marked on the deck, cutting what lies across it. */
async function fight(cam, game, b) {
  let bolted = false;
  const head = () => ({ x: b.head.at.x, y: b.head.at.y + 7, z: b.head.at.z });
  for (let n = 0; n < 30 * 150 && !b.going && !b.ended && !cam.left; n++) {
    const p = cam.p;
    // what is about to land, and which way out of it
    let away = null;
    for (const s of b.shots) if (s.at && !s.landed && s.t > 0.4) { const dz = p.z - s.at.z; if (Math.hypot(p.x - s.at.x, dz) < 2.2) away = { x: 0, z: Math.abs(dz) > 0.2 ? Math.sign(dz) : p.z > -12 ? -1 : 1 }; }
    for (const a of b.arms) {
      if (!((a.phase === 'rear' && a.t > 0.4) || a.phase === 'slam')) continue;
      const f = b.foot(a), d = { x: Math.sin(a.yaw), z: Math.cos(a.yaw) }, aside = (p.x - f.x) * d.z - (p.z - f.z) * d.x;
      if (Math.abs(aside) < 1.8) { const k = aside < 0 ? -1 : 1; away = { x: d.z * k, z: -d.x * k }; }
    }
    if (away) {
      cam.walk(p.x + away.x * 3, p.z + away.z * 3, { r: 0.3 });
      await cam.frame();
      continue;
    }
    cam.stop();
    const lying = b.arms.find((a) => a.phase === 'lie' && a.t > 0.35 && a.t < 1.6);
    if (lying) {
      const s = b.deckAt(lying.z) + 2.17 + 3.2, i = Math.min(lying.n - 1, Math.floor(s / lying.step));
      await cam.cut(lying.ent, () => { const f = b.foot(lying), j = lying.joints[i]; return { x: f.x + j.x, y: lying.deep + j.y, z: f.z + j.z }; });
      continue;
    }
    // a bolt of fire in its eye, once, to see what it does
    if (!bolted && b.left <= 4 && !b.shots.length && game.combat.magic > 12) {
      bolted = true;
      const eye = b.pupils?.[0];
      if (eye) await cam.write('^', () => { const { hull, mesh } = eye.pieces[0]; return mesh.localToWorld(hull.center.clone()); });
      continue;
    }
    cam.face(head, 1.2);
    await cam.frame();
  }
}
