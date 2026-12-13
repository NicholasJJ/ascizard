// First-person walker: a kinematic capsule driven by Rapier's character
// controller. It treats dynamic bodies as obstacles and never shoves them, so
// crates really can't be pushed by walking into them.
import { GROUP, groups, QUERY_SOLID } from '../world/World.js';

const HALF_HEIGHT = 0.5;
const RADIUS = 0.3;
const EYE = 0.62; // above the capsule centre
const SPEED = 6;
const RUN = 2.3; // speed multiplier while sprinting
const JUMP = 6.5;
const GRAVITY = 20;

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

    if (this.grounded && this.vy < 0) this.vy = -1;
    if (this.grounded && input.jump) this.vy = JUMP;
    this.vy -= GRAVITY * dt;

    const speed = SPEED * (input.sprint ? RUN : 1);
    const want = { x: mx * speed * dt, y: this.vy * dt, z: mz * speed * dt };
    this.cc.computeColliderMovement(this.collider, want, undefined, QUERY_SOLID);
    const got = this.cc.computedMovement();
    this.grounded = this.cc.computedGrounded();
    if (this.vy > 0 && got.y < want.y * 0.5) this.vy = 0; // bumped our head
    const p = this.body.translation();
    this.body.setNextKinematicTranslation({ x: p.x + got.x, y: p.y + got.y, z: p.z + got.z });
  }

  get position() {
    return this.body.translation();
  }

  get eye() {
    const p = this.body.translation();
    return { x: p.x, y: p.y + EYE, z: p.z };
  }

  updateCamera() {
    const e = this.eye;
    this.camera.position.set(e.x, e.y, e.z);
    this.camera.rotation.set(this.pitch, this.yaw, 0);
    this.camera.updateMatrixWorld();
  }
}
