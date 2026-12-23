import { describe, expect, it, vi } from 'vitest';
import { MessageFlags, type ButtonInteraction, type Client, type ModalSubmitInteraction } from 'discord.js';
import type { Match } from '@prisma/client';
import { createLogger } from '../src/shared/logger.js';
import type { EloService } from '../src/modules/elo/elo.service.js';
import type { JobSchedulerService } from '../src/modules/scheduler/job-scheduler.service.js';
import type { MatchStore } from '../src/modules/matches/match.store.js';
import {
  MatchmakingService,
  type MatchGuildPolicy,
} from '../src/modules/matches/matchmaking.service.js';
import {
  MATCH_DC_MODAL_SUBMIT_PREFIX,
  MATCH_MUTUAL_CANCEL_BUTTON_PREFIX,
  MATCH_ROUND_CANCEL_PREFIX,
  MATCH_ROUND_CONFIRM_PREFIX,
  MATCH_ROUND_WIN_A_PREFIX,
  MATCH_ROUND_WIN_B_PREFIX,
} from '../src/modules/matches/match-embeds.js';
import {
  handleMatchButtonInteraction,
  handleMatchDisconnectModalSubmit,
} from '../src/modules/matches/match-discord.handlers.js';

const GUILD_ID = 'guild_1';
const MATCH_CODE = '4242203126';
const P1_ID = 'u_p1';
const P2_ID = 'u_p2';

function makePolicy(): MatchGuildPolicy {
  return {
    guildId: GUILD_ID,
    currentSeasonNumber: 1,
    searchChannelId: 'ch_search',
    resultsChannelId: 'ch_results',
    founderIds: [],
    moderatorRoleIds: [],
    confirmTimeoutMinutes: 30,
    leaverPenaltyTotalElo: 25,
    leaverQueueBanMinutes: 120,
    randomAuditPercent: 0,
    requireVideoOnEveryMatch: true,
    allowedVideoHosts: ['medal.tv', 'youtube.com', 'youtu.be'],
  };
}

function makeMatch(overrides: Partial<Match> = {}): Match {
  const now = new Date('2026-06-01T12:00:00.000Z');
  return {
    id: 'm_4242203126',
    matchCode: MATCH_CODE,
    guildId: GUILD_ID,
    seasonNumber: 1,
    status: 'IN_PROGRESS',
    matchMode: 'F2P_VS_F2P',
    abilityCode: 'FIRE',
    abilityName: 'Fire Ability',
    opponentAbilityCode: null,
    opponentAbilityName: null,
    creatorDiscordId: P1_ID,
    playerADiscordId: P1_ID,
    playerBDiscordId: P2_ID,
    playerAEloBefore: 1000,
    playerBEloBefore: 1000,
    playerAEloAfter: null,
    playerBEloAfter: null,
    playerAEloDelta: null,
    playerBEloDelta: null,
    sameOpponentMultiplier: 1,
    priorMatches24h: 0,
    searchChannelId: 'ch_search',
    searchMessageId: 'msg_1',
    threadId: 'thread_4242203126',
    resultMessageId: null,
    roundTrackerMessageId: 'msg_tracker_4242',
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

function createHarness(initial: Match) {
  let current: Match = { ...initial };
  const logger = createLogger({ level: 'silent' });
  const policy = makePolicy();

  const store: Partial<MatchStore> = {
    findMatchByCode: async (_g, code) => (code === current.matchCode ? { ...current } : null),
    findMatchById: async (id) => (id === current.id ? { ...current } : null),
    updateRoundTrackerState: async (_id, data) => {
      current = { ...current, ...data };
      return { ...current };
    },
    recordDisconnectRedoTx: async ({ isPlayerA, roundNumber, videoUrl, videoUrlNormalized }) => {
      const nextCount = isPlayerA
        ? current.playerADisconnectRedos + 1
        : current.playerBDisconnectRedos + 1;
      current = {
        ...current,
        playerADisconnectRedos: isPlayerA ? nextCount : current.playerADisconnectRedos,
        playerBDisconnectRedos: isPlayerA ? current.playerBDisconnectRedos : nextCount,
      };
      return {
        redo: {
          id: 'redo_1',
          matchId: current.id,
          guildId: GUILD_ID,
          claimedByDiscordId: isPlayerA ? P1_ID : P2_ID,
          roundNumber,
          videoUrl,
          videoUrlNormalized,
          countedAsForfeit: nextCount >= 2,
          createdAt: new Date(),
        },
        redoCount: nextCount,
        triggeredForfeit: nextCount >= 2,
        match: { ...current },
      };
    },
  };

  const matchmakingService = new MatchmakingService(
    store as MatchStore,
    {} as EloService,
    { cancel: vi.fn(), schedule: vi.fn(), registerHandler: vi.fn() } as unknown as JobSchedulerService,
    async () => policy,
    logger,
  );

  return { matchmakingService, getMatch: () => current, policy, logger };
}

describe('Phase 25: Round cancel/disagree, DC public post + tracker refresh & symmetric 2-step confirmation', () => {
  it('prefixes for round cancel, round confirm, and mutual cancel never collide', () => {
    expect(MATCH_ROUND_CANCEL_PREFIX.startsWith(MATCH_ROUND_CONFIRM_PREFIX)).toBe(false);
    expect(MATCH_ROUND_CONFIRM_PREFIX.startsWith(MATCH_ROUND_CANCEL_PREFIX)).toBe(false);
    expect(MATCH_ROUND_CANCEL_PREFIX.startsWith(MATCH_MUTUAL_CANCEL_BUTTON_PREFIX)).toBe(false);
    expect(MATCH_MUTUAL_CANCEL_BUTTON_PREFIX.startsWith(MATCH_ROUND_CANCEL_PREFIX)).toBe(false);
  });

  it('symmetric 2-step confirmation: misclicking opponent win NEVER auto-locks; either player can cancel', async () => {
    const { matchmakingService, getMatch } = createHarness(makeMatch());

    // P1 misclicks "P2 Won R1" -> must stay pending, NOT auto-lock!
    const misclick = await matchmakingService.recordRoundClaim({
      guildId: GUILD_ID,
      matchCode: MATCH_CODE,
      actorDiscordId: P1_ID,
      roundNumber: 1,
      claimedOutcome: 'B',
    });
    expect(misclick.lockedImmediately).toBe(false);
    expect(misclick.needsOpponentConfirm).toBe(true);
    expect(misclick.match.round1Result).toBeNull();
    expect(misclick.match.pendingRoundNumber).toBe(1);

    // Claimer (P1) cancels their own misclick cleanly
    const undo = await matchmakingService.cancelPendingRound({
      guildId: GUILD_ID,
      matchCode: MATCH_CODE,
      actorDiscordId: P1_ID,
      roundNumber: 1,
    });
    expect(undo.match.pendingRoundNumber).toBeNull();
    expect(getMatch().round1Result).toBeNull();

    // P1 claims R1 again -> Opponent (P2) disagrees & cancels cleanly
    await matchmakingService.recordRoundClaim({
      guildId: GUILD_ID,
      matchCode: MATCH_CODE,
      actorDiscordId: P1_ID,
      roundNumber: 1,
      claimedOutcome: 'A',
    });
    const disagree = await matchmakingService.cancelPendingRound({
      guildId: GUILD_ID,
      matchCode: MATCH_CODE,
      actorDiscordId: P2_ID,
      roundNumber: 1,
    });
    expect(disagree.match.pendingRoundNumber).toBeNull();
    expect(getMatch().round1Result).toBeNull();

    // P1 claims R1 -> Opponent (P2) confirms -> ONLY NOW round locks
    await matchmakingService.recordRoundClaim({
      guildId: GUILD_ID,
      matchCode: MATCH_CODE,
      actorDiscordId: P1_ID,
      roundNumber: 1,
      claimedOutcome: 'A',
    });
    const locked = await matchmakingService.confirmPendingRound({
      guildId: GUILD_ID,
      matchCode: MATCH_CODE,
      actorDiscordId: P2_ID,
      roundNumber: 1,
    });
    expect(locked.match.round1Result).toBe('A');
    expect(locked.activeRound).toBe(2);
  });

  it('DC modal posts publicly in thread AND refreshes Live Round Tracker message immediately', async () => {
    const initial = makeMatch({
      round1Result: 'A',
      pendingRoundNumber: 2,
      pendingRoundClaim: 'A',
      pendingRoundClaimedBy: P1_ID,
    });
    const { matchmakingService, getMatch, logger } = createHarness(initial);

    const trackerEdit = vi.fn(
      async (_payload: {
        components: Array<{ toJSON: () => { components: Array<{ custom_id?: string }> } }>;
      }) => undefined,
    );
    const channelSend = vi.fn(async () => undefined);
    const client = {
      isReady: () => true,
      users: {
        fetch: vi.fn(async (id: string) => ({ username: id === P1_ID ? 'Alpha' : 'Beta' })),
      },
      channels: {
        fetch: vi.fn(async () => ({
          isTextBased: () => true,
          messages: {
            fetch: vi.fn(async () => ({ edit: trackerEdit })),
          },
        })),
      },
    } as unknown as Client;

    const editReply = vi.fn(async () => undefined);
    const modal = {
      customId: `${MATCH_DC_MODAL_SUBMIT_PREFIX}${MATCH_CODE}`,
      guildId: GUILD_ID,
      channelId: 'thread_4242203126',
      user: { id: P1_ID },
      channel: {
        isTextBased: () => true,
        send: channelSend,
      },
      fields: {
        getTextInputValue: (id: string) =>
          id === 'dc_round' ? '2' : 'https://youtu.be/dQw4w9WgXcQ',
      },
      deferReply: vi.fn(async () => undefined),
      editReply,
    } as unknown as ModalSubmitInteraction;

    const handled = await handleMatchDisconnectModalSubmit({
      interaction: modal,
      client,
      matchmakingService,
      logger,
    });

    expect(handled).toBe(true);
    expect(getMatch().pendingRoundNumber).toBeNull();
    expect(getMatch().round1Result).toBe('A'); // locked R1 preserved
    expect(channelSend).toHaveBeenCalledTimes(1); // public thread post!
    expect(channelSend).toHaveBeenCalledWith(
      expect.objectContaining({
        content: expect.stringContaining('https://youtu.be/dQw4w9WgXcQ'),
      }),
    );
    expect(trackerEdit).toHaveBeenCalledTimes(1); // stale Confirm/Cancel cleared!
    const editPayload = trackerEdit.mock.calls[0]?.[0] as unknown as {
      components: Array<{ toJSON: () => { components: Array<{ custom_id?: string }> } }>;
    };
    const ids = editPayload.components.flatMap((r) =>
      r.toJSON().components.map((c) => c.custom_id),
    );
    expect(ids).toContain(`${MATCH_ROUND_WIN_A_PREFIX}${MATCH_CODE}:2`);
    expect(ids).toContain(`${MATCH_ROUND_WIN_B_PREFIX}${MATCH_CODE}:2`);
    expect(ids).not.toContain(`${MATCH_ROUND_CONFIRM_PREFIX}${MATCH_CODE}:2`);
    expect(ids).not.toContain(`${MATCH_ROUND_CANCEL_PREFIX}${MATCH_CODE}:2`);
  });

  it('stale Confirm / Cancel click self-heals the tracker message back to real DB state', async () => {
    const cleanMatch = makeMatch({
      round1Result: 'A',
      pendingRoundNumber: null,
      pendingRoundClaim: null,
      pendingRoundClaimedBy: null,
    });
    const { matchmakingService, policy, logger } = createHarness(cleanMatch);
    const client = {
      isReady: () => true,
      users: {
        fetch: vi.fn(async (id: string) => ({ username: id === P1_ID ? 'Alpha' : 'Beta' })),
      },
    } as unknown as Client;

    const editReply = vi.fn(async () => undefined);
    const followUp = vi.fn(async () => undefined);
    const btn = {
      customId: `${MATCH_ROUND_CONFIRM_PREFIX}${MATCH_CODE}:2`,
      guildId: GUILD_ID,
      user: { id: P2_ID },
      deferUpdate: vi.fn(async () => undefined),
      editReply,
      followUp,
    } as unknown as ButtonInteraction;

    const handled = await handleMatchButtonInteraction({
      interaction: btn,
      client,
      matchmakingService,
      loadGuildPolicy: async () => policy,
      logger,
    });

    expect(handled).toBe(true);
    expect(editReply).toHaveBeenCalledTimes(1); // tracker auto-healed!
    expect(followUp).toHaveBeenCalledWith(
      expect.objectContaining({
        flags: MessageFlags.Ephemeral,
        content: expect.stringContaining('no pending claim'),
      }),
    );
  });
});
