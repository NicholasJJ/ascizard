// First-person walker: a kinematic capsule driven by Rapier's character
// controller. It treats dynamic bodies as obstacles and never shoves them, so
// crates really can't be pushed by walking into them.
import { GROUP, groups, QUERY_SOLID } from '../world/World.js';

const HALF_HEIGHT = 0.5;
const RADIUS = 0.3;
const EYE = 0.62; // above the capsule centre
const SPEED = 6;
const RUN = 2.3; // speed multiplier while sprinting
const SNEAK = 0.42; // ...and while sneaking
const CROUCH = 0.4; // how far the eye drops when sneaking
// How far footsteps carry (metres): creatures within this range hear you coming.
const NOISE = { sneak: 1, walk: 4.5, run: 10 };
const JUMP = 6.5;
const SWIM = 3.4; // metres a second, under water
const GRAVITY = 20;
const STILL = { x: 0, y: 0, z: 0 }, DOWN = { x: 0, y: -1, z: 0 };

export class Player {
  constructor(world, camera, start = { x: 0, y: 0, z: 0 }, yaw = 0) {
    this.world = world;
    this.camera = camera;
    const R = world.R;
    this.body = world.physics.createRigidBody(
      R.RigidBodyDesc.kinematicPositionBased().setTranslation(start.x, start.y + HALF_HEIGHT + RADIUS + 0.05, start.z),
    );
    this.collider = world.physics.createCollider(
      R.ColliderDesc.capsule(HALF_HEIGHT, RADIUS).setCollisionGroups(groups(GROUP.PLAYER, GROUP.WORLD)),
      this.body,
    );
    this.cc = world.physics.createCharacterController(0.03);
    this.cc.enableAutostep(0.35, 0.15, false);
    this.cc.enableSnapToGround(0.3);
    this.cc.setMaxSlopeClimbAngle((50 * Math.PI) / 180);
    this.cc.setMinSlopeSlideAngle((35 * Math.PI) / 180);
    this.cc.setApplyImpulsesToDynamicBodies(false);
    this.yaw = yaw;
    this.pitch = 0;
    this.vy = 0;
    this.grounded = false;
    this.sneaking = false; // slow and quiet, and harder to see
    this.noise = 0; // how far the noise being made right now carries
    this.push = { x: 0, z: 0 }; // being knocked along by something: metres a second, soon over
    this.crouch = 0; // 0 = standing, 1 = fully crouched (eases towards `sneaking`)
    camera.rotation.order = 'YXZ';
    this.updateCamera();
  }

  look(dYaw, dPitch) {
    this.yaw += dYaw;
    this.pitch = Math.max(-1.45, Math.min(1.45, this.pitch + dPitch));
  }

  /** input: { forward, strafe, jump, sprint } with forward/strafe in -1..1 */
  fixedUpdate(dt, input) {
    const s = Math.sin(this.yaw), c = Math.cos(this.yaw);
    let mx = -s * input.forward + c * input.strafe;
    let mz = -c * input.forward - s * input.strafe;
    const len = Math.hypot(mx, mz);
    if (len > 1) { mx /= len; mz /= len; }

    const water = this.world.game?.swim?.(this.body.translation());
    if (water != null) return this._swim(dt, input, water);
    this.sv = null;
    if (this.grounded && this.vy < 0) this.vy = -1;
    if (this.grounded && input.jump) this.vy = JUMP;
    this.vy -= GRAVITY * dt;

    const speed = SPEED * (this.sneaking ? SNEAK : input.sprint ? RUN : 1);
    this.noise = len < 0.1 || !this.grounded ? 0 : this.sneaking ? NOISE.sneak : input.sprint ? NOISE.run : NOISE.walk;
    this.crouch += ((this.sneaking ? 1 : 0) - this.crouch) * Math.min(1, dt * 10);
    const { v, raft, rise } = this._underfoot(); // a raft, a lift: what it does, you do
    const { push } = this, slow = Math.max(0, 1 - 5 * dt);
    push.x *= slow; push.z *= slow;
    const want = { x: (mx * speed + v.x + push.x) * dt, y: raft ? rise + v.y * dt : (this.vy + v.y) * dt, z: (mz * speed + v.z + push.z) * dt };
    this.cc.computeColliderMovement(this.collider, want, undefined, QUERY_SOLID, raft ? (c) => this.world.entOf(c) !== raft : undefined);
    const got = this.cc.computedMovement();
    this.grounded = !!raft || this.cc.computedGrounded();
    if (this.vy > 0 && got.y < want.y * 0.5) this.vy = 0; // bumped our head
    const p = this.body.translation();
    this.body.setNextKinematicTranslation({ x: p.x + got.x, y: p.y + got.y, z: p.z + got.z });
  }

  /**
   * Under water (a scene says where by setting game.swim: (position) => the
   * height of the surface, or null where there is no water): you go the way you
   * are looking, slowly, and keep going a little after you stop. Space swims up;
   * left alone you sink, gently. You can't swim up out of the water.
   */
  _swim(dt, input, surface) {
    const sv = (this.sv ??= { x: 0, y: this.vy, z: 0 });
    const cy = Math.cos(this.pitch), sy = Math.sin(this.pitch), s = Math.sin(this.yaw), c = Math.cos(this.yaw);
    const speed = SWIM * (this.sneaking ? 0.5 : input.sprint ? 1.75 : 1);
    let wx = (-s * cy * input.forward + c * input.strafe) * speed, wy = sy * input.forward * speed, wz = (-c * cy * input.forward - s * input.strafe) * speed;
    wy += input.jump ? SWIM * 0.8 : -0.45;
    const k = Math.min(1, dt * 2.6);
    sv.x += (wx - sv.x) * k; sv.y += (wy - sv.y) * k; sv.z += (wz - sv.z) * k;
    const p = this.body.translation();
    if (p.y + EYE > surface - 0.15 && sv.y > 0) sv.y = 0; // the surface: your head is just under it
    this.noise = Math.hypot(sv.x, sv.z) > 0.5 ? NOISE.sneak : 0;
    this.crouch += (0 - this.crouch) * Math.min(1, dt * 10);
    const want = { x: sv.x * dt, y: sv.y * dt, z: sv.z * dt };
    this.cc.computeColliderMovement(this.collider, want, undefined, QUERY_SOLID);
    const got = this.cc.computedMovement();
    this.grounded = this.cc.computedGrounded();
    if (Math.abs(got.y) < Math.abs(want.y) * 0.5) sv.y *= 0.5; // bumped into the floor, or a roof
    this.vy = sv.y;
    this.body.setNextKinematicTranslation({ x: p.x + got.x, y: p.y + got.y, z: p.z + got.z });
  }

  /**
   * What the player is standing on, and how fast it is moving: { v, raft, rise }.
   * Something afloat (see level/works.js) carries them outright. The physics
   * would have it the other way about: nothing can move the player, so a raft
   * would be pinned under them. So for as long as they are aboard it isn't told
   * they are there, and their feet are simply kept on it: `rise` is how far up
   * they have to go for that.
   */
  _underfoot() {
    const { world } = this, feet = HALF_HEIGHT + RADIUS;
    const hit = (this.grounded || this.raft) && this.vy <= 0 && world.physics.castRay(new world.R.Ray(this.body.translation(), DOWN), feet + 0.35, true, undefined, QUERY_SOLID);
    const ent = hit ? world.entOf(hit.collider) : null;
    const raft = ent?.afloat ? ent : null;
    if (!raft !== !this.raft) this.collider.setSolverGroups(raft ? groups(GROUP.PLAYER, 0) : 0xffffffff);
    this.raft = raft;
    const v = !ent || ent.creature ? STILL : ent.vel ?? (ent.type === 'dynamic' ? ent.body.linvel() : STILL); // (vel: set by machinery)
    return { v, raft, rise: raft ? feet + 0.03 - hit.timeOfImpact : 0 };
  }

  /** Knocked off their feet, that way. */
  knock(x, z) { this.push.x = x; this.push.z = z; }

  /** Put the player's feet at a point (respawning). */
  moveTo(p) {
    const at = { x: p.x, y: p.y + HALF_HEIGHT + RADIUS + 0.05, z: p.z };
    this.body.setTranslation(at, true);
    this.body.setNextKinematicTranslation(at);
    this.vy = this.push.x = this.push.z = 0;
  }

  get position() {
    return this.body.translation();
  }

  get eye() {
    const p = this.body.translation();
    return { x: p.x, y: p.y + EYE - CROUCH * this.crouch, z: p.z };
  }

  updateCamera() {
    const e = this.eye;
    this.camera.position.set(e.x, e.y, e.z);
    this.camera.rotation.set(this.pitch, this.yaw, 0);
    this.camera.updateMatrixWorld();
  }
}
