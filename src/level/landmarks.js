// What each island's buildings look like from far out at sea, where they are
// smaller than a cell and their own outlines would only be a muddle: little
// drawings, largest first, stepped down through as she draws away (see
// coast.js's farOff, and AsciiView's icons). A drawing is used until the real
// thing is a little bigger on screen than it, so each is drawn in about the
// proportions of what it stands for: a row is twice as tall as a column is wide.
export const LANDMARKS = {
  // the keep: a tall block with a beacon on its corner, the crane over the gangway west of it, the guardhouse east
  // the keep: a tall block with a beacon on its corner, the crane over the gangway west of it, the guardhouse east
  'the-standing-keep': [
    [
      '               _         ',
      '     n_n_n_n_n|^|        ',
      '  ._ |          |        ',
      '  | \\|    _     |        ',
      '  |  |   |n|    | ____   ',
      '__|__|___|_|____||__n|___',
    ],
    ['   n_n_n^n   ', ' |\\|  n  |__ ', '_|_|_____|n|_'],
    ['n_n^n ', '|_n_|n'],
    ['n^n'],
    ['n'],
  ],
  // the counting house: one long, low, flat-roofed block, its windows barred, scaffolding up its east end
  'the-counting-house': [
    ['  ____________________  _ ', ' | n  n  n $ n  n  n |/| ', '_|_||_||_||_||_||_||_|\\|_'],
    [' __________ _ ', '|_n_n$n_n_|/|_'],
    ['[_$_]/'],
    ['[$]'],
    ['n'],
  ],
  // the drowned temple: a great block of a building, the sea up its sides, a colonnade and a stair in front
  'the-drowned-temple': [
    [
      ' ______________________________ ',
      '|    _______________           |',
      '|     |  |  _  |  |            |',
      '|     |  | |=| |  |            |',
      '|~~~__|__|_|=|_|__|__~~~~~~~~~~|',
    ],
    [' _______________ ', '|  _________    |', '|~~|_|_=_|_|~~~~|'],
    [' _______ ', '|_|||___|'],
    ['[|||]'],
    ['n'],
  ],
  // the sunken shrine: a ring of standing stones out of the open sea, and inside it one great one, leaning
  'the-sunken-shrine': [
    // (wide: the ring is as deep as it is wide, so it looks big on screen long before its stones do)
    ['               ,/                         ', '  ||    |    i  //   |    ||    i    |   || '],
    ['        ,/               ', ' |  ||  i //  |  i || | '],
    ['n I/i n I n'],
    ['nI/in'],
    ['n'],
  ],
};

/** A castle with its towers (the one on the old ledge's skyline, and the quiet shore's headland). */
export const CASTLE = [
  ['           |>          ', '    _     _|_     _    ', '   /_\\   |___|   /_\\   ', ' __|_|___|   |___|_|__ ', ' |_|_|_|_|   |_|_|_|_| ', ' |       |___|       | ', ' |_______|/^\\|_______| '],
  ['     |>    ', ' A  _|_  A ', '[_]_| |_[_]', '|___|^|___|'],
  ['A_n_A', '|_^_|'],
  ['M'],
];

/** The quiet shore's lighthouse, and the keeper's cottage at its foot. */
export const LIGHTHOUSE = [
  ['   _   ', '  |#|  ', '  |_|  ', '  | |  ', '  |#| _', ' _|_|/_\\'],
  [' _ ', '|#|', '|_|', '|#|'],
  ['!', '|'],
  ['!'],
];
