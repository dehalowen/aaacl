import { describe, expect, it, vi } from 'vitest';
import pino from 'pino';
import type {
  BannedRobloxAccount,
  GuildConfig,
  Match,
  OrganizedBattle,
} from '@prisma/client';
import { PrismaGuildConfigService } from '../../src/modules/guild/guild-config.service.js';
import { AntiRaidService } from '../../src/modules/security/anti-raid.service.js';
import { RbacService } from '../../src/modules/security/rbac.service.js';
import { StaffAuditService } from '../../src/modules/security/audit.service.js';
import { RobloxVerificationService } from '../../src/modules/verification/verification.service.js';
import { ModerationService } from '../../src/modules/moderation/moderation.service.js';
import { BattleService, type BattleStore } from '../../src/modules/battles/battle.service.js';
import { validateAndNormalizeVideoUrl } from '../../src/modules/matches/match-utils.js';
import {
  InMemoryVerificationStore,
} from '../phase2/helpers.js';
import { sha256Hex } from '../../src/modules/verification/pkce-crypto.js';
import type { RobloxOAuthClient } from '../../src/modules/verification/roblox-oidc.client.js';

const silentLogger = pino({ enabled: false });

describe('Phase 1: Security, Reliability, Integrity & Recovery Regressions', () => {
  it('blocks blacklisted Roblox accounts from verifying and enforces /unlink guards + rank-role cleanup', async () => {
    const baseStore = new InMemoryVerificationStore();
    const banned = new Map<string, BannedRobloxAccount>();
    let activeQueueBan = false;
    let activeMatch = false;

    const store = Object.assign(baseStore, {
      findActiveRobloxBan: async (guildId: string, robloxUserId: string, now: Date) => {
        const rec = banned.get(`${guildId}:${robloxUserId}`);
        if (!rec) return null;
        if (rec.expiresAt && rec.expiresAt <= now) return null;
        return rec;
      },
      banRobloxAccount: async (input: {
        guildId: string;
        robloxUserId: string;
        reason: string;
        bannedByDiscordId: string;
        expiresAt: Date | null;
      }) => {
        const rec: BannedRobloxAccount = {
          id: `ban_${banned.size + 1}`,
          guildId: input.guildId,
          robloxUserId: input.robloxUserId,
          reason: input.reason,
          bannedByDiscordId: input.bannedByDiscordId,
          expiresAt: input.expiresAt,
          createdAt: new Date(),
        };
        banned.set(`${input.guildId}:${input.robloxUserId}`, rec);
        return rec;
      },
      unbanRobloxAccount: async (guildId: string, robloxUserId: string) => {
        return banned.delete(`${guildId}:${robloxUserId}`);
      },
      listBannedRobloxAccounts: async (guildId: string) =>
        Array.from(banned.values()).filter((b) => b.guildId === guildId),
      hasActiveQueueBan: async () => activeQueueBan,
      hasActiveMatch: async () => activeMatch,
    });

    const audit = new StaffAuditService(
      {
        create: async () => ({ id: 'a1' } as never),
        countRecentAllowedPenalties: async () => 0,
      },
      silentLogger,
    );
    const rbac = new RbacService(audit, ['founder_1']);
    const revokedRankCalls: string[] = [];

    const mockRoblox: RobloxOAuthClient = {
      buildAuthorizeUrl: ({ state, nonce }) =>
        `https://apis.roblox.com/oauth/v1/authorize?state=${encodeURIComponent(state)}&nonce=${encodeURIComponent(nonce)}`,
      exchangeCodeForTokens: async () => ({
        accessToken: 'acc_tok',
        idToken: 'id_tok',
        tokenType: 'Bearer',
      }),
      verifyIdToken: async ({ expectedNonceHash }) => ({
        sub: '777001',
        payload: { sub: '777001', nonce: expectedNonceHash ? sha256Hex('ok') : '' },
      }),
      fetchUserInfo: async () => ({
        robloxUserId: '777001',
        robloxUsername: 'AltEvader',
        robloxDisplayName: 'AltEvader',
        profileUrl: 'https://www.roblox.com/users/777001/profile',
      }),
      revokeToken: async () => undefined,
      fetchUserProfile: async () => ({
        id: 777001,
        name: 'AltEvader',
        displayName: 'AltEvader',
        createdAt: new Date('2020-01-01T00:00:00Z'),
        isBanned: false,
        description: '',
      }),
    };

    const service = new RobloxVerificationService(
      store,
      mockRoblox,
      async (guildId) => ({
        guildId,
        verifiedRoleId: 'role_verified',
        lockedRoleId: 'role_locked',
        minRobloxAccountAgeDays: 30,
        blockUnderageRobloxAccounts: true,
        relinkCooldownHours: 24,
        staffSecurityAlertsChannelId: null,
        rbacPolicy: {
          guildId,
          founderIds: ['founder_1'],
          moderatorRoleIds: ['role_mod'],
          modMaxPenaltiesPerHour: 5,
        },
      }),
      rbac,
      audit,
      {
        grantVerifiedRole: async () => ({ verifiedRoleApplied: true, lockedRoleUpdated: true }),
        revokeVerifiedRole: async () => undefined,
        revokeRankRoles: async (_g, d) => {
          revokedRankCalls.push(d);
        },
      },
      silentLogger,
      {
        publicBaseUrl: 'https://sng.example.com',
        oauthStateSecret: 'x'.repeat(64),
        oauthWebEnabled: true,
        verifyGameSecret: 'secret-value-123456',
      },
    );

    // 1. Founder blacklists Roblox ID 777001
    await service.banRobloxAccount({
      guildId: 'g1',
      actor: { discordId: 'founder_1', roleIds: [] },
      robloxUserId: '777001',
      reason: 'Alt account ban evasion',
    });

    // 2. Banned Roblox ID is rejected during verification finalization
    const session = await service.createVerificationSession('g1', 'user_alt');
    const authUrl = await service.resolveStartRedirectUrl(session.sessionToken);
    const state = new URL(authUrl).searchParams.get('state')!;
    await expect(
      service.handleOAuthCallback({ code: 'valid_code', state }),
    ).rejects.toThrow(/banned from the league/i);

    // 3. Unban allows verification
    const removed = await service.unbanRobloxAccount({
      guildId: 'g1',
      actor: { discordId: 'founder_1', roleIds: [] },
      robloxUserId: '777001',
      reason: 'Appeal approved',
    });
    expect(removed).toBe(true);

    const session2 = await service.createVerificationSession('g1', 'user_legit');
    const authUrl2 = await service.resolveStartRedirectUrl(session2.sessionToken);
    const state2 = new URL(authUrl2).searchParams.get('state')!;
    const ok = await service.handleOAuthCallback({ code: 'valid_code', state: state2 });
    expect(ok.robloxUserId).toBe('777001');

    // 4. /unlink blocked while active QueueBan exists
    activeQueueBan = true;
    await expect(service.unlinkOwnAccount('g1', 'user_legit')).rejects.toThrow(/queue ban/i);
    activeQueueBan = false;

    // 5. /unlink blocked while active Match exists
    activeMatch = true;
    await expect(service.unlinkOwnAccount('g1', 'user_legit')).rejects.toThrow(/active or disputed match/i);
    activeMatch = false;

    // 6. Clean /unlink succeeds and revokes r1..r10 rank roles
    await service.unlinkOwnAccount('g1', 'user_legit');
    expect(revokedRankCalls).toEqual(['user_legit']);
  });

  it('blocks non-Founder moderators from resolving a match they are playing in (COI guard) while allowing Founders', async () => {
    const auditLogs: Array<{ action: string; allowed: boolean }> = [];
    const audit = new StaffAuditService(
      {
        create: async (e) => {
          auditLogs.push({ action: e.action, allowed: e.allowed });
          return { id: `a_${auditLogs.length}` } as never;
        },
        countRecentAllowedPenalties: async () => 0,
      },
      silentLogger,
    );
    const rbac = new RbacService(audit, ['founder_1']);

    const matchRecord: Match = {
      id: 'm1',
      guildId: 'g1',
      matchCode: '1234567890',
      seasonNumber: 1,
      status: 'DISPUTED',
      matchMode: 'F2P_VS_F2P',
      abilityCode: 'FIRE',
      abilityName: 'Fire Ability',
      opponentAbilityCode: 'FIRE',
      opponentAbilityName: 'Fire Ability',
      creatorDiscordId: 'mod_player',
      playerADiscordId: 'mod_player',
      playerBDiscordId: 'other_player',
      playerAEloBefore: 1000,
      playerBEloBefore: 1000,
      playerAEloAfter: null,
      playerBEloAfter: null,
      playerAEloDelta: null,
      playerBEloDelta: null,
      sameOpponentMultiplier: 1,
      priorMatches24h: 0,
      searchChannelId: null,
      searchMessageId: null,
      threadId: null,
      resultMessageId: null,
      roundTrackerMessageId: null,
      matchmakingNote: null,
      round1Result: null,
      round2Result: null,
      round3Result: null,
      pendingRoundNumber: null,
      pendingRoundClaim: null,
      pendingRoundClaimedBy: null,
      submittedByDiscordId: null,
      confirmedByDiscordId: null,
      pointsA: null,
      pointsB: null,
      winnerDiscordId: null,
      resultSource: null,
      requiresVideoAudit: false,
      playerAVideoUrl: null,
      playerBVideoUrl: null,
    clipArchiveMessageId: null,
    clipReviewStatus: null,
    clipVerifiedByDiscordId: null,
      playerADisconnectRedos: 0,
      playerBDisconnectRedos: 0,
      cancelRequestedByA: false,
      cancelRequestedByB: false,
      confirmDeadlineAt: null,
      confirmTimerPaused: false,
      startedAt: new Date(),
      submittedAt: null,
      completedAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    const modService = new ModerationService(
      {
        findMatchByCode: async () => ({ ...matchRecord }),
        listReviewableMatches: async () => [matchRecord],
        updateMatchResolved: async (p) => ({ ...matchRecord, status: p.status }),
        createQueueBan: async () => {
          throw new Error('unused');
        },
        revokeActiveQueueBans: async () => 0,
        createPairLock: async () => {
          throw new Error('unused');
        },
        revokeActivePairLocks: async () => 0,
        resolveOpenTicketsForMatch: async () => 0,
        getPlayerInvestigationRecords: async () => {
          throw new Error('unused');
        },
      },
      { supportsAtomicMatchClaim: () => false } as never,
      {} as never,
      { cancel: async () => true } as never,
      rbac,
      audit,
      async (guildId) => ({
        guildId,
        leaverQueueBanMinutes: 120,
        rbacPolicy: {
          guildId,
          founderIds: ['founder_1'],
          moderatorRoleIds: ['role_mod'],
          modMaxPenaltiesPerHour: 5,
        },
      }),
    );

    // Moderator playing in the match is blocked and logged
    await expect(
      modService.resolveMatch({
        guildId: 'g1',
        actor: { discordId: 'mod_player', roleIds: ['role_mod'] },
        matchCode: '1234567890',
        action: 'void',
        reason: 'trying to void my own loss',
      }),
    ).rejects.toThrow(/cannot resolve a match you are playing in/i);

    expect(auditLogs.some((a) => a.action === 'match-resolve:void' && !a.allowed)).toBe(true);

    // Another neutral moderator CAN void the match
    const res = await modService.resolveMatch({
      guildId: 'g1',
      actor: { discordId: 'neutral_mod', roleIds: ['role_mod'] },
      matchCode: '1234567890',
      action: 'void',
      reason: 'neutral staff review void',
    });
    expect(res.match.status).toBe('CANCELLED');
  });

  it('caches GuildConfig with TTL and invalidates immediately on update', async () => {
    let findCalls = 0;
    const fakeConfig = {
      id: 'cfg_1',
      guildId: 'g_cache',
      commandPrefix: '!',
      founderIds: ['f1'],
      moderatorRoleIds: [],
    } as unknown as GuildConfig;

    const fakePrisma = {
      guildConfig: {
        findUnique: vi.fn(async () => {
          findCalls += 1;
          return { ...fakeConfig };
        }),
      },
    } as never;

    const svc = new PrismaGuildConfigService(fakePrisma, ['f1'], '?', 60_000);
    expect(svc.getCachedPrefix('g_cache')).toBeUndefined();

    const c1 = await svc.findByGuildId('g_cache');
    const c2 = await svc.findByGuildId('g_cache');
    expect(c1?.commandPrefix).toBe('!');
    expect(c2?.commandPrefix).toBe('!');
    expect(findCalls).toBe(1);
    expect(svc.getCachedPrefix('g_cache')).toBe('!');

    svc.invalidateCache('g_cache');
    expect(svc.getCachedPrefix('g_cache')).toBeUndefined();
    await svc.findByGuildId('g_cache');
    expect(findCalls).toBe(2);
  });

  it('bounds AntiRaid spamWindows map and deduplicates active join-raid lockdowns', async () => {
    const audit = new StaffAuditService(
      {
        create: async () => ({ id: 'a1' } as never),
        countRecentAllowedPenalties: async () => 0,
      },
      silentLogger,
    );
    const rbac = new RbacService(audit, ['founder_1']);
    const lockdownCalls: boolean[] = [];

    const service = new AntiRaidService(
      { create: async () => ({ id: 'alert_1' } as never) },
      rbac,
      audit,
      {
        deleteMessage: async () => undefined,
        quarantineMember: async () => ({ roleApplied: true, timeoutApplied: true }),
        setPublicChannelsLockdown: async ({ locked }) => {
          lockdownCalls.push(locked);
          return 3;
        },
        notifySecurityChannel: async () => undefined,
        dmFounders: async () => undefined,
        persistLockdownState: async () => undefined,
      },
      silentLogger,
    );

    const policy = {
      guildId: 'g_raid',
      founderIds: ['founder_1'],
      moderatorRoleIds: [],
      verifiedRoleId: 'v1',
      quarantineRoleId: 'q1',
      honeypotChannelId: null,
      staffSecurityAlertsChannelId: 'sec1',
      publicChannelIds: ['c1', 'c2', 'c3'],
      minDiscordAccountAgeDays: 0,
      raidJoinThreshold: 3,
      raidJoinWindowSeconds: 15,
      lockdownActive: false,
      rbacPolicy: {
        guildId: 'g_raid',
        founderIds: ['founder_1'],
        moderatorRoleIds: [],
        modMaxPenaltiesPerHour: 5,
      },
    };

    const now = new Date('2026-12-20T12:00:00Z');
    // 5 rapid joins hit threshold=3, but lockdown only fires ONCE (deduplicated)
    for (let i = 1; i <= 5; i += 1) {
      await service.handleMemberJoin(policy, {
        guildId: 'g_raid',
        discordId: `raider_${i}`,
        accountCreatedAt: new Date('2020-01-01T00:00:00Z'),
        occurredAt: new Date(now.getTime() + i * 1000),
      });
    }
    expect(lockdownCalls).toEqual([true]);

    // Spam windows get pruned cleanly after window expiry
    await service.handleMessage(policy, {
      guildId: 'g_raid',
      channelId: 'c1',
      messageId: 'm1',
      author: { discordId: 'u_spam', roleIds: [] },
      content: 'hello world spam test',
      occurredAt: now,
    });
    expect(service.getSpamWindowSize()).toBe(1);
    service.pruneExpired(now.getTime() + 60_000);
    expect(service.getSpamWindowSize()).toBe(0);
  });

  it('blocks queue-banned players from joining Organized Battles', async () => {
    const battle: OrganizedBattle = {
      id: 'b1',
      battleCode: 'BTL-123456',
      guildId: 'g1',
      hostDiscordId: 'host_1',
      mode: 'TWO_VS_TWO',
      teamSetup: 'AUTO_BALANCE',
      allowP2W: true,
      note: null,
      status: 'OPEN',
      channelId: 'c1',
      lobbyMessageId: null,
      threadId: null,
      rosterDiscordIds: [],
      teamADiscordIds: [],
      teamBDiscordIds: [],
      captainADiscordId: null,
      captainBDiscordId: null,
      nextPickCaptain: null,
      winnerTeam: null,
      videoUrl: null,
      startedAt: null,
      completedAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    const store: BattleStore = {
      createBattle: async () => battle,
      findBattleByCode: async () => battle,
      updateBattle: async (_id, data) => ({ ...battle, ...data }),
      getPlayersInfo: async () => new Map([['banned_user', { elo: 1000, isVerified: true }]]),
      findActiveQueueBan: async (_g, d) =>
        d === 'banned_user'
          ? { expiresAt: new Date(Date.now() + 3600_000), reason: 'Leaver ban' }
          : null,
      completeBattleTx: async () => ({ completed: false }),
    };

    const audit = new StaffAuditService(
      { create: async () => ({ id: 'a1' } as never), countRecentAllowedPenalties: async () => 0 },
      silentLogger,
    );
    const rbac = new RbacService(audit, ['founder_1']);
    const svc = new BattleService(store, rbac, async (guildId) => ({
      guildId,
      founderIds: ['founder_1'],
      moderatorRoleIds: [],
      modMaxPenaltiesPerHour: 5,
    }));

    await expect(
      svc.joinBattle({ guildId: 'g1', battleCode: 'BTL-123456', discordId: 'banned_user' }),
    ).rejects.toThrow(/queue banned/i);
  });

  it('strictly validates YouTube and Medal.tv video URLs and rejects http/non-clip URLs', () => {
    const hosts = ['medal.tv', 'youtube.com', 'youtu.be'];

    // Valid clips
    expect(
      validateAndNormalizeVideoUrl('https://www.youtube.com/watch?v=dQw4w9WgXcQ', hosts).normalizedUrl,
    ).toBe('https://youtube.com/watch?v=dQw4w9WgXcQ');
    expect(
      validateAndNormalizeVideoUrl('https://youtu.be/dQw4w9WgXcQ?t=42', hosts).normalizedUrl,
    ).toBe('https://youtube.com/watch?v=dQw4w9WgXcQ');
    expect(
      validateAndNormalizeVideoUrl('https://medal.tv/games/roblox/clips/abc12345', hosts).normalizedUrl,
    ).toBe('https://medal.tv/clips/abc12345');

    // Invalid URLs rejected
    expect(() =>
      validateAndNormalizeVideoUrl('http://youtu.be/dQw4w9WgXcQ', hosts),
    ).toThrow(/https/i);
    expect(() =>
      validateAndNormalizeVideoUrl('https://www.youtube.com/watch', hosts),
    ).toThrow(/youtube video/i);
    expect(() =>
      validateAndNormalizeVideoUrl('https://www.youtube.com/@SomeChannel', hosts),
    ).toThrow(/youtube video/i);
    expect(() =>
      validateAndNormalizeVideoUrl('https://medal.tv/u/SomeUser', hosts),
    ).toThrow(/medal\.tv clip/i);
  });
});
