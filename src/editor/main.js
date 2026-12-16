// The sketch editors' page: /editor.html while the dev server is running.
// Three editors share it, one at a time, chosen by the address: #level (in 3D:
// Blockout.js), #board or #map (grids of characters: Sketch.js). See sketches/README.md for what becomes of what they save.
import { Sketch } from './Sketch.js';
import { level } from './level.js';
import { board } from './board.js';
import { map } from './map.js';
import { h } from './ui.js';

const MODES = [level, board, map];
const $ = (id) => document.getElementById(id);
const shell = {
  canvas: $('plan'), space: $('space'), views: $('views'), left: $('left'), right: $('right'), status: $('status'), help: $('help'),
  title(s) {
    if (s !== active) return;
    $('name').textContent = s.name || '(not saved yet)';
    $('state').textContent = s.dirty ? 'unsaved changes' : '';
    document.title = `${s.dirty ? '* ' : ''}${s.name || `a ${s.mode.one}`} - ascizard sketches`;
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
  $('tabs').replaceChildren(...MODES.map((m) => h('a', { href: `#${m.id}`, class: m === mode && 'on' }, m.one)));
  const button = (label, run) => h('button', { onclick: run }, label);
  $('actions').replaceChildren(
    button('new', () => active.new()), button('open...', () => active.open()), button('save', () => active.save()),
    button('save as...', () => active.save(true)), button('duplicate', () => active.duplicate()),
    ...(mode.seeds ?? []).map(([label, make]) => button(label, () => active.new(make))),
  );
  active.panels();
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
show();
requestAnimationFrame(frame);
// /editor.html?open=NAME#level (or #board, #map) opens that one
const named = new URLSearchParams(location.search).get('open');
if (named) active.openNamed(named);
// The dev server reloads its pages whenever the game's code changes. Not this
// one: someone may be half-way through a sentence, or want to undo something.
// (Throwing here is the only way Vite leaves to say no.)
import.meta.hot?.on('vite:beforeFullReload', () => { throw new Error('(the sketch editor stays as it is: reload it by hand for new code)'); });

// for poking at from the console
window.editor = { get active() { return active; } };
