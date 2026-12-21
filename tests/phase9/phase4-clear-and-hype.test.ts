import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { Match, PlayerProfile } from '@prisma/client';
import pino from 'pino';
import {
  ClearMessagesService,
  type ClearableChannelAdapter,
  type ClearableMessageSnapshot,
} from '../../src/modules/moderation/clear.service.js';
import {
  isSuppressedDeletedMessage,
  suppressBulkDeletedMessageIds,
} from '../../src/modules/security/message-log.service.js';
import { RbacService, type RbacGuildPolicy } from '../../src/modules/security/rbac.service.js';
import { StaffAuditService } from '../../src/modules/security/audit.service.js';
import { AuthorizationError } from '../../src/shared/errors.js';
import {
  computeRivalriesFromMatches,
  computeSeasonBadges,
  formatPromotionTension,
  getTierAuraClass,
  isBountyActive,
} from '../../src/modules/elo/hype.utils.js';
import { evaluateStreakTransition } from '../../src/modules/streaks/streak.service.js';
import { buildMatchResultEmbed } from '../../src/modules/matches/match-embeds.js';
import { getDefaultRankDefinitions } from '../../src/modules/elo/rank-sync.service.js';
import { createHttpServer } from '../../src/http/server.js';
import type { PortalDataProvider } from '../../src/http/portal/portal.data.js';
import { renderOAuthSuccessPage } from '../../src/http/portal/portal.pages.js';

const silentLogger = pino({ enabled: false });

function createInMemoryAuditAndRbac() {
  const auditLogs: Array<{ action: string; actorDiscordId: string; metadata: unknown }> = [];
  const auditService = new StaffAuditService(
    {
      async create(entry) {
        auditLogs.push({
          action: entry.action,
          actorDiscordId: entry.actorDiscordId,
          metadata: entry.metadata ?? null,
        });
        return {
          id: `audit_${auditLogs.length}`,
          guildId: entry.guildId,
          actorDiscordId: entry.actorDiscordId,
          actorRoleLevel: entry.actorRoleLevel ?? null,
          action: entry.action,
          isPenaltyAction: entry.isPenaltyAction ?? false,
          targetDiscordId: entry.targetDiscordId ?? null,
          targetEntityId: entry.targetEntityId ?? null,
          reason: entry.reason ?? '',
          allowed: entry.allowed ?? true,
          metadataJson: (entry.metadata ?? null) as never,
          createdAt: new Date(),
        };
      },
      async countRecentAllowedPenalties() {
        return 0;
      },
    },
    silentLogger,
  );
  const rbacService = new RbacService(auditService, ['founder_1']);
  const policy: RbacGuildPolicy = {
    guildId: 'guild_1',
    founderIds: ['founder_1'],
    moderatorRoleIds: ['mod_role_1'],
    modMaxPenaltiesPerHour: 10,
  };
  return { auditLogs, auditService, rbacService, policy };
}

function makeFakeChannelAdapter(
  messages: ClearableMessageSnapshot[],
  opts?: {
    hasManageMessages?: boolean;
    hasReadHistory?: boolean;
    actorManageMessages?: boolean;
  },
): {
  adapter: ClearableChannelAdapter;
  deletedIds: string[];
  fetchCursors: Array<string | undefined>;
} {
  const remaining = [...messages]; // newest first
  const deletedIds: string[] = [];
  const fetchCursors: Array<string | undefined> = [];

  const adapter: ClearableChannelAdapter = {
    channelId: 'ch_general',
    channelName: '#general',
    async checkBotPermissions() {
      return {
        hasManageMessages: opts?.hasManageMessages ?? true,
        hasReadHistory: opts?.hasReadHistory ?? true,
      };
    },
    async checkActorManageMessages() {
      return opts?.actorManageMessages ?? true;
    },
    async fetchMessages({ limit, before }) {
      fetchCursors.push(before);
      if (!before) {
        return remaining.slice(0, limit);
      }
      const beforeMsg = messages.find((m) => m.id === before);
      if (!beforeMsg) return [];
      return remaining
        .filter((m) => m.createdTimestamp < beforeMsg.createdTimestamp)
        .slice(0, limit);
    },
    async bulkDeleteIds(ids) {
      const idSet = new Set(ids);
      let removed = 0;
      for (let i = remaining.length - 1; i >= 0; i -= 1) {
        if (idSet.has(remaining[i]!.id)) {
          deletedIds.push(remaining[i]!.id);
          remaining.splice(i, 1);
          removed += 1;
        }
      }
      return removed;
    },
  };

  return { adapter, deletedIds, fetchCursors };
}

describe('Phase 4: /clear Moderation Command & Chunked Deletion Engine', () => {
  const now = new Date('2026-12-20T12:00:00Z');
  const recentTs = now.getTime() - 60_000;

  it('deletes >100 messages across multiple chunks, logs StaffAuditLog, fires summary callback, and suppresses message logs', async () => {
    const { auditLogs, auditService, rbacService, policy } = createInMemoryAuditAndRbac();
    const summaries: Array<{ deletedCount: number; skippedPinnedCount: number }> = [];

    const service = new ClearMessagesService(
      rbacService,
      auditService,
      async () => policy,
      silentLogger,
      {
        batchPauseMs: 0,
        onBulkClearComplete: async (summary) => {
          summaries.push({
            deletedCount: summary.result.deletedCount,
            skippedPinnedCount: summary.result.skippedPinnedCount,
          });
        },
      },
    );

    const msgs: ClearableMessageSnapshot[] = Array.from({ length: 260 }, (_, i) => ({
      id: `msg_${String(1000 - i)}`,
      createdTimestamp: recentTs - i * 1000,
      pinned: false,
      authorId: 'user_1',
      authorIsBot: false,
    }));

    const { adapter, deletedIds } = makeFakeChannelAdapter(msgs);
    const res = await service.executeBulkClear(
      {
        guildId: 'guild_1',
        channelId: 'ch_general',
        actor: { discordId: 'mod_1', roleIds: ['mod_role_1'] },
        amount: 235,
        now,
      },
      adapter,
    );

    expect(res.deletedCount).toBe(235);
    expect(deletedIds).toHaveLength(235);
    expect(res.batchesExecuted).toBe(3);
    expect(res.skippedPinnedCount).toBe(0);
    expect(res.stoppedByAgeLimit).toBe(false);
    expect(auditLogs.some((a) => a.action === 'clear')).toBe(true);
    expect(summaries).toEqual([{ deletedCount: 235, skippedPinnedCount: 0 }]);

    // Suppressed IDs are registered so #message-logs skips per-message spam
    expect(isSuppressedDeletedMessage(deletedIds[0]!)).toBe(true);
    suppressBulkDeletedMessageIds(['manual_suppressed_1']);
    expect(isSuppressedDeletedMessage('manual_suppressed_1')).toBe(true);
  });

  it('skips pinned messages by default and deletes them when includePinned is true', async () => {
    const { auditService, rbacService, policy } = createInMemoryAuditAndRbac();
    const service = new ClearMessagesService(
      rbacService,
      auditService,
      async () => policy,
      silentLogger,
      { batchPauseMs: 0 },
    );

    const makeDataset = (): ClearableMessageSnapshot[] => [
      { id: 'm1', createdTimestamp: recentTs, pinned: false, authorId: 'u1', authorIsBot: false },
      { id: 'm2_pin', createdTimestamp: recentTs - 1000, pinned: true, authorId: 'u1', authorIsBot: false },
      { id: 'm3', createdTimestamp: recentTs - 2000, pinned: false, authorId: 'u2', authorIsBot: false },
    ];

    const run1 = makeFakeChannelAdapter(makeDataset());
    const resDefault = await service.executeBulkClear(
      {
        guildId: 'guild_1',
        channelId: 'ch_general',
        actor: { discordId: 'founder_1', roleIds: [] },
        amount: 10,
        now,
      },
      run1.adapter,
    );
    expect(resDefault.deletedCount).toBe(2);
    expect(resDefault.skippedPinnedCount).toBe(1);
    expect(run1.deletedIds).not.toContain('m2_pin');

    const run2 = makeFakeChannelAdapter(makeDataset());
    const resIncludePinned = await service.executeBulkClear(
      {
        guildId: 'guild_1',
        channelId: 'ch_general',
        actor: { discordId: 'founder_1', roleIds: [] },
        amount: 10,
        includePinned: true,
        now,
      },
      run2.adapter,
    );
    expect(resIncludePinned.deletedCount).toBe(3);
    expect(resIncludePinned.skippedPinnedCount).toBe(0);
    expect(run2.deletedIds).toContain('m2_pin');
  });

  it('applies user and bots_only filters and stops cleanly at the 14-day Discord limit', async () => {
    const { auditService, rbacService, policy } = createInMemoryAuditAndRbac();
    const service = new ClearMessagesService(
      rbacService,
      auditService,
      async () => policy,
      silentLogger,
      { batchPauseMs: 0 },
    );

    const fifteenDaysAgo = now.getTime() - 15 * 24 * 60 * 60 * 1000;
    const msgs: ClearableMessageSnapshot[] = [
      { id: 'b1', createdTimestamp: recentTs, pinned: false, authorId: 'bot_1', authorIsBot: true },
      { id: 'u1', createdTimestamp: recentTs - 1000, pinned: false, authorId: 'user_target', authorIsBot: false },
      { id: 'u2', createdTimestamp: recentTs - 2000, pinned: false, authorId: 'user_other', authorIsBot: false },
      { id: 'old1', createdTimestamp: fifteenDaysAgo, pinned: false, authorId: 'user_target', authorIsBot: false },
    ];

    const runUser = makeFakeChannelAdapter(msgs);
    const resUser = await service.executeBulkClear(
      {
        guildId: 'guild_1',
        channelId: 'ch_general',
        actor: { discordId: 'mod_1', roleIds: ['mod_role_1'] },
        amount: 10,
        targetUserId: 'user_target',
        now,
      },
      runUser.adapter,
    );
    expect(resUser.deletedCount).toBe(1);
    expect(runUser.deletedIds).toEqual(['u1']);
    expect(resUser.stoppedByAgeLimit).toBe(true);

    const runBots = makeFakeChannelAdapter(msgs);
    const resBots = await service.executeBulkClear(
      {
        guildId: 'guild_1',
        channelId: 'ch_general',
        actor: { discordId: 'mod_1', roleIds: ['mod_role_1'] },
        amount: 10,
        botsOnly: true,
        now,
      },
      runBots.adapter,
    );
    expect(resBots.deletedCount).toBe(1);
    expect(runBots.deletedIds).toEqual(['b1']);
    expect(resBots.stoppedByAgeLimit).toBe(true);
  });

  it('enforces RBAC, actor ManageMessages, and bot ManageMessages/ReadMessageHistory permissions', async () => {
    const { auditService, rbacService, policy } = createInMemoryAuditAndRbac();
    const service = new ClearMessagesService(
      rbacService,
      auditService,
      async () => policy,
      silentLogger,
      { batchPauseMs: 0 },
    );

    const okChan = makeFakeChannelAdapter([]);
    await expect(
      service.executeBulkClear(
        {
          guildId: 'guild_1',
          channelId: 'ch_general',
          actor: { discordId: 'regular_user', roleIds: [] },
          amount: 10,
        },
        okChan.adapter,
      ),
    ).rejects.toThrow(AuthorizationError);

    const noActorPerm = makeFakeChannelAdapter([], { actorManageMessages: false });
    await expect(
      service.executeBulkClear(
        {
          guildId: 'guild_1',
          channelId: 'ch_general',
          actor: { discordId: 'mod_1', roleIds: ['mod_role_1'] },
          amount: 10,
        },
        noActorPerm.adapter,
      ),
    ).rejects.toThrow(/Manage Messages/i);

    const noBotPerm = makeFakeChannelAdapter([], { hasManageMessages: false });
    await expect(
      service.executeBulkClear(
        {
          guildId: 'guild_1',
          channelId: 'ch_general',
          actor: { discordId: 'founder_1', roleIds: [] },
          amount: 10,
        },
        noBotPerm.adapter,
      ),
    ).rejects.toThrow(/Bot is missing/i);
  });
});

describe('Phase 4: SNG Competitive Hype Engine (Bounty, Kingslayer, Rivalries, Badges & FOMO)', () => {
  let server: FastifyInstance | null = null;

  afterEach(async () => {
    if (server) {
      await server.close();
      server = null;
    }
  });

  it('computes promotion tension, tier aura classes, season prestige badges, and H2H rivalries accurately', () => {
    expect(
      formatPromotionTension({ nextRank: { name: 'r5' }, eloToNextRank: 9 }),
    ).toBe('9 ELO to r5 — 1 win away!');
    expect(
      formatPromotionTension({ nextRank: { name: 'r5' }, eloToNextRank: 60 }),
    ).toBe('60 ELO to r5');
    expect(
      formatPromotionTension({ nextRank: null, eloToNextRank: 0 }),
    ).toBe('MAX TIER — UNCAPPED');

    expect(getTierAuraClass(2)).toBe('aura-obsidian');
    expect(getTierAuraClass(5)).toBe('aura-plasma');
    expect(getTierAuraClass(8)).toBe('aura-amethyst');
    expect(getTierAuraClass(10)).toBe('aura-singularity');
    expect(getTierAuraClass(11)).toBe('aura-max');

    expect(isBountyActive(2)).toBe(false);
    expect(isBountyActive(3)).toBe(true);

    const badges = computeSeasonBadges({
      currentWinStreak: 4,
      kingslayerCount: 2,
      isSeasonPioneer: true,
      isFirstBlood: true,
    });
    expect(badges.map((b) => b.code)).toEqual([
      'FIRST_BLOOD',
      'S1_PIONEER',
      'KINGSLAYER',
      'BOUNTY',
    ]);
    expect(badges.find((b) => b.code === 'KINGSLAYER')?.label).toBe('KINGSLAYER ×2');

    const oppMap = new Map([
      ['u_nemesis', { username: 'DarkSlayer', profileId: '9001' }],
      ['u_fav', { username: 'EasyTarget', profileId: '9002' }],
    ]);
    const rivalries = computeRivalriesFromMatches(
      'u_me',
      [
        { playerADiscordId: 'u_me', playerBDiscordId: 'u_nemesis', pointsA: 0, pointsB: 3 },
        { playerADiscordId: 'u_nemesis', playerBDiscordId: 'u_me', pointsA: 2, pointsB: 1 },
        { playerADiscordId: 'u_me', playerBDiscordId: 'u_fav', pointsA: 3, pointsB: 0 },
        { playerADiscordId: 'u_me', playerBDiscordId: 'u_fav', pointsA: 2, pointsB: 1 },
        { playerADiscordId: 'u_me', playerBDiscordId: 'u_fav', pointsA: 3, pointsB: 0 },
      ],
      oppMap,
    );
    expect(rivalries.nemesis?.opponentName).toBe('DarkSlayer');
    expect(rivalries.nemesis?.losses).toBe(2);
    expect(rivalries.favoriteTarget?.opponentName).toBe('EasyTarget');
    expect(rivalries.favoriteTarget?.wins).toBe(3);
  });

  it('triggers Kingslayer in evaluateStreakTransition when a 3+ streak is broken and renders Kingslayer banner in match result embed', () => {
    const outcome = evaluateStreakTransition({
      result: 'LOSS',
      previousCurrentStreak: 5,
      previousBestStreak: 5,
      previousStreakStartedAt: new Date('2026-12-20T10:00:00Z'),
      opponentDiscordId: 'u_win',
      config: {
        streakMilestones: [3, 5, 10],
        streakBreakerThreshold: 3,
        drawResetsStreak: true,
      },
      now: new Date('2026-12-20T12:00:00Z'),
    });
    expect(outcome.kingslayerBrokenStreak).toBe(5);
    expect(outcome.brokenStreakCount).toBe(5);

    const ranks = getDefaultRankDefinitions();
    const dummyProfile = (discordId: string, name: string, elo: number): PlayerProfile => ({
      id: `p_${discordId}`,
      guildId: 'g1',
      discordId,
      robloxUserId: discordId,
      robloxUsername: name,
      robloxDisplayName: name,
      robloxAvatarUrl: null,
      robloxAccountCreatedAt: new Date('2022-01-01T00:00:00Z'),
      isVerified: true,
      verifiedAt: new Date(),
      underageFlagged: false,
      unlinkedAt: null,
      relinkCooldownUntil: null,
      verificationOverriddenBy: null,
      verificationOverrideReason: null,
      verificationOverriddenAt: null,
      elo,
      peakElo: elo,
      currentRankCode: ranks[3]!.code,
      peakRankCode: ranks[3]!.code,
      rankedMatchesPlayed: 10,
      wins: 6,
      losses: 4,
      draws: 0,
      battleWins: 0,
      battleLosses: 0,
      currentWinStreak: 2,
      bestWinStreak: 5,
      streakStartedAt: null,
      lastStreakBrokenByDiscordId: null,
      kingslayerCount: 1,
      lastKingslayerAt: new Date(),
      lastMatchAt: new Date(),
      region: null,
      regionMode: 'BALANCED',
      regionUpdatedAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    const match = {
      id: 'm1',
      guildId: 'g1',
      matchCode: '1234567890',
      seasonNumber: 1,
      status: 'COMPLETED',
      matchMode: 'F2P_VS_F2P',
      abilityName: 'Fire',
      opponentAbilityName: null,
      matchmakingNote: null,
      playerADiscordId: 'u_win',
      playerBDiscordId: 'u_lose',
      pointsA: 3,
      pointsB: 0,
      submittedByDiscordId: 'u_win',
      confirmedByDiscordId: 'u_lose',
      playerAEloBefore: 1000,
      playerBEloBefore: 1100,
      playerAEloAfter: 1028,
      playerBEloAfter: 1072,
      playerAEloDelta: 28,
      playerBEloDelta: -28,
      requiresVideoAudit: false,
    } as unknown as Match;

    const embed = buildMatchResultEmbed({
      match,
      playerA: {
        profile: dummyProfile('u_win', 'Slayer', 1028),
        rank: ranks[3]!,
        winLossRatio: '1.50',
        eloEarnedToday: 28,
      },
      playerB: {
        profile: dummyProfile('u_lose', 'King', 1072),
        rank: ranks[3]!,
        winLossRatio: '1.50',
        eloEarnedToday: -28,
      },
      deltaA: 28,
      deltaB: -28,
      eloAfterA: 1028,
      eloAfterB: 1072,
      rankAfterA: ranks[3]!,
      rankAfterB: ranks[3]!,
      state: 'CONFIRMED',
      kingslayer: {
        winnerDiscordId: 'u_win',
        loserDiscordId: 'u_lose',
        brokenStreakCount: 5,
      },
    });

    const json = embed.toJSON();
    const ksField = json.fields?.find((f) => f.name.includes('KINGSLAYER'));
    expect(ksField).toBeDefined();
    expect(ksField?.value).toContain('5-win streak');
  });

  it('renders Smart Empty-State FOMO banner when 0 matches exist and XSS-safe Hall of Clips on GET /', async () => {
    let emptyMode = true;
    const portalData: PortalDataProvider = {
      async getOverview() {
        if (emptyMode) {
          return {
            verifiedPlayers: 3,
            completedMatches: 0,
            currentSeason: 1,
            topElo: 1000,
            topPlayerName: 'Pioneer_One',
            activeLiveMatches: 0,
            recentPulse: [],
            recentClips: [],
          };
        }
        return {
          verifiedPlayers: 12,
          completedMatches: 5,
          currentSeason: 1,
          topElo: 1120,
          topPlayerName: 'Alpha<img src=x onerror=alert(1)>',
          activeLiveMatches: 1,
          recentPulse: [
            {
              matchCode: '9988776655',
              winnerName: 'Alpha<script>bad</script>',
              loserName: 'Beta',
              scoreLabel: '3-1',
              eloGain: 24,
              isDraw: false,
              abilityName: 'Fire',
            },
          ],
          recentClips: [
            {
              matchCode: '9988776655',
              playerAName: 'Alpha<script>bad</script>',
              playerBName: 'Beta',
              abilityName: 'Fire<b>X</b>',
              scoreLabel: '3-1',
              eloSwing: 24,
              videoUrl: 'https://medal.tv/games/roblox/clips/safe123',
              hostLabel: 'Medal.tv',
            },
          ],
        };
      },
      async getLeaderboard() {
        return {
          season: 1,
          totalVerified: 3,
          completedMatches: emptyMode ? 0 : 5,
          entries: [],
        };
      },
      async getPlayerProfile() {
        return null;
      },
      async getMatchCard() {
        return null;
      },
    };

    server = await createHttpServer({
      logger: silentLogger,
      rateLimitMax: 100,
      rateLimitWindowMs: 60_000,
      healthProvider: {
        async checkDatabase() {
          return 'ok';
        },
        getDiscordStatus() {
          return { ready: true, pingMs: 25, guilds: 1 };
        },
        getSchedulerStatus() {
          return { running: true };
        },
      },
      portalData,
    });

    // 1. Empty state -> FOMO banner on / and /leaderboard
    const homeEmpty = await server.inject({ method: 'GET', url: '/' });
    expect(homeEmpty.statusCode).toBe(200);
    expect(homeEmpty.body).toContain('SEASON 1 • FIRST BLOOD UNCLAIMED');
    expect(homeEmpty.body).toContain('S1 FIRST BLOOD');

    const lbEmpty = await server.inject({ method: 'GET', url: '/leaderboard' });
    expect(lbEmpty.statusCode).toBe(200);
    expect(lbEmpty.body).toContain('SEASON 1 • FIRST BLOOD UNCLAIMED');

    // 2. Populated state (fresh server instance to bypass 30s route cache) -> Arena Pulse + XSS-safe Hall of Clips
    await server.close();
    emptyMode = false;
    server = await createHttpServer({
      logger: silentLogger,
      rateLimitMax: 100,
      rateLimitWindowMs: 60_000,
      healthProvider: {
        async checkDatabase() {
          return 'ok';
        },
        getDiscordStatus() {
          return { ready: true, pingMs: 25, guilds: 1 };
        },
        getSchedulerStatus() {
          return { running: true };
        },
      },
      portalData,
    });
    const homeLive = await server.inject({ method: 'GET', url: '/' });
    expect(homeLive.statusCode).toBe(200);
    expect(homeLive.body).toContain('ARENA PULSE');
    expect(homeLive.body).toContain('Hall of Clips');
    expect(homeLive.body).toContain('https://medal.tv/games/roblox/clips/safe123');
    expect(homeLive.body).not.toContain('<script>bad</script>');
    expect(homeLive.body).not.toContain('<img src=x onerror=alert(1)>');

    // 3. OAuth Success card includes /leaderboard CTA & #1vs1-search reminder
    const oauthPage = renderOAuthSuccessPage({
      guildId: 'g1',
      discordId: '100000000000000001',
      robloxUserId: '555111',
      robloxUsername: 'NewOperator',
      robloxDisplayName: 'NewOperator',
      robloxAvatarUrl: null,
      robloxAccountCreatedAt: new Date('2023-01-01T00:00:00Z'),
      profileUrl: 'https://www.roblox.com/users/555111/profile',
      underageFlagged: false,
      accountAgeDays: 120,
    });
    expect(oauthPage.html).toContain('/leaderboard');
    expect(oauthPage.html).toContain('#1vs1-search');
  });
});
