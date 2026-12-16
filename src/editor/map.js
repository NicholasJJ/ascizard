// Sketching the world map: the country outside, from above, north up.
//
// The grid says what the land is made of, square by square. Places, paths,
// areas and notes are saved in metres, in the same coordinates the game's
// overworld uses (level/overworld.js): x east, z south, the cave mouth at z = 0.
import { NOTES, AREAS, INK, RED, SOFT, BLUE, MONO } from './Sketch.js';
import { h } from './ui.js';
import { tidy } from './format.js';
import { height, PLACES, VALLEY, WATER, MOUTH_X, FOREST_R } from '../level/overworld.js';

const CELL = 20, SIZE = 1400; // metres: one square, and the world from edge to edge

const KINDS = () => ({
  '.': { name: 'plain', color: '#e6ebcf' },
  '~': { name: 'sea', color: '#9cc3e2' },
  l: { name: 'lake', color: '#b4d4ea' },
  r: { name: 'river', color: '#8db9dc' },
  ',': { name: 'beach', color: '#f2e6bd' },
  n: { name: 'hills', color: '#d6d9ae' },
  '^': { name: 'mountain', color: '#c4bba8' },
  A: { name: 'peak', color: '#f3f3f3' },
  '#': { name: 'cliff', color: '#948a78' },
  t: { name: 'forest', color: '#b1cf9f' },
  m: { name: 'marsh', color: '#bccbb0' },
  d: { name: 'desert', color: '#ecd9a0' },
  '=': { name: 'road', color: '#d8c19a' },
  ' ': { name: 'not decided', color: '#f4f1e8' },
});
const WATERY = new Set(['sea', 'lake', 'river']);
const PLACE_KINDS = [
  { id: 'village', sign: 'n' }, { id: 'castle', sign: 'M' }, { id: 'lair', sign: 'W' }, { id: 'dungeon', sign: 'O' }, { id: 'ruin', sign: '%' },
  { id: 'tower', sign: 'I' }, { id: 'camp', sign: 'A' }, { id: 'treasure', sign: 'X' }, { id: 'landmark', sign: '*' }, { id: 'something else', sign: '?' },
];
const SIGN = Object.fromEntries(PLACE_KINDS.map((p) => [p.id, p.sign]));
const PATH_STYLE = { road: { color: '#8a6a3a', width: 3 }, river: { color: BLUE, width: 3 }, flight: { color: RED, dash: [3, 5] }, route: { color: '#6a4c93', dash: [8, 4] } };

const far = (x, z, p) => Math.hypot(x - p.x, z - p.z);

/** What the game's land is at a point, judged the way its own map does (page/MapScreen.js). */
function landAt(x, z) {
  const y = height(x, z), up = y - VALLEY;
  if (y < WATER) return '~';
  if (z >= 0 && z < CELL) return '#'; // the cliff the cave mouth is in
  if (up > 190) return 'A';
  if (up > 95) return '^';
  if (up > 45) return 'n';
  if (Math.hypot((x - PLACES.forest.x) / 1.2, z - PLACES.forest.z) < FOREST_R * 0.9) return 't';
  return '.';
}

export const map = {
  id: 'map', dir: 'maps', one: 'map', aspect: 1, empty: '.', firstKind: 't',
  newKind: { name: 'new kind', color: '#dddddd' },
  kindFields: [{ key: 'name', label: 'name', type: 'text' }, { key: 'color', label: 'colour', type: 'text' }, { key: 'note', label: 'what it is like', type: 'area' }],

  lists: {
    places: {
      type: 'point', one: 'place', tool: 'place', key: 't', snap: 0, kinds: PLACE_KINDS, radius: 0.5, asks: true,
      help: 'click to put a place down, then name it on the right',
      make: (kind) => ({ kind, name: '', note: '' }),
      fields: () => [{ key: 'name', label: 'name', type: 'text', first: true }, { key: 'kind', label: 'what it is (or type your own)', type: 'text', suggest: true }, { key: 'note', label: 'note', type: 'area' }],
      suggest: () => PLACE_KINDS.map((p) => p.id),
      title: (it) => it.name || it.kind,
      draw: drawPlace,
    },
    paths: {
      type: 'path', one: 'path', tool: 'path', key: 'p', snap: 0, kinds: Object.keys(PATH_STYLE).map((id) => ({ id })),
      make: (kind) => ({ kind, name: '', note: '' }),
      fields: () => [{ key: 'name', label: 'name', type: 'text', first: true }, { key: 'kind', label: 'what sort', type: 'select', options: Object.keys(PATH_STYLE) }, { key: 'note', label: 'note', type: 'area' }],
      title: (it) => it.name || it.kind,
      style: (it) => PATH_STYLE[it.kind] ?? PATH_STYLE.route,
    },
    areas: AREAS,
    notes: NOTES,
  },

  blank: () => {
    const n = SIZE / CELL;
    return { name: '', about: '', cell: CELL, x0: -SIZE / 2, z0: -SIZE / 2, kinds: KINDS(), cells: Array.from({ length: n }, () => new Array(n).fill('.')), lists: { places: [], paths: [], areas: [], notes: [] } };
  },
  seeds: [['open the current world', () => {
    const doc = map.blank();
    doc.name = 'the world, copied';
    doc.about = 'A copy of the country as the game has it.';
    doc.cells = doc.cells.map((row, r) => row.map((_, c) => landAt(doc.x0 + (c + 0.5) * CELL, doc.z0 + (r + 0.5) * CELL)));
    const at = (p) => ({ x: (p.x - doc.x0) / CELL, y: (p.z - doc.z0) / CELL });
    const place = (kind, name, p, note = '') => ({ kind, name, note, ...at(p) });
    doc.lists.places = [
      place('village', 'the village', PLACES.village), place('castle', 'the castle', PLACES.castle),
      place('lair', "the dragon's mountain", PLACES.lair, 'an island; the peddler\'s treasure is buried here'),
      place('landmark', 'the lake', PLACES.lake), place('landmark', 'the forest', PLACES.forest),
      place('dungeon', "the Don's dungeon", { x: MOUTH_X, z: 0 }, 'the cave mouth the player comes out of, facing north'),
    ];
    doc.lists.paths = [{ kind: 'flight', name: 'the dragon goes home', note: '', points: [{ x: MOUTH_X, z: 0 }, { x: MOUTH_X + 94, z: -280 }, PLACES.lair].map((p) => Object.values(at(p))) }];
    return doc;
  }]],

  fromFile(json) {
    const { cell = CELL, x0 = -SIZE / 2, z0 = -SIZE / 2 } = json;
    const X = (x) => (x - x0) / cell, Y = (z) => (z - z0) / cell;
    const width = Math.max(1, ...json.rows.map((r) => r.length));
    const point = ({ x, z, ...it }) => ({ ...it, x: X(x), y: Y(z) });
    return {
      name: json.name ?? '', about: json.about ?? '', cell, x0, z0, kinds: { ...KINDS(), ...structuredClone(json.kinds) },
      cells: json.rows.map((r) => [...r.padEnd(width, ' ')]),
      lists: {
        places: (json.places ?? []).map(point),
        paths: (json.paths ?? []).map((p) => ({ ...p, points: p.points.map(([x, z]) => [X(x), Y(z)]) })),
        areas: (json.areas ?? []).map((a) => ({ name: a.name, note: a.note ?? '', x0: X(a.x0), y0: Y(a.z0), x1: X(a.x1), y1: Y(a.z1) })),
        notes: (json.notes ?? []).map(point),
      },
    };
  },
  toFile(doc) {
    const { lists, cell, x0, z0 } = doc;
    const X = (x) => Math.round(x0 + x * cell), Z = (y) => Math.round(z0 + y * cell);
    return {
      name: doc.name, about: doc.about ?? '', cell, x0, z0, kinds: doc.kinds,
      rows: doc.cells.map((r) => r.join('')),
      places: lists.places.map((p) => ({ name: p.name, kind: p.kind, x: X(p.x), z: Z(p.y), note: p.note || undefined })),
      paths: lists.paths.map((p) => ({ name: p.name, kind: p.kind, note: p.note || undefined, points: p.points.map(([x, y]) => [X(x), Z(y)]) })),
      areas: lists.areas.map((a) => ({ name: a.name, note: a.note || undefined, x0: X(a.x0), z0: Z(a.y0), x1: X(a.x1), z1: Z(a.y1) })),
      notes: lists.notes.map((n) => ({ text: n.text, x: X(n.x), z: Z(n.y) })),
    };
  },
  filler: () => '.',
  /** Squares added to the north or west: the corner of the map has moved, the country hasn't. */
  shifted(doc, dx, dy) { doc.x0 -= dx * doc.cell; doc.z0 -= dy * doc.cell; },
  sizeNote: (doc) => ` squares of ${doc.cell} m`,

  swatch: (k) => ({ fill: k.color ?? '#dddddd', ink: INK }),
  where(doc, p, k) {
    const x = Math.round(doc.x0 + p.x * doc.cell), z = Math.round(doc.z0 + p.y * doc.cell);
    return `x ${x} m, z ${z} m   ${k?.name ?? ''}   ${Math.round(Math.hypot(x - MOUTH_X, z))} m from the cave mouth`;
  },

  drawGrid(ctx, s, seen) {
    const { cells, kinds } = s.doc;
    const { z } = s.view;
    ctx.font = `${Math.min(18, z * 0.75)}px ${MONO}`;
    ctx.textAlign = 'center';
    for (let r = seen.r0; r <= seen.r1; r++) {
      for (let c = seen.c0; c <= seen.c1; c++) {
        const ch = cells[r][c], k = kinds[ch] ?? {};
        ctx.fillStyle = k.color ?? '#dddddd';
        ctx.fillRect(s.px(c), s.py(r), z + 0.5, z + 0.5);
        if (z < 9 || ch === '.' || ch === ' ') continue;
        ctx.fillStyle = WATERY.has(k.name) ? BLUE : SOFT;
        ctx.fillText(ch, s.px(c + 0.5), s.py(r + 0.5));
      }
    }
    ctx.textAlign = 'left';
    s.gridLines(ctx, seen, 5);
  },

  drawOver(ctx, s) {
    const { doc } = s;
    // where the player first sees all this from
    const x = s.px((MOUTH_X - doc.x0) / doc.cell), y = s.py((0 - doc.z0) / doc.cell);
    ctx.strokeStyle = INK;
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(x, y, 5, 0, 7); ctx.moveTo(x, y - 5); ctx.lineTo(x, y - 20); ctx.moveTo(x - 4, y - 14); ctx.lineTo(x, y - 20); ctx.lineTo(x + 4, y - 14); ctx.stroke();
    s.tag(ctx, 'the cave mouth, looking north', x + 12, y + 14, { size: 10 });
    // a scale that stays put while the map moves under it
    const want = 110 / s.view.z * doc.cell;
    const len = [10, 20, 50, 100, 200, 500, 1000].find((v) => v >= want * 0.6) ?? 1000;
    const w = (len / doc.cell) * s.view.z, bx = 16, by = s.height - 18;
    ctx.fillStyle = 'rgba(244,241,232,0.85)';
    ctx.fillRect(bx - 8, by - 22, w + 90, 34);
    ctx.beginPath(); ctx.moveTo(bx, by - 5); ctx.lineTo(bx, by); ctx.lineTo(bx + w, by); ctx.lineTo(bx + w, by - 5); ctx.stroke();
    s.tag(ctx, `${len} m   N ^`, bx + 4, by - 10, { back: null });
  },

  panel: () => h('p', { class: 'dim' }, 'Crossing the whole map on foot takes about four minutes at a walk. The circle with the arrow is where the player first comes out and sees it.'),
};

function drawPlace(ctx, s, it, on) {
  const x = s.px(it.x), y = s.py(it.y);
  ctx.beginPath();
  ctx.arc(x, y, 10, 0, 7);
  ctx.fillStyle = on ? '#f6d9d2' : '#fffdf6';
  ctx.strokeStyle = on ? RED : INK;
  ctx.lineWidth = on ? 2.5 : 1.5;
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = on ? RED : INK;
  ctx.font = `bold 12px ${MONO}`;
  ctx.textAlign = 'center';
  ctx.fillText(SIGN[it.kind] ?? '?', x, y + 1);
  ctx.textAlign = 'left';
  s.tag(ctx, it.name || it.kind, x + 15, y, { size: 12, color: on ? RED : INK });
}
