import { describe, it, expect } from 'vitest';
import { ValidationError } from '../../src/shared/errors.js';
import {
  PLACEMENT_K_FACTOR,
  STANDARD_K_FACTOR,
  calculateAaclMatchElo,
  calculateForfeitPenalty,
  getPlayerKFactor,
  getSameOpponentMultiplier,
  parseThreeRoundScoreString,
  previewMatchStakes,
} from '../../src/modules/elo/aacl-elo-calculator.js';

describe('Phase 3: Pure Multiplicative 3-Round Elo Calculator', () => {
  it('matches exact numerical benchmarks (1000v1000, 1300v1000 favorite win, 1000v1300 upset)', () => {
    const stdA = (elo: number) => ({ elo, rankedMatchesPlayed: 15 }); // K=32

    // 1000 vs 1000
    const eq30 = calculateAaclMatchElo(stdA(1000), stdA(1000), 3, 0, 0);
    expect(eq30.deltaA).toBe(16);
    expect(eq30.deltaB).toBe(-16);

    const eq21 = calculateAaclMatchElo(stdA(1000), stdA(1000), 2, 1, 0);
    expect(eq21.deltaA).toBe(11);
    expect(eq21.deltaB).toBe(-11);

    const eqDraw = calculateAaclMatchElo(stdA(1000), stdA(1000), 1.5, 1.5, 0);
    expect(eqDraw.deltaA).toBe(0);
    expect(eqDraw.deltaB).toBe(0);

    // 1300 vs 1000 (300 Elo gap allowed; favorite NEVER loses Elo)
    const fav30 = calculateAaclMatchElo(stdA(1300), stdA(1000), 3, 0, 0);
    expect(fav30.deltaA).toBe(5);
    expect(fav30.deltaB).toBe(-5);

    const fav21 = calculateAaclMatchElo(stdA(1300), stdA(1000), 2, 1, 0);
    expect(fav21.deltaA).toBe(3);
    expect(fav21.deltaB).toBe(-3);

    // 1000 beats 1300 (upset)
    const upset21 = calculateAaclMatchElo(stdA(1000), stdA(1300), 2, 1, 0);
    expect(upset21.deltaA).toBe(18);
    expect(upset21.deltaB).toBe(-18);

    const upset30 = calculateAaclMatchElo(stdA(1000), stdA(1300), 3, 0, 0);
    expect(upset30.deltaA).toBe(27);
    expect(upset30.deltaB).toBe(-27);
  });

  it('satisfies all global invariants across ratings 0..3000 (including >300, >500, >1000 gaps)', () => {
    const ratings = [0, 400, 800, 1000, 1200, 1500, 1800, 2200, 3000];
    const priorCounts = [0, 1, 2, 3]; // D = 1.0, 1.0, 0.5, 0.25
    const matchCounts = [0, 10]; // K = 40, 32

    for (const rA of ratings) {
      for (const rB of ratings) {
        for (const prior of priorCounts) {
          for (const mA of matchCounts) {
            for (const mB of matchCounts) {
              const pA = { elo: rA, rankedMatchesPlayed: mA };
              const pB = { elo: rB, rankedMatchesPlayed: mB };

              const r30 = calculateAaclMatchElo(pA, pB, 3, 0, prior);
              const r25 = calculateAaclMatchElo(pA, pB, 2.5, 0.5, prior);
              const r21 = calculateAaclMatchElo(pA, pB, 2, 1, prior);
              const r15 = calculateAaclMatchElo(pA, pB, 1.5, 1.5, prior);
              const r12 = calculateAaclMatchElo(pA, pB, 1, 2, prior);
              const r05 = calculateAaclMatchElo(pA, pB, 0.5, 2.5, prior);
              const r03 = calculateAaclMatchElo(pA, pB, 0, 3, prior);

              // 1. Guaranteed positive win & negative loss whenever D > 0
              expect(r30.deltaA).toBeGreaterThanOrEqual(1);
              expect(r25.deltaA).toBeGreaterThanOrEqual(1);
              expect(r21.deltaA).toBeGreaterThanOrEqual(1);
              expect(r30.deltaB).toBeLessThanOrEqual(-1);
              expect(r25.deltaB).toBeLessThanOrEqual(-1);
              expect(r21.deltaB).toBeLessThanOrEqual(-1);

              expect(r12.deltaA).toBeLessThanOrEqual(-1);
              expect(r05.deltaA).toBeLessThanOrEqual(-1);
              expect(r03.deltaA).toBeLessThanOrEqual(-1);
              expect(r12.deltaB).toBeGreaterThanOrEqual(1);
              expect(r05.deltaB).toBeGreaterThanOrEqual(1);
              expect(r03.deltaB).toBeGreaterThanOrEqual(1);

              // 2. Strict monotonic ordering for Player A
              expect(r30.deltaA).toBeGreaterThanOrEqual(r25.deltaA);
              expect(r25.deltaA).toBeGreaterThanOrEqual(r21.deltaA);
              expect(r21.deltaA).toBeGreaterThan(r15.deltaA);
              expect(r15.deltaA).toBeGreaterThan(r12.deltaA);
              expect(r12.deltaA).toBeGreaterThanOrEqual(r05.deltaA);
              expect(r05.deltaA).toBeGreaterThanOrEqual(r03.deltaA);

              // 3. Exact zero-sum whenever K_A === K_B
              if (r30.kFactorA === r30.kFactorB) {
                for (const res of [r30, r25, r21, r15, r12, r05, r03]) {
                  expect(res.deltaA + res.deltaB).toBe(0);
                }
              }

              // 4. Elo floor >= 0
              for (const res of [r30, r25, r21, r15, r12, r05, r03]) {
                expect(res.eloAfterA).toBeGreaterThanOrEqual(0);
                expect(res.eloAfterB).toBeGreaterThanOrEqual(0);
              }
            }
          }
        }
      }
    }
  });

  it('switches K-Factor independently (K=40 for matches 0..9, K=32 at match 10+) and supports asymmetric K', () => {
    for (let m = 0; m < 10; m += 1) {
      expect(getPlayerKFactor(m)).toBe(PLACEMENT_K_FACTOR);
    }
    expect(getPlayerKFactor(10)).toBe(STANDARD_K_FACTOR);
    expect(getPlayerKFactor(50)).toBe(STANDARD_K_FACTOR);

    // Placement player (K=40) beats Veteran (K=32) at equal 1000 Elo 3-0
    const asym = calculateAaclMatchElo(
      { elo: 1000, rankedMatchesPlayed: 3 },
      { elo: 1000, rankedMatchesPlayed: 20 },
      3,
      0,
      0,
    );
    expect(asym.kFactorA).toBe(40);
    expect(asym.kFactorB).toBe(32);
    expect(asym.deltaA).toBe(20); // 40 * 0.5 * 1.0
    expect(asym.deltaB).toBe(-16); // -32 * 0.5 * 1.0
  });

  it('enforces same-opponent 24h multiplier schedule (1.0, 1.0, 0.5, 0.25, 0) and Elo floor 0', () => {
    expect(getSameOpponentMultiplier(0)).toBe(1.0);
    expect(getSameOpponentMultiplier(1)).toBe(1.0);
    expect(getSameOpponentMultiplier(2)).toBe(0.5);
    expect(getSameOpponentMultiplier(3)).toBe(0.25);
    expect(getSameOpponentMultiplier(4)).toBe(0);
    expect(getSameOpponentMultiplier(7)).toBe(0);

    const match3 = calculateAaclMatchElo(
      { elo: 1000, rankedMatchesPlayed: 15 },
      { elo: 1000, rankedMatchesPlayed: 15 },
      3,
      0,
      2,
    );
    expect(match3.deltaA).toBe(8);
    expect(match3.deltaB).toBe(-8);

    const match4 = calculateAaclMatchElo(
      { elo: 1000, rankedMatchesPlayed: 15 },
      { elo: 1000, rankedMatchesPlayed: 15 },
      3,
      0,
      3,
    );
    expect(match4.deltaA).toBe(4);
    expect(match4.deltaB).toBe(-4);

    const match5 = calculateAaclMatchElo(
      { elo: 1000, rankedMatchesPlayed: 15 },
      { elo: 1000, rankedMatchesPlayed: 15 },
      3,
      0,
      4,
    );
    expect(match5.deltaA).toBe(0);
    expect(match5.deltaB).toBe(0);

    // Elo floor 0 check (5 vs 5 -> normal loss -16 clamped to floor 0)
    const nearFloor = calculateAaclMatchElo(
      { elo: 5, rankedMatchesPlayed: 15 },
      { elo: 5, rankedMatchesPlayed: 15 },
      3,
      0,
      0,
    );
    expect(nearFloor.deltaB).toBe(-16);
    expect(nearFloor.eloAfterB).toBe(0);
  });

  it('rejects invalid 3-round scores cleanly', () => {
    expect(() =>
      calculateAaclMatchElo(
        { elo: 1000, rankedMatchesPlayed: 10 },
        { elo: 1000, rankedMatchesPlayed: 10 },
        2,
        0,
      ),
    ).toThrowError(ValidationError);

    expect(() => parseThreeRoundScoreString('2-0')).toThrowError(ValidationError);
    expect(() => parseThreeRoundScoreString('4-0')).toThrowError(ValidationError);
    expect(() => parseThreeRoundScoreString('1.25-1.75')).toThrowError(ValidationError);
    expect(parseThreeRoundScoreString('2.5-0.5')).toEqual({
      pointsA: 2.5,
      pointsB: 0.5,
    });
  });

  it('computes previewMatchStakes and burns extra forfeit penalty Elo without transferring it to opponent', () => {
    const preview = previewMatchStakes(
      { elo: 1300, rankedMatchesPlayed: 15 },
      { elo: 1000, rankedMatchesPlayed: 15 },
      2,
    );
    expect(preview.eloGap).toBe(300);
    expect(preview.multiplierPercent).toBe(50);
    expect(preview.isBlockedByDailyLimit).toBe(false);
    expect(preview.outcomes.win3_0.deltaA).toBe(2);
    expect(preview.outcomes.loss0_3.deltaB).toBe(14);

    // Forfeit penalty: normal 3-0 at 1000v1000 (K=32) gives winner +16, offender -16 -> extra -9 burned so offender loses -25
    const forfeit = calculateForfeitPenalty(
      { elo: 1000, rankedMatchesPlayed: 15 },
      { elo: 1000, rankedMatchesPlayed: 15 },
      0,
      25,
    );
    expect(forfeit.normalWinnerDelta).toBe(16); // Opponent does NOT get extra penalty Elo!
    expect(forfeit.normalOffenderDelta).toBe(-16);
    expect(forfeit.extraBurnedElo).toBe(9);
    expect(forfeit.offenderTotalDelta).toBe(-25);
    expect(forfeit.winnerEloAfter).toBe(1016);
    expect(forfeit.offenderEloAfter).toBe(975);

    // When normal loss already exceeds 25 (e.g., 1300 loses to 1000 = -27), extraBurnedElo = 0
    const heavyForfeit = calculateForfeitPenalty(
      { elo: 1000, rankedMatchesPlayed: 15 },
      { elo: 1300, rankedMatchesPlayed: 15 },
      0,
      25,
    );
    expect(heavyForfeit.normalWinnerDelta).toBe(27);
    expect(heavyForfeit.offenderTotalDelta).toBe(-27);
    expect(heavyForfeit.extraBurnedElo).toBe(0);
  });
});
