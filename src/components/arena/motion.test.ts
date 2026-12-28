import { describe, expect, it } from 'vitest';
import { ArenaMotion, FLASH_S, HITSTOP_S, MAX_PARTICLES, MAX_SHARDS, STRIDE, damp } from './motion';

const LOOK = { strike: 'a', spark: 'b', dust: 'c' };
const TAP = { crit: false, auto: false, boss: false };
const CRIT = { ...TAP, crit: true };
const FRAME = 1 / 60;

function arena() {
  const m = new ArenaMotion();
  Object.assign(m, { centre: { x: 200, y: 150 }, feet: 190, ground: 240 });
  const run = (seconds: number, level = 5, dt = FRAME) => {
    for (let i = Math.round(seconds / dt); i > 0; i--) {
      m.step(dt, level, 0);
      m.drawn(dt);
    }
  };
  run(0.5);
  return { m, run };
}

describe('arena motion', () => {
  it('follows the climb with the same eased path at 60 and 120 frames a second', () => {
    expect(damp(damp(0, 10, 8, 0.05), 10, 8, 0.05)).toBeCloseTo(damp(0, 10, 8, 0.1), 9);
    const [a, b] = [arena(), arena()];
    a.run(0.2, 6, 1 / 60);
    b.run(0.2, 6, 1 / 120);
    expect(a.m.travel).toBeCloseTo(b.m.travel, 6);
    expect(a.m.travel).toBeGreaterThan(5 * STRIDE);
    expect(a.m.travel).toBeLessThan(6 * STRIDE);
    a.run(FRAME, 60); // an Eclipse or an import jumps
    expect(a.m.travel).toBe(60 * STRIDE);
  });

  it('throws the enemy away from the blow and brings it back to rest', () => {
    const { m, run } = arena();
    m.hit({ x: 100, y: 150 }, TAP, LOOK);
    run(0.05);
    expect(m.body.x).toBeGreaterThan(1);
    expect(m.calm).toBe(false);
    run(2);
    expect(Math.abs(m.body.x)).toBeLessThan(0.01);
    expect(m.trauma).toBe(0);
    expect(m.calm).toBe(true);
  });

  it('handles a tap on the exact middle of the enemy', () => {
    const { m, run } = arena();
    m.hit({ x: 200, y: 150 }, CRIT, LOOK);
    run(0.1);
    expect(Object.values(m.body).every(Number.isFinite)).toBe(true);
  });

  it('is white for exactly two frames at 60 Hz, even through the freeze', () => {
    const { m } = arena();
    m.hit({ x: 100, y: 150 }, CRIT, LOOK);
    const shown = [0, 1, 2, 3].map(() => {
      m.step(FRAME, 5, 0);
      const { white } = m;
      m.drawn(FRAME);
      return white;
    });
    expect(shown).toEqual([true, true, false, false]);
  });

  it('freezes the picture for 40 ms on a crit, and not again straight after', () => {
    const { m } = arena();
    m.hit({ x: 100, y: 150 }, CRIT, LOOK);
    const { time, body } = m;
    m.step(0.033, 5, 0); // time from before the hit does not shorten the freeze
    m.step(HITSTOP_S, 5, 0);
    expect(m.time).toBe(time);
    expect(m.body).toEqual(body);
    m.step(FRAME, 5, 0);
    expect(m.time).toBeCloseTo(time + FRAME, 9);
    m.hit({ x: 100, y: 150 }, CRIT, LOOK);
    m.step(FRAME, 5, 0);
    expect(m.time).toBeCloseTo(time + 2 * FRAME, 9);
  });

  it('drops a new enemy in, squashes it on landing and kicks up dust', () => {
    const { m, run } = arena();
    m.hit({ x: 100, y: 150 }, TAP, LOOK);
    m.kill(false, null, 0);
    m.spawn(false, 'dust');
    expect(m.white).toBe(false); // the flash went with the old enemy
    expect(m.body.y).toBeLessThan(-25);
    expect(m.body.sy).toBeGreaterThan(1);
    run(0.17);
    expect(m.body.y).toBeGreaterThan(-6);
    expect(m.body.sy).toBeLessThan(0.95);
    expect(m.particles.some((p) => p.back && p.color === 'dust')).toBe(true);
  });

  it('bursts the enemy into its own pieces, white first', () => {
    const { m, run } = arena();
    const picture = { image: {} as CanvasImageSource, width: 64, tile: 8, tiles: [{ x: 0, y: 0 }, { x: 56, y: 56 }] };
    m.kill(false, picture, 80);
    expect(m.particles.map((p) => p.piece?.white)).toEqual([FLASH_S, FLASH_S]);
    expect(m.particles[0].x).toBeLessThan(m.particles[1].x);
    run(1);
    expect(m.particles).toEqual([]);
  });

  it('shakes by the strongest knock, never by the sum, and not at all when the setting is off', () => {
    const { m, run } = arena();
    for (let i = 0; i < 50; i++) m.hit({ x: 100, y: 150 }, TAP, LOOK);
    expect(m.trauma).toBe(0.25);
    m.hit({ x: 100, y: 150 }, { ...TAP, auto: true }, LOOK);
    run(1);
    expect(m.trauma).toBe(0);
    m.shakeOn = false;
    m.kill(true, null, 0);
    expect(m.shake.x).toBeCloseTo(0);
  });

  it('keeps every pool small however fast the hits come', () => {
    const { m } = arena();
    for (let i = 0; i < 300; i++) {
      m.hit({ x: 100, y: 150 }, CRIT, LOOK);
      m.drop('gem');
    }
    expect(m.particles.length).toBe(MAX_PARTICLES);
    expect(m.strikes.length).toBeLessThanOrEqual(12);
    expect(m.gems.length).toBeLessThanOrEqual(8);
  });

  it('clears every effect at once', () => {
    const { m, run } = arena();
    m.hit({ x: 100, y: 150 }, CRIT, LOOK);
    m.drop('gem');
    run(0.1);
    m.clear();
    expect(m.white).toBe(false);
    expect(m.body.x).toBe(0);
    expect(m.calm).toBe(true);
  });

  it('lands loot on the ground, lets it bob, then clears it', () => {
    const { m, run } = arena();
    m.drop('gem');
    run(1, 6); // even while the climb moves on, it lands on a 360-wide screen
    expect(m.gems).toMatchObject([{ landed: true, y: 240 }]);
    expect(Math.abs(m.gems[0].x - 200)).toBeLessThan(170);
    run(1);
    expect(m.gems).toEqual([]);
  });

  it('does not pass a killing crit\'s leap on to the next enemy', () => {
    const { m, run } = arena();
    m.hit({ x: 100, y: 150 }, CRIT, LOOK);
    m.spawn(false, 'c');
    const before = m.body.y;
    run(0.08); // past the freeze
    expect(m.body.y).toBeGreaterThan(before); // it falls
  });

  it('sends essence from the enemy and every crystal to the counter, once each', () => {
    const { m, run } = arena();
    m.width = 400;
    m.setTiers([5, 1, 0], ['a', 'b', 'c']);
    m.pay({ x: 60, y: 300 }, 'e', ['a', 'b', 'c']);
    expect(m.shards).toHaveLength(4 + 3 + 1);
    expect(m.calm).toBe(false);
    run(1.2);
    expect(m.shards).toHaveLength(0);
    expect(m.banked).toBe(8);
    // Ten kills a second, more than fit at once: essence still keeps arriving.
    m.setTiers([5, 5, 5, 5, 5], ['a', 'b', 'c', 'd', 'f']);
    m.banked = 0;
    for (let i = 0; i < 30; i++) {
      m.pay({ x: 60, y: 300 }, 'e', ['a', 'b', 'c', 'd', 'f']);
      expect(m.shards.length).toBeLessThanOrEqual(MAX_SHARDS);
      run(0.1);
    }
    expect(m.banked).toBeGreaterThan(100);
  });

  it('pops a crystal that evolves, but not the ones already there when the game opens', () => {
    const { m, run } = arena();
    m.width = 400;
    m.setTiers([2, 0], ['a', 'b']);
    expect(m.engines.map((e) => e.size)).toEqual([1, 1]);
    m.setTiers([3, 0], ['a', 'b']);
    expect(m.engines.map((e) => e.size)).toEqual([0.3, 1]);
    run(2);
    expect(m.engines[0].size).toBeCloseTo(1, 1);
    m.setTiers([0, 0], ['a', 'b']); // an Eclipse resets upgrades
    expect(m.engines[0]).toMatchObject({ tier: 0 });
  });

  it('ripples a tap through near things before far ones', () => {
    const { m, run } = arena();
    m.width = 400;
    const [near, , , far] = m.hangers;
    m.hit({ x: 0, y: 90 }, TAP, LOOK);
    const before = far.speed;
    run(0.1);
    expect(Math.abs(near.speed)).toBeGreaterThan(1);
    expect(Math.abs(far.speed - before)).toBeLessThan(0.5);
    run(8);
    expect(Math.abs(near.angle)).toBeLessThan(0.1);
  });

  it('hurries the world with the combo and leans toward the mouse, then settles', () => {
    const [idle, busy] = [arena(), arena()];
    idle.m.width = busy.m.width = 400;
    busy.m.drive = 1;
    busy.m.pointer = { x: 400, y: 150 };
    idle.run(3);
    busy.run(3);
    expect(busy.m.air).toBeGreaterThan(idle.m.air * 1.8);
    expect(busy.m.look.x).toBeGreaterThan(0.9);
    busy.m.clear();
    expect(busy.m).toMatchObject({ energy: 0, look: { x: 0, y: 0 }, shards: [], calm: true });
  });
});
