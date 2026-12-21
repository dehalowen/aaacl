import { ValidationError } from '../../shared/errors.js';

export const STARTING_ELO = 1000;
export const MIN_ELO_FLOOR = 0;
export const PLACEMENT_MATCH_THRESHOLD = 10;
export const PLACEMENT_K_FACTOR = 20;
export const STANDARD_K_FACTOR = 20;
export const MAX_DAILY_MATCHES_SAME_OPPONENT = 4;

export const VALID_THREE_ROUND_SCORES = [
  { label: '3-0', pointsA: 3, pointsB: 0 },
  { label: '2-1', pointsA: 2, pointsB: 1 },
  { label: '1-2', pointsA: 1, pointsB: 2 },
  { label: '0-3', pointsA: 0, pointsB: 3 },
] as const;

const ALLOWED_POINT_VALUES = new Set<number>([0, 1, 2, 3]);

export interface EloPlayerSnapshot {
  elo: number;
  rankedMatchesPlayed: number;
}

export interface ThreeRoundScore {
  pointsA: number;
  pointsB: number;
}

export interface AaclMatchEloResult {
  pointsA: number;
  pointsB: number;
  scoreLabel: string;
  outcome: 'A_WIN' | 'B_WIN' | 'DRAW';
  kFactorA: number;
  kFactorB: number;
  expectedA: number;
  expectedB: number;
  marginMultiplier: number;
  sameOpponentMultiplier: number;
  priorMatches24h: number;
  eloBeforeA: number;
  eloBeforeB: number;
  deltaA: number;
  deltaB: number;
  eloAfterA: number;
  eloAfterB: number;
}

export interface MatchStakesOutcomePreview {
  scoreLabel: string;
  pointsA: number;
  pointsB: number;
  deltaA: number;
  deltaB: number;
  eloAfterA: number;
  eloAfterB: number;
}

export interface MatchStakesPreview {
  eloGap: number;
  priorMatches24h: number;
  sameOpponentMultiplier: number;
  multiplierPercent: number;
  isBlockedByDailyLimit: boolean;
  kFactorA: number;
  kFactorB: number;
  expectedA: number;
  expectedB: number;
  outcomes: {
    win3_0: MatchStakesOutcomePreview;
    win2_1: MatchStakesOutcomePreview;
    draw1_5: MatchStakesOutcomePreview;
    loss1_2: MatchStakesOutcomePreview;
    loss0_3: MatchStakesOutcomePreview;
  };
}

export interface ForfeitPenaltyResult {
  normalWinnerDelta: number;
  normalOffenderDelta: number;
  extraBurnedElo: number;
  offenderTotalDelta: number;
  winnerEloBefore: number;
  winnerEloAfter: number;
  offenderEloBefore: number;
  offenderEloAfter: number;
  sameOpponentMultiplier: number;
}

export function getPlayerKFactor(rankedMatchesPlayed: number): number {
  if (!Number.isInteger(rankedMatchesPlayed) || rankedMatchesPlayed < 0) {
    throw new ValidationError(
      'rankedMatchesPlayed must be a non-negative integer.',
    );
  }
  return rankedMatchesPlayed < PLACEMENT_MATCH_THRESHOLD
    ? PLACEMENT_K_FACTOR
    : STANDARD_K_FACTOR;
}

export function getSameOpponentMultiplier(priorMatches24h: number): number {
  if (!Number.isInteger(priorMatches24h) || priorMatches24h < 0) {
    throw new ValidationError(
      'priorMatches24h must be a non-negative integer.',
    );
  }
  if (priorMatches24h < 2) return 1.0;
  if (priorMatches24h === 2) return 0.5;
  if (priorMatches24h === 3) return 0.25;
  return 0;
}

export function calculateExpectedScore(ratingA: number, ratingB: number): number {
  return 1 / (1 + Math.pow(10, (ratingB - ratingA) / 400));
}

export function formatScoreLabel(pointsA: number, pointsB: number): string {
  return `${pointsA}-${pointsB}`;
}

export function assertValidThreeRoundScore(
  pointsA: number,
  pointsB: number,
): void {
  if (Math.abs(pointsA - pointsB) < 1e-9) {
    throw new ValidationError(
      'Draws are disabled in AAL. Replay double-KO rounds until a player wins.',
    );
  }
  if (
    !ALLOWED_POINT_VALUES.has(pointsA) ||
    !ALLOWED_POINT_VALUES.has(pointsB) ||
    Math.abs(pointsA + pointsB - 3) > 1e-9
  ) {
    throw new ValidationError(
      `Invalid 3-round score (${pointsA}-${pointsB}). Valid decisive scores are: 3-0, 2-1, 1-2, 0-3 (no draws).`,
    );
  }
}

export function parseThreeRoundScoreString(raw: string): ThreeRoundScore {
  const normalized = raw.trim().replace(/\s+/g, '');
  const match = /^([0-3](?:\.5)?)-([0-3](?:\.5)?)$/.exec(normalized);
  if (!match?.[1] || !match[2]) {
    throw new ValidationError(
      `Invalid score format "${raw}". Use one of: 3-0, 2.5-0.5, 2-1, 1.5-1.5, 1-2, 0.5-2.5, 0-3.`,
    );
  }
  const pointsA = Number(match[1]);
  const pointsB = Number(match[2]);
  assertValidThreeRoundScore(pointsA, pointsB);
  return { pointsA, pointsB };
}

export function calculateAaclMatchElo(
  playerA: EloPlayerSnapshot,
  playerB: EloPlayerSnapshot,
  pointsA: number,
  pointsB: number,
  priorMatches24h = 0,
): AaclMatchEloResult {
  if (!Number.isFinite(playerA.elo) || playerA.elo < MIN_ELO_FLOOR) {
    throw new ValidationError('Player A Elo must be a finite number >= 0.');
  }
  if (!Number.isFinite(playerB.elo) || playerB.elo < MIN_ELO_FLOOR) {
    throw new ValidationError('Player B Elo must be a finite number >= 0.');
  }

  assertValidThreeRoundScore(pointsA, pointsB);

  const eloBeforeA = Math.round(playerA.elo);
  const eloBeforeB = Math.round(playerB.elo);
  const kFactorA = getPlayerKFactor(playerA.rankedMatchesPlayed);
  const kFactorB = getPlayerKFactor(playerB.rankedMatchesPlayed);
  const expectedA = calculateExpectedScore(eloBeforeA, eloBeforeB);
  const expectedB = 1 - expectedA;
  const sameOpponentMultiplier = getSameOpponentMultiplier(priorMatches24h);

  const scoreLabel = formatScoreLabel(pointsA, pointsB);

  if (pointsA === pointsB) {
    // Exact Draw (1.5 - 1.5)
    const rawDeltaA =
      sameOpponentMultiplier === 0
        ? 0
        : Math.round(kFactorA * (0.5 - expectedA) * sameOpponentMultiplier);
    const deltaA = rawDeltaA === 0 ? 0 : rawDeltaA;
    const rawDeltaB =
      sameOpponentMultiplier === 0
        ? 0
        : kFactorA === kFactorB
          ? -deltaA
          : Math.round(kFactorB * (0.5 - expectedB) * sameOpponentMultiplier);
    const deltaB = rawDeltaB === 0 ? 0 : rawDeltaB;

    return {
      pointsA,
      pointsB,
      scoreLabel,
      outcome: 'DRAW',
      kFactorA,
      kFactorB,
      expectedA,
      expectedB,
      marginMultiplier: 0.5,
      sameOpponentMultiplier,
      priorMatches24h,
      eloBeforeA,
      eloBeforeB,
      deltaA,
      deltaB,
      eloAfterA: Math.max(MIN_ELO_FLOOR, eloBeforeA + deltaA),
      eloAfterB: Math.max(MIN_ELO_FLOOR, eloBeforeB + deltaB),
    };
  }

  const aWon = pointsA > pointsB;
  const roundMargin = Math.abs(pointsA - pointsB);
  const marginMultiplier = 0.5 + roundMargin / 6;

  if (sameOpponentMultiplier === 0) {
    return {
      pointsA,
      pointsB,
      scoreLabel,
      outcome: aWon ? 'A_WIN' : 'B_WIN',
      kFactorA,
      kFactorB,
      expectedA,
      expectedB,
      marginMultiplier,
      sameOpponentMultiplier,
      priorMatches24h,
      eloBeforeA,
      eloBeforeB,
      deltaA: 0,
      deltaB: 0,
      eloAfterA: eloBeforeA,
      eloAfterB: eloBeforeB,
    };
  }

  const expectedWinner = aWon ? expectedA : expectedB;
  const kWinner = aWon ? kFactorA : kFactorB;
  const kLoser = aWon ? kFactorB : kFactorA;

  // Guaranteed Positive Win: Winner NEVER loses Elo at any Elo gap
  const deltaWinner = Math.max(
    1,
    Math.round(
      kWinner * (1 - expectedWinner) * marginMultiplier * sameOpponentMultiplier,
    ),
  );
  const deltaLoser = -Math.max(
    1,
    Math.round(
      kLoser * (1 - expectedWinner) * marginMultiplier * sameOpponentMultiplier,
    ),
  );

  const deltaA = aWon ? deltaWinner : deltaLoser;
  const deltaB = aWon ? deltaLoser : deltaWinner;

  return {
    pointsA,
    pointsB,
    scoreLabel,
    outcome: aWon ? 'A_WIN' : 'B_WIN',
    kFactorA,
    kFactorB,
    expectedA,
    expectedB,
    marginMultiplier,
    sameOpponentMultiplier,
    priorMatches24h,
    eloBeforeA,
    eloBeforeB,
    deltaA,
    deltaB,
    eloAfterA: Math.max(MIN_ELO_FLOOR, eloBeforeA + deltaA),
    eloAfterB: Math.max(MIN_ELO_FLOOR, eloBeforeB + deltaB),
  };
}

function toOutcomePreview(result: AaclMatchEloResult): MatchStakesOutcomePreview {
  return {
    scoreLabel: result.scoreLabel,
    pointsA: result.pointsA,
    pointsB: result.pointsB,
    deltaA: result.deltaA,
    deltaB: result.deltaB,
    eloAfterA: result.eloAfterA,
    eloAfterB: result.eloAfterB,
  };
}

export function previewMatchStakes(
  playerA: EloPlayerSnapshot,
  playerB: EloPlayerSnapshot,
  priorMatches24h = 0,
): MatchStakesPreview {
  const kFactorA = getPlayerKFactor(playerA.rankedMatchesPlayed);
  const kFactorB = getPlayerKFactor(playerB.rankedMatchesPlayed);
  const expectedA = calculateExpectedScore(playerA.elo, playerB.elo);
  const expectedB = 1 - expectedA;
  const sameOpponentMultiplier = getSameOpponentMultiplier(priorMatches24h);

  const win3_0 = calculateAaclMatchElo(playerA, playerB, 3, 0, priorMatches24h);
  const win2_1 = calculateAaclMatchElo(playerA, playerB, 2, 1, priorMatches24h);
  const loss1_2 = calculateAaclMatchElo(playerA, playerB, 1, 2, priorMatches24h);
  const loss0_3 = calculateAaclMatchElo(playerA, playerB, 0, 3, priorMatches24h);
  const draw1_5: MatchStakesOutcomePreview = {
    scoreLabel: '1.5-1.5',
    pointsA: 1.5,
    pointsB: 1.5,
    deltaA: 0,
    deltaB: 0,
    eloAfterA: Math.max(MIN_ELO_FLOOR, Math.round(playerA.elo)),
    eloAfterB: Math.max(MIN_ELO_FLOOR, Math.round(playerB.elo)),
  };

  return {
    eloGap: Math.abs(Math.round(playerA.elo) - Math.round(playerB.elo)),
    priorMatches24h,
    sameOpponentMultiplier,
    multiplierPercent: Math.round(sameOpponentMultiplier * 100),
    isBlockedByDailyLimit: priorMatches24h >= MAX_DAILY_MATCHES_SAME_OPPONENT,
    kFactorA,
    kFactorB,
    expectedA,
    expectedB,
    outcomes: {
      win3_0: toOutcomePreview(win3_0),
      win2_1: toOutcomePreview(win2_1),
      draw1_5,
      loss1_2: toOutcomePreview(loss1_2),
      loss0_3: toOutcomePreview(loss0_3),
    },
  };
}

export function calculateForfeitPenalty(
  winner: EloPlayerSnapshot,
  offender: EloPlayerSnapshot,
  priorMatches24h = 0,
  minPenaltyTotal = 25,
): ForfeitPenaltyResult {
  if (!Number.isInteger(minPenaltyTotal) || minPenaltyTotal < 0) {
    throw new ValidationError('minPenaltyTotal must be a non-negative integer.');
  }

  const normalThreeZero = calculateAaclMatchElo(
    winner,
    offender,
    3,
    0,
    priorMatches24h,
  );

  // Non-offending opponent ONLY receives normal 3-0 Elo gain (never receives penalty Elo)
  const normalWinnerDelta = normalThreeZero.deltaA;
  const normalOffenderDelta = normalThreeZero.deltaB;

  const normalLossAbs = Math.abs(normalOffenderDelta);
  const totalOffenderLossAbs = Math.max(normalLossAbs, minPenaltyTotal);
  const extraBurnedElo = totalOffenderLossAbs - normalLossAbs;
  const offenderTotalDelta = -totalOffenderLossAbs;

  return {
    normalWinnerDelta,
    normalOffenderDelta,
    extraBurnedElo,
    offenderTotalDelta,
    winnerEloBefore: normalThreeZero.eloBeforeA,
    winnerEloAfter: Math.max(
      MIN_ELO_FLOOR,
      normalThreeZero.eloBeforeA + normalWinnerDelta,
    ),
    offenderEloBefore: normalThreeZero.eloBeforeB,
    offenderEloAfter: Math.max(
      MIN_ELO_FLOOR,
      normalThreeZero.eloBeforeB + offenderTotalDelta,
    ),
    sameOpponentMultiplier: normalThreeZero.sameOpponentMultiplier,
  };
}

export function formatSignedElo(delta: number): string {
  if (delta > 0) return `+${delta}`;
  return `${delta}`;
}
