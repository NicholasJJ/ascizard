// The sunken shrine: a dive, a long way down, to a face cut in a cliff at the
// bottom of the sea, and what is kept behind it.
//
//   ?scene=deep        &from=x,y,z to start somewhere else in it
//                      &via=ship: come in by sea, aboard your ship (level/aboard.js)
//
// An experiment in how the world can look under water, in ink only:
//   - murk: what is far off turns from black ink to blues and then breaks up;
//     past a certain distance there is nothing but water (cut off for real, so
//     that what can't be seen can't be cut either)
//   - the water itself (a backdrop all round): lines across it, closer together
//     the deeper and darker it is, broken where shafts of light come down
//   - the shafts drawn in front of things too, as strokes along them
//   - the light on the sea bed: a moving net of caustics
//   - the surface seen from below: a bright window straight up, mirror-dark
//     outside it
//   - marine snow, your own bubbles, kelp, fish (><>)
//   - and down in the dark: writing on the walls in no letters anyone knows,
//     eyes in the walls that open as you go by, an idol, a pit
//
// The way through, roughly (to be gone over properly later):
//   the stones    a ring of them standing up out of the sea, far from any land;
//                 your ship anchors in the middle and you go over the side
//   the reef      where you come down, under the ship: kelp, a wreck
//   the drop      the reef ends in a cliff; far below, ruins
//   the ruins     blocks of stone too big and not square, monoliths with writing
//                 on them, an arch with its lintel held up by two pillars
//   the face      cut in the cliff at the end of an old road. Its mouth is the
//                 way in, but stone feelers hang across it. Cut them (stone is
//                 dear), or find the crack higher up, choked with weed (cheap)
//   the hall      leaning pillars, writing, eyes that open
//   the shrine    the idol, sitting over a pit. On the altar in front of it, the
//                 tablet: take it, and something in the pit wakes
//
// Fire won't light down here, and water is no use. Swimming: see player/Player.js.
// The cliff, the cave and the idol are modelled in Blender (art/deep.py).
import * as THREE from 'three';
import { FLAG } from '../world/World.js';
import { boxPoints, prismPoints, ellipsoidPoints, rockPoints, rotatePoints, offsetPoints as at, fbm, noise2, smoothstep, mulberry32 } from '../world/shapes.js';
import { loadArt } from './art.js';
import { CLEAN, farOff, inkLight } from './coast.js';
import { LANDMARKS } from './landmarks.js';
import { brig, spar } from './seaside.js';
import { STONE, WOOD } from './props.js';
import { CHART, prompt, takePrize } from './voyage.js';
import { DECK, GANGWAY, berth, lanes } from './aboard.js';
import { addSea } from '../world/sea.js';
import ART from './deep.art.json?url';
import { COLOR, COLS, VIEW_ROWS } from '../config.js';

export const ID = 'the-sunken-shrine';
const V = (x, y, z) => new THREE.Vector3(x, y, z);
const FOOT = -42, FACE_Z = -92; // the sea bed in front of the cliff, and the cliff's face (art/deep.py)
const HALL = { x: 0, y: -39, z: -104 }, SHRINE = { x: 19, y: -47, z: -110 }, FLOOR = -54, PIT = { x: 19, z: -110 };
const NEAR = 7, FAR = 46; // the murk: where it begins, and where there is nothing to see any more
const BELOW = new THREE.Vector3(-0.45, -0.55, 0.35).normalize(); // in the cave: what light there is comes up out of the pit
const SUN = new THREE.Vector3(0.3, 0.72, 0.62).normalize();
/** Where your ship anchors: in the middle of the ring of stones, over the reef, her bow to the east. In from the south. */
const ANCHOR = { x: -4, z: 12, heading: Math.PI / 2, side: 1, dock: null, out: [0, 1] };
const RING = { x: 2, z: 10, r: 40 }; // the light, coming down: from well round to the south, so that the face in the cliff (which looks south) is lit, and its brow and eyes are dark
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const hash = (a, b, c = 0) => { let h = (a * 374761393 + b * 668265263 + c * 2147483647) | 0; h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };
const quat = (yaw, pitch = 0, roll = 0) => new THREE.Quaternion().setFromEuler(new THREE.Euler(pitch, yaw, roll, 'YXZ'));
const q4 = (q) => ({ x: q.x, y: q.y, z: q.z, w: q.w });

/** The sea bed. */
function height(x, z) {
  const shelf = -8 + (fbm(x * 0.07, z * 0.07) - 0.5) * 2.6 + Math.sin(x * 0.9 + z * 0.35) * 0.08; // (sand, in ripples)
  const drop = smoothstep(-16, -29, z);
  let h = shelf * (1 - drop) + (FOOT + (fbm(x * 0.03 + 4, z * 0.03) - 0.5) * 3.5) * drop;
  h -= 38 * smoothstep(-94, -100, z); // under the cliff: out of the way of the cave
  h += 36 * smoothstep(50, 95, Math.abs(x)) * smoothstep(-10, -40, z) + 6 * smoothstep(30, 60, Math.abs(x)) * (1 - drop); // the sides of the trench
  return h;
}

// ---- the water, drawn -----------------------------------------------------------------------------

const NOISE = /* glsl */ `
  float hash(vec2 p) { p = fract(p * vec2(0.1031, 0.1130)); p += dot(p, p.yx + 33.33); return fract((p.x + p.y) * p.x); }
  float noise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
  }
`;
const INKS = ['WATER', 'DEEP', 'SHALLOW', 'INK', 'SOFT', 'DIM', 'FAINT', 'GLOW'].map((k) => `const float ${k} = ${(COLOR[k] + 1).toFixed(1)};`).join('\n');
const VERT = /* glsl */ `
  varying vec3 vWorld;
  varying float vDepth;
  void main() {
    vec4 w = modelMatrix * vec4(position, 1.0);
    vWorld = w.xyz;
    vec4 mv = viewMatrix * w;
    vDepth = -mv.z;
    gl_Position = projectionMatrix * mv;
  }
`;
// The underside of the surface: straight up, a window on the sky with ripples across it; further over, the water's own dark, mirrored.
const UNDERSIDE = /* glsl */ `
  float underside(vec3 dir, vec2 p, vec2 at, float t) {
    if (dir.y > 0.62) { // inside the window
      float r = noise(p * 0.32 + vec2(t * 0.3, -t * 0.2)) * 3.0 + noise(p * 0.9 - t * 0.5);
      if (abs(fract(r) - 0.5) < 0.05) return SHALLOW;
      if (dir.y < 0.7 && mod(floor(at.x / 3.0) + floor(at.y / 4.0), 2.0) < 1.0) return WATER; // its rim, shimmering
      return 0.0;
    }
    float row = floor(at.y);
    if (mod(row, 8.0) < 1.0 && noise(vec2(at.x / 7.0 + noise(p * 0.2 + t * 0.2) * 6.0, row * 0.7)) < 0.62) return dir.y > 0.45 ? WATER : SHALLOW; // (lighter towards the horizon, where it is far)
    return 0.0;
  }
`;
const SURFACE = /* glsl */ `
  uniform float uId, uTime;
  varying vec3 vWorld;
  varying float vDepth;
  ${NOISE}
  ${INKS}
  ${UNDERSIDE}
  void main() {
    if (cameraPosition.y > vWorld.y) discard;
    vec3 dir = normalize(vWorld - cameraPosition);
    gl_FragColor = vec4(uId, underside(dir, vWorld.xz, gl_FragCoord.xy, uTime), 0.0, vDepth);
  }
`;
// Open water, all round, beyond everything else.
const WATER = /* glsl */ `
  uniform float uId, uTime, uDepth, uDread;
  uniform vec4 uThing;
  uniform vec3 uSun;
  varying vec3 vWorld;
  ${NOISE}
  ${INKS}
  ${UNDERSIDE}
  void main() {
    vec3 dir = normalize(vWorld - cameraPosition);
    vec2 at = gl_FragCoord.xy;
    float mark = 0.0;
    // how dark the water is that way: darker down, and darker the deeper you are
    float dark = clamp((uDepth - 3.0) / 55.0 + max(0.0, -dir.y) * 0.75 - max(0.0, dir.y) * 0.5 + uDread * 0.3, 0.0, 1.0);
    if (dir.y > 0.0 && uDepth < 30.0) mark = underside(dir, cameraPosition.xz + dir.xz / dir.y * uDepth, at, uTime);
    else {
      float row = floor(at.y);
      float gap = dark > 0.8 ? 2.0 : dark > 0.6 ? 4.0 : dark > 0.4 ? 8.0 : 0.0; // (in the light near the top: bare paper)
      // shafts: light coming down at a slant from above, the same few of them whichever way you look; bare paper in them
      float bearing = atan(dir.x, dir.z);
      float shaft = noise(vec2(bearing * 5.0 + dir.y * 1.5 + uTime * 0.04, 2.0)) * 0.7 + noise(vec2(bearing * 13.0 - uTime * 0.03, 7.0)) * 0.3;
      bool lit = shaft > 0.64 && dir.y > -0.55 && uDepth < 50.0;
      if (!lit && gap > 0.0 && mod(row, gap) < 1.0 && noise(vec2(at.x / 9.0 + row * 1.3, row * 0.37 + uTime * 0.15)) < 0.83) mark = dark > 0.55 ? DEEP : WATER;
    }
    // rays: light coming down through the water, spreading from the sun's place overhead
    vec3 side = normalize(cross(vec3(0.0, 1.0, 0.0), uSun) + vec3(1e-4, 0.0, 0.0)), up = cross(uSun, side);
    float ahead = dot(dir, uSun);
    if (ahead > -0.2 && uDepth < 48.0) {
      vec2 sq = vec2(dot(dir, side), dot(dir, up));
      float a = atan(sq.y, sq.x) / 6.2831853 + 0.5, r = acos(clamp(ahead, -1.0, 1.0));
      float px = max(length(vec2(dFdx(a), dFdy(a))), 1e-5);
      for (int i = 0; i < 2; i++) {
        float n = i == 0 ? 18.0 : 37.0;
        float k = floor(a * n + 0.5), off = abs(a * n - k) / n;
        float h = hash(vec2(k, n));
        float from = 0.25 + h * 0.35, to = from + 0.4 + hash(vec2(k + 4.0, n)) * 0.7 + 0.05 * sin(uTime * 0.9 + k);
        if (off < px * 0.8 && r > from && r < to && h > 0.35) mark = mark == 0.0 || mark == WATER ? SHALLOW : mark;
      }
    }
    // something very big, a long way off, going by
    if (uThing.w > 0.01) {
      vec2 q = vec2(atan(dir.x, dir.z) - uThing.x, asin(clamp(dir.y, -1.0, 1.0)) - uThing.y) / uThing.z;
      float body = length(vec2(q.x * 0.55, q.y * 1.8));
      float trail = q.x < 0.0 ? abs(q.y - sin(q.x * 3.0 + uTime) * 0.12) * 2.6 + max(0.0, -q.x - 2.4) : 9.0;
      if ((body < 1.0 || trail < 0.25 * (1.0 + q.x * 0.3)) && mod(floor(at.y), 2.0) < 1.0) mark = DEEP;
    }
    gl_FragColor = vec4(uId, mark, 0.0, 0.0);
  }
`;

// ---- the scene --------------------------------------------------------------------------------------

export async function buildDeep(world, game) {
  const rng = mulberry32(31);
  const rand = (a, b) => a + rng() * (b - a);
  const q = new URLSearchParams(location.search);
  const view = game.view;
  const art = await loadArt(ART);
  const uTime = { value: 0 }, uDepth = { value: 0 }, uDread = { value: 0 }, uThing = { value: new THREE.Vector4() };

  // the water: you can swim anywhere under the surface, and the far off goes into the murk
  game.swim = (p) => (p.y < 0.4 ? 0 : null);
  game.refuse = (glyph) => (glyph === '^' ? 'Fire, down here? It goes out before it is written.' : glyph === '#' ? 'There is water enough here already.' : null);
  game.camera.far = FAR + 6;
  game.camera.updateProjectionMatrix();
  view.aimSun(SUN, 46);
  view.hatched = view.inked = true;
  view.shadows = view.toned = false; // plain outlines in daylight, as everywhere (see inkLight)

  const terrain = world.addTerrain({ name: 'the sea bed', size: 320, segments: 160, height, flags: FLAG.TERRAIN, surface: () => 2 });
  const H = (x, z) => terrain.heightAt(x, z);
  const backdrop = world.addMesh({ name: 'the water', geometry: new THREE.SphereGeometry(FAR, 24, 16), collide: false, backdrop: true, flags: FLAG.INK | FLAG.FLAT | FLAG.NO_DEPTH, shader: { vertexShader: VERT, fragmentShader: WATER, uniforms: { uTime, uDepth, uDread, uThing, uSun: { value: SUN } }, side: THREE.BackSide, depthWrite: false } });
  backdrop.group.children[0].renderOrder = -1;
  backdrop.noShadow = true;
  const surface = world.addMesh({ name: 'the surface', geometry: new THREE.PlaneGeometry(400, 400).rotateX(Math.PI / 2), collide: false, backdrop: true, flags: FLAG.INK | FLAG.FLAT | FLAG.NO_DEPTH, shader: { vertexShader: VERT, fragmentShader: SURFACE, uniforms: { uTime } } });
  surface.noShadow = true;

  // ---- what was made in Blender ----
  const rock = art.shells.find((s) => s.role === 'rock'), idolShell = art.shells.find((s) => s.role === 'idol');
  world.addMesh({ name: 'rock', geometry: rock.geometry, flags: FLAG.TONE, color: COLOR.SOFT, hatch: '.' });
  // where the cliff's face is, at a height and a place along it (the nearest of its points to the south)
  const rp = rock.geometry.getAttribute('position');
  const front = (x, y, r = 1.2) => { let z = -200; for (let i = 0; i < rp.count; i++) if (Math.abs(rp.getX(i) - x) < r && Math.abs(rp.getY(i) - y) < r && rp.getZ(i) > z && rp.getZ(i) < -84) z = rp.getZ(i); return z; };
  world.addMesh({ name: 'the idol', geometry: idolShell.geometry, flags: FLAG.TONE, hatch: ':' });
  const idolEyes = art.props.filter((p) => p.kind === 'idol eye').map((p) => world.addConvex({ name: 'an eye of the idol', position: p.at, pieces: p.pieces, flags: FLAG.FLAT | FLAG.EDGELESS | FLAG.GLYPH, fill: '#', color: COLOR.GLOW, sliceable: false, noShadow: true }));

  const stone = (name, x, y, z, pieces, o = {}) => world.addConvex({ name, position: [x, y, z], pieces, ...STONE, flags: CLEAN, ...o });
  const panels = []; // faces with writing on them: { ent, w, top, face, seed, glow }
  const written = (ent, w, h, d, glow = 0) => { for (const face of [d / 2, -d / 2]) panels.push({ ent, w, top: h, face, seed: panels.length * 17 + 3, glow }); return ent; };
  /** A slab of cut stone standing on the sea bed (or on y), leaning as it likes. */
  const slab = (name, x, z, w, h, d, { yaw = 0, lean = 0, roll = 0, y = H(x, z) - 0.6, write = true, glow = 0, ...o } = {}) => {
    const ent = stone(name, x, y, z, [boxPoints(w, h, d, 0, h / 2, 0)], { rotation: q4(quat(yaw, lean, roll)), anchorY: 0, ...o });
    return write ? written(ent, w, h, d, glow) : ent;
  };

  // ---- the stones, and the reef under them -----------------------------------------------------
  // Above the water: the sea, the sky, and the tops of the stones. (Below it, that is all put away.)
  const sea = addSea(world, { level: 0, sun: SUN.toArray(), terrain, size: 320, tide: 0.1 });
  const BOAT = { x: ANCHOR.x, z: ANCHOR.z };
  // (where she will be, or go: nothing is to stand in her way)
  const { inward, outward } = lanes(ANCHOR);
  const under = (x, z, r) => Math.abs(z - ANCHOR.z) < 4.3 + r && x > ANCHOR.x - 15 - r && x < ANCHOR.x + 31 + r;
  const inLane = (x, z, r) => [...inward, ...outward].some((p) => Math.hypot(p.x - x, p.z - z) < r);
  for (let i = 0; i < 13; i++) {
    const a = (i / 13) * Math.PI * 2 + rand(-0.12, 0.12), r = RING.r + rand(-4, 4), x = RING.x + Math.cos(a) * r, z = RING.z + Math.sin(a) * r;
    if (inLane(x, z, 13)) continue;
    const h = -H(x, z) + rand(2.5, 8);
    slab('a standing stone', x, z, rand(2.4, 3.6), h, rand(1.6, 2.4), { yaw: a + Math.PI / 2 + rand(-0.3, 0.3), lean: rand(-0.12, 0.12), roll: rand(-0.1, 0.1), glow: 0.15, hatch: ':' });
  }
  slab('a standing stone', RING.x - 24, RING.z - 22, 3.4, 30, 2.4, { yaw: 0.6, lean: 0.42, roll: 0.1, glow: 0.2, hatch: ':' }); // and one, inside the ring, leaning out of it
  // from far out, the ring is a little drawing (landmarks.js): only above the water, where there is a far out to see it from
  const ring = farOff(world, 'the stones', [...world.entities.values()].filter((e) => e.name === 'a standing stone'), LANDMARKS[ID], { above: 0 });
  const ringIcons = ring?.icons;
  // rocks, here and there on the sand
  for (let i = 0; i < 16; i++) {
    const x = rand(-34, 34), z = rand(-14, 26);
    if (under(x, z, 3)) continue;
    const s = rand(0.8, 2.6);
    stone('rock', x, H(x, z) - 0.3, z, [rockPoints(rng, s * 1.3, s * 0.8, s)], { toughness: 25 });
  }
  // kelp: long strands that sway, each a row of lengths on bones (as the kraken's arms are)
  const kelp = [];
  const beds = [[-9, 4], [11, -3], [-22, 14], [18, 16]];
  for (let i = 0; i < 18; i++) {
    const [bx, bz] = beds[i % beds.length], x = bx + rand(-3.5, 3.5), z = bz + rand(-3.5, 3.5);
    if (under(x, z, 3) || Math.hypot(x + 15, z + 9) < 9) continue;
    const n = 8, len = rand(1.1, 1.6), pieces = [];
    for (let k = 0; k < n; k++) {
      const stem = prismPoints(0.07, 0.06, len, 5, k * len);
      const blade = [V(0, k * len + 0.1, 0), V(0, k * len + len, 0), V(0.03, k * len + len * 0.55, (k % 2 ? 1 : -1) * 0.75), V(-0.03, k * len + len * 0.6, (k % 2 ? 1 : -1) * 0.7)];
      pieces.push(Object.assign(stem, { bone: `b${k}` }), Object.assign(blade, { bone: `b${k}` }));
    }
    const ent = world.addConvex({ name: 'kelp', position: [x, H(x, z) - 0.1, z], pieces, toughness: 1, flammable: 1, flags: FLAG.FLAT, color: COLOR.DIM, noShadow: true, bendy: true, fine: true });
    kelp.push({ ent, n, len, seed: rand(0, 9), lean: rand(-0.2, 0.2), yaw: rand(0, 6.3) });
  }
  // the wreck: a ship on her side on the edge of the reef
  const W = { x: -15, z: -9 }, wq = quat(0.7, -0.1, 0.55);
  const ship = brig();
  for (const [pieces, o] of [[ship.hull, { hatch: '=' }], [ship.deck, { hatch: '=' }], [[ship.rig[0], spar([0, 2, -5.5], [0, 12, -5.5], 0.36, 0.3, 6)], {}]]) {
    world.addConvex({ name: 'the wreck', position: [W.x, H(W.x, W.z) - 1.2, W.z], rotation: q4(wq), pieces: pieces.map((pts) => pts.map((p) => p.clone().multiplyScalar(0.8))), ...WOOD, flags: CLEAN, toughness: 6, ...o });
  }
  world.addConvex({ name: 'a broken mast', position: [W.x + 7, H(W.x + 7, W.z - 4) + 0.3, W.z - 4], rotation: q4(quat(1.2, 0, Math.PI / 2 - 0.08)), pieces: [spar([0, 0, 0], [0, 13, 0], 0.3, 0.2, 6)], ...WOOD, flags: CLEAN });
  world.addConvex({ name: 'a sail, rotting', position: [W.x + 2, H(W.x, W.z) + 6, W.z + 1], pieces: [[V(0, 0, 0), V(0.05, 0, 0), V(0.6, -5, 2.4), V(0.4, -6.2, -0.6), V(0.2, -3, 3.4)]], anchored: false, flags: FLAG.FLAT, color: COLOR.SOFT, toughness: 0.1, noShadow: true });

  // ---- the ruins on the sea bed ----------------------------------------------------------------
  // an old road, from the foot of the reef to the face
  for (let z = -32; z > -90; z -= 3.3) {
    const x = Math.sin(z * 0.05) * 3 + rand(-0.3, 0.3);
    stone('a paving stone', x, H(x, z) - 0.25, z, [boxPoints(3.1, 0.5, 3.0, 0, 0, 0)], { rotation: q4(quat(rand(-0.12, 0.12), rand(-0.06, 0.06), rand(-0.06, 0.06))), sliceable: false });
  }
  // monoliths either side of it, written all over, none of them quite upright
  for (const [x, z, h, yaw, lean, roll] of [[-9, -40, 9, 0.2, 0.1, -0.12], [9.5, -46, 11, -0.3, -0.08, 0.15], [-11, -60, 12, 0.5, 0.18, 0.06], [12, -66, 8, -0.1, 0.05, -0.2], [-8, -78, 10, 0.1, -0.1, 0.14], [26, -58, 13, 0.9, 0.2, 0.1], [-28, -52, 9, -0.6, -0.15, 0.25]]) {
    slab('a monolith', x, z, 2.2, h, 0.9, { yaw, lean, roll, glow: 0.3 });
  }
  // blocks, every one as big as a house and not square
  for (let i = 0; i < 26; i++) {
    const x = rand(-45, 45), z = rand(-38, -88);
    if (Math.abs(x - Math.sin(z * 0.05) * 3) < 6) continue;
    const w = rand(2.5, 7), h = rand(1.5, 5), d = rand(2.5, 6);
    const pts = boxPoints(w, h, d, 0, h / 2, 0).map((p) => p.add(V(p.y * rand(-0.25, 0.25), 0, p.y * rand(-0.2, 0.2)))); // leaning out of true
    stone('a great block', x, H(x, z) - rand(0.5, 1.5), z, [pts], { rotation: q4(quat(rand(0, 6.3), rand(-0.25, 0.25), rand(-0.3, 0.3))) });
  }
  // an arch over the road: its lintel only rests on the pillars
  const AZ = -54, ax = Math.sin(AZ * 0.05) * 3;
  for (const s of [-1, 1]) slab('a pillar', ax + s * 4.6, AZ, 1.8, 10, 1.8, { yaw: 0.05, roll: s * -0.05, write: false });
  stone('the lintel', ax, H(ax, AZ) + 9.7, AZ, [boxPoints(11.5, 1.8, 2.2, 0, 0.9, 0)], { type: 'dynamic', rotation: q4(quat(0.05, 0, 0.03)) });
  // steps cut down the face of the drop, from the reef, going nowhere useful
  for (let i = 0; i < 14; i++) {
    const z = -17 - i * 0.95, x = 16 + i * 0.4, y = H(x, z) + 0.6;
    stone('a step', x, y, z, [boxPoints(4, 1.2, 1.2, 0, 0, 0)], { rotation: q4(quat(0.4, 0.05 * i, 0.08)), sliceable: false });
  }

  // ---- the face, and the ways past it ----------------------------------------------------------
  // The face itself is in parts, each with an outline of its own: a frowning brow, cheeks, a crest
  // going up the cliff, and two eyes of stone that are shut, until you come near.
  for (const s of [-1, 1]) {
    stone('the brow', s * 5.6, FOOT + 16.4, front(s * 5.6, FOOT + 16.4) + 1.2, [boxPoints(11.5, 2.2, 4.2, 0, 0, 0).map((p) => p.add(V(0, 0, p.y * 0.6)))], { rotation: q4(quat(0, 0.15, s * 0.2)), sliceable: false, hatch: ':' });
    stone('a cheek', s * 8.5, FOOT + 8, front(s * 8.5, FOOT + 8) + 0.6, [rockPoints(rng, 3.4, 2.8, 2.4, 16)], { sliceable: false, hatch: ':' });
  }
  stone('the crest', 0, FOOT + 18, front(0, FOOT + 20) + 0.6, [[V(-1.6, 0, 0), V(1.6, 0, 0), V(-0.8, 15, -3), V(0.8, 15, -3), V(0, 0, 2.6), V(0, 14, -1.2)]], { sliceable: false, hatch: ':' });
  const faceEyes = [-1, 1].map((s) => {
    const x = s * 6.4, y = FOOT + 13.4;
    return [x, y, front(x, y, 2) + 0.2];
  });
  // stone feelers hang across its mouth, held from above
  const bars = [];
  for (let i = 0; i < 9; i++) {
    const x = -4.8 + i * 1.2, pieces = [], long = 8 + (i === 0 || i === 8 ? -2 : 0);
    for (let k = 0; k < long; k++) {
      const y0 = FOOT + 6.8 + (Math.abs(i - 4) > 2 ? 2 : 0) - k * 0.85, w = 0.32 - k * 0.02, sway = Math.sin(k * 0.8 + i) * 0.18;
      pieces.push(at(prismPoints(w, w - 0.02, 0.88, 7, 0), sway, y0 - 0.88, 0));
    }
    bars.push(world.addConvex({ name: 'a stone feeler', position: [x, 0, Math.max(FACE_Z + 0.9, front(x, FOOT + 5, 1.5) + 0.5)], pieces, ...STONE, toughness: 14, hang: true, flags: CLEAN }));
  }
  // weed, grown thick in the crack higher up
  for (const [x, y, z] of [[8.8, -11, -96.3], [7.5, -16, -97.6], [6.2, -21, -99.2]]) {
    world.addConvex({ name: 'weed', position: [x, y, z], pieces: [ellipsoidPoints(1.9, 1.7, 1.9, 1)].map((pts) => pts.map((p) => p.multiplyScalar(0.9 + 0.2 * Math.random()))), toughness: 0.6, flags: FLAG.FLAT, color: COLOR.DIM, anchored: false, noShadow: true });
  }

  // ---- the hall ----------------------------------------------------------------------------------
  const hallFloor = HALL.y - 3.6;
  stone('the floor', HALL.x, hallFloor, HALL.z, [boxPoints(13, 0.6, 12, 0, -0.3, 0)], { sliceable: false });
  for (const [x, z, lean, roll] of [[-3.2, -100.5, 0.12, 0.1], [3.4, -101, -0.08, 0.14], [-3.6, -107.5, -0.14, -0.08], [3, -108, 0.1, -0.16]]) {
    stone('a pillar, leaning', x, hallFloor, z, [prismPoints(0.55, 0.45, 7.5, 8, 0), prismPoints(0.85, 0.85, 0.5, 8, 0), prismPoints(0.8, 0.9, 0.6, 8, 7)], { rotation: q4(quat(0, lean, roll)) });
  }
  for (const [x, z, yaw, roll] of [[-5.3, -103.5, Math.PI / 2 + 0.12, 0.08], [5.1, -102.5, Math.PI / 2 - 0.1, -0.1], [-1, -109.6, 0.06, 0.05]]) {
    slab('a wall of writing', x, z, 5.5, 6.5, 0.5, { yaw, roll, y: hallFloor, glow: 0.6 });
  }

  // ---- the shrine --------------------------------------------------------------------------------
  // its floor, round a pit: four slabs, leaving a hole in the middle
  for (const [x0, x1, z0, z1] of [[9.5, 28.5, -119, -114.5], [9.5, 28.5, -105.5, -101], [9.5, 14.5, -114.5, -105.5], [23.5, 28.5, -114.5, -105.5]]) {
    stone('the floor', (x0 + x1) / 2, FLOOR, (z0 + z1) / 2, [boxPoints(x1 - x0, 0.8, z1 - z0, 0, -0.4, 0)], { sliceable: false });
  }
  const ALTAR = { x: 25.2, z: -110 };
  written(stone('the altar', ALTAR.x, FLOOR, ALTAR.z, [boxPoints(1.4, 1.15, 2.8, 0, 0.58, 0)], { rotation: q4(quat(Math.PI / 2 + 0.05)), sliceable: false }), 1.4, 1.15, 2.8, 1);
  const tablet = stone('the tablet', ALTAR.x, FLOOR + 1.2, ALTAR.z, [boxPoints(0.5, 0.08, 0.8, 0, 0.04, 0)], { type: 'dynamic', sliceable: false, rotation: q4(quat(0.2)) });
  // the faithful, kneeling round the pit, their faces to it
  for (const a of [0.75, 2.4, 3.9, 5.5]) {
    const x = PIT.x + Math.cos(a) * 7.2, z = PIT.z + Math.sin(a) * 7.2;
    stone('a kneeling figure', x, FLOOR, z, [ellipsoidPoints(0.55, 0.65, 0.5, 1).map((p) => p.add(V(0, 0.6, 0))), ellipsoidPoints(0.45, 0.6, 0.4, 1).map((p) => p.add(V(0.25, 1.4, 0))), ellipsoidPoints(0.3, 0.35, 0.3, 1).map((p) => p.add(V(0.55, 2.05, 0)))], { rotation: q4(quat(Math.PI - a + Math.PI / 2)) });
  }

  // ---- eyes ---------------------------------------------------------------------------------------
  // In the walls of the hall and the way down: shut, until you come by. Then they open, and follow you.
  const eyes = [];
  const eye = (x, y, z, r, { far = 7, glow = false, hidden = false } = {}) => {
    const ball = world.addConvex({ name: 'an eye', position: [x, y, z], pieces: [ellipsoidPoints(r, r, r, 2)], flags: FLAG.FLAT, color: COLOR.SOFT, sliceable: false, noShadow: true, anchored: false });
    const pupil = world.addConvex({ name: 'an eye', position: [x, y, z], pieces: [ellipsoidPoints(r * 0.6, r * 0.13, 0.05, 1).map((p) => p.add(V(0, 0, r * 0.98)))], flags: FLAG.FLAT | FLAG.EDGELESS | FLAG.GLYPH, fill: '#', color: glow ? COLOR.GLOW : COLOR.INK, sliceable: false, noShadow: true, anchored: false });
    const e = { ball, pupil, at: V(x, y, z), far, open: hidden ? -1 : 0, hidden };
    eyes.push(e);
    return e;
  };
  for (const [x, y, z] of [[-5.6, -38, -99.5], [-6.6, -36, -106.5], [6.2, -37.5, -100], [5.9, -40.5, -107.5], [-2.6, -35, -110.2], [6.4, -44.5, -110.6], [8.6, -47, -108], [9.5, -45.5, -112.6]]) eye(x, y, z, 0.5);
  const deepEye = eye(PIT.x, FLOOR - 14, PIT.z, 2.6, { far: 30, glow: true, hidden: true });
  for (const [x, y, z] of faceEyes) eye(x, y, z, 2.3, { far: 26 });

  // ---- fish ---------------------------------------------------------------------------------------
  const schools = [
    { at: V(4, -5, 2), r: 9, n: 14, speed: 0.35, y: 2 }, { at: V(-15, -6, -9), r: 6, n: 9, speed: 0.5, y: 1.5 },
    { at: V(6, -32, -55), r: 14, n: 7, speed: 0.22, y: 4, big: true }, { at: V(-20, -10, 16), r: 7, n: 10, speed: 0.4, y: 2 },
  ].map((s) => ({ ...s, fish: Array.from({ length: s.n }, () => ({ a: rand(0, 6.3), r: rand(0.3, 1), y: rand(-1, 1), p: V(), last: V(), flip: 1 })), scare: 0 }));

  // ---- as it goes ---------------------------------------------------------------------------------
  let t = 0, woke = 0, breath = 2, snow = 0, wasInside = false, wasAbove = null;
  const said = new Set();
  const once = (key, when, text, secs = 7) => { if (!said.has(key) && when) { said.add(key); game.say(text, secs); } };
  const _q = new THREE.Quaternion(), _v = new THREE.Vector3(), UP = V(0, 1, 0), X = V(1, 0, 0), Z = V(0, 0, 1);
  const WHISPERS = ["ph'nglui", 'fhtagn', "y'hah", 'ia! ia!', "nnn'gha", "ul'ul", 'wgah', "ng'ah"];

  terrain.update = (ent, dt) => {
    t += dt;
    uTime.value = Math.floor(t * 7) / 7;
    const me = game.player?.position;
    if (!me) return;
    const eyeAt = game.player.eye;
    // In the cave there is no daylight: things are hatched in as if lit from below, out of the pit
    const inside = eyeAt.z < -95 && eyeAt.y < -28;
    if (inside !== wasInside) {
      wasInside = inside;
      view.aimSun(inside ? BELOW : SUN, 46);
      view.toned = inside;
    }
    // Above the water it is an ordinary day at sea, as far as the eye can see. Under it, the murk.
    const above = eyeAt.y > 0.05;
    if (above !== wasAbove) {
      wasAbove = above;
      sea.sleep(!above);
      if (ring) { ring.icons = above ? ringIcons : null; ring._asIcon = false; }
      backdrop.group.visible = surface.group.visible = !above;
      game.camera.far = above ? 900 : FAR + 6;
      game.camera.updateProjectionMatrix();
      if (above) inkLight(game, sea, 60);
      else { view.aimSun(inside ? BELOW : SUN, 46); view.hatched = view.inked = true; view.toned = inside; }
    }
    uDepth.value = -eyeAt.y;
    backdrop.group.position.copy(game.camera.position);
    backdrop.group.updateMatrixWorld();
    // kelp sways (every other step)
    if (Math.floor(t * 60) % 2 === 0) for (const k of kelp) {
      if (k.ent.removed) continue;
      const sway = (i) => 0.16 * Math.sin(t * 0.7 + k.seed + i * 0.45) * (0.4 + i / k.n);
      const p = V(0, 0, 0);
      const qq = new THREE.Quaternion();
      for (let i = 0; i < k.n; i++) {
        const bend = new THREE.Quaternion().setFromAxisAngle(UP, k.yaw).multiply(_q.setFromAxisAngle(X, k.lean * i / k.n + sway(i))).multiply(new THREE.Quaternion().setFromAxisAngle(Z, sway(i + 3) * 0.6));
        qq.copy(bend);
        const { group } = world._bone(k.ent, `b${i}`);
        group.quaternion.copy(qq);
        group.position.copy(p).sub(_v.set(0, i * k.len, 0).applyQuaternion(qq));
        p.add(_v.set(0, k.len, 0).applyQuaternion(qq));
      }
      world.poseBones(k.ent);
    }
    // marine snow, and your breath
    if ((snow -= dt) <= 0 && !above) {
      snow = 0.04;
      const a = Math.random() * 6.3, r = 2 + Math.random() * 10, y = eyeAt.y + (Math.random() - 0.3) * 6;
      if (y < -0.5) game.fx.bit({ x: eyeAt.x + Math.cos(a) * r, y, z: eyeAt.z + Math.sin(a) * r }, Math.random() < 0.8 ? '.' : "'", Math.random() < 0.5 ? COLOR.FAINT : COLOR.SOFT, 4, { x: 0.05, y: -0.12, z: 0.03 });
    }
    if ((breath -= dt) <= 0 && !above) {
      breath = 2.6 + Math.random();
      for (let i = 0; i < 5; i++) game.fx.bit({ x: eyeAt.x + (Math.random() - 0.5) * 0.3, y: eyeAt.y + 0.1, z: eyeAt.z + (Math.random() - 0.5) * 0.3 }, 'oO.o'[i % 4], COLOR.SHALLOW, 2.5, { x: (Math.random() - 0.5) * 0.3, y: 1.1 + Math.random() * 0.8, z: (Math.random() - 0.5) * 0.3 });
    }
    // fish go round, and away from you
    for (const s of schools) {
      const near = Math.hypot(me.x - s.at.x, me.z - s.at.z, me.y - s.at.y) < s.r * 1.3;
      s.scare += ((near ? 1 : 0) - s.scare) * Math.min(1, dt * 1.5);
      for (const f of s.fish) {
        f.a += dt * s.speed * (1 + s.scare * 1.5) / f.r;
        f.last.copy(f.p);
        const r = s.r * f.r * (1 + s.scare * 0.7);
        f.p.set(s.at.x + Math.cos(f.a) * r, s.at.y + f.y * s.y + Math.sin(f.a * 2 + f.r * 5) * 0.4, s.at.z + Math.sin(f.a) * r * 0.7);
      }
    }
    // the eyes
    for (const e of eyes) {
      if (e.hidden && !woke) { e.ball.group.visible = e.pupil.group.visible = false; continue; }
      const d = Math.hypot(eyeAt.x - e.at.x, eyeAt.y - e.at.y, eyeAt.z - e.at.z);
      e.open += ((d < e.far ? 1 : 0) - Math.max(0, e.open)) * Math.min(1, dt * (d < e.far ? 3 : 0.8));
      const look = _q.setFromUnitVectors(Z, _v.set(eyeAt.x - e.at.x, eyeAt.y - e.at.y, eyeAt.z - e.at.z).normalize());
      for (const part of [e.ball, e.pupil]) {
        part.group.visible = true;
        part.body.setRotation(q4(look), false);
        world._syncOne(part);
        part.group.scale.set(1, Math.max(0.06, e.open), 1); // shut, it is a slit
        part.group.updateMatrixWorld();
      }
      e.pupil.group.visible = e.open > 0.3;
    }
    // the idol's eyes smoulder, and after the tablet is taken they burn
    for (const ent of idolEyes) world.tint(ent, (Math.sin(t * (woke ? 9 : 1.3)) > (woke ? -0.6 : 0.2)) ? COLOR.GLOW : COLOR.DEEP);
    // something very big goes by in the distance, now and then
    const pass = (t % 70) / 70;
    uThing.value.set(-1.2 + pass * 5, -0.25, 0.35, me.y < -25 && pass < 0.6 ? Math.sin(pass / 0.6 * Math.PI) : 0);
    uDread.value += ((woke ? 1 : 0) - uDread.value) * Math.min(1, dt * 0.3);
    // whispers in the shrine
    const inShrine = Math.hypot(me.x - SHRINE.x, me.z - SHRINE.z) < 12 && me.y < -42;
    if (inShrine && Math.random() < dt * (woke ? 1.2 : 0.35)) {
      const a = Math.random() * 6.3;
      game.fx.word({ x: SHRINE.x + Math.cos(a) * 9, y: FLOOR + 2 + Math.random() * 6, z: SHRINE.z + Math.sin(a) * 9 }, WHISPERS[(Math.random() * WHISPERS.length) | 0], COLOR.GLOW, 3);
    }

    // what is said on the way
    once('wreck', Math.hypot(me.x - W.x, me.z - W.z) < 9, 'A ship, on her side in the sand. Her name has been scraped off the stern, carefully, from the inside.');
    once('drop', me.z < -16 && me.z > -24, 'The reef ends. Below, a long way down, there are shapes too square to be rocks.');
    once('ruins', me.y < -30 && me.z < -30, 'Blocks of stone, each as big as a house and none of them quite square. The angles are wrong in a way that is hard to look at for long.', 9);
    once('face', me.z < -76 && me.y < -24, 'A face, cut into the cliff. Its mouth is the way in, and something hangs across it.', 7);
    once('hall', me.z < -97 && me.y < -32 && Math.abs(me.x) < 7, 'Writing, on every wall. It is in no letters you know, but it was written by something that knew you would read it.', 9);
    once('shrine', inShrine, 'It sits facing the way in, as if it had been waiting. It is only stone. Its eyes are not.', 8);
    if (!woke && !tablet.removed) {
      const p = tablet.body.translation();
      if (Math.hypot(me.x - p.x, me.y - 0.6 - p.y, me.z - p.z) < 1.8) {
        world.dead.push(tablet);
        takePrize(ID);
        woke = t;
        game.shake = 0.6;
        for (const panel of panels) panel.glow = 1;
        game.say('The tablet comes away from the altar. Far down in the pit, something opens an eye.', 10);
      }
    }
    if (woke && t - woke > 9) once('leave', true, 'Every eye in the place is open now. It would be a good time to be somewhere else.', 6);
  };

  // ---- passes over the text, after the world is drawn ----------------------------------------------
  const ramp = [COLOR.INK, COLOR.DEEP, COLOR.WATER, COLOR.SHALLOW];
  const plain = new Set([COLOR.INK, COLOR.DIM, COLOR.SOFT, COLOR.FAINT]);
  const ALPHABET = [...'ÞðÆØ§¶¤±×÷%&?{}ƒßµ'].map((c) => c.charCodeAt(0));
  const _inv = new THREE.Matrix4(), _p = new THREE.Vector3(), cam = new THREE.Vector3(), dir = new THREE.Vector3();
  const fwd = new THREE.Vector3();

  /** Writing on whatever has it: one glyph to a cell, at fixed places on the stone, so that it holds still as you move. */
  function writing(v, screen) {
    const { cols, rows, owner, ownerDepth, charId } = v;
    const GW = 0.42, GH = 0.8;
    for (const pn of panels) {
      if (pn.ent.removed) continue;
      _inv.copy(pn.ent.group.matrixWorld).invert();
      const id = pn.ent.id, shine = pn.glow > 0.5 && Math.sin(t * 2 + pn.seed) > -0.2;
      for (let cy = 0; cy < rows; cy++) for (let cx = 0; cx < cols; cx++) {
        const i = cy * cols + cx;
        if (owner[i] !== id) continue;
        const ch = screen.chars[i];
        if (charId[i] && ch !== 58 && ch !== 61 && ch !== 32) continue; // its outline stays
        const d = ownerDepth[i], cw = v.cellWidthAt(d);
        _p.copy(v._cellWorld(cx, cy, d)).applyMatrix4(_inv);
        if (Math.abs(_p.z - pn.face) > Math.max(0.12, cw)) continue; // another side of it
        const u = _p.x + pn.ent.box.max.x, w = _p.y;
        const col = Math.floor(u / GW), row = Math.floor((pn.top - w) / GH);
        if (row % 5 === 4 || hash(col >> 2, row, pn.seed) < 0.12) continue; // the gaps between words, and lines
        const fu = u / GW - col, fv = (pn.top - w) / GH - row;
        if (cw > GW * 1.1) { if (hash(cx, cy, pn.seed) < 0.3) { screen.chars[i] = 46; screen.fg[i] = COLOR.DIM; } continue; } // too far to make out
        if (Math.abs(fu - 0.5) > (cw / GW) * 0.5 || Math.abs(fv - 0.5) > ((cw * 2) / GH) * 0.5) continue; // one cell to a glyph
        screen.chars[i] = ALPHABET[Math.floor(hash(col, row, pn.seed) * ALPHABET.length)];
        screen.fg[i] = shine ? COLOR.GLOW : COLOR.DIM;
      }
    }
  }

  /** Light on the sea bed, in a moving net. */
  function caustics(v, screen) {
    if (wasAbove) return;
    const { cols, rows, owner, ownerDepth, charId } = v;
    const k = uTime.value;
    for (let cy = 0; cy < rows; cy++) for (let cx = 0; cx < cols; cx++) {
      const i = cy * cols + cx;
      if (screen.chars[i] !== 32 || charId[i] || !owner[i] || owner[i] === backdrop.id || owner[i] === surface.id) continue;
      const d = ownerDepth[i];
      if (!(d < 34)) continue;
      const p = v._cellWorld(cx, cy, d);
      if (p.y < -24) continue;
      const a = noise2(p.x * 0.42 + k * 0.45, p.z * 0.42), b = noise2(p.x * 0.58 - k * 0.3 + 9, p.z * 0.58 + 3);
      const thin = (0.008 + v.cellWidthAt(d) * 0.1) * smoothstep(-24, -6, p.y);
      if (Math.abs(a - b) < thin) { screen.chars[i] = hash(cx, cy) < 0.5 ? 126 : 45; screen.fg[i] = COLOR.SHALLOW; }
    }
  }

  /** Shafts of light, drawn in front of things too: strokes along them, here and there. */
  function shafts(v, screen) {
    const { cols, rows, ownerDepth, charId, owner } = v;
    cam.copy(game.camera.position);
    game.camera.getWorldDirection(fwd);
    const beat = Math.floor(t * 7);
    // which way a shaft runs on the screen
    const a = v.project(_p.copy(cam).addScaledVector(fwd, 10)), b = v.project(_p.copy(cam).addScaledVector(fwd, 10).addScaledVector(SUN, 3));
    let stroke = 124;
    if (a && b) { const dc = b.c - a.c, dr = (b.r - a.r) * 2; stroke = Math.abs(dc) < Math.abs(dr) * 0.4 ? 124 : dc * dr < 0 ? 47 : 92; }
    if (cam.y < -60) return;
    for (let cy = 0; cy < rows; cy++) for (let cx = 0; cx < cols; cx++) {
      const i = cy * cols + cx;
      if (screen.chars[i] !== 32 && !(owner[i] === backdrop.id && !charId[i])) continue;
      if (hash(cx, cy, beat) > 0.45) continue;
      const end = Math.min(ownerDepth[i] || 30, 30);
      dir.copy(v.cellRay(cx, cy).dir);
      let sum = 0;
      for (let s = 1.5; s < end; s += 3.2) {
        const x = cam.x + dir.x * s, y = cam.y + dir.y * s, z = cam.z + dir.z * s;
        if (y > -0.5) break;
        const up = -y / SUN.y, sx = x + SUN.x * up, sz = z + SUN.z * up;
        const band = noise2(sx * 0.11 + t * 0.03, sz * 0.11) * 0.75 + noise2(sx * 0.37, sz * 0.37 - t * 0.05) * 0.25;
        if (band > 0.66) sum += Math.exp(y / 26) * 0.45;
      }
      if (sum > 0.55) { screen.chars[i] = stroke; screen.fg[i] = COLOR.SHALLOW; }
    }
  }

  /** The murk: far things go blue, and then to pieces. */
  function murk(v, screen) {
    if (wasAbove) return;
    const { cols, rows, charDepth } = v;
    const beat = Math.floor(t * 7);
    for (let i = 0; i < cols * rows; i++) {
      if (screen.chars[i] === 32) continue;
      const d = charDepth[i];
      if (!(d < Infinity) || d < NEAR) continue;
      const k = (d - NEAR) / (FAR - NEAR);
      if (plain.has(screen.fg[i])) screen.fg[i] = ramp[clamp(Math.floor(k * 4), 0, 3)];
      if (k > 0.7 && hash(i, beat) < (k - 0.7) * 2.6) screen.chars[i] = 32;
    }
  }
  view.post.push(writing, caustics, murk); // (shafts(): tried, and too busy; the rays in the water behind are enough)

  // fish: drawn over the view, behind whatever is nearer
  game.drawn.push((screen) => {
    const v = game.view;
    if (wasAbove) return;
    for (const s of schools) for (const f of s.fish) {
      const p = v.project(f.p);
      if (!p || p.depth < 2 || p.depth > FAR) continue;
      const r = Math.floor(p.r), c = Math.round(p.c);
      if (r < 0 || r >= VIEW_ROWS || c < 1 || c >= COLS - 6) continue;
      if (p.depth > v.ownerDepth[r * COLS + c] * 1.02) continue;
      const q2 = v.project(f.last);
      if (q2 && Math.abs(q2.c - p.c) > 0.02) f.flip = q2.c < p.c ? 1 : -1;
      const big = s.big && p.depth < 20;
      const body = big ? (f.flip > 0 ? ">))'>" : "<'((<") : f.flip > 0 ? '><>' : '<><';
      const k = (p.depth - NEAR) / (FAR - NEAR);
      screen.write(c - (body.length >> 1), r, body, k < 0 ? COLOR.INK : ramp[clamp(Math.floor(k * 4), 0, 3)]);
    }
  });

  // back up the ship's side, from anywhere along it near the surface
  let her = null;
  const alongside = () => {
    if (!her || her.holds()) return false;
    const e = game.player.eye, p = her.toLocal(e);
    return e.y > -3.5 && e.y < 1.5 && p.z > -18 && p.z < 13 && Math.abs(p.x) < 7.5;
  };
  game.use = () => { if (!alongside()) return; const p = her.toWorld(new THREE.Vector3(Math.sign(her.toLocal(game.player.eye).x) * 3.2, DECK, GANGWAY.z)); game.player.moveTo(p); game.say('You climb her side, and stand dripping on the deck.', 3); };
  game.usable = () => alongside();
  game.drawn.push((screen) => { if (game.mode === 'walk' && !game.menu && alongside()) prompt(screen, 'F: climb back aboard'); });
  const moor = berth(world, game, { sea, berth: ANCHOR, here: CHART.find((c) => c.id === ID), arrive: 'The sails come in, and the anchor goes down among the stones. Over the side, the water is very clear, and very deep.' });
  her = moor.vessel;

  const from = q.get('from')?.split(',').map(Number);
  if (from) return { start: { x: from[0], y: from[1], z: from[2] }, yaw: 0, pitch: -0.45, intro: 'Under the sea, over a reef. W swims the way you look; Space swims up.' };
  if (moor.start) return { start: moor.start, yaw: moor.yaw, pitch: moor.pitch, intro: 'Nothing on the chart here but a ring of rocks. There is nothing on the sea either: only stones, standing up out of it.' };
  // (opened on its own: on deck, at the gangway, looking over the side)
  const deck = her.place({ x: 2.6, y: DECK, z: GANGWAY.z, yaw: -Math.PI / 2, pitch: -0.5 });
  return { ...deck, intro: 'Your ship, at anchor in a ring of stones. Go over the side: under water, W swims the way you look and Space swims up. F, back alongside, to climb aboard.' };
}
