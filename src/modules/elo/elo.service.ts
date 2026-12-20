import { randomUUID } from 'node:crypto';
import type {
  EloLedger,
  Match,
  MatchResultSource,
  MatchStatus,
  PlayerProfile,
} from '@prisma/client';
import { AuthorizationError, ConflictError, ValidationError } from '../../shared/errors.js';
import type { StaffAuditService } from '../security/audit.service.js';
import type {
  ActorIdentity,
  RbacGuildPolicy,
  RbacService,
} from '../security/rbac.service.js';
import {
  MIN_ELO_FLOOR,
  PLACEMENT_MATCH_THRESHOLD,
  calculateAaclMatchElo,
  calculateForfeitPenalty,
  getPlayerKFactor,
  previewMatchStakes,
  type MatchStakesPreview,
} from './aacl-elo-calculator.js';
import {
  formatRankDisplay,
  getNextRankProgress,
  resolveRankForElo,
  type RankSyncOutcome,
  type RankSyncService,
  type RankTierDefinition,
} from './rank-sync.service.js';
import {
  evaluateStreakTransition,
  type StreakConfig,
  type StreakService,
} from '../streaks/streak.service.js';
import type { EloStore } from './elo.store.js';
import {
  computeSeasonBadges,
  type PlayerHypeSnapshot,
} from './hype.utils.js';

export interface EloGuildPolicy {
  guildId: string;
  currentSeasonNumber: number;
  leaverPenaltyTotalElo: number;
  maxRoleId?: string | null;
  streakConfig: StreakConfig;
  rbacPolicy: RbacGuildPolicy;
}

export interface ApplyRankedMatchOutcomeInput {
  guildId: string;
  matchId: string;
  matchCode: string;
  playerADiscordId: string;
  playerBDiscordId: string;
  pointsA: number;
  pointsB: number;
  priorMatches24h?: number;
  forfeitOffenderDiscordId?: string;
  actorDiscordId?: string | null;
  note?: string | null;
  now?: Date;
}

export interface ApplyRankedMatchOutcomeResult {
  alreadyApplied: boolean;
  matchId: string;
  matchCode: string;
  playerADiscordId: string;
  playerBDiscordId: string;
  eloBeforeA: number;
  eloAfterA: number;
  deltaA: number;
  burnedPenaltyA: number;
  eloBeforeB: number;
  eloAfterB: number;
  deltaB: number;
  burnedPenaltyB: number;
  rankSyncA?: RankSyncOutcome;
  rankSyncB?: RankSyncOutcome;
  streakAnnouncement?: { milestonePosted: boolean; breakerPosted: boolean };
  kingslayerAwarded?: {
    winnerDiscordId: string;
    loserDiscordId: string;
    brokenStreakCount: number;
  };
}

export interface PlayerEloSummary {
  profile: PlayerProfile;
  currentRank: RankTierDefinition;
  peakRank: RankTierDefinition;
  nextRank: RankTierDefinition | null;
  eloToNextRank: number | null;
  progressPercent: number;
  kFactor: number;
  isPlacement: boolean;
  winLossRatio: string;
  eloEarnedToday: number;
  recentLedger: EloLedger[];
  hype?: PlayerHypeSnapshot;
}

export function getStartOfUtcDay(now: Date): Date {
  return new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 0, 0, 0, 0),
  );
}

export function formatWinLossRatio(wins: number, losses: number): string {
  if (losses === 0) {
    return wins === 0 ? '0.00' : `${wins.toFixed(2)}`;
  }
  return (wins / losses).toFixed(2);
}

export class EloService {
  constructor(
    private readonly store: EloStore,
    private readonly rankSyncService: RankSyncService,
    private readonly streakService: StreakService,
    private readonly rbacService: RbacService,
    private readonly auditService: StaffAuditService,
    private readonly loadGuildPolicy: (guildId: string) => Promise<EloGuildPolicy>,
  ) {}

  async getRankDefinitions(guildId: string): Promise<RankTierDefinition[]> {
    return this.store.getRankDefinitions(guildId);
  }

  /**
   * Computes signed net Elo earned by a player during the current UTC day (00:00:00Z to now).
   */
  async getEloEarnedToday(
    guildId: string,
    discordId: string,
    now = new Date(),
  ): Promise<number> {
    const startOfDay = getStartOfUtcDay(now);
    return this.store.sumLedgerDeltaSince(guildId, discordId, startOfDay);
  }

  async getPriorMatches24h(
    guildId: string,
    discordIdA: string,
    discordIdB: string,
    now = new Date(),
  ): Promise<number> {
    const since = new Date(now.getTime() - 24 * 60 * 60 * 1000);
    return this.store.countCompletedMatchesBetweenSince(
      guildId,
      discordIdA,
      discordIdB,
      since,
    );
  }

  async previewMatchForPlayers(
    guildId: string,
    playerADiscordId: string,
    playerBDiscordId: string,
    now = new Date(),
  ): Promise<{
    playerA: PlayerProfile;
    playerB: PlayerProfile;
    rankA: RankTierDefinition;
    rankB: RankTierDefinition;
    stakes: MatchStakesPreview;
  }> {
    if (playerADiscordId === playerBDiscordId) {
      throw new ValidationError('You cannot preview a 1v1 match against yourself.');
    }

    const [playerA, playerB, ranks, priorMatches24h] = await Promise.all([
      this.store.findOrCreatePlayer(guildId, playerADiscordId),
      this.store.findOrCreatePlayer(guildId, playerBDiscordId),
      this.store.getRankDefinitions(guildId),
      this.getPriorMatches24h(guildId, playerADiscordId, playerBDiscordId, now),
    ]);

    const stakes = previewMatchStakes(
      { elo: playerA.elo, rankedMatchesPlayed: playerA.rankedMatchesPlayed },
      { elo: playerB.elo, rankedMatchesPlayed: playerB.rankedMatchesPlayed },
      priorMatches24h,
    );

    return {
      playerA,
      playerB,
      rankA: resolveRankForElo(playerA.elo, ranks),
      rankB: resolveRankForElo(playerB.elo, ranks),
      stakes,
    };
  }

  async applyRankedMatchOutcome(
    input: ApplyRankedMatchOutcomeInput,
  ): Promise<ApplyRankedMatchOutcomeResult> {
    const now = input.now ?? new Date();
    const idempotencyKeyA = `match:${input.matchId}:player:${input.playerADiscordId}`;
    const idempotencyKeyB = `match:${input.matchId}:player:${input.playerBDiscordId}`;

    const [policy, ranks, profileA, profileB] = await Promise.all([
      this.loadGuildPolicy(input.guildId),
      this.store.getRankDefinitions(input.guildId),
      this.store.findOrCreatePlayer(input.guildId, input.playerADiscordId),
      this.store.findOrCreatePlayer(input.guildId, input.playerBDiscordId),
    ]);

    const priorMatches24h =
      input.priorMatches24h ??
      (await this.getPriorMatches24h(
        input.guildId,
        input.playerADiscordId,
        input.playerBDiscordId,
        now,
      ));

    const snapA = {
      elo: profileA.elo,
      rankedMatchesPlayed: profileA.rankedMatchesPlayed,
    };
    const snapB = {
      elo: profileB.elo,
      rankedMatchesPlayed: profileB.rankedMatchesPlayed,
    };

    let deltaA: number;
    let deltaB: number;
    let eloAfterA: number;
    let eloAfterB: number;
    let burnedPenaltyA = 0;
    let burnedPenaltyB = 0;
    let outcome: 'A_WIN' | 'B_WIN' | 'DRAW';
    let ledgerReasonA: 'MATCH_RESULT' | 'LEAVER_PENALTY_BURN' = 'MATCH_RESULT';
    let ledgerReasonB: 'MATCH_RESULT' | 'LEAVER_PENALTY_BURN' = 'MATCH_RESULT';

    if (input.forfeitOffenderDiscordId) {
      const aIsOffender =
        input.forfeitOffenderDiscordId === input.playerADiscordId;
      const bIsOffender =
        input.forfeitOffenderDiscordId === input.playerBDiscordId;
      if (!aIsOffender && !bIsOffender) {
        throw new ValidationError(
          'forfeitOffenderDiscordId must match Player A or Player B.',
        );
      }

      if (aIsOffender) {
        const forfeit = calculateForfeitPenalty(
          snapB,
          snapA,
          priorMatches24h,
          policy.leaverPenaltyTotalElo,
        );
        deltaA = forfeit.offenderTotalDelta;
        eloAfterA = forfeit.offenderEloAfter;
        burnedPenaltyA = forfeit.extraBurnedElo;
        ledgerReasonA =
          forfeit.extraBurnedElo > 0 ? 'LEAVER_PENALTY_BURN' : 'MATCH_RESULT';

        deltaB = forfeit.normalWinnerDelta;
        eloAfterB = forfeit.winnerEloAfter;
        outcome = 'B_WIN';
      } else {
        const forfeit = calculateForfeitPenalty(
          snapA,
          snapB,
          priorMatches24h,
          policy.leaverPenaltyTotalElo,
        );
        deltaA = forfeit.normalWinnerDelta;
        eloAfterA = forfeit.winnerEloAfter;

        deltaB = forfeit.offenderTotalDelta;
        eloAfterB = forfeit.offenderEloAfter;
        burnedPenaltyB = forfeit.extraBurnedElo;
        ledgerReasonB =
          forfeit.extraBurnedElo > 0 ? 'LEAVER_PENALTY_BURN' : 'MATCH_RESULT';
        outcome = 'A_WIN';
      }
    } else {
      const calc = calculateAaclMatchElo(
        snapA,
        snapB,
        input.pointsA,
        input.pointsB,
        priorMatches24h,
      );
      deltaA = calc.deltaA;
      deltaB = calc.deltaB;
      eloAfterA = calc.eloAfterA;
      eloAfterB = calc.eloAfterB;
      outcome = calc.outcome;
    }

    const rankBeforeA = resolveRankForElo(profileA.elo, ranks);
    const rankAfterA = resolveRankForElo(eloAfterA, ranks);
    const rankBeforeB = resolveRankForElo(profileB.elo, ranks);
    const rankAfterB = resolveRankForElo(eloAfterB, ranks);

    const peakEloA = Math.max(profileA.peakElo, eloAfterA);
    const peakRankA = resolveRankForElo(peakEloA, ranks);
    const peakEloB = Math.max(profileB.peakElo, eloAfterB);
    const peakRankB = resolveRankForElo(peakEloB, ranks);

    const streakResultA = evaluateStreakTransition({
      result: outcome === 'A_WIN' ? 'WIN' : outcome === 'B_WIN' ? 'LOSS' : 'DRAW',
      previousCurrentStreak: profileA.currentWinStreak,
      previousBestStreak: profileA.bestWinStreak,
      previousStreakStartedAt: profileA.streakStartedAt,
      opponentDiscordId: input.playerBDiscordId,
      config: policy.streakConfig,
      now,
    });

    const streakResultB = evaluateStreakTransition({
      result: outcome === 'B_WIN' ? 'WIN' : outcome === 'A_WIN' ? 'LOSS' : 'DRAW',
      previousCurrentStreak: profileB.currentWinStreak,
      previousBestStreak: profileB.bestWinStreak,
      previousStreakStartedAt: profileB.streakStartedAt,
      opponentDiscordId: input.playerADiscordId,
      config: policy.streakConfig,
      now,
    });

    const commit = await this.store.commitMatchOutcomeTx({
      guildId: input.guildId,
      playerAMutation: {
        discordId: input.playerADiscordId,
        eloAfter: eloAfterA,
        peakElo: peakEloA,
        currentRankCode: rankAfterA.code,
        peakRankCode: peakRankA.code,
        rankedMatchesPlayed: profileA.rankedMatchesPlayed + 1,
        wins: profileA.wins + (outcome === 'A_WIN' ? 1 : 0),
        losses: profileA.losses + (outcome === 'B_WIN' ? 1 : 0),
        draws: profileA.draws + (outcome === 'DRAW' ? 1 : 0),
        currentWinStreak: streakResultA.newCurrentWinStreak,
        bestWinStreak: streakResultA.newBestWinStreak,
        streakStartedAt: streakResultA.newStreakStartedAt,
        lastStreakBrokenByDiscordId:
          streakResultA.lastStreakBrokenByDiscordId ??
          profileA.lastStreakBrokenByDiscordId,
        incrementKingslayer:
          outcome === 'A_WIN' && streakResultB.kingslayerBrokenStreak !== null,
        lastMatchAt: now,
      },
      playerBMutation: {
        discordId: input.playerBDiscordId,
        eloAfter: eloAfterB,
        peakElo: peakEloB,
        currentRankCode: rankAfterB.code,
        peakRankCode: peakRankB.code,
        rankedMatchesPlayed: profileB.rankedMatchesPlayed + 1,
        wins: profileB.wins + (outcome === 'B_WIN' ? 1 : 0),
        losses: profileB.losses + (outcome === 'A_WIN' ? 1 : 0),
        draws: profileB.draws + (outcome === 'DRAW' ? 1 : 0),
        currentWinStreak: streakResultB.newCurrentWinStreak,
        bestWinStreak: streakResultB.newBestWinStreak,
        streakStartedAt: streakResultB.newStreakStartedAt,
        lastStreakBrokenByDiscordId:
          streakResultB.lastStreakBrokenByDiscordId ??
          profileB.lastStreakBrokenByDiscordId,
        incrementKingslayer:
          outcome === 'B_WIN' && streakResultA.kingslayerBrokenStreak !== null,
        lastMatchAt: now,
      },
      ledgerA: {
        idempotencyKey: idempotencyKeyA,
        guildId: input.guildId,
        seasonNumber: policy.currentSeasonNumber,
        discordId: input.playerADiscordId,
        matchId: input.matchId,
        reason: ledgerReasonA,
        eloBefore: profileA.elo,
        delta: deltaA,
        eloAfter: eloAfterA,
        burnedPenaltyDelta: burnedPenaltyA,
        rankBefore: rankBeforeA.code,
        rankAfter: rankAfterA.code,
        actorDiscordId: input.actorDiscordId ?? null,
        note: input.note ?? `Match ${input.matchCode} (${input.pointsA}-${input.pointsB})`,
      },
      ledgerB: {
        idempotencyKey: idempotencyKeyB,
        guildId: input.guildId,
        seasonNumber: policy.currentSeasonNumber,
        discordId: input.playerBDiscordId,
        matchId: input.matchId,
        reason: ledgerReasonB,
        eloBefore: profileB.elo,
        delta: deltaB,
        eloAfter: eloAfterB,
        burnedPenaltyDelta: burnedPenaltyB,
        rankBefore: rankBeforeB.code,
        rankAfter: rankAfterB.code,
        actorDiscordId: input.actorDiscordId ?? null,
        note: input.note ?? `Match ${input.matchCode} (${input.pointsB}-${input.pointsA})`,
      },
    });

    if (commit.alreadyApplied) {
      return {
        alreadyApplied: true,
        matchId: input.matchId,
        matchCode: input.matchCode,
        playerADiscordId: input.playerADiscordId,
        playerBDiscordId: input.playerBDiscordId,
        eloBeforeA: commit.ledgerA?.eloBefore ?? profileA.elo,
        eloAfterA: commit.ledgerA?.eloAfter ?? profileA.elo,
        deltaA: commit.ledgerA?.delta ?? 0,
        burnedPenaltyA: commit.ledgerA?.burnedPenaltyDelta ?? 0,
        eloBeforeB: commit.ledgerB?.eloBefore ?? profileB.elo,
        eloAfterB: commit.ledgerB?.eloAfter ?? profileB.elo,
        deltaB: commit.ledgerB?.delta ?? 0,
        burnedPenaltyB: commit.ledgerB?.burnedPenaltyDelta ?? 0,
      };
    }

    const [rankSyncA, rankSyncB] = await Promise.all([
      this.rankSyncService.syncPlayerRankRole({
        guildId: input.guildId,
        discordId: input.playerADiscordId,
        previousElo: profileA.elo,
        newElo: eloAfterA,
        ranks,
        maxRoleId: policy.maxRoleId,
      }),
      this.rankSyncService.syncPlayerRankRole({
        guildId: input.guildId,
        discordId: input.playerBDiscordId,
        previousElo: profileB.elo,
        newElo: eloAfterB,
        ranks,
        maxRoleId: policy.maxRoleId,
      }),
    ]);

    let streakAnnouncement:
      | { milestonePosted: boolean; breakerPosted: boolean }
      | undefined;
    let kingslayerAwarded:
      | { winnerDiscordId: string; loserDiscordId: string; brokenStreakCount: number }
      | undefined;

    if (outcome !== 'DRAW') {
      const aWon = outcome === 'A_WIN';
      const winnerProfile = aWon ? commit.profileA : commit.profileB;
      const loserProfile = aWon ? commit.profileB : commit.profileA;
      const winnerRank = aWon ? rankAfterA : rankAfterB;
      const winnerStreakResult = aWon ? streakResultA : streakResultB;
      const loserStreakResult = aWon ? streakResultB : streakResultA;

      if (loserStreakResult.kingslayerBrokenStreak !== null) {
        kingslayerAwarded = {
          winnerDiscordId: winnerProfile.discordId,
          loserDiscordId: loserProfile.discordId,
          brokenStreakCount: loserStreakResult.kingslayerBrokenStreak,
        };
      }

      streakAnnouncement = await this.streakService.publishMatchStreakEvents({
        guildId: input.guildId,
        config: policy.streakConfig,
        matchCode: input.matchCode,
        winner: {
          discordId: winnerProfile.discordId,
          robloxUsername: winnerProfile.robloxUsername,
          currentWinStreak: winnerProfile.currentWinStreak,
          bestWinStreak: winnerProfile.bestWinStreak,
          streakStartedAt: winnerProfile.streakStartedAt,
          eloAfter: winnerProfile.elo,
          rankDisplay: formatRankDisplay(winnerRank),
        },
        loser: {
          discordId: loserProfile.discordId,
          robloxUsername: loserProfile.robloxUsername,
          brokenStreakCount:
            loserStreakResult.brokenStreakCount ??
            loserStreakResult.kingslayerBrokenStreak,
        },
        winnerMilestoneHit: winnerStreakResult.milestoneHit,
      });
    }

    return {
      alreadyApplied: false,
      matchId: input.matchId,
      matchCode: input.matchCode,
      playerADiscordId: input.playerADiscordId,
      playerBDiscordId: input.playerBDiscordId,
      eloBeforeA: profileA.elo,
      eloAfterA,
      deltaA,
      burnedPenaltyA,
      eloBeforeB: profileB.elo,
      eloAfterB,
      deltaB,
      burnedPenaltyB,
      rankSyncA,
      rankSyncB,
      streakAnnouncement,
      ...(kingslayerAwarded ? { kingslayerAwarded } : {}),
    };
  }

  async applyMatchOutcomeWithAtomicClaim(params: {
    input: ApplyRankedMatchOutcomeInput;
    expectedStatuses: readonly MatchStatus[];
    nextStatus: 'COMPLETED' | 'FORFEITED';
    matchUpdate: {
      confirmedByDiscordId?: string | null;
      submittedByDiscordId?: string | null;
      pointsA: number;
      pointsB: number;
      winnerDiscordId: string | null;
      resultSource: MatchResultSource;
      confirmTimerPaused?: boolean;
      completedAt: Date;
    };
  }): Promise<
    | { claimed: false }
    | { claimed: true; match: Match; eloOutcome: ApplyRankedMatchOutcomeResult }
  > {
    if (!this.store.finalizeMatchAndEloAtomicTx) {
      return { claimed: false };
    }
    const { input } = params;
    const now = input.now ?? new Date();
    const idempotencyKeyA = `match:${input.matchId}:player:${input.playerADiscordId}`;
    const idempotencyKeyB = `match:${input.matchId}:player:${input.playerBDiscordId}`;

    const [policy, ranks] = await Promise.all([
      this.loadGuildPolicy(input.guildId),
      this.store.getRankDefinitions(input.guildId),
    ]);

    const priorMatches24h =
      input.priorMatches24h ??
      (await this.getPriorMatches24h(
        input.guildId,
        input.playerADiscordId,
        input.playerBDiscordId,
        now,
      ));

    const captured: {
      streakA: ReturnType<typeof evaluateStreakTransition> | null;
      streakB: ReturnType<typeof evaluateStreakTransition> | null;
      rankAfterA: RankTierDefinition | null;
      rankAfterB: RankTierDefinition | null;
    } = {
      streakA: null,
      streakB: null,
      rankAfterA: null,
      rankAfterB: null,
    };

    const txRes = await this.store.finalizeMatchAndEloAtomicTx({
      guildId: input.guildId,
      matchId: input.matchId,
      expectedStatuses: params.expectedStatuses,
      nextStatus: params.nextStatus,
      matchUpdate: params.matchUpdate,
      playerADiscordId: input.playerADiscordId,
      playerBDiscordId: input.playerBDiscordId,
      compute: (profileA, profileB) => {
        const snapA = {
          elo: profileA.elo,
          rankedMatchesPlayed: profileA.rankedMatchesPlayed,
        };
        const snapB = {
          elo: profileB.elo,
          rankedMatchesPlayed: profileB.rankedMatchesPlayed,
        };

        let deltaA: number;
        let deltaB: number;
        let eloAfterA: number;
        let eloAfterB: number;
        let burnedPenaltyA = 0;
        let burnedPenaltyB = 0;
        let outcome: 'A_WIN' | 'B_WIN' | 'DRAW';
        let ledgerReasonA: 'MATCH_RESULT' | 'LEAVER_PENALTY_BURN' = 'MATCH_RESULT';
        let ledgerReasonB: 'MATCH_RESULT' | 'LEAVER_PENALTY_BURN' = 'MATCH_RESULT';

        if (input.forfeitOffenderDiscordId) {
          const aIsOffender =
            input.forfeitOffenderDiscordId === input.playerADiscordId;
          if (aIsOffender) {
            const forfeit = calculateForfeitPenalty(
              snapB,
              snapA,
              priorMatches24h,
              policy.leaverPenaltyTotalElo,
            );
            deltaA = forfeit.offenderTotalDelta;
            eloAfterA = forfeit.offenderEloAfter;
            burnedPenaltyA = forfeit.extraBurnedElo;
            ledgerReasonA =
              forfeit.extraBurnedElo > 0 ? 'LEAVER_PENALTY_BURN' : 'MATCH_RESULT';
            deltaB = forfeit.normalWinnerDelta;
            eloAfterB = forfeit.winnerEloAfter;
            outcome = 'B_WIN';
          } else {
            const forfeit = calculateForfeitPenalty(
              snapA,
              snapB,
              priorMatches24h,
              policy.leaverPenaltyTotalElo,
            );
            deltaA = forfeit.normalWinnerDelta;
            eloAfterA = forfeit.winnerEloAfter;
            deltaB = forfeit.offenderTotalDelta;
            eloAfterB = forfeit.offenderEloAfter;
            burnedPenaltyB = forfeit.extraBurnedElo;
            ledgerReasonB =
              forfeit.extraBurnedElo > 0 ? 'LEAVER_PENALTY_BURN' : 'MATCH_RESULT';
            outcome = 'A_WIN';
          }
        } else {
          const calc = calculateAaclMatchElo(
            snapA,
            snapB,
            input.pointsA,
            input.pointsB,
            priorMatches24h,
          );
          deltaA = calc.deltaA;
          deltaB = calc.deltaB;
          eloAfterA = calc.eloAfterA;
          eloAfterB = calc.eloAfterB;
          outcome = calc.outcome;
        }

        const rankBeforeA = resolveRankForElo(profileA.elo, ranks);
        const rankAfterA = resolveRankForElo(eloAfterA, ranks);
        const rankBeforeB = resolveRankForElo(profileB.elo, ranks);
        const rankAfterB = resolveRankForElo(eloAfterB, ranks);
        captured.rankAfterA = rankAfterA;
        captured.rankAfterB = rankAfterB;

        const peakEloA = Math.max(profileA.peakElo, eloAfterA);
        const peakRankA = resolveRankForElo(peakEloA, ranks);
        const peakEloB = Math.max(profileB.peakElo, eloAfterB);
        const peakRankB = resolveRankForElo(peakEloB, ranks);

        const streakResultA = evaluateStreakTransition({
          result: outcome === 'A_WIN' ? 'WIN' : outcome === 'B_WIN' ? 'LOSS' : 'DRAW',
          previousCurrentStreak: profileA.currentWinStreak,
          previousBestStreak: profileA.bestWinStreak,
          previousStreakStartedAt: profileA.streakStartedAt,
          opponentDiscordId: input.playerBDiscordId,
          config: policy.streakConfig,
          now,
        });
        const streakResultB = evaluateStreakTransition({
          result: outcome === 'B_WIN' ? 'WIN' : outcome === 'A_WIN' ? 'LOSS' : 'DRAW',
          previousCurrentStreak: profileB.currentWinStreak,
          previousBestStreak: profileB.bestWinStreak,
          previousStreakStartedAt: profileB.streakStartedAt,
          opponentDiscordId: input.playerADiscordId,
          config: policy.streakConfig,
          now,
        });
        captured.streakA = streakResultA;
        captured.streakB = streakResultB;

        return {
          deltaA,
          deltaB,
          eloAfterA,
          eloAfterB,
          burnedPenaltyA,
          burnedPenaltyB,
          outcome,
          playerAMutation: {
            discordId: input.playerADiscordId,
            eloAfter: eloAfterA,
            peakElo: peakEloA,
            currentRankCode: rankAfterA.code,
            peakRankCode: peakRankA.code,
            rankedMatchesPlayed: profileA.rankedMatchesPlayed + 1,
            wins: profileA.wins + (outcome === 'A_WIN' ? 1 : 0),
            losses: profileA.losses + (outcome === 'B_WIN' ? 1 : 0),
            draws: profileA.draws + (outcome === 'DRAW' ? 1 : 0),
            currentWinStreak: streakResultA.newCurrentWinStreak,
            bestWinStreak: streakResultA.newBestWinStreak,
            streakStartedAt: streakResultA.newStreakStartedAt,
            lastStreakBrokenByDiscordId:
              streakResultA.lastStreakBrokenByDiscordId ??
              profileA.lastStreakBrokenByDiscordId,
            incrementKingslayer:
              outcome === 'A_WIN' && streakResultB.kingslayerBrokenStreak !== null,
            lastMatchAt: now,
          },
          playerBMutation: {
            discordId: input.playerBDiscordId,
            eloAfter: eloAfterB,
            peakElo: peakEloB,
            currentRankCode: rankAfterB.code,
            peakRankCode: peakRankB.code,
            rankedMatchesPlayed: profileB.rankedMatchesPlayed + 1,
            wins: profileB.wins + (outcome === 'B_WIN' ? 1 : 0),
            losses: profileB.losses + (outcome === 'A_WIN' ? 1 : 0),
            draws: profileB.draws + (outcome === 'DRAW' ? 1 : 0),
            currentWinStreak: streakResultB.newCurrentWinStreak,
            bestWinStreak: streakResultB.newBestWinStreak,
            streakStartedAt: streakResultB.newStreakStartedAt,
            lastStreakBrokenByDiscordId:
              streakResultB.lastStreakBrokenByDiscordId ??
              profileB.lastStreakBrokenByDiscordId,
            incrementKingslayer:
              outcome === 'B_WIN' && streakResultA.kingslayerBrokenStreak !== null,
            lastMatchAt: now,
          },
          ledgerA: {
            idempotencyKey: idempotencyKeyA,
            guildId: input.guildId,
            seasonNumber: policy.currentSeasonNumber,
            discordId: input.playerADiscordId,
            matchId: input.matchId,
            reason: ledgerReasonA,
            eloBefore: profileA.elo,
            delta: deltaA,
            eloAfter: eloAfterA,
            burnedPenaltyDelta: burnedPenaltyA,
            rankBefore: rankBeforeA.code,
            rankAfter: rankAfterA.code,
            actorDiscordId: input.actorDiscordId ?? null,
            note: input.note ?? `Match ${input.matchCode} (${input.pointsA}-${input.pointsB})`,
          },
          ledgerB: {
            idempotencyKey: idempotencyKeyB,
            guildId: input.guildId,
            seasonNumber: policy.currentSeasonNumber,
            discordId: input.playerBDiscordId,
            matchId: input.matchId,
            reason: ledgerReasonB,
            eloBefore: profileB.elo,
            delta: deltaB,
            eloAfter: eloAfterB,
            burnedPenaltyDelta: burnedPenaltyB,
            rankBefore: rankBeforeB.code,
            rankAfter: rankAfterB.code,
            actorDiscordId: input.actorDiscordId ?? null,
            note: input.note ?? `Match ${input.matchCode} (${input.pointsB}-${input.pointsA})`,
          },
        };
      },
    });

    if (!txRes.claimed) {
      return { claimed: false };
    }

    if (txRes.alreadyApplied) {
      return {
        claimed: true,
        match: txRes.match,
        eloOutcome: {
          alreadyApplied: true,
          matchId: input.matchId,
          matchCode: input.matchCode,
          playerADiscordId: input.playerADiscordId,
          playerBDiscordId: input.playerBDiscordId,
          eloBeforeA: txRes.eloBeforeA,
          eloAfterA: txRes.eloAfterA,
          deltaA: txRes.deltaA,
          burnedPenaltyA: txRes.burnedPenaltyA,
          eloBeforeB: txRes.eloBeforeB,
          eloAfterB: txRes.eloAfterB,
          deltaB: txRes.deltaB,
          burnedPenaltyB: txRes.burnedPenaltyB,
        },
      };
    }

    const [rankSyncA, rankSyncB] = await Promise.all([
      this.rankSyncService.syncPlayerRankRole({
        guildId: input.guildId,
        discordId: input.playerADiscordId,
        previousElo: txRes.eloBeforeA,
        newElo: txRes.eloAfterA,
        ranks,
        maxRoleId: policy.maxRoleId,
      }),
      this.rankSyncService.syncPlayerRankRole({
        guildId: input.guildId,
        discordId: input.playerBDiscordId,
        previousElo: txRes.eloBeforeB,
        newElo: txRes.eloAfterB,
        ranks,
        maxRoleId: policy.maxRoleId,
      }),
    ]);

    let streakAnnouncement:
      | { milestonePosted: boolean; breakerPosted: boolean }
      | undefined;
    let kingslayerAwarded:
      | { winnerDiscordId: string; loserDiscordId: string; brokenStreakCount: number }
      | undefined;

    if (
      txRes.outcome !== 'DRAW' &&
      captured.streakA &&
      captured.streakB &&
      captured.rankAfterA &&
      captured.rankAfterB
    ) {
      const aWon = txRes.outcome === 'A_WIN';
      const winnerProfile = aWon ? txRes.profileA : txRes.profileB;
      const loserProfile = aWon ? txRes.profileB : txRes.profileA;
      const winnerRank = aWon ? captured.rankAfterA : captured.rankAfterB;
      const winnerStreakResult = aWon ? captured.streakA : captured.streakB;
      const loserStreakResult = aWon ? captured.streakB : captured.streakA;

      if (loserStreakResult.kingslayerBrokenStreak !== null) {
        kingslayerAwarded = {
          winnerDiscordId: winnerProfile.discordId,
          loserDiscordId: loserProfile.discordId,
          brokenStreakCount: loserStreakResult.kingslayerBrokenStreak,
        };
      }

      streakAnnouncement = await this.streakService.publishMatchStreakEvents({
        guildId: input.guildId,
        config: policy.streakConfig,
        matchCode: input.matchCode,
        winner: {
          discordId: winnerProfile.discordId,
          robloxUsername: winnerProfile.robloxUsername,
          currentWinStreak: winnerProfile.currentWinStreak,
          bestWinStreak: winnerProfile.bestWinStreak,
          streakStartedAt: winnerProfile.streakStartedAt,
          eloAfter: winnerProfile.elo,
          rankDisplay: formatRankDisplay(winnerRank),
        },
        loser: {
          discordId: loserProfile.discordId,
          robloxUsername: loserProfile.robloxUsername,
          brokenStreakCount:
            loserStreakResult.brokenStreakCount ??
            loserStreakResult.kingslayerBrokenStreak,
        },
        winnerMilestoneHit: winnerStreakResult.milestoneHit,
      });
    }

    return {
      claimed: true,
      match: txRes.match,
      eloOutcome: {
        alreadyApplied: false,
        matchId: input.matchId,
        matchCode: input.matchCode,
        playerADiscordId: input.playerADiscordId,
        playerBDiscordId: input.playerBDiscordId,
        eloBeforeA: txRes.eloBeforeA,
        eloAfterA: txRes.eloAfterA,
        deltaA: txRes.deltaA,
        burnedPenaltyA: txRes.burnedPenaltyA,
        eloBeforeB: txRes.eloBeforeB,
        eloAfterB: txRes.eloAfterB,
        deltaB: txRes.deltaB,
        burnedPenaltyB: txRes.burnedPenaltyB,
        rankSyncA,
        rankSyncB,
        streakAnnouncement,
        ...(kingslayerAwarded ? { kingslayerAwarded } : {}),
      },
    };
  }

  supportsAtomicMatchClaim(): boolean {
    return typeof this.store.finalizeMatchAndEloAtomicTx === 'function';
  }

  async reverseCompletedMatch(params: {
    guildId: string;
    matchId: string;
    matchCode: string;
    actorDiscordId: string;
    reason: string;
    now?: Date;
    clipReviewStatus?: string;
    clipVerifiedByDiscordId?: string;
  }): Promise<{
    match: Match;
    deltaA: number;
    deltaB: number;
    eloAfterA: number;
    eloAfterB: number;
  }> {
    if (!this.store.reverseCompletedMatchTx) {
      throw new ConflictError(
        'Match reversal store is not configured.',
        'REVERSAL_UNSUPPORTED',
      );
    }
    const now = params.now ?? new Date();
    const ranks = await this.store.getRankDefinitions(params.guildId);
    const res = await this.store.reverseCompletedMatchTx({
      guildId: params.guildId,
      matchId: params.matchId,
      matchCode: params.matchCode,
      actorDiscordId: params.actorDiscordId,
      reason: params.reason,
      ranks,
      now,
      clipReviewStatus: params.clipReviewStatus,
      clipVerifiedByDiscordId: params.clipVerifiedByDiscordId,
    });
    if (!res.reversed) {
      throw new ConflictError(res.error, 'MATCH_REVERSAL_FAILED');
    }

    const policy = await this.loadGuildPolicy(params.guildId);
    await Promise.all([
      this.rankSyncService.syncPlayerRankRole({
        guildId: params.guildId,
        discordId: res.match.playerADiscordId,
        previousElo: res.eloAfterA - res.deltaA,
        newElo: res.eloAfterA,
        ranks,
        maxRoleId: policy.maxRoleId,
      }),
      ...(res.match.playerBDiscordId
        ? [
            this.rankSyncService.syncPlayerRankRole({
              guildId: params.guildId,
              discordId: res.match.playerBDiscordId,
              previousElo: res.eloAfterB - res.deltaB,
              newElo: res.eloAfterB,
              ranks,
              maxRoleId: policy.maxRoleId,
            }),
          ]
        : []),
    ]);

    return {
      match: res.match,
      deltaA: res.deltaA,
      deltaB: res.deltaB,
      eloAfterA: res.eloAfterA,
      eloAfterB: res.eloAfterB,
    };
  }

  async adjustPlayerElo(params: {
    guildId: string;
    actor: ActorIdentity;
    isGuildOwner?: boolean;
    targetDiscordId: string;
    delta: number;
    reason: string;
  }): Promise<{
    profile: PlayerProfile;
    ledger: EloLedger;
    rankSync: RankSyncOutcome;
    actorRole: 'OWNER' | 'FOUNDER' | 'MODERATOR';
  }> {
    const MOD_ELO_CAP = 100;
    if (!Number.isInteger(params.delta) || params.delta === 0) {
      throw new ValidationError('Elo adjustment delta must be a non-zero integer.');
    }
    if (Math.abs(params.delta) > 2000) {
      throw new ValidationError(
        'Elo adjustment delta must be between -2000 and +2000.',
      );
    }

    const policy = await this.loadGuildPolicy(params.guildId);
    const resolvedLevel = this.rbacService.resolveRoleLevel(
      policy.rbacPolicy,
      params.actor,
    );
    const isOwnerOrFounder =
      Boolean(params.isGuildOwner) || resolvedLevel === 'FOUNDER';
    const actorRole: 'OWNER' | 'FOUNDER' | 'MODERATOR' = params.isGuildOwner
      ? 'OWNER'
      : resolvedLevel === 'FOUNDER'
        ? 'FOUNDER'
        : 'MODERATOR';

    if (!isOwnerOrFounder) {
      await this.rbacService.assertAccessLevel(
        policy.rbacPolicy,
        params.actor,
        'MODERATOR',
        'elo-adjust',
      );
    }
    const sanitizedReason = this.rbacService.assertMandatoryReason(params.reason);

    // Moderator Conflict-of-Interest & single-command ±100 limit
    if (actorRole === 'MODERATOR') {
      if (params.targetDiscordId === params.actor.discordId) {
        await this.auditService.record({
          guildId: params.guildId,
          actorDiscordId: params.actor.discordId,
          actorRoleLevel: 'MODERATOR',
          action: 'elo-adjust',
          targetDiscordId: params.targetDiscordId,
          reason: sanitizedReason,
          allowed: false,
          metadata: { requestedDelta: params.delta, actorRole, blockedReason: 'SELF_ADJUST_BLOCKED' },
        });
        throw new AuthorizationError(
          'Moderators cannot adjust their own ELO.',
          'SELF_ADJUST_BLOCKED',
        );
      }
      if (Math.abs(params.delta) > MOD_ELO_CAP) {
        await this.auditService.record({
          guildId: params.guildId,
          actorDiscordId: params.actor.discordId,
          actorRoleLevel: 'MODERATOR',
          action: 'elo-adjust',
          targetDiscordId: params.targetDiscordId,
          reason: sanitizedReason,
          allowed: false,
          metadata: { requestedDelta: params.delta, cap: MOD_ELO_CAP, actorRole, blockedReason: 'MOD_ELO_CAP_EXCEEDED' },
        });
        throw new AuthorizationError(
          `Moderators cannot adjust ELO by more than ±${MOD_ELO_CAP}. Only the Server Owner or Founders can adjust larger amounts.`,
          'MOD_ELO_CAP_EXCEEDED',
        );
      }
    }

    let updatedProfile: PlayerProfile;
    let ledger: EloLedger;
    let eloBefore: number;
    let eloAfter: number;
    let actualDelta: number;
    let rankBefore: RankTierDefinition;
    let rankAfter: RankTierDefinition;

    const ranks = await this.store.getRankDefinitions(params.guildId);
    if (this.store.applyAtomicDeltaAdjustmentTx) {
      let res;
      try {
        res = await this.store.applyAtomicDeltaAdjustmentTx({
          guildId: params.guildId,
          discordId: params.targetDiscordId,
          delta: params.delta,
          minEloFloor: MIN_ELO_FLOOR,
          ranks,
          seasonNumber: policy.currentSeasonNumber,
          idempotencyKey: `staff-adjust:${randomUUID()}`,
          reason: 'STAFF_ADJUSTMENT',
          actorDiscordId: params.actor.discordId,
          actorRole,
          enforceModeratorCap: actorRole === 'MODERATOR' ? MOD_ELO_CAP : undefined,
          note: sanitizedReason,
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : '';
        if (msg.startsWith('MOD_ELO_CAP_POS:')) {
          const [, used = '0', left = '0', cap = String(MOD_ELO_CAP)] = msg.split(':');
          await this.auditService.record({
            guildId: params.guildId,
            actorDiscordId: params.actor.discordId,
            actorRoleLevel: 'MODERATOR',
            action: 'elo-adjust',
            targetDiscordId: params.targetDiscordId,
            reason: sanitizedReason,
            allowed: false,
            metadata: { requestedDelta: params.delta, used: Number(used), left: Number(left), actorRole, blockedReason: 'MOD_ELO_CAP_POS' },
          });
          throw new AuthorizationError(
            `Moderator positive ELO cap reached for <@${params.targetDiscordId}> (${used}/${cap} used, ${left} left). Only the Server Owner or Founders can add more.`,
            'MOD_ELO_CAP_POS',
          );
        }
        if (msg.startsWith('MOD_ELO_CAP_NEG:')) {
          const [, used = '0', left = '0', cap = String(MOD_ELO_CAP)] = msg.split(':');
          await this.auditService.record({
            guildId: params.guildId,
            actorDiscordId: params.actor.discordId,
            actorRoleLevel: 'MODERATOR',
            action: 'elo-adjust',
            targetDiscordId: params.targetDiscordId,
            reason: sanitizedReason,
            allowed: false,
            metadata: { requestedDelta: params.delta, used: Number(used), left: Number(left), actorRole, blockedReason: 'MOD_ELO_CAP_NEG' },
          });
          throw new AuthorizationError(
            `Moderator negative ELO cap reached for <@${params.targetDiscordId}> (${used}/${cap} removed, ${left} left). Only the Server Owner or Founders can deduct more.`,
            'MOD_ELO_CAP_NEG',
          );
        }
        throw err;
      }
      updatedProfile = res.profile;
      ledger = res.ledger;
      eloBefore = res.eloBefore;
      eloAfter = res.eloAfter;
      actualDelta = res.ledger.delta;
      rankBefore = resolveRankForElo(eloBefore, ranks);
      rankAfter = resolveRankForElo(eloAfter, ranks);
    } else {
      if (actorRole === 'MODERATOR' && this.store.getModeratorEloTotals) {
        const totals = await this.store.getModeratorEloTotals(
          params.guildId,
          params.targetDiscordId,
        );
        if (params.delta > 0 && totals.added + params.delta > MOD_ELO_CAP) {
          const left = Math.max(0, MOD_ELO_CAP - totals.added);
          throw new AuthorizationError(
            `Moderator positive ELO cap reached for <@${params.targetDiscordId}> (${totals.added}/${MOD_ELO_CAP} used, ${left} left). Only the Server Owner or Founders can add more.`,
            'MOD_ELO_CAP_POS',
          );
        }
        if (params.delta < 0 && totals.removed + Math.abs(params.delta) > MOD_ELO_CAP) {
          const left = Math.max(0, MOD_ELO_CAP - totals.removed);
          throw new AuthorizationError(
            `Moderator negative ELO cap reached for <@${params.targetDiscordId}> (${totals.removed}/${MOD_ELO_CAP} removed, ${left} left). Only the Server Owner or Founders can deduct more.`,
            'MOD_ELO_CAP_NEG',
          );
        }
      }
      const profile = await this.store.findOrCreatePlayer(
        params.guildId,
        params.targetDiscordId,
      );

      eloBefore = profile.elo;
      eloAfter = Math.max(MIN_ELO_FLOOR, eloBefore + params.delta);
      actualDelta = eloAfter - eloBefore;
      rankBefore = resolveRankForElo(eloBefore, ranks);
      rankAfter = resolveRankForElo(eloAfter, ranks);
      const peakElo = Math.max(profile.peakElo, eloAfter);
      const peakRank = resolveRankForElo(peakElo, ranks);

      const committed = await this.store.commitStaffAdjustmentTx({
        guildId: params.guildId,
        discordId: params.targetDiscordId,
        eloAfter,
        peakElo,
        currentRankCode: rankAfter.code,
        peakRankCode: peakRank.code,
        ledger: {
          idempotencyKey: `staff-adjust:${randomUUID()}`,
          guildId: params.guildId,
          seasonNumber: policy.currentSeasonNumber,
          discordId: params.targetDiscordId,
          matchId: null,
          reason: 'STAFF_ADJUSTMENT',
          eloBefore,
          delta: actualDelta,
          eloAfter,
          burnedPenaltyDelta: 0,
          rankBefore: rankBefore.code,
          rankAfter: rankAfter.code,
          actorDiscordId: params.actor.discordId,
          actorRole,
          note: sanitizedReason,
        },
      });
      updatedProfile = committed.profile;
      ledger = committed.ledger;
    }

    await this.auditService.record({
      guildId: params.guildId,
      actorDiscordId: params.actor.discordId,
      actorRoleLevel: actorRole === 'MODERATOR' ? 'MODERATOR' : 'FOUNDER',
      action: 'elo-adjust',
      targetDiscordId: params.targetDiscordId,
      targetEntityId: ledger.id,
      reason: sanitizedReason,
      allowed: true,
      metadata: {
        actorRole,
        requestedDelta: params.delta,
        actualDelta,
        eloBefore,
        eloAfter,
        rankBefore: rankBefore.code,
        rankAfter: rankAfter.code,
      },
    });

    const rankSync = await this.rankSyncService.syncPlayerRankRole({
      guildId: params.guildId,
      discordId: params.targetDiscordId,
      previousElo: eloBefore,
      newElo: eloAfter,
      ranks,
      maxRoleId: policy.maxRoleId,
    });

    return { profile: updatedProfile, ledger, rankSync, actorRole };
  }

  /**
   * Internal penalty helper (called by ModerationService AFTER Zero-Trust RBAC + rate limit checks).
   */
  async applyPenaltyEloDelta(params: {
    guildId: string;
    actorDiscordId: string;
    targetDiscordId: string;
    delta: number;
    reason: string;
  }): Promise<{
    profile: PlayerProfile;
    ledger: EloLedger;
    rankSync: RankSyncOutcome;
  }> {
    const policy = await this.loadGuildPolicy(params.guildId);
    const ranks = await this.store.getRankDefinitions(params.guildId);
    let updatedProfile: PlayerProfile;
    let ledger: EloLedger;
    let eloBefore: number;
    let eloAfter: number;

    if (this.store.applyAtomicDeltaAdjustmentTx) {
      const res = await this.store.applyAtomicDeltaAdjustmentTx({
        guildId: params.guildId,
        discordId: params.targetDiscordId,
        delta: params.delta,
        minEloFloor: MIN_ELO_FLOOR,
        ranks,
        seasonNumber: policy.currentSeasonNumber,
        idempotencyKey: `penalty-adjust:${randomUUID()}`,
        reason: 'STAFF_ADJUSTMENT',
        actorDiscordId: params.actorDiscordId,
        note: params.reason,
        isPenaltyBurn: true,
      });
      updatedProfile = res.profile;
      ledger = res.ledger;
      eloBefore = res.eloBefore;
      eloAfter = res.eloAfter;
    } else {
      const profile = await this.store.findOrCreatePlayer(
        params.guildId,
        params.targetDiscordId,
      );
      eloBefore = profile.elo;
      eloAfter = Math.max(MIN_ELO_FLOOR, eloBefore + params.delta);
      const actualDelta = eloAfter - eloBefore;
      const rankBefore = resolveRankForElo(eloBefore, ranks);
      const rankAfter = resolveRankForElo(eloAfter, ranks);
      const peakElo = Math.max(profile.peakElo, eloAfter);
      const peakRank = resolveRankForElo(peakElo, ranks);

      const committed = await this.store.commitStaffAdjustmentTx({
        guildId: params.guildId,
        discordId: params.targetDiscordId,
        eloAfter,
        peakElo,
        currentRankCode: rankAfter.code,
        peakRankCode: peakRank.code,
        ledger: {
          idempotencyKey: `penalty-adjust:${randomUUID()}`,
          guildId: params.guildId,
          seasonNumber: policy.currentSeasonNumber,
          discordId: params.targetDiscordId,
          matchId: null,
          reason: 'STAFF_ADJUSTMENT',
          eloBefore,
          delta: actualDelta,
          eloAfter,
          burnedPenaltyDelta: actualDelta < 0 ? Math.abs(actualDelta) : 0,
          rankBefore: rankBefore.code,
          rankAfter: rankAfter.code,
          actorDiscordId: params.actorDiscordId,
          note: params.reason,
        },
      });
      updatedProfile = committed.profile;
      ledger = committed.ledger;
    }

    const rankSync = await this.rankSyncService.syncPlayerRankRole({
      guildId: params.guildId,
      discordId: params.targetDiscordId,
      previousElo: eloBefore,
      newElo: eloAfter,
      ranks,
      maxRoleId: policy.maxRoleId,
    });

    return { profile: updatedProfile, ledger, rankSync };
  }

  async getPlayerEloSummary(
    guildId: string,
    discordId: string,
    now = new Date(),
  ): Promise<PlayerEloSummary> {
    const [policy, profile, ranks, eloEarnedToday, recent] = await Promise.all([
      this.loadGuildPolicy(guildId),
      this.store.findOrCreatePlayer(guildId, discordId),
      this.store.getRankDefinitions(guildId),
      this.getEloEarnedToday(guildId, discordId, now),
      this.store.listLedgerEntries(guildId, discordId, 0, 5),
    ]);

    const hype: PlayerHypeSnapshot = this.store.getPlayerHypeSnapshot
      ? await this.store.getPlayerHypeSnapshot(
          guildId,
          discordId,
          policy.currentSeasonNumber,
        )
      : {
          rankPosition: null,
          nextTarget: null,
          nemesis: null,
          favoriteTarget: null,
          isSeasonPioneer: false,
          isFirstBlood: false,
          badges: computeSeasonBadges({
            currentWinStreak: profile.currentWinStreak,
            kingslayerCount: profile.kingslayerCount ?? 0,
            isSeasonPioneer: false,
            isFirstBlood: false,
          }),
        };

    const progress = getNextRankProgress(profile.elo, ranks);
    const peakRank = resolveRankForElo(profile.peakElo, ranks);
    const kFactor = getPlayerKFactor(profile.rankedMatchesPlayed);

    return {
      profile,
      currentRank: progress.currentRank,
      peakRank,
      nextRank: progress.nextRank,
      eloToNextRank: progress.eloToNextRank,
      progressPercent: progress.progressPercent,
      kFactor,
      isPlacement: profile.rankedMatchesPlayed < PLACEMENT_MATCH_THRESHOLD,
      winLossRatio: formatWinLossRatio(profile.wins, profile.losses),
      eloEarnedToday,
      recentLedger: recent.items,
      hype,
    };
  }

  async getEloHistoryPage(
    guildId: string,
    discordId: string,
    page = 1,
    pageSize = 10,
  ): Promise<{
    items: EloLedger[];
    page: number;
    totalPages: number;
    total: number;
  }> {
    const safePage = Math.max(1, page);
    const offset = (safePage - 1) * pageSize;
    const { items, total } = await this.store.listLedgerEntries(
      guildId,
      discordId,
      offset,
      pageSize,
    );
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    return { items, page: safePage, totalPages, total };
  }

  async getLeaderboardPage(
    guildId: string,
    page = 1,
    pageSize = 10,
  ): Promise<{
    items: PlayerProfile[];
    ranks: RankTierDefinition[];
    page: number;
    totalPages: number;
    total: number;
  }> {
    const safePage = Math.max(1, page);
    const offset = (safePage - 1) * pageSize;
    const [{ items, total }, ranks] = await Promise.all([
      this.store.listLeaderboard(guildId, offset, pageSize),
      this.store.getRankDefinitions(guildId),
    ]);
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    return { items, ranks, page: safePage, totalPages, total };
  }

  async getStreaksOverview(
    guildId: string,
    limit = 10,
  ): Promise<{
    activeHotStreaks: PlayerProfile[];
    allTimeBestStreaks: PlayerProfile[];
    ranks: RankTierDefinition[];
  }> {
    const [activeHotStreaks, allTimeBestStreaks, ranks] = await Promise.all([
      this.store.listActiveStreaks(guildId, 2, limit),
      this.store.listBestStreaks(guildId, limit),
      this.store.getRankDefinitions(guildId),
    ]);
    return { activeHotStreaks, allTimeBestStreaks, ranks };
  }
}
