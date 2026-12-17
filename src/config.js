// The text grid is a fixed size (like a terminal) so that "one text line" always
// means the same angular size in the world, whatever the window size.
export const COLS = 110;
export const ROWS = 40;
export const HUD_ROWS = 3;
export const VIEW_ROWS = ROWS - HUD_ROWS;

// Each text cell is rendered as SSX x SSY sub-pixels in the id/normal/depth buffer.
// Cells are twice as tall as wide, so SSY = 2 * SSX keeps the sub-pixels square.
export const SSX = 4;
export const SSY = 8;

export const FOV_Y = 60;

export const PALETTE = {
  paper: '#f4f1e8',
  shade: '#d9d4c5', // paper in shadow
  ink: '#1c1b18',
  // fg palette indices used by entities / hud
  fg: ['#1c1b18', '#2a6fb0', '#b03a2a', '#a8a394', '#6b675c', '#cdc8b9', '#8a4b22', '#d9641a', '#6a4c93', '#c07a10', '#1d4467', '#86aecb', '#3f8a63', '#d0607f', '#8f8a4a', '#c39a1e', '#7a3fb5'],
};
export const COLOR = { INK: 0, WATER: 1, DANGER: 2, DIM: 3, SOFT: 4, FAINT: 5, VOICE: 6, FIRE: 7, OIL: 8, SUN: 9, DEEP: 10, SHALLOW: 11, GLOW: 12, BLOSSOM: 13, GRASS: 14, GUST: 15, BAR: 16 }; // FAINT: contour lines; VOICE: what other people say; FIRE: flames and burning things; OIL: oil and oiled things; SUN: the sun, its rays and its glitter; DEEP, SHALLOW: the sea; GLOW: what shines where nothing should (the sunken shrine); BLOSSOM, GRASS, GUST: cherry blossom, and grass in and out of the wind (level/bloom.js); BAR: bar, in the cave (page/abilities.js)
