import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import { COLS, ROWS, VIEW_ROWS, SSX, SSY, FOV_Y, COLOR } from './config.js';
import { AsciiScreen } from './ascii/AsciiScreen.js';
import { AsciiView, GROUND_MODES } from './ascii/AsciiView.js';
import { wrap } from './ascii/bubble.js';
import { World } from './world/World.js';
import { Player } from './player/Player.js';
import { Editor } from './edit/Editor.js';
import { Spells, GLYPHS } from './spells.js';
import { Dialogue } from './dialogue/Dialogue.js';
import { Combat } from './combat/Combat.js';
import { Fire } from './combat/Fire.js';
import { Fx } from './combat/Fx.js';
import { buildDemo } from './level/demo.js';
import { buildVillage } from './level/village.js';
import { buildDungeon } from './level/dungeon.js';
import { buildEscape } from './level/escape.js';
import { buildBeach } from './level/beach.js';
import { buildShip } from './level/ship.js';
import { buildDeep } from './level/deep.js';
import { buildCrag } from './level/crag.js';
import { arrive, holdOver, remember } from './level/voyage.js';
import { Home } from './page/Home.js';

// The game starts in the escape scene: rooted in a cell, in front of a jar and
// a barred doorway (see page/Home.js, which also lists the ?at= cheats for
// skipping ahead). ?scene=dungeon: the old crawl to try combat in.
// ?scene=village: the visual test scene, with people to talk to. ?scene=demo:
// the spell sandbox. ?scene=ship: your ship on the open sea, with the chart to choose an island from.
// ?scene=crag: the goblin fort on its cliff. ?scene=beach: one of them (add &via=ship to come in by sea, as from the chart).
// N in walk mode steps through them.
const SCENES = { escape: buildEscape, dungeon: buildDungeon, village: buildVillage, beach: buildBeach, ship: buildShip, crag: buildCrag, deep: buildDeep, demo: buildDemo };
// ?scene=sketch&name=NAME: walk round a level drawn in /editor.html (not one of the scenes N steps through).
const SKETCH = async (world, game) => (await import('./level/sketch.js')).loadSketch(world, game);

const STEP = 1 / 60;
const LOOK = 0.0023;

class Game {
  constructor() {
    this.mode = 'walk'; // 'walk' = move through the world, 'edit' = edit the text
    this.glyphs = new Set();
    this.flags = new Set(); // things that have happened or been heard; dialogue scripts test and set these
    this.water = [];
    this.quote = null; // what erasing / indenting the selection would cost right now
    this.msg = '';
    this.msgT = 0;
    this.keys = new Set();
    this.acc = 0;
    this.last = 0;
    this.time = 0;
    this.use = null; // what F does here, if anything: a scene sets it
    this.shake = 0; // how hard everything is shaking: dies away by itself
    this.onDeath = null; // a scene's own idea of what happens when you die, after the usual
    this.drawn = []; // (screen, dt) functions a scene has to draw over the view
    this.recording = null; // being filmed (src/record/): time only moves when the camera says so
    this.onLeave = null; // (query) => instead of going to another place, if something else wants to know
    this.refuse = null; // (glyph) => why it can't be written here, if it can't
    this.swim = null; // (position) => the height of the water's surface there, or null: under it you swim (player/Player.js)
    this.wave = null; // the sea coming up over the view, between one place and another (level/voyage.js)
    this.menu = null; // something put up over the view that has the keyboard and the mouse: the ship's chart (page/ChartScreen.js)
    this.usable = null; // () => does F do something here just now (so that nothing else takes it)
  }

  async init() {
    await RAPIER.init();
    this.canvas = document.getElementById('screen');
    this.screen = new AsciiScreen(this.canvas, COLS, ROWS);
    holdOver(this.screen); // (the last scene's last look, if it went quietly, until this one is ready)
    this.world = new World(RAPIER);
    this.world.game = this;
    this.world.physics.timestep = STEP;
    this.camera = new THREE.PerspectiveCamera(FOV_Y, COLS / (2 * VIEW_ROWS), 0.1, 900);
    this.view = new AsciiView(this.screen, this.world, this.camera, { cols: COLS, rows: VIEW_ROWS, ssx: SSX, ssy: SSY });
    // look-and-feel options being compared; remembered between visits
    const saved = (key) => { try { return localStorage.getItem(key); } catch { return null; } };
    if (GROUND_MODES.includes(saved('ascizard.ground'))) this.view.ground = saved('ascizard.ground');
    // shadows always start off: tried outdoors and set aside, kept behind H for later (dungeons?). In daylight
    // the levels turn off the hatching on the sides away from the sun too (inkLight).
    this.spells = new Spells(this);
    this.editor = new Editor(this);
    this.dialogue = new Dialogue(this);
    this.fx = new Fx(this);
    this.combat = new Combat(this);
    this.fire = new Fire(this);
    const scene = new URLSearchParams(location.search).get('scene');
    this.scene = SCENES[scene] || scene === 'sketch' ? scene : 'escape';
    const info = (await (SCENES[this.scene] ?? SKETCH)(this.world, this)) ?? {}; // (some have models to fetch first)
    this.start = info.start ?? { x: 0, y: 0, z: 0 };
    this.player = new Player(this.world, this.camera, this.start, info.yaw ?? 0);
    this.player.look(0, info.pitch ?? 0);
    // the foo economy and the cave button, everywhere; in the prison's cell (info.home), the opening with its shop
    this.home = Home.wanted() ? new Home(this, info.home ?? null) : null;
    this.bind();
    arrive(this);
    this.say(info.intro ?? 'You know two spells of un-writing: erase and indent. Find glyphs to write with.', 9);
    requestAnimationFrame((t) => this.frame(t));
    const film = new URLSearchParams(location.search).get('record');
    if (film) import('./record/director.js').then((m) => m.record(this, film));
  }

  say(msg, seconds = 5) {
    this.said = (this.said ?? 0) + 1;
    this.msg = msg;
    // something too long for the line is shown a line's worth at a time
    this.msgPages = wrap(msg, COLS - 5);
    this.msgT = this.msgFor = Math.max(seconds, this.msgPages.length > 1 ? this.msgPages.length * 4.5 : 0);
  }

  learn(glyph) {
    this.glyphs.add(glyph);
    remember(glyph);
    this.say(`You learn the glyph ${glyph} (${GLYPHS[glyph].name}). Press E, then type it onto the world.`, 9);
  }

  onHit() {
    this.combat.hurtPlayer(3, 'An arrow finds you!');
  }

  /** How pale the selection is drawn: 0 = erasing it is free, 1 = it would take all the magic there is (or more). */
  selectionTone() {
    const cost = this.quote?.erase ?? 0;
    if (cost < 0.005) return 0;
    return Math.min(1, cost / Math.max(this.combat.magic, 0.01));
  }

  nextScene() {
    const names = Object.keys(SCENES);
    location.search = `?scene=${names[(names.indexOf(this.scene) + 1) % names.length]}`;
  }

  setMode(mode) {
    if (mode === this.mode) return;
    if (mode === 'walk' && this.home?.rooted) return; // no legs yet
    this.mode = mode;
    this.keys.clear();
    this.editor.dragging = false;
    if (mode === 'edit') {
      if (document.pointerLockElement) document.exitPointerLock();
    } else {
      this.spells.commit(); // the view is about to move; the world has to catch up first
      this.dialogue.send(); // and anything half-typed gets said
      this.editor.anchor = null;
      this.lockPointer();
    }
  }

  /** G: step through the ground styles. H: shading (cast shadows, and hatching on the sides away from the sun) on / off. */
  cycleGround() {
    const v = this.view;
    v.ground = GROUND_MODES[(GROUND_MODES.indexOf(v.ground) + 1) % GROUND_MODES.length];
    try { localStorage.setItem('ascizard.ground', v.ground); } catch { /* private mode */ }
    this.say(`Ground: ${v.ground}.`, 2.5);
  }

  toggleShadows() {
    const v = this.view;
    v.shadows = v.toned = !v.shadows;
    v._shadowAge = 0;
    this.say(`Shading ${v.shadows ? 'on' : 'off'}.`, 2.5);
  }

  lockPointer() {
    try {
      const p = this.canvas.requestPointerLock();
      if (p && p.catch) p.catch(() => {});
    } catch {
      /* the browser wants a click first; arrow keys still turn the view */
    }
  }

  bind() {
    const { canvas } = this;
    window.addEventListener('keydown', (e) => {
      if (e.metaKey || e.ctrlKey) return;
      if (this.menu) { if (this.menu.key(e)) e.preventDefault(); return; }
      if (this.mode === 'cave') return; // looking at the cave: it has the keyboard (see page/Home.js)
      if (this.mode === 'edit') {
        if (this.editor.key(e)) e.preventDefault();
        return;
      }
      if (e.code === 'KeyE' || e.code === 'KeyI') {
        this.setMode('edit');
        e.preventDefault();
        return;
      }
      if ((e.code === 'KeyF' || e.code === 'Enter') && !e.repeat) this.use?.();
      if (e.code === 'KeyG') this.cycleGround();
      if (e.code === 'KeyH') this.toggleShadows();
      if (e.code === 'KeyN') this.nextScene();
      if (e.code === 'KeyC') {
        this.player.sneaking = !this.player.sneaking;
        this.say(this.player.sneaking ? 'You crouch, and go quietly.' : 'You stand up.', 2);
      }
      this.keys.add(e.code);
      if (e.code === 'Space' || e.code === 'Tab' || e.code.startsWith('Arrow')) e.preventDefault();
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
    window.addEventListener('blur', () => this.keys.clear());

    canvas.addEventListener('mousedown', (e) => {
      if (this.menu) { this.menu.mouse(this.screen.cellAt(e.clientX, e.clientY), true); e.preventDefault(); return; }
      if (this.mode === 'walk') this.lockPointer();
      else this.editor.mouseDown(this.screen.cellAt(e.clientX, e.clientY));
      e.preventDefault();
      canvas.focus();
    });
    window.addEventListener('mousemove', (e) => {
      if (this.menu) { this.menu.mouse(this.screen.cellAt(e.clientX, e.clientY), false); return; }
      if (this.mode === 'walk') {
        if (document.pointerLockElement === canvas) this.player.look(-e.movementX * LOOK, -e.movementY * LOOK);
      } else {
        this.editor.mouseMove(this.screen.cellAt(e.clientX, e.clientY));
      }
    });
    window.addEventListener('mouseup', () => this.editor.mouseUp());
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  input() {
    if (this.mode !== 'walk' || this.menu) return { forward: 0, strafe: 0, jump: false, sprint: false };
    const k = this.keys;
    return {
      forward: (k.has('KeyW') ? 1 : 0) - (k.has('KeyS') ? 1 : 0),
      strafe: (k.has('KeyD') ? 1 : 0) - (k.has('KeyA') ? 1 : 0),
      jump: k.has('Space'),
      sprint: k.has('ShiftLeft') || k.has('ShiftRight'),
    };
  }

  frame(now) {
    const dt = Math.min(0.1, (now - this.last) / 1000 || 0);
    this.last = now;
    if (!this.recording) this.advance(dt);
    requestAnimationFrame((t) => this.frame(t));
  }

  /**
   * How fast the world goes just now: 0 while something holds it still (a popup), and half speed while
   * writing with time slow (page/abilities.js). The words, the cave and looking about keep to real time.
   */
  get pace() {
    if (this.menu?.pauses) return 0;
    return this.mode === 'edit' && this.home?.has('slow') ? 0.5 : 1;
  }

  advance(realDt) {
    const dt = realDt * this.pace; // (the world's time, from here on)
    this.time += dt;
    this.msgT -= realDt;
    if (this.home?.advance(realDt)) return; // the cave is the whole screen while it is open
    if (this.mode === 'walk' && !this.menu) {
      const k = this.keys;
      const turn = (k.has('ArrowLeft') ? 1 : 0) - (k.has('ArrowRight') ? 1 : 0);
      const tilt = (k.has('ArrowUp') ? 1 : 0) - (k.has('ArrowDown') ? 1 : 0);
      if (turn || tilt) this.player.look(turn * 1.9 * realDt, tilt * 1.2 * realDt);
    }
    this.acc += dt;
    let steps = 0;
    while (this.acc >= STEP && steps < 6) {
      this.player.fixedUpdate(STEP, this.input());
      this.world.step(STEP);
      this.acc -= STEP;
      steps++;
    }
    if (steps === 6) this.acc = 0;
    this.combat.update(dt);
    this.fire.update(dt);
    this.fx.update(dt);
    this.world.sync();
    this.player.updateCamera();
    if (this.shake > 0.01) {
      this.shake *= Math.max(0, 1 - 3 * realDt);
      const k = this.shake * 0.05, t = this.time;
      this.camera.rotation.x += k * Math.sin(t * 47);
      this.camera.rotation.z += k * Math.sin(t * 39 + 1);
      this.camera.updateMatrixWorld();
    }
    this.view.render();
    // Edits still in their coyote time are drawn as plain text over the view;
    // once it runs out the world is changed and re-rendered to match.
    if (this.spells.update(realDt)) this.view.render();
    this.home?.overlay(); // the words that are always there
    this.spells.overlay(this.screen);
    this.fx.overlay(this.screen);
    this.combat.overlay(this.screen);
    if (this.combat.flash > 0) this.wince();
    this.price();
    this.dialogue.update(realDt);
    for (const draw of this.drawn) draw(this.screen, dt);
    this.dialogue.overlay(this.screen);
    this.menu?.overlay(this.screen, realDt);
    this.wave?.overlay(this.screen, realDt);
    this.drawHud();
    this.editor.overlay(this.screen, this.time);
    this.screen.draw();
  }

  /** Being hurt darkens the edges of the page for a moment. */
  wince() {
    const { shade } = this.screen;
    for (let r = 0; r < VIEW_ROWS; r++) {
      const edge = r < 2 || r >= VIEW_ROWS - 2 ? COLS : 4;
      shade.fill(1, r * COLS, r * COLS + edge);
      shade.fill(1, (r + 1) * COLS - edge, (r + 1) * COLS);
    }
  }

  /** Keep `quote` up to date while editing: on every change of selection, and a few times a second besides. */
  price() {
    if (this.mode !== 'edit') { this.quote = null; this._quoteKey = ''; return; }
    const rect = this.editor.rect;
    const key = `${rect.c0},${rect.r0},${rect.c1},${rect.r1}`;
    if (key === this._quoteKey && --this._quoteAge > 0) return;
    this._quoteKey = key;
    this._quoteAge = 6;
    this.quote = this.spells.quote(rect);
  }

  drawHud() {
    if (this.home?.hud()) return; // no HUD until there are legs
    const s = this.screen;
    const top = VIEW_ROWS;
    const { combat } = this;
    s.clearRows(top, ROWS - 1);
    s.write(0, top, '='.repeat(COLS), COLOR.SOFT);

    let x = 1;
    const put = (text, color = COLOR.INK) => { s.write(x, top + 1, text, color); x += text.length; };
    const bar = (v, max, n = 10) => {
      const k = Math.max(0, Math.min(n, Math.round((v / max) * n)));
      return `[${'='.repeat(k)}${'-'.repeat(n - k)}]`;
    };
    const slowed = this.mode === 'edit' && this.pace === 0.5;
    put(`[${this.mode === 'walk' && this.player.sneaking ? 'SNEAK' : slowed ? 'EDIT, SLOWED' : this.mode.toUpperCase()}] `, slowed ? COLOR.BAR : COLOR.INK);
    put(`HP ${bar(combat.hp, combat.maxHp)} ${String(Math.max(0, Math.ceil(combat.hp))).padStart(2)}`, COLOR.DANGER);
    put(`  MP ${bar(combat.magic, combat.maxMagic)} ${String(Math.floor(combat.magic)).padStart(2)}`, COLOR.WATER);
    put(`  glyphs: ${this.glyphs.size ? [...this.glyphs].join(' ') : '(none yet)'}`);
    const exposure = combat.exposure;
    if (exposure) put(`  ${exposure}`, exposure === 'hunted' ? COLOR.DANGER : exposure === 'noticed' ? COLOR.INK : COLOR.SOFT);
    const partner = this.dialogue.partnerName;
    if (partner) put(`  talking to: ${partner}`, COLOR.VOICE);
    if (this.mode === 'edit') {
      const q = this.quote;
      if (q && (q.erase > 0.005 || q.indent > 0.005)) {
        const show = (v) => (v < 0.05 ? '0' : v < 10 ? v.toFixed(1) : String(Math.round(v)));
        put('  erase ', COLOR.SOFT);
        put(show(q.erase), q.erase > combat.magic ? COLOR.DANGER : COLOR.INK);
        put(' | tab ', COLOR.SOFT);
        put(show(q.indent), q.indent > combat.magic ? COLOR.DANGER : COLOR.INK);
      }
      const { c, r } = this.editor.caret;
      const ent = this.world.get(this.view.owner[r * COLS + c]);
      if (ent && !ent.backdrop) {
        let what = ent.name;
        const cr = ent.creature;
        if (cr && !cr.dead) what += ` ${Math.max(1, Math.ceil(cr.hp))}/${cr.maxHp}`;
        if (ent.burn > 0) what += ', burning';
        else if (ent.oil > 0) what += ', oiled';
        put(`  ${what}`, COLOR.SOFT);
      }
    }
    if (this.msgT > 0) {
      const n = this.msgPages.length, page = Math.min(n - 1, Math.floor((1 - this.msgT / this.msgFor) * n));
      s.write(1, top + 2, `> ${this.msgPages[page]}`);
    }
    else {
      const help = this.mode === 'walk'
        ? 'WASD move (Shift run, C sneak) | mouse/arrows look | Space jump | E edit the text | N next scene'
        : 'drag to select | Del erase | Tab indent | write # water ~ oil ^ fire bolt @ stone | words+Enter speak | Esc walk';
      s.write(1, top + 2, help, COLOR.SOFT);
    }
  }

  /** Debug helper: run the simulation for a while without waiting for frames. */
  tick(seconds = STEP) {
    for (let t = 0; t < seconds - 1e-9; t += STEP) this.advance(STEP);
  }
}

const game = new Game();
window.game = game;
game.init().catch((err) => {
  console.error(err);
  const el = document.getElementById('fatal');
  el.style.display = 'flex';
  el.textContent = `ascizard could not start:\n\n${err.message}`;
});
