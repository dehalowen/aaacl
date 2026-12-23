import { describe, expect, it, vi } from 'vitest';
import type { ButtonInteraction, Client, ModalSubmitInteraction } from 'discord.js';
import type { Match } from '@prisma/client';
import { createLogger } from '../src/shared/logger.js';
import { AuthorizationError } from '../src/shared/errors.js';
import type { EloService } from '../src/modules/elo/elo.service.js';
import type { JobSchedulerService } from '../src/modules/scheduler/job-scheduler.service.js';
import type { MatchStore } from '../src/modules/matches/match.store.js';
import {
  MatchmakingService,
  type MatchGuildPolicy,
} from '../src/modules/matches/matchmaking.service.js';
import {
  MATCH_DC_BUTTON_PREFIX,
  MATCH_DC_MODAL_SUBMIT_PREFIX,
  MATCH_ROUND_CANCEL_PREFIX,
  MATCH_ROUND_CONFIRM_PREFIX,
  MATCH_ROUND_WIN_A_PREFIX,
  MATCH_ROUND_WIN_B_PREFIX,
  buildRoundTrackerButtons,
  buildRoundTrackerEmbed,
} from '../src/modules/matches/match-embeds.js';
import {
  buildSafeThreadMentions,
  handleMatchButtonInteraction,
  handleMatchDisconnectModalSubmit,
} from '../src/modules/matches/match-discord.handlers.js';

const GUILD_ID = 'guild_1';
const MATCH_CODE = '8310204316';
const P1_ID = 'u_ruzgar';
const P2_ID = 'u_ether';

function makePolicy(): MatchGuildPolicy {
  return {
    guildId: GUILD_ID,
    currentSeasonNumber: 1,
    searchChannelId: 'ch_search',
    resultsChannelId: 'ch_results',
    founderIds: [P1_ID],
    moderatorRoleIds: ['role_real_mod', 'role_bot_managed', 'role_deleted'],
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
    id: 'm_8310204316',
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
    threadId: 'thread_8310204316',
    resultMessageId: null,
    roundTrackerMessageId: 'msg_tracker',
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
      current = {
        ...current,
        ...data,
      };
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

  return {
    matchmakingService,
    getMatch: () => current,
    policy,
    logger,
  };
}

describe('Phase 24: Round tracker, Disconnect Redo modal & ghost pings', () => {
  it('buildSafeThreadMentions filters deleted and bot-managed roles and deduplicates', () => {
    const rolesCache = new Map<string, { id: string; managed?: boolean }>([
      ['role_real_mod', { id: 'role_real_mod', managed: false }],
      ['role_bot_managed', { id: 'role_bot_managed', managed: true }],
    ]);

    const line = buildSafeThreadMentions({
      playerADiscordId: P1_ID,
      playerBDiscordId: P2_ID,
      moderatorRoleIds: ['role_real_mod', 'role_real_mod', 'role_bot_managed', 'role_deleted'],
      rolesCache,
    });

    expect(line).toBe(`<@${P1_ID}> <@${P2_ID}> <@&role_real_mod>`);
    expect(line).not.toContain('role_bot_managed');
    expect(line).not.toContain('role_deleted');
  });

  it('clicking Disconnect Redo twice NEVER mutates rounds or scores and opens the DC modal', async () => {
    const { matchmakingService, getMatch, policy, logger } = createHarness(makeMatch());
    const client = { isReady: () => true } as unknown as Client;

    for (let i = 0; i < 2; i += 1) {
      const showModal = vi.fn(async () => undefined);
      const btn = {
        customId: `${MATCH_DC_BUTTON_PREFIX}${MATCH_CODE}`,
        guildId: GUILD_ID,
        user: { id: P1_ID }, // Founder clicking DC button
        showModal,
        reply: vi.fn(async () => undefined),
      } as unknown as ButtonInteraction;

      const handled = await handleMatchButtonInteraction({
        interaction: btn,
        client,
        matchmakingService,
        loadGuildPolicy: async () => policy,
        logger,
      });

      expect(handled).toBe(true);
      expect(showModal).toHaveBeenCalledTimes(1);
    }

    const m = getMatch();
    expect(m.round1Result).toBeNull();
    expect(m.round2Result).toBeNull();
    expect(m.round3Result).toBeNull();
    expect(m.pendingRoundNumber).toBeNull();
  });

  it('self-claim ALWAYS waits for opponent (even for Founder), and Cancel / Disagree resets cleanly', async () => {
    const { matchmakingService, getMatch } = createHarness(makeMatch());

    const claim = await matchmakingService.recordRoundClaim({
      guildId: GUILD_ID,
      matchCode: MATCH_CODE,
      actorDiscordId: P1_ID,
      roundNumber: 1,
      claimedOutcome: 'A',
    });
    expect(claim.lockedImmediately).toBe(false);
    expect(claim.needsOpponentConfirm).toBe(true);
    expect(claim.match.round1Result).toBeNull();

    // Even Founder (P1) cannot self-confirm
    await expect(
      matchmakingService.confirmPendingRound({
        guildId: GUILD_ID,
        matchCode: MATCH_CODE,
        actorDiscordId: P1_ID,
        roundNumber: 1,
      }),
    ).rejects.toBeInstanceOf(AuthorizationError);

    // Pending tracker buttons include Cancel / Disagree
    const pendingButtons = buildRoundTrackerButtons({
      match: claim.match,
      playerALabel: 'ruzgarlowen',
      playerBLabel: 'ETHER',
    })
      .flatMap((r) => r.toJSON().components)
      .map((c) => (c as { custom_id?: string }).custom_id);

    expect(pendingButtons).toContain(`${MATCH_ROUND_CONFIRM_PREFIX}${MATCH_CODE}:1`);
    expect(pendingButtons).toContain(`${MATCH_ROUND_CANCEL_PREFIX}${MATCH_CODE}:1`);

    // Opponent (or claimer) cancels cleanly without opening a ticket
    const cancelled = await matchmakingService.cancelPendingRound({
      guildId: GUILD_ID,
      matchCode: MATCH_CODE,
      actorDiscordId: P2_ID,
      roundNumber: 1,
    });
    expect(cancelled.match.pendingRoundNumber).toBeNull();
    expect(cancelled.match.pendingRoundClaim).toBeNull();
    expect(getMatch().round1Result).toBeNull();

    // Completed embed shows attribution cleanly
    const completedEmbed = buildRoundTrackerEmbed({
      match: makeMatch({ round1Result: 'A' }),
      playerALabel: 'ruzgarlowen',
      playerBLabel: 'ETHER',
      roundAttribution: { 1: `(confirmed by <@${P2_ID}>)` },
    });
    expect(completedEmbed.toJSON().description).toContain(
      `ruzgarlowen won (confirmed by <@${P2_ID}>)`,
    );

    // Normal buttons show clear player names & trophy emoji
    const idleButtons = buildRoundTrackerButtons({
      match: getMatch(),
      playerALabel: 'ruzgarlowen',
      playerBLabel: 'ETHER',
    }).flatMap((r) => r.toJSON().components);
    expect((idleButtons[0] as { custom_id?: string }).custom_id).toBe(
      `${MATCH_ROUND_WIN_A_PREFIX}${MATCH_CODE}:1`,
    );
    expect((idleButtons[1] as { custom_id?: string }).custom_id).toBe(
      `${MATCH_ROUND_WIN_B_PREFIX}${MATCH_CODE}:1`,
    );
  });

  it('Disconnect Redo modal submit logs 1st DC without mutating locked rounds', async () => {
    const { matchmakingService, getMatch, logger } = createHarness(makeMatch());
    const editReply = vi.fn(async () => undefined);
    const modalInt = {
      customId: `${MATCH_DC_MODAL_SUBMIT_PREFIX}${MATCH_CODE}`,
      guildId: GUILD_ID,
      user: { id: P1_ID },
      fields: {
        getTextInputValue: (id: string) =>
          id === 'dc_round' ? '1' : 'https://youtu.be/dQw4w9WgXcQ',
      },
      deferReply: vi.fn(async () => undefined),
      editReply,
    } as unknown as ModalSubmitInteraction;

    const handled = await handleMatchDisconnectModalSubmit({
      interaction: modalInt,
      matchmakingService,
      logger,
    });
    expect(handled).toBe(true);
    expect(getMatch().playerADisconnectRedos).toBe(1);
    expect(getMatch().round1Result).toBeNull();
    expect(editReply).toHaveBeenCalledWith(
      expect.objectContaining({
        content: expect.stringContaining('disconnect redo posted in thread and round 1 tracker refreshed'),
      }),
    );
  });
});
