import type { Match, MatchMode, PlayerProfile, QueueBan, Ticket } from '@prisma/client';
import type { Logger } from 'pino';
import {
  AuthorizationError,
  ConflictError,
  NotFoundError,
  ValidationError,
} from '../../shared/errors.js';
import {
  MAX_DAILY_MATCHES_SAME_OPPONENT,
  calculateAaclMatchElo,
  getSameOpponentMultiplier,
  parseThreeRoundScoreString,
  previewMatchStakes,
  type MatchStakesPreview,
} from '../elo/aacl-elo-calculator.js';
import type {
  ApplyRankedMatchOutcomeResult,
  EloService,
} from '../elo/elo.service.js';
import {
  resolveRankForElo,
  type RankTierDefinition,
} from '../elo/rank-sync.service.js';
import type { JobSchedulerService } from '../scheduler/job-scheduler.service.js';
import type {
  CompletedMatchIntegrityReport,
  IntegrityService,
} from '../integrity/integrity.service.js';
import {
  validateAndNormalizeVideoUrl,
  type ValidatedVideoUrl,
} from './match-utils.js';
import type { MatchStore } from './match.store.js';

export interface MatchGuildPolicy {
  guildId: string;
  currentSeasonNumber: number;
  searchChannelId: string | null;
  resultsChannelId: string | null;
  moderatorRoleIds: readonly string[];
  confirmTimeoutMinutes: number;
  leaverPenaltyTotalElo: number;
  leaverQueueBanMinutes: number;
  randomAuditPercent: number;
  requireVideoOnEveryMatch: boolean;
  allowedVideoHosts: readonly string[];
}

export interface PlayerMatchCardStats {
  profile: PlayerProfile;
  rank: RankTierDefinition;
  winLossRatio: string;
  eloEarnedToday: number;
}

export interface MatchCreatedResult {
  match: Match;
  creatorStats: PlayerMatchCardStats;
}

export interface MatchJoinedResult {
  match: Match;
  playerA: PlayerMatchCardStats;
  playerB: PlayerMatchCardStats;
  stakes: MatchStakesPreview;
}

export interface MatchResultSubmittedView {
  match: Match;
  playerA: PlayerMatchCardStats;
  playerB: PlayerMatchCardStats;
  previewDeltaA: number;
  previewDeltaB: number;
  previewEloAfterA: number;
  previewEloAfterB: number;
  previewRankAfterA: RankTierDefinition;
  previewRankAfterB: RankTierDefinition;
  opponentDiscordId: string;
  confirmDeadlineAt: Date | null;
  frozenUnderReview: boolean;
  speedDurationSeconds?: number | null;
}

export interface MatchConfirmedView {
  match: Match;
  playerA: PlayerMatchCardStats;
  playerB: PlayerMatchCardStats;
  eloOutcome: ApplyRankedMatchOutcomeResult;
  integrityReport?: CompletedMatchIntegrityReport;
}

export interface MatchForfeitedView {
  match: Match;
  offenderDiscordId: string;
  winnerDiscordId: string;
  queueBan: QueueBan;
  eloOutcome: ApplyRankedMatchOutcomeResult;
}

export interface DisconnectRedoOutcome {
  match: Match;
  roundNumber: number;
  redoCount: number;
  videoUrl: string;
  triggeredForfeit: boolean;
  forfeit?: MatchForfeitedView;
}

export interface MatchNotificationHooks {
  onConfirmTimeoutForfeited?: (view: MatchForfeitedView) => Promise<void>;
  onMatchArchiveRequested?: (guildId: string, threadId: string) => Promise<void>;
}

export function buildConfirmTimeoutDedupeKey(matchId: string): string {
  return `match-confirm-timeout:${matchId}`;
}

export function buildThreadArchiveDedupeKey(matchId: string): string {
  return `match-thread-archive:${matchId}`;
}

export class MatchmakingService {
  private readonly randomRoll: () => number;

  constructor(
    private readonly store: MatchStore,
    private readonly eloService: EloService,
    private readonly scheduler: JobSchedulerService,
    private readonly loadGuildPolicy: (guildId: string) => Promise<MatchGuildPolicy>,
    private readonly logger: Logger,
    private readonly hooks: MatchNotificationHooks = {},
    randomRoll?: () => number,
    private readonly integrityService?: IntegrityService,
  ) {
    this.randomRoll = randomRoll ?? Math.random;
  }

  registerSchedulerHandlers(): void {
    this.scheduler.registerHandler('MATCH_CONFIRM_TIMEOUT', async (job) => {
      const payload = job.payloadJson as { matchId?: string; guildId?: string };
      if (!payload?.matchId) return;
      await this.processConfirmTimeout(payload.matchId);
    });

    this.scheduler.registerHandler('MATCH_THREAD_ARCHIVE', async (job) => {
      const payload = job.payloadJson as { guildId?: string; threadId?: string };
      if (!payload?.guildId || !payload?.threadId) return;
      if (this.hooks.onMatchArchiveRequested) {
        await this.hooks.onMatchArchiveRequested(payload.guildId, payload.threadId);
      }
    });
  }

  private async getPlayerCardStats(
    guildId: string,
    discordId: string,
    now: Date,
  ): Promise<PlayerMatchCardStats> {
    const summary = await this.eloService.getPlayerEloSummary(
      guildId,
      discordId,
      now,
    );
    return {
      profile: summary.profile,
      rank: summary.currentRank,
      winLossRatio: summary.winLossRatio,
      eloEarnedToday: summary.eloEarnedToday,
    };
  }

  private async assertEligibleForQueue(
    guildId: string,
    discordId: string,
    now: Date,
  ): Promise<PlayerMatchCardStats> {
    const stats = await this.getPlayerCardStats(guildId, discordId, now);
    if (!stats.profile.isVerified || stats.profile.underageFlagged) {
      throw new AuthorizationError(
        'verify ur roblox account first with /verify',
        'VERIFICATION_REQUIRED',
      );
    }

    const activeBan = await this.store.findActiveQueueBan(guildId, discordId, now);
    if (activeBan) {
      const unix = Math.floor(activeBan.expiresAt.getTime() / 1000);
      throw new AuthorizationError(
        `ur queue banned until <t:${unix}:R> (${activeBan.reason})`,
        'QUEUE_BANNED',
      );
    }

    const activeMatch = await this.store.findActiveMatchForPlayer(
      guildId,
      discordId,
    );
    if (activeMatch) {
      throw new ConflictError(
        `u already have an active match (\`${activeMatch.matchCode}\`), finish or cancel it first`,
        'ALREADY_IN_MATCH',
      );
    }

    return stats;
  }

  async autocompleteAbilities(
    guildId: string,
    query: string,
    tierFilter?: 'F2P' | 'P2W',
  ): Promise<Array<{ name: string; value: string }>> {
    const abilities = await this.store.listEnabledAbilities(guildId);
    const q = query.trim().toLowerCase();
    return abilities
      .filter((a) => {
        if (tierFilter && a.tier !== tierFilter) return false;
        if (q.length === 0) return true;
        return (
          a.name.toLowerCase().includes(q) ||
          a.code.toLowerCase().includes(q) ||
          a.tier.toLowerCase().includes(q)
        );
      })
      .slice(0, 25)
      .map((a) => ({ name: `${a.name} [${a.tier}]`, value: a.code }));
  }

  async autocompleteActiveMatches(
    guildId: string,
    discordId: string,
    query: string,
  ): Promise<Array<{ name: string; value: string }>> {
    const matches = await this.store.listActiveMatchesForPlayer(guildId, discordId);
    const q = query.trim().toLowerCase();
    return matches
      .filter(
        (m) =>
          q.length === 0 ||
          m.matchCode.includes(q) ||
          m.abilityName.toLowerCase().includes(q),
      )
      .slice(0, 25)
      .map((m) => ({
        name: `${m.matchCode} | ${m.abilityName} (${m.status.toLowerCase()})`,
        value: m.matchCode,
      }));
  }

  async createMatchRequest(params: {
    guildId: string;
    creatorDiscordId: string;
    abilityInput: string;
    matchMode?: MatchMode | string;
    opponentAbilityInput?: string;
    now?: Date;
  }): Promise<MatchCreatedResult> {
    const now = params.now ?? new Date();
    const policy = await this.loadGuildPolicy(params.guildId);
    const creatorStats = await this.assertEligibleForQueue(
      params.guildId,
      params.creatorDiscordId,
      now,
    );

    const ability = await this.store.findAbilityByInput(
      params.guildId,
      params.abilityInput,
    );
    if (!ability) {
      const enabled = await this.store.listEnabledAbilities(params.guildId);
      const list = enabled.map((a) => `${a.name} [${a.tier}]`).join(', ') || 'none configured';
      throw new ValidationError(
        `unknown ability "${params.abilityInput}". pick one of: ${list}`,
      );
    }

    const rawMode = (params.matchMode ?? '').toString().trim().toUpperCase();
    let resolvedMode: MatchMode;
    if (rawMode === 'F2P_VS_F2P' || rawMode === 'F2P') {
      resolvedMode = 'F2P_VS_F2P';
    } else if (rawMode === 'P2W_VS_P2W' || rawMode === 'P2W') {
      resolvedMode = 'P2W_VS_P2W';
    } else if (rawMode === 'P2W_VS_F2P' || rawMode === 'MIXED') {
      resolvedMode = 'P2W_VS_F2P';
    } else if (rawMode.length === 0) {
      resolvedMode = ability.tier === 'P2W' ? 'P2W_VS_P2W' : 'F2P_VS_F2P';
    } else {
      throw new ValidationError(
        'invalid mode. pick F2P vs F2P, P2W vs P2W, or P2W vs F2P',
      );
    }

    if (resolvedMode === 'F2P_VS_F2P' && ability.tier !== 'F2P') {
      throw new ValidationError(
        `**${ability.name}** is a P2W ability. pick an F2P ability or switch mode to P2W vs P2W / P2W vs F2P`,
      );
    }
    if (resolvedMode === 'P2W_VS_P2W' && ability.tier !== 'P2W') {
      throw new ValidationError(
        `**${ability.name}** is an F2P ability. pick a P2W ability or switch mode to F2P vs F2P / P2W vs F2P`,
      );
    }

    let opponentAbilityCode: string | null = null;
    let opponentAbilityName: string | null = null;
    const rawOpp = params.opponentAbilityInput?.trim();
    if (rawOpp) {
      if (resolvedMode !== 'P2W_VS_F2P') {
        throw new ValidationError(
          'opponent_ability is only used in P2W vs F2P mode',
        );
      }
      const oppAbility = await this.store.findAbilityByInput(
        params.guildId,
        rawOpp,
      );
      if (!oppAbility) {
        throw new ValidationError(`unknown opponent ability "${rawOpp}"`);
      }
      if (oppAbility.tier === ability.tier) {
        throw new ValidationError(
          `in P2W vs F2P mode one ability must be P2W and the other F2P (**${ability.name}** and **${oppAbility.name}** are both ${ability.tier})`,
        );
      }
      opponentAbilityCode = oppAbility.code;
      opponentAbilityName = oppAbility.name;
    }

    const match = await this.store.createOpenMatch({
      guildId: params.guildId,
      seasonNumber: policy.currentSeasonNumber,
      matchMode: resolvedMode,
      abilityCode: ability.code,
      abilityName: ability.name,
      opponentAbilityCode,
      opponentAbilityName,
      creatorDiscordId: params.creatorDiscordId,
      creatorElo: creatorStats.profile.elo,
    });

    return { match, creatorStats };
  }

  async attachSearchMessage(
    matchId: string,
    channelId: string,
    messageId: string,
  ): Promise<Match> {
    return this.store.attachSearchMessage(matchId, channelId, messageId);
  }

  async attachThreadId(matchId: string, threadId: string): Promise<Match> {
    return this.store.attachThreadId(matchId, threadId);
  }

  async attachResultMessage(matchId: string, messageId: string): Promise<Match> {
    return this.store.attachResultMessage(matchId, messageId);
  }

  async joinMatch(params: {
    guildId: string;
    matchCode: string;
    joinerDiscordId: string;
    now?: Date;
  }): Promise<MatchJoinedResult> {
    const now = params.now ?? new Date();
    const match = await this.store.findMatchByCode(
      params.guildId,
      params.matchCode,
    );
    if (!match) {
      throw new NotFoundError('couldnt find that match id', 'MATCH_NOT_FOUND');
    }

    if (match.status !== 'OPEN' || match.playerBDiscordId !== null) {
      throw new ConflictError(
        'someone already joined this match',
        'MATCH_ALREADY_FILLED',
      );
    }

    if (match.creatorDiscordId === params.joinerDiscordId) {
      throw new ValidationError('u cant join ur own 1v1');
    }

    const joinerStats = await this.assertEligibleForQueue(
      params.guildId,
      params.joinerDiscordId,
      now,
    );

    // Check active 7-day pair lock
    const activePairLock = await this.store.findActivePairLock(
      params.guildId,
      match.playerADiscordId,
      params.joinerDiscordId,
      now,
    );
    if (activePairLock) {
      const unix = Math.floor(activePairLock.expiresAt.getTime() / 1000);
      throw new AuthorizationError(
        `u and <@${match.playerADiscordId}> have a pair lock until <t:${unix}:R>, queue someone else`,
        'PAIR_LOCKED',
      );
    }

    // Check 4-match/24h same-opponent limit
    const priorMatches24h = await this.eloService.getPriorMatches24h(
      params.guildId,
      match.playerADiscordId,
      params.joinerDiscordId,
      now,
    );
    if (priorMatches24h >= MAX_DAILY_MATCHES_SAME_OPPONENT) {
      throw new AuthorizationError(
        'u already played this person 4 times today, wait for the 24h limit to reset',
        'DAILY_OPPONENT_LIMIT_REACHED',
      );
    }

    const sameOpponentMultiplier = getSameOpponentMultiplier(priorMatches24h);

    const atomicJoin = await this.store.joinOpenMatchAtomically({
      matchId: match.id,
      joinerDiscordId: params.joinerDiscordId,
      joinerElo: joinerStats.profile.elo,
      priorMatches24h,
      sameOpponentMultiplier,
      now,
    });

    if (!atomicJoin.joined) {
      throw new ConflictError(
        'someone already joined this match',
        'MATCH_ALREADY_FILLED',
      );
    }

    const playerAStats = await this.getPlayerCardStats(
      params.guildId,
      match.playerADiscordId,
      now,
    );

    const stakes = previewMatchStakes(
      {
        elo: playerAStats.profile.elo,
        rankedMatchesPlayed: playerAStats.profile.rankedMatchesPlayed,
      },
      {
        elo: joinerStats.profile.elo,
        rankedMatchesPlayed: joinerStats.profile.rankedMatchesPlayed,
      },
      priorMatches24h,
    );

    return {
      match: atomicJoin.match,
      playerA: playerAStats,
      playerB: joinerStats,
      stakes,
    };
  }

  async leaveOpenMatch(params: {
    guildId: string;
    matchCode?: string;
    actorDiscordId: string;
  }): Promise<Match> {
    const match = params.matchCode
      ? await this.store.findMatchByCode(params.guildId, params.matchCode)
      : await this.store.findActiveMatchForPlayer(
          params.guildId,
          params.actorDiscordId,
        );

    if (!match) {
      throw new NotFoundError('no open match found to leave', 'MATCH_NOT_FOUND');
    }

    if (match.creatorDiscordId !== params.actorDiscordId) {
      throw new AuthorizationError(
        'only the creator can leave an open match',
        'NOT_MATCH_CREATOR',
      );
    }

    if (match.status !== 'OPEN') {
      throw new ConflictError(
        'match already started, use the cancel button in the match thread (both players have to agree)',
        'MATCH_ALREADY_ACTIVE',
      );
    }

    const res = await this.store.cancelOpenMatchAtomically(
      match.id,
      params.actorDiscordId,
    );
    if (!res.cancelled) {
      throw new ConflictError(
        'someone already joined before u could leave',
        'MATCH_ALREADY_ACTIVE',
      );
    }

    return res.match;
  }

  async requestMutualCancel(params: {
    guildId: string;
    matchCode: string;
    actorDiscordId: string;
  }): Promise<{ bothAgreed: boolean; match: Match }> {
    const match = await this.store.findMatchByCode(
      params.guildId,
      params.matchCode,
    );
    if (!match) {
      throw new NotFoundError('couldnt find that match id', 'MATCH_NOT_FOUND');
    }

    const isParticipant =
      match.playerADiscordId === params.actorDiscordId ||
      match.playerBDiscordId === params.actorDiscordId;
    if (!isParticipant) {
      throw new AuthorizationError(
        'ur not in this match',
        'NOT_MATCH_PARTICIPANT',
      );
    }

    if (match.status !== 'IN_PROGRESS') {
      throw new ConflictError(
        `cant mutual-cancel a match that is ${match.status.toLowerCase()}`,
        'INVALID_MATCH_STATE',
      );
    }

    const res = await this.store.requestMutualCancelTx(
      match.id,
      params.actorDiscordId,
    );

    if (res.bothAgreed && res.match.threadId) {
      await this.scheduler.schedule({
        dedupeKey: buildThreadArchiveDedupeKey(res.match.id),
        guildId: params.guildId,
        jobType: 'MATCH_THREAD_ARCHIVE',
        runAt: new Date(Date.now() + 30_000),
        payload: { guildId: params.guildId, threadId: res.match.threadId },
      });
    }

    return res;
  }

  async submitResult(params: {
    guildId: string;
    matchCode: string;
    submitterDiscordId: string;
    scoreInput: string;
    winnerDiscordId?: string | null;
    videoUrl?: string | null;
    now?: Date;
  }): Promise<MatchResultSubmittedView> {
    const now = params.now ?? new Date();
    const policy = await this.loadGuildPolicy(params.guildId);
    const match = await this.store.findMatchByCode(
      params.guildId,
      params.matchCode,
    );

    if (!match || !match.playerBDiscordId) {
      throw new NotFoundError(
        'couldnt find an active match with that id',
        'MATCH_NOT_FOUND',
      );
    }

    const isPlayerA = match.playerADiscordId === params.submitterDiscordId;
    const isPlayerB = match.playerBDiscordId === params.submitterDiscordId;
    if (!isPlayerA && !isPlayerB) {
      throw new AuthorizationError(
        'ur not one of the players in this match',
        'NOT_MATCH_PARTICIPANT',
      );
    }

    if (match.status !== 'IN_PROGRESS') {
      throw new ConflictError(
        `this match is already ${match.status.toLowerCase().replaceAll('_', ' ')}`,
        'MATCH_NOT_IN_PROGRESS',
      );
    }

    const parsedScore = parseThreeRoundScoreString(params.scoreInput);
    const isDraw = parsedScore.pointsA === parsedScore.pointsB;

    let pointsA: number;
    let pointsB: number;
    let winnerDiscordId: string | null = null;

    if (isDraw) {
      if (params.winnerDiscordId) {
        throw new ValidationError('leave winner blank for a 1.5-1.5 draw');
      }
      pointsA = 1.5;
      pointsB = 1.5;
      winnerDiscordId = null;
    } else {
      if (!params.winnerDiscordId) {
        throw new ValidationError('pick who won the match (or use 1.5-1.5 for a draw)');
      }
      if (
        params.winnerDiscordId !== match.playerADiscordId &&
        params.winnerDiscordId !== match.playerBDiscordId
      ) {
        throw new ValidationError('winner has to be one of the 2 players in this match');
      }
      const high = Math.max(parsedScore.pointsA, parsedScore.pointsB);
      const low = Math.min(parsedScore.pointsA, parsedScore.pointsB);
      winnerDiscordId = params.winnerDiscordId;
      if (winnerDiscordId === match.playerADiscordId) {
        pointsA = high;
        pointsB = low;
      } else {
        pointsA = low;
        pointsB = high;
      }
    }

    let validatedProof: ValidatedVideoUrl | undefined;
    if (params.videoUrl && params.videoUrl.trim().length > 0) {
      validatedProof = validateAndNormalizeVideoUrl(
        params.videoUrl,
        policy.allowedVideoHosts,
      );
      if (this.integrityService) {
        await this.integrityService.assertUniqueVideoProof({
          guildId: params.guildId,
          matchId: match.id,
          matchCode: match.matchCode,
          submitterDiscordId: params.submitterDiscordId,
          normalizedUrl: validatedProof.normalizedUrl,
          rawUrl: validatedProof.rawUrl,
        });
      }
    }

    // Speed anomaly check (<90s) -> freeze as UNDER_REVIEW without issuing Elo or starting 30m timer
    if (this.integrityService) {
      const speedCheck = await this.integrityService.checkSpeedAnomaly({
        guildId: params.guildId,
        match,
        submitterDiscordId: params.submitterDiscordId,
        now,
      });

      if (speedCheck.isTooFast) {
        const frozen = await this.store.freezeMatchUnderReviewAtomically({
          matchId: match.id,
          guildId: params.guildId,
          submittedByDiscordId: params.submitterDiscordId,
          pointsA,
          pointsB,
          winnerDiscordId,
          requiresVideoAudit: true,
          submitterIsPlayerA: isPlayerA,
          videoProof: validatedProof,
          confirmDeadlineAt: now,
          now,
        });

        if (!frozen.frozen) {
          throw new ConflictError(
            'results were already submitted for this match',
            'MATCH_ALREADY_SUBMITTED',
          );
        }

        await this.scheduler.cancel(buildConfirmTimeoutDedupeKey(match.id));

        const [playerA, playerB, ranks] = await Promise.all([
          this.getPlayerCardStats(params.guildId, match.playerADiscordId, now),
          this.getPlayerCardStats(params.guildId, match.playerBDiscordId, now),
          this.eloService.getRankDefinitions(params.guildId),
        ]);

        const eloPreview = calculateAaclMatchElo(
          {
            elo: playerA.profile.elo,
            rankedMatchesPlayed: playerA.profile.rankedMatchesPlayed,
          },
          {
            elo: playerB.profile.elo,
            rankedMatchesPlayed: playerB.profile.rankedMatchesPlayed,
          },
          pointsA,
          pointsB,
          match.priorMatches24h,
        );

        const opponentDiscordId = isPlayerA
          ? match.playerBDiscordId
          : match.playerADiscordId;

        return {
          match: frozen.match,
          playerA,
          playerB,
          previewDeltaA: eloPreview.deltaA,
          previewDeltaB: eloPreview.deltaB,
          previewEloAfterA: eloPreview.eloAfterA,
          previewEloAfterB: eloPreview.eloAfterB,
          previewRankAfterA: resolveRankForElo(eloPreview.eloAfterA, ranks),
          previewRankAfterB: resolveRankForElo(eloPreview.eloAfterB, ranks),
          opponentDiscordId,
          confirmDeadlineAt: null,
          frozenUnderReview: true,
          speedDurationSeconds: speedCheck.durationSeconds,
        };
      }
    }

    // Random mod audit hook or requireVideoOnEveryMatch toggle
    const requiresVideoAudit =
      policy.requireVideoOnEveryMatch ||
      (policy.randomAuditPercent > 0 &&
        this.randomRoll() * 100 < policy.randomAuditPercent);

    const confirmDeadlineAt = new Date(
      now.getTime() + policy.confirmTimeoutMinutes * 60_000,
    );

    const submitted = await this.store.submitResultAtomically({
      matchId: match.id,
      guildId: params.guildId,
      submittedByDiscordId: params.submitterDiscordId,
      pointsA,
      pointsB,
      winnerDiscordId,
      requiresVideoAudit,
      submitterIsPlayerA: isPlayerA,
      videoProof: validatedProof,
      confirmDeadlineAt,
      now,
    });

    if (!submitted.submitted) {
      throw new ConflictError(
        'results were already submitted for this match',
        'MATCH_ALREADY_SUBMITTED',
      );
    }

    // Enqueue persistent restart-safe 30-min confirmation timeout job
    await this.scheduler.schedule({
      dedupeKey: buildConfirmTimeoutDedupeKey(match.id),
      guildId: params.guildId,
      jobType: 'MATCH_CONFIRM_TIMEOUT',
      runAt: confirmDeadlineAt,
      payload: {
        guildId: params.guildId,
        matchId: match.id,
        matchCode: match.matchCode,
      },
    });

    const [playerA, playerB, ranks] = await Promise.all([
      this.getPlayerCardStats(params.guildId, match.playerADiscordId, now),
      this.getPlayerCardStats(params.guildId, match.playerBDiscordId, now),
      this.eloService.getRankDefinitions(params.guildId),
    ]);

    const eloPreview = calculateAaclMatchElo(
      {
        elo: playerA.profile.elo,
        rankedMatchesPlayed: playerA.profile.rankedMatchesPlayed,
      },
      {
        elo: playerB.profile.elo,
        rankedMatchesPlayed: playerB.profile.rankedMatchesPlayed,
      },
      pointsA,
      pointsB,
      match.priorMatches24h,
    );

    const opponentDiscordId = isPlayerA
      ? match.playerBDiscordId
      : match.playerADiscordId;

    return {
      match: submitted.match,
      playerA,
      playerB,
      previewDeltaA: eloPreview.deltaA,
      previewDeltaB: eloPreview.deltaB,
      previewEloAfterA: eloPreview.eloAfterA,
      previewEloAfterB: eloPreview.eloAfterB,
      previewRankAfterA: resolveRankForElo(eloPreview.eloAfterA, ranks),
      previewRankAfterB: resolveRankForElo(eloPreview.eloAfterB, ranks),
      opponentDiscordId,
      confirmDeadlineAt,
      frozenUnderReview: false,
    };
  }

  async confirmResult(params: {
    guildId: string;
    matchCode: string;
    confirmerDiscordId: string;
    videoUrl?: string | null;
    now?: Date;
  }): Promise<MatchConfirmedView> {
    const now = params.now ?? new Date();
    const policy = await this.loadGuildPolicy(params.guildId);
    const match = await this.store.findMatchByCode(
      params.guildId,
      params.matchCode,
    );

    if (!match || !match.playerBDiscordId) {
      throw new NotFoundError('couldnt find that match id', 'MATCH_NOT_FOUND');
    }

    const isPlayerA = match.playerADiscordId === params.confirmerDiscordId;
    const isPlayerB = match.playerBDiscordId === params.confirmerDiscordId;
    if (!isPlayerA && !isPlayerB) {
      throw new AuthorizationError(
        'ur not in this match',
        'NOT_MATCH_PARTICIPANT',
      );
    }

    if (match.submittedByDiscordId === params.confirmerDiscordId) {
      throw new AuthorizationError(
        'u cant confirm ur own result, wait for ur opponent',
        'SELF_CONFIRM_FORBIDDEN',
      );
    }

    if (match.status !== 'PENDING_CONFIRMATION') {
      throw new ConflictError(
        `this match cant be confirmed (status: ${match.status.toLowerCase().replaceAll('_', ' ')})`,
        'INVALID_MATCH_STATE',
      );
    }

    let currentMatch = match;
    if (params.videoUrl && params.videoUrl.trim().length > 0) {
      const validated = validateAndNormalizeVideoUrl(
        params.videoUrl,
        policy.allowedVideoHosts,
      );
      if (this.integrityService) {
        await this.integrityService.assertUniqueVideoProof({
          guildId: params.guildId,
          matchId: match.id,
          matchCode: match.matchCode,
          submitterDiscordId: params.confirmerDiscordId,
          normalizedUrl: validated.normalizedUrl,
          rawUrl: validated.rawUrl,
        });
      }
      currentMatch = await this.store.saveAdditionalProof({
        matchId: match.id,
        guildId: params.guildId,
        discordId: params.confirmerDiscordId,
        isPlayerA,
        videoUrl: validated.rawUrl,
        videoUrlNormalized: validated.normalizedUrl,
        host: validated.host,
      });
    }

    if (currentMatch.requiresVideoAudit) {
      if (!currentMatch.playerAVideoUrl || !currentMatch.playerBVideoUrl) {
        const missingWho = !currentMatch.playerAVideoUrl && !currentMatch.playerBVideoUrl
          ? 'both players'
          : !currentMatch.playerAVideoUrl
            ? `<@${currentMatch.playerADiscordId}>`
            : `<@${currentMatch.playerBDiscordId}>`;
        throw new ValidationError(
          `this match got picked for a video check, ${missingWho} need to submit a medal/yt link first`,
        );
      }
    }

    // Atomic state claim prevents double-clicks from double-applying Elo
    const claimed = await this.store.claimConfirmTransition(
      match.id,
      params.confirmerDiscordId,
      now,
    );
    if (!claimed.claimed) {
      throw new ConflictError(
        'this match was already confirmed',
        'ALREADY_CONFIRMED',
      );
    }

    // Cancel pending 30-min timeout job
    await this.scheduler.cancel(buildConfirmTimeoutDedupeKey(match.id));

    const eloOutcome = await this.eloService.applyRankedMatchOutcome({
      guildId: params.guildId,
      matchId: match.id,
      matchCode: match.matchCode,
      playerADiscordId: match.playerADiscordId,
      playerBDiscordId: match.playerBDiscordId,
      pointsA: claimed.match.pointsA ?? 0,
      pointsB: claimed.match.pointsB ?? 0,
      priorMatches24h: match.priorMatches24h,
      now,
    });

    const finalizedMatch = await this.store.updateMatchFinalElo(match.id, {
      playerAEloAfter: eloOutcome.eloAfterA,
      playerBEloAfter: eloOutcome.eloAfterB,
      playerAEloDelta: eloOutcome.deltaA,
      playerBEloDelta: eloOutcome.deltaB,
    });

    if (finalizedMatch.threadId) {
      await this.scheduler.schedule({
        dedupeKey: buildThreadArchiveDedupeKey(match.id),
        guildId: params.guildId,
        jobType: 'MATCH_THREAD_ARCHIVE',
        runAt: new Date(now.getTime() + 60_000),
        payload: {
          guildId: params.guildId,
          threadId: finalizedMatch.threadId,
        },
      });
    }

    const [playerA, playerB, allRanks] = await Promise.all([
      this.getPlayerCardStats(params.guildId, match.playerADiscordId, now),
      this.getPlayerCardStats(params.guildId, match.playerBDiscordId, now),
      this.eloService.getRankDefinitions(params.guildId),
    ]);

    let integrityReport: CompletedMatchIntegrityReport | undefined;
    if (this.integrityService) {
      integrityReport = await this.integrityService.evaluateCompletedMatch({
        guildId: params.guildId,
        match: finalizedMatch,
        playerARank: playerA.rank,
        playerBRank: playerB.rank,
        allRanks,
        now,
      });
    }

    return {
      match: finalizedMatch,
      playerA,
      playerB,
      eloOutcome,
      integrityReport,
    };
  }

  async reportMatch(params: {
    guildId: string;
    matchCode: string;
    reporterDiscordId: string;
    reason?: string;
    now?: Date;
  }): Promise<{ match: Match; ticket: Ticket }> {
    const now = params.now ?? new Date();
    const match = await this.store.findMatchByCode(
      params.guildId,
      params.matchCode,
    );
    if (!match) {
      throw new NotFoundError('couldnt find that match id', 'MATCH_NOT_FOUND');
    }

    const isParticipant =
      match.playerADiscordId === params.reporterDiscordId ||
      match.playerBDiscordId === params.reporterDiscordId;
    if (!isParticipant) {
      throw new AuthorizationError(
        'ur not in this match',
        'NOT_MATCH_PARTICIPANT',
      );
    }

    if (
      match.status !== 'IN_PROGRESS' &&
      match.status !== 'PENDING_CONFIRMATION'
    ) {
      throw new ConflictError(
        `cant report a match that is already ${match.status.toLowerCase()}`,
        'INVALID_MATCH_STATE',
      );
    }

    // Immediately pause/cancel 30-min auto-penalty timer BEFORE freezing
    await this.scheduler.cancel(buildConfirmTimeoutDedupeKey(match.id));

    const againstDiscordId =
      match.playerADiscordId === params.reporterDiscordId
        ? match.playerBDiscordId
        : match.playerADiscordId;

    return this.store.freezeMatchAsDisputedTx({
      matchId: match.id,
      guildId: params.guildId,
      reporterDiscordId: params.reporterDiscordId,
      againstDiscordId,
      reason:
        params.reason?.trim() ||
        `Match ${match.matchCode} reported/disputed by player`,
      now,
    });
  }

  async processConfirmTimeout(
    matchId: string,
    now = new Date(),
  ): Promise<MatchForfeitedView | null> {
    const match = await this.store.findMatchById(matchId);
    if (
      !match ||
      !match.playerBDiscordId ||
      match.status !== 'PENDING_CONFIRMATION' ||
      match.confirmTimerPaused
    ) {
      return null;
    }

    // Offender is whoever did NOT submit (the opponent who failed to confirm within 30 min)
    const submitter = match.submittedByDiscordId;
    if (!submitter) return null;

    const offenderDiscordId =
      submitter === match.playerADiscordId
        ? match.playerBDiscordId
        : match.playerADiscordId;

    const view = await this.executeForfeit({
      match,
      offenderDiscordId,
      resultSource: 'CONFIRM_TIMEOUT_FORFEIT',
      queueBanReason: `Failed to confirm match ${match.matchCode} within timeout`,
      now,
    });

    if (view && this.hooks.onConfirmTimeoutForfeited) {
      await this.hooks.onConfirmTimeoutForfeited(view).catch((err) => {
        this.logger.warn(
          { err, matchId: match.id },
          'Failed to dispatch confirm-timeout notification hook',
        );
      });
    }

    return view;
  }

  private async executeForfeit(params: {
    match: Match;
    offenderDiscordId: string;
    resultSource: 'CONFIRM_TIMEOUT_FORFEIT' | 'DISCONNECT_FORFEIT';
    queueBanReason: string;
    now: Date;
  }): Promise<MatchForfeitedView | null> {
    const { match, offenderDiscordId, resultSource, queueBanReason, now } = params;
    if (!match.playerBDiscordId) return null;

    const policy = await this.loadGuildPolicy(match.guildId);
    const offenderIsA = offenderDiscordId === match.playerADiscordId;
    const winnerDiscordId = offenderIsA
      ? match.playerBDiscordId
      : match.playerADiscordId;

    const pointsA = offenderIsA ? 0 : 3;
    const pointsB = offenderIsA ? 3 : 0;

    const claim = await this.store.claimForfeitAndBanTx({
      matchId: match.id,
      guildId: match.guildId,
      offenderDiscordId,
      winnerDiscordId,
      pointsA,
      pointsB,
      resultSource,
      queueBanMinutes: policy.leaverQueueBanMinutes,
      queueBanReason,
      now,
    });

    if (!claim.claimed) {
      return null;
    }

    await this.scheduler.cancel(buildConfirmTimeoutDedupeKey(match.id));

    const eloOutcome = await this.eloService.applyRankedMatchOutcome({
      guildId: match.guildId,
      matchId: match.id,
      matchCode: match.matchCode,
      playerADiscordId: match.playerADiscordId,
      playerBDiscordId: match.playerBDiscordId,
      pointsA,
      pointsB,
      priorMatches24h: match.priorMatches24h,
      forfeitOffenderDiscordId: offenderDiscordId,
      note: queueBanReason,
      now,
    });

    const finalizedMatch = await this.store.updateMatchFinalElo(match.id, {
      playerAEloAfter: eloOutcome.eloAfterA,
      playerBEloAfter: eloOutcome.eloAfterB,
      playerAEloDelta: eloOutcome.deltaA,
      playerBEloDelta: eloOutcome.deltaB,
    });

    if (finalizedMatch.threadId) {
      await this.scheduler.schedule({
        dedupeKey: buildThreadArchiveDedupeKey(match.id),
        guildId: match.guildId,
        jobType: 'MATCH_THREAD_ARCHIVE',
        runAt: new Date(now.getTime() + 60_000),
        payload: {
          guildId: match.guildId,
          threadId: finalizedMatch.threadId,
        },
      });
    }

    return {
      match: finalizedMatch,
      offenderDiscordId,
      winnerDiscordId,
      queueBan: claim.queueBan,
      eloOutcome,
    };
  }

  async claimDisconnectRedo(params: {
    guildId: string;
    matchCode: string;
    claimedByDiscordId: string;
    roundNumber: number;
    videoUrl: string;
    now?: Date;
  }): Promise<DisconnectRedoOutcome> {
    const now = params.now ?? new Date();
    const policy = await this.loadGuildPolicy(params.guildId);

    if (
      !Number.isInteger(params.roundNumber) ||
      params.roundNumber < 1 ||
      params.roundNumber > 3
    ) {
      throw new ValidationError('round has to be 1, 2, or 3');
    }

    const match = await this.store.findMatchByCode(
      params.guildId,
      params.matchCode,
    );
    if (!match || !match.playerBDiscordId) {
      throw new NotFoundError('couldnt find that match id', 'MATCH_NOT_FOUND');
    }

    const isPlayerA = match.playerADiscordId === params.claimedByDiscordId;
    const isPlayerB = match.playerBDiscordId === params.claimedByDiscordId;
    if (!isPlayerA && !isPlayerB) {
      throw new AuthorizationError(
        'ur not in this match',
        'NOT_MATCH_PARTICIPANT',
      );
    }

    if (match.status !== 'IN_PROGRESS') {
      throw new ConflictError(
        `cant claim a disconnect redo when match is ${match.status.toLowerCase()}`,
        'INVALID_MATCH_STATE',
      );
    }

    const validated = validateAndNormalizeVideoUrl(
      params.videoUrl,
      policy.allowedVideoHosts,
    );

    if (this.integrityService) {
      await this.integrityService.assertUniqueVideoProof({
        guildId: params.guildId,
        matchId: match.id,
        matchCode: match.matchCode,
        submitterDiscordId: params.claimedByDiscordId,
        normalizedUrl: validated.normalizedUrl,
        rawUrl: validated.rawUrl,
      });
    }

    const recorded = await this.store.recordDisconnectRedoTx({
      matchId: match.id,
      guildId: params.guildId,
      claimedByDiscordId: params.claimedByDiscordId,
      isPlayerA,
      roundNumber: params.roundNumber,
      videoUrl: validated.rawUrl,
      videoUrlNormalized: validated.normalizedUrl,
    });

    if (recorded.triggeredForfeit) {
      const forfeit = await this.executeForfeit({
        match: recorded.match,
        offenderDiscordId: params.claimedByDiscordId,
        resultSource: 'DISCONNECT_FORFEIT',
        queueBanReason: `2nd disconnect in match ${match.matchCode} (auto forfeit)`,
        now,
      });

      return {
        match: forfeit?.match ?? recorded.match,
        roundNumber: params.roundNumber,
        redoCount: recorded.redoCount,
        videoUrl: validated.rawUrl,
        triggeredForfeit: true,
        forfeit: forfeit ?? undefined,
      };
    }

    return {
      match: recorded.match,
      roundNumber: params.roundNumber,
      redoCount: recorded.redoCount,
      videoUrl: validated.rawUrl,
      triggeredForfeit: false,
    };
  }
}
