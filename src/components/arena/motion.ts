import { seededRng } from '../../game/rng';

/**
 * How the arena moves: the camera, the shake, the enemy's body, particles, loot and dust in the air.
 * Pure maths with no DOM, stepped once per frame. It only follows the fight: nothing here is read
 * by the rules, so a freeze or a fall never changes damage, income or a boss timer.
 */

export interface Point {
  x: number;
  y: number;
}

/** A sprite cut into square tiles, with an all-white copy of it to the right. */
export interface Picture {
  image: CanvasImageSource;
  width: number;
  tile: number;
  /** Top-left corners of the tiles that are not empty. */
  tiles: Point[];
}

interface Particle extends Point {
  vx: number;
  vy: number;
  age: number;
  life: number;
  size: number;
  gravity: number;
  color: string;
  /** Behind the enemy (dust) or in front of it (sparks, pieces). */
  back?: boolean;
  /** A piece of a defeated enemy, all white and still for the first `white` seconds. */
  piece?: { picture: Picture; tile: Point; white: number };
}

/** A fast blow with a fading trail. */
interface Strike {
  from: Point;
  to: Point;
  age: number;
  width: number;
  color: string;
}

/** Loot that pops out, lands, and bobs until it is picked up. */
interface Gem extends Point {
  vx: number;
  vy: number;
  squash: number;
  landed: boolean;
  age: number;
  color: string;
}

/** Colours of one burst, read from the theme by the caller. */
export interface HitLook {
  strike: string;
  spark: string;
  dust: string;
}

export const HITSTOP_S = 0.04;
/** Two frames at 60 Hz. */
export const FLASH_S = 2 / 60;
export const GEM_LIFE_S = 1.8;
export const STRIKE_S = 0.16;
/** Pixels of ground the camera covers per level climbed. */
export const STRIDE = 90;
export const MAX_PARTICLES = 200;

const HITSTOP_GAP_S = 0.25;
const TRAUMA_DECAY = 1.8;
const GRAVITY = 2600;
const SUBSTEP_S = 1 / 120;

/** Eases toward a target the same way at any frame rate. */
export const damp = (from: number, to: number, rate: number, dt: number) => to + (from - to) * Math.exp(-rate * dt);

const limit = (v: number, max: number) => Math.max(-max, Math.min(max, v));

export class ArenaMotion {
  /** Its own random numbers: the game's rolls are never touched. */
  private rand = seededRng(1);

  /** Set by the caller each frame, in arena pixels. */
  centre: Point = { x: 0, y: 0 };
  feet = 0;
  ground = 0;
  shakeOn = true;

  time = 0;
  /** Where the camera is along the climb. */
  travel = NaN;
  cam: Point = { x: 0, y: 0 };
  trauma = 0;
  /** A shove of air from a landing or a kill, felt by the grass. */
  gust = 0;
  flash = 0;
  /** How far the target frame has kicked open. */
  sight = 0;
  particles: Particle[] = [];
  strikes: Strike[] = [];
  gems: Gem[] = [];
  /** Dust in the air, as fractions of the arena. */
  motes = Array.from({ length: 28 }, () => ({
    x: this.rand(),
    y: this.rand(),
    depth: 0.3 + this.rand() * 1.1,
    phase: this.rand() * 6.28,
  }));

  private aim: Point = { x: 0, y: 0 };
  private knock = { x: 0, y: 0, vx: 0, vy: 0 };
  private height = 0;
  private rise = 0;
  /** Above zero is stretched tall, below is squashed flat. */
  private squash = 0;
  private squashV = 0;
  private sightV = 0;
  private freeze = 0;
  private lastFreeze = -1;
  /** The freeze has begun but no frame has shown it yet. */
  private frozeNow = false;
  private blow = { x: 0, y: -1 };
  private quiet = true;
  private bossBody = false;
  private dust = '';

  /** Nothing but the slow ambient motion is going on. */
  get calm() {
    return (
      this.particles.length + this.strikes.length + this.gems.length === 0 &&
      this.trauma === 0 &&
      this.height === 0 &&
      Math.abs(this.squash) + Math.abs(this.knock.x) + Math.abs(this.knock.y) + Math.abs(this.sight) < 0.01
    );
  }

  get white() {
    return this.flash > 0.004;
  }

  /** The enemy's offset, tilt and scale. */
  get body() {
    const bob = 1.5 + 1.5 * Math.sin(this.time * 2.2);
    const stretch = this.squash + 0.018 * Math.sin(this.time * 2.2 + 0.6);
    return {
      x: this.knock.x,
      y: this.knock.y - this.height - bob,
      deg: this.knock.x * 0.7,
      sx: 1 - stretch * 0.75,
      sy: 1 + stretch,
    };
  }

  /** Trauma squared, so small knocks barely show and big ones hit hard. */
  get shake() {
    const a = this.trauma * this.trauma;
    const noise = (f: number, p: number) => 0.6 * Math.sin(this.time * f + p) + 0.4 * Math.sin(this.time * f * 1.7 + p * 2);
    return { x: a * 7 * noise(43, 0), y: a * 6 * noise(37, 2), deg: a * 0.7 * noise(29, 4) };
  }

  /** `from` is where the blow came from; the enemy is thrown the other way. */
  hit(from: Point, { crit, auto, boss }: { crit: boolean; auto: boolean; boss: boolean }, look: HitLook) {
    const c = this.centre;
    const dx = c.x - from.x;
    const dy = c.y - from.y;
    const far = Math.hypot(dx, dy);
    // A tap on the middle of the enemy has no direction of its own.
    const angle = far < 6 ? -Math.PI / 2 + (this.rand() - 0.5) * 2.4 : Math.atan2(dy, dx);
    const dir = { x: Math.cos(angle), y: Math.sin(angle) };
    this.blow = dir;
    this.quiet = auto;
    this.bossBody = boss;
    this.dust = look.dust;
    this.flash = FLASH_S;

    const push = (auto ? 3 : crit ? 10 : 6) * (boss ? 0.6 : 1);
    this.knock = { x: dir.x * push * 0.5, y: dir.y * push * 0.25, vx: dir.x * push * 12, vy: dir.y * push * 6 };
    this.sight = auto ? 0.04 : crit ? 0.16 : 0.09;
    // A hit during the entrance cuts it short.
    this.height = Math.min(this.height, 10);
    if (crit && !auto) {
      this.rise = boss ? 120 : 210;
      this.squash = 0.2;
      this.hitstop();
    } else this.squash = auto ? -0.06 : -0.14;

    if (!auto) {
      this.addTrauma(crit ? 0.6 : 0.25);
      this.aim = { x: limit((from.x - c.x) * 0.06, 8), y: limit((from.y - c.y) * 0.03, 2) };
      this.cam.x -= dir.x * 2; // recoil
    }

    const reach = Math.max(60, far);
    this.strikes.push({
      from: { x: c.x - dir.x * reach, y: c.y - dir.y * reach },
      to: { x: c.x + dir.x * 26, y: c.y + dir.y * 26 },
      age: 0,
      width: auto ? 3 : crit ? 6 : 4,
      color: look.strike,
    });
    if (this.strikes.length > 12) this.strikes.shift();
    for (let i = auto ? 3 : crit ? 12 : 6; i > 0; i--) {
      const a = angle + (this.rand() - 0.5) * 1.4;
      const speed = 90 + this.rand() * (crit ? 240 : 150);
      this.add({
        x: c.x,
        y: c.y,
        vx: Math.cos(a) * speed,
        vy: Math.sin(a) * speed,
        life: 0.22 + this.rand() * 0.2,
        size: this.rand() < 0.4 ? 3 : 2,
        gravity: 420,
        color: i % 3 === 0 ? look.strike : look.spark,
      });
    }
  }

  /** The defeated enemy bursts into square pieces of its own picture, `size` pixels across. */
  kill(boss: boolean, picture: Picture | null, size: number) {
    this.gust = boss ? 1.6 : 0.8;
    if (boss) this.hitstop();
    if (boss || !this.quiet) this.addTrauma(boss ? 1 : 0.4);
    if (!picture) return;
    const scale = size / picture.width;
    const half = (picture.width - picture.tile) / 2;
    for (const tile of picture.tiles) {
      const ox = (tile.x - half) * scale;
      const oy = (tile.y - half) * scale;
      this.add({
        x: this.centre.x + ox,
        y: this.centre.y + oy,
        vx: this.blow.x * 130 + ox * 3 + (this.rand() - 0.5) * 90,
        vy: this.blow.y * 90 + oy * 3 - 70 - this.rand() * 90,
        life: 0.35 + this.rand() * 0.3,
        size: picture.tile * scale,
        gravity: 700,
        color: '',
        piece: { picture, tile, white: FLASH_S },
      });
    }
  }

  /** A new enemy drops in. The last one's flash and knockback went with it. */
  spawn(boss: boolean, dust: string) {
    this.bossBody = boss;
    this.dust = dust;
    this.flash = 0;
    this.knock = { x: 0, y: 0, vx: 0, vy: 0 };
    this.height = boss ? 90 : 30;
    this.rise = 0;
    this.squash = 0.18;
    this.squashV = 0;
  }

  drop(color: string) {
    const side = this.rand() < 0.5 ? -1 : 1;
    this.gems.push({
      x: this.centre.x,
      y: this.centre.y,
      vx: side * (90 + this.rand() * 60),
      vy: -190,
      squash: 0.3,
      landed: false,
      age: 0,
      color,
    });
    if (this.gems.length > 8) this.gems.shift();
  }

  /** Ends every effect at once and puts the enemy at rest. */
  clear() {
    this.particles = [];
    this.strikes = [];
    this.gems = [];
    this.knock = { x: 0, y: 0, vx: 0, vy: 0 };
    this.height = this.rise = this.squash = this.squashV = this.sight = this.sightV = 0;
    this.trauma = this.flash = this.freeze = this.gust = 0;
    this.frozeNow = false;
  }

  /** Moves everything on by `dt` seconds. `level` is where the climb is, `rise` how fast motes climb. */
  step(dt: number, level: number, moteRise: number) {
    // A jump of many levels (an Eclipse, an import) is a cut, not a ride.
    if (!(Math.abs(level * STRIDE - this.travel) < STRIDE * 10)) this.travel = level * STRIDE;
    this.trauma = this.shakeOn ? Math.max(0, this.trauma - TRAUMA_DECAY * dt) : 0;
    if (this.frozeNow) {
      // This frame's time passed before the hit: it does not count toward the freeze.
      this.frozeNow = false;
      return;
    }
    const frozen = Math.min(this.freeze, dt);
    this.freeze -= frozen;
    for (let left = dt - frozen; left > 1e-9; left -= SUBSTEP_S) this.tick(Math.min(left, SUBSTEP_S), level, moteRise);
  }

  /** Call after a frame is drawn, so the first white frame counts as one. */
  drawn(dt: number) {
    const shown = Math.min(dt, 1 / 60);
    this.flash = Math.max(0, this.flash - shown);
    for (const p of this.particles) if (p.piece) p.piece.white -= shown;
  }

  private add(p: Omit<Particle, 'age'>) {
    this.particles.push({ ...p, age: 0 });
    if (this.particles.length > MAX_PARTICLES) this.particles.shift();
  }

  /** The strongest knock wins. Adding them up would shake the screen without end under fast taps. */
  private addTrauma(amount: number) {
    if (this.shakeOn) this.trauma = Math.max(this.trauma, amount);
  }

  /** Freezes the picture. Never back to back, or a high crit chance would look like lag. */
  private hitstop() {
    if (this.time - this.lastFreeze < HITSTOP_GAP_S) return;
    this.lastFreeze = this.time;
    this.freeze = HITSTOP_S;
    this.frozeNow = true;
  }

  private puff(x: number, y: number, count: number, speed: number) {
    for (let i = 0; i < count; i++) {
      const side = i % 2 ? 1 : -1;
      this.add({
        x: x + side * this.rand() * 14,
        y,
        vx: side * speed * (0.4 + this.rand()),
        vy: -10 - this.rand() * 40,
        life: 0.3 + this.rand() * 0.3,
        size: 3 + this.rand() * 3,
        gravity: 60,
        color: this.dust,
        back: true,
      });
    }
  }

  private land(speed: number) {
    const hard = this.bossBody && speed > 500;
    this.squash = -Math.min(0.34, 0.06 + speed / 2000);
    this.squashV = 0;
    this.puff(this.centre.x, this.feet, hard ? 20 : this.quiet ? 4 : 8, hard ? 110 : 60);
    if (hard) {
      this.gust = 1.6;
      this.addTrauma(0.7);
      this.hitstop();
    } else if (!this.quiet) this.addTrauma(0.2);
  }

  private tick(dt: number, level: number, moteRise: number) {
    this.time += dt;
    const goal = level * STRIDE;
    const before = this.travel;
    this.travel = damp(this.travel, goal, 4, dt);
    const passed = this.travel - before;

    this.aim.x = damp(this.aim.x, 0, 2.2, dt);
    this.aim.y = damp(this.aim.y, 0, 2.2, dt);
    // The camera leans toward the last tap and ahead of its own travel, and is never quite still.
    const lead = limit((goal - this.travel) * 0.06, 5);
    this.cam.x = damp(this.cam.x, this.aim.x + lead + 3 * Math.sin(this.time * 0.35), 6, dt);
    this.cam.y = damp(this.cam.y, this.aim.y + Math.sin(this.time * 0.5 + 1), 6, dt);
    this.gust = damp(this.gust, 0, 2.5, dt);

    const k = this.knock;
    k.vx += (-300 * k.x - 19 * k.vx) * dt;
    k.vy += (-300 * k.y - 19 * k.vy) * dt;
    k.x += k.vx * dt;
    k.y += k.vy * dt;
    this.sightV += (-420 * this.sight - 24 * this.sightV) * dt;
    this.sight += this.sightV * dt;
    this.squashV += (-480 * this.squash - 19 * this.squashV) * dt;
    this.squash += this.squashV * dt;

    if (this.height > 0 || this.rise > 0) {
      this.rise -= GRAVITY * dt;
      this.height += this.rise * dt;
      if (this.height <= 0) {
        const speed = -this.rise;
        this.height = 0;
        this.rise = 0;
        this.land(speed);
      }
    }

    for (const p of this.particles) {
      if (p.piece && p.piece.white > 0.004) continue;
      p.age += dt;
      p.vx *= Math.exp(-2.5 * dt);
      p.vy += p.gravity * dt;
      p.x += p.vx * dt - passed;
      p.y += p.vy * dt;
    }
    this.particles = this.particles.filter((p) => p.age < p.life);
    for (const s of this.strikes) s.age += dt;
    this.strikes = this.strikes.filter((s) => s.age < STRIKE_S);

    for (const g of this.gems) {
      g.age += dt; // it keeps up with the camera, or a level-up would carry it off screen
      g.squash = damp(g.squash, 0, 9, dt);
      if (g.landed) continue;
      g.vy += 620 * dt;
      g.x += g.vx * dt;
      g.y += g.vy * dt;
      if (g.y >= this.ground) {
        g.y = this.ground;
        g.landed = true;
        g.squash = -0.35;
        this.puff(g.x, g.y, 4, 40);
      }
    }
    this.gems = this.gems.filter((g) => g.age < GEM_LIFE_S);

    for (const m of this.motes) {
      m.y = (m.y - moteRise * m.depth * dt + 1) % 1;
      m.x = (m.x + (0.012 + 0.01 * Math.sin(this.time * 0.7 + m.phase)) * m.depth * dt + 1) % 1;
    }
  }
}
