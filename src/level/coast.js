// Things any place by the sea needs: light, boats that ride the swell, and
// somewhere to stop you walking off along the bottom.
import * as THREE from 'three';
import { FLAG, makeIcons } from '../world/World.js';
import { mulberry32 } from '../world/shapes.js';
import { WOOD } from './props.js';
import { brig } from './seaside.js';

const RAD = Math.PI / 180;
export const yawQuat = (a) => ({ x: 0, y: Math.sin(a / 2), z: 0, w: Math.cos(a / 2) });
/** Big things are made of several parts, each an entity of its own: each then gets one clean outline, and no more lines than that. */
export const CLEAN = FLAG.TONE | FLAG.FLAT;
/** Canvas, hung from its yard. (It is modelled solid, so it has to be very light stuff.) */
export const SAIL = { name: 'sail', toughness: 0.1, flammable: 2, density: 0.05, anchored: true, hang: true };

/** The direction to a sun at a bearing (degrees clockwise from north) and a height over the horizon. */
export function sunAt(bearing, up) {
  const a = bearing * RAD, e = up * RAD;
  return [Math.sin(a) * Math.cos(e), Math.sin(e), -Math.cos(a) * Math.cos(e)];
}

/**
 * Draw in ink by the light of that sea's sun. Plain outlines: no cast shadows
 * and no hatching on the sides away from the sun. Both were tried, and the
 * fields of `:` they made read less like ASCII art (and the shadows clipped
 * through things); H puts them back, to compare. `span`: how far off shadows
 * would be worked out.
 */
export function inkLight(game, sea, span = 45) {
  const { view } = game;
  view.aimSun(sea.sun, span);
  view.hatched = view.inked = true;
  view.shadows = view.toned = false;
}

/**
 * From far off, a group of things is drawn as one icon: an island's buildings
 * seen from the sea are smaller than a cell, and their outlines would only be a
 * muddle. Once they are bigger on screen than the icon they are themselves
 * again. `members`: the entities it stands for (made already); `icons`: largest
 * first, as for any icon. Returns the entity the icon belongs to (it has no
 * shape of its own), or null if there was nothing to stand for.
 */
export function farOff(world, name, members, icons, { cull = 0.12, above = -Infinity, measure = members } = {}) {
  members = members.filter((e) => e && !e.removed && e.kind !== 'terrain');
  if (!members.length) return null;
  const box = new THREE.Box3(); // (`measure`: those of them to take its size from, if not all)
  for (const e of measure) { if (!e || e.removed) continue; e.group.updateMatrixWorld(true); box.union(new THREE.Box3().setFromObject(e.group)); }
  box.min.y = Math.max(box.min.y, above); // (what is under the water doesn't count towards how big it looks)
  const empty = new THREE.BufferGeometry();
  empty.setAttribute('position', new THREE.Float32BufferAttribute([], 3));
  const ent = world.addMesh({ name, geometry: empty, collide: false, backdrop: true, noShadow: true, noMirror: true });
  ent.box = box; // (it stands at the origin, unturned: the world's box is its own)
  ent.icons = makeIcons(icons);
  ent.iconCull = cull;
  ent.iconFront = ent.iconSolid = true;
  for (const e of members) e.hideWith = ent;
  return ent;
}

/** The entities made since `id` (a world.nextId taken before they were). */
export const madeSince = (world, id) => [...world.entities.values()].filter((e) => e.id >= id);

/**
 * Returns afloat(name, x, z, yaw, parts, { roll, sail, scale }): something
 * riding the swell. parts: [pieces, options] each. `sail`: metres a second, the
 * way it faces; it comes round again from where it started when it is far off.
 */
export function fleet(world, sea, seed = 8) {
  const rng = mulberry32(seed);
  return (name, x, z, yaw, parts, { roll = 0.03, sail = 0, scale = 1 } = {}) => {
    const at = { x, y: 0, z, q: yawQuat(yaw) };
    let t = rng() * 9;
    return parts.map(([pieces, o], i) => world.addConvex({
      name, position: [x, sea.level, z], rotation: at.q, pieces, flags: CLEAN, anchored: false, noShadow: true, ...WOOD, ...o,
      update(ent, dt, w) {
        if (!i) { // the first part works out where they all are
          t += dt;
          at.x += Math.sin(yaw) * sail * dt; at.z += Math.cos(yaw) * sail * dt;
          if (Math.hypot(at.x - x, at.z - z) > 330) { at.x = x; at.z = z; }
          const b = Math.floor(t * 7) / 7, a = roll * Math.sin(b * 0.9), c = roll * 0.6 * Math.sin(b * 0.7 + 1), h = yaw / 2;
          at.y = sea.level + 0.25 * scale * Math.sin(b * 0.8);
          // turned to its heading, then rolled and pitched a little
          const q = { x: Math.cos(h) * c / 2 + Math.sin(h) * a / 2, y: Math.sin(h), z: Math.cos(h) * a / 2 - Math.sin(h) * c / 2, w: Math.cos(h) }, n = Math.hypot(q.x, q.y, q.z, q.w);
          at.q = { x: q.x / n, y: q.y / n, z: q.z / n, w: q.w / n };
        }
        ent.body.setTranslation(at, false);
        ent.body.setRotation(at.q, false);
        w._syncOne(ent);
      },
    }));
  };
}

/** The wizard's own ship, as the parts fleet() wants. */
export function brigParts() {
  const ship = brig();
  return [[ship.hull, { hatch: '=' }], [ship.deck, { hatch: '=' }], [ship.rig, {}], ...ship.sails.map((s) => [[s], SAIL])];
}

/**
 * You can paddle, but not walk off along the bottom of the sea. Returns the
 * function that sees to it, to be called every step. depth(x, z): how deep the
 * water is at a point (under 0: dry land).
 */
export function paddling(game, depth) {
  let dry = null;
  return () => {
    const p = game.player?.position;
    if (!p) return;
    if (depth(p.x, p.z, p.y - 0.8) < 0.9 || !dry) { if (game.player.grounded || !dry) dry = { x: p.x, y: p.y - 0.85, z: p.z }; return; }
    game.player.moveTo(dry);
    if (game.msgT <= 0) game.say('That is as far as you can wade.', 3);
  };
}
