// The sketch editors' page: /editor.html while the dev server is running.
// Three editors share it, one at a time, chosen by the address: #level (in 3D:
// Blockout.js), #board or #map (grids of characters: Sketch.js). See sketches/README.md for what becomes of what they save.
import { Sketch } from './Sketch.js';
import { level } from './level.js';
import { board } from './board.js';
import { map } from './map.js';
import { h, dialog } from './ui.js';

// (the cave boards and the maps are the designer's own sketches: on the website there is only the level editor)
const MODES = import.meta.env.DEV ? [level, board, map] : [level];
const $ = (id) => document.getElementById(id);
const shell = {
  canvas: $('plan'), space: $('space'), views: $('views'), left: $('left'), right: $('right'), status: $('status'), help: $('help'),
  title(s) {
    if (s !== active) return;
    $('name').textContent = s.name || '(not saved yet)';
    $('state').textContent = s.dirty ? 'unsaved changes' : '';
    document.title = `${s.dirty ? '* ' : ''}${s.name || `a ${s.mode.one}`} - ascizard ${MODES.length > 1 ? 'sketches' : 'level editor'}`;
  },
};
const made = {}; // each editor is made the first time it is looked at
let active = null;

function show() {
  const mode = MODES.find((m) => `#${m.id}` === location.hash) ?? level;
  if (active?.mode === mode) return;
  active?.commit();
  active = made[mode.id] ??= new (mode.editor ?? Sketch)(mode, shell);
  shell.space.hidden = !active.stage; // the picture the 3D editor draws under its marks
  shell.views.replaceChildren();
  active.stale = true;
  $('tabs').replaceChildren(...MODES.map((m) => h('a', { href: `#${m.id}`, class: m === mode && 'on' }, MODES.length > 1 ? m.one : `ascizard: ${m.one} editor`)));
  const button = (label, run, title) => h('button', { onclick: run, title }, label);
  $('actions').replaceChildren(
    button('new', () => active.new()), ...(mode.seeds ?? []).map(([label, make]) => button(label, () => active.new(make))),
    button('open...', () => active.open()), button('save', () => active.save()),
    button('save as...', () => active.save(true)), button('duplicate', () => active.duplicate()),
    button('copy as text', () => active.copyText(), 'The whole of it as one line of text, to send to somebody'), button('paste as text', () => active.pasteText(), 'Open one that somebody sent you'),
    mode === level && button('?', help, 'How it all works'),
    h('a', { href: './', class: 'dim', style: 'align-self:center; margin-left:6px' }, 'the game'),
  );
  active.panels();
}

/** How the level editor works, in a page. */
function help() {
  const part = (title, ...lines) => [h('h3', {}, title), ...lines.map((l) => h('p', {}, l))];
  return dialog((close) => [
    ...part('What this is', 'A level for ascizard, blocked out: its ground, its walls, what stands in it, and who is waiting. "walk it" (on the right) saves it and opens it in the game, in another tab, to play through.'),
    ...part('An island', '"new island" starts one: land with a jetty, and your ship at the end of it. "shape the land" (L) raises, lowers, smooths and levels the ground under the brush; below the water line it is sea bed. "plant and pave" (G) paints woods and paths on it.',
      'The ship (a thing: S) lies where it is put, its line pointing the way her bow goes. She comes in against whatever is beside her - a jetty, a quay, a rock - and puts her plank down on it. The dashed line is her way in, and wants deep water all along it.'),
    ...part('What is built', '"block" (B) drags out masonry, wood, iron, dirt, webs and water: all of it can be cut, burnt or shoved by the wizard\'s spells, and falls if what holds it up is cut away. Solid rock can\'t be touched.',
      'A room is a "space" (R). In a level with no land, everything starts as solid rock and spaces are dug out of it. On an island with land, a space is dug out of a block of solid rock: drag one out in the open and it is given walls; cut a way in with "doorway" (D). Sink the rock into the ground for a cellar.'),
    ...part('Who is there', '"thing" (T): the player\'s start, the prize they have come for, kobolds, rats, spiders, barrels of oil, watchtowers. A patrol path (P) that starts beside a guard is walked by it. Notes (N) are for whoever builds the level properly later.',
      'Under "this level": the glyphs the wizard has when the level is tried by itself, and what happens when the prize is taken.'),
    ...part('Keeping it, and sending it', import.meta.env.DEV ? '"save" writes a file in sketches/levels/.' : '"save" keeps it in this browser, and nowhere else.',
      '"copy as text" puts the whole level on the clipboard as one long line; "paste as text" opens one. That is how a level gets from one person to another. "download" in the same box gives a file instead.'),
    ...part('Getting about', 'Right-drag looks round (with WASD and QE to fly); Space-drag or the middle button slides; the wheel zooms. 1 to 5 change the view: 3D, plan, two sections, or all four. F frames what is selected, 0 everything. Cmd-Z undoes.'),
    h('div', { class: 'row' }, h('button', { onclick: () => close() }, 'right')),
  ]);
}

// ---- input ------------------------------------------------------------------------------

const typing = () => /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName ?? '') && document.activeElement.type !== 'range' && document.activeElement.type !== 'checkbox';
const busy = () => !!document.querySelector('.shade');

window.addEventListener('keydown', (e) => {
  if (busy()) return;
  if (typing()) {
    if (e.key === 'Escape') document.activeElement.blur();
    else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') { document.activeElement.blur(); active.save(e.shiftKey); e.preventDefault(); }
    return;
  }
  if (e.key === '?' && active.mode === level) { help(); e.preventDefault(); return; }
  if (e.key === ' ') { active.panning = true; shell.canvas.style.cursor = 'grab'; e.preventDefault(); return; }
  if (active.key(e)) e.preventDefault();
});
window.addEventListener('keyup', (e) => { active.keyUp?.(e); if (e.key === ' ') { active.panning = false; shell.canvas.style.cursor = ''; } });

const { canvas } = shell;
canvas.addEventListener('mousedown', (e) => {
  if (typing()) document.activeElement.blur(); // what was being typed is finished
  active.mouseDown(e);
  e.preventDefault();
});
window.addEventListener('mousemove', (e) => { if (e.target === canvas || active.drag) active.mouseMove(e); });
window.addEventListener('mouseup', (e) => active.mouseUp(e));
canvas.addEventListener('dblclick', () => active.doubleClick());
canvas.addEventListener('mouseleave', () => { if (!active.drag) { active.hover = null; active.stale = true; active.status(); } });
canvas.addEventListener('contextmenu', (e) => e.preventDefault());
canvas.addEventListener('wheel', (e) => { active.wheel(e); e.preventDefault(); }, { passive: false });
window.addEventListener('hashchange', show);
window.addEventListener('beforeunload', (e) => {
  active.commit();
  // (a copy of each is kept in the browser, but a file you thought you had saved is worth a warning)
  if (Object.values(made).some((s) => s.worthKeeping)) e.preventDefault();
});

let last = 0;
function frame(now) {
  active.frame(Math.min(0.1, (now - last) / 1000 || 0));
  last = now;
  requestAnimationFrame(frame);
}
// (somebody who has never had a level on this desk, on the website: tell them how it works before anything else)
let fresh = false;
try { fresh = !import.meta.env.DEV && localStorage.getItem(level.keepKey) === null; } catch { /* private mode */ }
show();
requestAnimationFrame(frame);
if (fresh) help();
// /editor.html?open=NAME#level (or #board, #map) opens that one
const named = new URLSearchParams(location.search).get('open');
if (named) active.openNamed(named);
// The dev server reloads its pages whenever the game's code changes. Not this
// one: someone may be half-way through a sentence, or want to undo something.
// (Throwing here is the only way Vite leaves to say no.)
import.meta.hot?.on('vite:beforeFullReload', () => { throw new Error('(the sketch editor stays as it is: reload it by hand for new code)'); });

// for poking at from the console
window.editor = { get active() { return active; } };
