// The wizard's house: where the game begins. One room, seen from where the
// wizard stands rooted, facing its north wall square on: a jar under a hole in
// the ceiling that foo drips from, and a door with someone on the other side.
//
// It is all real 3D from the start. It only looks like a flat drawing because
// the view doesn't move until the wizard has legs. What happens here (the foo,
// the shop, the cave button) is run by page/Home.js.
import { FLAG } from '../world/World.js';
import { boxPoints, gablePoints, rockPoints, mulberry32 } from '../world/shapes.js';
import { human } from './models.js';

const HX = 3.4; // half the room's width, inside the walls
const NORTH = -3.2, SOUTH = 2; // inside faces of the north and south walls (the wizard stands at z = 0)
const WALL_H = 3.8, THICK = 0.25; // tall enough that the ceiling is out of sight from where the wizard starts
const DOOR_X = 1.35, DOOR_W = 1.1, DOOR_H = 2.15;
const JAR_X = -1.3;
const STONE = { toughness: 25, flammable: 0, density: 2.4 };
const WOOD = { toughness: 8, flammable: 1, density: 0.6 };

export function buildHouse(world, game) {
  const rng = mulberry32(7);
  world.addConvex({
    name: 'the ground',
    pieces: [boxPoints(400, 1, 400, 0, -0.5, 0)],
    cuboid: [200, 0.5, 200, 0, -0.5, 0],
    sliceable: false,
    backdrop: true,
    flags: FLAG.NO_DEPTH | FLAG.DOTS,
  });

  // the walls, each its own thing so that one can be cut without the others noticing
  const wall = (name, x0, x1, y0, y1, z0, z1) => world.addConvex({
    name, pieces: [boxPoints(x1 - x0, y1 - y0, z1 - z0, (x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2)], ...STONE,
  });
  const W = HX + THICK;
  // the north wall, around the doorway
  wall('the north wall', -W, DOOR_X - DOOR_W / 2, 0, WALL_H, NORTH - THICK, NORTH);
  wall('the north wall', DOOR_X + DOOR_W / 2, W, 0, WALL_H, NORTH - THICK, NORTH);
  wall('the lintel', DOOR_X - DOOR_W / 2, DOOR_X + DOOR_W / 2, DOOR_H, WALL_H, NORTH - THICK, NORTH);
  wall('the south wall', -W, W, 0, WALL_H, SOUTH, SOUTH + THICK);
  wall('the west wall', -W, -HX, 0, WALL_H, NORTH, SOUTH);
  wall('the east wall', HX, W, 0, WALL_H, NORTH, SOUTH);
  const midZ = (NORTH + SOUTH) / 2, depth = SOUTH - NORTH + 2 * THICK;
  world.addConvex({
    name: 'the roof',
    position: [0, 0, midZ],
    pieces: [gablePoints(2 * W, depth, 1.7, WALL_H)],
    ...WOOD,
  });

  // the door, shut until the wizard can walk through it, with a slot to talk and trade through
  const door = world.addConvex({
    name: 'the door',
    pieces: [
      boxPoints(DOOR_W, DOOR_H, 0.08, DOOR_X, DOOR_H / 2, NORTH - 0.06),
      boxPoints(0.5, 0.09, 0.04, DOOR_X, 1.25, NORTH), // the slot
      boxPoints(0.07, 0.07, 0.07, DOOR_X + DOOR_W / 2 - 0.15, 1.0, NORTH + 0.02), // the handle
    ],
    sliceable: false,
    backdrop: true,
  });
  // ...and the peddler, standing outside it
  const peddler = world.addConvex({
    name: 'the peddler',
    position: [DOOR_X, 0, NORTH - 1.3],
    pieces: human(rng),
    fine: true,
    sliceable: false,
  });

  // the hole in the ceiling the foo drips from: a short spout
  const spoutY = 3.05, slot = NORTH + 0.05;
  world.addConvex({
    name: 'the spout',
    pieces: [
      boxPoints(0.03, WALL_H - spoutY, 0.1, JAR_X - 0.09, (WALL_H + spoutY) / 2, slot),
      boxPoints(0.03, WALL_H - spoutY, 0.1, JAR_X + 0.09, (WALL_H + spoutY) / 2, slot),
    ],
    sliceable: false,
    backdrop: true,
  });

  // the shelf the jar stands on: no deeper than the jar, so it shows as a line
  const SHELF = 0.55;
  world.addConvex({ name: 'the shelf', pieces: [boxPoints(1.1, 0.04, 0.12, JAR_X, SHELF - 0.02, NORTH + 0.06)], ...WOOD, sliceable: false, backdrop: true });

  // outside: enough to see that there is an outside
  for (let i = 0; i < 30; i++) {
    const a = rng() * Math.PI * 2, d = 12 + rng() * 60;
    const s = 0.4 + rng() * 1.4;
    world.addConvex({ name: 'rock', position: [Math.cos(a) * d, s * 0.3, NORTH + Math.sin(a) * d], pieces: [rockPoints(rng, s, s * 0.7, s * 0.9)], ...STONE });
  }

  return {
    start: { x: 0, y: 0, z: 0 },
    yaw: 0, // facing north, at the jar and the door
    intro: '',
    home: {
      door,
      doorAt: { x: DOOR_X, y: DOOR_H, z: NORTH },
      peddler,
      // the jar stands against the north wall, in a slot one orb deep: `back` is the wall's face
      jar: { x: JAR_X, y: SHELF, back: NORTH },
      spout: { x: JAR_X, y: spoutY, z: slot },
    },
  };
}
