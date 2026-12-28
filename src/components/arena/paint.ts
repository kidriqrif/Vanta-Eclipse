import { seededRng } from '../../game/rng';
import { DAY_S, GEM_LIFE_S, STRIKE_S, type ArenaMotion } from './motion';

/** Draws the arena with flat squares only, one canvas pixel per CSS pixel to match the sprites. */

/** The look of one world. `rise` is how fast motes climb, in arena heights a second. */
export interface Scene {
  far: string;
  near: string;
  tip: string;
  mote: string;
  rise: number;
  /** The light at dawn, by day, at dusk and by night. */
  sky: string[];
  /** One colour per upgrade crystal. */
  engines: string[];
  dark: string;
  bright: string;
  world: 'forest' | 'ruins' | 'core';
}

/** The scenery repeats over this width; the arena is at most 448 wide. */
const SPAN = 560;

const rand = seededRng(7);
const plants = (count: number, low: number, high: number) =>
  Array.from({ length: count }, (_, i) => ({
    x: ((i + rand()) / count) * SPAN,
    h: low + rand() * (high - low),
    phase: rand() * 6.28,
    lean: (rand() - 0.5) * 6,
  }));
const FAR = plants(9, 55, 110);
const NEAR = plants(52, 8, 30);

const wrap = (x: number, span: number) => ((x % span) + span) % span;

/** Scenery, dust, loot: everything behind the enemy and the texts. */
export function paintBack(ctx: CanvasRenderingContext2D, m: ArenaMotion, scene: Scene) {
  const { width: w, height: h } = ctx.canvas;
  ctx.clearRect(0, 0, w, h);
  const wind = (0.7 * Math.sin(m.air * 0.8) + 0.4 * Math.sin(m.air * 1.9 + 2)) * (1 + 0.6 * m.energy);
  const sun = paintSky(ctx, m, scene);
  const at = (x: number, depth: number) => wrap(x - (m.travel + m.cam.x) * depth, SPAN) - 50;

  // Far: firs that sway at the top, broken pillars, or volcanoes.
  ctx.fillStyle = scene.far;
  ctx.beginPath();
  for (const p of FAR) {
    const x = at(p.x, 0.35);
    if (scene.world === 'core') {
      const tall = p.h * 0.7;
      for (let y = 0; y < tall; y += 5) {
        const half = 7 + (1 - y / tall) ** 1.6 * p.h * 0.5;
        ctx.rect(Math.round(x - half), m.ground - y - 5, Math.round(half * 2), 5);
      }
      continue;
    }
    if (scene.world === 'ruins') {
      const tall = p.h * 0.75;
      ctx.rect(Math.round(x), m.ground - tall, 14, tall);
      ctx.rect(Math.round(x) - 3, m.ground - tall * 0.8, 20, 4);
      ctx.rect(Math.round(x) + 3, m.ground - tall - 6, 5, 6);
      continue;
    }
    for (let y = 0; y < p.h; y += 5) {
      const u = y / p.h;
      const half = y < 10 ? 2 : (1 - u) * p.h * 0.2 + ((y / 5) % 3) * 2;
      ctx.rect(Math.round(x + (wind + 0.5 * Math.sin(m.air * 1.3 + p.phase)) * 4 * u * u - half), m.ground - y - 5, Math.round(half * 2), 5);
    }
  }
  ctx.fill();

  paintHangers(ctx, m, scene);

  // Near: blades that bend in the wind and away from a landing or a kill.
  const tips: [number, number][] = [];
  ctx.fillStyle = scene.near;
  ctx.beginPath();
  ctx.rect(0, m.ground, w, 1);
  for (const p of NEAR) {
    const x = at(p.x, 1);
    const away = x < m.centre.x ? -1 : 1;
    const bend = ((wind + Math.sin(m.air * 2.3 + p.phase) * 0.5) * (scene.world === 'forest' ? 4 : 2) + m.gust * away * 9) * (p.h / 30) + p.lean + towardPointer(m, x);
    for (let y = 0; y < p.h; y += 3) {
      const u = y / p.h;
      ctx.rect(Math.round(x + bend * u * u), Math.round(m.ground - y - 3), u < 0.6 ? 3 : 2, 3);
    }
    if (p.h > 20) tips.push([Math.round(x + bend), Math.round(m.ground - p.h - 2)]);
  }
  ctx.fill();
  ctx.fillStyle = scene.tip;
  ctx.globalAlpha = 0.55;
  for (const [x, y] of tips) ctx.fillRect(x, y, 2, 3);

  // More dust the higher the combo.
  ctx.fillStyle = scene.mote;
  for (const o of m.motes.slice(0, 28 + Math.round(20 * m.energy))) {
    ctx.globalAlpha = 0.15 + 0.2 * m.energy + 0.25 * (0.5 + 0.5 * Math.sin(m.air * 1.6 + o.phase));
    const size = o.depth > 1 ? 2 : 1;
    // Not snapped to whole pixels: at this speed snapping would show as stutter.
    ctx.fillRect(wrap(o.x * w - (m.travel + m.cam.x) * o.depth * 0.6, w), wrap(o.y * h - m.cam.y * o.depth, h), size, size);
  }

  paintEngines(ctx, m, scene, sun);

  // The enemy's shadow shrinks as it leaves the ground, and falls away from the light.
  const up = Math.max(0, -m.body.y);
  const half = Math.round(26 * Math.max(0.35, 1 - up / 70));
  ctx.fillStyle = scene.near;
  ctx.globalAlpha = 0.7;
  ctx.fillRect(Math.round(m.centre.x - m.cam.x) - half, m.feet, half * 2, 3);
  ctx.fillRect(Math.round(m.centre.x - m.cam.x) - half + 6, m.feet + 3, half * 2 - 12, 2);
  ctx.fillStyle = scene.dark;
  for (let i = 1; i <= 5; i++) ctx.fillRect(Math.round(m.centre.x - m.cam.x - sun * i * 6) - half + i * 4, m.feet + i * 2, half * 2 - i * 8, 2);

  paintParticles(ctx, m, true);

  for (const g of m.gems) {
    const bob = g.landed ? 3 + 2 * Math.sin(g.age * 5) : 0;
    const r = 6;
    ctx.globalAlpha = Math.min(1, (GEM_LIFE_S - g.age) * 3);
    ctx.fillStyle = g.color;
    // A stepped diamond.
    for (let i = -r; i <= r; i += 2) {
      const reach = (r + 1 - Math.abs(i)) * (1 - g.squash * 0.75);
      const y = g.y - m.cam.y - bob - (r + i) * (1 + g.squash);
      ctx.fillRect(Math.round(g.x - m.cam.x - reach), Math.round(y - 2), Math.round(reach * 2), 3);
    }
  }
  ctx.globalAlpha = 1;
}

const towardPointer = (m: ArenaMotion, x: number) => {
  if (!m.pointer) return 0;
  const dx = m.pointer.x - x;
  return Math.abs(dx) < 60 ? (dx / 60) * (1 - Math.abs(dx) / 60) * 16 : 0;
};

/** Light, its shafts, cloud shadows and mist, all flat and see-through. Returns the side the light is on, -1 to 1. */
function paintSky(ctx: CanvasRenderingContext2D, m: ArenaMotion, scene: Scene): number {
  const { width: w } = ctx.canvas;
  const hour = ((m.air / DAY_S) % 1) * scene.sky.length;
  const now = Math.floor(hour);
  const next = hour - now;
  const light = 0.045 + 0.05 * m.energy;
  for (const [i, part] of [[now, 1 - next], [(now + 1) % scene.sky.length, next]]) {
    ctx.fillStyle = scene.sky[i];
    ctx.globalAlpha = light * part;
    ctx.fillRect(0, 0, w, m.ground);
    // Shafts lean with the light and breathe one after another.
    ctx.beginPath();
    for (let k = 0; k < 4; k++) {
      const x = wrap(k * 150 + 40 - m.cam.x * 0.4 + m.air * 1.5, w + 160) - 80;
      const wide = 16 + k * 7;
      const slant = -Math.cos((m.air / DAY_S) * 6.28) * 70;
      ctx.moveTo(x, 0);
      ctx.lineTo(x + wide, 0);
      ctx.lineTo(x + wide * 1.8 + slant, m.ground);
      ctx.lineTo(x + slant, m.ground);
    }
    ctx.globalAlpha = light * part * (0.9 + 0.4 * Math.sin(m.air * 0.6));
    ctx.fill();
  }
  // Cloud shadows cross the ground, mist drifts the other way above it.
  ctx.fillStyle = scene.dark;
  ctx.globalAlpha = 0.28;
  for (let k = 0; k < 2; k++) {
    const x = wrap(k * 330 + m.air * 9 - m.travel * 0.5, SPAN + 200) - 200;
    for (let i = 0; i < 4; i++) ctx.fillRect(Math.round(x + i * 12), Math.round(m.ground - 58 + i * 14), 190 - i * 24, 14);
  }
  ctx.fillStyle = scene.bright;
  ctx.globalAlpha = 0.035 + 0.02 * m.energy;
  for (let k = 0; k < 3; k++) {
    const x = wrap(k * 210 - m.air * (5 + k * 2) - m.travel * 0.6, SPAN + 220) - 220;
    ctx.fillRect(Math.round(x), Math.round(m.ground - 16 - k * 11), 200, 7);
    ctx.fillRect(Math.round(x + 24), Math.round(m.ground - 21 - k * 11), 140, 5);
  }
  ctx.globalAlpha = 1;
  return Math.cos((m.air / DAY_S) * 6.28);
}

/** Lanterns in the forest, icicles in the ruins and braziers in the core, on chains from above. */
function paintHangers(ctx: CanvasRenderingContext2D, m: ArenaMotion, scene: Scene) {
  for (const s of m.hangers) {
    const top = s.x * m.width - m.cam.x * 0.6;
    const at = (d: number) => [Math.round(top + Math.sin(s.angle * (d / s.y)) * d), Math.round(d * Math.cos(s.angle))] as const;
    ctx.fillStyle = scene.near;
    for (let d = 0; d < s.y; d += 5) ctx.fillRect(...at(d), 2, 4);
    const [x, y] = at(s.y);
    if (scene.world === 'ruins') {
      ctx.fillStyle = scene.tip;
      ctx.globalAlpha = 0.6;
      for (let i = 0; i < 5; i++) ctx.fillRect(x - 3 + Math.ceil(i / 2), y + i * 4, 8 - i - Math.ceil(i / 2), 4);
    } else {
      ctx.fillRect(x - 4, y, 10, 2);
      ctx.fillRect(x - 5, y + 2, 12, 11);
      ctx.fillStyle = scene.tip;
      ctx.globalAlpha = 0.55 + 0.25 * m.energy + 0.1 * Math.sin(m.air * 5 + s.x * 30);
      ctx.fillRect(x - 2, y + 4, 6, 7);
      ctx.globalAlpha = 0.07 + 0.06 * m.energy;
      ctx.fillRect(x - 9, y - 1, 20, 17);
      ctx.fillRect(x - 5, y - 5, 12, 25);
    }
    ctx.globalAlpha = 1;
  }
}

/** A stepped diamond, `r` high to each side. */
function diamond(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, wide = 0.7) {
  for (let i = -r; i <= r; i += 2) {
    const reach = Math.max(1, Math.round((r + 1 - Math.abs(i)) * wide));
    ctx.fillRect(Math.round(x) - reach, Math.round(y + i), reach * 2, 2);
  }
}

/** One crystal per upgrade: bigger, then on a plinth, with side shards, moons, and at last a halo. */
function paintEngines(ctx: CanvasRenderingContext2D, m: ArenaMotion, scene: Scene, sun: number) {
  m.engines.forEach((e, i) => {
    if (e.tier === 0) return;
    const { x: rest, y } = m.enginePoint(e);
    const x = rest + e.angle * 16;
    const r = Math.max(1, (4 + e.tier * 1.6) * Math.max(0.2, e.size));
    ctx.fillStyle = scene.dark;
    ctx.globalAlpha = 0.6;
    for (let k = 0; k < 3; k++) ctx.fillRect(Math.round(rest - 7 - sun * k * 5), m.ground - 3 + k, 14, 1);
    ctx.fillStyle = scene.engines[i];
    if (e.tier >= 5) {
      ctx.globalAlpha = 0.14 + 0.08 * Math.sin(m.air * 3 + i);
      diamond(ctx, x, y, Math.round(r * 1.9), 0.8);
    }
    ctx.globalAlpha = 0.95;
    diamond(ctx, x, y, Math.round(r));
    if (e.tier >= 3) for (const side of [-1, 1]) diamond(ctx, x + side * (r + 3), y + 3 + side * Math.sin(m.air * 2.2 + i), 3);
    if (e.tier >= 4) for (let k = 0; k < 3; k++) {
      const a = m.air * 2 + i + k * 2.09;
      ctx.fillRect(Math.round(x + Math.cos(a) * (r + 7)), Math.round(y + Math.sin(a) * (r * 0.5)), 2, 2);
    }
    ctx.fillStyle = scene.bright;
    ctx.fillRect(Math.round(x) - 2, Math.round(y - r * 0.4), 2, Math.max(2, Math.round(r * 0.5)));
    if (e.tier >= 2) {
      ctx.fillStyle = scene.near;
      ctx.globalAlpha = 1;
      ctx.fillRect(Math.round(rest) - 6, m.ground - 5, 12, 5);
      ctx.fillRect(Math.round(rest) - 4, m.ground - 8, 8, 3);
    }
  });
  ctx.globalAlpha = 1;
}

/** Strikes, sparks, pieces, flying essence, and the dust nearest the eye: everything in front of the enemy. */
export function paintFront(ctx: CanvasRenderingContext2D, m: ArenaMotion, scene: Scene) {
  const { width: w, height: h } = ctx.canvas;
  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = scene.mote;
  ctx.globalAlpha = 0.07 + 0.05 * m.energy;
  for (const o of m.motes.slice(0, 6)) {
    const x = wrap(o.y * w * 1.3 + m.air * 14 * o.depth - (m.travel + m.cam.x) * 1.5, w + 20) - 10;
    const y = o.x * m.ground;
    ctx.fillRect(x, y, 7, 7);
    ctx.fillRect(x - 2, y + 2, 11, 3);
  }
  for (const s of m.shards) {
    if (s.age < 0) continue;
    ctx.fillStyle = s.color;
    // A short tail behind the shard; it speeds up on the way home.
    for (let k = 3; k >= 0; k--) {
      const u = Math.max(0, s.age / s.life - k * 0.035) ** 1.8;
      const size = k === 0 ? 4 : 3 - Math.floor(k / 2);
      ctx.globalAlpha = 1 - k * 0.25;
      const x = (1 - u) ** 2 * s.from.x + 2 * u * (1 - u) * s.via.x + u * u * s.to.x;
      const y = (1 - u) ** 2 * s.from.y + 2 * u * (1 - u) * s.via.y + u * u * s.to.y;
      ctx.fillRect(Math.round(x - size / 2), Math.round(y - size / 2), size, size);
    }
  }
  for (const s of m.strikes) {
    // The head crosses in 70 ms; the tail follows and fades.
    const head = Math.min(1, s.age / 0.07);
    const tail = Math.max(0, (s.age - 0.04) / (STRIKE_S - 0.04));
    ctx.fillStyle = s.color;
    for (let i = 0; i <= 14; i++) {
      const near = i / 14;
      const u = tail + (head - tail) * near;
      const size = Math.max(1, Math.round(s.width * near));
      ctx.globalAlpha = near * (1 - tail * 0.6);
      ctx.fillRect(
        Math.round(s.from.x + (s.to.x - s.from.x) * u - m.cam.x - size / 2),
        Math.round(s.from.y + (s.to.y - s.from.y) * u - m.cam.y - size / 2),
        size,
        size,
      );
    }
  }
  paintParticles(ctx, m, false);
  ctx.globalAlpha = 1;
}

function paintParticles(ctx: CanvasRenderingContext2D, m: ArenaMotion, back: boolean) {
  ctx.imageSmoothingEnabled = false;
  for (const p of m.particles) {
    if (!!p.back !== back) continue;
    const left = 1 - p.age / p.life;
    const size = Math.max(1, Math.round(p.size * (p.piece ? 1 : 0.4 + 0.6 * left)));
    const x = Math.round(p.x - m.cam.x - size / 2);
    const y = Math.round(p.y - m.cam.y - size / 2);
    ctx.globalAlpha = back ? left * 0.6 : Math.min(1, left * 2);
    if (p.piece) {
      const { picture, tile, white } = p.piece;
      const sx = tile.x + (white > 0.004 ? picture.width : 0);
      ctx.drawImage(picture.image, sx, tile.y, picture.tile, picture.tile, x, y, size, size);
    } else {
      ctx.fillStyle = p.color;
      ctx.fillRect(x, y, size, size);
    }
  }
}
