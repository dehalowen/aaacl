import type { GuildConfig, PrismaClient } from '@prisma/client';

export interface DefaultRankSeed {
  rankNumber: number;
  code: string;
  name: string;
  minElo: number;
  maxElo: number | null;
  discordRoleId: string;
  colorHex: string;
}

export const DEFAULT_VERIFIED_ROLE_ID = '1579634447362293880';
export const DEFAULT_SEARCH_CHANNEL_ID = '1579441895891935365';
export const DEFAULT_RESULTS_CHANNEL_ID = '1579632054956466237';

export const DEFAULT_AACL_RANKS: readonly DefaultRankSeed[] = [
  { rankNumber: 1, code: 'RANK_1_STARTER', name: 'r1', minElo: 0, maxElo: 799, discordRoleId: '1579448108126048326', colorHex: '#95A5A6' },
  { rankNumber: 2, code: 'RANK_2_BEGINNER', name: 'r2', minElo: 800, maxElo: 899, discordRoleId: '1579448099351302144', colorHex: '#7F8C8D' },
  { rankNumber: 3, code: 'RANK_3_LEARNER', name: 'r3', minElo: 900, maxElo: 999, discordRoleId: '1579448086848077844', colorHex: '#3498DB' },
  { rankNumber: 4, code: 'RANK_4_IMPROVING', name: 'r4', minElo: 1000, maxElo: 1099, discordRoleId: '1579448056057696347', colorHex: '#2ECC71' },
  { rankNumber: 5, code: 'RANK_5_SKILLED', name: 'r5', minElo: 1100, maxElo: 1199, discordRoleId: '1579448112844509185', colorHex: '#1ABC9C' },
  { rankNumber: 6, code: 'RANK_6_ADVANCED', name: 'r6', minElo: 1200, maxElo: 1299, discordRoleId: '1579448049468702772', colorHex: '#9B59B6' },
  { rankNumber: 7, code: 'RANK_7_EXPERT', name: 'r7', minElo: 1300, maxElo: 1399, discordRoleId: '1579448104363630602', colorHex: '#E67E22' },
  { rankNumber: 8, code: 'RANK_8_PROFESSIONAL', name: 'r8', minElo: 1400, maxElo: 1499, discordRoleId: '1579448092485488711', colorHex: '#E74C3C' },
  { rankNumber: 9, code: 'RANK_9_MASTER', name: 'r9', minElo: 1500, maxElo: 1599, discordRoleId: '1579448061090988133', colorHex: '#F1C40F' },
  { rankNumber: 10, code: 'RANK_10_ELITE', name: 'r10', minElo: 1600, maxElo: null, discordRoleId: '1579447216869740565', colorHex: '#FF2E63' },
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
          verifiedRoleId: DEFAULT_VERIFIED_ROLE_ID,
          searchChannelId: DEFAULT_SEARCH_CHANNEL_ID,
          resultsChannelId: DEFAULT_RESULTS_CHANNEL_ID,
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
