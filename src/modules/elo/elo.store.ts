import type {
  EloLedger,
  EloLedgerReason,
  PlayerProfile,
  PrismaClient,
} from '@prisma/client';
import {
  DEFAULT_AACL_RANKS,
  type DefaultRankSeed,
} from '../guild/guild-config.service.js';
import {
  getDefaultRankDefinitions,
  type RankTierDefinition,
} from './rank-sync.service.js';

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

export class PrismaEloStore implements EloStore {
  constructor(private readonly prisma: PrismaClient) {}

  async getRankDefinitions(guildId: string): Promise<RankTierDefinition[]> {
    const rows = await this.prisma.eloRankDefinition.findMany({
      where: { guildId },
      orderBy: { rankNumber: 'asc' },
    });
    if (rows.length === 0) {
      return getDefaultRankDefinitions();
    }
    return rows.map((r) => ({
      rankNumber: r.rankNumber,
      code: r.code,
      name: r.name,
      minElo: r.minElo,
      maxElo: r.maxElo,
      discordRoleId: r.discordRoleId,
      colorHex: r.colorHex,
    }));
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
}

export { mapDefaultSeeds, DEFAULT_AACL_RANKS };
