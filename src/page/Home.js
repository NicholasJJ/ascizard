// Home: the game's opening, played in the first cell of the dungeon
// (level/cell.js furnishes it).
//
// The wizard starts rooted to the spot, facing a wall. Orbs of foo drip from a
// spout in the ceiling into a jar; a sick peddler outside the cell door sells
// things for foo, bought by talking. The cell is real 3D from the first frame, but:
//
//  - until the player buys eyes, the view isn't drawn at all: the game is only
//    its words ("You have 3 foo.");
//  - until they buy legs, nothing moves the view, so it reads as a flat
//    drawing. Legs bring in the rest of the HUD and let go. The cell stays
//    shut: getting through its bars is the first thing to do with the legs.
//    Until then typed magic does nothing to the world either (see _rootSpells).
//
// "You have N foo" and the lines under it are part of the UI, and stay where
// they are for the rest of the game. So do the buttons under them: [ cave ]
// swaps the screen for the 2D cave (CaveScreen.js) from wherever the player
// is, and [ map ], once the peddler has handed it over, for the map
// (MapScreen.js). Walking about, F and M do the same.
//
// The cave slides in from above and the cell slides away below it: the spout
// in the cell is placed (level/cell.js) so that it lines up with the hole in
// the cave's floor, and the two are seen to be the same hole.
//
// The rest of the game carries the same save: on the ship and on every island
// there is no cell, no jar to watch and no peddler at the wall (site is null),
// but the cave goes on running, its foo is counted into the jar, its cups set
// the wizard's stats, and [ cave ] opens it as here. Upgrades won out there
// (award()) open chambers of bar in it (abilities.js).
//
// Cheats, in the address (each is taken off again once used, so a reload
// carries on from the save):
//   ?reset      start over
//   ?at=NAME    start over and skip ahead to a point in the opening: see STAGES
//   ?foo=N      have N foo (as much as the jar holds)
//   ?home=off   no opening at all: the dungeon as a plain test scene
import { forget } from '../level/voyage.js';
import { COLS, ROWS, VIEW_ROWS, COLOR } from '../config.js';
import { GROUP, groups, QUERY_SOLID } from '../world/World.js';
import { Economy, ITEMS } from './economy.js';
import { Cave } from './cave.js';
import { CaveScreen } from './CaveScreen.js';
import { MapScreen } from './MapScreen.js';
import { TextGrid } from './TextGrid.js';
import { STATS, statsFromRates } from './stats.js';
import { ABILITIES, ABILITY, wonFlag } from './abilities.js';

const SAVE_KEY = 'ascizard.home.1';
const SAVE_EVERY = 5;
const KNOCK_AT = 5; // foo caught before the peddler turns up
const ORB_R = 0.032; // metres: about one character across from where the wizard stands
const JAR_DEEP = 2 * ORB_R + 0.03; // the jar is one orb deep, so its contents pile up like a drawing
const JAR_THICK = 0.02;
const MAX_ORBS = 200; // falling, piled and spilt together; past that foo is just counted
const TEXT_C = 2;
const ASKS_PRICE = /\b(how much|price|cost|what does|what do)\b/i;
/** The keys that put each screen up (out of typing): pressed again, or Esc, they take it down. */
const SHORTCUTS = { KeyF: 'cave', KeyM: 'map' };
const SHORTCUT_OF = Object.fromEntries(Object.entries(SHORTCUTS).map(([code, panel]) => [panel, code.slice(3)]));
const SLIDE_TIME = 0.5; // seconds the cave takes to slide in or out

/**
 * ?at=NAME: points in the opening that can be skipped to. Each one includes
 * everything before it.
 */
const STAGES = {
  start: 'nothing yet: only words',
  knock: 'five foo, and the peddler knocking',
  eyes: 'eyes bought: the cell can be seen',
  cave: 'a bigger jar and the cave button',
  dug: 'both basins dug through to the jar',
  cups: 'all three stat cups fed (cave.js solve()), the biggest jar, and enough foo for legs',
  legs: 'legs bought: free to walk, still locked in',
  out: 'holding the map, standing in the passage outside the cell',
};

export class Home {
  /** Is the opening wanted at all? (?home=off plays the scene without it.) */
  static wanted() {
    return new URLSearchParams(location.search).get('home') !== 'off';
  }

  /**
   * @param site what level/cell.js built: { frame, peddler, knockAt, jar: { u, y }, spout: { u, y, v }, stand, outside },
   *   or null away from the prison: the cave and the stats, and nothing else
   */
  constructor(game, site) {
    this.game = game;
    this.site = site;
    this.flags = game.flags;
    this.econ = new Economy();
    this.orbs = []; // { ent, state: 'falling' | 'in' | 'pile' | 'spilt', t }
    this.jar = null; // { ents, w, h, level, max }: rebuilt when a bigger one is bought
    this.fillT = 0;
    this.time = 0;
    this.saveT = SAVE_EVERY;
    this.buttons = []; // where the buttons were last drawn: { c, r, w, open }
    this.panel = null; // which full-screen screen is up: 'cave' | 'map'
    this.slide = null; // the cave sliding in or out: { t, dir }
    this.grid = new TextGrid(COLS, ROWS); // the cave, drawn off-screen while it slides
    this.room = new TextGrid(COLS, ROWS); // the cell as it was when the cave was opened
    this.before = 'edit'; // the mode to go back to from the cave
    this.refusedT = 0; // seconds left to say that magic doesn't work yet
    try { this.storage = window.localStorage; } catch { this.storage = null; }
    const query = new URLSearchParams(location.search);
    const at = query.get('at'), foo = query.get('foo');
    if (query.has('reset') || at !== null) {
      try { this.storage?.removeItem(SAVE_KEY); } catch { /* nothing to reset */ }
      forget(); // and whatever was found and done out at sea
    }
    this.load();
    this.screen = new CaveScreen({ econ: this.econ, cave: this.cave });
    this.map = new MapScreen();
    if (site) site.peddler.respond = (topic, lines, said) => this.respond(topic, lines, said);
    if (at !== null) this.skipTo(at);
    if (foo !== null && Number.isFinite(+foo)) this.econ.foo = Math.max(0, Math.min(this.econ.capacity, Math.floor(+foo)));
    if (query.has('reset') || at !== null || foo !== null) {
      // cheats are used once: off the address they come, so a reload carries on from the save
      for (const key of ['reset', 'at', 'foo']) query.delete(key);
      history.replaceState(null, '', `${location.pathname}${[...query].length ? `?${query}` : ''}`);
      this.save();
    }
    if (site) this.buildJar();
    if (this.rooted) {
      // rooted: square on to the wall, and all there is to do is type
      game.player.moveTo(site.stand);
      game.player.yaw = site.frame.yaw;
      game.player.pitch = 0;
      game.mode = 'edit';
    }
    this._rootSpells();
    this.bind();
  }

  get eyes() { return !this.site || this.econ.owned.eyes > 0; }
  get legs() { return this.econ.owned.legs > 0; }
  /** No legs yet: the game won't let go of the view. (Only ever in the cell: anywhere else, you got there.) */
  get rooted() { return !!this.site && !this.legs; }
  get inCave() { return this.game.mode === 'cave'; }
  get stats() { return statsFromRates(this.cave.rates()); }

  /**
   * Until the wizard has legs, typed magic does not reach the world: erasing,
   * indenting and writing glyphs are all refused. (Words still work: speech is
   * not a spell. And the cave is edited with foo, not magic.)
   */
  _rootSpells() {
    const { spells } = this.game;
    for (const verb of ['erase', 'indent', 'write']) {
      const cast = spells[verb].bind(spells);
      spells[verb] = (...args) => {
        if (!this.rooted) return cast(...args);
        this.refusedT = 3.5;
        return false;
      };
    }
  }

  // ---- saving -----------------------------------------------------------------

  save() {
    const data = { econ: this.econ.save(), cave: this.cave.save(), flags: [...this.flags] };
    try { this.storage?.setItem(SAVE_KEY, JSON.stringify(data)); } catch { /* private mode, or full */ }
  }

  load() {
    let data = null;
    try { data = JSON.parse(this.storage?.getItem(SAVE_KEY) ?? 'null'); } catch { /* a save that can't be read is the same as none */ }
    const unlocked = ABILITIES.filter((a) => data?.flags?.includes(wonFlag(a.id))).map((a) => a.id);
    this.cave = new Cave(data?.cave, unlocked);
    if (!data) return;
    this.econ.load(data.econ ?? {});
    for (const f of data.flags ?? []) this.flags.add(f);
  }

  /** The ?at= cheat: put the game at a named point in the opening (see STAGES). */
  skipTo(name) {
    const order = Object.keys(STAGES);
    const n = order.indexOf(name);
    if (n < 0) {
      this.notice = `?at= takes one of: ${order.join(', ')}.`; // said on the first frame, after the scene's own greeting
      return;
    }
    const { econ, cave, flags, game, site } = this;
    const reached = (stage) => n >= order.indexOf(stage);
    const own = (id, count = 1) => { econ.owned[id] = count; flags.add(`bought-${id}`); };
    const settle = (seconds) => { for (let t = 0; t < seconds; t += 1 / 22) cave.step(); cave.take(); };
    if (reached('knock')) { econ.earned = 5; econ.foo = 5; flags.add('knocked'); }
    if (reached('eyes')) { own('eyes'); flags.add('peddler-met'); flags.add('peddler.hello'); econ.foo = 8; }
    if (reached('cave')) { own('jar', 1); own('cave'); flags.add('seen-full'); econ.foo = 30; }
    if (reached('dug')) {
      // the two short digs that let the basins down to the jar
      flags.add('seen-cave');
      own('jar', 2);
      cave.solve('basins');
      settle(20);
      econ.foo = 100;
    }
    if (reached('cups')) {
      // each spring got to its cup: a bridge over the gap, a ramp at the foot of the slope, a V out of the bowl
      for (const part of ['gap', 'slope', 'bowl']) cave.solve(part);
      settle(40);
      own('jar', 4);
      econ.foo = econ.capacity;
    }
    if (reached('legs')) own('legs');
    if (reached('out') && site) {
      flags.add('has-map');
      game.player.moveTo(site.outside);
      game.player.yaw = site.frame.yaw + Math.PI; // looking back at the cell
    }
    econ.earned = Math.max(econ.earned, econ.foo);
  }

  // ---- the jar and the orbs ---------------------------------------------------

  /** (Re)build the jar for the size that is owned: two sides and a base against the wall, and an unseen pane across the front. */
  buildJar() {
    const { world } = this.game;
    const { frame } = this.site;
    const { u, y: y0 } = this.site.jar;
    const level = this.econ.owned.jar;
    if (this.jar) for (const ent of this.jar.ents) world.remove(ent);
    const w = 0.42 + 0.05 * level, h = 0.32 + 0.06 * level; // the biggest holds about ninety orbs when full
    const side = (du) => frame.box(JAR_THICK, h + JAR_THICK, JAR_DEEP, u + du, y0 + (h + JAR_THICK) / 2, JAR_DEEP / 2);
    const body = world.addConvex({
      name: 'the jar',
      pieces: [
        side(-w / 2 - JAR_THICK / 2),
        side(w / 2 + JAR_THICK / 2),
        frame.box(w + 2 * JAR_THICK, JAR_THICK, JAR_DEEP, u, y0 + JAR_THICK / 2, JAR_DEEP / 2),
      ],
      sliceable: false,
      backdrop: true,
    });
    // the front of the jar: it holds the orbs in, but is never drawn, so the view looks straight in
    const pane = world.addConvex({
      name: 'the jar',
      pieces: [frame.box(w + 2 * JAR_THICK, h + JAR_THICK, 0.03, u, y0 + (h + JAR_THICK) / 2, JAR_DEEP + 0.015)],
      sliceable: false,
      backdrop: true,
    });
    pane.group.visible = false;
    // how many orbs it shows when full: rows of them, packed as marbles pack
    const max = Math.max(4, Math.floor(w / (2 * ORB_R)) * Math.floor(h / (1.75 * ORB_R)) - 2);
    this.jar = { ents: [body, pane], w, h, level, max };
  }

  /** How many orbs should be lying in the jar for the foo there is. */
  get pileTarget() {
    const { foo, capacity } = this.econ;
    if (foo <= 0) return 0;
    return Math.max(1, Math.round((foo / capacity) * this.jar.max));
  }

  /** Drop an orb at a point given on the wall (see wallFrame in level/cell.js). */
  addOrb(u, y, v, state) {
    const at = this.site.frame.world(u, y, v);
    const ent = this.game.world.addBall({
      name: 'foo',
      radius: ORB_R,
      glyph: 'o',
      visualScale: 1.2,
      color: COLOR.INK,
      position: [at.x, at.y, at.z],
      linvel: { x: 0, y: -1.5, z: 0 },
      friction: 0.3,
      damping: 0.3,
      groups: groups(GROUP.WATER, GROUP.WORLD | GROUP.WATER), // they pile on each other; the wizard walks through them
    });
    this.orbs.push({ ent, state, t: 0 });
  }

  removeOrb(orb) {
    if (!orb.ent.removed) this.game.world.remove(orb.ent);
    orb.state = 'gone';
  }

  updateOrbs(dt) {
    const { econ, jar, site } = this;
    const { u: ju, y: jy } = site.jar;
    const inJar = (p) => {
      const q = site.frame.local(p);
      return Math.abs(q.u - ju) < jar.w / 2 && p.y > jy && p.y < jy + jar.h + JAR_THICK && q.v < JAR_DEEP + 0.05;
    };

    for (const orb of this.orbs) {
      if (orb.ent.removed) { orb.state = 'gone'; continue; } // un-written by a spell: its foo is simply lost
      const p = orb.ent.body.translation();
      if (orb.state === 'falling') {
        if (inJar(p)) {
          if (econ.catch()) { orb.state = 'in'; orb.t = 0.6; }
          else { orb.state = 'spilt'; orb.t = 2.5; } // the jar is full: it stays where it lands a while, and is lost
        } else if (p.y < jy + jar.h * 0.5) {
          orb.state = 'spilt';
          orb.t = 2.5;
        }
      } else if (orb.state === 'in') {
        if ((orb.t -= dt) <= 0) orb.state = 'pile'; // it has come to rest
      } else if (orb.state === 'spilt') {
        if ((orb.t -= dt) <= 0) this.removeOrb(orb);
      }
    }

    // the pile shows how full the jar is, not every orb in it
    const pile = this.orbs.filter((o) => o.state === 'pile' && !o.ent.removed);
    const target = this.pileTarget;
    for (let i = pile.length - 1; i >= target; i--) this.removeOrb(pile[i]);
    if (pile.length < target && this.orbs.length < MAX_ORBS && (this.fillT -= dt) <= 0) {
      // fewer than there should be (a saved game, a bigger jar, or foo counted while the cave was open): top it up
      this.fillT = 0.03;
      this.addOrb(ju + (Math.random() - 0.5) * (jar.w - 3 * ORB_R), jy + jar.h, JAR_DEEP / 2, 'pile');
    }
    this.orbs = this.orbs.filter((o) => o.state !== 'gone');
  }

  // ---- buying -----------------------------------------------------------------

  /** Turn what the peddler's script says into what is said: purchases are made here, and {numbers} filled in. */
  respond(topic, lines, said) {
    const { econ, flags } = this;
    if (!flags.has('peddler.hello')) {
      // whatever is said to him first, he answers with his greeting: it is where he explains how talking works
      const hello = this.game.dialogue.scripts.get('peddler')?.topics.find((t) => t.keywords[0] === 'hello');
      flags.add('peddler.hello');
      if (hello) return hello.responses[0];
    }
    const id = topic.meta?.buy;
    let cost = null;
    if (id) {
      cost = econ.price(id);
      if (cost === null) {
        lines = [topic.meta.gone ?? 'I have no more of those.'];
      } else if (ASKS_PRICE.test(said)) {
        lines = [topic.meta.quote ?? '{cost} foo.']; // asking what it costs is not buying it
      } else if (econ.buy(id) === 'ok') {
        this.flags.add(`bought-${id}`);
        lines = topic.responses[Math.min(econ.owned[id] - 1, topic.responses.length - 1)];
        this.bought(id);
      } else {
        lines = [topic.meta.else ?? 'That is {cost} foo. You have {foo}.'];
      }
    }
    const values = { foo: econ.foo, cost, short: cost === null ? null : cost - econ.foo, holds: econ.capacity };
    for (const item of Object.keys(ITEMS)) values[item] = econ.price(item) ?? 'sold out';
    return lines.map((line) => line.replace(/\{(\w+)\}/g, (all, key) => values[key] ?? all));
  }

  bought(id) {
    const { game } = this;
    if (id === 'jar' && this.site) this.buildJar();
    if (id === 'legs') {
      this.applyStats(true);
      game.say('You can walk, and your magic reaches the world. Esc lets go of the words: WASD walks, the mouse looks, E writes again.', 14);
    }
    this.save();
  }

  /** The wizard is as strong as the cups in the cave are fed. `fresh`: also fill hp and magic up. */
  applyStats(fresh = false) {
    const { combat } = this.game;
    if (!this.site && !this.econ.owned.cave) return; // (a place tried on its own, with no game saved: as it comes)
    const s = this.stats;
    // when a maximum moves, what is in the pool moves with it, so a cup that
    // falters for a moment and recovers costs nothing
    if (combat.maxHp > 0 && combat.hp > 0) combat.hp *= s.maxHp / combat.maxHp;
    if (combat.maxMagic > 0) combat.magic *= s.maxMagic / combat.maxMagic;
    combat.maxHp = s.maxHp;
    combat.maxMagic = s.maxMagic;
    combat.magicRegen = s.magicRegen;
    if (fresh) { combat.hp = s.maxHp; combat.magic = s.maxMagic; }
  }

  /** Has the wizard a clear view of the peddler himself (through a hole dug in the wall), or gone round to his side of it? */
  seesPeddler() {
    const { player, world } = this.game;
    const { peddler, frame } = this.site;
    const eye = player.eye, t = peddler.body.translation();
    if (frame.local(eye).v < 0) return true;
    const d = { x: t.x - eye.x, y: t.y + 1.3 - eye.y, z: t.z - eye.z };
    const len = Math.hypot(d.x, d.y, d.z) || 1;
    d.x /= len; d.y /= len; d.z /= len;
    const hit = world.physics.castRay(new world.R.Ray(eye, d), len, true, undefined, QUERY_SOLID);
    return !hit || world.entOf(hit.collider) === peddler;
  }

  // ---- upgrades and abilities (abilities.js) --------------------------------------

  /** Has this upgrade been won (its chamber in the cave open)? */
  won(id) { return this.flags.has(wonFlag(id)); }

  /** Is the ability the wizard's just now: is bar from its source reaching a sink? */
  has(id) { return this.won(id) && this.cave.abilityRate(id) > 0; }

  /** An upgrade is won: open its chamber in the cave. Returns whether it is new. */
  award(id) {
    if (!ABILITY[id] || this.won(id)) return false;
    this.flags.add(wonFlag(id));
    this.cave.unlock(id);
    this.save();
    return true;
  }

  // ---- the cave button ----------------------------------------------------------

  /** Put a full-screen screen up: 'cave' (which slides in from above) or 'map'. */
  open(panel) {
    const { game } = this;
    if (this.inCave) return;
    if (!this.can(panel)) return;
    game.spells.commit();
    game.dialogue.send();
    this.before = game.mode;
    game.keys.clear();
    if (document.pointerLockElement) document.exitPointerLock();
    // keep the view as it is now: the cell stands still behind whatever is up
    this.room.chars.set(game.screen.chars);
    this.room.fg.set(game.screen.fg);
    this.panel = panel;
    this.slide = panel === 'cave' ? { t: 0, dir: 1 } : null;
    game.mode = 'cave';
    if (panel === 'cave') this.flags.add('seen-cave');
  }

  /** From one screen straight to another, with no slide. */
  swap(panel) {
    if (!this.inCave || panel === this.panel || !this.can(panel)) return;
    if (this.panel === 'cave' && this.slide?.dir < 0) return; // (on its way out already)
    this.panel = panel;
    this.slide = null;
    if (panel === 'cave') this.flags.add('seen-cave');
  }

  /** Whether that screen is there to be put up yet. */
  can(panel) { return panel === 'cave' ? !!this.econ.owned.cave : this.flags.has('has-map'); }

  /** Put it away again. */
  close() {
    if (!this.inCave) return;
    if (this.panel === 'cave') {
      // slide back out from wherever it has got to
      this.slide = { t: this.slide ? SLIDE_TIME - this.slide.t : 0, dir: -1 };
      return;
    }
    this._closed();
  }

  _closed() {
    const { game } = this;
    this.panel = null;
    this.slide = null;
    game.mode = this.before;
    if (game.mode === 'walk') game.lockPointer();
  }

  /**
   * Draw the cave part-way in: it comes down from the top, bottom edge first,
   * and pushes the cell off the bottom. `shown` rows of it are on screen.
   */
  _drawSlide(shown) {
    const { screen } = this.game;
    const { grid, room } = this;
    this.screen.draw(grid);
    screen.inv.fill(0);
    screen.invTone = 0;
    screen.invBox = null;
    const body = ROWS - 1; // the cave's own hint row is left off until it has arrived
    for (let r = 0; r < ROWS; r++) {
      const from = r < shown ? grid : room;
      const row = r < shown ? body - shown + r : r - shown;
      const a = row * COLS, b = r * COLS;
      if (row < 0) { screen.clearRows(r, r); continue; }
      screen.chars.set(from.chars.subarray(a, a + COLS), b);
      screen.fg.set(from.fg.subarray(a, a + COLS), b);
    }
  }

  bind() {
    const { game } = this;
    const cell = (e) => game.screen.cellAt(e.clientX, e.clientY);
    window.addEventListener('keydown', (e) => {
      if (e.metaKey || e.ctrlKey) return;
      const to = SHORTCUTS[e.code];
      if (this.inCave) {
        // Esc, or the key that brought this screen up, goes back; another screen's key goes straight there
        if (e.key === 'Escape' || (to === this.panel && !e.repeat)) this.close();
        else if (to && !e.repeat) this.swap(to);
        else if (this.slide || this.panel !== 'cave' || !this.screen.key(e)) return;
        e.preventDefault();
      } else if (game.menu) {
        // (the chart is up: it has the keyboard)
      } else if (game.mode === 'walk' && to && !e.repeat && !(to === 'cave' && game.usable?.())) {
        this.open(to);
      }
    });
    game.canvas.addEventListener('mousedown', (e) => {
      const at = cell(e);
      if (this.inCave) {
        if (this.slide) return;
        if ((this.panel === 'cave' ? this.screen : this.map).mouseDown(at) === 'back') this.close();
      } else if (game.mode !== 'walk') {
        const hit = this.buttons.find((b) => at.r === b.r && at.c >= b.c && at.c < b.c + b.w);
        if (hit) this.open(hit.open);
      }
    });
    const digging = () => this.inCave && this.panel === 'cave' && !this.slide;
    window.addEventListener('mousemove', (e) => { if (digging()) this.screen.mouseMove(cell(e)); });
    window.addEventListener('mouseup', () => { if (digging()) this.screen.mouseUp(); });
    window.addEventListener('wheel', (e) => {
      if (!digging()) return;
      this.screen.wheel(e.deltaY, e.deltaX, e.shiftKey);
      e.preventDefault();
    }, { passive: false });
    window.addEventListener('beforeunload', () => this.save());
  }

  // ---- per frame --------------------------------------------------------------

  /**
   * Called at the start of every frame. Returns true when the cave has drawn
   * the whole screen, and the 3D game has nothing to do this frame.
   */
  advance(dt) {
    const { game, econ, cave, site, flags } = this;
    this.time += dt;
    this.refusedT -= dt;
    if (this.notice) { game.say(this.notice, 14); this.notice = null; }
    cave.update(dt);
    if ((this.saveT -= dt) <= 0) { this.saveT = SAVE_EVERY; this.save(); }
    if (econ.full) flags.add('seen-full');
    if (econ.earned >= KNOCK_AT) flags.add('knocked');
    if (site) {
      site.peddler.talk = flags.has('knocked') ? 'peddler' : undefined; // no one is there until the knock
      // He is a voice at the hole for as long as the wizard is on this side of the wall and can't see him, legs or
      // no legs: his words must not jump when the view comes loose.
      site.peddler.voiceAt = this.rooted || !this.seesPeddler() ? site.knockAt : null;
      if (game.dialogue.partner === site.peddler) flags.add('peddler-met');
    }
    this.applyStats();

    const dropped = cave.take();
    if (!site) for (let n = dropped; n > 0; n--) econ.catch(); // (no jar to watch it land in: it is counted)
    if (this.inCave) {
      // the cell stands still while the cave is being looked at: foo is counted, not dropped
      if (site) for (let n = dropped; n > 0; n--) econ.catch();
      if (this.panel === 'map') {
        this.map.draw(game.screen, game.player.position, this.time, flags);
      } else {
        this.screen.update(dt);
        if (this.slide && (this.slide.t += dt) >= SLIDE_TIME) {
          if (this.slide.dir < 0) { this._closed(); return false; }
          this.slide = null;
        }
        if (this.slide) {
          const p = this.slide.t / SLIDE_TIME, eased = p * p * (3 - 2 * p);
          this._drawSlide(Math.round((this.slide.dir > 0 ? eased : 1 - eased) * ROWS));
        } else {
          this.screen.draw(game.screen);
        }
      }
      game.screen.draw();
      return true;
    }
    if (!site) return false;
    const { u, y, v } = site.spout;
    for (let n = 0; n < dropped; n++) {
      if (this.orbs.length >= MAX_ORBS) econ.catch();
      else this.addOrb(u + (Math.random() - 0.5) * 0.04, y + n * 2.4 * ORB_R, v, 'falling');
    }
    this.updateOrbs(dt);
    if (site.blind && !this.rooted) {
      // the sheet behind the bars stays until the view first moves, then is gone for good
      const p = game.player.position;
      const turned = Math.abs(game.player.yaw - site.frame.yaw) + Math.abs(game.player.pitch);
      if (Math.hypot(p.x - site.stand.x, p.z - site.stand.z) > 0.05 || turned > 0.01) {
        game.world.remove(site.blind);
        site.blind = null;
      }
    }
    return false;
  }

  /** What the game says about itself, top left: [text, colour] rows. */
  story() {
    const { econ, flags } = this;
    const lines = [[`You have ${econ.foo} foo.`, COLOR.INK]];
    // (kept short: the foo falls down the screen just to the right of these)
    if (flags.has('seen-full') || econ.owned.jar) lines.push([`The jar holds ${econ.capacity}.`, COLOR.INK]);
    if (econ.full) lines.push(['It is full.', COLOR.INK]);
    if (econ.owned.cave) {
      const stats = this.stats;
      lines.push(['', 0]);
      for (const s of STATS) lines.push([`${s.label}: ${stats[s.id]}`, COLOR.INK]);
    }
    const won = ABILITIES.filter((a) => this.won(a.id));
    if (won.length) lines.push(['', 0]);
    for (const a of won) lines.push([`${a.name}: ${this.has(a.id) ? 'yours' : 'no bar reaching a sink'}`, this.has(a.id) ? COLOR.BAR : COLOR.SOFT]);
    if (flags.has('has-map')) {
      lines.push(['', 0]);
      lines.push(['You carry a map.', COLOR.INK]);
    }
    return lines;
  }

  /** Drawn over the 3D view each frame: the words that are always there, and the cave button. */
  overlay() {
    const { game, flags, site } = this;
    const { screen, view } = game;
    if (!site && !this.econ.owned.cave) { game.keepClear = null; return; } // (a place tried on its own, with no game saved: nothing to say)
    if (!this.eyes) screen.clearRows(0, VIEW_ROWS - 1); // no eyes: nothing to see but words

    const lines = this.story();
    // (with a clear space each side, so it can be read over whatever is drawn behind it)
    const label = (r, text, color) => screen.write(TEXT_C - 1, r, ` ${text} `, color);
    lines.forEach(([text, color], i) => { if (text) label(1 + i, text, color); });
    this.buttons = [];
    let r = 2 + lines.length;
    const button = (name, key, open) => {
      label(r, name, COLOR.INK);
      // (dim while typing, when the key goes into the words instead; it works once Esc lets go of them)
      screen.write(TEXT_C + name.length + 1, r, `(${key}) `, game.mode === 'walk' ? COLOR.SOFT : COLOR.DIM);
      this.buttons.push({ c: TEXT_C, r: r++, w: name.length, open });
    };
    if (this.econ.owned.cave) button('[ cave ]', SHORTCUT_OF.cave, 'cave');
    if (flags.has('has-map')) button('[ map ]', SHORTCUT_OF.map, 'map');
    // speech bubbles keep off all this (see dialogue/Dialogue.js)
    game.keepClear = [{ c0: 0, r0: 0, c1: TEXT_C + 1 + Math.max(...lines.map(([text]) => text.length), 10), r1: r }];

    if (site && flags.has('knocked') && !flags.has('peddler-met') && this.time % 3 < 1.5) {
      const at = view.project(site.knockAt);
      if (at) screen.write(Math.round(at.c) - 5, Math.max(0, Math.round(at.r) - 2), 'knock knock', COLOR.VOICE);
    }
  }

  /**
   * The bottom rows of the screen. Until there are legs there is no HUD, only
   * a hint when one is needed: returns true when it has drawn them itself.
   */
  hud() {
    if (!this.rooted) return false;
    const { screen } = this.game;
    const { flags, econ } = this;
    screen.clearRows(VIEW_ROWS, ROWS - 1);
    let hint = '';
    if (this.refusedT > 0) hint = 'Nothing happens. Your magic will not reach the world while you are rooted here.';
    else if (flags.has('knocked') && !flags.has('peddler-met')) hint = 'Someone is knocking. Type to answer them; Enter says it.';
    else if (econ.owned.cave && !flags.has('seen-cave')) hint = 'Click [ cave ] to see where the foo comes from.';
    if (hint) screen.write(TEXT_C, ROWS - 1, hint, COLOR.SOFT);
    return true;
  }
}
