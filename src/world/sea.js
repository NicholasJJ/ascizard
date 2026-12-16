// The sea, and the sun over it.
//
// Both are drawn as engravings: their shaders don't colour anything in, they
// say where there is a mark of ink and where bare paper, and ascii/ink.js finds
// characters of that shape. Light is where there is no ink. So the sea is
// broken strokes along the crests of its waves; things are mirrored in it as
// more strokes; and towards the sun the strokes fall away and glitter takes over.
//
// The marks are redrawn a few times a second, not every frame: like drawings on
// paper being changed, and steadier to read.
import * as THREE from 'three';
import { COLOR } from '../config.js';
import { FLAG } from './World.js';

const BEAT = 1 / 7; // seconds between one drawing of the sea and the next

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
  uniform float uId, uTime, uLevel, uLand, uGloom;
  uniform vec4 uLurk;
  uniform vec3 uSun, uShip;
  uniform sampler2D uBed, uMirror;
  uniform vec2 uSize;
  varying vec3 vWorld;
  varying float vDepth;
  ${NOISE}
  ${INKS}

  /**
   * Strokes along the crests of one set of waves. len: from one crest to the next, metres; px: how many metres deep
   * a sub-pixel is here, and wide. Returns how strongly (0..1) this point is on a stroke that should be drawn.
   */
  bool crest(vec2 p, vec2 dir, float len, vec2 px, float ink, float t, float thick) {
    float wide = exp2(floor(log2(px.x * 70.0)));
    float bend = noise(p / vec2(wide * 1.6, len * 2.2) + 7.0) * 1.1 + noise(p / vec2(wide * 0.55, len * 1.4) - 3.0) * 0.42;
    float phase = dot(p, dir) / len + bend + t;
    float off = abs(fract(phase) - 0.5) * len / px.y; // sub-pixels from the line
    if (off > thick) return false;
    // which parts of the crest catch the light, and so get no ink
    float n = noise(vec2(p.x / (px.x * 30.0), floor(phase) * 7.3 + t * 0.6));
    return n < ink;
  }

  void main() {
    // where this is on the ocean: the world turns about a ship, which is at uShip.xy on it, heading uShip.z
    vec2 h = vec2(cos(uShip.z), sin(uShip.z));
    vec2 p = uShip.xy + vec2(vWorld.x * h.x - vWorld.z * h.y, vWorld.x * h.y + vWorld.z * h.x);
    vec3 eye = cameraPosition - vWorld;
    float dist = length(eye.xz);
    vec3 V = normalize(eye);
    // how much of the sea a sub-pixel covers: deep (away from the viewer), and wide
    vec2 px = vec2(max(1e-4, length(vec2(dFdx(p.x), dFdx(p.y)))), max(1e-4, length(vec2(dFdy(p.x), dFdy(p.y)))));

    float bed = texture2D(uBed, p / uLand + 0.5).r;
    float deep = uLevel - bed;

    // --- the sun in it: the steeper a wave would have to be to throw the sun at you from here, the fewer do
    vec3 H = normalize(V + uSun);
    float slope = (1.0 - H.y * H.y) / (H.y * H.y);
    float shine = exp(-slope / 0.034);

    // --- waves: their spacing doubles with distance, so that there are always a few lines of text between them.
    // Close in they are few, long and curling; out at sea a ruled shimmer.
    vec2 dir = normalize(vec2(0.18, 1.0));
    float away = 1.0 - abs(dot(normalize(eye.xz), normalize(uSun.xz))); // 0 towards the sun
    float close = 1.0 - smoothstep(0.1, 0.9, px.y);
    float len = max(0.8, exp2(ceil(log2(px.y * mix(15.0, 24.0, close)))));
    float ink = mix(0.34, 0.66, smoothstep(0.0, 0.12, away)) * (1.0 - 0.95 * smoothstep(0.1, 0.45, shine)) + 0.25 * uGloom;
    float mark = 0.0;
    if (crest(p, dir, len, px, ink, uTime * 1.1 / len, 0.8)) mark = px.y > 1.4 ? DEEP : WATER;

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

    // --- the shore: lines of foam coming in, and bare white wash behind them
    if (deep < 0.5) {
      float f = deep * 3.6 + noise(p * vec2(0.16, 0.3)) * 1.2 + noise(p * 0.7) * 0.3 + noise(p * 2.3) * 0.08 + uTime * 0.3;
      float grad = max(1e-3, length(vec2(dFdx(f), dFdy(f))));
      float edge = abs(fract(f) - 0.5) / grad, tail = min(fract(f), 1.0 - fract(f)) / grad; // sub-pixels from a wave's front, and from where it trails off
      bool white = fract(f) > 0.5 || deep < 0.07;
      if (mark != SUN) mark = white || mark == 0.0 ? 0.0 : SHALLOW;
      if (edge < 1.0) mark = WATER;
      else if (tail < 0.9 && noise(p * vec2(1.3, 3.0)) < 0.75) mark = SHALLOW;
      else if (white && mark == 0.0 && px.y < 0.2) { // bubbles, close to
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
  const N = 256, heights = new Float32Array(N * N);
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) heights[j * N + i] = o.terrain.heightAt(((i + 0.5) / N - 0.5) * o.size, ((j + 0.5) / N - 0.5) * o.size);
  const bed = new THREE.DataTexture(heights, N, N, THREE.RedFormat, THREE.FloatType);
  bed.needsUpdate = true;
  const mirror = new THREE.WebGLRenderTarget(4, 4, { minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthBuffer: true });
  const uTime = { value: 0 }, uLevel = { value: o.level };
  const gloom = { value: 0 }, lurk = new THREE.Vector4();
  const shared = { uTime, uSun: { value: sun }, uGloom: gloom }, ship = new THREE.Vector3();
  const out = { level: o.level, sun, ship, gloom, lurk, t: 0 };

  const plane = new THREE.PlaneGeometry(1600, 1600, 1, 1).rotateX(-Math.PI / 2);
  out.sea = world.addMesh({
    name: 'the sea', geometry: plane, collide: false, backdrop: true, flags: FLAG.INK | FLAG.FLAT | FLAG.NO_DEPTH, color: COLOR.WATER,
    shader: { vertexShader: VERT, fragmentShader: SEA, uniforms: { ...shared, uShip: { value: ship }, uLurk: { value: lurk }, uLevel, uLand: { value: o.size }, uBed: { value: bed }, uMirror: { value: mirror.texture }, uSize: { value: new THREE.Vector2(4, 4) } } },
    update(ent, dt) {
      out.t += dt;
      uTime.value = Math.floor(out.t / BEAT) * BEAT;
      // it breathes: up the beach and down again
      out.level = uLevel.value = o.level + (o.tide ?? 0.12) * Math.sin(uTime.value * 0.7);
      ent.group.position.set(0, out.level, 0);
      ent.group.updateMatrixWorld();
    },
  });
  out.sky = world.addMesh({
    name: 'the sky', geometry: new THREE.SphereGeometry(800, 24, 16), collide: false, backdrop: true, flags: FLAG.INK | FLAG.FLAT | FLAG.NO_DEPTH, color: COLOR.SUN,
    shader: { vertexShader: VERT, fragmentShader: SKY, uniforms: shared, side: THREE.BackSide, depthWrite: false },
  });
  out.sky.group.children[0].renderOrder = -1;

  const upsideDown = new THREE.ShaderMaterial({ vertexShader: MIRROR_VERT, fragmentShader: MIRROR_FRAG, uniforms: { uLevel, uSun: shared.uSun } });
  world.sea = Object.assign(out, {
    asleep: false,
    /** Out of sight, and no trouble to anyone, while nobody is where they could see it. */
    sleep(on) { out.asleep = on; out.sea.group.visible = out.sky.group.visible = !on; },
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
