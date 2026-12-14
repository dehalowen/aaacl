import { describe, expect, it } from 'vitest';
import pino from 'pino';
import type { GuildConfig } from '@prisma/client';
import {
  DEFAULT_AACL_RANKS,
  DEFAULT_ABILITY_POOL,
  DEFAULT_VERIFIED_ROLE_ID,
} from '../../src/modules/guild/guild-config.service.js';
import {
  formatRankDisplay,
  getDefaultRankDefinitions,
} from '../../src/modules/elo/rank-sync.service.js';
import {
  RobloxVerificationService,
} from '../../src/modules/verification/verification.service.js';
import type {
  BioVerificationSessionRecord,
  VerificationStore,
} from '../../src/modules/verification/verification.store.js';
import type { RobloxOAuthClient } from '../../src/modules/verification/roblox-oidc.client.js';
import {
  VERIFY_BIO_NEW_CODE_BUTTON_ID,
  buildBioChallengeReply,
} from '../../src/bot/commands/verification/verification.commands.js';
import { AdminService } from '../../src/modules/admin/admin.service.js';
import type { AdminStore } from '../../src/modules/admin/admin.store.js';
import { createPhase6Commands } from '../../src/bot/commands/admin/admin.commands.js';
import { CommandRegistry } from '../../src/bot/commands/registry.js';
import { HybridCommandRouter } from '../../src/bot/commands/router.js';
import { RbacService } from '../../src/modules/security/rbac.service.js';
import { StaffAuditService } from '../../src/modules/security/audit.service.js';
import { RankSyncService } from '../../src/modules/elo/rank-sync.service.js';
import { ApplicationCommandOptionType } from 'discord.js';

const silentLogger = pino({ enabled: false });

describe('Live Fixes: r1-r10 Ranks, ... Ability Pool, [New Code] Button & Typed /guild-config', () => {
  it('defines r1..r10 with exact Discord role IDs and Verified role ID', () => {
    expect(DEFAULT_VERIFIED_ROLE_ID).toBe('1579634447362293880');

    const expected: Array<[number, string, number, number | null, string]> = [
      [1, 'r1', 0, 799, '1579448108126048326'],
      [2, 'r2', 800, 899, '1579448099351302144'],
      [3, 'r3', 900, 999, '1579448086848077844'],
      [4, 'r4', 1000, 1099, '1579448056057696347'],
      [5, 'r5', 1100, 1199, '1579448112844509185'],
      [6, 'r6', 1200, 1299, '1579448049468702772'],
      [7, 'r7', 1300, 1399, '1579448104363630602'],
      [8, 'r8', 1400, 1499, '1579448092485488711'],
      [9, 'r9', 1500, 1599, '1579448061090988133'],
      [10, 'r10', 1600, null, '1579447216869740565'],
    ];

    expect(DEFAULT_AACL_RANKS).toHaveLength(10);
    const defs = getDefaultRankDefinitions();
    for (let i = 0; i < expected.length; i += 1) {
      const [num, name, minElo, maxElo, roleId] = expected[i]!;
      expect(defs[i]).toMatchObject({
        rankNumber: num,
        name,
        minElo,
        maxElo,
        discordRoleId: roleId,
      });
      expect(formatRankDisplay(defs[i]!)).toBe(name);
    }
  });

  it('has exact 25 F2P + 8 P2W abilities ending with " Ability" including Space Outlaw, Ascendent, and Sorcerer', () => {
    const f2p = DEFAULT_ABILITY_POOL.filter((a) => a.tier === 'F2P').map((a) => a.name);
    const p2w = DEFAULT_ABILITY_POOL.filter((a) => a.tier === 'P2W').map((a) => a.name);

    expect(f2p).toHaveLength(25);
    expect(p2w).toHaveLength(8);
    expect(DEFAULT_ABILITY_POOL.every((a) => a.name.endsWith(' Ability'))).toBe(true);

    expect(p2w).toContain('Space Outlaw Ability');
    expect(p2w).toContain('Ascendent Ability');
    expect(p2w).toContain('Sorcerer Ability');
    expect(p2w).not.toContain('Space');
    expect(p2w).not.toContain('Outlaw');
    expect(p2w).not.toContain('Ascended Sorcerer');
    expect(p2w).not.toContain('Ascended Sorcerer Ability');
  });

  it('supports [New Code] bio regeneration with 5s cooldown, DB session update, and guaranteed different code', async () => {
    const bioSessions = new Map<string, BioVerificationSessionRecord>();
    const mockStore: VerificationStore = {
      createOAuthState: async () => {
        throw new Error('unused');
      },
      findOAuthStateBySessionHash: async () => null,
      consumeOAuthStateByStateHash: async () => {
        throw new Error('unused');
      },
      findPlayerProfile: async () => null,
      bindRobloxAccountTx: async () => {
        throw new Error('unused');
      },
      unlinkPlayerAccount: async () => {
        throw new Error('unused');
      },
      approveUnderageOverride: async () => {
        throw new Error('unused');
      },
      clearRelinkCooldown: async () => {
        throw new Error('unused');
      },
      recordSecurityFlag: async () => undefined,
      upsertBioSession: async (record) => {
        bioSessions.set(`${record.guildId}:${record.discordId}`, record);
        return record;
      },
      findBioSession: async (guildId, discordId) =>
        bioSessions.get(`${guildId}:${discordId}`) ?? null,
      deleteBioSession: async (guildId, discordId) => {
        bioSessions.delete(`${guildId}:${discordId}`);
      },
    };

    const mockRobloxClient: RobloxOAuthClient = {
      buildAuthorizeUrl: () => '',
      exchangeCodeForTokens: async () => {
        throw new Error('unused');
      },
      verifyIdToken: async () => {
        throw new Error('unused');
      },
      fetchUserInfo: async () => {
        throw new Error('unused');
      },
      revokeToken: async () => undefined,
      lookupUserByUsername: async () => ({
        id: 123456,
        name: 'TestPlayer',
        displayName: 'TestPlayer',
      }),
      fetchUserProfile: async () => ({
        id: 123456,
        name: 'TestPlayer',
        displayName: 'TestPlayer',
        createdAt: new Date('2020-01-01T00:00:00Z'),
        isBanned: false,
        description: '',
      }),
    };

    const audit = new StaffAuditService(
      {
        create: async () => ({ id: 'a1' } as never),
        countRecentAllowedPenalties: async () => 0,
      },
      silentLogger,
    );
    const rbac = new RbacService(audit);
    const service = new RobloxVerificationService(
      mockStore,
      mockRobloxClient,
      async (guildId) => ({
        guildId,
        verifiedRoleId: DEFAULT_VERIFIED_ROLE_ID,
        minRobloxAccountAgeDays: 30,
        blockUnderageRobloxAccounts: true,
        relinkCooldownHours: 24,
        staffSecurityAlertsChannelId: null,
        rbacPolicy: {
          guildId,
          founderIds: ['founder_1'],
          moderatorRoleIds: [],
          modMaxPenaltiesPerHour: 5,
        },
      }),
      rbac,
      audit,
      {
        grantVerifiedRole: async () => undefined,
        revokeVerifiedRole: async () => undefined,
      },
      silentLogger,
      {
        publicBaseUrl: 'http://localhost:3000',
        oauthStateSecret: 'a'.repeat(64),
        oauthWebEnabled: false,
      },
    );

    const t0 = new Date('2026-12-10T12:00:00Z');
    const first = await service.startBioVerification('guild_1', 'user_1', 'TestPlayer', t0);
    expect(bioSessions.get('guild_1:user_1')?.code).toBe(first.code);

    // Step 2 card contains [New Code] button in the same action row
    const reply = buildBioChallengeReply(first);
    const buttons = reply.components[0]?.toJSON().components ?? [];
    expect(buttons.some((b) => 'custom_id' in b && b.custom_id === VERIFY_BIO_NEW_CODE_BUTTON_ID)).toBe(true);

    // Clicking within 5 seconds is blocked by anti-spam cooldown
    await expect(
      service.regenerateBioVerification(
        'guild_1',
        'user_1',
        new Date(t0.getTime() + 2_000),
      ),
    ).rejects.toThrow(/wait \ds before generating a new code/i);

    // Other users cannot regenerate someone else's session
    await expect(
      service.regenerateBioVerification(
        'guild_1',
        'other_user',
        new Date(t0.getTime() + 6_000),
      ),
    ).rejects.toThrow(/no active verify session/i);

    // After 5 seconds, generates a brand-new code and updates DB + expiry
    const t1 = new Date(t0.getTime() + 6_000);
    const refreshed = await service.regenerateBioVerification('guild_1', 'user_1', t1);
    expect(refreshed.code).not.toBe(first.code);
    expect(refreshed.expiresAt.getTime()).toBeGreaterThan(first.expiresAt.getTime());
    expect(bioSessions.get('guild_1:user_1')?.code).toBe(refreshed.code);
  });

  it('exposes native Discord channel/role/typed /guild-config subcommands (no raw set) and audits updates', async () => {
    const auditLogs: Array<{ action: string; allowed: boolean }> = [];
    const audit = new StaffAuditService(
      {
        create: async (e) => {
          auditLogs.push({ action: e.action, allowed: e.allowed });
          return { id: `audit_${auditLogs.length}` } as never;
        },
        countRecentAllowedPenalties: async () => 0,
      },
      silentLogger,
    );
    const rbac = new RbacService(audit);

    const config: GuildConfig = {
      id: 'cfg_1',
      guildId: 'guild_1',
      commandPrefix: '?',
      founderIds: ['founder_1'],
      moderatorRoleIds: ['111111111111111111'],
      verifiedRoleId: DEFAULT_VERIFIED_ROLE_ID,
      quarantineRoleId: null,
      welcomeChannelId: null,
      verificationChannelId: null,
      rulesChannelId: null,
      searchChannelId: null,
      searchPanelMessageId: null,
      resultsChannelId: null,
      streaksChannelId: null,
      leaderboardChannelId: null,
      botCommandsChannelId: null,
      ticketsChannelId: null,
      honeypotChannelId: null,
      staffAlertsChannelId: null,
      staffAuditLogChannelId: null,
      staffSecurityAlertsChannelId: null,
      staffModChatChannelId: '999999999999999999',
      messageLogChannelId: null,
      minRobloxAccountAgeDays: 30,
      blockUnderageRobloxAccounts: true,
      relinkCooldownHours: 24,
      confirmTimeoutMinutes: 30,
      leaverPenaltyTotalElo: 25,
      leaverQueueBanMinutes: 120,
      randomAuditPercent: 10,
      requireVideoOnEveryMatch: false,
      allowedVideoHosts: ['medal.tv', 'youtube.com', 'youtu.be'],
      streakMilestones: [3, 5, 7, 10],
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

    const mockAdminStore: AdminStore = {
      getGuildConfig: async () => config,
      updateGuildConfig: async (_g, patch) => {
        Object.assign(config, patch);
        return config;
      },
      listRanks: async () => getDefaultRankDefinitions(),
      updateRank: async () => getDefaultRankDefinitions()[0]!,
      listAbilities: async () => [],
      addAbility: async (_g, code, name, tier = 'F2P') => ({
        id: 'ab_new',
        guildId: 'guild_1',
        code,
        name,
        tier,
        isEnabled: true,
        createdAt: new Date(),
        updatedAt: new Date(),
      }),
      removeAbility: async () => true,
      toggleAbility: async () => null,
      listVerifiedPlayers: async () => [],
      commitSeasonRolloverTx: async () => ({ snapshotsCreated: 0, playersReset: 0 }),
    };

    const adminService = new AdminService(
      mockAdminStore,
      new RankSyncService(
        {
          getMemberRoleIds: async () => [],
          addRole: async () => undefined,
          removeRole: async () => undefined,
        },
        silentLogger,
      ),
      rbac,
      audit,
      {
        findChannelByName: async () => null,
        createTextChannel: async () => ({ id: '1', name: 'x' }),
        findRoleByName: async () => null,
        createRankRole: async () => ({ id: '1', name: 'x' }),
      },
    );

    const registry = new CommandRegistry();
    registry.registerMany(createPhase6Commands(adminService));
    const payloads = registry.buildSlashCommandPayloads();
    const guildConfigJson = payloads.find((p) => p.name === 'guild-config')!;

    const subNames = (guildConfigJson.options ?? []).map((o) => o.name);
    expect(subNames).toEqual(['view', 'channels', 'roles', 'rules', 'antiraid']);
    expect(subNames).not.toContain('set');

    const channelsSub = guildConfigJson.options!.find((o) => o.name === 'channels') as {
      options?: Array<{ name: string; type: number }>;
    };
    expect(channelsSub.options?.every((o) => o.type === ApplicationCommandOptionType.Channel)).toBe(true);

    const rolesSub = guildConfigJson.options!.find((o) => o.name === 'roles') as {
      options?: Array<{ name: string; type: number }>;
    };
    expect(rolesSub.options?.every((o) => o.type === ApplicationCommandOptionType.Role)).toBe(true);

    const router = new HybridCommandRouter({
      registry,
      rbacService: rbac,
      logger: silentLogger,
      loadGuildContext: async () => ({
        guildId: 'guild_1',
        commandPrefix: '?',
        rbacPolicy: {
          guildId: 'guild_1',
          founderIds: ['founder_1'],
          moderatorRoleIds: config.moderatorRoleIds,
          modMaxPenaltiesPerHour: 5,
        },
        staffChannelIds: new Set(['999999999999999999']),
      }),
    });

    // Update channels via slash
    const replies: string[] = [];
    const chRes = await router.route({
      source: 'slash',
      guildId: 'guild_1',
      channelId: '999999999999999999',
      actorDiscordId: 'founder_1',
      actorRoleIds: [],
      commandName: 'guild-config',
      subcommandName: 'channels',
      slashArgs: { search: '222222222222222222', honeypot: '333333333333333333' },
      reply: async (p) => {
        replies.push(p.content ?? '');
      },
    });
    expect(chRes.executed).toBe(true);
    expect(config.searchChannelId).toBe('222222222222222222');
    expect(config.honeypotChannelId).toBe('333333333333333333');

    // Update roles + rules + antiraid
    await router.route({
      source: 'slash',
      guildId: 'guild_1',
      channelId: '999999999999999999',
      actorDiscordId: 'founder_1',
      actorRoleIds: [],
      commandName: 'guild-config',
      subcommandName: 'roles',
      slashArgs: { verified: '444444444444444444', mod: '555555555555555555' },
      reply: async () => undefined,
    });
    expect(config.verifiedRoleId).toBe('444444444444444444');
    expect(config.moderatorRoleIds).toContain('555555555555555555');

    await router.route({
      source: 'slash',
      guildId: 'guild_1',
      channelId: '999999999999999999',
      actorDiscordId: 'founder_1',
      actorRoleIds: [],
      commandName: 'guild-config',
      subcommandName: 'rules',
      slashArgs: { confirm_timeout_mins: 45, require_video_every_match: true },
      reply: async () => undefined,
    });
    expect(config.confirmTimeoutMinutes).toBe(45);
    expect(config.requireVideoOnEveryMatch).toBe(true);

    await router.route({
      source: 'slash',
      guildId: 'guild_1',
      channelId: '999999999999999999',
      actorDiscordId: 'founder_1',
      actorRoleIds: [],
      commandName: 'guild-config',
      subcommandName: 'antiraid',
      slashArgs: { min_discord_age_days: 14, raid_join_threshold: 8 },
      reply: async () => undefined,
    });
    expect(config.minDiscordAccountAgeDays).toBe(14);
    expect(config.raidJoinThreshold).toBe(8);

    expect(auditLogs.some((a) => a.action === 'guild-config:channels')).toBe(true);
    expect(auditLogs.some((a) => a.action === 'guild-config:roles')).toBe(true);
    expect(auditLogs.some((a) => a.action === 'guild-config:rules')).toBe(true);
    expect(auditLogs.some((a) => a.action === 'guild-config:antiraid')).toBe(true);
  });
});
