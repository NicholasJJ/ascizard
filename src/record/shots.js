// The shots director.js can film: where each starts (`query`), and what the
// player does in it (`run`, given the camera and the game). Each is a little
// tour, played the way a person would play it, for looking at how a place reads.
import { landed } from '../level/voyage.js';

const find = (game, test) => [...game.world.entities.values()].find(test);
const at = (ent, lift = 0) => () => { if (!ent || ent.removed) return null; const t = ent.body.translation(); return { x: t.x, y: t.y + lift, z: t.z }; };

/** Come ashore on a sketched island, look round, and make for the prize. */
const island = (name) => ({
  query: `scene=sketch&name=${name}&via=ship`,
  async run(cam, game) {
    landed(game);
    const prize = find(game, (e) => e.name === 'the prize' && e.body);
    cam.look(-game.player.yaw * 57.3, 2, 0.5);
    await cam.wait(2.5);
    const start = game.player.yaw * -57.3;
    for (const turn of [-70, 60, 0]) { cam.look(start + turn, 4, 0.7); await cam.wait(2.6); }
    if (prize) {
      cam.face(at(prize, 0.5), 0.8);
      await cam.wait(3);
      const t = prize.body.translation();
      cam.aim = null;
      await cam.go(t.x, t.z, { r: 3, most: 16 });
      cam.face(at(prize, 0.5), 1);
      await cam.wait(3);
    }
  },
});

export const SHOTS = {
  /** The dive: the reef, the drop, the ruins, the face, in through its mouth, and what is kept inside. */
  'sunken-shrine': {
    query: 'scene=deep&via=ship',
    async run(cam, game) {
      landed(game);
      cam.look(0, 75, 0.7); // the boat, overhead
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


  /** Out of the mountain, the country below, the dragon, down to the boat and away. */
  'way-out': {
    query: 'scene=escape&home=off',
    async run(cam, game) {
      game.player.moveTo({ x: 20, y: 0, z: 8 });
      game.player.yaw = 0; game.player.pitch = 0;
      cam.look(0, 0);
      await cam.go(20, -9, { r: 0.6 });
      // the dragon comes over: watch it go
      const dragon = () => find(game, (e) => e.name === 'the dragon');
      await cam.until(() => dragon(), 3);
      if (dragon()) { cam.face(at(dragon()), 2.2); await cam.wait(7); }
      cam.look(-4, -16, 0.5);
      await cam.go(20, -16, { r: 0.6 });
      await cam.wait(5);
      cam.look(10, -9, 0.6);
      await cam.wait(3);
      // down the long slope, to the boat
      cam.aim = null;
      await cam.go(40, -255, { r: 4, run: true, most: 30 });
      cam.look(25, 0, 0.6);
      await cam.go(43, -262, { r: 3 });
      await cam.wait(3);
      cam.press('KeyF');
      await cam.wait(4);
    },
  },

  /** Aboard for the first time; look round the deck and the islands; sail for one. */
  'taking-ship': {
    query: 'scene=ship&via=escape',
    async run(cam, game) {
      landed(game);
      cam.look(0, 1, 0.4);
      await cam.wait(3);
      for (const [b, up] of [[-60, 2], [-160, -14], [150, -6], [35, 3]]) { cam.look(b, up, 0.6); await cam.wait(4); }
      cam.look(-21, 2, 0.6); // the standing keep
      await cam.wait(3);
      cam.press('KeyF');
      cam.aim = null;
      await cam.until(() => cam.left, 25);
      await cam.wait(1);
    },
  },

  'quiet-shore': {
    query: 'scene=beach&via=ship',
    async run(cam, game) {
      landed(game);
      cam.look(0, -4, 0.4);
      await cam.wait(3);
      cam.look(-40, 4, 0.4); // the lighthouse
      await cam.wait(4);
      cam.look(-70, 3, 0.4); // the castle on the headland
      await cam.wait(3.5);
      cam.look(10, 4, 0.5); // the sun on the sea
      await cam.wait(3);
      cam.look(6, -8, 0.8);
      await cam.go(4, -8, { r: 1, most: 12 });
      cam.look(-10, 2, 0.4);
      await cam.wait(4);
    },
  },

  'standing-keep': island('the-standing-keep'),
  'counting-house': island('the-counting-house'),
  'drowned-temple': island('the-drowned-temple'),

  /** The whole thing: the build-up, the fight, and the end of it. */
  kraken: {
    query: 'scene=ship&meet=kraken&via=quiet-shore',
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
