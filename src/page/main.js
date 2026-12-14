// Runs the page on its own, at /page.html, while the 3D game is still being
// built separately. /page.html?reset starts over.
import { COLS, ROWS } from '../config.js';
import { AsciiScreen } from '../ascii/AsciiScreen.js';
import { Page, SAVE_KEY } from './Page.js';

const canvas = document.getElementById('screen');
const screen = new AsciiScreen(canvas, COLS, ROWS);

let storage = null;
try { storage = window.localStorage; } catch { /* private mode: play without saving */ }
if (storage && new URLSearchParams(location.search).has('reset')) {
  storage.removeItem(SAVE_KEY);
  history.replaceState(null, '', location.pathname);
}

const page = new Page({
  storage,
  // the 3D game takes the stats the page has just saved (see stats.js)
  onWalk: () => { location.href = '/?from=page'; },
});
window.page = page;
window.screen_ = screen;

window.addEventListener('keydown', (e) => {
  if (e.metaKey || e.ctrlKey) return;
  if (page.key(e)) e.preventDefault();
});
canvas.addEventListener('mousedown', (e) => {
  page.mouseDown(screen.cellAt(e.clientX, e.clientY));
  e.preventDefault();
  canvas.focus();
});
window.addEventListener('mousemove', (e) => page.mouseMove(screen.cellAt(e.clientX, e.clientY)));
window.addEventListener('mouseup', () => page.mouseUp());
window.addEventListener('wheel', (e) => { page.wheel(e.deltaY); e.preventDefault(); }, { passive: false });
window.addEventListener('beforeunload', () => page.save());

let last = 0;
function step(dt) {
  page.update(dt);
  page.draw(screen);
  screen.draw();
}
function frame(now) {
  const dt = Math.min(0.1, (now - last) / 1000 || 0);
  last = now;
  step(dt);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

/** Debug helper: run the page for a while without waiting for frames. */
page.tick = (seconds) => {
  for (let t = 0; t < seconds - 1e-9; t += 1 / 60) page.update(1 / 60);
  page.draw(screen);
  screen.draw();
};
