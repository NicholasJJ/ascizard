// Abilities: what the wizard can do besides the two un-writing spells, each
// won from a bar source in the cave. No drawing and no browser APIs in here.
//
// An upgrade (the end of the prison escape gives the first) opens a sealed
// chamber in the cave (cave.js). In it is a source of bar: stuff like foo, that
// falls and pools as foo does, but drawn as `*`. Bar has to be dug a way to a
// sink: the hole down to the jar, or any of the stat cups. While bar from a
// source is reaching a sink, the wizard has that source's ability; and the sink
// counts each bar as one foo besides (into the jar, or into the cup's stat). So
// where each bar goes, and each pocket of foo, is both which abilities the
// wizard has and how strong they are.
//
// An ability is the wizard's for as long as its bar keeps arriving (as a stat
// follows its cup): dig its channel shut and it fades, as a cup's stat does.

/**
 * chamber: the cave cells it fills, sealed in bedrock until the upgrade is won.
 * pocket: open space in it, under the source, for the bar to pool in.
 * source: where the bar comes from; `every` is seconds between orbs.
 * dig: [x0, y0, x1, y1], the shortest way to a sink, erased (cave.js solve(), and boulders keep out of it);
 *   digs: more of it, if it turns; bridge: [x0, y0, x1, y1], dirt typed in across a pit on the way.
 * pit: [x0, x1, y0], a bottomless pit in its way (there whether the chamber is open or not).
 */
export const ABILITIES = [
  {
    id: 'slow',
    name: 'time slow',
    about: 'while you write (E), the world goes at half speed',
    won: 'getting out of the prison',
    chamber: { x0: 282, y0: 14, x1: 293, y1: 25 }, // (at the far end of the cave, past the recharge cup)
    pocket: { x0: 285, y0: 19, x1: 290, y1: 22 },
    source: { x: 287, y: 18, every: 1 },
    dig: [272, 22, 284, 22], // the way it is meant to go: along to the air over the recharge cup's ledge
  },
  {
    id: 'sharp',
    name: 'sharp delete',
    about: 'erasing costs a third less',
    won: "clearing old Grisk's cellar of rats (she sells it you, in the kobold town on the crag)",
    chamber: { x0: 306, y0: 2, x1: 319, y1: 12 }, // (up in the top corner, over the time slow's)
    pocket: { x0: 309, y0: 7, x1: 314, y1: 10 },
    source: { x: 311, y: 6, every: 1 },
    // the long way round: along over the time slow's chamber, across a pit, and down into the air over the recharge cup
    dig: [268, 10, 308, 10],
    digs: [[268, 11, 268, 19]],
    bridge: [296, 11, 301, 11],
    pit: [296, 301, 11],
  },
];

export const ABILITY = Object.fromEntries(ABILITIES.map((a) => [a.id, a]));

/** The flag that says an upgrade has been won (kept with the cave's save, in Home.js). */
export const wonFlag = (id) => `upgrade-${id}`;
