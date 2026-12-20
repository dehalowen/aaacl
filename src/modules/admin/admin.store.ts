import type {
  AbilityOption,
  AbilityTier,
  GuildConfig,
  PlayerProfile,
  Prisma,
  PrismaClient,
} from '@prisma/client';
import type { RankTierDefinition } from '../elo/rank-sync.service.js';
import { getDefaultRankDefinitions } from '../elo/rank-sync.service.js';

export interface SeasonRolloverPlayerMutation {
  discordId: string;
  eloBefore: number;
  eloAfter: number;
  delta: number;
  rankBeforeCode: string;
  rankAfterCode: string;
  peakElo: number;
  peakRankCode: string;
  rankedMatchesPlayed: number;
  wins: number;
  losses: number;
  draws: number;
  bestWinStreak: number;
}

export interface AdminStore {
  getGuildConfig(guildId: string): Promise<GuildConfig>;
  updateGuildConfig(
    guildId: string,
    patch: Prisma.GuildConfigUpdateInput,
  ): Promise<GuildConfig>;
  listRanks(guildId: string): Promise<RankTierDefinition[]>;
  updateRank(
    guildId: string,
    rankNumber: number,
    patch: {
      name?: string;
      minElo?: number;
      maxElo?: number | null;
      discordRoleId?: string | null;
    },
  ): Promise<RankTierDefinition>;
  listAbilities(guildId: string): Promise<AbilityOption[]>;
  addAbility(
    guildId: string,
    code: string,
    name: string,
    tier?: AbilityTier,
  ): Promise<AbilityOption>;
  removeAbility(guildId: string, codeOrName: string): Promise<boolean>;
  toggleAbility(
    guildId: string,
    codeOrName: string,
    isEnabled: boolean,
  ): Promise<AbilityOption | null>;
  listVerifiedPlayers(guildId: string): Promise<PlayerProfile[]>;
  commitSeasonRolloverTx(params: {
    guildId: string;
    closingSeasonNumber: number;
    nextSeasonNumber: number;
    seasonName: string;
    actorDiscordId: string;
    reason: string;
    mutations: readonly SeasonRolloverPlayerMutation[];
  }): Promise<{ snapshotsCreated: number; playersReset: number }>;
}

export class PrismaAdminStore implements AdminStore {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly ensureGuildConfig: (guildId: string) => Promise<GuildConfig>,
    private readonly onGuildConfigUpdated?: (guildId: string) => void,
  ) {}

  async getGuildConfig(guildId: string): Promise<GuildConfig> {
    return this.ensureGuildConfig(guildId);
  }

  async updateGuildConfig(
    guildId: string,
    patch: Prisma.GuildConfigUpdateInput,
  ): Promise<GuildConfig> {
    await this.ensureGuildConfig(guildId);
    const updated = await this.prisma.guildConfig.update({
      where: { guildId },
      data: patch,
    });
    this.onGuildConfigUpdated?.(guildId);
    return updated;
  }

  async listRanks(guildId: string): Promise<RankTierDefinition[]> {
    await this.ensureGuildConfig(guildId);
    const rows = await this.prisma.eloRankDefinition.findMany({
      where: { guildId },
      orderBy: { rankNumber: 'asc' },
    });
    if (rows.length === 0) return getDefaultRankDefinitions();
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

  async updateRank(
    guildId: string,
    rankNumber: number,
    patch: {
      name?: string;
      minElo?: number;
      maxElo?: number | null;
      discordRoleId?: string | null;
    },
  ): Promise<RankTierDefinition> {
    await this.ensureGuildConfig(guildId);
    const updated = await this.prisma.eloRankDefinition.update({
      where: { guildId_rankNumber: { guildId, rankNumber } },
      data: {
        ...(patch.name !== undefined ? { name: patch.name } : {}),
        ...(patch.minElo !== undefined ? { minElo: patch.minElo } : {}),
        ...(patch.maxElo !== undefined ? { maxElo: patch.maxElo } : {}),
        ...(patch.discordRoleId !== undefined
          ? { discordRoleId: patch.discordRoleId }
          : {}),
      },
    });
    return {
      rankNumber: updated.rankNumber,
      code: updated.code,
      name: updated.name,
      minElo: updated.minElo,
      maxElo: updated.maxElo,
      discordRoleId: updated.discordRoleId,
      colorHex: updated.colorHex,
    };
  }

  async listAbilities(guildId: string): Promise<AbilityOption[]> {
    await this.ensureGuildConfig(guildId);
    return this.prisma.abilityOption.findMany({
      where: { guildId },
      orderBy: { name: 'asc' },
    });
  }

  async addAbility(
    guildId: string,
    code: string,
    name: string,
    tier: AbilityTier = 'F2P',
  ): Promise<AbilityOption> {
    await this.ensureGuildConfig(guildId);
    return this.prisma.abilityOption.upsert({
      where: { guildId_code: { guildId, code } },
      create: { guildId, code, name, tier, isEnabled: true },
      update: { name, tier, isEnabled: true },
    });
  }

  async removeAbility(guildId: string, codeOrName: string): Promise<boolean> {
    const cleaned = codeOrName.trim();
    const found = await this.prisma.abilityOption.findFirst({
      where: {
        guildId,
        OR: [
          { code: { equals: cleaned, mode: 'insensitive' } },
          { name: { equals: cleaned, mode: 'insensitive' } },
        ],
      },
    });
    if (!found) return false;
    await this.prisma.abilityOption.delete({ where: { id: found.id } });
    return true;
  }

  async toggleAbility(
    guildId: string,
    codeOrName: string,
    isEnabled: boolean,
  ): Promise<AbilityOption | null> {
    const cleaned = codeOrName.trim();
    const found = await this.prisma.abilityOption.findFirst({
      where: {
        guildId,
        OR: [
          { code: { equals: cleaned, mode: 'insensitive' } },
          { name: { equals: cleaned, mode: 'insensitive' } },
        ],
      },
    });
    if (!found) return null;
    return this.prisma.abilityOption.update({
      where: { id: found.id },
      data: { isEnabled },
    });
  }

  async listVerifiedPlayers(guildId: string): Promise<PlayerProfile[]> {
    return this.prisma.playerProfile.findMany({
      where: { guildId, isVerified: true },
      orderBy: { elo: 'desc' },
    });
  }

  async commitSeasonRolloverTx(params: {
    guildId: string;
    closingSeasonNumber: number;
    nextSeasonNumber: number;
    seasonName: string;
    actorDiscordId: string;
    reason: string;
    mutations: readonly SeasonRolloverPlayerMutation[];
  }): Promise<{ snapshotsCreated: number; playersReset: number }> {
    const result = await this.prisma.$transaction(
      async (tx) => {
        const CHUNK_SIZE = 25;
        let snapshotsCreated = 0;
        let playersReset = 0;

        for (let i = 0; i < params.mutations.length; i += CHUNK_SIZE) {
          const chunk = params.mutations.slice(i, i + CHUNK_SIZE);

          await Promise.all(
            chunk.map((m) =>
              tx.seasonSnapshot.upsert({
                where: {
                  guildId_seasonNumber_discordId: {
                    guildId: params.guildId,
                    seasonNumber: params.closingSeasonNumber,
                    discordId: m.discordId,
                  },
                },
                create: {
                  guildId: params.guildId,
                  seasonNumber: params.closingSeasonNumber,
                  discordId: m.discordId,
                  finalElo: m.eloBefore,
                  peakElo: m.peakElo,
                  finalRankCode: m.rankBeforeCode,
                  peakRankCode: m.peakRankCode,
                  rankedMatchesPlayed: m.rankedMatchesPlayed,
                  wins: m.wins,
                  losses: m.losses,
                  draws: m.draws,
                  bestWinStreak: m.bestWinStreak,
                },
                update: {
                  finalElo: m.eloBefore,
                  peakElo: m.peakElo,
                  finalRankCode: m.rankBeforeCode,
                  peakRankCode: m.peakRankCode,
                },
              }),
            ),
          );
          snapshotsCreated += chunk.length;

          // Permanently preserve peakElo and peakRankCode while soft-resetting active elo
          await Promise.all(
            chunk.map((m) =>
              tx.playerProfile.update({
                where: {
                  guildId_discordId: {
                    guildId: params.guildId,
                    discordId: m.discordId,
                  },
                },
                data: {
                  elo: m.eloAfter,
                  currentRankCode: m.rankAfterCode,
                  currentWinStreak: 0,
                  streakStartedAt: null,
                },
              }),
            ),
          );

          await tx.eloLedger.createMany({
            data: chunk.map((m) => ({
              idempotencyKey: `season-reset:${params.closingSeasonNumber}->${params.nextSeasonNumber}:${params.guildId}:${m.discordId}`,
              guildId: params.guildId,
              seasonNumber: params.nextSeasonNumber,
              discordId: m.discordId,
              matchId: null,
              reason: 'SEASON_SOFT_RESET' as const,
              eloBefore: m.eloBefore,
              delta: m.delta,
              eloAfter: m.eloAfter,
              burnedPenaltyDelta: 0,
              rankBefore: m.rankBeforeCode,
              rankAfter: m.rankAfterCode,
              actorDiscordId: params.actorDiscordId,
              note: `Season rollover (${params.seasonName}): ${params.reason}`,
            })),
            skipDuplicates: true,
          });
          playersReset += chunk.length;
        }

        await tx.guildConfig.update({
          where: { guildId: params.guildId },
          data: { currentSeasonNumber: params.nextSeasonNumber },
        });

        return { snapshotsCreated, playersReset };
      },
      { maxWait: 10_000, timeout: 30_000 },
    );

    this.onGuildConfigUpdated?.(params.guildId);
    return result;
  }
}
