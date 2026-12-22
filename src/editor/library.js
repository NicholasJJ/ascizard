// Sketches that are not files on this machine: the ones kept in this browser
// (which is where the editor saves when there is no dev server to save
// through: on the website, that is), and the levels that were in
// sketches/levels/ when the site was built, which are there to open, walk
// round, and start from.
//
// The game uses it too, to find a level to walk round (level/sketch.js).
// (a level whose name begins "test" is somebody's scratch: it stays at home)
const BUILT_IN = Object.fromEntries(Object.entries(import.meta.glob(['/sketches/levels/*.json', '!/sketches/levels/test*.json'], { eager: true, import: 'default' }))
  .map(([path, json]) => [path.split('/').pop().slice(0, -5), json]));
const KEY = (dir) => `ascizard.saved.${dir}`;

const kept = (dir) => { try { return JSON.parse(localStorage.getItem(KEY(dir))) ?? {}; } catch { return {}; } };

export const library = {
  /** [{ name, at, builtIn }], newest first, the ones that came with the site after the ones saved here. */
  list(dir) {
    const mine = Object.entries(kept(dir)).map(([name, it]) => ({ name, at: it.at })).sort((a, b) => b.at - a.at);
    const given = dir === 'levels' ? Object.keys(BUILT_IN).filter((name) => !mine.some((m) => m.name === name)).sort().map((name) => ({ name, at: null, builtIn: true })) : [];
    return [...mine, ...given];
  },
  /** The sketch of that name, as it would be in its file; null if there is none. */
  load(dir, name) {
    return kept(dir)[name]?.doc ?? (dir === 'levels' ? BUILT_IN[name] : null) ?? null;
  },
  /** Keep one in this browser. Throws if there is no room, or no storage. */
  save(dir, name, doc) {
    const all = kept(dir);
    all[name] = { at: Date.now(), doc };
    localStorage.setItem(KEY(dir), JSON.stringify(all));
  },
  remove(dir, name) {
    const all = kept(dir);
    delete all[name];
    localStorage.setItem(KEY(dir), JSON.stringify(all));
  },
};
