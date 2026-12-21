import type { Client } from 'discord.js';
import type { Logger } from 'pino';
import { DEFAULT_AACL_RANKS } from '../guild/guild-config.service.js';
import { STARTING_ELO } from './aacl-elo-calculator.js';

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

export const MAX_TIER_MIN_ELO = 2200;
export const MAX_LEVEL_STEP_ELO = 100;

export function getMaxLevel(elo: number): number | null {
  const clamped = Math.max(0, Math.round(elo));
  if (clamped < MAX_TIER_MIN_ELO) return null;
  return Math.floor((clamped - MAX_TIER_MIN_ELO) / MAX_LEVEL_STEP_ELO) + 1;
}

export function formatRankLabelForElo(
  elo: number,
  fallbackRank?: Pick<RankTierDefinition, 'rankNumber' | 'name'>,
): string {
  const lv = getMaxLevel(elo);
  if (lv !== null) return `MAX Lv.${lv}`;
  if (fallbackRank) return formatRankDisplay(fallbackRank);
  return formatRankDisplay(resolveRankForElo(elo, getDefaultRankDefinitions()));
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
  const clampedElo = Math.max(0, Math.round(elo));
  const sorted = [
    ...(ranks.length > 0 ? ranks : getDefaultRankDefinitions()),
  ].sort((a, b) => a.rankNumber - b.rankNumber);

  const maxLv = getMaxLevel(clampedElo);
  if (maxLv !== null) {
    const tierStart = MAX_TIER_MIN_ELO + (maxLv - 1) * MAX_LEVEL_STEP_ELO;
    const nextStart = MAX_TIER_MIN_ELO + maxLv * MAX_LEVEL_STEP_ELO;
    const intoTier = Math.max(0, clampedElo - tierStart);
    const progressPercent = Math.min(
      99,
      Math.max(0, Math.floor((intoTier / MAX_LEVEL_STEP_ELO) * 100)),
    );
    return {
      currentRank: {
        rankNumber: 10 + maxLv,
        code: `MAX_LV_${maxLv}`,
        name: `MAX Lv.${maxLv}`,
        minElo: tierStart,
        maxElo: nextStart - 1,
        discordRoleId: null,
        colorHex: '#FACC15',
      },
      nextRank: {
        rankNumber: 10 + maxLv + 1,
        code: `MAX_LV_${maxLv + 1}`,
        name: `MAX Lv.${maxLv + 1}`,
        minElo: nextStart,
        maxElo: null,
        discordRoleId: null,
        colorHex: '#FACC15',
      },
      eloToNextRank: Math.max(1, nextStart - clampedElo),
      progressPercent,
    };
  }

  const currentRank = resolveRankForElo(clampedElo, sorted);
  const currentIdx = sorted.findIndex((r) => r.code === currentRank.code);
  const nextRank =
    currentIdx >= 0 && currentIdx + 1 < sorted.length
      ? sorted[currentIdx + 1]!
      : {
          rankNumber: 11,
          code: 'MAX_LV_1',
          name: 'MAX Lv.1',
          minElo: MAX_TIER_MIN_ELO,
          maxElo: null,
          discordRoleId: null,
          colorHex: '#FACC15',
        };

  const tierStart =
    currentRank.rankNumber === 1 &&
    currentRank.minElo === 0 &&
    nextRank.minElo > STARTING_ELO
      ? STARTING_ELO
      : currentRank.minElo;
  const span = Math.max(1, nextRank.minElo - tierStart);
  const intoTier = Math.max(0, clampedElo - tierStart);
  const progressPercent = Math.min(
    99,
    Math.max(0, Math.floor((intoTier / span) * 100)),
  );

  return {
    currentRank,
    nextRank,
    eloToNextRank: Math.max(1, nextRank.minElo - clampedElo),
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
    maxRoleId?: string | null;
  }): Promise<RankSyncOutcome> {
    const previousRank = resolveRankForElo(params.previousElo, params.ranks);
    const newRank = resolveRankForElo(params.newElo, params.ranks);
    const prevMaxLv = getMaxLevel(params.previousElo) ?? 0;
    const newMaxLv = getMaxLevel(params.newElo) ?? 0;

    const direction: RankSyncOutcome['direction'] =
      newMaxLv > prevMaxLv || (newMaxLv === prevMaxLv && newRank.rankNumber > previousRank.rankNumber)
        ? 'PROMOTED'
        : newMaxLv < prevMaxLv || (newMaxLv === prevMaxLv && newRank.rankNumber < previousRank.rankNumber)
          ? 'DEMOTED'
          : 'UNCHANGED';

    // Target role: if >= 2200 and maxRoleId configured, use maxRoleId; otherwise fall back to r10
    const targetRoleId =
      newMaxLv > 0 && params.maxRoleId
        ? params.maxRoleId
        : newRank.discordRoleId;

    const managedRankRoleIds = new Set(
      params.ranks
        .map((r) => r.discordRoleId)
        .filter((id): id is string => Boolean(id)),
    );
    if (params.maxRoleId) {
      managedRankRoleIds.add(params.maxRoleId);
    }

    const rolesAdded: string[] = [];
    const rolesRemoved: string[] = [];

    if (managedRankRoleIds.size === 0) {
      return { previousRank, newRank, direction, rolesAdded, rolesRemoved };
    }

    const rankLabel = formatRankLabelForElo(params.newElo, newRank);

    try {
      const currentRoles = await this.roleAdapter.getMemberRoleIds(
        params.guildId,
        params.discordId,
      );
      const currentRoleSet = new Set(currentRoles);

      // Remove ONLY stale rank/MAX roles — NEVER touch Staff, Founder, Verified, or Booster roles
      for (const roleId of managedRankRoleIds) {
        if (roleId !== targetRoleId && currentRoleSet.has(roleId)) {
          await this.roleAdapter.removeRole(
            params.guildId,
            params.discordId,
            roleId,
            `AAL Rank Sync: ${rankLabel} (${params.newElo} Elo)`,
          );
          rolesRemoved.push(roleId);
        }
      }

      if (targetRoleId && !currentRoleSet.has(targetRoleId)) {
        await this.roleAdapter.addRole(
          params.guildId,
          params.discordId,
          targetRoleId,
          `AAL Rank Sync: ${rankLabel} (${params.newElo} Elo)`,
        );
        rolesAdded.push(targetRoleId);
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
