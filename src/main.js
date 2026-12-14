import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import { COLS, ROWS, VIEW_ROWS, SSX, SSY, FOV_Y, COLOR } from './config.js';
import { AsciiScreen } from './ascii/AsciiScreen.js';
import { AsciiView, GROUND_MODES } from './ascii/AsciiView.js';
import { World } from './world/World.js';
import { Player } from './player/Player.js';
import { Editor } from './edit/Editor.js';
import { Spells, GLYPHS } from './spells.js';
import { Dialogue } from './dialogue/Dialogue.js';
import { buildDemo } from './level/demo.js';
import { buildVillage } from './level/village.js';

// ?scene=demo for the spell sandbox; the village is the visual test scene
const SCENES = { village: buildVillage, demo: buildDemo };

const STEP = 1 / 60;
const LOOK = 0.0023;

class Game {
  constructor() {
    this.mode = 'walk'; // 'walk' = move through the world, 'edit' = edit the text
    this.glyphs = new Set();
    this.flags = new Set(); // things that have happened or been heard; dialogue scripts test and set these
    this.water = [];
    this.wounds = 0;
    this.msg = '';
    this.msgT = 0;
    this.keys = new Set();
    this.acc = 0;
    this.last = 0;
    this.time = 0;
  }

  async init() {
    await RAPIER.init();
    this.canvas = document.getElementById('screen');
    this.screen = new AsciiScreen(this.canvas, COLS, ROWS);
    this.world = new World(RAPIER);
    this.world.game = this;
    this.world.physics.timestep = STEP;
    this.camera = new THREE.PerspectiveCamera(FOV_Y, COLS / (2 * VIEW_ROWS), 0.1, 900);
    this.view = new AsciiView(this.screen, this.world, this.camera, { cols: COLS, rows: VIEW_ROWS, ssx: SSX, ssy: SSY });
    // look-and-feel options being compared; remembered between visits
    const saved = (key) => { try { return localStorage.getItem(key); } catch { return null; } };
    if (GROUND_MODES.includes(saved('ascizard.ground'))) this.view.ground = saved('ascizard.ground');
    // shadows always start off: tried outdoors and set aside, kept behind H for later (dungeons?)
    this.spells = new Spells(this);
    this.editor = new Editor(this);
    this.dialogue = new Dialogue(this);
    const scene = new URLSearchParams(location.search).get('scene');
    const info = (SCENES[scene] ?? buildVillage)(this.world, this) ?? {};
    this.player = new Player(this.world, this.camera, info.start, info.yaw ?? 0);
    this.bind();
    this.say(info.intro ?? 'You know two spells of un-writing: erase and indent. Find glyphs to write with.', 9);
    requestAnimationFrame((t) => this.frame(t));
  }

  say(msg, seconds = 5) {
    this.msg = msg;
    this.msgT = seconds;
  }

  learn(glyph) {
    this.glyphs.add(glyph);
    this.say(`You learn the glyph ${glyph} (${GLYPHS[glyph].name}). Press E, then type it onto the world.`, 9);
  }

  onHit() {
    this.wounds++;
    this.say('An arrow finds you!', 3);
  }

  setMode(mode) {
    if (mode === this.mode) return;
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

  /** G: step through the ground styles. H: sun shadows on / off. */
  cycleGround() {
    const v = this.view;
    v.ground = GROUND_MODES[(GROUND_MODES.indexOf(v.ground) + 1) % GROUND_MODES.length];
    try { localStorage.setItem('ascizard.ground', v.ground); } catch { /* private mode */ }
    this.say(`Ground: ${v.ground}.`, 2.5);
  }

  toggleShadows() {
    const v = this.view;
    v.shadows = !v.shadows;
    v._shadowAge = 0;
    this.say(`Shadows ${v.shadows ? 'on' : 'off'}.`, 2.5);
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
      if (this.mode === 'edit') {
        if (this.editor.key(e)) e.preventDefault();
        return;
      }
      if (e.code === 'KeyE' || e.code === 'KeyI') {
        this.setMode('edit');
        e.preventDefault();
        return;
      }
      if (e.code === 'KeyG') this.cycleGround();
      if (e.code === 'KeyH') this.toggleShadows();
      this.keys.add(e.code);
      if (e.code === 'Space' || e.code === 'Tab' || e.code.startsWith('Arrow')) e.preventDefault();
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
    window.addEventListener('blur', () => this.keys.clear());

    canvas.addEventListener('mousedown', (e) => {
      if (this.mode === 'walk') this.lockPointer();
      else this.editor.mouseDown(this.screen.cellAt(e.clientX, e.clientY));
      e.preventDefault();
      canvas.focus();
    });
    window.addEventListener('mousemove', (e) => {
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
    if (this.mode !== 'walk') return { forward: 0, strafe: 0, jump: false, sprint: false };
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
    this.advance(dt);
    requestAnimationFrame((t) => this.frame(t));
  }

  advance(dt) {
    this.time += dt;
    this.msgT -= dt;
    if (this.mode === 'walk') {
      const k = this.keys;
      const turn = (k.has('ArrowLeft') ? 1 : 0) - (k.has('ArrowRight') ? 1 : 0);
      const tilt = (k.has('ArrowUp') ? 1 : 0) - (k.has('ArrowDown') ? 1 : 0);
      if (turn || tilt) this.player.look(turn * 1.9 * dt, tilt * 1.2 * dt);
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
    this.world.sync();
    this.player.updateCamera();
    this.view.render();
    // Edits still in their coyote time are drawn as plain text over the view;
    // once it runs out the world is changed and re-rendered to match.
    if (this.spells.update(dt)) this.view.render();
    this.spells.overlay(this.screen);
    this.dialogue.update(dt);
    this.dialogue.overlay(this.screen);
    this.drawHud();
    this.editor.overlay(this.screen, this.time);
    this.screen.draw();
  }

  drawHud() {
    const s = this.screen;
    const top = VIEW_ROWS;
    s.clearRows(top, ROWS - 1);
    s.write(0, top, '='.repeat(COLS), COLOR.SOFT);

    const glyphs = this.glyphs.size ? [...this.glyphs].join(' ') : '(none yet)';
    let status = ` [${this.mode.toUpperCase()}]  glyphs: ${glyphs}   wounds: ${this.wounds}   ground: ${this.view.ground}   shadows: ${this.view.shadows ? 'on' : 'off'}`;
    const partner = this.dialogue.partnerName;
    if (partner) status += `   talking to: ${partner}`;
    if (this.mode === 'edit') {
      const { c, r } = this.editor.caret;
      const ent = this.world.get(this.view.owner[r * COLS + c]);
      if (ent) {
        const e = this.view.extents().get(ent.id);
        status += `   under caret: ${ent.name}${e ? ` (${e.lines} line${e.lines === 1 ? '' : 's'} tall)` : ''}`;
      }
    }
    s.write(0, top + 1, status.slice(0, COLS));
    if (this.msgT > 0) s.write(1, top + 2, `> ${this.msg}`.slice(0, COLS - 2));
    else {
      const help = this.mode === 'walk'
        ? 'WASD move (Shift run) | mouse/arrows look | Space jump | E edit the text | G ground style | H shadows'
        : 'click, then: type words + Enter to speak | Del erase | Tab / Shift+Tab indent | type a glyph | Esc walk';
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
