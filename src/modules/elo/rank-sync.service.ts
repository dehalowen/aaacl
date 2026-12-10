import type { Client } from 'discord.js';
import type { Logger } from 'pino';
import { DEFAULT_AACL_RANKS } from '../guild/guild-config.service.js';

export interface RankTierDefinition {
  rankNumber: number;
  code: string;
  name: string;
  minElo: number;
  maxElo: number | null;
  discordRoleId: string | null;
  colorHex: string | null;
}

export interface RankSyncOutcome {
  previousRank: RankTierDefinition;
  newRank: RankTierDefinition;
  direction: 'PROMOTED' | 'DEMOTED' | 'UNCHANGED';
  rolesAdded: string[];
  rolesRemoved: string[];
}

export interface DiscordMemberRoleAdapter {
  getMemberRoleIds(guildId: string, discordId: string): Promise<string[]>;
  addRole(
    guildId: string,
    discordId: string,
    roleId: string,
    reason: string,
  ): Promise<void>;
  removeRole(
    guildId: string,
    discordId: string,
    roleId: string,
    reason: string,
  ): Promise<void>;
}

export function getDefaultRankDefinitions(): RankTierDefinition[] {
  return DEFAULT_AACL_RANKS.map((r) => ({
    rankNumber: r.rankNumber,
    code: r.code,
    name: r.name,
    minElo: r.minElo,
    maxElo: r.maxElo,
    discordRoleId: r.discordRoleId,
    colorHex: r.colorHex,
  }));
}

export function resolveRankForElo(
  elo: number,
  ranks: readonly RankTierDefinition[],
): RankTierDefinition {
  const effectiveRanks =
    ranks.length > 0 ? [...ranks] : getDefaultRankDefinitions();
  effectiveRanks.sort((a, b) => a.rankNumber - b.rankNumber);

  const clampedElo = Math.max(0, Math.round(elo));
  for (const rank of effectiveRanks) {
    const withinMin = clampedElo >= rank.minElo;
    const withinMax = rank.maxElo === null || clampedElo <= rank.maxElo;
    if (withinMin && withinMax) {
      return rank;
    }
  }

  // Fallback to highest rank if above all upper bounds, else lowest
  const highest = effectiveRanks[effectiveRanks.length - 1]!;
  if (clampedElo >= highest.minElo) {
    return highest;
  }
  return effectiveRanks[0]!;
}

export function findRankByCode(
  code: string,
  ranks: readonly RankTierDefinition[],
): RankTierDefinition | undefined {
  const list = ranks.length > 0 ? ranks : getDefaultRankDefinitions();
  return list.find((r) => r.code === code);
}

export function getNextRankProgress(
  elo: number,
  ranks: readonly RankTierDefinition[],
): {
  currentRank: RankTierDefinition;
  nextRank: RankTierDefinition | null;
  eloToNextRank: number | null;
  progressPercent: number;
} {
  const sorted = [
    ...(ranks.length > 0 ? ranks : getDefaultRankDefinitions()),
  ].sort((a, b) => a.rankNumber - b.rankNumber);

  const currentRank = resolveRankForElo(elo, sorted);
  const currentIdx = sorted.findIndex((r) => r.code === currentRank.code);
  const nextRank =
    currentIdx >= 0 && currentIdx + 1 < sorted.length
      ? sorted[currentIdx + 1]!
      : null;

  if (!nextRank) {
    return {
      currentRank,
      nextRank: null,
      eloToNextRank: null,
      progressPercent: 100,
    };
  }

  const span = Math.max(1, nextRank.minElo - currentRank.minElo);
  const intoTier = Math.max(0, elo - currentRank.minElo);
  const progressPercent = Math.min(
    99,
    Math.max(0, Math.floor((intoTier / span) * 100)),
  );

  return {
    currentRank,
    nextRank,
    eloToNextRank: Math.max(1, nextRank.minElo - elo),
    progressPercent,
  };
}

export function formatRankDisplay(rank: Pick<RankTierDefinition, 'rankNumber' | 'name'>): string {
  return rank.name.toLowerCase() === `r${rank.rankNumber}`
    ? rank.name
    : `r${rank.rankNumber} (${rank.name})`;
}

export function renderProgressBar(percent: number, length = 10): string {
  const clamped = Math.min(100, Math.max(0, percent));
  const filled = Math.round((clamped / 100) * length);
  return `${'█'.repeat(filled)}${'░'.repeat(Math.max(0, length - filled))} ${clamped}%`;
}

export class RankSyncService {
  constructor(
    private readonly roleAdapter: DiscordMemberRoleAdapter,
    private readonly logger: Logger,
  ) {}

  async syncPlayerRankRole(params: {
    guildId: string;
    discordId: string;
    previousElo: number;
    newElo: number;
    ranks: readonly RankTierDefinition[];
  }): Promise<RankSyncOutcome> {
    const previousRank = resolveRankForElo(params.previousElo, params.ranks);
    const newRank = resolveRankForElo(params.newElo, params.ranks);

    const direction: RankSyncOutcome['direction'] =
      newRank.rankNumber > previousRank.rankNumber
        ? 'PROMOTED'
        : newRank.rankNumber < previousRank.rankNumber
          ? 'DEMOTED'
          : 'UNCHANGED';

    const managedRankRoleIds = new Set(
      params.ranks
        .map((r) => r.discordRoleId)
        .filter((id): id is string => Boolean(id)),
    );

    const rolesAdded: string[] = [];
    const rolesRemoved: string[] = [];

    if (managedRankRoleIds.size === 0) {
      return { previousRank, newRank, direction, rolesAdded, rolesRemoved };
    }

    try {
      const currentRoles = await this.roleAdapter.getMemberRoleIds(
        params.guildId,
        params.discordId,
      );
      const currentRoleSet = new Set(currentRoles);

      // Remove ONLY stale EloRankDefinition roles — NEVER touch Staff, Founder, Verified, or Booster roles
      for (const roleId of managedRankRoleIds) {
        if (roleId !== newRank.discordRoleId && currentRoleSet.has(roleId)) {
          await this.roleAdapter.removeRole(
            params.guildId,
            params.discordId,
            roleId,
            `AACL Rank Sync: ${formatRankDisplay(newRank)} (${params.newElo} Elo)`,
          );
          rolesRemoved.push(roleId);
        }
      }

      if (newRank.discordRoleId && !currentRoleSet.has(newRank.discordRoleId)) {
        await this.roleAdapter.addRole(
          params.guildId,
          params.discordId,
          newRank.discordRoleId,
          `AACL Rank Sync: ${formatRankDisplay(newRank)} (${params.newElo} Elo)`,
        );
        rolesAdded.push(newRank.discordRoleId);
      }
    } catch (err) {
      this.logger.warn(
        {
          err,
          guildId: params.guildId,
          discordId: params.discordId,
          targetRank: newRank.code,
        },
        'Non-fatal error syncing Discord Elo rank roles (check bot role hierarchy/permissions)',
      );
    }

    return { previousRank, newRank, direction, rolesAdded, rolesRemoved };
  }
}

export function createDiscordMemberRoleAdapter(
  client: Client,
): DiscordMemberRoleAdapter {
  return {
    async getMemberRoleIds(guildId, discordId) {
      if (!client.isReady()) return [];
      const guild = await client.guilds.fetch(guildId);
      const member = await guild.members.fetch(discordId);
      return Array.from(member.roles.cache.keys());
    },

    async addRole(guildId, discordId, roleId, reason) {
      if (!client.isReady()) return;
      const guild = await client.guilds.fetch(guildId);
      const member = await guild.members.fetch(discordId);
      await member.roles.add(roleId, reason);
    },

    async removeRole(guildId, discordId, roleId, reason) {
      if (!client.isReady()) return;
      const guild = await client.guilds.fetch(guildId);
      const member = await guild.members.fetch(discordId);
      await member.roles.remove(roleId, reason);
    },
  };
}
