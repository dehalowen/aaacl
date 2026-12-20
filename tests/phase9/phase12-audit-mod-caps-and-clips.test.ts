import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import pino from 'pino';
import type { EloLedger, Match, PlayerProfile } from '@prisma/client';
import { registerPortalRoutes } from '../../src/http/routes/portal.routes.js';
import { EloService } from '../../src/modules/elo/elo.service.js';
import type { EloStore } from '../../src/modules/elo/elo.store.js';
import { getDefaultRankDefinitions } from '../../src/modules/elo/rank-sync.service.js';
import { RbacService } from '../../src/modules/security/rbac.service.js';
import { createMatchCommands } from '../../src/bot/commands/matches/match.commands.js';
import {
  MATCH_CLIP_REJECT_CONFIRM_PREFIX,
  MATCH_CLIP_REJECT_PREFIX,
  MATCH_CLIP_VERIFY_PREFIX,
  MATCH_MOD_CANCEL_CONFIRM_PREFIX,
  MATCH_MUTUAL_CANCEL_BUTTON_PREFIX,
  buildClipArchiveButtons,
  buildClipArchiveEmbed,
} from '../../src/modules/matches/match-embeds.js';
import { handleMatchButtonInteraction } from '../../src/modules/matches/match-discord.handlers.js';

const silentLogger = pino({ enabled: false });

function createInMemoryEloService() {
  const ranks = getDefaultRankDefinitions();
  const profiles = new Map<string, PlayerProfile>();
  const ledgers: EloLedger[] = [];
  const audits: Array<Record<string, unknown>> = [];

  const getOrCreate = (guildId: string, discordId: string): PlayerProfile => {
    const key = `${guildId}:${discordId}`;
    let p = profiles.get(key);
    if (!p) {
      p = {
        id: `prof_${discordId}`,
        guildId,
        discordId,
        robloxUserId: null,
        robloxUsername: `User_${discordId}`,
        robloxDisplayName: `User ${discordId}`,
        robloxAvatarUrl: null,
        robloxAccountCreatedAt: null,
        verifiedAt: new Date(),
        lastVerifiedAt: new Date(),
        lastUnlinkedAt: null,
        relinkCooldownUntil: null,
        elo: 1000,
        peakElo: 1000,
        currentRankCode: 'RANK_4_IMPROVING',
        peakRankCode: 'RANK_4_IMPROVING',
        rankedMatchesPlayed: 0,
        wins: 0,
        losses: 0,
        draws: 0,
        currentWinStreak: 0,
        bestWinStreak: 0,
        streakStartedAt: null,
        lastStreakBrokenByDiscordId: null,
        kingslayerCount: 0,
        battleWins: 0,
        battleLosses: 0,
        lastMatchAt: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      } as unknown as PlayerProfile;
      profiles.set(key, p);
    }
    return p;
  };

  const store = {
    getRankDefinitions: async () => ranks,
    findOrCreatePlayer: async (g: string, d: string) => getOrCreate(g, d),
    findPlayer: async (g: string, d: string) => profiles.get(`${g}:${d}`) ?? null,
    hasLedgerIdempotencyKey: async (k: string) => ledgers.some((l) => l.idempotencyKey === k),
    commitMatchOutcomeTx: async () => {
      throw new Error('unused');
    },
    getModeratorEloTotals: async (guildId: string, discordId: string) => {
      let added = 0;
      let removed = 0;
      for (const l of ledgers) {
        if (
          l.guildId === guildId &&
          l.discordId === discordId &&
          l.reason === 'STAFF_ADJUSTMENT' &&
          l.actorRole === 'MODERATOR'
        ) {
          if (l.delta > 0) added += l.delta;
          else if (l.delta < 0) removed += Math.abs(l.delta);
        }
      }
      return { added, removed };
    },
    commitStaffAdjustmentTx: async (params: Parameters<EloStore['commitStaffAdjustmentTx']>[0]) => {
      const p = getOrCreate(params.guildId, params.discordId);
      p.elo = params.eloAfter;
      p.peakElo = params.peakElo;
      p.currentRankCode = params.currentRankCode;
      p.peakRankCode = params.peakRankCode;
      const entry: EloLedger = {
        id: `led_${ledgers.length + 1}`,
        ...params.ledger,
        actorRole: params.ledger.actorRole ?? null,
        createdAt: new Date(),
      };
      ledgers.push(entry);
      return { profile: { ...p }, ledger: entry };
    },
    sumLedgerDeltaSince: async () => 0,
    countCompletedMatchesBetweenSince: async () => 0,
    listLedgerEntries: async () => ({ items: [], total: 0 }),
    listLeaderboard: async () => ({ items: [], total: 0 }),
    listStreakLeaderboard: async () => ({ items: [], total: 0 }),
    getPlayerRankPosition: async () => null,
    getActiveSeasonNumber: async () => 1,
  } as unknown as EloStore;

  const rbac = new RbacService({ info: () => undefined, warn: () => undefined, error: () => undefined } as never);
  const auditService = {
    record: async (entry: Record<string, unknown>) => {
      audits.push(entry);
    },
  };
  const rankSyncService = {
    syncPlayerRankRole: async () => ({
      previousRank: ranks[3]!,
      newRank: ranks[3]!,
      direction: 'UNCHANGED' as const,
      roleSynced: true,
    }),
  };

  const streakService = {
    applyMatchStreakOutcome: () => ({}),
  };

  const service = new EloService(
    store,
    rankSyncService as never,
    streakService as never,
    rbac,
    auditService as never,
    async () => ({
      guildId: 'g1',
      currentSeasonNumber: 1,
      leaverPenaltyTotalElo: 25,
      streakConfig: {
        drawResetsStreak: true,
        streakBreakerThreshold: 3,
        streaksChannelId: null,
        streakMilestones: [3, 5, 10],
      },
      rbacPolicy: {
        guildId: 'g1',
        founderIds: ['founder_1'],
        moderatorRoleIds: ['mod_role'],
        modMaxPenaltiesPerHour: 10,
      },
    }),
  );

  return { service, ledgers, audits, profiles };
}

describe('Phase 12: Audit Fixes (CSP, OG Banner, WebGL1), Mod ±100 ELO Cap, Mod Force-Cancel & #1v1-clips', () => {
  it('1. serves /assets/og-banner.jpg (200 image/jpeg), includes og:image + twitter:card, allows style-src-attr while keeping script-src nonce-only, and guards WebGL1 precision', async () => {
    const app = Fastify();
    registerPortalRoutes(app);

    const imgRes = await app.inject({ method: 'GET', url: '/assets/og-banner.jpg' });
    expect(imgRes.statusCode).toBe(200);
    expect(String(imgRes.headers['content-type'])).toContain('image/jpeg');

    const homeRes = await app.inject({ method: 'GET', url: '/' });
    expect(homeRes.statusCode).toBe(200);
    const csp = String(homeRes.headers['content-security-policy'] ?? '');
    expect(csp).toContain("style-src-attr 'unsafe-inline'");
    expect(csp).toMatch(/script-src 'nonce-[A-Za-z0-9+/=]+'/);
    expect(csp).not.toMatch(/script-src[^;]*unsafe-inline/);

    expect(homeRes.body).toContain('property="og:image"');
    expect(homeRes.body).toContain('/assets/og-banner.jpg');
    expect(homeRes.body).toContain('name="twitter:card" content="summary_large_image"');
    expect(homeRes.body).toContain('#ifdef GL_FRAGMENT_PRECISION_HIGH');
    expect(homeRes.body).not.toContain('window.location.reload()');
    await app.close();
  });

  it('2. enforces cumulative ±100 ELO cap for moderators per player, blocks self-adjust, and lets Owner/Founder bypass without consuming mod quota', async () => {
    const { service } = createInMemoryEloService();
    const modA = { discordId: 'mod_a', roleIds: ['mod_role'] };
    const modB = { discordId: 'mod_b', roleIds: ['mod_role'] };
    const founder = { discordId: 'founder_1', roleIds: [] };
    const owner = { discordId: 'guild_owner', roleIds: [] };

    // Single >100 blocked for mod
    await expect(
      service.adjustPlayerElo({ guildId: 'g1', actor: modA, targetDiscordId: 'target_1', delta: 101, reason: 'too big' }),
    ).rejects.toThrow(/±100/);

    // Self-adjust blocked for mod
    await expect(
      service.adjustPlayerElo({ guildId: 'g1', actor: modA, targetDiscordId: 'mod_a', delta: 10, reason: 'self boost' }),
    ).rejects.toThrow(/own ELO/i);

    // Cumulative +60 + +40 allowed across two different mods
    await service.adjustPlayerElo({ guildId: 'g1', actor: modA, targetDiscordId: 'target_1', delta: 60, reason: 'fix 1' });
    await service.adjustPlayerElo({ guildId: 'g1', actor: modB, targetDiscordId: 'target_1', delta: 40, reason: 'fix 2' });

    // Next +1 blocked (100/100 used!)
    await expect(
      service.adjustPlayerElo({ guildId: 'g1', actor: modA, targetDiscordId: 'target_1', delta: 1, reason: 'over cap' }),
    ).rejects.toThrow(/100\/100 used/);

    // Cumulative -100 allowed, then -1 blocked
    await service.adjustPlayerElo({ guildId: 'g1', actor: modA, targetDiscordId: 'target_1', delta: -100, reason: 'deduct' });
    await expect(
      service.adjustPlayerElo({ guildId: 'g1', actor: modB, targetDiscordId: 'target_1', delta: -1, reason: 'over neg' }),
    ).rejects.toThrow(/100\/100 removed/);

    // Founder & Owner bypass freely
    const fRes = await service.adjustPlayerElo({ guildId: 'g1', actor: founder, targetDiscordId: 'target_1', delta: 250, reason: 'founder override' });
    expect(fRes.actorRole).toBe('FOUNDER');
    const oRes = await service.adjustPlayerElo({ guildId: 'g1', actor: owner, isGuildOwner: true, targetDiscordId: 'target_1', delta: -200, reason: 'owner override' });
    expect(oRes.actorRole).toBe('OWNER');

    // Mod quota on a FRESH target player is completely independent
    const freshRes = await service.adjustPlayerElo({ guildId: 'g1', actor: modA, targetDiscordId: 'target_2', delta: 50, reason: 'fresh player' });
    expect(freshRes.actorRole).toBe('MODERATOR');
  });

  it('3. allows moderator force-cancel via /1vs1-cancel and in-thread Cancel Match button', async () => {
    const replies: string[] = [];
    const cmds = createMatchCommands({} as never, {
      onModForceCancel: async (p) => ({
        handled: true,
        matchCode: p.matchCode ?? '1234567890',
        threadId: 'th_1',
        ticketClosed: true,
      }),
    });
    const cancelCmd = cmds.find((c) => c.name === '1vs1-cancel')!;
    await cancelCmd.execute!({
      source: 'slash',
      guildId: 'g1',
      channelId: 'th_1',
      actorDiscordId: 'mod_1',
      actorRoleIds: ['mod_role'],
      actorLevel: 'MODERATOR',
      commandName: '1vs1-cancel',
      args: { match_id: '1234567890' },
      rawPrefixArgs: [],
      reply: async (p) => {
        if (p.content) replies.push(p.content);
      },
    });
    expect(replies[0]).toContain('Moderator force-cancelled match `1234567890`');

    // In-thread button triggers 10s mod confirmation
    const match = {
      id: 'm1',
      matchCode: '1234567890',
      status: 'IN_PROGRESS',
      threadId: 'th_1',
      roundTrackerMessageId: null,
      playerADiscordId: 'u1',
      playerBDiscordId: 'u2',
    } as unknown as Match;

    const btnReplies: Array<{ content?: string; components?: unknown[] }> = [];
    await handleMatchButtonInteraction({
      interaction: {
        customId: `${MATCH_MUTUAL_CANCEL_BUTTON_PREFIX}1234567890`,
        guildId: 'g1',
        channelId: 'th_1',
        user: { id: 'mod_1' },
        reply: async (p: { content?: string; components?: unknown[] }) => { btnReplies.push(p); },
        deleteReply: async () => undefined,
        editReply: async () => undefined,
      } as never,
      client: { isReady: () => false } as never,
      matchmakingService: { findMatchByCode: async () => match } as never,
      loadGuildPolicy: async () => ({}) as never,
      logger: silentLogger,
      onModCancelRequested: async () => true,
    });
    expect(btnReplies[0]?.content).toContain('10 seconds');
    expect(JSON.stringify(btnReplies[0]?.components)).toContain(MATCH_MOD_CANCEL_CONFIRM_PREFIX);
  });

  it('4. builds #1v1-clips review card and handles Verify + Reject (10s confirm) buttons cleanly', async () => {
    const match = {
      id: 'm2',
      matchCode: '5556667778',
      status: 'COMPLETED',
      matchMode: 'F2P_VS_F2P',
      abilityName: 'FIRE',
      opponentAbilityName: 'FIRE',
      pointsA: 3,
      pointsB: 0,
      playerADiscordId: 'u1',
      playerBDiscordId: 'u2',
      playerAVideoUrl: 'https://medal.tv/games/roblox/clips/proof123',
      playerBVideoUrl: null,
    } as unknown as Match;

    const embed = buildClipArchiveEmbed({
      match,
      playerALabel: 'Alpha',
      playerBLabel: 'Beta',
      deltaA: 24,
      deltaB: -24,
      publicBaseUrl: 'https://aacl-bot.onrender.com',
      reviewStatus: 'PENDING_MOD',
    }).toJSON();
    expect(embed.title).toContain('AAL Verified Match Clip');
    expect(embed.description).toContain('https://medal.tv/games/roblox/clips/proof123');
    expect(embed.footer?.text).toContain('No Clip = No ELO');

    const btns = buildClipArchiveButtons('5556667778', false)[0]!.toJSON().components as Array<{ custom_id?: string; label?: string }>;
    expect(btns[0]!.custom_id).toBe(`${MATCH_CLIP_VERIFY_PREFIX}5556667778`);
    expect(btns[1]!.custom_id).toBe(`${MATCH_CLIP_REJECT_PREFIX}5556667778`);

    // Reject shows 10s confirmation
    const rejReplies: Array<{ content?: string; components?: unknown[] }> = [];
    await handleMatchButtonInteraction({
      interaction: {
        customId: `${MATCH_CLIP_REJECT_PREFIX}5556667778`,
        guildId: 'g1',
        channelId: 'clips_1',
        user: { id: 'mod_1' },
        reply: async (p: { content?: string; components?: unknown[] }) => { rejReplies.push(p); },
        deleteReply: async () => undefined,
        editReply: async () => undefined,
      } as never,
      client: { isReady: () => false } as never,
      matchmakingService: { findMatchByCode: async () => match } as never,
      loadGuildPolicy: async () => ({}) as never,
      logger: silentLogger,
      onModRejectClipCheck: async () => ({ allowed: true }),
    });
    expect(rejReplies[0]?.content).toContain('10 seconds');
    expect(JSON.stringify(rejReplies[0]?.components)).toContain(MATCH_CLIP_REJECT_CONFIRM_PREFIX);
  });
});
