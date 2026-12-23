import { describe, expect, it, vi } from 'vitest';
import {
  Collection,
  PermissionsBitField,
  type Client,
} from 'discord.js';
import type { GuildConfig } from '@prisma/client';
import { createLogger } from '../src/shared/logger.js';
import { StaffAuditService } from '../src/modules/security/audit.service.js';
import { RbacService } from '../src/modules/security/rbac.service.js';
import { AdminService } from '../src/modules/admin/admin.service.js';
import type { AdminStore } from '../src/modules/admin/admin.store.js';
import type { RankSyncService } from '../src/modules/elo/rank-sync.service.js';
import { createPhase6Commands } from '../src/bot/commands/admin/admin.commands.js';
import { createLaunchCheckCommand } from '../src/bot/commands/builtins/launch-check.command.js';

const GUILD_ID = '1579440202265530410';
const FOUNDER_ID = '654773785337004093';
const BOT_MANAGED_ROLE_ID = '1579585171085332605';
const REAL_MOD_ROLE_ID = '1579591102619713718';
const VERIFIED_ROLE_ID = '1579634447362293880';
const QUARANTINE_ROLE_ID = '1579634447362293881';

const MAX_ROLE_ID = '1579634447362293882';

const EXPECTED_RANKS = [
  { rankNumber: 1, name: 'r1', minElo: 0, maxElo: 1099, discordRoleId: '200000000000000001' },
  { rankNumber: 2, name: 'r2', minElo: 1100, maxElo: 1199, discordRoleId: '200000000000000002' },
  { rankNumber: 3, name: 'r3', minElo: 1200, maxElo: 1299, discordRoleId: '200000000000000003' },
  { rankNumber: 4, name: 'r4', minElo: 1300, maxElo: 1399, discordRoleId: '200000000000000004' },
  { rankNumber: 5, name: 'r5', minElo: 1400, maxElo: 1499, discordRoleId: '200000000000000005' },
  { rankNumber: 6, name: 'r6', minElo: 1500, maxElo: 1619, discordRoleId: '200000000000000006' },
  { rankNumber: 7, name: 'r7', minElo: 1620, maxElo: 1739, discordRoleId: '200000000000000007' },
  { rankNumber: 8, name: 'r8', minElo: 1740, maxElo: 1889, discordRoleId: '200000000000000008' },
  { rankNumber: 9, name: 'r9', minElo: 1890, maxElo: 2049, discordRoleId: '200000000000000009' },
  { rankNumber: 10, name: 'r10', minElo: 2050, maxElo: 2199, discordRoleId: '200000000000000010' },
];

function makeGuildConfig(): GuildConfig {
  return {
    id: 'cfg_1',
    guildId: GUILD_ID,
    commandPrefix: '?',
    founderIds: [FOUNDER_ID],
    moderatorRoleIds: [BOT_MANAGED_ROLE_ID],
    verifiedRoleId: VERIFIED_ROLE_ID,
    maxRoleId: MAX_ROLE_ID,
    lockedRoleId: null,
    quarantineRoleId: QUARANTINE_ROLE_ID,
    quarantinedRoleId: QUARANTINE_ROLE_ID,
    welcomeChannelId: '100000000000000001',
    verificationChannelId: '100000000000000002',
    rulesChannelId: '100000000000000003',
    doNotTypeChannelId: null,
    searchChannelId: '100000000000000004',
    searchPanelMessageId: null,
    duelChannelId: '100000000000000005',
    resultsChannelId: '100000000000000006',
    clipsChannelId: '100000000000000007',
    requireModClipApproval: false,
    streaksChannelId: '100000000000000008',
    leaderboardChannelId: null,
    botCommandsChannelId: null,
    ticketsChannelId: '100000000000000009',
    ticketLogsChannelId: '100000000000000010',
    honeypotChannelId: '100000000000000011',
    staffAlertsChannelId: '100000000000000012',
    staffAuditLogChannelId: '100000000000000013',
    staffSecurityAlertsChannelId: '100000000000000014',
    staffModChatChannelId: null,
    messageLogChannelId: null,
    minRobloxAccountAgeDays: 30,
    blockUnderageRobloxAccounts: true,
    relinkCooldownHours: 24,
    confirmTimeoutMinutes: 30,
    leaverPenaltyTotalElo: 25,
    leaverQueueBanMinutes: 120,
    randomAuditPercent: 10,
    requireVideoOnEveryMatch: true,
    allowedVideoHosts: ['medal.tv', 'youtube.com', 'youtu.be'],
    streakMilestones: [3, 5, 7, 10, 15, 20, 25],
    streakBreakerThreshold: 5,
    drawResetsStreak: false,
    minMatchDurationSeconds: 90,
    pairFarmingDailyThreshold: 3,
    pairFarmingConsecutiveDays: 3,
    pairFarmingWindowDays: 7,
    pairFarmingWindowMinDays: 4,
    pairLockDurationDays: 7,
    smallPoolActiveThreshold: 8,
    activePlayerWindowDays: 14,
    autoApplyPairLock: true,
    modMaxPenaltiesPerHour: 5,
    minDiscordAccountAgeDays: 7,
    raidJoinThreshold: 6,
    raidJoinWindowSeconds: 15,
    lockdownActive: false,
    antiNukeEnabled: true,
    antiNukeLockdownEnabled: false,
    antiNukeWindowSeconds: 60,
    antiNukeDeleteThreshold: 3,
    antiNukeBanKickThreshold: 3,
    antiNukeWebhookThreshold: 2,
    currentSeasonNumber: 1,
    createdAt: new Date(),
    updatedAt: new Date(),
  };
}

function makeMockClient(config: GuildConfig): Client {
  const allPerms = new PermissionsBitField([
    PermissionsBitField.Flags.ViewChannel,
    PermissionsBitField.Flags.SendMessages,
    PermissionsBitField.Flags.EmbedLinks,
    PermissionsBitField.Flags.CreatePrivateThreads,
    PermissionsBitField.Flags.SendMessagesInThreads,
    PermissionsBitField.Flags.ManageThreads,
    PermissionsBitField.Flags.AttachFiles,
    PermissionsBitField.Flags.ManageMessages,
    PermissionsBitField.Flags.ReadMessageHistory,
    PermissionsBitField.Flags.ManageChannels,
  ]);

  const channelIds = [
    config.searchChannelId,
    config.resultsChannelId,
    config.clipsChannelId,
    config.streaksChannelId,
    config.ticketsChannelId,
    config.ticketLogsChannelId,
    config.duelChannelId,
    config.staffAlertsChannelId,
    config.staffAuditLogChannelId,
    config.staffSecurityAlertsChannelId,
    config.honeypotChannelId,
    config.welcomeChannelId,
    config.verificationChannelId,
    config.rulesChannelId,
  ].filter((id): id is string => Boolean(id));

  const channels = new Collection<string, unknown>();
  for (const id of channelIds) {
    channels.set(id, {
      id,
      permissionsFor: () => allPerms,
    });
  }

  const roles = new Collection<string, { id: string; position: number; managed: boolean }>([
    [BOT_MANAGED_ROLE_ID, { id: BOT_MANAGED_ROLE_ID, position: 20, managed: true }],
    [REAL_MOD_ROLE_ID, { id: REAL_MOD_ROLE_ID, position: 15, managed: false }],
    [VERIFIED_ROLE_ID, { id: VERIFIED_ROLE_ID, position: 5, managed: false }],
    [QUARANTINE_ROLE_ID, { id: QUARANTINE_ROLE_ID, position: 4, managed: false }],
    [MAX_ROLE_ID, { id: MAX_ROLE_ID, position: 12, managed: false }],
    ...EXPECTED_RANKS.map((rk) => [
      rk.discordRoleId,
      { id: rk.discordRoleId, position: 1 + rk.rankNumber, managed: false },
    ] as [string, { id: string; position: number; managed: boolean }]),
  ]);

  const guild = {
    id: GUILD_ID,
    channels: { fetch: vi.fn(async () => channels) },
    roles: { fetch: vi.fn(async () => roles) },
    members: {
      fetchMe: vi.fn(async () => ({
        roles: { highest: { position: 30 } },
      })),
    },
  };

  return {
    isReady: () => true,
    guilds: {
      cache: new Collection([[GUILD_ID, guild]]),
      fetch: vi.fn(async () => guild),
    },
  } as unknown as Client;
}

describe('Phase 22: /guild-config roles mod replace & /launch-check sync', () => {
  it('replaces bot-managed mod role with real @Moderator so /launch-check immediately reports 0 warn / 0 fail', async () => {
    let dbConfig = makeGuildConfig();
    let cachedConfig: GuildConfig | null = dbConfig;
    const invalidateCache = vi.fn(() => {
      cachedConfig = null;
    });

    const store: Partial<AdminStore> = {
      getGuildConfig: async () => {
        if (!cachedConfig) cachedConfig = dbConfig;
        return cachedConfig;
      },
      updateGuildConfig: async (_guildId, patch) => {
        dbConfig = {
          ...dbConfig,
          ...(patch as Partial<GuildConfig>),
        };
        invalidateCache();
        return dbConfig;
      },
    };

    const logger = createLogger({ level: 'silent' });
    const auditService = new StaffAuditService(
      {
        create: async () => ({} as never),
        countRecentAllowedPenalties: async () => 0,
      },
      logger,
    );
    const adminService = new AdminService(
      store as AdminStore,
      {} as RankSyncService,
      new RbacService(auditService),
      auditService,
    );

    const guildConfigCmd = createPhase6Commands(adminService).find(
      (c) => c.name === 'guild-config',
    )!;
    const rolesSub = guildConfigCmd.subcommands!.find((s) => s.name === 'roles')!;

    const launchCheckCmd = createLaunchCheckCommand({
      getClient: () => makeMockClient(dbConfig),
      loadGuildData: async () => {
        invalidateCache();
        if (!cachedConfig) cachedConfig = dbConfig;
        return {
          config: cachedConfig,
          ranks: EXPECTED_RANKS,
          stuckMatchesCount: 0,
          disputedMatchesCount: 0,
          openTicketsCount: 0,
        };
      },
      getPortalStatus: () => ({
        verifyMode: 'oauth',
        oauthConfigured: true,
        publicBaseUrl: 'https://aal.example.com',
      }),
    });

    // 1. Before fix: bot-managed role triggers warning
    let beforeJson = '';
    await launchCheckCmd.execute!({
      source: 'slash',
      guildId: GUILD_ID,
      channelId: 'ch_staff',
      actorDiscordId: FOUNDER_ID,
      actorRoleIds: [],
      actorLevel: 'FOUNDER',
      commandName: 'launch-check',
      args: {},
      rawPrefixArgs: [],
      reply: async (p) => {
        beforeJson = JSON.stringify(p.embeds?.[0]?.toJSON() ?? {});
      },
    });
    expect(beforeJson).toContain('is a bot-managed role');

    // 2. Run /guild-config roles mod:@Moderator
    let updateReply = '';
    await rolesSub.execute({
      source: 'slash',
      guildId: GUILD_ID,
      channelId: 'ch_staff',
      actorDiscordId: FOUNDER_ID,
      actorRoleIds: [],
      actorLevel: 'FOUNDER',
      commandName: 'guild-config',
      subcommandName: 'roles',
      args: { mod: REAL_MOD_ROLE_ID },
      rawPrefixArgs: [],
      reply: async (p) => {
        updateReply = p.content ?? '';
      },
    });
    expect(updateReply).toContain(`<@&${REAL_MOD_ROLE_ID}>`);
    expect(dbConfig.moderatorRoleIds).toEqual([REAL_MOD_ROLE_ID]);
    expect(invalidateCache).toHaveBeenCalled();

    // 3. Immediately next tick: /launch-check passes with 0 warn / 0 fail and shows @Moderator
    let afterEmbed: {
      description?: string;
      fields?: Array<{ name: string; value: string }>;
    } = {};
    await launchCheckCmd.execute!({
      source: 'slash',
      guildId: GUILD_ID,
      channelId: 'ch_staff',
      actorDiscordId: FOUNDER_ID,
      actorRoleIds: [],
      actorLevel: 'FOUNDER',
      commandName: 'launch-check',
      args: {},
      rawPrefixArgs: [],
      reply: async (p) => {
        afterEmbed = (p.embeds?.[0]?.toJSON() ?? {}) as typeof afterEmbed;
      },
    });

    expect(afterEmbed.description).toContain('READY FOR LAUNCH');
    expect(afterEmbed.description).toContain('`0` warn');
    expect(afterEmbed.description).toContain('`0` fail');
    const roleField = afterEmbed.fields?.find((f) => f.name === 'Role Hierarchy')?.value ?? '';
    expect(roleField).toContain(`✅ **Moderator:** <@&${REAL_MOD_ROLE_ID}> (pos 15)`);
    expect(roleField).not.toContain('bot-managed role');
  });

  it('prefers real non-managed moderator role in /launch-check if a legacy DB row still has bot role at index 0', async () => {
    const legacyConfig = makeGuildConfig();
    legacyConfig.moderatorRoleIds = [BOT_MANAGED_ROLE_ID, REAL_MOD_ROLE_ID];

    const launchCheckCmd = createLaunchCheckCommand({
      getClient: () => makeMockClient(legacyConfig),
      loadGuildData: async () => ({
        config: legacyConfig,
        ranks: EXPECTED_RANKS,
        stuckMatchesCount: 0,
        disputedMatchesCount: 0,
        openTicketsCount: 0,
      }),
      getPortalStatus: () => ({
        verifyMode: 'oauth',
        oauthConfigured: true,
        publicBaseUrl: 'https://aal.example.com',
      }),
    });

    let afterEmbed: {
      description?: string;
      fields?: Array<{ name: string; value: string }>;
    } = {};
    await launchCheckCmd.execute!({
      source: 'slash',
      guildId: GUILD_ID,
      channelId: 'ch_staff',
      actorDiscordId: FOUNDER_ID,
      actorRoleIds: [],
      actorLevel: 'FOUNDER',
      commandName: 'launch-check',
      args: {},
      rawPrefixArgs: [],
      reply: async (p) => {
        afterEmbed = (p.embeds?.[0]?.toJSON() ?? {}) as typeof afterEmbed;
      },
    });

    expect(afterEmbed.description).toContain('`0` warn');
    expect(afterEmbed.description).toContain('`0` fail');
    const roleField = afterEmbed.fields?.find((f) => f.name === 'Role Hierarchy')?.value ?? '';
    expect(roleField).toContain(`✅ **Moderator:** <@&${REAL_MOD_ROLE_ID}> (pos 15)`);
  });
});
