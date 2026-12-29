import type { Draft } from 'immer';
import { describe, expect, it } from 'vitest';
import { GUIDE_IDS } from '../guide';
import { REVIEW_ECLIPSE_QUIET_MS, REVIEW_TAP_QUIET_MS, isReviewDue } from '../review';
import { deserialize, keepDeviceData, serialize } from '../save';
import { REVIEW_COOLDOWN_MS, REVIEW_MAX_ASKS, REVIEW_MIN_LIFETIME_LEVEL, type GameState } from '../state';
import { seededRng } from '../rng';
import { T0, harness, newGame } from './helpers';

const seen = () => Object.fromEntries(GUIDE_IDS.map((id) => [id, true]));

/** A save that has climbed far enough and has no tip left to show. */
function calm(edit?: (d: Draft<GameState>) => void): GameState {
  return newGame((d) => {
    d.lifetimePeakLevel = REVIEW_MIN_LIFETIME_LEVEL;
    d.tutorialsSeen = seen();
    edit?.(d);
  });
}

describe('review prompt eligibility', () => {
  it('waits until the lifetime peak reaches the threshold', () => {
    const below = newGame((d) => {
      d.lifetimePeakLevel = REVIEW_MIN_LIFETIME_LEVEL - 1;
      d.tutorialsSeen = seen();
    });
    expect(isReviewDue(below, T0)).toBe(false);
    expect(isReviewDue(calm(), T0)).toBe(true);
  });

  it('waits while a guide tip is still pending', () => {
    const pending = newGame((d) => {
      d.lifetimePeakLevel = REVIEW_MIN_LIFETIME_LEVEL;
      d.tutorialsSeen = seen();
      delete d.tutorialsSeen.bosses;
    });
    expect(isReviewDue(pending, T0)).toBe(false);
    expect(isReviewDue(calm(), T0)).toBe(true);
  });

  it('stays quiet during a boss fight, a farm hold or any dialog or overlay', () => {
    const offline = { amount: 100, secondsAway: 600, wasCapped: false, doubled: false };
    const cases: Array<[string, (d: Draft<GameState>) => void]> = [
      ['boss fight', (d) => { d.combat.mode = 'BOSS_FIGHT'; }],
      ['farm hold', (d) => { d.combat.mode = 'FARM_MODE'; }],
      ['offline rewards', (d) => { d.ui.pendingOffline = offline; }],
      ['world unlock modal', (d) => { d.ui.worldUnlockModal = 'frozen_ruins'; }],
      ['arcade run', (d) => { d.ui.activeRun = { runId: 1, gameId: 'lights_out' }; }],
      ['guide tip open', (d) => { d.ui.guideOpen = true; }],
    ];
    for (const [name, edit] of cases) expect(isReviewDue(calm(edit), T0), name).toBe(false);
  });

  it('waits for the Eclipse flash to finish, then may ask', () => {
    const s = calm((d) => { d.ui.eclipseAt = T0; });
    expect(isReviewDue(s, T0)).toBe(false);
    expect(isReviewDue(s, T0 + REVIEW_ECLIPSE_QUIET_MS - 1)).toBe(false);
    expect(isReviewDue(s, T0 + REVIEW_ECLIPSE_QUIET_MS)).toBe(true);
    // eclipseAt is not reset after the flash, so a much later time is not mistaken for a fresh one.
    expect(isReviewDue(s, T0 + 10 * 60_000)).toBe(true);
  });

  it('waits until the player has stopped tapping', () => {
    const s = calm((d) => { d.ui.tapGuard.times = [T0 - 200, T0]; });
    expect(isReviewDue(s, T0 + REVIEW_TAP_QUIET_MS - 1)).toBe(false);
    expect(isReviewDue(s, T0 + REVIEW_TAP_QUIET_MS)).toBe(true);
  });

  it('waits out an autoclicker lockout, which clears the tap history', () => {
    const h = harness(calm());
    const reasons: Array<string | undefined> = [];
    for (let i = 0; i < 30; i++) {
      reasons.push(h.dispatch({ type: 'TAP', x: 100, y: 100, touch: true }).reason);
      expect(isReviewDue(h.state, T0 + i * 100), `tap ${i}`).toBe(false);
      h.advance(100);
    }
    // The taps went through all three stages: accepted, caught, then ignored.
    expect(reasons[0]).toBeUndefined();
    expect(reasons).toContain('flagged');
    expect(reasons.at(-1)).toBe('locked');
    const open = h.state.ui.tapGuard.lockedUntil + REVIEW_TAP_QUIET_MS;
    expect(isReviewDue(h.state, open - 1)).toBe(false);
    expect(isReviewDue(h.state, open)).toBe(true);
  });

  it('holds the cooldown between asks and stops at the cap', () => {
    const asked = (n: number, lastAskedAt: number) => calm((d) => { d.review = { lastAskedAt, asked: n }; });
    expect(isReviewDue(asked(1, T0), T0 + REVIEW_COOLDOWN_MS - 1)).toBe(false);
    expect(isReviewDue(asked(1, T0), T0 + REVIEW_COOLDOWN_MS)).toBe(true);
    expect(isReviewDue(asked(REVIEW_MAX_ASKS - 1, T0), T0 + REVIEW_COOLDOWN_MS)).toBe(true);
    expect(isReviewDue(asked(REVIEW_MAX_ASKS, T0), T0 + 100 * REVIEW_COOLDOWN_MS)).toBe(false);
  });
});

describe('REVIEW_PROMPTED', () => {
  it('counts the first ask and starts the cooldown', () => {
    const h = harness(calm());
    expect(h.dispatch({ type: 'REVIEW_PROMPTED' })).toEqual({ ok: true });
    expect(h.state.review).toEqual({ lastAskedAt: T0, asked: 1 });
    expect(h.dispatch({ type: 'REVIEW_PROMPTED' })).toMatchObject({ ok: false, reason: 'cooldown' });
    expect(h.state.review.asked).toBe(1);
  });

  it('allows the next ask only once the cooldown has fully passed', () => {
    const h = harness(calm());
    h.dispatch({ type: 'REVIEW_PROMPTED' });
    h.advance(REVIEW_COOLDOWN_MS - 1);
    expect(h.dispatch({ type: 'REVIEW_PROMPTED' })).toMatchObject({ ok: false, reason: 'cooldown' });
    h.advance(1);
    expect(h.dispatch({ type: 'REVIEW_PROMPTED' })).toEqual({ ok: true });
    expect(h.state.review).toEqual({ lastAskedAt: T0 + REVIEW_COOLDOWN_MS, asked: 2 });
  });

  it('refuses after the ask cap, even long after the last cooldown', () => {
    const h = harness(calm((d) => { d.review = { lastAskedAt: T0 - REVIEW_COOLDOWN_MS, asked: REVIEW_MAX_ASKS }; }));
    expect(h.dispatch({ type: 'REVIEW_PROMPTED' })).toMatchObject({ ok: false, reason: 'capped' });
    expect(h.state.review.asked).toBe(REVIEW_MAX_ASKS);
  });
});

describe('review slice in saves and imports', () => {
  it('round-trips through a save', () => {
    const h = harness(calm());
    h.dispatch({ type: 'REVIEW_PROMPTED' });
    const back = deserialize(serialize(h.state, T0), T0, seededRng(2))!;
    expect(back.state.review).toEqual({ lastAskedAt: T0, asked: 1 });
  });

  it('an older save without review history starts fresh', () => {
    const v1 = deserialize(JSON.stringify({ enemyLevel: 12 }), T0, seededRng(1))!;
    expect(v1.state.review).toEqual({ lastAskedAt: 0, asked: 0 });
    const { review: _dropped, ...withoutReview } = JSON.parse(serialize(calm(), T0)) as Record<string, unknown>;
    const v2 = deserialize(JSON.stringify({ ...withoutReview, version: 2, savedAt: T0 }), T0, seededRng(1))!;
    expect(v2.state.review).toEqual({ lastAskedAt: 0, asked: 0 });
  });

  it('repairs damaged review history and clamps it to sane bounds', () => {
    const raw = JSON.parse(serialize(calm(), T0)) as Record<string, unknown>;
    const load = (review: unknown) => deserialize(JSON.stringify({ ...raw, review, savedAt: T0 }), T0, seededRng(1))!.state.review;
    expect(load({ lastAskedAt: T0 + 999_999, asked: 999 })).toEqual({ lastAskedAt: T0, asked: REVIEW_MAX_ASKS });
    expect(load({ lastAskedAt: -50, asked: -3 })).toEqual({ lastAskedAt: 0, asked: 0 });
    expect(load({ lastAskedAt: 'soon', asked: 'many' })).toEqual({ lastAskedAt: 0, asked: 0 });
    expect(load(null)).toEqual({ lastAskedAt: 0, asked: 0 });
  });

  it('importing or resetting a save keeps this device review history, so the asks are not farmed', () => {
    const device = calm((d) => { d.review = { lastAskedAt: T0, asked: 2 }; });
    const imported = calm((d) => { d.review = { lastAskedAt: 0, asked: 0 }; });
    expect(keepDeviceData(imported, device).review).toEqual({ lastAskedAt: T0, asked: 2 });
  });
});
