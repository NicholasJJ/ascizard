// The sea, and the sun over it.
//
// Both are drawn as engravings: their shaders don't colour anything in, they
// say where there is a mark of ink and where bare paper, and ascii/ink.js finds
// characters of that shape. Light is where there is no ink. So the sea is
// broken strokes along the crests of its waves; things are mirrored in it as
// more strokes; and towards the sun the strokes fall away and glitter takes over.
//
// The waves themselves are not ink but typing: a crest is worked out a column
// of text at a time and written the way it would be by hand, __.--'--.__ (see
// waves, at the bottom). Out at sea they are strings of little humps. Near land
// the sea knows how far off the shore is (not how deep it is: a steep beach has
// waves too), and rollers come in along it, close up as they slow, break into
// lines of foam and run up the sand as a thin sheet of water that slides back
// again before the next.
//
// The marks are redrawn a few times a second, not every frame: like drawings on
// paper being changed, and steadier to read.
import * as THREE from 'three';
import { COLOR } from '../config.js';
import { FLAG } from './World.js';

const BEAT = 1 / 7; // seconds between one drawing of the sea and the next
const LAP = 4.6; // seconds from one wave reaching the shore to the next
const RUN = 3; // metres between them as they come up to it
const CLIMB = 0.3; // how high up the beach the last of one gets, metres
const SWELL = 0.6; // how high a wave stands, metres: its line is humped by that much, as it looks from wherever you are

const NOISE = /* glsl */ `
  float hash(vec2 p) { p = fract(p * vec2(0.1031, 0.1130)); p += dot(p, p.yx + 33.33); return fract((p.x + p.y) * p.x); }
  float noise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
  }
`;
// What a mark says: the number of its colour, plus one (no ink is zero).
const INKS = ['SUN', 'WATER', 'DEEP', 'SHALLOW', 'INK', 'SOFT', 'DIM', 'FAINT'].map((k) => `const float ${k} = ${(COLOR[k] + 1).toFixed(1)};`).join('\n');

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

const SEA = /* glsl */ `
  uniform float uId, uTime, uLevel, uLand, uGloom, uGrid, uWash;
  uniform vec4 uLurk;
  uniform vec3 uSun, uShip;
  uniform sampler2D uBed, uMirror;
  uniform vec2 uSize;
  varying vec3 vWorld;
  varying float vDepth;
  ${NOISE}
  ${INKS}

  const float LAP = ${LAP.toFixed(2)}, RUN = ${RUN.toFixed(2)}, CLIMB = ${CLIMB.toFixed(2)};

  /** The sea bed under a point: how high it is, and how far out from the shore this is (metres; less than nothing inland). */
  vec2 bedAt(vec2 p) {
    vec2 g = (p / uLand + 0.5) * uGrid - 0.5, i = floor(g), f = g - i;
    vec2 a = texture2D(uBed, (i + 0.5) / uGrid).rg, b = texture2D(uBed, (i + vec2(1.5, 0.5)) / uGrid).rg;
    vec2 c = texture2D(uBed, (i + vec2(0.5, 1.5)) / uGrid).rg, d = texture2D(uBed, (i + 1.5) / uGrid).rg;
    return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
  }

  /** How far up the beach a wave has got, 0..1, for how far (0..1) through its time it is: up quickly, back slowly. */
  float swash(float t) { return t < 0.3 ? sin(t / 0.3 * 1.5708) : pow(1.0 - (t - 0.3) / 0.7, 1.6); }

  void main() {
    // where this is on the ocean: the world turns about a ship, which is at uShip.xy on it, heading uShip.z
    vec2 h = vec2(cos(uShip.z), sin(uShip.z));
    vec2 p = uShip.xy + vec2(vWorld.x * h.x - vWorld.z * h.y, vWorld.x * h.y + vWorld.z * h.x);
    vec3 eye = cameraPosition - vWorld;
    float dist = length(eye.xz);
    vec3 V = normalize(eye);
    // how much of the sea a sub-pixel covers: deep (away from the viewer), and wide
    vec2 px = vec2(max(1e-4, length(vec2(dFdx(p.x), dFdx(p.y)))), max(1e-4, length(vec2(dFdy(p.x), dFdy(p.y)))));

    float shore = bedAt(p).y;
    // the shore's own time: a wave reaches it a little sooner here, a little later there
    float beat = uTime / LAP + noise(p * 0.07) * 1.4;
    // the waves coming in to it, one to every whole number: they are further apart the further out, and close up as they slow
    float F = log(1.0 + 0.2 * max(shore, 0.0) / RUN) / 0.2 + beat + noise(p * 0.3) * 0.12;
    float behind = F - floor(F + 0.5); // how far (in waves) this is to seaward of the nearest one's front
    float wash = 3.0 + noise(p * 0.2 + 9.0) * 1.5; // how far out the white water goes

    // --- the edge of it, lying on the sand: only as far up as this wave has got, and bare but for its bubbles
    if (uWash > 0.5) {
      float got = CLIMB * swash(fract(beat)) * (0.5 + noise(p * 0.45 + 3.0));
      if (vWorld.y - uLevel > got) discard;
      float fizz = 0.0;
      vec2 g = p * 3.2, c = floor(g), at2 = (c + 0.25 + 0.5 * vec2(hash(c), hash(c + 7.0))) / 3.2 - p;
      if (px.y < 0.2 && hash(c + 3.0) > 0.5 && abs(at2.x) < px.x * 0.55 && abs(at2.y) < px.y * 1.6) fizz = SHALLOW;
      gl_FragColor = vec4(uId, fizz, 0.0, vDepth);
      return;
    }

    // --- the sun in it: the steeper a wave would have to be to throw the sun at you from here, the fewer do
    vec3 H = normalize(V + uSun);
    float slope = (1.0 - H.y * H.y) / (H.y * H.y);
    float shine = exp(-slope / 0.034);

    // (the waves are typed, not inked: see waves, below)
    float mark = 0.0;

    // --- things mirrored in it, shaken by the waves: their outlines in pieces, and a few dark strokes within them
    vec2 at = gl_FragCoord.xy;
    float row = floor(at.y / 4.0);
    float shake = (noise(vec2(row * 1.7, uTime * 1.6)) - 0.5) * 7.0 + (noise(vec2(p.x / (px.x * 12.0), row + uTime)) - 0.5) * 4.0;
    vec4 m = texture2D(uMirror, (at + vec2(shake, 0.0)) / uSize), m2 = texture2D(uMirror, (at + vec2(shake + 1.0, 0.0)) / uSize);
    if (m.r > 0.5 || m2.r > 0.5) {
      mark = 0.0;
      if ((m.r > 0.5) != (m2.r > 0.5) && hash(vec2(row, floor(at.x / 16.0) + floor(uTime * 2.0))) < 0.8) mark = DEEP;
      else if (mod(floor(at.y), 4.0) < 1.0 && noise(vec2(at.x / 11.0 + row * 2.3, row * 1.7 + uTime * 0.8)) < mix(0.72, 0.5, m.g)) mark = DEEP;
    }

    // --- glitter: where the sun is in the sea the paper is left bare, with a few separate glints on it
    float ragged = noise(vec2(p.x / (px.x * 20.0), p.y / (px.y * 8.0) + uTime * 0.6));
    if (shine > 0.2 + ragged * 0.22 && m.r < 0.5) mark = 0.0;
    float spark = noise(vec2(p.x / (px.x * 9.0) + uTime * 0.7, floor(at.y / 8.0) * 3.8 + uTime * 1.3)) * 0.75 + hash(vec2(floor(at.x / 5.0), floor(at.y / 8.0)) + floor(uTime * 3.0)) * 0.25;
    // each lies at its own height in its line of text, and some have a bend in them
    vec2 glint = vec2(floor(at.x / 13.0 + hash(vec2(floor(at.y / 8.0), 4.0)) * 9.0), floor(at.y / 8.0));
    float lie = 1.0 + floor(hash(glint + floor(uTime * 1.5)) * 5.0) + (hash(glint + 2.0) > 0.6 ? floor(mod(at.x / 4.0, 2.0)) * 2.0 : 0.0);
    if (floor(mod(at.y, 8.0)) == lie && spark < shine * 0.84 && shine > 0.1) mark = SUN;

    // --- something down there: a long body, with its arms trailing after it
    if (uLurk.w > 0.02) {
      vec2 d = vWorld.xz - uLurk.xy, f = vec2(sin(uLurk.z), -cos(uLurk.z));
      float lng = dot(d, f), wid = dot(d, vec2(-f.y, f.x)) + noise(p * 0.5 + uTime) * 0.8;
      bool in_ = length(vec2(wid / 3.6, (lng - 2.0) / 8.0)) < uLurk.w;
      for (int i = -1; i < 2; i++) {
        float k = float(i), back = -lng - 4.0;
        if (back > 0.0 && back < 15.0 && abs(wid - k * (1.2 + back * 0.16) - sin(back * 0.5 - uTime * 2.2 + k * 2.0) * 1.1) < 0.75 * uLurk.w * (1.0 - back / 17.0)) in_ = true;
      }
      if (in_) mark = DEEP;
    }

    // --- the shore: bare white wash behind each line of foam as it comes in (the lines are typed too), with its bubbles
    if (shore < wash) {
      bool white = behind > 0.0 || shore < 0.3;
      if (mark != SUN) mark = 0.0;
      if (white && mark == 0.0 && px.y < 0.2) { // bubbles, close to
        vec2 g = p * 3.2, c = floor(g);
        vec2 at2 = (c + 0.25 + 0.5 * vec2(hash(c), hash(c + 7.0))) / 3.2 - p;
        if (hash(c + 3.0) > 0.35 && abs(at2.x) < px.x * 0.55 && abs(at2.y) < px.y * 1.6) mark = SHALLOW;
      }
    }

    // --- the horizon
    if (px.y > 60.0 && shine < 0.25) mark = DEEP;

    gl_FragColor = vec4(uId, mark, 0.0, vDepth);
  }
`;

const SKY = /* glsl */ `
  uniform float uId, uTime, uGloom;
  uniform vec3 uSun;
  varying vec3 vWorld;
  varying float vDepth;
  ${NOISE}
  ${INKS}
  const float TAU = 6.2831853;

  void main() {
    vec3 dir = normalize(vWorld - cameraPosition);
    // where this is on a flat sheet held up square to the sun
    vec3 side = normalize(cross(vec3(0, 1, 0), uSun)), up = cross(uSun, side);
    float ahead = dot(dir, uSun);
    vec2 q = vec2(dot(dir, side), dot(dir, up)) / max(ahead, 0.05);
    float r = length(q), a = atan(q.y, q.x) / TAU + 0.5;
    float px = max(length(vec2(dFdx(q.x), dFdx(q.y))), 1e-5);
    float mark = 0.0;
    const float R = 0.058;
    if (ahead > 0.1) {
      if (abs(r - R) < px * 0.75) mark = SUN;
      // rays: lines straight out from the sun; between any two another begins further out, so they never thin away
      float n = 24.0, from = R * 1.45;
      for (int i = 0; i < 4; i++) {
        float k = floor(a * n + 0.5), off = abs(a * n - k) / n * TAU * r;
        bool old = i > 0 && mod(k, 2.0) < 0.5;
        float h = hash(vec2(k, n));
        float start = from * (1.0 + (i == 0 ? 0.12 : 0.5) * h);
        float stop = start * (1.8 + 1.6 * hash(vec2(k + 9.0, n))) * (1.0 + 0.06 * sin(uTime * 1.3 + k * 2.1));
        if (!old && off < px * 0.7 && r > start && r < stop && h < 1.5 - r && h > uGloom * 0.92) mark = i < 2 ? SUN : DIM;
        n *= 2.0; from *= 2.1;
      }
    }
    gl_FragColor = vec4(uId, mark, 0.0, 0.0);
  }
`;

// What is mirrored in the sea: the world upside down about it, as plain shapes. g: how much of the sun it gets.
const MIRROR_VERT = /* glsl */ `
  varying float vY;
  varying vec3 vN;
  void main() {
    vec4 w = modelMatrix * vec4(position, 1.0);
    vY = w.y;
    vN = normalize(mat3(modelMatrix) * normal);
    gl_Position = projectionMatrix * viewMatrix * w;
  }
`;
const MIRROR_FRAG = /* glsl */ `
  uniform float uLevel;
  uniform vec3 uSun;
  varying float vY;
  varying vec3 vN;
  void main() {
    if (vY > uLevel - 0.02) discard; // (it is upside down: what was under water is over it now)
    gl_FragColor = vec4(1.0, max(0.0, dot(vec3(vN.x, -vN.y, vN.z), uSun)), 0.0, 1.0);
  }
`;

// The shader's arithmetic, for the waves that are typed (they have to agree with the foam it draws).
const fract = (x) => x - Math.floor(x);
const mix = (a, b, t) => a + (b - a) * t;
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const hash = (x, y) => { let a = fract(x * 0.1031), b = fract(y * 0.113); const d = a * (b + 33.33) + b * (a + 33.33); a += d; b += d; return fract((a + b) * a); };
const noise = (x, y) => {
  const i = Math.floor(x), j = Math.floor(y);
  let u = x - i, v = y - j;
  u = u * u * (3 - 2 * u); v = v * v * (3 - 2 * v);
  const a = hash(i, j), b = hash(i + 1, j), c = hash(i, j + 1), d = hash(i + 1, j + 1);
  return mix(mix(a, b, u), mix(c, d, u), v);
};
const DIR = [0.18 / Math.hypot(0.18, 1), 1 / Math.hypot(0.18, 1)]; // the way the waves of the open sea are going
const UNDER = 95, DASH = 45, DOT = 46, TICK = 39, SLASH = 47, BACK = 92, SPACE = 32;

/**
 * How far every point of a square grid of heights is from where they cross `level`, in grid squares: less than
 * nothing where the land is above it. (Felzenszwalb and Huttenlocher's distance transform, along the rows and then
 * down the columns; it starts from the points either side of the shore, each as far from it as its height says.)
 */
function shoreDistance(h, N, level) {
  const FAR = 1e10, f = new Float64Array(N * N).fill(FAR);
  const to = (a, b) => ((a > 0) !== (b > 0) ? Math.abs(a) / Math.max(1e-9, Math.abs(a) + Math.abs(b)) : Infinity);
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const k = j * N + i, a = h[k] - level;
    const tx = Math.min(i > 0 ? to(a, h[k - 1] - level) : Infinity, i < N - 1 ? to(a, h[k + 1] - level) : Infinity);
    const ty = Math.min(j > 0 ? to(a, h[k - N] - level) : Infinity, j < N - 1 ? to(a, h[k + N] - level) : Infinity);
    if (tx === Infinity && ty === Infinity) continue;
    const d = tx === Infinity ? ty : ty === Infinity ? tx : (tx * ty) / Math.max(1e-9, Math.hypot(tx, ty));
    f[k] = d * d;
  }
  const v = new Int32Array(N), z = new Float64Array(N + 1), line = new Float64Array(N);
  const along = (start, step) => {
    for (let q = 0; q < N; q++) line[q] = f[start + q * step];
    let k = 0;
    v[0] = 0; z[0] = -Infinity; z[1] = Infinity;
    for (let q = 1; q < N; q++) {
      let s;
      for (;;) {
        s = (line[q] + q * q - (line[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
        if (s > z[k]) break;
        k--;
      }
      k++; v[k] = q; z[k] = s; z[k + 1] = Infinity;
    }
    k = 0;
    for (let q = 0; q < N; q++) {
      while (z[k + 1] < q) k++;
      f[start + q * step] = (q - v[k]) * (q - v[k]) + line[v[k]];
    }
  };
  for (let j = 0; j < N; j++) along(j * N, 1);
  for (let i = 0; i < N; i++) along(i, N);
  const out = new Float32Array(N * N);
  for (let k = 0; k < N * N; k++) out[k] = Math.min(1e4, Math.sqrt(f[k])) * (h[k] > level ? -1 : 1);
  return out;
}

/**
 * A sea all round, level with `level`, and a sky over it with the sun in it.
 * o: { level, sun: direction to it, terrain (the entity: its bed and shore), size: how far across the land it covers, tide }
 * Returns { level (changes a little as the sea comes and goes), sun, sea, sky, ship: (x, z, heading) of whatever the
 * world is drawn from, if that is a ship under way: heading in radians, clockwise from north; gloom: { value } from 0 to 1, how
 * far the light has gone; lurk: (x, z, heading, how plain it is) of a dark shape under the water }.
 */
export function addSea(world, o) {
  const sun = new THREE.Vector3(...o.sun).normalize();
  // the height of the land all over, for the sea to know where its shore is
  // ...and how far off it is, for the waves that come in to it
  const N = 512, heights = new Float32Array(N * N);
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) heights[j * N + i] = o.terrain.heightAt(((i + 0.5) / N - 0.5) * o.size, ((j + 0.5) / N - 0.5) * o.size);
  const off = shoreDistance(heights, N, o.level), both = new Float32Array(N * N * 2);
  for (let k = 0; k < N * N; k++) { both[k * 2] = heights[k]; both[k * 2 + 1] = (off[k] * o.size) / N; }
  const bed = new THREE.DataTexture(both, N, N, THREE.RGFormat, THREE.FloatType);
  bed.needsUpdate = true;
  const mirror = new THREE.WebGLRenderTarget(4, 4, { minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthBuffer: true });
  const uTime = { value: 0 }, uLevel = { value: o.level };
  const gloom = { value: 0 }, lurk = new THREE.Vector4();
  const shared = { uTime, uSun: { value: sun }, uGloom: gloom }, ship = new THREE.Vector3();
  const out = { level: o.level, sun, ship, gloom, lurk, t: 0 };
  let spot = null; // (where the sea is behind each cell of the view: see waves)

  const plane = new THREE.PlaneGeometry(1600, 1600, 1, 1).rotateX(-Math.PI / 2);
  const wet = { ...shared, uShip: { value: ship }, uLurk: { value: lurk }, uLevel, uLand: { value: o.size }, uBed: { value: bed }, uGrid: { value: N }, uMirror: { value: mirror.texture }, uSize: { value: new THREE.Vector2(4, 4) } };
  out.sea = world.addMesh({
    name: 'the sea', geometry: plane, collide: false, backdrop: true, flags: FLAG.INK | FLAG.FLAT | FLAG.NO_DEPTH, color: COLOR.WATER,
    shader: { vertexShader: VERT, fragmentShader: SEA, uniforms: { ...wet, uWash: { value: 0 } } },
    update(ent, dt) {
      out.t += dt;
      uTime.value = Math.floor(out.t / BEAT) * BEAT;
      // it breathes: up the beach and down again
      out.level = uLevel.value = o.level + (o.tide ?? 0.12) * Math.sin(uTime.value * 0.7);
      ent.group.position.set(0, out.level, 0);
      ent.group.updateMatrixWorld();
    },
  });
  // The edge of it: the strip of the land that waves run up, drawn again as a sheet of water lying on it. (The
  // shader leaves out all of it that this wave hasn't reached, so the shoreline goes up the beach and back.)
  const land = o.terrain.group.children[0].geometry, at = land.getAttribute('position'), tri = land.index.array, strip = [];
  for (let k = 0; k < tri.length; k += 3) {
    const a = at.getY(tri[k]), b = at.getY(tri[k + 1]), c = at.getY(tri[k + 2]);
    if (Math.min(a, b, c) < o.level + 0.9 && Math.max(a, b, c) > o.level - 0.5) strip.push(tri[k], tri[k + 1], tri[k + 2]);
  }
  if (strip.length) {
    const beach = new THREE.BufferGeometry();
    beach.setAttribute('position', at);
    beach.setIndex(strip);
    out.wash = world.addMesh({
      name: 'the sea', geometry: beach, collide: false, backdrop: true, noMirror: true, noShadow: true, flags: FLAG.INK | FLAG.FLAT | FLAG.NO_DEPTH, color: COLOR.WATER,
      shader: { vertexShader: VERT, fragmentShader: SEA, uniforms: { ...wet, uWash: { value: 1 } }, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 },
    });
  }
  out.sky = world.addMesh({
    name: 'the sky', geometry: new THREE.SphereGeometry(800, 24, 16), collide: false, backdrop: true, flags: FLAG.INK | FLAG.FLAT | FLAG.NO_DEPTH, color: COLOR.SUN,
    shader: { vertexShader: VERT, fragmentShader: SKY, uniforms: shared, side: THREE.BackSide, depthWrite: false },
  });
  out.sky.group.children[0].renderOrder = -1;

  const upsideDown = new THREE.ShaderMaterial({ vertexShader: MIRROR_VERT, fragmentShader: MIRROR_FRAG, uniforms: { uLevel, uSun: shared.uSun } });
  world.sea = Object.assign(out, {
    asleep: false,
    /** Out of sight, and no trouble to anyone, while nobody is where they could see it. */
    sleep(on) { out.asleep = on; out.sea.group.visible = out.sky.group.visible = !on; if (out.wash) out.wash.group.visible = !on; },
    /**
     * After the world has been turned into text: type the waves over the sea (view: the AsciiView).
     *
     * Every cell of sea is looked at once. Where the crest of a wave crosses it, how far up the cell it crosses is
     * worked out, and how far the wave stands up from the water there, as that looks from here: so each wave is a
     * line of heights, one to a column. Then each is typed the way it would be by hand. A cell has two places for a
     * line to lie, _ and -, and where it climbs from one to the next it goes through a . or a ': __.--'--.__
     *
     * There are two kinds. Out at sea, crests all going one way, their spacing doubling with distance so that there
     * are always a few lines of text between them: strings of little humps, no two rows in step. Near land, rollers
     * that lie along the shore whichever way it runs, closing up as they come in: where they would be too close
     * to read only every other one is drawn, or every fourth. The last few metres they are the lines of foam.
     */
    waves(view) {
      if (out.asleep) return;
      const { cols, rows, ssx, ssy, owner, charId, charDepth, soloChar, camera } = view;
      const { chars, fg } = view.screen, stride = view.screen.cols;
      const sea = out.sea.id, edge = out.wash ? out.wash.id : -1;
      const eye = camera.position, m = camera.matrixWorld.elements, time = uTime.value;
      const turn = [Math.cos(ship.z), Math.sin(ship.z)];
      // where the sea is at the top of each line of text, in each column: on the ocean (x, z), in the world (X, Z), and how far off
      const n = cols * (rows + 1);
      if (!spot || spot.d.length !== n) spot = { x: new Float32Array(n), z: new Float32Array(n), X: new Float32Array(n), Z: new Float32Array(n), d: new Float32Array(n) };
      for (let r = 0, k = 0; r <= rows; r++) {
        const ny = (1 - (r / rows) * 2) * view.ty;
        for (let c = 0; c < cols; c++, k++) {
          const nx = (((c + 0.5) / cols) * 2 - 1) * view.tx;
          const dx = m[0] * nx + m[4] * ny - m[8], dy = m[1] * nx + m[5] * ny - m[9], dz = m[2] * nx + m[6] * ny - m[10];
          const t = dy < -1e-4 ? (out.level - eye.y) / dy : 0;
          if (t <= 0 || t > 2000) { spot.d[k] = 0; continue; }
          const X = eye.x + dx * t, Z = eye.z + dz * t;
          spot.X[k] = X; spot.Z[k] = Z;
          spot.x[k] = ship.x + X * turn[0] - Z * turn[1];
          spot.z[k] = ship.y + X * turn[1] + Z * turn[0];
          spot.d[k] = t * Math.hypot(dx, dy, dz);
        }
      }
      /** How far out from the shore a point of the ocean is, metres. */
      const shoreAt = (x, z) => {
        const gx = Math.min(N - 1.001, Math.max(0, (x / o.size + 0.5) * N - 0.5)), gz = Math.min(N - 1.001, Math.max(0, (z / o.size + 0.5) * N - 0.5));
        const i = Math.floor(gx), j = Math.floor(gz), k = (j * N + i) * 2 + 1;
        return mix(mix(both[k], both[k + 2], gx - i), mix(both[k + N * 2], both[k + N * 2 + 2], gx - i), gz - j);
      };
      /** Which wave has reached a point that far out (as the shader has it: F). */
      const coming = (x, z, shore) => Math.log(1 + (0.2 * Math.max(shore, 0)) / RUN) / 0.2 + time / LAP + noise(x * 0.07, z * 0.07) * 1.4 + noise(x * 0.3, z * 0.3) * 0.12;

      // --- the points of each wave: its column, how far down the page it is there (sub-pixels), its colour, how far off
      const lines = new Map();
      const add = (key, c, y, color, far) => { let a = lines.get(key); if (!a) lines.set(key, (a = [])); a.push(c, y, color, far); };
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const own = owner[r * cols + c], kt = r * cols + c, kb = kt + cols;
          if ((own !== sea && own !== edge) || !spot.d[kt] || !spot.d[kb]) continue;
          const xt = spot.x[kt], zt = spot.z[kt], xb = spot.x[kb], zb = spot.z[kb], far = (spot.d[kt] + spot.d[kb]) / 2;
          // how much of the sea a sub-pixel covers here: across, and deep
          const pxx = (far * 2 * view.tx) / (cols * ssx), pxy = Math.hypot(xt - xb, zt - zb) / ssy;
          const color = pxy > 1.4 ? COLOR.DEEP : COLOR.WATER;
          // the sun in it (as the shader has it): where it glitters there are no waves drawn, and few towards it
          const vx = eye.x - (spot.X[kt] + spot.X[kb]) / 2, vy = eye.y - out.level, vz = eye.z - (spot.Z[kt] + spot.Z[kb]) / 2, vl = Math.hypot(vx, vy, vz);
          const hx = vx / vl + sun.x, hy = vy / vl + sun.y, hz = vz / vl + sun.z, h2 = (hy * hy) / (hx * hx + hy * hy + hz * hz);
          const shine = Math.exp(-(1 - h2) / h2 / 0.034);
          if (shine > 0.3) continue;
          const away = 1 - Math.abs(vx * sun.x + vz * sun.z) / Math.max(1e-6, Math.hypot(vx, vz) * Math.hypot(sun.x, sun.z));
          const light = 1 - 0.95 * smooth(0.1, 0.45, shine);

          // the open sea
          const len = Math.max(0.8, 2 ** Math.ceil(Math.log2(pxy * mix(15, 26, 1 - smooth(0.1, 0.9, pxy)))));
          const wide = 2 ** Math.floor(Math.log2(pxx * 70)), t = (time * 1.1) / len;
          const phase = (x, z) => (x * DIR[0] + z * DIR[1]) / len + noise(x / (wide * 1.6) + 7, z / (len * 2.2) + 7) * 1.1 + noise(x / (wide * 0.55) - 3, z / (len * 1.4) - 3) * 0.42 + t;
          let a = phase(xb, zb), b = phase(xt, zt), k = Math.floor(Math.max(a, b));
          if (k > Math.min(a, b) && Math.abs(a - b) < 1) {
            const f = (k - a) / (b - a), x = xb + f * (xt - xb), z = zb + f * (zt - zb);
            // a string of humps, each as wide as so many sub-pixels, and a few together inked, then a gap
            const hump = 2 ** Math.floor(Math.log2(pxx * 36)), u = (x * DIR[1] - z * DIR[0]) / hump + hash(k, len * 3.7) * 7, i = Math.floor(u);
            const ink = (mix(0.45, 0.75, smooth(0, 0.12, away)) * light + 0.25 * gloom.value) * smooth(8, 30, shoreAt(x, z)); // (near land the waves are the shore's)
            if (noise(i * 0.34, k * 7.3 + len + t * 0.6) < ink) {
              const tall = Math.min(SWELL / pxx, 12, (0.42 * len) / pxy) * (0.55 + 0.45 * noise(i * 0.45, k * 3.1 + len));
              add(`sea ${len} ${k}`, c, (r + 1 - f) * ssy - tall * 0.5 * (1 - Math.cos(2 * Math.PI * (u - i))), color, far);
            }
          }

          // the shore's
          const st = shoreAt(xt, zt), sb = shoreAt(xb, zb);
          if (Math.min(st, sb) > 40 || Math.max(st, sb) < 0.2) continue;
          a = coming(xb, zb, sb); b = coming(xt, zt, st);
          const lo = Math.min(a, b), gap = ssy / Math.max(1e-6, Math.abs(a - b)); // sub-pixels from one wave to the next
          const every = Math.min(32, 2 ** Math.max(0, Math.ceil(Math.log2(13 / gap))));
          k = Math.floor(Math.max(a, b));
          k -= ((k % every) + every) % every;
          if (k <= lo) continue;
          const f = (k - a) / (b - a), x = xb + f * (xt - xb), z = zb + f * (zt - zb), shore = shoreAt(x, z);
          if (shore < 0.3) continue;
          const wash = 3 + noise(x * 0.2 + 9, z * 0.2 + 9) * 1.5, foam = shore < wash; // (the last of the way in it is a line of foam)
          // its front is humped too, and the humps rise and sink as it comes
          const lazy = 2 ** Math.floor(Math.log2(pxx * 64));
          const swell = Math.cos((2 * Math.PI * x) / lazy + k * 2.4) * Math.cos((2 * Math.PI * z) / lazy) * (0.6 + 0.8 * noise((x / lazy) * 0.6 + k * 3.7, (z / lazy) * 0.6 + k * 3.7));
          const tall = Math.min(SWELL / pxx, 12, 0.4 * every * gap) * (foam ? 0.5 : 1);
          const ink = (1 - smooth(20, 38, shore)) * mix(0.5, 0.8, 1 - smooth(wash, wash + 6, shore)) * light;
          if (foam || noise(x * 0.09 + k * 5.3, z * 0.09 + k * 5.3) * 0.7 + noise((x / lazy) * 0.8 - k * 2.1, (z / lazy) * 0.8 - k * 2.1) * 0.3 < ink) {
            add(`shore ${k}`, c, (r + 1 - f) * ssy - 0.5 * tall * (1 + swell), foam ? COLOR.WATER : color, far);
          }
        }
      }

      // --- each wave, in runs of columns next to each other
      const runs = [];
      for (const a of lines.values()) {
        const order = Array.from({ length: a.length / 4 }, (_, i) => i * 4).sort((p, q) => a[p] - a[q]);
        let run = [];
        const end = () => { if (run.length > 2) runs.push(run); run = []; };
        for (const i of order) {
          const last = run[run.length - 1];
          if (last && a[i] === last.c) continue;
          if (last && (a[i] !== last.c + 1 || Math.abs(a[i + 1] - last.y) > 10)) end();
          run.push({ c: a[i], y: a[i + 1], color: a[i + 2], far: a[i + 3] });
        }
        end();
      }
      // --- typed, the nearest first (nothing is typed over)
      runs.sort((p, q) => p[0].far - q[0].far);
      const H = rows * ssy;
      for (const run of runs) {
        // which of the places for a line each column's point is nearest: two to a line of text, counted up from the bottom
        const lie = run.map((q) => Math.round((H - q.y - 0.5) / (ssy / 2)));
        for (let i = 0; i < run.length; i++) {
          const l = lie[i], left = i ? lie[i - 1] : l, right = i < run.length - 1 ? lie[i + 1] : l, climb = Math.max(left, right) - l;
          const r = rows - 1 - (l >> 1), cell = r * cols + run[i].c, to = r * stride + run[i].c;
          if (r < 0 || r >= rows || (owner[cell] !== sea && owner[cell] !== edge) || (chars[to] !== SPACE && fg[to] !== COLOR.SHALLOW)) continue;
          chars[to] = soloChar[cell] = climb >= 2 ? (right - l >= 2 ? SLASH : BACK) : climb === 1 ? (l & 1 ? TICK : DOT) : l & 1 ? DASH : UNDER;
          fg[to] = run[i].color;
          charId[cell] = sea;
          charDepth[cell] = run[i].far;
        }
      }
    },
    /** Before the world is drawn: draw what the sea reflects, and keep the sky round the viewer. */
    prepare(gl, camera, view) {
      if (out.asleep) return;
      out.sky.group.position.copy(camera.position);
      if (mirror.width !== view.W || mirror.height !== view.H) { mirror.setSize(view.W, view.H); out.sea.material.uniforms.uSize.value.set(view.W, view.H); }
      const { scene } = world;
      out.sea.group.visible = out.sky.group.visible = false;
      const left = []; // what is left out of the reflection
      for (const ent of world.entities.values()) if (ent.noMirror && ent.group.visible) { left.push(ent); ent.group.visible = false; }
      scene.scale.y = -1;
      scene.position.y = 2 * out.level;
      scene.overrideMaterial = upsideDown;
      gl.setRenderTarget(mirror);
      gl.clear();
      gl.render(scene, camera);
      scene.overrideMaterial = null;
      scene.scale.y = 1;
      scene.position.y = 0;
      out.sea.group.visible = out.sky.group.visible = true;
      for (const ent of left) ent.group.visible = true;
    },
  });
  return out;
}
