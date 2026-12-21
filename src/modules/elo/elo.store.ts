import type {
  EloLedger,
  EloLedgerReason,
  Match,
  MatchResultSource,
  MatchStatus,
  PlayerProfile,
  PrismaClient,
} from '@prisma/client';
import { canonicalPair } from '../matches/match-utils.js';
import {
  DEFAULT_AACL_RANKS,
  type DefaultRankSeed,
} from '../guild/guild-config.service.js';
import {
  getDefaultRankDefinitions,
  resolveRankForElo,
  type RankTierDefinition,
} from './rank-sync.service.js';
import {
  SEASON_PIONEER_LIMIT,
  computeRivalriesFromMatches,
  computeSeasonBadges,
  type PlayerHypeSnapshot,
} from './hype.utils.js';

export interface PlayerEloUpdateMutation {
  discordId: string;
  eloAfter: number;
  peakElo: number;
  currentRankCode: string;
  peakRankCode: string;
  rankedMatchesPlayed: number;
  wins: number;
  losses: number;
  draws: number;
  currentWinStreak: number;
  bestWinStreak: number;
  streakStartedAt: Date | null;
  lastStreakBrokenByDiscordId: string | null;
  incrementKingslayer?: boolean;
  lastMatchAt: Date;
}

export interface LedgerEntryWrite {
  idempotencyKey: string;
  guildId: string;
  seasonNumber: number;
  discordId: string;
  matchId: string | null;
  reason: EloLedgerReason;
  eloBefore: number;
  delta: number;
  eloAfter: number;
  burnedPenaltyDelta: number;
  rankBefore: string;
  rankAfter: string;
  actorDiscordId: string | null;
  actorRole?: string | null;
  note: string | null;
}

export interface EloStore {
  getRankDefinitions(guildId: string): Promise<RankTierDefinition[]>;
  findOrCreatePlayer(guildId: string, discordId: string): Promise<PlayerProfile>;
  findPlayer(guildId: string, discordId: string): Promise<PlayerProfile | null>;
  hasLedgerIdempotencyKey(idempotencyKey: string): Promise<boolean>;
  commitMatchOutcomeTx(params: {
    guildId: string;
    playerAMutation: PlayerEloUpdateMutation;
    playerBMutation: PlayerEloUpdateMutation;
    ledgerA: LedgerEntryWrite;
    ledgerB: LedgerEntryWrite;
  }): Promise<{
    alreadyApplied: boolean;
    profileA: PlayerProfile;
    profileB: PlayerProfile;
    ledgerA?: EloLedger;
    ledgerB?: EloLedger;
  }>;
  commitStaffAdjustmentTx(params: {
    guildId: string;
    discordId: string;
    eloAfter: number;
    peakElo: number;
    currentRankCode: string;
    peakRankCode: string;
    ledger: LedgerEntryWrite;
  }): Promise<{ profile: PlayerProfile; ledger: EloLedger }>;
  getModeratorEloTotals?(
    guildId: string,
    targetDiscordId: string,
  ): Promise<{ added: number; removed: number }>;
  applyAtomicDeltaAdjustmentTx?(params: {
    guildId: string;
    discordId: string;
    delta: number;
    minEloFloor: number;
    ranks: readonly RankTierDefinition[];
    seasonNumber: number;
    idempotencyKey: string;
    reason: EloLedgerReason;
    actorDiscordId: string;
    actorRole?: 'OWNER' | 'FOUNDER' | 'MODERATOR' | null;
    enforceModeratorCap?: number;
    note: string;
    isPenaltyBurn?: boolean;
  }): Promise<{ profile: PlayerProfile; ledger: EloLedger; eloBefore: number; eloAfter: number }>;
  finalizeMatchAndEloAtomicTx?(params: {
    guildId: string;
    matchId: string;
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
    playerADiscordId: string;
    playerBDiscordId: string;
    compute: (
      profileA: PlayerProfile,
      profileB: PlayerProfile,
    ) => {
      playerAMutation: PlayerEloUpdateMutation;
      playerBMutation: PlayerEloUpdateMutation;
      ledgerA: LedgerEntryWrite;
      ledgerB: LedgerEntryWrite;
      deltaA: number;
      deltaB: number;
      eloAfterA: number;
      eloAfterB: number;
      burnedPenaltyA: number;
      burnedPenaltyB: number;
      outcome: 'A_WIN' | 'B_WIN' | 'DRAW';
    };
  }): Promise<
    | { claimed: false }
    | {
        claimed: true;
        alreadyApplied: boolean;
        match: Match;
        profileA: PlayerProfile;
        profileB: PlayerProfile;
        eloBeforeA: number;
        eloBeforeB: number;
        eloAfterA: number;
        eloAfterB: number;
        deltaA: number;
        deltaB: number;
        burnedPenaltyA: number;
        burnedPenaltyB: number;
        outcome: 'A_WIN' | 'B_WIN' | 'DRAW';
        ledgerA?: EloLedger;
        ledgerB?: EloLedger;
      }
  >;
  reverseCompletedMatchTx?(params: {
    guildId: string;
    matchId: string;
    matchCode: string;
    actorDiscordId: string;
    reason: string;
    ranks: readonly RankTierDefinition[];
    now: Date;
    clipReviewStatus?: string;
    clipVerifiedByDiscordId?: string;
  }): Promise<
    | { reversed: false; error: string }
    | {
        reversed: true;
        match: Match;
        deltaA: number;
        deltaB: number;
        eloAfterA: number;
        eloAfterB: number;
      }
  >;
  sumLedgerDeltaSince(
    guildId: string,
    discordId: string,
    since: Date,
  ): Promise<number>;
  countCompletedMatchesBetweenSince(
    guildId: string,
    discordIdA: string,
    discordIdB: string,
    since: Date,
  ): Promise<number>;
  listLedgerEntries(
    guildId: string,
    discordId: string,
    offset: number,
    limit: number,
  ): Promise<{ items: EloLedger[]; total: number }>;
  listLeaderboard(
    guildId: string,
    offset: number,
    limit: number,
  ): Promise<{ items: PlayerProfile[]; total: number }>;
  listActiveStreaks(
    guildId: string,
    minStreak: number,
    limit: number,
  ): Promise<PlayerProfile[]>;
  listBestStreaks(guildId: string, limit: number): Promise<PlayerProfile[]>;
  getPlayerHypeSnapshot?(
    guildId: string,
    discordId: string,
    seasonNumber: number,
  ): Promise<PlayerHypeSnapshot>;
}

function mapDefaultSeeds(seeds: readonly DefaultRankSeed[]): RankTierDefinition[] {
  return seeds.map((s) => ({
    rankNumber: s.rankNumber,
    code: s.code,
    name: s.name,
    minElo: s.minElo,
    maxElo: s.maxElo,
    discordRoleId: null,
    colorHex: s.colorHex,
  }));
}

const MAX_RANK_CACHE_ENTRIES = 100;
const RANK_CACHE_TTL_MS = 30_000;

export class PrismaEloStore implements EloStore {
  private readonly rankCache = new Map<
    string,
    { ranks: RankTierDefinition[]; expiresAt: number }
  >();

  constructor(private readonly prisma: PrismaClient) {}

  invalidateRankCache(guildId?: string): void {
    if (guildId) this.rankCache.delete(guildId);
    else this.rankCache.clear();
  }

  async getRankDefinitions(guildId: string): Promise<RankTierDefinition[]> {
    const nowMs = Date.now();
    const cached = this.rankCache.get(guildId);
    if (cached && cached.expiresAt > nowMs) {
      return cached.ranks;
    }
    const rows = await this.prisma.eloRankDefinition.findMany({
      where: { guildId },
      orderBy: { rankNumber: 'asc' },
    });
    const result: RankTierDefinition[] =
      rows.length === 0
        ? getDefaultRankDefinitions()
        : rows.map((r) => ({
            rankNumber: r.rankNumber,
            code: r.code,
            name: r.name,
            minElo: r.minElo,
            maxElo: r.maxElo,
            discordRoleId: r.discordRoleId,
            colorHex: r.colorHex,
          }));
    if (this.rankCache.size >= MAX_RANK_CACHE_ENTRIES && !this.rankCache.has(guildId)) {
      const oldest = this.rankCache.keys().next().value;
      if (oldest) this.rankCache.delete(oldest);
    }
    this.rankCache.set(guildId, { ranks: result, expiresAt: nowMs + RANK_CACHE_TTL_MS });
    return result;
  }

  async findPlayer(
    guildId: string,
    discordId: string,
  ): Promise<PlayerProfile | null> {
    return this.prisma.playerProfile.findUnique({
      where: { guildId_discordId: { guildId, discordId } },
    });
  }

  async findOrCreatePlayer(
    guildId: string,
    discordId: string,
  ): Promise<PlayerProfile> {
    return this.prisma.playerProfile.upsert({
      where: { guildId_discordId: { guildId, discordId } },
      create: { guildId, discordId },
      update: {},
    });
  }

  async hasLedgerIdempotencyKey(idempotencyKey: string): Promise<boolean> {
    const existing = await this.prisma.eloLedger.findUnique({
      where: { idempotencyKey },
      select: { id: true },
    });
    return existing !== null;
  }

  async commitMatchOutcomeTx(params: {
    guildId: string;
    playerAMutation: PlayerEloUpdateMutation;
    playerBMutation: PlayerEloUpdateMutation;
    ledgerA: LedgerEntryWrite;
    ledgerB: LedgerEntryWrite;
  }): Promise<{
    alreadyApplied: boolean;
    profileA: PlayerProfile;
    profileB: PlayerProfile;
    ledgerA?: EloLedger;
    ledgerB?: EloLedger;
  }> {
    return this.prisma.$transaction(async (tx) => {
      const existingA = await tx.eloLedger.findUnique({
        where: { idempotencyKey: params.ledgerA.idempotencyKey },
      });
      const existingB = await tx.eloLedger.findUnique({
        where: { idempotencyKey: params.ledgerB.idempotencyKey },
      });

      if (existingA || existingB) {
        const [profileA, profileB] = await Promise.all([
          tx.playerProfile.upsert({
            where: {
              guildId_discordId: {
                guildId: params.guildId,
                discordId: params.playerAMutation.discordId,
              },
            },
            create: {
              guildId: params.guildId,
              discordId: params.playerAMutation.discordId,
            },
            update: {},
          }),
          tx.playerProfile.upsert({
            where: {
              guildId_discordId: {
                guildId: params.guildId,
                discordId: params.playerBMutation.discordId,
              },
            },
            create: {
              guildId: params.guildId,
              discordId: params.playerBMutation.discordId,
            },
            update: {},
          }),
        ]);

        return {
          alreadyApplied: true,
          profileA,
          profileB,
          ledgerA: existingA ?? undefined,
          ledgerB: existingB ?? undefined,
        };
      }

      const [profileA, profileB] = await Promise.all([
        tx.playerProfile.upsert({
          where: {
            guildId_discordId: {
              guildId: params.guildId,
              discordId: params.playerAMutation.discordId,
            },
          },
          create: {
            guildId: params.guildId,
            discordId: params.playerAMutation.discordId,
            elo: params.playerAMutation.eloAfter,
            peakElo: params.playerAMutation.peakElo,
            currentRankCode: params.playerAMutation.currentRankCode,
            peakRankCode: params.playerAMutation.peakRankCode,
            rankedMatchesPlayed: params.playerAMutation.rankedMatchesPlayed,
            wins: params.playerAMutation.wins,
            losses: params.playerAMutation.losses,
            draws: params.playerAMutation.draws,
            currentWinStreak: params.playerAMutation.currentWinStreak,
            bestWinStreak: params.playerAMutation.bestWinStreak,
            streakStartedAt: params.playerAMutation.streakStartedAt,
            lastStreakBrokenByDiscordId:
              params.playerAMutation.lastStreakBrokenByDiscordId,
            ...(params.playerAMutation.incrementKingslayer
              ? { kingslayerCount: 1, lastKingslayerAt: params.playerAMutation.lastMatchAt }
              : {}),
            lastMatchAt: params.playerAMutation.lastMatchAt,
          },
          update: {
            elo: params.playerAMutation.eloAfter,
            peakElo: params.playerAMutation.peakElo,
            currentRankCode: params.playerAMutation.currentRankCode,
            peakRankCode: params.playerAMutation.peakRankCode,
            rankedMatchesPlayed: params.playerAMutation.rankedMatchesPlayed,
            wins: params.playerAMutation.wins,
            losses: params.playerAMutation.losses,
            draws: params.playerAMutation.draws,
            currentWinStreak: params.playerAMutation.currentWinStreak,
            bestWinStreak: params.playerAMutation.bestWinStreak,
            streakStartedAt: params.playerAMutation.streakStartedAt,
            lastStreakBrokenByDiscordId:
              params.playerAMutation.lastStreakBrokenByDiscordId,
            ...(params.playerAMutation.incrementKingslayer
              ? {
                  kingslayerCount: { increment: 1 },
                  lastKingslayerAt: params.playerAMutation.lastMatchAt,
                }
              : {}),
            lastMatchAt: params.playerAMutation.lastMatchAt,
          },
        }),
        tx.playerProfile.upsert({
          where: {
            guildId_discordId: {
              guildId: params.guildId,
              discordId: params.playerBMutation.discordId,
            },
          },
          create: {
            guildId: params.guildId,
            discordId: params.playerBMutation.discordId,
            elo: params.playerBMutation.eloAfter,
            peakElo: params.playerBMutation.peakElo,
            currentRankCode: params.playerBMutation.currentRankCode,
            peakRankCode: params.playerBMutation.peakRankCode,
            rankedMatchesPlayed: params.playerBMutation.rankedMatchesPlayed,
            wins: params.playerBMutation.wins,
            losses: params.playerBMutation.losses,
            draws: params.playerBMutation.draws,
            currentWinStreak: params.playerBMutation.currentWinStreak,
            bestWinStreak: params.playerBMutation.bestWinStreak,
            streakStartedAt: params.playerBMutation.streakStartedAt,
            lastStreakBrokenByDiscordId:
              params.playerBMutation.lastStreakBrokenByDiscordId,
            ...(params.playerBMutation.incrementKingslayer
              ? { kingslayerCount: 1, lastKingslayerAt: params.playerBMutation.lastMatchAt }
              : {}),
            lastMatchAt: params.playerBMutation.lastMatchAt,
          },
          update: {
            elo: params.playerBMutation.eloAfter,
            peakElo: params.playerBMutation.peakElo,
            currentRankCode: params.playerBMutation.currentRankCode,
            peakRankCode: params.playerBMutation.peakRankCode,
            rankedMatchesPlayed: params.playerBMutation.rankedMatchesPlayed,
            wins: params.playerBMutation.wins,
            losses: params.playerBMutation.losses,
            draws: params.playerBMutation.draws,
            currentWinStreak: params.playerBMutation.currentWinStreak,
            bestWinStreak: params.playerBMutation.bestWinStreak,
            streakStartedAt: params.playerBMutation.streakStartedAt,
            lastStreakBrokenByDiscordId:
              params.playerBMutation.lastStreakBrokenByDiscordId,
            ...(params.playerBMutation.incrementKingslayer
              ? {
                  kingslayerCount: { increment: 1 },
                  lastKingslayerAt: params.playerBMutation.lastMatchAt,
                }
              : {}),
            lastMatchAt: params.playerBMutation.lastMatchAt,
          },
        }),
      ]);

      const [ledgerA, ledgerB] = await Promise.all([
        tx.eloLedger.create({ data: params.ledgerA }),
        tx.eloLedger.create({ data: params.ledgerB }),
      ]);

      return {
        alreadyApplied: false,
        profileA,
        profileB,
        ledgerA,
        ledgerB,
      };
    });
  }

  async commitStaffAdjustmentTx(params: {
    guildId: string;
    discordId: string;
    eloAfter: number;
    peakElo: number;
    currentRankCode: string;
    peakRankCode: string;
    ledger: LedgerEntryWrite;
  }): Promise<{ profile: PlayerProfile; ledger: EloLedger }> {
    return this.prisma.$transaction(async (tx) => {
      const profile = await tx.playerProfile.upsert({
        where: {
          guildId_discordId: {
            guildId: params.guildId,
            discordId: params.discordId,
          },
        },
        create: {
          guildId: params.guildId,
          discordId: params.discordId,
          elo: params.eloAfter,
          peakElo: params.peakElo,
          currentRankCode: params.currentRankCode,
          peakRankCode: params.peakRankCode,
        },
        update: {
          elo: params.eloAfter,
          peakElo: params.peakElo,
          currentRankCode: params.currentRankCode,
          peakRankCode: params.peakRankCode,
        },
      });

      const ledger = await tx.eloLedger.create({ data: params.ledger });
      return { profile, ledger };
    });
  }

  async getModeratorEloTotals(
    guildId: string,
    targetDiscordId: string,
  ): Promise<{ added: number; removed: number }> {
    const rows = await this.prisma.eloLedger.findMany({
      where: {
        guildId,
        discordId: targetDiscordId,
        reason: 'STAFF_ADJUSTMENT',
        actorRole: 'MODERATOR',
      },
      select: { delta: true },
    });
    let added = 0;
    let removed = 0;
    for (const r of rows) {
      if (r.delta > 0) added += r.delta;
      else if (r.delta < 0) removed += Math.abs(r.delta);
    }
    return { added, removed };
  }

  async applyAtomicDeltaAdjustmentTx(params: {
    guildId: string;
    discordId: string;
    delta: number;
    minEloFloor: number;
    ranks: readonly RankTierDefinition[];
    seasonNumber: number;
    idempotencyKey: string;
    reason: EloLedgerReason;
    actorDiscordId: string;
    actorRole?: 'OWNER' | 'FOUNDER' | 'MODERATOR' | null;
    enforceModeratorCap?: number;
    note: string;
    isPenaltyBurn?: boolean;
  }): Promise<{
    profile: PlayerProfile;
    ledger: EloLedger;
    eloBefore: number;
    eloAfter: number;
  }> {
    return this.prisma.$transaction(async (tx) => {
      // Ensure row exists, then lock it with SELECT ... FOR UPDATE to prevent lost updates
      await tx.playerProfile.upsert({
        where: {
          guildId_discordId: {
            guildId: params.guildId,
            discordId: params.discordId,
          },
        },
        create: { guildId: params.guildId, discordId: params.discordId },
        update: {},
      });

      const lockedRows = await tx.$queryRaw<
        Array<{ elo: number; peakElo: number }>
      >`SELECT "elo", "peakElo" FROM "PlayerProfile" WHERE "guildId" = ${params.guildId} AND "discordId" = ${params.discordId} FOR UPDATE`;

      // Enforce cumulative moderator ±cap inside the SAME locked transaction so concurrent requests cannot race past it
      if (params.enforceModeratorCap && params.actorRole === 'MODERATOR') {
        const cap = params.enforceModeratorCap;
        const priorRows = await tx.eloLedger.findMany({
          where: {
            guildId: params.guildId,
            discordId: params.discordId,
            reason: 'STAFF_ADJUSTMENT',
            actorRole: 'MODERATOR',
          },
          select: { delta: true },
        });
        let totalModAdded = 0;
        let totalModRemoved = 0;
        for (const r of priorRows) {
          if (r.delta > 0) totalModAdded += r.delta;
          else if (r.delta < 0) totalModRemoved += Math.abs(r.delta);
        }
        if (params.delta > 0 && totalModAdded + params.delta > cap) {
          const left = Math.max(0, cap - totalModAdded);
          throw new Error(
            `MOD_ELO_CAP_POS:${totalModAdded}:${left}:${cap}`,
          );
        }
        if (params.delta < 0 && totalModRemoved + Math.abs(params.delta) > cap) {
          const left = Math.max(0, cap - totalModRemoved);
          throw new Error(
            `MOD_ELO_CAP_NEG:${totalModRemoved}:${left}:${cap}`,
          );
        }
      }

      const eloBefore = lockedRows[0]?.elo ?? 1000;
      const prevPeakElo = lockedRows[0]?.peakElo ?? eloBefore;
      const eloAfter = Math.max(params.minEloFloor, eloBefore + params.delta);
      const actualDelta = eloAfter - eloBefore;
      const rankBefore = resolveRankForElo(eloBefore, params.ranks);
      const rankAfter = resolveRankForElo(eloAfter, params.ranks);
      const peakElo = Math.max(prevPeakElo, eloAfter);
      const peakRank = resolveRankForElo(peakElo, params.ranks);

      const profile = await tx.playerProfile.update({
        where: {
          guildId_discordId: {
            guildId: params.guildId,
            discordId: params.discordId,
          },
        },
        data: {
          elo: eloAfter,
          peakElo,
          currentRankCode: rankAfter.code,
          peakRankCode: peakRank.code,
        },
      });

      const ledger = await tx.eloLedger.create({
        data: {
          idempotencyKey: params.idempotencyKey,
          guildId: params.guildId,
          seasonNumber: params.seasonNumber,
          discordId: params.discordId,
          matchId: null,
          reason: params.reason,
          eloBefore,
          delta: actualDelta,
          eloAfter,
          burnedPenaltyDelta:
            params.isPenaltyBurn && actualDelta < 0 ? Math.abs(actualDelta) : 0,
          rankBefore: rankBefore.code,
          rankAfter: rankAfter.code,
          actorDiscordId: params.actorDiscordId,
          actorRole: params.actorRole ?? null,
          note: params.note,
        },
      });

      return { profile, ledger, eloBefore, eloAfter };
    });
  }

  async finalizeMatchAndEloAtomicTx(params: {
    guildId: string;
    matchId: string;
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
    playerADiscordId: string;
    playerBDiscordId: string;
    compute: (
      profileA: PlayerProfile,
      profileB: PlayerProfile,
    ) => {
      playerAMutation: PlayerEloUpdateMutation;
      playerBMutation: PlayerEloUpdateMutation;
      ledgerA: LedgerEntryWrite;
      ledgerB: LedgerEntryWrite;
      deltaA: number;
      deltaB: number;
      eloAfterA: number;
      eloAfterB: number;
      burnedPenaltyA: number;
      burnedPenaltyB: number;
      outcome: 'A_WIN' | 'B_WIN' | 'DRAW';
    };
  }): Promise<
    | { claimed: false }
    | {
        claimed: true;
        alreadyApplied: boolean;
        match: Match;
        profileA: PlayerProfile;
        profileB: PlayerProfile;
        eloBeforeA: number;
        eloBeforeB: number;
        eloAfterA: number;
        eloAfterB: number;
        deltaA: number;
        deltaB: number;
        burnedPenaltyA: number;
        burnedPenaltyB: number;
        outcome: 'A_WIN' | 'B_WIN' | 'DRAW';
        ledgerA?: EloLedger;
        ledgerB?: EloLedger;
      }
  > {
    return this.prisma.$transaction(async (tx) => {
      // 1. Atomic conditional claim on Match status
      const claimedMatch = await tx.match.updateMany({
        where: {
          id: params.matchId,
          status: { in: [...params.expectedStatuses] },
        },
        data: {
          status: params.nextStatus,
          ...(params.matchUpdate.confirmedByDiscordId !== undefined
            ? { confirmedByDiscordId: params.matchUpdate.confirmedByDiscordId }
            : {}),
          ...(params.matchUpdate.submittedByDiscordId !== undefined
            ? { submittedByDiscordId: params.matchUpdate.submittedByDiscordId }
            : {}),
          pointsA: params.matchUpdate.pointsA,
          pointsB: params.matchUpdate.pointsB,
          winnerDiscordId: params.matchUpdate.winnerDiscordId,
          resultSource: params.matchUpdate.resultSource,
          confirmTimerPaused: params.matchUpdate.confirmTimerPaused ?? false,
          completedAt: params.matchUpdate.completedAt,
        },
      });

      if (claimedMatch.count !== 1) {
        return { claimed: false as const };
      }

      // 2. Ensure both profiles exist, then lock rows in canonical order (prevents deadlocks & lost updates)
      const [firstId, secondId] = canonicalPair(
        params.playerADiscordId,
        params.playerBDiscordId,
      );
      await tx.playerProfile.upsert({
        where: { guildId_discordId: { guildId: params.guildId, discordId: firstId } },
        create: { guildId: params.guildId, discordId: firstId },
        update: {},
      });
      if (secondId !== firstId) {
        await tx.playerProfile.upsert({
          where: { guildId_discordId: { guildId: params.guildId, discordId: secondId } },
          create: { guildId: params.guildId, discordId: secondId },
          update: {},
        });
      }

      await tx.$queryRaw`SELECT "id" FROM "PlayerProfile" WHERE "guildId" = ${params.guildId} AND "discordId" IN (${firstId}, ${secondId}) ORDER BY "discordId" ASC FOR UPDATE`;

      const [lockedA, lockedB] = await Promise.all([
        tx.playerProfile.findUniqueOrThrow({
          where: {
            guildId_discordId: {
              guildId: params.guildId,
              discordId: params.playerADiscordId,
            },
          },
        }),
        tx.playerProfile.findUniqueOrThrow({
          where: {
            guildId_discordId: {
              guildId: params.guildId,
              discordId: params.playerBDiscordId,
            },
          },
        }),
      ]);

      const computed = params.compute(lockedA, lockedB);

      const existingA = await tx.eloLedger.findUnique({
        where: { idempotencyKey: computed.ledgerA.idempotencyKey },
      });
      const existingB = await tx.eloLedger.findUnique({
        where: { idempotencyKey: computed.ledgerB.idempotencyKey },
      });

      if (existingA || existingB) {
        const match = await tx.match.findUniqueOrThrow({
          where: { id: params.matchId },
        });
        return {
          claimed: true as const,
          alreadyApplied: true,
          match,
          profileA: lockedA,
          profileB: lockedB,
          eloBeforeA: existingA?.eloBefore ?? lockedA.elo,
          eloBeforeB: existingB?.eloBefore ?? lockedB.elo,
          eloAfterA: existingA?.eloAfter ?? lockedA.elo,
          eloAfterB: existingB?.eloAfter ?? lockedB.elo,
          deltaA: existingA?.delta ?? 0,
          deltaB: existingB?.delta ?? 0,
          burnedPenaltyA: existingA?.burnedPenaltyDelta ?? 0,
          burnedPenaltyB: existingB?.burnedPenaltyDelta ?? 0,
          outcome: computed.outcome,
          ledgerA: existingA ?? undefined,
          ledgerB: existingB ?? undefined,
        };
      }

      const [profileA, profileB] = await Promise.all([
        tx.playerProfile.update({
          where: {
            guildId_discordId: {
              guildId: params.guildId,
              discordId: params.playerADiscordId,
            },
          },
          data: {
            elo: computed.playerAMutation.eloAfter,
            peakElo: computed.playerAMutation.peakElo,
            currentRankCode: computed.playerAMutation.currentRankCode,
            peakRankCode: computed.playerAMutation.peakRankCode,
            rankedMatchesPlayed: computed.playerAMutation.rankedMatchesPlayed,
            wins: computed.playerAMutation.wins,
            losses: computed.playerAMutation.losses,
            draws: computed.playerAMutation.draws,
            currentWinStreak: computed.playerAMutation.currentWinStreak,
            bestWinStreak: computed.playerAMutation.bestWinStreak,
            streakStartedAt: computed.playerAMutation.streakStartedAt,
            lastStreakBrokenByDiscordId:
              computed.playerAMutation.lastStreakBrokenByDiscordId,
            ...(computed.playerAMutation.incrementKingslayer
              ? {
                  kingslayerCount: { increment: 1 },
                  lastKingslayerAt: computed.playerAMutation.lastMatchAt,
                }
              : {}),
            lastMatchAt: computed.playerAMutation.lastMatchAt,
          },
        }),
        tx.playerProfile.update({
          where: {
            guildId_discordId: {
              guildId: params.guildId,
              discordId: params.playerBDiscordId,
            },
          },
          data: {
            elo: computed.playerBMutation.eloAfter,
            peakElo: computed.playerBMutation.peakElo,
            currentRankCode: computed.playerBMutation.currentRankCode,
            peakRankCode: computed.playerBMutation.peakRankCode,
            rankedMatchesPlayed: computed.playerBMutation.rankedMatchesPlayed,
            wins: computed.playerBMutation.wins,
            losses: computed.playerBMutation.losses,
            draws: computed.playerBMutation.draws,
            currentWinStreak: computed.playerBMutation.currentWinStreak,
            bestWinStreak: computed.playerBMutation.bestWinStreak,
            streakStartedAt: computed.playerBMutation.streakStartedAt,
            lastStreakBrokenByDiscordId:
              computed.playerBMutation.lastStreakBrokenByDiscordId,
            ...(computed.playerBMutation.incrementKingslayer
              ? {
                  kingslayerCount: { increment: 1 },
                  lastKingslayerAt: computed.playerBMutation.lastMatchAt,
                }
              : {}),
            lastMatchAt: computed.playerBMutation.lastMatchAt,
          },
        }),
      ]);

      const [ledgerA, ledgerB, match] = await Promise.all([
        tx.eloLedger.create({ data: computed.ledgerA }),
        tx.eloLedger.create({ data: computed.ledgerB }),
        tx.match.update({
          where: { id: params.matchId },
          data: {
            playerAEloAfter: computed.eloAfterA,
            playerBEloAfter: computed.eloAfterB,
            playerAEloDelta: computed.deltaA,
            playerBEloDelta: computed.deltaB,
          },
        }),
      ]);

      return {
        claimed: true as const,
        alreadyApplied: false,
        match,
        profileA,
        profileB,
        eloBeforeA: lockedA.elo,
        eloBeforeB: lockedB.elo,
        eloAfterA: computed.eloAfterA,
        eloAfterB: computed.eloAfterB,
        deltaA: computed.deltaA,
        deltaB: computed.deltaB,
        burnedPenaltyA: computed.burnedPenaltyA,
        burnedPenaltyB: computed.burnedPenaltyB,
        outcome: computed.outcome,
        ledgerA,
        ledgerB,
      };
    });
  }

  async reverseCompletedMatchTx(params: {
    guildId: string;
    matchId: string;
    matchCode: string;
    actorDiscordId: string;
    reason: string;
    ranks: readonly RankTierDefinition[];
    now: Date;
    clipReviewStatus?: string;
    clipVerifiedByDiscordId?: string;
  }): Promise<
    | { reversed: false; error: string }
    | {
        reversed: true;
        match: Match;
        deltaA: number;
        deltaB: number;
        eloAfterA: number;
        eloAfterB: number;
      }
  > {
    return this.prisma.$transaction(async (tx) => {
      const match = await tx.match.findUnique({ where: { id: params.matchId } });
      if (!match || !match.playerBDiscordId) {
        return { reversed: false as const, error: 'Match not found.' };
      }
      if (match.status !== 'COMPLETED' && match.status !== 'FORFEITED') {
        return {
          reversed: false as const,
          error: `Only COMPLETED or FORFEITED matches can be reversed (status: ${match.status}).`,
        };
      }

      const claimed = await tx.match.updateMany({
        where: {
          id: params.matchId,
          status: { in: ['COMPLETED', 'FORFEITED'] },
        },
        data: {
          status: 'CANCELLED',
          resultSource: null,
          confirmTimerPaused: false,
          ...(params.clipReviewStatus ? { clipReviewStatus: params.clipReviewStatus } : {}),
          ...(params.clipVerifiedByDiscordId
            ? { clipVerifiedByDiscordId: params.clipVerifiedByDiscordId }
            : {}),
        },
      });
      if (claimed.count !== 1) {
        return { reversed: false as const, error: 'Match was already reversed.' };
      }

      const [firstId, secondId] = canonicalPair(
        match.playerADiscordId,
        match.playerBDiscordId,
      );
      await tx.$queryRaw`SELECT "id" FROM "PlayerProfile" WHERE "guildId" = ${params.guildId} AND "discordId" IN (${firstId}, ${secondId}) ORDER BY "discordId" ASC FOR UPDATE`;

      const origLedgers = await tx.eloLedger.findMany({
        where: { matchId: match.id, reason: { in: ['MATCH_RESULT', 'LEAVER_PENALTY_BURN'] } },
      });
      const origA = origLedgers.find((l) => l.discordId === match.playerADiscordId);
      const origB = origLedgers.find((l) => l.discordId === match.playerBDiscordId);

      const reverseDeltaA = origA ? -origA.delta : -(match.playerAEloDelta ?? 0);
      const reverseDeltaB = origB ? -origB.delta : -(match.playerBEloDelta ?? 0);

      const [profA, profB] = await Promise.all([
        tx.playerProfile.findUniqueOrThrow({
          where: {
            guildId_discordId: {
              guildId: params.guildId,
              discordId: match.playerADiscordId,
            },
          },
        }),
        tx.playerProfile.findUniqueOrThrow({
          where: {
            guildId_discordId: {
              guildId: params.guildId,
              discordId: match.playerBDiscordId,
            },
          },
        }),
      ]);

      const aWon = match.winnerDiscordId === match.playerADiscordId;
      const bWon = match.winnerDiscordId === match.playerBDiscordId;
      const isDraw = match.winnerDiscordId === null;

      const eloAfterA = Math.max(0, profA.elo + reverseDeltaA);
      const eloAfterB = Math.max(0, profB.elo + reverseDeltaB);
      const rankBeforeA = resolveRankForElo(profA.elo, params.ranks);
      const rankAfterA = resolveRankForElo(eloAfterA, params.ranks);
      const rankBeforeB = resolveRankForElo(profB.elo, params.ranks);
      const rankAfterB = resolveRankForElo(eloAfterB, params.ranks);

      // P1.2: Recompute peakElo, peakRankCode, currentWinStreak, bestWinStreak, and kingslayerCount
      // from remaining non-reversed matches & ledger history inside the same locked transaction.
      const recomputePlayerStats = async (
        discordId: string,
        fallbackElo: number,
        origLedgerMatchId: string,
      ) => {
        const [remainingMatches, ledgerRows] = await Promise.all([
          tx.match.findMany({
            where: {
              guildId: params.guildId,
              seasonNumber: match.seasonNumber,
              status: { in: ['COMPLETED', 'FORFEITED'] },
              OR: [{ playerADiscordId: discordId }, { playerBDiscordId: discordId }],
            },
            orderBy: [{ completedAt: 'asc' }, { createdAt: 'asc' }],
            select: {
              id: true,
              playerADiscordId: true,
              playerBDiscordId: true,
              winnerDiscordId: true,
            },
          }),
          tx.eloLedger.findMany({
            where: {
              guildId: params.guildId,
              seasonNumber: match.seasonNumber,
              discordId,
              NOT: { matchId: origLedgerMatchId },
            },
            orderBy: { createdAt: 'asc' },
            select: { eloAfter: true, reason: true },
          }),
        ]);

        let peakElo = Math.max(1000, fallbackElo);
        for (const row of ledgerRows) {
          if (row.reason !== 'MATCH_VOID_REVERSAL' && row.eloAfter > peakElo) {
            peakElo = row.eloAfter;
          }
        }
        const peakRank = resolveRankForElo(peakElo, params.ranks);

        let curStreak = 0;
        let bestStreak = 0;
        let wins = 0;
        let losses = 0;
        let draws = 0;
        const opponentStreaks = new Map<string, number>();
        let kingslayerCount = 0;

        for (const m of remainingMatches) {
          const isA = m.playerADiscordId === discordId;
          const oppId = isA ? m.playerBDiscordId : m.playerADiscordId;
          if (m.winnerDiscordId === null) {
            draws += 1;
          } else if (m.winnerDiscordId === discordId) {
            wins += 1;
            curStreak += 1;
            if (curStreak > bestStreak) bestStreak = curStreak;
            if (oppId) {
              const oppPrev = opponentStreaks.get(oppId) ?? 0;
              if (oppPrev >= 3) kingslayerCount += 1;
              opponentStreaks.set(oppId, 0);
            }
          } else {
            losses += 1;
            curStreak = 0;
            if (oppId) {
              opponentStreaks.set(oppId, (opponentStreaks.get(oppId) ?? 0) + 1);
            }
          }
        }

        return {
          peakElo,
          peakRankCode: peakRank.code,
          currentWinStreak: curStreak,
          bestWinStreak: bestStreak,
          wins,
          losses,
          draws,
          rankedMatchesPlayed: remainingMatches.length,
          kingslayerCount,
        };
      };

      const [recompA, recompB] = await Promise.all([
        recomputePlayerStats(match.playerADiscordId, eloAfterA, match.id),
        recomputePlayerStats(match.playerBDiscordId, eloAfterB, match.id),
      ]);

      await Promise.all([
        tx.playerProfile.update({
          where: {
            guildId_discordId: {
              guildId: params.guildId,
              discordId: match.playerADiscordId,
            },
          },
          data: {
            elo: eloAfterA,
            currentRankCode: rankAfterA.code,
            peakElo: recompA.peakElo,
            peakRankCode: recompA.peakRankCode,
            rankedMatchesPlayed: recompA.rankedMatchesPlayed,
            wins: recompA.wins,
            losses: recompA.losses,
            draws: recompA.draws,
            currentWinStreak: recompA.currentWinStreak,
            bestWinStreak: recompA.bestWinStreak,
            kingslayerCount: recompA.kingslayerCount,
          },
        }),
        tx.playerProfile.update({
          where: {
            guildId_discordId: {
              guildId: params.guildId,
              discordId: match.playerBDiscordId,
            },
          },
          data: {
            elo: eloAfterB,
            currentRankCode: rankAfterB.code,
            peakElo: recompB.peakElo,
            peakRankCode: recompB.peakRankCode,
            rankedMatchesPlayed: recompB.rankedMatchesPlayed,
            wins: recompB.wins,
            losses: recompB.losses,
            draws: recompB.draws,
            currentWinStreak: recompB.currentWinStreak,
            bestWinStreak: recompB.bestWinStreak,
            kingslayerCount: recompB.kingslayerCount,
          },
        }),
      ]);

      await Promise.all([
        tx.eloLedger.create({
          data: {
            idempotencyKey: `match-void-reversal:${match.id}:player:${match.playerADiscordId}`,
            guildId: params.guildId,
            seasonNumber: match.seasonNumber,
            discordId: match.playerADiscordId,
            matchId: match.id,
            reason: 'MATCH_VOID_REVERSAL',
            eloBefore: profA.elo,
            delta: eloAfterA - profA.elo,
            eloAfter: eloAfterA,
            burnedPenaltyDelta: 0,
            rankBefore: rankBeforeA.code,
            rankAfter: rankAfterA.code,
            actorDiscordId: params.actorDiscordId,
            note: `Voided completed match ${params.matchCode}: ${params.reason}`,
          },
        }),
        tx.eloLedger.create({
          data: {
            idempotencyKey: `match-void-reversal:${match.id}:player:${match.playerBDiscordId}`,
            guildId: params.guildId,
            seasonNumber: match.seasonNumber,
            discordId: match.playerBDiscordId,
            matchId: match.id,
            reason: 'MATCH_VOID_REVERSAL',
            eloBefore: profB.elo,
            delta: eloAfterB - profB.elo,
            eloAfter: eloAfterB,
            burnedPenaltyDelta: 0,
            rankBefore: rankBeforeB.code,
            rankAfter: rankAfterB.code,
            actorDiscordId: params.actorDiscordId,
            note: `Voided completed match ${params.matchCode}: ${params.reason}`,
          },
        }),
      ]);

      // Decrement PairMatchHistory bucket if present
      if (match.completedAt) {
        const y = match.completedAt.getUTCFullYear();
        const m = String(match.completedAt.getUTCMonth() + 1).padStart(2, '0');
        const d = String(match.completedAt.getUTCDate()).padStart(2, '0');
        const utcDate = `${y}-${m}-${d}`;
        const hist = await tx.pairMatchHistory.findUnique({
          where: {
            guildId_playerLowDiscordId_playerHighDiscordId_utcDate: {
              guildId: params.guildId,
              playerLowDiscordId: firstId,
              playerHighDiscordId: secondId,
              utcDate,
            },
          },
        });
        if (hist) {
          const lowWon = match.winnerDiscordId === firstId;
          const highWon = match.winnerDiscordId === secondId;
          await tx.pairMatchHistory.update({
            where: { id: hist.id },
            data: {
              matchCount: Math.max(0, hist.matchCount - 1),
              lowWins: Math.max(0, hist.lowWins - (lowWon ? 1 : 0)),
              highWins: Math.max(0, hist.highWins - (highWon ? 1 : 0)),
              draws: Math.max(0, hist.draws - (isDraw ? 1 : 0)),
            },
          });
        }
      }

      const updatedMatch = await tx.match.findUniqueOrThrow({
        where: { id: match.id },
      });

      return {
        reversed: true as const,
        match: updatedMatch,
        deltaA: eloAfterA - profA.elo,
        deltaB: eloAfterB - profB.elo,
        eloAfterA,
        eloAfterB,
      };
    });
  }

  async sumLedgerDeltaSince(
    guildId: string,
    discordId: string,
    since: Date,
  ): Promise<number> {
    const agg = await this.prisma.eloLedger.aggregate({
      where: {
        guildId,
        discordId,
        createdAt: { gte: since },
      },
      _sum: { delta: true },
    });
    return agg._sum.delta ?? 0;
  }

  async countCompletedMatchesBetweenSince(
    guildId: string,
    discordIdA: string,
    discordIdB: string,
    since: Date,
  ): Promise<number> {
    return this.prisma.match.count({
      where: {
        guildId,
        status: { in: ['COMPLETED', 'FORFEITED'] },
        completedAt: { gte: since },
        OR: [
          {
            playerADiscordId: discordIdA,
            playerBDiscordId: discordIdB,
          },
          {
            playerADiscordId: discordIdB,
            playerBDiscordId: discordIdA,
          },
        ],
      },
    });
  }

  async listLedgerEntries(
    guildId: string,
    discordId: string,
    offset: number,
    limit: number,
  ): Promise<{ items: EloLedger[]; total: number }> {
    const [items, total] = await Promise.all([
      this.prisma.eloLedger.findMany({
        where: { guildId, discordId },
        orderBy: { createdAt: 'desc' },
        skip: offset,
        take: limit,
      }),
      this.prisma.eloLedger.count({ where: { guildId, discordId } }),
    ]);
    return { items, total };
  }

  async listLeaderboard(
    guildId: string,
    offset: number,
    limit: number,
  ): Promise<{ items: PlayerProfile[]; total: number }> {
    const where = { guildId, isVerified: true };
    try {
      const [items, total] = await Promise.all([
        this.prisma.playerProfile.findMany({
          where,
          orderBy: [
            { elo: 'desc' },
            { wins: 'desc' },
            { rankedMatchesPlayed: 'desc' },
          ],
          skip: offset,
          take: limit,
        }),
        this.prisma.playerProfile.count({ where }),
      ]);
      return { items, total };
    } catch (err) {
      const code = (err as { code?: string }).code;
      // Graceful fallback if a newly added optional column (e.g. kingslayerCount) is missing before migrate deploy
      if (code === 'P2022') {
        const [rows, total] = await Promise.all([
          this.prisma.playerProfile.findMany({
            where,
            select: {
              id: true,
              guildId: true,
              discordId: true,
              robloxUserId: true,
              robloxUsername: true,
              robloxDisplayName: true,
              robloxAvatarUrl: true,
              robloxAccountCreatedAt: true,
              isVerified: true,
              verifiedAt: true,
              underageFlagged: true,
              unlinkedAt: true,
              relinkCooldownUntil: true,
              verificationOverriddenBy: true,
              verificationOverrideReason: true,
              verificationOverriddenAt: true,
              elo: true,
              peakElo: true,
              currentRankCode: true,
              peakRankCode: true,
              rankedMatchesPlayed: true,
              wins: true,
              losses: true,
              draws: true,
              battleWins: true,
              battleLosses: true,
              currentWinStreak: true,
              bestWinStreak: true,
              streakStartedAt: true,
              lastStreakBrokenByDiscordId: true,
              lastMatchAt: true,
              createdAt: true,
              updatedAt: true,
            },
            orderBy: [
              { elo: 'desc' },
              { wins: 'desc' },
              { rankedMatchesPlayed: 'desc' },
            ],
            skip: offset,
            take: limit,
          }),
          this.prisma.playerProfile.count({ where }),
        ]);
        const items: PlayerProfile[] = rows.map((r) => ({
          ...r,
          kingslayerCount: 0,
          lastKingslayerAt: null,
          region: null,
          regionMode: 'BALANCED',
          regionUpdatedAt: null,
        }));
        return { items, total };
      }
      throw err;
    }
  }

  async listActiveStreaks(
    guildId: string,
    minStreak: number,
    limit: number,
  ): Promise<PlayerProfile[]> {
    return this.prisma.playerProfile.findMany({
      where: {
        guildId,
        isVerified: true,
        currentWinStreak: { gte: minStreak },
      },
      orderBy: [{ currentWinStreak: 'desc' }, { elo: 'desc' }],
      take: limit,
    });
  }

  async listBestStreaks(guildId: string, limit: number): Promise<PlayerProfile[]> {
    return this.prisma.playerProfile.findMany({
      where: {
        guildId,
        isVerified: true,
        bestWinStreak: { gte: 1 },
      },
      orderBy: [{ bestWinStreak: 'desc' }, { elo: 'desc' }],
      take: limit,
    });
  }

  async getPlayerHypeSnapshot(
    guildId: string,
    discordId: string,
    seasonNumber: number,
  ): Promise<PlayerHypeSnapshot> {
    const [player, pioneers, firstSeasonMatch, matches] = await Promise.all([
      this.prisma.playerProfile.findUnique({
        where: { guildId_discordId: { guildId, discordId } },
      }),
      this.prisma.playerProfile.findMany({
        where: { guildId, isVerified: true, underageFlagged: false, verifiedAt: { not: null } },
        orderBy: { verifiedAt: 'asc' },
        take: SEASON_PIONEER_LIMIT,
        select: { discordId: true },
      }),
      this.prisma.match.findFirst({
        where: {
          guildId,
          seasonNumber,
          status: { in: ['COMPLETED', 'FORFEITED'] },
          winnerDiscordId: { not: null },
        },
        orderBy: { completedAt: 'asc' },
        select: { winnerDiscordId: true },
      }),
      this.prisma.match.findMany({
        where: {
          guildId,
          status: { in: ['COMPLETED', 'FORFEITED'] },
          OR: [{ playerADiscordId: discordId }, { playerBDiscordId: discordId }],
        },
        select: {
          playerADiscordId: true,
          playerBDiscordId: true,
          pointsA: true,
          pointsB: true,
        },
        take: 200,
        orderBy: { completedAt: 'desc' },
      }),
    ]);

    let rankPosition: number | null = null;
    let nextTarget: PlayerHypeSnapshot['nextTarget'] = null;

    if (player && player.isVerified && !player.underageFlagged) {
      const aheadCount = await this.prisma.playerProfile.count({
        where: {
          guildId,
          isVerified: true,
          underageFlagged: false,
          OR: [
            { elo: { gt: player.elo } },
            { elo: player.elo, wins: { gt: player.wins } },
            {
              elo: player.elo,
              wins: player.wins,
              discordId: { lt: player.discordId },
            },
          ],
        },
      });
      rankPosition = aheadCount + 1;

      if (aheadCount > 0) {
        const target = await this.prisma.playerProfile.findFirst({
          where: {
            guildId,
            isVerified: true,
            underageFlagged: false,
            discordId: { not: player.discordId },
            OR: [
              { elo: { gt: player.elo } },
              { elo: player.elo, wins: { gt: player.wins } },
              {
                elo: player.elo,
                wins: player.wins,
                discordId: { lt: player.discordId },
              },
            ],
          },
          orderBy: [{ elo: 'asc' }, { wins: 'asc' }, { discordId: 'desc' }],
          select: {
            discordId: true,
            robloxUserId: true,
            robloxUsername: true,
            elo: true,
          },
        });
        if (target) {
          nextTarget = {
            rankPosition: aheadCount,
            discordId: target.discordId,
            profileId: target.robloxUserId ?? target.discordId,
            robloxUsername:
              target.robloxUsername ?? `Operator_${target.discordId.slice(-4)}`,
            elo: target.elo,
            eloAhead: Math.max(0, target.elo - player.elo),
          };
        }
      }
    }

    const oppIds = Array.from(
      new Set(
        matches
          .map((m) =>
            m.playerADiscordId === discordId ? m.playerBDiscordId : m.playerADiscordId,
          )
          .filter((id): id is string => Boolean(id)),
      ),
    );
    const oppProfiles =
      oppIds.length > 0
        ? await this.prisma.playerProfile.findMany({
            where: { guildId, discordId: { in: oppIds } },
            select: { discordId: true, robloxUserId: true, robloxUsername: true },
          })
        : [];
    const oppMap = new Map(
      oppProfiles.map((o) => [
        o.discordId,
        {
          username: o.robloxUsername ?? `Operator_${o.discordId.slice(-4)}`,
          profileId: o.robloxUserId ?? o.discordId,
        },
      ]),
    );

    const { nemesis, favoriteTarget } = computeRivalriesFromMatches(
      discordId,
      matches,
      oppMap,
    );

    const isSeasonPioneer = pioneers.some((p) => p.discordId === discordId);
    const isFirstBlood = firstSeasonMatch?.winnerDiscordId === discordId;
    const badges = computeSeasonBadges({
      currentWinStreak: player?.currentWinStreak ?? 0,
      kingslayerCount: player?.kingslayerCount ?? 0,
      isSeasonPioneer,
      isFirstBlood,
    });

    return {
      rankPosition,
      nextTarget,
      nemesis,
      favoriteTarget,
      isSeasonPioneer,
      isFirstBlood,
      badges,
    };
  }
}

export { mapDefaultSeeds, DEFAULT_AACL_RANKS };
