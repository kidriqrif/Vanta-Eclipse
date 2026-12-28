import { seededRng } from '../../game/rng';
import { GEM_LIFE_S, STRIKE_S, type ArenaMotion } from './motion';

/** Draws the arena with flat squares only, one canvas pixel per CSS pixel to match the sprites. */

/** The look of one world. `rise` is how fast motes climb, in arena heights a second. */
export interface Scene {
  far: string;
  near: string;
  tip: string;
  mote: string;
  rise: number;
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
  const wind = 0.7 * Math.sin(m.time * 0.8) + 0.4 * Math.sin(m.time * 1.9 + 2);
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
      ctx.rect(Math.round(x + (wind + 0.5 * Math.sin(m.time * 1.3 + p.phase)) * 4 * u * u - half), m.ground - y - 5, Math.round(half * 2), 5);
    }
  }
  ctx.fill();

  // Near: blades that bend in the wind and away from a landing or a kill.
  const tips: [number, number][] = [];
  ctx.fillStyle = scene.near;
  ctx.beginPath();
  ctx.rect(0, m.ground, w, 1);
  for (const p of NEAR) {
    const x = at(p.x, 1);
    const away = x < m.centre.x ? -1 : 1;
    const bend = ((wind + Math.sin(m.time * 2.3 + p.phase) * 0.5) * (scene.world === 'forest' ? 4 : 2) + m.gust * away * 9) * (p.h / 30) + p.lean;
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

  ctx.fillStyle = scene.mote;
  for (const o of m.motes) {
    ctx.globalAlpha = 0.15 + 0.25 * (0.5 + 0.5 * Math.sin(m.time * 1.6 + o.phase));
    const size = o.depth > 1 ? 2 : 1;
    // Not snapped to whole pixels: at this speed snapping would show as stutter.
    ctx.fillRect(wrap(o.x * w - (m.travel + m.cam.x) * o.depth * 0.6, w), wrap(o.y * h - m.cam.y * o.depth, h), size, size);
  }

  // The enemy's shadow shrinks as it leaves the ground.
  const up = Math.max(0, -m.body.y);
  const half = Math.round(26 * Math.max(0.35, 1 - up / 70));
  ctx.fillStyle = scene.near;
  ctx.globalAlpha = 0.7;
  ctx.fillRect(Math.round(m.centre.x - m.cam.x) - half, m.feet, half * 2, 3);
  ctx.fillRect(Math.round(m.centre.x - m.cam.x) - half + 6, m.feet + 3, half * 2 - 12, 2);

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

let frontEmpty = false;

/** Strikes, sparks and pieces: everything in front of the enemy, gone within a second. */
export function paintFront(ctx: CanvasRenderingContext2D, m: ArenaMotion) {
  const empty = m.strikes.length + m.particles.length === 0;
  if (empty && frontEmpty) return;
  frontEmpty = empty;
  ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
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
