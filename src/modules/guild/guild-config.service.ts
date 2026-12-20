import type { GuildConfig, PrismaClient } from '@prisma/client';

export interface DefaultRankSeed {
  rankNumber: number;
  code: string;
  name: string;
  minElo: number;
  maxElo: number | null;
  discordRoleId: string | null;
  colorHex: string;
}

export const DEFAULT_AACL_RANKS: readonly DefaultRankSeed[] = [
  { rankNumber: 1, code: 'RANK_1_STARTER', name: 'r1', minElo: 0, maxElo: 1099, discordRoleId: null, colorHex: '#95A5A6' },
  { rankNumber: 2, code: 'RANK_2_BEGINNER', name: 'r2', minElo: 1100, maxElo: 1199, discordRoleId: null, colorHex: '#7F8C8D' },
  { rankNumber: 3, code: 'RANK_3_LEARNER', name: 'r3', minElo: 1200, maxElo: 1299, discordRoleId: null, colorHex: '#3498DB' },
  { rankNumber: 4, code: 'RANK_4_IMPROVING', name: 'r4', minElo: 1300, maxElo: 1399, discordRoleId: null, colorHex: '#2ECC71' },
  { rankNumber: 5, code: 'RANK_5_SKILLED', name: 'r5', minElo: 1400, maxElo: 1499, discordRoleId: null, colorHex: '#1ABC9C' },
  { rankNumber: 6, code: 'RANK_6_ADVANCED', name: 'r6', minElo: 1500, maxElo: 1619, discordRoleId: null, colorHex: '#9B59B6' },
  { rankNumber: 7, code: 'RANK_7_EXPERT', name: 'r7', minElo: 1620, maxElo: 1739, discordRoleId: null, colorHex: '#E67E22' },
  { rankNumber: 8, code: 'RANK_8_PROFESSIONAL', name: 'r8', minElo: 1740, maxElo: 1889, discordRoleId: null, colorHex: '#E74C3C' },
  { rankNumber: 9, code: 'RANK_9_MASTER', name: 'r9', minElo: 1890, maxElo: 2049, discordRoleId: null, colorHex: '#F1C40F' },
  { rankNumber: 10, code: 'RANK_10_ELITE', name: 'r10', minElo: 2050, maxElo: 2199, discordRoleId: null, colorHex: '#FF2E63' },
] as const;

export interface DefaultAbilitySeed {
  code: string;
  name: string;
  tier: 'F2P' | 'P2W';
}

export const DEFAULT_ABILITY_POOL: readonly DefaultAbilitySeed[] = [
  // F2P Abilities (25)
  { code: 'ARCHER', name: 'Archer Ability', tier: 'F2P' },
  { code: 'BEAM', name: 'Beam Ability', tier: 'F2P' },
  { code: 'BLUE_FIRE', name: 'Blue Fire Ability', tier: 'F2P' },
  { code: 'BRAWLER', name: 'Brawler Ability', tier: 'F2P' },
  { code: 'CURSED', name: 'Cursed Ability', tier: 'F2P' },
  { code: 'FIRE', name: 'Fire Ability', tier: 'F2P' },
  { code: 'FIREGOD', name: 'Firegod Ability', tier: 'F2P' },
  { code: 'ICE', name: 'Ice Ability', tier: 'F2P' },
  { code: 'INFERNO', name: 'Inferno Ability', tier: 'F2P' },
  { code: 'KINETIC', name: 'Kinetic Ability', tier: 'F2P' },
  { code: 'KNIGHT', name: 'Knight Ability', tier: 'F2P' },
  { code: 'LIGHTNING', name: 'Lightning Ability', tier: 'F2P' },
  { code: 'NECROMANCER', name: 'Necromancer Ability', tier: 'F2P' },
  { code: 'NINJA', name: 'Ninja Ability', tier: 'F2P' },
  { code: 'PIRATE', name: 'Pirate Ability', tier: 'F2P' },
  { code: 'PSYCHIC', name: 'Psychic Ability', tier: 'F2P' },
  { code: 'RED_LIGHTNING', name: 'Red Lightning Ability', tier: 'F2P' },
  { code: 'RETRO_FIGHTER', name: 'Retro Fighter Ability', tier: 'F2P' },
  { code: 'ROCK', name: 'Rock Ability', tier: 'F2P' },
  { code: 'SHADOW', name: 'Shadow Ability', tier: 'F2P' },
  { code: 'SLIME', name: 'Slime Ability', tier: 'F2P' },
  { code: 'THE_HERO', name: 'The Hero Ability', tier: 'F2P' },
  { code: 'VAMPIRE', name: 'Vampire Ability', tier: 'F2P' },
  { code: 'WATER', name: 'Water Ability', tier: 'F2P' },
  { code: 'WIND', name: 'Wind Ability', tier: 'F2P' },

  // P2W Abilities (8)
  { code: 'ANGELIC', name: 'Angelic Ability', tier: 'P2W' },
  { code: 'ASCENDENT', name: 'Ascendent Ability', tier: 'P2W' },
  { code: 'HORSEMAN', name: 'Horseman Ability', tier: 'P2W' },
  { code: 'MONKEY_KING', name: 'Monkey King Ability', tier: 'P2W' },
  { code: 'ONE_PUNCH', name: 'One Punch Ability', tier: 'P2W' },
  { code: 'REAPER', name: 'Reaper Ability', tier: 'P2W' },
  { code: 'SORCERER', name: 'Sorcerer Ability', tier: 'P2W' },
  { code: 'SPACE_OUTLAW', name: 'Space Outlaw Ability', tier: 'P2W' },
] as const;

export interface GuildConfigRepository {
  findByGuildId(guildId: string): Promise<GuildConfig | null>;
  ensureGuildConfig(guildId: string, bootstrapFounderIds?: string[]): Promise<GuildConfig>;
  invalidateCache?(guildId: string): void;
  getCachedPrefix?(guildId: string): string | undefined;
}

/**
 * Single source of truth resolving the guild's Quarantine role ID across
 * legacy `quarantineRoleId` and `quarantinedRoleId` columns.
 */
export function resolveQuarantineRoleId(
  config:
    | { quarantinedRoleId?: string | null; quarantineRoleId?: string | null }
    | null
    | undefined,
): string | null {
  if (!config) return null;
  const q1 = config.quarantinedRoleId?.trim();
  if (q1) return q1;
  const q2 = config.quarantineRoleId?.trim();
  if (q2) return q2;
  return null;
}

const DEFAULT_CONFIG_CACHE_TTL_MS = 45_000;
const MAX_CONFIG_CACHE_ENTRIES = 500;

export class PrismaGuildConfigService implements GuildConfigRepository {
  private readonly cache = new Map<
    string,
    { config: GuildConfig | null; expiresAt: number }
  >();
  private readonly cacheTtlMs: number;

  constructor(
    private readonly prisma: PrismaClient,
    private readonly bootstrapFounderIds: readonly string[] = [],
    private readonly defaultPrefix = '?',
    cacheTtlMs = DEFAULT_CONFIG_CACHE_TTL_MS,
  ) {
    this.cacheTtlMs = cacheTtlMs;
  }

  private setCache(guildId: string, config: GuildConfig | null, nowMs = Date.now()): void {
    if (this.cache.size >= MAX_CONFIG_CACHE_ENTRIES && !this.cache.has(guildId)) {
      const oldestKey = this.cache.keys().next().value;
      if (oldestKey) this.cache.delete(oldestKey);
    }
    this.cache.set(guildId, { config, expiresAt: nowMs + this.cacheTtlMs });
  }

  invalidateCache(guildId?: string): void {
    if (guildId) {
      this.cache.delete(guildId);
    } else {
      this.cache.clear();
    }
  }

  getCachedPrefix(guildId: string, nowMs = Date.now()): string | undefined {
    const entry = this.cache.get(guildId);
    if (!entry || entry.expiresAt <= nowMs) {
      return undefined;
    }
    return entry.config?.commandPrefix ?? this.defaultPrefix;
  }

  getDefaultPrefix(): string {
    return this.defaultPrefix;
  }

  async findByGuildId(guildId: string): Promise<GuildConfig | null> {
    const nowMs = Date.now();
    const cached = this.cache.get(guildId);
    if (cached && cached.expiresAt > nowMs) {
      return cached.config;
    }
    const found = await this.prisma.guildConfig.findUnique({ where: { guildId } });
    this.setCache(guildId, found, nowMs);
    return found;
  }

  async ensureGuildConfig(
    guildId: string,
    founderIds: string[] = [...this.bootstrapFounderIds],
  ): Promise<GuildConfig> {
    const nowMs = Date.now();
    const cached = this.cache.get(guildId);
    if (cached && cached.expiresAt > nowMs && cached.config) {
      return cached.config;
    }

    const existing = await this.prisma.guildConfig.findUnique({
      where: { guildId },
    });
    if (existing) {
      this.setCache(guildId, existing, nowMs);
      return existing;
    }

    const created = await this.prisma.$transaction(async (tx) => {
      const row = await tx.guildConfig.create({
        data: {
          guildId,
          commandPrefix: this.defaultPrefix,
          founderIds: Array.from(new Set(founderIds)),
          verifiedRoleId: null,
          lockedRoleId: null,
          searchChannelId: null,
          resultsChannelId: null,
          requireVideoOnEveryMatch: true,
        },
      });

      await tx.eloRankDefinition.createMany({
        data: DEFAULT_AACL_RANKS.map((rank) => ({
          guildId,
          rankNumber: rank.rankNumber,
          code: rank.code,
          name: rank.name,
          minElo: rank.minElo,
          maxElo: rank.maxElo,
          discordRoleId: rank.discordRoleId,
          colorHex: rank.colorHex,
        })),
        skipDuplicates: true,
      });

      await tx.abilityOption.createMany({
        data: DEFAULT_ABILITY_POOL.map((ability) => ({
          guildId,
          code: ability.code,
          name: ability.name,
          tier: ability.tier,
          isEnabled: true,
        })),
        skipDuplicates: true,
      });

      return row;
    });

    this.setCache(guildId, created, nowMs);
    return created;
  }

  getStaffChannelIds(config: GuildConfig | null): Set<string> {
    const ids = new Set<string>();
    if (!config) return ids;
    if (config.staffAlertsChannelId) ids.add(config.staffAlertsChannelId);
    if (config.staffAuditLogChannelId) ids.add(config.staffAuditLogChannelId);
    if (config.staffSecurityAlertsChannelId) ids.add(config.staffSecurityAlertsChannelId);
    if (config.staffModChatChannelId) ids.add(config.staffModChatChannelId);
    return ids;
  }
}
