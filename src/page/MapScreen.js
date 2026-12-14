// The peddler's map, full screen: the whole country from above, drawn from the
// same numbers the land itself is built from (level/overworld.js), with a mark
// where the wizard is standing and an X on the island where the treasure is.
import { COLS, ROWS, COLOR } from '../config.js';
import { height, PLACES, VALLEY, WATER, MOUTH_X, SEA_R, LAKE_R, FOREST_R } from '../level/overworld.js';

const TOP = 3, MAP_ROWS = ROWS - 6; // rows of the screen the land is drawn on
const X0 = -700, PER_COL = 1400 / COLS; // metres: the west edge, and one column
const PER_ROW = PER_COL * 2; // a character is twice as tall as it is wide
const Z0 = -700; // the north edge
const BACK = '[ back ]';
const far = (x, z, p) => Math.hypot(x - p.x, z - p.z);

export class MapScreen {
  constructor() {
    this.land = null; // drawn once: [code, colour] per cell
  }

  /** Which cell of the map a place in the world is in. */
  cell(x, z) {
    return { c: Math.floor((x - X0) / PER_COL), r: TOP + Math.floor((z - Z0) / PER_ROW) };
  }

  _survey() {
    const land = [];
    for (let r = 0; r < MAP_ROWS; r++) {
      for (let c = 0; c < COLS; c++) {
        const x = X0 + (c + 0.5) * PER_COL, z = Z0 + (r + 0.5) * PER_ROW;
        const h = height(x, z), up = h - VALLEY;
        let ch = ' ', color = COLOR.FAINT;
        const wet = (far(x, z, PLACES.lair) < SEA_R && h < WATER) || far(x, z, PLACES.lake) < LAKE_R * 0.93;
        if (wet) { ch = '~'; color = COLOR.WATER; }
        else if (up > 190) { ch = 'A'; color = COLOR.SOFT; }
        else if (up > 95) { ch = '^'; color = COLOR.SOFT; }
        else if (up > 45) { ch = 'n'; color = COLOR.DIM; }
        else if (Math.hypot((x - PLACES.forest.x) / 1.2, z - PLACES.forest.z) < FOREST_R * 0.9) { ch = (c + r) % 2 ? 't' : ' '; color = COLOR.DIM; }
        else if ((c * 7 + r * 13) % 11 === 0) ch = '.';
        land.push([ch.charCodeAt(0), color]);
      }
    }
    return land;
  }

  /** @returns 'back' if the click was on the way out */
  mouseDown(cell) {
    return cell.r === ROWS - 1 && cell.c >= COLS - BACK.length - 1 ? 'back' : null;
  }

  /**
   * @param at    { x, z }: where the wizard is
   * @param flags the game's flags: the dragon is only marked once it has been seen
   */
  draw(screen, at, time, flags) {
    this.land ??= this._survey();
    screen.clearRows(0, ROWS - 1);
    screen.inv.fill(0);
    screen.invTone = 0;
    screen.invBox = null;
    for (let i = 0; i < this.land.length; i++) {
      screen.chars[TOP * COLS + i] = this.land[i][0];
      screen.fg[TOP * COLS + i] = this.land[i][1];
    }
    /** A mark at a place, with a label beside it (to the left with side = -1). */
    const mark = (p, sign, label, color = COLOR.INK, side = 1) => {
      const { c, r } = this.cell(p.x, p.z);
      screen.write(c, r, sign, color);
      if (label) screen.write(side > 0 ? c + sign.length + 1 : c - label.length - 1, r, label, color);
      return { c, r };
    };
    screen.write(2, 1, 'THE PEDDLER\'S MAP', COLOR.INK);
    screen.write(22, 1, '"All of it is on the island. Mind what sits on it."', COLOR.VOICE);
    mark(PLACES.village, 'n', 'the village');
    mark(PLACES.castle, 'M', 'the castle', COLOR.INK, -1);
    mark({ x: PLACES.lake.x - 40, z: PLACES.lake.z }, '', 'the lake', COLOR.WATER);
    mark(PLACES.forest, '', 'the forest', COLOR.SOFT);
    mark({ x: MOUTH_X, z: 0 }, 'O', "the Don's dungeon", COLOR.INK);
    mark(PLACES.lair, 'X', 'dig here', COLOR.DANGER);
    if (flags.has('saw-dragon')) mark({ x: PLACES.lair.x, z: PLACES.lair.z - PER_ROW }, 'w', 'the dragon', COLOR.DANGER);

    // you are here: blinking, so it can be found
    const you = this.cell(at.x, at.z);
    if (you.c >= 0 && you.c < COLS && you.r >= TOP && you.r < TOP + MAP_ROWS) {
      screen.write(you.c, you.r, '@', COLOR.INK);
      if (time % 0.9 < 0.5) screen.inv[you.r * COLS + you.c] = 1;
      screen.write(you.c - 8, you.r, 'you  ->', COLOR.INK);
    }
    screen.write(2, ROWS - 1, 'north is up  |  @ you  |  X the treasure  |  Esc or M to put it away', COLOR.SOFT);
    screen.write(COLS - BACK.length - 1, ROWS - 1, BACK, COLOR.INK);
  }
}
