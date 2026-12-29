// Little Buddy: a character who walks by a timeline, and dangles by physics when he is picked up.

/** The parts that dangle, with how far each can turn from hanging straight down, in radians. Arms go all the way round. */
const LIMBS = { ArmL: null, 'ArmL/HandL': 2.4, ArmR: null, 'ArmR/HandR': 2.4, LegL: 1.6, 'LegL/FootL': 2, LegR: 1.6, 'LegR/FootR': 2 };
/** What he stands on, and bounces off. His own parts go through each other. */
const WORLD = ['Default'];

/**
 * Little Buddy stands, walks and waves by his timeline. Once he is grabbed he goes limp: the bodies of his
 * arms and legs come into the world, and joints hold them. When he lies still, they go out of it again,
 * and the timeline fades from how he lies to how he gets up.
 */
export default class Buddy extends Node2D {
  /** How fast he walks. */
  @expose({ min: 0, max: 10, unit: 'm/s' }) speed = 2.5;
  /** How long he lies still before he gets up. */
  @expose({ min: 0, max: 10, unit: 's' }) rest = 0.6;

  private state: 'up' | 'limp' | 'rising' = 'up';
  /** Seconds since something began: standing around, lying still or getting up. */
  private time = 0;
  /** How long he goes on with what he does. */
  private until = 1.5;
  private direction = 0;
  private floor = 0;
  private limbs: Node2D[] = [];
  private homes: { x: number; y: number }[] = [];
  /** What he stands on. Only the ball itself is left while he is limp. */
  private stand: Shape | null = null;

  override onReady() {
    for (const [path, most] of Object.entries(LIMBS)) {
      const limb = this.find(path)!;
      const { x, y } = limb.position;
      this.limbs.push(limb);
      this.homes.push({ x, y });
      const now = limb.rotation;
      // The motor stands still, which makes the joint a little stiff, so that nothing dangles for ever.
      Physics.join({ kind: 'revolute', a: limb.parent!, b: limb, anchorA: { x, y }, motor: { speed: 0, maxTorque: 0.8 }, ...(most !== null && { limits: [-most - now, most - now] as const }) });
      limb.body.enabled = false;
    }
    for (const part of [this, ...this.limbs]) part.pointer.onDown(() => this.goLimp());
    this.body.onHit((_other, { speed, point }) => this.bump(speed, point.x, point.y));
    this.standUp();
  }

  /** Whether the player holds him somewhere. */
  private get held(): boolean {
    return [this, ...this.limbs].some((part) => part.pointer.dragging);
  }

  /** From his middle to the soles of his feet, as his legs are now. */
  private get legLength(): number {
    const soles = [this.find('LegL/FootL')!, this.find('LegR/FootR')!].map((foot) => this.toLocal(...at(foot.toWorld(0, 0.5))).y);
    return Math.max(...soles);
  }

  private standUp() {
    this.state = 'up';
    this.time = 0;
    this.body.type = 'dynamic';
    this.body.fixedRotation = true;
    this.stand = this.body.addShape({ kind: 'capsule', radius: 0.5, height: 1.6, offset: [0, 1.35], friction: 0, category: 'Buddy', collidesWith: WORLD });
  }

  goLimp() {
    if (this.state === 'limp') return;
    this.state = 'limp';
    this.time = 0;
    // Without a fade, his arms and legs stay as they are, for physics to go on with.
    this.timeline.play('limp', { fade: 0 });
    this.stand?.destroy();
    this.stand = null;
    this.body.type = 'dynamic';
    this.body.fixedRotation = false;
    for (const { body } of this.limbs) {
      const { x, y } = this.body.velocityAt(body.position.x, body.position.y);
      body.enabled = true;
      body.velocity.x = x;
      body.velocity.y = y;
    }
  }

  private getUp(floor: number) {
    this.state = 'rising';
    this.time = 0;
    this.floor = floor;
    this.limbs.forEach((limb, index) => {
      limb.body.enabled = false;
      limb.position.x = this.homes[index]!.x;
      limb.position.y = this.homes[index]!.y;
    });
    this.body.type = 'kinematic';
    this.timeline.play('getUp', { fade: 0.3, next: 'idle' });
  }

  private bump(speed: number, x: number, y: number) {
    if (this.state === 'up' && speed > 7) this.goLimp();
    if (this.state !== 'limp' || speed < 4) return;
    const stars = this.scene.find('Stars')!;
    stars.setWorldPosition(x, y);
    stars.particles.burst(Math.min(Math.round(speed / 2), 12));
    this.timeline.play('bump', { fade: 0, next: 'limp', restart: true });
  }

  override onFixedUpdate(dt: number) {
    this.time += dt;
    if (this.state === 'up') this.wander();
    else if (this.state === 'limp') this.lie();
    else this.rise();
  }

  private wander() {
    this.body.velocity.x = this.direction * this.speed;
    // Leaves room for the ball between him and the wall.
    const ahead = this.direction * 3.8;
    const { x, y } = this.position;
    if (this.direction !== 0 && Physics.raycast(x, y, x + ahead, y, { collidesWith: WORLD }) !== null) this.direction *= -1;
    if (this.time < this.until) return;
    this.time = 0;
    this.until = Random.range(1.5, 3.5);
    const isWalking = this.direction !== 0;
    this.direction = isWalking || Random.chance(0.3) ? 0 : Random.chance(0.5) ? 1 : -1;
    if (this.direction !== 0) this.timeline.play('walk');
    else if (isWalking) this.timeline.play('idle');
    else this.timeline.play('wave', { next: 'idle' });
  }

  private lie() {
    const { velocity, angularVelocity } = this.body;
    const isStill = !this.held && Math.hypot(velocity.x, velocity.y) < 0.6 && Math.abs(angularVelocity) < 1.2;
    if (!isStill) this.time = 0;
    if (this.time < this.rest) return;
    const { x, y } = this.position;
    const floor = Physics.raycast(x, y, x, y + 3, { collidesWith: WORLD });
    if (floor !== null) this.getUp(floor.y);
  }

  /** Rolls until his head is up, while his feet stay on the floor. */
  private rise() {
    const { x, y } = this.position;
    const height = Math.max(this.legLength, 1.3);
    const isDone = this.time > 0.9;
    const near = isDone ? 1 : Easing.quadIn(Math.min(this.time / 0.5, 1));
    this.body.moveTo(x, Calc.lerp(y, this.floor - height, near), this.rotation * (1 - near));
    if (!isDone || Math.abs(this.rotation) > 0.001) return;
    this.body.velocity.x = 0;
    this.body.velocity.y = 0;
    this.body.angularVelocity = 0;
    this.direction = 0;
    this.until = 1.5;
    this.standUp();
  }

  /** His eyes follow the pointer. */
  override onUpdate() {
    const { x, y } = Input.pointer.world;
    for (const name of ['EyeL', 'EyeR']) {
      const eye = this.find(name)!;
      const to = eye.toLocal(x, y);
      const far = Math.max(Math.hypot(to.x, to.y), 1);
      const pupil = eye.find('Pupil')!;
      pupil.position.x = (to.x / far) * 0.09;
      pupil.position.y = (to.y / far) * 0.12;
    }
  }
}

const at = ({ x, y }: { x: number; y: number }): [number, number] => [x, y];
