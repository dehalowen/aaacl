import { describe, expect, it, vi } from 'vitest';
import type { Match } from '@prisma/client';
import { createLogger } from '../src/shared/logger.js';
import { AuthorizationError, ConflictError } from '../src/shared/errors.js';
import type { EloService } from '../src/modules/elo/elo.service.js';
import type { JobSchedulerService } from '../src/modules/scheduler/job-scheduler.service.js';
import type { MatchStore } from '../src/modules/matches/match.store.js';
import {
  MatchmakingService,
  type MatchGuildPolicy,
} from '../src/modules/matches/matchmaking.service.js';
import { buildRoundTrackerEmbed } from '../src/modules/matches/match-embeds.js';

const GUILD_ID = 'guild_1';
const MATCH_CODE = '9900112233';
const ETHER_MOD_ID = 'u_ether_mod';
const OPPONENT_ID = 'u_opponent';
const SPECTATOR_ID = 'u_spectator';
const OTHER_MOD_ID = 'u_other_mod';
const MOD_ROLE_ID = 'role_mod';

function makePolicy(): MatchGuildPolicy {
  return {
    guildId: GUILD_ID,
    currentSeasonNumber: 1,
    searchChannelId: 'ch_search',
    resultsChannelId: 'ch_results',
    founderIds: [ETHER_MOD_ID], // Test with ETHER as Founder + Mod + Owner!
    moderatorRoleIds: [MOD_ROLE_ID],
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
    id: 'm_9900112233',
    matchCode: MATCH_CODE,
    guildId: GUILD_ID,
    seasonNumber: 1,
    status: 'IN_PROGRESS',
    matchMode: 'F2P_VS_F2P',
    abilityCode: 'FIRE',
    abilityName: 'Fire Ability',
    opponentAbilityCode: null,
    opponentAbilityName: null,
    creatorDiscordId: ETHER_MOD_ID,
    playerADiscordId: ETHER_MOD_ID,
    playerBDiscordId: OPPONENT_ID,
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
    threadId: 'thread_1',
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
  const store: Partial<MatchStore> = {
    findMatchByCode: async (_g, code) => (code === current.matchCode ? { ...current } : null),
    findMatchById: async (id) => (id === current.id ? { ...current } : null),
    updateRoundTrackerState: async (_id, data) => {
      current = { ...current, ...data };
      return { ...current };
    },
  };

  const mm = new MatchmakingService(
    store as MatchStore,
    {} as EloService,
    { cancel: vi.fn(), schedule: vi.fn(), registerHandler: vi.fn() } as unknown as JobSchedulerService,
    async () => makePolicy(),
    createLogger({ level: 'silent' }),
  );

  return { mm, getMatch: () => current };
}

describe('Phase 26: Zero self-confirm lock across all roles and flows', () => {
  it('blocks self-claim + self-confirm even when participant is Moderator/Founder/Owner', async () => {
    const { mm, getMatch } = createHarness(makeMatch());

    const claim = await mm.recordRoundClaim({
      guildId: GUILD_ID,
      matchCode: MATCH_CODE,
      actorDiscordId: ETHER_MOD_ID,
      roundNumber: 1,
      claimedOutcome: 'A',
    });
    expect(claim.lockedImmediately).toBe(false);
    expect(claim.needsOpponentConfirm).toBe(true);
    expect(claim.scoreA).toBe(0);
    expect(claim.scoreB).toBe(0);

    // Pending UI clearly shows who must confirm
    const pendingEmbed = buildRoundTrackerEmbed({
      match: claim.match,
      playerALabel: 'ETHER',
      playerBLabel: 'Opponent',
    });
    expect(pendingEmbed.toJSON().description).toContain(`waiting for <@${OPPONENT_ID}> to confirm`);

    // Clicking Self Won a second time rapidly is strictly rejected (cannot overwrite or lock)
    await expect(
      mm.recordRoundClaim({
        guildId: GUILD_ID,
        matchCode: MATCH_CODE,
        actorDiscordId: ETHER_MOD_ID,
        roundNumber: 1,
        claimedOutcome: 'A',
      }),
    ).rejects.toBeInstanceOf(ConflictError);

    // Self-confirm strictly rejected for Moderator / Founder / Owner
    await expect(
      mm.confirmPendingRound({
        guildId: GUILD_ID,
        matchCode: MATCH_CODE,
        actorDiscordId: ETHER_MOD_ID,
        roundNumber: 1,
      }),
    ).rejects.toMatchObject({
      code: 'SELF_CONFIRM_FORBIDDEN',
    });

    // Spectator strictly rejected
    await expect(
      mm.confirmPendingRound({
        guildId: GUILD_ID,
        matchCode: MATCH_CODE,
        actorDiscordId: SPECTATOR_ID,
        roundNumber: 1,
      }),
    ).rejects.toBeInstanceOf(AuthorizationError);

    // Non-participant Moderator strictly rejected on Round Tracker Confirm button
    await expect(
      mm.confirmPendingRound({
        guildId: GUILD_ID,
        matchCode: MATCH_CODE,
        actorDiscordId: OTHER_MOD_ID,
        roundNumber: 1,
      }),
    ).rejects.toBeInstanceOf(AuthorizationError);

    expect(getMatch().round1Result).toBeNull();
    expect(getMatch().pendingRoundNumber).toBe(1);
  });

  it('blocks self-confirm even when participant claims Opponent Won', async () => {
    const { mm, getMatch } = createHarness(makeMatch());

    const claim = await mm.recordRoundClaim({
      guildId: GUILD_ID,
      matchCode: MATCH_CODE,
      actorDiscordId: ETHER_MOD_ID,
      roundNumber: 1,
      claimedOutcome: 'B',
    });
    expect(claim.lockedImmediately).toBe(false);
    expect(claim.match.round1Result).toBeNull();

    // Claimer still cannot self-confirm
    await expect(
      mm.confirmPendingRound({
        guildId: GUILD_ID,
        matchCode: MATCH_CODE,
        actorDiscordId: ETHER_MOD_ID,
        roundNumber: 1,
      }),
    ).rejects.toMatchObject({ code: 'SELF_CONFIRM_FORBIDDEN' });

    // Only the OTHER participant can confirm
    const confirmed = await mm.confirmPendingRound({
      guildId: GUILD_ID,
      matchCode: MATCH_CODE,
      actorDiscordId: OPPONENT_ID,
      roundNumber: 1,
    });
    expect(confirmed.match.round1Result).toBe('B');
    expect(getMatch().pendingRoundNumber).toBeNull();
  });

  it('/1vs1-results + /1vs1-confirm strictly rejects self-confirm even for a participant Moderator', async () => {
    const { mm } = createHarness(
      makeMatch({
        status: 'PENDING_CONFIRMATION',
        submittedByDiscordId: ETHER_MOD_ID,
        pointsA: 3,
        pointsB: 0,
        winnerDiscordId: ETHER_MOD_ID,
      }),
    );

    await expect(
      mm.confirmResult({
        guildId: GUILD_ID,
        matchCode: MATCH_CODE,
        confirmerDiscordId: ETHER_MOD_ID,
      }),
    ).rejects.toMatchObject({
      code: 'SELF_CONFIRM_FORBIDDEN',
    });

    await expect(
      mm.confirmResult({
        guildId: GUILD_ID,
        matchCode: MATCH_CODE,
        confirmerDiscordId: OTHER_MOD_ID,
      }),
    ).rejects.toBeInstanceOf(AuthorizationError);
  });
});
