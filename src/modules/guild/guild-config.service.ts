import type { GuildConfig, PrismaClient } from '@prisma/client';

export interface DefaultRankSeed {
  rankNumber: number;
  code: string;
  name: string;
  minElo: number;
  maxElo: number | null;
  colorHex: string;
}

export const DEFAULT_AACL_RANKS: readonly DefaultRankSeed[] = [
  { rankNumber: 1, code: 'RANK_1_STARTER', name: 'Starter', minElo: 0, maxElo: 799, colorHex: '#95A5A6' },
  { rankNumber: 2, code: 'RANK_2_BEGINNER', name: 'Beginner', minElo: 800, maxElo: 899, colorHex: '#7F8C8D' },
  { rankNumber: 3, code: 'RANK_3_LEARNER', name: 'Learner', minElo: 900, maxElo: 999, colorHex: '#3498DB' },
  { rankNumber: 4, code: 'RANK_4_IMPROVING', name: 'Improving', minElo: 1000, maxElo: 1099, colorHex: '#2ECC71' },
  { rankNumber: 5, code: 'RANK_5_SKILLED', name: 'Skilled', minElo: 1100, maxElo: 1199, colorHex: '#1ABC9C' },
  { rankNumber: 6, code: 'RANK_6_ADVANCED', name: 'Advanced', minElo: 1200, maxElo: 1299, colorHex: '#9B59B6' },
  { rankNumber: 7, code: 'RANK_7_EXPERT', name: 'Expert', minElo: 1300, maxElo: 1399, colorHex: '#E67E22' },
  { rankNumber: 8, code: 'RANK_8_PROFESSIONAL', name: 'Professional', minElo: 1400, maxElo: 1499, colorHex: '#E74C3C' },
  { rankNumber: 9, code: 'RANK_9_MASTER', name: 'Master', minElo: 1500, maxElo: 1599, colorHex: '#F1C40F' },
  { rankNumber: 10, code: 'RANK_10_ELITE', name: 'Elite', minElo: 1600, maxElo: null, colorHex: '#FF2E63' },
] as const;

export interface DefaultAbilitySeed {
  code: string;
  name: string;
  tier: 'F2P' | 'P2W';
}

export const DEFAULT_ABILITY_POOL: readonly DefaultAbilitySeed[] = [
  // F2P Abilities (25)
  { code: 'WIND', name: 'Wind', tier: 'F2P' },
  { code: 'FIRE', name: 'Fire', tier: 'F2P' },
  { code: 'WATER', name: 'Water', tier: 'F2P' },
  { code: 'ROCK', name: 'Rock', tier: 'F2P' },
  { code: 'ICE', name: 'Ice', tier: 'F2P' },
  { code: 'LIGHTNING', name: 'Lightning', tier: 'F2P' },
  { code: 'PSYCHIC', name: 'Psychic', tier: 'F2P' },
  { code: 'ARCHER', name: 'Archer', tier: 'F2P' },
  { code: 'NINJA', name: 'Ninja', tier: 'F2P' },
  { code: 'SLIME', name: 'Slime', tier: 'F2P' },
  { code: 'BRAWLER', name: 'Brawler', tier: 'F2P' },
  { code: 'PIRATE', name: 'Pirate', tier: 'F2P' },
  { code: 'BEAM', name: 'Beam', tier: 'F2P' },
  { code: 'KNIGHT', name: 'Knight', tier: 'F2P' },
  { code: 'THE_HERO', name: 'The Hero', tier: 'F2P' },
  { code: 'RETRO_FIGHTER', name: 'Retro Fighter', tier: 'F2P' },
  { code: 'SHADOW', name: 'Shadow', tier: 'F2P' },
  { code: 'VAMPIRE', name: 'Vampire', tier: 'F2P' },
  { code: 'CURSED', name: 'Cursed', tier: 'F2P' },
  { code: 'INFERNO', name: 'Inferno', tier: 'F2P' },
  { code: 'NECROMANCER', name: 'Necromancer', tier: 'F2P' },
  { code: 'KINETIC', name: 'Kinetic', tier: 'F2P' },
  { code: 'FIREGOD', name: 'Firegod', tier: 'F2P' },
  { code: 'RED_LIGHTNING', name: 'Red Lightning', tier: 'F2P' },
  { code: 'BLUE_FIRE', name: 'Blue Fire', tier: 'F2P' },

  // P2W Abilities (8)
  { code: 'REAPER', name: 'Reaper', tier: 'P2W' },
  { code: 'SPACE', name: 'Space', tier: 'P2W' },
  { code: 'OUTLAW', name: 'Outlaw', tier: 'P2W' },
  { code: 'ANGELIC', name: 'Angelic', tier: 'P2W' },
  { code: 'HORSEMAN', name: 'Horseman', tier: 'P2W' },
  { code: 'MONKEY_KING', name: 'Monkey King', tier: 'P2W' },
  { code: 'ONE_PUNCH', name: 'One Punch', tier: 'P2W' },
  { code: 'ASCENDED_SORCERER', name: 'Ascended Sorcerer', tier: 'P2W' },
] as const;

export interface GuildConfigRepository {
  findByGuildId(guildId: string): Promise<GuildConfig | null>;
  ensureGuildConfig(guildId: string, bootstrapFounderIds?: string[]): Promise<GuildConfig>;
}

export class PrismaGuildConfigService implements GuildConfigRepository {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly bootstrapFounderIds: readonly string[] = [],
    private readonly defaultPrefix = '?',
  ) {}

  async findByGuildId(guildId: string): Promise<GuildConfig | null> {
    return this.prisma.guildConfig.findUnique({ where: { guildId } });
  }

  async ensureGuildConfig(
    guildId: string,
    founderIds: string[] = [...this.bootstrapFounderIds],
  ): Promise<GuildConfig> {
    const existing = await this.prisma.guildConfig.findUnique({
      where: { guildId },
    });
    if (existing) {
      return existing;
    }

    return this.prisma.$transaction(async (tx) => {
      const created = await tx.guildConfig.create({
        data: {
          guildId,
          commandPrefix: this.defaultPrefix,
          founderIds: Array.from(new Set(founderIds)),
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

      return created;
    });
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
