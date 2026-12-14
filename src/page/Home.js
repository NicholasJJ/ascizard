// Home: the game's opening, played in the wizard's house (level/house.js).
//
// The wizard starts rooted to the spot, facing a wall. Orbs of foo drip from a
// spout in the ceiling into a jar; a peddler behind the door sells things for
// foo, bought by talking. The house is real 3D from the first frame, but:
//
//  - until the player buys eyes, the view isn't drawn at all: the game is only
//    its words ("You have 3 foo.");
//  - until they buy legs, nothing moves the view, so it reads as a flat
//    drawing. Legs open the door, bring in the rest of the HUD, and let go.
//
// "You have N foo" and the lines under it are part of the UI, and stay where
// they are for the rest of the game. So does the cave button, which swaps the
// screen for the 2D cave (CaveScreen.js) from wherever the player is.
import { COLS, ROWS, VIEW_ROWS, COLOR } from '../config.js';
import { boxPoints } from '../world/shapes.js';
import { GROUP, groups } from '../world/World.js';
import { Economy, ITEMS } from './economy.js';
import { Cave } from './cave.js';
import { CaveScreen } from './CaveScreen.js';
import { STATS, statsFromRates } from './stats.js';

const SAVE_KEY = 'ascizard.home.1';
const SAVE_EVERY = 5;
const KNOCK_AT = 5; // foo caught before the peddler turns up
const ORB_R = 0.032; // metres: about one character across from where the wizard stands
const JAR_DEEP = 2 * ORB_R + 0.03; // the jar is one orb deep, so its contents pile up like a drawing
const JAR_THICK = 0.02;
const MAX_ORBS = 200; // falling, piled and spilt together; past that foo is just counted
const TEXT_C = 2;
const ASKS_PRICE = /\b(how much|price|cost|what does|what do)\b/i;
const BUTTON = '[ cave ]';

export class Home {
  /** @param site what level/house.js built: { door, doorAt, peddler, jar: { x, y (what it stands on), back }, spout: { x, y, z } } */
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
    this.button = null; // where the cave button was last drawn: { c, r, w }
    this.before = 'edit'; // the mode to go back to from the cave
    try { this.storage = window.localStorage; } catch { this.storage = null; }
    // ?reset starts over (and is taken off the address, so a reload doesn't start over again)
    const query = new URLSearchParams(location.search);
    if (query.has('reset')) {
      try { this.storage?.removeItem(SAVE_KEY); } catch { /* nothing to reset */ }
      query.delete('reset');
      history.replaceState(null, '', `${location.pathname}?${query}`);
    }
    this.load();
    this.screen = new CaveScreen({ econ: this.econ, cave: this.cave });
    this.buildJar();
    site.peddler.respond = (topic, lines, said) => this.respond(topic, lines, said);
    if (this.legs) game.world.remove(site.door);
    else game.mode = 'edit'; // rooted: all there is to do is type
    this.bind();
  }

  get eyes() { return this.econ.owned.eyes > 0; }
  get legs() { return this.econ.owned.legs > 0; }
  /** No legs yet: the game won't let go of the view. */
  get rooted() { return !this.legs; }
  get inCave() { return this.game.mode === 'cave'; }
  get stats() { return statsFromRates(this.cave.rates()); }

  // ---- saving -----------------------------------------------------------------

  save() {
    const data = { econ: this.econ.save(), cave: this.cave.save(), flags: [...this.flags] };
    try { this.storage?.setItem(SAVE_KEY, JSON.stringify(data)); } catch { /* private mode, or full */ }
  }

  load() {
    let data = null;
    try { data = JSON.parse(this.storage?.getItem(SAVE_KEY) ?? 'null'); } catch { /* a save that can't be read is the same as none */ }
    this.cave = new Cave(data?.cave);
    if (!data) return;
    this.econ.load(data.econ ?? {});
    for (const f of data.flags ?? []) this.flags.add(f);
  }

  // ---- the jar and the orbs ---------------------------------------------------

  /** (Re)build the jar for the size that is owned: two sides and a base against the wall, and an unseen pane across the front. */
  buildJar() {
    const { world } = this.game;
    const { x, y: y0, back } = this.site.jar;
    const level = this.econ.owned.jar;
    if (this.jar) for (const ent of this.jar.ents) world.remove(ent);
    const w = 0.42 + 0.05 * level, h = 0.32 + 0.06 * level; // the biggest holds about ninety orbs when full
    const z = back + JAR_DEEP / 2;
    const body = world.addConvex({
      name: 'the jar',
      pieces: [
        boxPoints(JAR_THICK, h + JAR_THICK, JAR_DEEP, x - w / 2 - JAR_THICK / 2, y0 + (h + JAR_THICK) / 2, z),
        boxPoints(JAR_THICK, h + JAR_THICK, JAR_DEEP, x + w / 2 + JAR_THICK / 2, y0 + (h + JAR_THICK) / 2, z),
        boxPoints(w + 2 * JAR_THICK, JAR_THICK, JAR_DEEP, x, y0 + JAR_THICK / 2, z),
      ],
      sliceable: false,
      backdrop: true,
    });
    // the front of the jar: it holds the orbs in, but is never drawn, so the view looks straight in
    const pane = world.addConvex({
      name: 'the jar',
      pieces: [boxPoints(w + 2 * JAR_THICK, h + JAR_THICK, 0.03, x, y0 + (h + JAR_THICK) / 2, back + JAR_DEEP + 0.015)],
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

  addOrb(x, y, z, state) {
    const ent = this.game.world.addBall({
      name: 'foo',
      radius: ORB_R,
      glyph: 'o',
      visualScale: 1.2,
      color: COLOR.INK,
      position: [x, y, z],
      linvel: { x: 0, y: -1.5, z: 0 },
      friction: 0.3,
      damping: 0.3,
      groups: groups(GROUP.WATER, GROUP.WORLD | GROUP.WATER), // they pile on each other; the wizard walks through them
    });
    this.orbs.push({ ent, state, t: 0 });
  }

  removeOrb(orb) {
    this.game.world.remove(orb.ent);
    orb.state = 'gone';
  }

  updateOrbs(dt) {
    const { econ, jar, site } = this;
    const { x: jx, y: jy, back } = site.jar;
    const inJar = (p) => Math.abs(p.x - jx) < jar.w / 2 && p.y > jy && p.y < jy + jar.h + JAR_THICK && p.z < back + JAR_DEEP + 0.05;

    for (const orb of this.orbs) {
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
    const pile = this.orbs.filter((o) => o.state === 'pile');
    const target = this.pileTarget;
    for (let i = pile.length - 1; i >= target; i--) this.removeOrb(pile[i]);
    if (pile.length < target && this.orbs.length < MAX_ORBS && (this.fillT -= dt) <= 0) {
      // fewer than there should be (a saved game, a bigger jar, or foo counted while the cave was open): top it up
      this.fillT = 0.03;
      this.addOrb(jx + (Math.random() - 0.5) * (jar.w - 3 * ORB_R), jy + jar.h, back + JAR_DEEP / 2, 'pile');
    }
    this.orbs = this.orbs.filter((o) => o.state !== 'gone');
  }

  // ---- buying -----------------------------------------------------------------

  /** Turn what the peddler's script says into what is said: purchases are made here, and {numbers} filled in. */
  respond(topic, lines, said) {
    const { econ } = this;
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
    const { game, site } = this;
    if (id === 'jar') this.buildJar();
    if (id === 'legs') {
      game.world.remove(site.door);
      this.applyStats(true);
      game.say('The door swings open. Esc lets go of the words: then WASD walks, the mouse looks, and E writes again.', 14);
    }
    this.save();
  }

  /** The wizard is as strong as the cups in the cave are fed. `fresh`: also fill hp and magic up. */
  applyStats(fresh = false) {
    const { combat } = this.game;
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

  // ---- the cave button ----------------------------------------------------------

  openCave() {
    const { game } = this;
    if (!this.econ.owned.cave || this.inCave) return;
    game.spells.commit();
    game.dialogue.send();
    this.before = game.mode;
    game.keys.clear();
    if (document.pointerLockElement) document.exitPointerLock();
    game.mode = 'cave';
    this.flags.add('seen-cave');
  }

  closeCave() {
    const { game } = this;
    if (!this.inCave) return;
    game.mode = this.before;
    if (game.mode === 'walk') game.lockPointer();
  }

  bind() {
    const { game } = this;
    const cell = (e) => game.screen.cellAt(e.clientX, e.clientY);
    window.addEventListener('keydown', (e) => {
      if (e.metaKey || e.ctrlKey) return;
      if (this.inCave) {
        if (e.key === 'Escape') this.closeCave();
        else if (!this.screen.key(e)) return;
        e.preventDefault();
      } else if (game.mode === 'walk' && e.code === 'KeyM') {
        this.openCave();
      }
    });
    game.canvas.addEventListener('mousedown', (e) => {
      const at = cell(e);
      if (this.inCave) {
        if (this.screen.mouseDown(at) === 'back') this.closeCave();
      } else if (game.mode !== 'walk' && this.button && at.r === this.button.r && at.c >= this.button.c && at.c < this.button.c + this.button.w) {
        this.openCave();
      }
    });
    window.addEventListener('mousemove', (e) => { if (this.inCave) this.screen.mouseMove(cell(e)); });
    window.addEventListener('mouseup', () => { if (this.inCave) this.screen.mouseUp(); });
    window.addEventListener('wheel', (e) => {
      if (!this.inCave) return;
      this.screen.wheel(e.deltaY);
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
    cave.update(dt);
    if ((this.saveT -= dt) <= 0) { this.saveT = SAVE_EVERY; this.save(); }
    if (econ.full) flags.add('seen-full');
    if (econ.earned >= KNOCK_AT) flags.add('knocked');
    site.peddler.talk = flags.has('knocked') ? 'peddler' : undefined; // no one is there until the knock
    if (game.dialogue.partner === site.peddler) flags.add('peddler-met');
    this.applyStats();

    const dropped = cave.take();
    if (this.inCave) {
      // the house stands still while the cave is being looked at: foo is counted, not dropped
      for (let n = dropped; n > 0; n--) econ.catch();
      this.screen.update(dt);
      this.screen.draw(game.screen);
      game.screen.draw();
      return true;
    }
    const { x, y, z } = site.spout;
    for (let n = 0; n < dropped; n++) {
      if (this.orbs.length >= MAX_ORBS) econ.catch();
      else this.addOrb(x + (Math.random() - 0.5) * 0.04, y + n * 2.4 * ORB_R, z, 'falling');
    }
    this.updateOrbs(dt);
    return false;
  }

  /** What the game says about itself, top left: [text, colour] rows. */
  story() {
    const { econ, flags } = this;
    const lines = [[`You have ${econ.foo} foo.`, COLOR.INK]];
    if (flags.has('seen-full') || econ.owned.jar) {
      lines.push([`The jar holds ${econ.capacity}.${econ.full ? ' It is full.' : ''}`, COLOR.INK]);
    }
    if (econ.owned.cave) {
      const stats = this.stats;
      lines.push(['', 0]);
      for (const s of STATS) lines.push([`${s.label}: ${stats[s.id]}`, COLOR.INK]);
    }
    return lines;
  }

  /** Drawn over the 3D view each frame: the words that are always there, and the cave button. */
  overlay() {
    const { game, flags, site } = this;
    const { screen, view } = game;
    if (!this.eyes) screen.clearRows(0, VIEW_ROWS - 1); // no eyes: nothing to see but words

    const lines = this.story();
    lines.forEach(([text, color], i) => screen.write(TEXT_C, 1 + i, text, color));
    this.button = null;
    if (this.econ.owned.cave) {
      const r = 2 + lines.length;
      screen.write(TEXT_C, r, BUTTON, COLOR.INK);
      if (!this.rooted) screen.write(TEXT_C + BUTTON.length + 1, r, '(M)', COLOR.SOFT);
      this.button = { c: TEXT_C, r, w: BUTTON.length };
    }

    if (flags.has('knocked') && !flags.has('peddler-met') && this.time % 3 < 1.5) {
      const at = view.project(site.doorAt);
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
    if (flags.has('knocked') && !flags.has('peddler-met')) hint = 'Someone is knocking. Type to answer them; Enter says it.';
    else if (econ.owned.cave && !flags.has('seen-cave')) hint = 'Click [ cave ] to see where the foo comes from.';
    if (hint) screen.write(TEXT_C, ROWS - 1, hint, COLOR.SOFT);
    return true;
  }
}
