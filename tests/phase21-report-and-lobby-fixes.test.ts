import { describe, expect, it, vi } from 'vitest';
import { MessageFlags, type ButtonInteraction, type ChatInputCommandInteraction, type Client } from 'discord.js';
import type { AbilityOption, Match, PlayerProfile, Ticket } from '@prisma/client';
import { createLogger } from '../src/shared/logger.js';
import { AuthorizationError, ConflictError } from '../src/shared/errors.js';
import type { EloService } from '../src/modules/elo/elo.service.js';
import type { JobSchedulerService } from '../src/modules/scheduler/job-scheduler.service.js';
import type { MatchStore } from '../src/modules/matches/match.store.js';
import {
  MatchmakingService,
  REPORT_DISPUTE_WINDOW_MS,
  type MatchGuildPolicy,
} from '../src/modules/matches/matchmaking.service.js';
import {
  MATCH_LEAVE_CONFIRM_PREFIX,
} from '../src/modules/matches/match-embeds.js';
import { handleMatchButtonInteraction } from '../src/modules/matches/match-discord.handlers.js';
import { CommandRegistry } from '../src/bot/commands/registry.js';
import { HybridCommandRouter } from '../src/bot/commands/router.js';
import { RbacService } from '../src/modules/security/rbac.service.js';
import { StaffAuditService } from '../src/modules/security/audit.service.js';
import { createMatchCommands } from '../src/bot/commands/matches/match.commands.js';

const GUILD_ID = 'guild_1';
const SEARCH_CHANNEL_ID = 'ch_1v1_search';
const BOT_COMMANDS_CHANNEL_ID = 'ch_bot_commands';
const MOD_ROLE_ID = 'role_mod';
const FOUNDER_ID = 'u_founder';

function makePolicy(overrides: Partial<MatchGuildPolicy> = {}): MatchGuildPolicy {
  return {
    guildId: GUILD_ID,
    currentSeasonNumber: 1,
    searchChannelId: SEARCH_CHANNEL_ID,
    resultsChannelId: 'ch_results',
    founderIds: [FOUNDER_ID],
    moderatorRoleIds: [MOD_ROLE_ID],
    confirmTimeoutMinutes: 30,
    leaverPenaltyTotalElo: 25,
    leaverQueueBanMinutes: 120,
    randomAuditPercent: 0,
    requireVideoOnEveryMatch: true,
    allowedVideoHosts: ['medal.tv', 'youtube.com', 'youtu.be'],
    ...overrides,
  };
}

function makeProfile(discordId: string, overrides: Partial<PlayerProfile> = {}): PlayerProfile {
  const now = new Date('2026-01-01T00:00:00.000Z');
  return {
    id: `prof_${discordId}`,
    guildId: GUILD_ID,
    discordId,
    robloxUserId: `100${discordId.replace(/\D/g, '') || '1'}`,
    robloxUsername: `rbx_${discordId}`,
    robloxDisplayName: `Rbx ${discordId}`,
    robloxAvatarUrl: null,
    robloxAccountCreatedAt: new Date('2020-01-01T00:00:00.000Z'),
    isVerified: true,
    verifiedAt: now,
    underageFlagged: false,
    unlinkedAt: null,
    relinkCooldownUntil: null,
    verificationOverriddenBy: null,
    verificationOverrideReason: null,
    verificationOverriddenAt: null,
    elo: 1000,
    peakElo: 1000,
    currentRankCode: 'r4',
    peakRankCode: 'r4',
    rankedMatchesPlayed: 5,
    wins: 3,
    losses: 2,
    draws: 0,
    battleWins: 0,
    battleLosses: 0,
    currentWinStreak: 1,
    bestWinStreak: 2,
    streakStartedAt: null,
    lastStreakBrokenByDiscordId: null,
    kingslayerCount: 0,
    lastKingslayerAt: null,
    lastMatchAt: now,
    region: 'EU',
    regionMode: 'BALANCED',
    regionUpdatedAt: now,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

function makeMatch(overrides: Partial<Match> = {}): Match {
  const now = new Date('2026-06-01T12:00:00.000Z');
  return {
    id: `m_${overrides.matchCode ?? '1000000001'}`,
    matchCode: '1000000001',
    guildId: GUILD_ID,
    seasonNumber: 1,
    status: 'IN_PROGRESS',
    matchMode: 'F2P_VS_F2P',
    abilityCode: 'FIRE_ABILITY',
    abilityName: 'Fire Ability',
    opponentAbilityCode: null,
    opponentAbilityName: null,
    creatorDiscordId: 'u_a',
    playerADiscordId: 'u_a',
    playerBDiscordId: 'u_b',
    playerAEloBefore: 1000,
    playerBEloBefore: 1000,
    playerAEloAfter: null,
    playerBEloAfter: null,
    playerAEloDelta: null,
    playerBEloDelta: null,
    sameOpponentMultiplier: 1,
    priorMatches24h: 0,
    searchChannelId: SEARCH_CHANNEL_ID,
    searchMessageId: 'msg_search_1',
    threadId: 'thread_1',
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
    requiresVideoAudit: true,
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
    startedAt: now,
    submittedAt: null,
    completedAt: null,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

function makeTicket(matchId: string, reporterDiscordId: string): Ticket {
  const now = new Date('2026-06-01T12:00:00.000Z');
  return {
    id: `t_${matchId}`,
    ticketCode: 'TKT-1234',
    guildId: GUILD_ID,
    matchId,
    openerDiscordId: reporterDiscordId,
    againstDiscordId: 'u_b',
    category: 'MATCH_DISPUTE',
    status: 'OPEN',
    threadId: null,
    claimedByDiscordId: null,
    description: 'dispute',
    resolutionSummary: null,
    resolvedByDiscordId: null,
    resolvedAt: null,
    transcriptPosted: false,
    transcriptMessageId: null,
    createdAt: now,
    updatedAt: now,
  };
}

function createHarness(matches: Match[], policy = makePolicy()) {
  const matchMap = new Map(matches.map((m) => [m.id, { ...m }]));
  const profiles = new Map<string, PlayerProfile>([
    ['u_a', makeProfile('u_a')],
    ['u_b', makeProfile('u_b')],
    ['u_other', makeProfile('u_other')],
    ['u_mod', makeProfile('u_mod')],
    [FOUNDER_ID, makeProfile(FOUNDER_ID)],
  ]);

  const fireAbility: AbilityOption = {
    id: 'ab_fire',
    guildId: GUILD_ID,
    code: 'FIRE_ABILITY',
    name: 'Fire Ability',
    tier: 'F2P',
    isEnabled: true,
    createdAt: new Date(),
    updatedAt: new Date(),
  };

  let createdSeq = 9000000001;

  const store: Partial<MatchStore> = {
    listEnabledAbilities: async () => [fireAbility],
    findAbilityByInput: async (_g, input) =>
      input.toLowerCase().includes('fire') ? fireAbility : null,
    findMatchByCode: async (guildId, code) => {
      for (const m of matchMap.values()) {
        if (m.guildId === guildId && m.matchCode === code) return { ...m };
      }
      return null;
    },
    findMatchById: async (id) => {
      const m = matchMap.get(id);
      return m ? { ...m } : null;
    },
    findActiveMatchForPlayer: async (guildId, discordId) => {
      for (const m of matchMap.values()) {
        if (
          m.guildId === guildId &&
          ['OPEN', 'IN_PROGRESS', 'PENDING_CONFIRMATION', 'DISPUTED', 'UNDER_REVIEW'].includes(m.status) &&
          (m.playerADiscordId === discordId || m.playerBDiscordId === discordId)
        ) {
          return { ...m };
        }
      }
      return null;
    },
    listActiveMatchesForPlayer: async (guildId, discordId) =>
      Array.from(matchMap.values()).filter(
        (m) =>
          m.guildId === guildId &&
          (m.playerADiscordId === discordId || m.playerBDiscordId === discordId),
      ),
    listReportableMatches: async (params) =>
      Array.from(matchMap.values()).filter((m) => {
        if (m.guildId !== params.guildId) return false;
        const okStatus =
          m.status === 'IN_PROGRESS' ||
          m.status === 'PENDING_CONFIRMATION' ||
          m.status === 'UNDER_REVIEW' ||
          (m.status === 'COMPLETED' &&
            m.completedAt !== null &&
            m.completedAt >= params.completedSince);
        if (!okStatus) return false;
        if (params.isStaff) return true;
        return m.playerADiscordId === params.discordId || m.playerBDiscordId === params.discordId;
      }),
    findActiveQueueBan: async () => null,
    findActivePairLock: async () => null,
    createOpenMatch: async (input) => {
      const code = String(createdSeq++);
      const m = makeMatch({
        id: `m_${code}`,
        matchCode: code,
        guildId: input.guildId,
        status: 'OPEN',
        matchMode: input.matchMode ?? 'F2P_VS_F2P',
        abilityCode: input.abilityCode,
        abilityName: input.abilityName,
        opponentAbilityCode: input.opponentAbilityCode ?? null,
        opponentAbilityName: input.opponentAbilityName ?? null,
        creatorDiscordId: input.creatorDiscordId,
        playerADiscordId: input.creatorDiscordId,
        playerBDiscordId: null,
        playerAEloBefore: input.creatorElo,
        playerBEloBefore: null,
        searchChannelId: null,
        searchMessageId: null,
        threadId: null,
        startedAt: null,
      });
      matchMap.set(m.id, m);
      return { ...m };
    },
    attachSearchMessage: async (matchId, channelId, messageId) => {
      const m = matchMap.get(matchId)!;
      m.searchChannelId = channelId;
      m.searchMessageId = messageId;
      return { ...m };
    },
    cancelOpenMatchAtomically: async (matchId, creatorDiscordId) => {
      const m = matchMap.get(matchId);
      if (!m || m.status !== 'OPEN' || m.creatorDiscordId !== creatorDiscordId) {
        return { cancelled: false };
      }
      m.status = 'CANCELLED';
      return { cancelled: true, match: { ...m } };
    },
    freezeMatchAsDisputedTx: async ({ matchId, reporterDiscordId }) => {
      const m = matchMap.get(matchId)!;
      m.status = 'DISPUTED';
      m.confirmTimerPaused = true;
      return { match: { ...m }, ticket: makeTicket(matchId, reporterDiscordId) };
    },
  };

  const rank4 = {
    code: 'r4',
    name: 'r4',
    minElo: 1000,
    maxElo: 1099,
    discordRoleId: null,
    sortOrder: 4,
  };

  const eloService = {
    getPlayerEloSummary: async (_g: string, discordId: string) => ({
      profile: profiles.get(discordId) ?? makeProfile(discordId),
      currentRank: rank4,
      winLossRatio: '1.50',
      eloEarnedToday: 0,
    }),
    getRankDefinitions: async () => [rank4],
  } as unknown as EloService;

  const scheduler = {
    cancel: vi.fn(async () => true),
    schedule: vi.fn(async () => undefined),
    registerHandler: vi.fn(),
  } as unknown as JobSchedulerService;

  const logger = createLogger({ level: 'silent' });

  const matchmakingService = new MatchmakingService(
    store as MatchStore,
    eloService,
    scheduler,
    async () => policy,
    logger,
  );

  return { matchmakingService, matchMap, scheduler, logger, policy };
}

function makeSlashInteraction(params: {
  commandName: string;
  channelId: string;
  userId: string;
  roleIds?: string[];
  strings?: Record<string, string>;
}) {
  const deferReply = vi.fn(async (_opts?: unknown) => undefined);
  const editReply = vi.fn(async (_opts?: { content?: string | null; embeds?: unknown[]; components?: unknown[] }) => ({ id: 'msg_edited_1' }));
  const deleteReply = vi.fn(async () => undefined);
  const followUp = vi.fn(async () => ({ id: 'msg_followup_1' }));
  const reply = vi.fn(async () => ({ id: 'msg_reply_1' }));

  const interaction = {
    guildId: GUILD_ID,
    guild: { ownerId: FOUNDER_ID },
    channelId: params.channelId,
    commandName: params.commandName,
    user: { id: params.userId },
    member: { roles: params.roleIds ?? [] },
    deferred: false,
    replied: false,
    options: {
      getSubcommand: () => null,
      getString: (name: string) => params.strings?.[name] ?? null,
      getInteger: () => null,
      getNumber: () => null,
      getBoolean: () => null,
      getUser: () => null,
      getChannel: () => null,
      getRole: () => null,
    },
    deferReply: async (opts?: unknown) => {
      interaction.deferred = true;
      return deferReply(opts);
    },
    editReply,
    deleteReply,
    followUp,
    reply,
  };

  return {
    interaction: interaction as unknown as ChatInputCommandInteraction,
    deferReply,
    editReply,
    deleteReply,
    followUp,
    reply,
  };
}

describe('Phase 21: /1vs1-report fixes & #1v1-search channel guard', () => {
  it('autocomplete for /1vs1-report excludes OPEN, CANCELLED, VOID, DISPUTED, FORFEITED, and stale COMPLETED matches', async () => {
    const now = new Date('2026-06-05T12:00:00.000Z');
    const recentCompletedAt = new Date(now.getTime() - 2 * 60 * 60 * 1000);
    const staleCompletedAt = new Date(now.getTime() - (REPORT_DISPUTE_WINDOW_MS + 60_000));

    const { matchmakingService } = createHarness([
      makeMatch({ matchCode: '1000000001', status: 'OPEN', playerBDiscordId: null }),
      makeMatch({ matchCode: '1000000002', status: 'CANCELLED' }),
      makeMatch({ matchCode: '1000000003', status: 'DISPUTED' }),
      makeMatch({ matchCode: '1000000004', status: 'FORFEITED' }),
      makeMatch({ matchCode: '1000000005', status: 'COMPLETED', completedAt: staleCompletedAt }),
      makeMatch({ matchCode: '1000000006', status: 'VOID' as Match['status'] }),
      makeMatch({ matchCode: '2000000001', status: 'IN_PROGRESS' }),
      makeMatch({ matchCode: '2000000002', status: 'PENDING_CONFIRMATION' }),
      makeMatch({ matchCode: '2000000003', status: 'UNDER_REVIEW' }),
      makeMatch({ matchCode: '2000000004', status: 'COMPLETED', completedAt: recentCompletedAt }),
      makeMatch({
        matchCode: '3000000001',
        status: 'IN_PROGRESS',
        playerADiscordId: 'u_other',
        playerBDiscordId: 'u_other2',
      }),
    ]);

    const playerChoices = await matchmakingService.autocompleteReportableMatches(
      GUILD_ID,
      'u_a',
      '',
      [],
      now,
    );
    expect(playerChoices.map((c) => c.value).sort()).toEqual([
      '2000000001',
      '2000000002',
      '2000000003',
      '2000000004',
    ]);

    const modChoices = await matchmakingService.autocompleteReportableMatches(
      GUILD_ID,
      'u_mod',
      '',
      [MOD_ROLE_ID],
      now,
    );
    expect(modChoices.map((c) => c.value).sort()).toEqual([
      '2000000001',
      '2000000002',
      '2000000003',
      '2000000004',
      '3000000001',
    ]);
  });

  it('reportMatch returns clear status-specific errors and allows UNDER_REVIEW + recent COMPLETED', async () => {
    const now = new Date('2026-06-05T12:00:00.000Z');
    const recentCompletedAt = new Date(now.getTime() - 60 * 60 * 1000);
    const staleCompletedAt = new Date(now.getTime() - (REPORT_DISPUTE_WINDOW_MS + 60_000));

    const { matchmakingService, scheduler } = createHarness([
      makeMatch({ matchCode: '4000000001', status: 'OPEN', playerBDiscordId: null }),
      makeMatch({ matchCode: '4000000002', status: 'CANCELLED' }),
      makeMatch({ matchCode: '4000000003', status: 'VOID' as Match['status'] }),
      makeMatch({ matchCode: '4000000004', status: 'DISPUTED' }),
      makeMatch({ matchCode: '4000000005', status: 'COMPLETED', completedAt: staleCompletedAt }),
      makeMatch({ matchCode: '4000000006', status: 'COMPLETED', completedAt: recentCompletedAt }),
      makeMatch({ matchCode: '4000000007', status: 'UNDER_REVIEW' }),
    ]);

    await expect(
      matchmakingService.reportMatch({
        guildId: GUILD_ID,
        matchCode: '4000000001',
        reporterDiscordId: 'u_a',
        now,
      }),
    ).rejects.toThrow(
      "This 1v1 lobby hasn't started yet (waiting for an opponent). Use Leave Match or cancel it instead of reporting.",
    );

    await expect(
      matchmakingService.reportMatch({
        guildId: GUILD_ID,
        matchCode: '4000000002',
        reporterDiscordId: 'u_a',
        now,
      }),
    ).rejects.toThrow('This match was already cancelled/voided and cannot be reported.');

    await expect(
      matchmakingService.reportMatch({
        guildId: GUILD_ID,
        matchCode: '4000000003',
        reporterDiscordId: 'u_a',
        now,
      }),
    ).rejects.toThrow('This match was already cancelled/voided and cannot be reported.');

    await expect(
      matchmakingService.reportMatch({
        guildId: GUILD_ID,
        matchCode: '4000000004',
        reporterDiscordId: 'u_a',
        now,
      }),
    ).rejects.toThrow(
      'This match is already under dispute. Follow up inside its active dispute ticket.',
    );

    try {
      await matchmakingService.reportMatch({
        guildId: GUILD_ID,
        matchCode: '4000000005',
        reporterDiscordId: 'u_a',
        now,
      });
      throw new Error('should have thrown');
    } catch (err) {
      expect(err).toBeInstanceOf(ConflictError);
      expect((err as ConflictError).code).toBe('DISPUTE_WINDOW_EXPIRED');
    }

    await expect(
      matchmakingService.reportMatch({
        guildId: GUILD_ID,
        matchCode: '4000000006',
        reporterDiscordId: 'u_other',
        now,
      }),
    ).rejects.toBeInstanceOf(AuthorizationError);

    const completedDispute = await matchmakingService.reportMatch({
      guildId: GUILD_ID,
      matchCode: '4000000006',
      reporterDiscordId: 'u_a',
      now,
    });
    expect(completedDispute.match.status).toBe('DISPUTED');
    expect(completedDispute.ticket.ticketCode).toBe('TKT-1234');

    const reviewDispute = await matchmakingService.reportMatch({
      guildId: GUILD_ID,
      matchCode: '4000000007',
      reporterDiscordId: 'u_mod',
      reporterRoleIds: [MOD_ROLE_ID],
      now,
    });
    expect(reviewDispute.match.status).toBe('DISPUTED');
    expect(scheduler.cancel).toHaveBeenCalledTimes(2);
  });

  it('slash /1vs1-report defers and rejects strictly ephemerally (never public chat spam)', async () => {
    const { matchmakingService, logger } = createHarness([
      makeMatch({ matchCode: '5000000001', status: 'OPEN', playerBDiscordId: null }),
      makeMatch({ matchCode: '5000000002', status: 'CANCELLED' }),
    ]);

    const registry = new CommandRegistry();
    registry.registerMany(createMatchCommands(matchmakingService));
    const auditService = new StaffAuditService(
      {
        create: async () => ({} as never),
        countRecentAllowedPenalties: async () => 0,
      },
      logger,
    );
    const router = new HybridCommandRouter({
      registry,
      rbacService: new RbacService(auditService),
      defaultPrefix: '?',
      isPlayerVerified: async () => true,
      loadGuildContext: async () => ({
        guildId: GUILD_ID,
        commandPrefix: '?',
        rbacPolicy: {
          guildId: GUILD_ID,
          founderIds: [FOUNDER_ID],
          moderatorRoleIds: [MOD_ROLE_ID],
          modMaxPenaltiesPerHour: 10,
        },
        staffChannelIds: new Set<string>(),
      }),
      logger,
    });

    const openCall = makeSlashInteraction({
      commandName: '1vs1-report',
      channelId: BOT_COMMANDS_CHANNEL_ID,
      userId: 'u_a',
      roleIds: ['role_verified'],
      strings: { match_id: '5000000001' },
    });
    await router.handleSlashInteraction(openCall.interaction);
    expect(openCall.deferReply).toHaveBeenCalledWith({ flags: MessageFlags.Ephemeral });
    expect(openCall.editReply).toHaveBeenCalledWith(
      expect.objectContaining({
        content: expect.stringContaining("hasn't started yet"),
      }),
    );
    expect(String(openCall.editReply.mock.calls[0]?.[0]?.content ?? '')).not.toContain('already open');

    const cancelledCall = makeSlashInteraction({
      commandName: '1vs1-report',
      channelId: BOT_COMMANDS_CHANNEL_ID,
      userId: 'u_a',
      roleIds: ['role_verified'],
      strings: { match_id: '5000000002' },
    });
    await router.handleSlashInteraction(cancelledCall.interaction);
    expect(cancelledCall.deferReply).toHaveBeenCalledWith({ flags: MessageFlags.Ephemeral });
    expect(cancelledCall.editReply).toHaveBeenCalledWith(
      expect.objectContaining({
        content: 'This match was already cancelled/voided and cannot be reported.',
      }),
    );
  });

  it('/1vs1-create is rejected ephemerally outside #1v1-search and succeeds inside it with cancel hook', async () => {
    const onOpenMatchCancelled = vi.fn(async () => undefined);
    const { matchmakingService, matchMap, logger } = createHarness([]);

    const registry = new CommandRegistry();
    registry.registerMany(
      createMatchCommands(matchmakingService, { onOpenMatchCancelled }),
    );
    const auditService = new StaffAuditService(
      {
        create: async () => ({} as never),
        countRecentAllowedPenalties: async () => 0,
      },
      logger,
    );
    const router = new HybridCommandRouter({
      registry,
      rbacService: new RbacService(auditService),
      defaultPrefix: '?',
      isPlayerVerified: async () => true,
      loadGuildContext: async () => ({
        guildId: GUILD_ID,
        commandPrefix: '?',
        rbacPolicy: {
          guildId: GUILD_ID,
          founderIds: [FOUNDER_ID],
          moderatorRoleIds: [MOD_ROLE_ID],
          modMaxPenaltiesPerHour: 10,
        },
        staffChannelIds: new Set<string>(),
      }),
      logger,
    });

    const wrongChannel = makeSlashInteraction({
      commandName: '1vs1-create',
      channelId: BOT_COMMANDS_CHANNEL_ID,
      userId: 'u_a',
      roleIds: ['role_verified'],
      strings: { ability: 'Fire Ability' },
    });
    const wrongRes = await router.handleSlashInteraction(wrongChannel.interaction);
    expect(wrongRes.executed).toBe(false);
    expect(wrongRes.blockedReason).toBe('WRONG_CHANNEL');
    expect(wrongChannel.deleteReply).toHaveBeenCalledTimes(1);
    expect(wrongChannel.followUp).toHaveBeenCalledWith(
      expect.objectContaining({
        flags: MessageFlags.Ephemeral,
        content: `Open 1v1 lobbies can only be created in <#${SEARCH_CHANNEL_ID}>. (Or use /1v1 @player to challenge someone directly.)`,
      }),
    );

    const rightChannel = makeSlashInteraction({
      commandName: '1vs1-create',
      channelId: SEARCH_CHANNEL_ID,
      userId: 'u_a',
      roleIds: ['role_verified'],
      strings: { ability: 'Fire Ability' },
    });
    const okRes = await router.handleSlashInteraction(rightChannel.interaction);
    expect(okRes.executed).toBe(true);
    const createdMatch = Array.from(matchMap.values())[0]!;
    expect(createdMatch.searchChannelId).toBe(SEARCH_CHANNEL_ID);
    expect(createdMatch.searchMessageId).toBe('msg_edited_1');

    const cancelCall = makeSlashInteraction({
      commandName: '1vs1-cancel',
      channelId: BOT_COMMANDS_CHANNEL_ID,
      userId: 'u_a',
      roleIds: ['role_verified'],
      strings: { match_id: createdMatch.matchCode },
    });
    await router.handleSlashInteraction(cancelCall.interaction);
    expect(onOpenMatchCancelled).toHaveBeenCalledTimes(1);
    expect(onOpenMatchCancelled).toHaveBeenCalledWith(
      expect.objectContaining({ matchCode: createdMatch.matchCode, status: 'CANCELLED' }),
    );
  });

  it('Leave Match confirmation button disables buttons and updates embed to cancelled', async () => {
    const openMatch = makeMatch({
      matchCode: '6000000001',
      status: 'OPEN',
      playerBDiscordId: null,
      searchChannelId: SEARCH_CHANNEL_ID,
      searchMessageId: 'msg_lobby_6',
    });
    const { matchmakingService, logger, policy } = createHarness([openMatch]);

    const origMsgEdit = vi.fn(
      async (_payload: {
        content: string;
        embeds: Array<{ toJSON: () => { title?: string } }>;
        components: Array<{ toJSON: () => { components: Array<{ disabled?: boolean }> } }>;
      }) => undefined,
    );
    const client = {
      isReady: () => true,
      channels: {
        fetch: vi.fn(async () => ({
          isTextBased: () => true,
          messages: {
            fetch: vi.fn(async () => ({ edit: origMsgEdit })),
          },
        })),
      },
    } as unknown as Client;

    const btnEditReply = vi.fn(async () => undefined);
    const interaction = {
      customId: `${MATCH_LEAVE_CONFIRM_PREFIX}6000000001:${Date.now() + 30_000}`,
      guildId: GUILD_ID,
      user: { id: 'u_a' },
      deferUpdate: vi.fn(async () => undefined),
      editReply: btnEditReply,
    } as unknown as ButtonInteraction;

    const handled = await handleMatchButtonInteraction({
      interaction,
      client,
      matchmakingService,
      loadGuildPolicy: async () => policy,
      logger,
    });

    expect(handled).toBe(true);
    expect(origMsgEdit).toHaveBeenCalledTimes(1);
    const editArg = origMsgEdit.mock.calls[0]?.[0];
    expect(editArg).toBeDefined();
    expect(editArg!.content).toContain('cancelled by the creator');
    expect(editArg!.embeds[0]?.toJSON().title).toContain('cancelled');
    const buttons = editArg!.components.flatMap((row) => row.toJSON().components);
    expect(buttons.length).toBeGreaterThanOrEqual(2);
    expect(buttons.every((b) => b.disabled === true)).toBe(true);
  });
});
