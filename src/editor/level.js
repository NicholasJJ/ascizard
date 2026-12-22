// Levels: what the 3D level editor (Blockout.js) can put in one, how one is
// kept in a file, and what it starts from. What blocks mean is in
// level/blocks.js; "walk it" opens a level in the game (level/sketch.js).
import { asLevel, isDug, MATERIALS, LOOKS } from '../level/blocks.js';
import { landToFile, landFromFile, firstIsland } from '../level/land.js';
import { Blockout } from './Blockout.js';
import dungeon from '../level/escape.layout.json';

/** Things to put in a level. `turns`: which way it faces matters. */
export const THINGS = [
  { id: 'player start', sign: '@', turns: true }, { id: 'prize', sign: '$', about: 'what the player came for' },
  { id: 'ship', sign: 'S', turns: true, floats: true, about: 'where your ship lies, on an island: put it on the water, a few metres off a jetty or a rock, its line pointing the way her bow goes. She comes in against whatever is beside her and puts her plank down on it' },
  { id: 'goblin', sign: 'g', turns: true, about: 'a patrol path that starts beside it is walked' }, { id: 'giant spider', sign: 'M', turns: true },
  { id: 'kobold', sign: 'k', turns: true, about: 'lankier than a goblin, with a tail to chop. "asleep" in its note, and it is; a patrol path that starts beside it is walked' },
  { id: 'kobold archer', sign: 'K', turns: true, about: 'shoots from where it stands' },
  { id: 'kobold villager', sign: 'h', turns: true, about: 'a friendly one. Name a file in dialogue/ in its note and it talks (kobold, kobold-elder, kobold-hunter, grisk)' },
  { id: 'rat', sign: 'r', turns: true }, { id: 'rat king', sign: 'R', turns: true, about: 'a knot of rats by their tails: cut one loose and it comes for you. Wants five metres of floor' },
  { id: 'spiderling', sign: 'm', turns: true, about: '"on the wall" in its note puts it there' }, { id: 'npc', sign: '&', turns: true, about: 'name a file in dialogue/ in its note and it talks' },
  { id: 'weight plate', sign: '_', named: true, about: 'works whatever block names it' },
  { id: 'crate', sign: '=' }, { id: 'oil barrel', sign: 'O' }, { id: 'brazier', sign: 'Y' }, { id: 'candelabra', sign: '*', hangs: true }, { id: 'table', sign: 'T', turns: true },
  { id: 'stalactite', sign: 'V', hangs: true }, { id: 'boulder', sign: 'o' },
  { id: 'watchtower', sign: 'A', turns: true, about: 'ten metres up on four wooden legs, with a kobold archer on top ("empty" in its note: without). Cut the legs and it comes down' },
  { id: 'cherry tree', sign: 'Y' }, { id: 'pine', sign: '^' }, { id: 'palm', sign: 'P', about: 'for a whole wood of them, paint the land with "plant and pave" instead' },
  { id: 'glyph #', sign: '#' }, { id: 'glyph ~', sign: '~' }, { id: 'glyph ^', sign: '^' }, { id: 'glyph @', sign: '@' },
  { id: 'boat', sign: 'U', turns: true, about: 'the way back to the ship, from an island: put it on the water' },
  { id: 'trigger', sign: '!', about: 'its note is read out when you get there' }, { id: 'something else', sign: '?', turns: true },
];
export const SIGN = Object.fromEntries(THINGS.map((t) => [t.id, t]));
export const PATHS = ['the way through', 'secret way', 'patrol', 'sight line'];
export const PATH_COLOR = { patrol: '#8a4b22', 'secret way': '#6a4c93', 'sight line': '#b03a2a' };

/** The main things in the starter dungeon, roughly where level/escape.js puts them, so a copy of it isn't empty. In tiles: [kind, x, z, yaw, note] */
const DUNGEON = [
  ['player start', 5.5, 31.5, 270], ['npc', 2.6, 32.8, 180, 'the peddler'], ['npc', 8.65, 30.7, 180, 'the old prisoner'],
  ['bars', 5.5, 29.97, 0], ['bars', 8.5, 29.5, 0], ['brazier', 9.8, 21.8, 0],
  ['goblin', 9.2, 22.6, 135, 'talking by the fire: gives away the coal chute'], ['goblin', 10.4, 22.6, 225],
  ['glyph ~', 12.5, 27.65, 0], ['oil barrel', 13.65, 27.3, 0], ['crate', 12.45, 26.2, 0, 'stacked in front of the chute'],
  ['table', 8.5, 17, 0], ['goblin', 7.6, 17, 90, 'playing dice'], ['goblin', 9.4, 17, 270], ['oil barrel', 8.3, 17.5, 0], ['oil barrel', 8.75, 16.5, 0],
  ['glyph ^', 12.35, 15.5, 0], ['glyph #', 4.4, 10.65, 0, 'over the pool'],
  ['web', 4.5, 8.5, 0], ['web', 4.5, 5.5, 0], ['web', 10.5, 3.5, 90], ['spiderling', 7.5, 3.5, 270, 'on the wall'],
  ['giant spider', 16.5, 8.5, 126, 'asleep'], ['spiderling', 12.5, 10.5, 69, 'asleep'], ['spiderling', 14.5, 10.6, 337, 'asleep'],
  ['trigger', 15.5, 0.5, 0, 'out on the ledge: the dragon flies over'],
];
const ROOMS = [['the cells', 1, 28, 11, 33], ['store room', 11, 26, 14, 29], ['guard post', 7, 21, 11, 25], ['mess hall', 5, 14, 13, 20], ['the pool', 3, 9, 7, 12], ['the den', 10, 5, 19, 11]];

const tidy = (v) => Math.round(v * 1000) / 1000; // to the millimetre
const LISTS = ['blocks', 'things', 'paths', 'notes'];
const number = (it, keys) => { for (const k of keys) if (it[k] !== undefined) it[k] = tidy(it[k]); return it; };
const bare = (it, keep = []) => Object.fromEntries(Object.entries(it).filter(([k, v]) => keep.includes(k) || (v !== '' && v !== undefined && v !== null && v !== false)));

export const level = {
  id: 'level', dir: 'levels', one: 'level', editor: Blockout, keepKey: 'ascizard.level',

  blank: () => ({
    name: '', about: '', knows: '#~^@',
    blocks: [{ of: 'air', x: 0, y: 0, z: 0, w: 8, h: 4, d: 8, look: 'stone', name: '' }],
    things: [{ kind: 'player start', x: 4, y: 0, z: 6, yaw: 180 }], paths: [], notes: [],
  }),
  seeds: [['new island', () => level.island()], ['copy the current dungeon', () => level.fromFile({
    ...dungeon, name: 'the dungeon, copied', about: 'A copy of the starter dungeon to change.',
    things: DUNGEON.map(([kind, x, z, yaw, note]) => ({ kind, x, z, yaw, note })),
    areas: ROOMS.map(([name, x0, z0, x1, z1]) => ({ name, x0, z0, x1, z1 })),
  })]],

  /** Either sort of file: blocks, or the tile plans of before. */
  fromFile(json) {
    if (!Array.isArray(json.blocks) && !Array.isArray(json.rows)) throw new Error('that is not a level');
    const doc = structuredClone(asLevel(json));
    return {
      name: doc.name ?? '', about: doc.about ?? '', knows: doc.knows ?? '#~^@', ...(Number.isFinite(doc.sea) ? { sea: doc.sea } : null),
      ...(doc.getaway ? { getaway: doc.getaway } : null), ...(doc.land ? { land: landFromFile(doc.land) } : null),
      ...(doc.view ? { view: doc.view } : null), ...Object.fromEntries(LISTS.map((l) => [l, doc[l] ?? []])),
    };
  },
  toFile(doc) {
    return {
      name: doc.name, about: doc.about ?? '', knows: doc.knows ?? '', sea: doc.sea, getaway: doc.getaway || undefined,
      blocks: doc.blocks.map((b) => number(bare(isDug(b) ? { ...b, turn: undefined, held: undefined } : { ...b, look: undefined, turn: b.turn || undefined }), ['x', 'y', 'z', 'w', 'h', 'd', 'dx', 'dy', 'dz'])),
      things: doc.things.map((t) => number(bare(t, ['x', 'y', 'z']), ['x', 'y', 'z'])),
      paths: doc.paths.map((p) => ({ ...bare(p), points: p.points.map((q) => q.map(tidy)) })),
      notes: doc.notes.map((n) => number(bare(n, ['text']), ['x', 'y', 'z'])),
      land: doc.land ? landToFile(doc.land) : undefined,
    };
  },

  /** An island to start from: land to sculpt, a jetty on its south shore, and the ship at the end of it. */
  island() {
    const land = firstIsland(240);
    const n = Math.round(land.size / 4) + 1, at = (z) => land.h[Math.round((z + land.size / 2) / 4) * n + (n - 1) / 2];
    let shore = 0;
    while (shore < land.size / 2 - 16 && at(shore) > 1.2) shore += 4; // (down the middle, southwards, to where the beach is)
    return {
      name: '', about: '', knows: '#~^@', sea: 0, land,
      blocks: [{ of: 'wood', name: 'the jetty', x: -1.5, y: 1.45, z: shore - 2, w: 3, h: 0.25, d: 30 }],
      things: [{ kind: 'player start', x: 0, y: 1.7, z: shore + 2, yaw: 180 }, { kind: 'ship', x: 0, y: 0, z: shore + 33, yaw: 90 }],
      paths: [], notes: [],
    };
  },

  /** A sketch that was in the middle of being drawn in the flat editor this one replaced, if there was one. */
  before() {
    const kept = JSON.parse(localStorage.getItem('ascizard.sketch.level'));
    const d = JSON.parse(kept.now);
    if (d.cells.every((row) => /^#*$/.test(row))) return null; // nothing had been drawn
    const point = ({ x, y, up, ...it }) => ({ ...it, x, z: y, y: up });
    return this.fromFile({
      name: d.name, about: d.about, tile: d.tile, kinds: d.kinds, rows: d.cells,
      things: d.lists.things.map(point), paths: d.lists.paths, notes: d.lists.notes.map(point),
      areas: d.lists.areas.map(({ y0, y1, ...a }) => ({ ...a, z0: y0, z1: y1 })),
    });
  },
};

/** The fields of a block, for the panel on the right. */
export function blockFields(b, doc) {
  const named = [...new Set([...doc.things, ...doc.blocks].map((t) => t.name).filter(Boolean))];
  const out = [{ key: 'name', label: 'name', type: 'text', first: true }, { key: 'note', label: 'note', type: 'area' }];
  out.push({ key: 'of', label: 'made of', type: 'select', options: Object.entries(MATERIALS).map(([id, m]) => [id, m.name]) });
  if (b.of === 'air') out.push({ key: 'look', label: 'what sort of place', type: 'select', options: Object.entries(LOOKS) });
  else if (b.of !== 'water') out.push({ key: 'shape', label: 'shape', type: 'select', options: [['', 'box'], ['ramp', 'ramp'], ['stairs', 'stairs'], ['round', 'round'], ['spire', 'spire'], ['roof', 'roof'], ['bars', 'bars']] });
  if (!isDug(b) && b.of !== 'water' && b.of !== 'rock') {
    out.push(
      { key: 'held', label: 'held up by', type: 'select', options: [['', 'whatever it touches'], ['foot', 'its foot'], ['top', 'its top'], ['ends', 'its foot or its top'], ['loose', 'nothing: it is loose']] },
      { key: 'group', label: 'one piece with', type: 'text', hint: 'blocks with the same word here', list: [...new Set(doc.blocks.map((o) => o.group).filter(Boolean))] },
    );
  }
  if (!isDug(b) && b.of !== 'rock') {
    out.push({ key: 'when', label: 'moves when', type: 'text', hint: 'name of a plate, or of a block to cut', list: named });
    if (b.when) out.push({ key: 'dx', label: 'east by', type: 'number' }, { key: 'dy', label: 'up by', type: 'number' }, { key: 'dz', label: 'south by', type: 'number' }, { key: 'secs', label: 'taking, seconds', type: 'number', hint: '2' });
  }
  return out;
}
export function thingFields(t, doc) {
  return [
    { key: 'kind', label: 'what it is (or type your own)', type: 'text', list: THINGS.map((k) => k.id) },
    { key: 'note', label: 'note', type: 'area', first: !SIGN[t.kind]?.named && t.kind !== 'kobold villager' },
    ...(t.kind === 'kobold villager' ? [{ key: 'name', label: 'who it is', type: 'text', first: true, hint: 'a kobold' }] : []),
    ...(SIGN[t.kind]?.named ? [{ key: 'name', label: 'name (for what it works)', type: 'text', first: true }, { key: 'needs', label: 'weight it needs, tonnes', type: 'number', hint: '0.1: a person' }] : []),
  ];
}
