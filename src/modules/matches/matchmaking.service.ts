import type {
  Match,
  MatchMode,
  PlayerProfile,
  QueueBan,
  RoundOutcome,
  Ticket,
} from '@prisma/client';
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

export const REPORT_DISPUTE_WINDOW_HOURS = 72;
export const REPORT_DISPUTE_WINDOW_MS = REPORT_DISPUTE_WINDOW_HOURS * 60 * 60 * 1000;

export interface MatchGuildPolicy {
  guildId: string;
  currentSeasonNumber: number;
  searchChannelId: string | null;
  resultsChannelId: string | null;
  clipsChannelId?: string | null;
  requireModClipApproval?: boolean;
  founderIds?: readonly string[];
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

export interface RoundTrackerActionResult {
  match: Match;
  activeRound: 1 | 2 | 3 | null;
  allRoundsLocked: boolean;
  lockedImmediately: boolean;
  needsOpponentConfirm: boolean;
  scoreA: number;
  scoreB: number;
}

export interface RoundClipFinalizedResult {
  frozenUnderReview: boolean;
  match: Match;
  speedDurationSeconds?: number | null;
  pendingConfirmation?: MatchResultSubmittedView;
  confirmed?: MatchConfirmedView;
}

export function computeRoundScores(match: Pick<Match, 'round1Result' | 'round2Result' | 'round3Result'>): {
  scoreA: number;
  scoreB: number;
  activeRound: 1 | 2 | 3 | null;
  allRoundsLocked: boolean;
} {
  let scoreA = 0;
  let scoreB = 0;
  const rounds = [match.round1Result, match.round2Result, match.round3Result];
  for (const r of rounds) {
    if (r === 'A') scoreA += 1;
    else if (r === 'B') scoreB += 1;
    else if (r === 'DRAW') {
      scoreA += 0.5;
      scoreB += 0.5;
    }
  }
  const activeRound: 1 | 2 | 3 | null =
    match.round1Result === null
      ? 1
      : match.round2Result === null
        ? 2
        : match.round3Result === null
          ? 3
          : null;
  return {
    scoreA,
    scoreB,
    activeRound,
    allRoundsLocked: activeRound === null,
  };
}

export interface MatchNotificationHooks {
  onConfirmTimeoutForfeited?: (view: MatchForfeitedView) => Promise<void>;
  onConfirmTimeoutDisputed?: (view: {
    match: Match;
    ticket: Ticket;
    unresponsiveDiscordId: string;
  }) => Promise<void>;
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

    this.scheduler.registerHandler('STALE_MATCH_SWEEP', async () => {
      await this.sweepStaleMatches();
    });
  }

  async sweepStaleMatches(now = new Date()): Promise<number> {
    if (!this.store.expireStaleMatches) return 0;
    const openBefore = new Date(now.getTime() - 2 * 60 * 60 * 1000); // 2h stale OPEN
    const inProgressBefore = new Date(now.getTime() - 6 * 60 * 60 * 1000); // 6h stale IN_PROGRESS
    const expired = await this.store.expireStaleMatches({
      openBefore,
      inProgressBefore,
      now,
    });
    for (const m of expired) {
      if (m.threadId && this.hooks.onMatchArchiveRequested) {
        await this.hooks
          .onMatchArchiveRequested(m.guildId, m.threadId)
          .catch(() => undefined);
      }
    }
    if (expired.length > 0) {
      this.logger.info(
        { count: expired.length },
        'Auto-expired stale OPEN / IN_PROGRESS matches',
      );
    }
    return expired.length;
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
      .map((a) => ({
        name: `${a.name} [${a.tier}]`.slice(0, 100),
        value: a.code.slice(0, 100),
      }));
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
        name: `${m.matchCode} | ${m.abilityName} (${m.status.toLowerCase()})`.slice(0, 100),
        value: m.matchCode.slice(0, 100),
      }));
  }

  async getMatchPlayerCardStats(
    guildId: string,
    discordId: string,
    now = new Date(),
  ): Promise<PlayerMatchCardStats> {
    return this.getPlayerCardStats(guildId, discordId, now);
  }

  private isStaffMember(
    policy: MatchGuildPolicy,
    discordId: string,
    actorRoleIds?: readonly string[],
  ): boolean {
    if (policy.founderIds?.includes(discordId)) {
      return true;
    }
    if (actorRoleIds && actorRoleIds.length > 0) {
      return actorRoleIds.some((roleId) => policy.moderatorRoleIds.includes(roleId));
    }
    return false;
  }

  private isMatchReportable(match: Match, completedSince: Date): boolean {
    const status = match.status as string;
    if (
      status === 'IN_PROGRESS' ||
      status === 'PENDING_CONFIRMATION' ||
      status === 'UNDER_REVIEW'
    ) {
      return true;
    }
    if (status === 'COMPLETED' && match.completedAt && match.completedAt >= completedSince) {
      return true;
    }
    return false;
  }

  async autocompleteReportableMatches(
    guildId: string,
    discordId: string,
    query: string,
    actorRoleIds?: readonly string[],
    now = new Date(),
  ): Promise<Array<{ name: string; value: string }>> {
    const policy = await this.loadGuildPolicy(guildId);
    const isStaff = this.isStaffMember(policy, discordId, actorRoleIds);
    const completedSince = new Date(now.getTime() - REPORT_DISPUTE_WINDOW_MS);

    const candidates = this.store.listReportableMatches
      ? await this.store.listReportableMatches({
          guildId,
          discordId,
          isStaff,
          completedSince,
          limit: 25,
        })
      : await this.store.listActiveMatchesForPlayer(guildId, discordId);

    const q = query.trim().toLowerCase();
    return candidates
      .filter((m) => {
        if (!this.isMatchReportable(m, completedSince)) return false;
        if (
          !isStaff &&
          m.playerADiscordId !== discordId &&
          m.playerBDiscordId !== discordId
        ) {
          return false;
        }
        if (q.length === 0) return true;
        return (
          m.matchCode.toLowerCase().includes(q) ||
          m.abilityName.toLowerCase().includes(q)
        );
      })
      .slice(0, 25)
      .map((m) => ({
        name: `${m.matchCode} | ${m.abilityName} (${m.status.toLowerCase().replaceAll('_', ' ')})`.slice(0, 100),
        value: m.matchCode.slice(0, 100),
      }));
  }

  async createMatchRequest(params: {
    guildId: string;
    creatorDiscordId: string;
    abilityInput: string;
    matchMode?: MatchMode | string;
    opponentAbilityInput?: string;
    channelId?: string;
    now?: Date;
  }): Promise<MatchCreatedResult> {
    const now = params.now ?? new Date();
    const policy = await this.loadGuildPolicy(params.guildId);

    if (
      params.channelId &&
      policy.searchChannelId &&
      params.channelId !== policy.searchChannelId
    ) {
      throw new AuthorizationError(
        `Open 1v1 lobbies can only be created in <#${policy.searchChannelId}>. (Or use /1v1 @player to challenge someone directly.)`,
        'WRONG_CHANNEL',
      );
    }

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
      const oppAbility = await this.store.findAbilityByInput(
        params.guildId,
        rawOpp,
      );
      if (!oppAbility) {
        throw new ValidationError(`unknown opponent ability "${rawOpp}"`);
      }
      if (oppAbility.code.toLowerCase() !== ability.code.toLowerCase()) {
        // Asymmetric matchup: auto-adjust mode if tiers differ
        if (oppAbility.tier !== ability.tier) {
          resolvedMode = 'P2W_VS_F2P';
        }
        opponentAbilityCode = oppAbility.code;
        opponentAbilityName = oppAbility.name;
      } else {
        // Same ability passed for both sides -> clean mirror match
        opponentAbilityCode = null;
        opponentAbilityName = null;
      }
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

  async rollbackJoinedMatch(matchId: string): Promise<Match | null> {
    if (!this.store.rollbackJoinedMatchToOpen) return null;
    return this.store.rollbackJoinedMatchToOpen(matchId);
  }

  async findMatchByCode(guildId: string, matchCode: string): Promise<Match | null> {
    return this.store.findMatchByCode(guildId, matchCode);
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

    // Strict self-join block checked BEFORE status/filled check so creators never see "someone already joined"
    if (
      match.playerADiscordId === params.joinerDiscordId ||
      match.creatorDiscordId === params.joinerDiscordId
    ) {
      throw new ValidationError('You cannot join your own match.');
    }

    if (match.status !== 'OPEN' || match.playerBDiscordId !== null) {
      throw new ConflictError(
        'someone already joined this match',
        'MATCH_ALREADY_FILLED',
      );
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

    const isSelfJoinedZombie =
      match.status === 'IN_PROGRESS' &&
      match.playerADiscordId === match.playerBDiscordId;
    const isThreadlessZombie =
      match.status === 'IN_PROGRESS' && !match.threadId;

    if (match.status !== 'OPEN' && !isSelfJoinedZombie && !isThreadlessZombie) {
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
      throw new ValidationError(
        'Draws are disabled in AAL. Replay double-KO rounds until a player wins.',
      );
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
    } else if (
      policy.requireVideoOnEveryMatch &&
      !match.playerAVideoUrl &&
      !match.playerBVideoUrl
    ) {
      throw new ValidationError(
        'video clip is required on every ranked 1v1 match (paste a youtube or medal.tv link)',
      );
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
        'You submitted this result — only your opponent can confirm it.',
        'SELF_CONFIRM_FORBIDDEN',
      );
    }

    const expectedResultConfirmer =
      match.submittedByDiscordId === match.playerADiscordId
        ? match.playerBDiscordId
        : match.playerADiscordId;
    if (params.confirmerDiscordId !== expectedResultConfirmer) {
      throw new AuthorizationError(
        'Only your opponent can confirm this match result.',
        'NOT_EXPECTED_CONFIRMER',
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

    if (policy.requireVideoOnEveryMatch) {
      if (!currentMatch.playerAVideoUrl && !currentMatch.playerBVideoUrl) {
        throw new ValidationError(
          'at least one youtube or medal.tv clip link is required before finalizing this match',
        );
      }
    } else if (currentMatch.requiresVideoAudit) {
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

    // Atomic single-transaction state claim + ELO update when Prisma atomic store is available
    // P0.2: When requireModClipApproval is enabled, hold ELO until a Moderator clicks Verify Clip in #1v1-clips.
    let finalizedMatch: Match;
    let eloOutcome: ApplyRankedMatchOutcomeResult;

    if (policy.requireModClipApproval) {
      if (this.store.holdForModClipApproval) {
        finalizedMatch = await this.store.holdForModClipApproval(
          match.id,
          params.confirmerDiscordId,
          now,
        );
      } else {
        const held = await this.store.claimConfirmTransition(
          match.id,
          params.confirmerDiscordId,
          now,
        );
        if (!held.claimed) {
          throw new ConflictError(
            'this match was already confirmed',
            'ALREADY_CONFIRMED',
          );
        }
        finalizedMatch = held.match;
      }
      await this.scheduler.cancel(buildConfirmTimeoutDedupeKey(match.id));
      const [pA, pB] = await Promise.all([
        this.getPlayerCardStats(params.guildId, match.playerADiscordId, now),
        this.getPlayerCardStats(params.guildId, match.playerBDiscordId, now),
      ]);
      eloOutcome = {
        alreadyApplied: false,
        matchId: match.id,
        matchCode: match.matchCode,
        playerADiscordId: match.playerADiscordId,
        playerBDiscordId: match.playerBDiscordId,
        eloBeforeA: pA.profile.elo,
        eloAfterA: pA.profile.elo,
        deltaA: 0,
        burnedPenaltyA: 0,
        eloBeforeB: pB.profile.elo,
        eloAfterB: pB.profile.elo,
        deltaB: 0,
        burnedPenaltyB: 0,
      };
      return {
        match: finalizedMatch,
        playerA: pA,
        playerB: pB,
        eloOutcome,
      };
    }

    if (this.eloService.supportsAtomicMatchClaim()) {
      const atomicRes = await this.eloService.applyMatchOutcomeWithAtomicClaim({
        input: {
          guildId: params.guildId,
          matchId: match.id,
          matchCode: match.matchCode,
          playerADiscordId: match.playerADiscordId,
          playerBDiscordId: match.playerBDiscordId,
          pointsA: currentMatch.pointsA ?? 0,
          pointsB: currentMatch.pointsB ?? 0,
          priorMatches24h: match.priorMatches24h,
          now,
        },
        expectedStatuses: ['PENDING_CONFIRMATION'],
        nextStatus: 'COMPLETED',
        matchUpdate: {
          confirmedByDiscordId: params.confirmerDiscordId,
          pointsA: currentMatch.pointsA ?? 0,
          pointsB: currentMatch.pointsB ?? 0,
          winnerDiscordId: currentMatch.winnerDiscordId,
          resultSource: 'PLAYER_CONFIRMED',
          confirmTimerPaused: false,
          completedAt: now,
        },
      });
      if (!atomicRes.claimed) {
        throw new ConflictError(
          'this match was already confirmed',
          'ALREADY_CONFIRMED',
        );
      }
      finalizedMatch = atomicRes.match;
      eloOutcome = atomicRes.eloOutcome;
      await this.scheduler.cancel(buildConfirmTimeoutDedupeKey(match.id));
    } else {
      // Fallback for in-memory test stores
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

      await this.scheduler.cancel(buildConfirmTimeoutDedupeKey(match.id));

      eloOutcome = await this.eloService.applyRankedMatchOutcome({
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

      finalizedMatch = await this.store.updateMatchFinalElo(match.id, {
        playerAEloAfter: eloOutcome.eloAfterA,
        playerBEloAfter: eloOutcome.eloAfterB,
        playerAEloDelta: eloOutcome.deltaA,
        playerBEloDelta: eloOutcome.deltaB,
      });
    }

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
    reporterRoleIds?: readonly string[];
    reason?: string;
    now?: Date;
  }): Promise<{ match: Match; ticket: Ticket }> {
    const now = params.now ?? new Date();
    const policy = await this.loadGuildPolicy(params.guildId);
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
    const isStaff = this.isStaffMember(
      policy,
      params.reporterDiscordId,
      params.reporterRoleIds,
    );
    if (!isParticipant && !isStaff) {
      throw new AuthorizationError(
        'ur not in this match',
        'NOT_MATCH_PARTICIPANT',
      );
    }

    const status = match.status as string;
    if (status === 'OPEN') {
      throw new ConflictError(
        "This 1v1 lobby hasn't started yet (waiting for an opponent). Use Leave Match or cancel it instead of reporting.",
        'INVALID_MATCH_STATE',
      );
    }
    if (status === 'CANCELLED' || status === 'VOID') {
      throw new ConflictError(
        'This match was already cancelled/voided and cannot be reported.',
        'INVALID_MATCH_STATE',
      );
    }
    if (status === 'DISPUTED') {
      throw new ConflictError(
        'This match is already under dispute. Follow up inside its active dispute ticket.',
        'INVALID_MATCH_STATE',
      );
    }

    const completedSince = new Date(now.getTime() - REPORT_DISPUTE_WINDOW_MS);
    if (status === 'COMPLETED') {
      if (!match.completedAt || match.completedAt < completedSince) {
        throw new ConflictError(
          `This match completed more than ${REPORT_DISPUTE_WINDOW_HOURS} hours ago and can no longer be reported.`,
          'DISPUTE_WINDOW_EXPIRED',
        );
      }
    } else if (
      status !== 'IN_PROGRESS' &&
      status !== 'PENDING_CONFIRMATION' &&
      status !== 'UNDER_REVIEW'
    ) {
      throw new ConflictError(
        `This match cannot be reported in its current state (${match.status}).`,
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
  ): Promise<{ match: Match; ticket: Ticket; unresponsiveDiscordId: string } | null> {
    const match = await this.store.findMatchById(matchId);
    if (
      !match ||
      !match.playerBDiscordId ||
      match.status !== 'PENDING_CONFIRMATION' ||
      match.confirmTimerPaused
    ) {
      return null;
    }

    const submitter = match.submittedByDiscordId;
    if (!submitter) return null;

    const unresponsiveDiscordId =
      submitter === match.playerADiscordId
        ? match.playerBDiscordId
        : match.playerADiscordId;

    // Anti-abuse protection: transition unilateral unconfirmed scores to DISPUTED for staff review
    // rather than auto-awarding 3-0 + -25 Elo burn + 2h queue ban on an unverified score.
    await this.scheduler.cancel(buildConfirmTimeoutDedupeKey(match.id));

    const disputed = await this.store.freezeMatchAsDisputedTx({
      matchId: match.id,
      guildId: match.guildId,
      reporterDiscordId: submitter,
      againstDiscordId: unresponsiveDiscordId,
      reason: `Confirmation timeout (30m) — <@${unresponsiveDiscordId}> did not confirm score for match ${match.matchCode}; held for staff review.`,
      now,
    });

    const view = {
      match: disputed.match,
      ticket: disputed.ticket,
      unresponsiveDiscordId,
    };

    if (this.hooks.onConfirmTimeoutDisputed) {
      await this.hooks.onConfirmTimeoutDisputed(view).catch((err) => {
        this.logger.warn(
          { err, matchId: match.id },
          'Failed to dispatch confirm-timeout dispute notification hook',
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

    let finalizedMatch: Match;
    let eloOutcome: ApplyRankedMatchOutcomeResult;
    if (this.eloService.supportsAtomicMatchClaim()) {
      const atomicRes = await this.eloService.applyMatchOutcomeWithAtomicClaim({
        input: {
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
        },
        expectedStatuses: ['FORFEITED'],
        nextStatus: 'FORFEITED',
        matchUpdate: {
          pointsA,
          pointsB,
          winnerDiscordId,
          resultSource,
          confirmTimerPaused: false,
          completedAt: now,
        },
      });
      if (!atomicRes.claimed) {
        return null;
      }
      finalizedMatch = atomicRes.match;
      eloOutcome = atomicRes.eloOutcome;
    } else {
      eloOutcome = await this.eloService.applyRankedMatchOutcome({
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

      finalizedMatch = await this.store.updateMatchFinalElo(match.id, {
        playerAEloAfter: eloOutcome.eloAfterA,
        playerBEloAfter: eloOutcome.eloAfterB,
        playerAEloDelta: eloOutcome.deltaA,
        playerBEloDelta: eloOutcome.deltaB,
      });
    }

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

    // Clear any unconfirmed pending claim on the disconnected round while preserving locked rounds
    let finalMatch = recorded.match;
    if (
      !recorded.triggeredForfeit &&
      this.store.updateRoundTrackerState &&
      match.pendingRoundNumber === params.roundNumber
    ) {
      finalMatch = await this.store.updateRoundTrackerState(match.id, {
        pendingRoundNumber: null,
        pendingRoundClaim: null,
        pendingRoundClaimedBy: null,
      });
    }

    return {
      match: finalMatch,
      roundNumber: params.roundNumber,
      redoCount: recorded.redoCount,
      videoUrl: validated.rawUrl,
      triggeredForfeit: false,
    };
  }

  async createMatchedPairFromQueue(params: {
    guildId: string;
    playerADiscordId: string;
    playerBDiscordId: string;
    matchMode: MatchMode;
    abilityCode: string;
    abilityName: string;
    opponentAbilityCode?: string | null;
    opponentAbilityName?: string | null;
    matchmakingNote?: string | null;
    now?: Date;
  }): Promise<MatchJoinedResult> {
    if (!this.store.createActiveMatchedPair) {
      throw new Error('MatchStore does not support createActiveMatchedPair');
    }
    const now = params.now ?? new Date();
    const policy = await this.loadGuildPolicy(params.guildId);
    const [playerA, playerB] = await Promise.all([
      this.getPlayerCardStats(params.guildId, params.playerADiscordId, now),
      this.getPlayerCardStats(params.guildId, params.playerBDiscordId, now),
    ]);

    const priorMatches24h = await this.eloService.getPriorMatches24h(
      params.guildId,
      params.playerADiscordId,
      params.playerBDiscordId,
      now,
    );
    const sameOpponentMultiplier = getSameOpponentMultiplier(priorMatches24h);

    const match = await this.store.createActiveMatchedPair({
      guildId: params.guildId,
      seasonNumber: policy.currentSeasonNumber,
      matchMode: params.matchMode,
      abilityCode: params.abilityCode,
      abilityName: params.abilityName,
      opponentAbilityCode: params.opponentAbilityCode ?? null,
      opponentAbilityName: params.opponentAbilityName ?? null,
      matchmakingNote: params.matchmakingNote ?? null,
      playerADiscordId: params.playerADiscordId,
      playerBDiscordId: params.playerBDiscordId,
      playerAEloBefore: playerA.profile.elo,
      playerBEloBefore: playerB.profile.elo,
      priorMatches24h,
      sameOpponentMultiplier,
      now,
    });

    const stakes = previewMatchStakes(
      {
        elo: playerA.profile.elo,
        rankedMatchesPlayed: playerA.profile.rankedMatchesPlayed,
      },
      {
        elo: playerB.profile.elo,
        rankedMatchesPlayed: playerB.profile.rankedMatchesPlayed,
      },
      priorMatches24h,
    );

    return { match, playerA, playerB, stakes };
  }

  async attachRoundTrackerMessage(
    matchId: string,
    messageId: string,
  ): Promise<Match | null> {
    if (!this.store.attachRoundTrackerMessage) return null;
    return this.store.attachRoundTrackerMessage(matchId, messageId);
  }

  async recordRoundClaim(params: {
    guildId: string;
    matchCode: string;
    actorDiscordId: string;
    roundNumber: 1 | 2 | 3;
    claimedOutcome: RoundOutcome;
  }): Promise<RoundTrackerActionResult> {
    if (!this.store.updateRoundTrackerState) {
      throw new Error('MatchStore does not support updateRoundTrackerState');
    }
    const match = await this.store.findMatchByCode(params.guildId, params.matchCode);
    if (!match || !match.playerBDiscordId) {
      throw new NotFoundError('couldnt find that active match', 'MATCH_NOT_FOUND');
    }
    if (match.status !== 'IN_PROGRESS') {
      throw new ConflictError(
        `match is already ${match.status.toLowerCase().replaceAll('_', ' ')}`,
        'INVALID_MATCH_STATE',
      );
    }

    const isA = match.playerADiscordId === params.actorDiscordId;
    const isB = match.playerBDiscordId === params.actorDiscordId;
    if (!isA && !isB) {
      throw new AuthorizationError('ur not in this match', 'NOT_MATCH_PARTICIPANT');
    }

    const state = computeRoundScores(match);
    if (state.allRoundsLocked) {
      throw new ConflictError(
        'all 3 rounds are locked, submit ur video clip to finalize',
        'ALL_ROUNDS_LOCKED',
      );
    }
    if (state.activeRound !== params.roundNumber) {
      throw new ValidationError(`u need to score round ${state.activeRound} first`);
    }

    if (
      match.pendingRoundNumber === params.roundNumber &&
      match.pendingRoundClaim &&
      match.pendingRoundClaimedBy
    ) {
      throw new ConflictError(
        `Round ${params.roundNumber} already has a pending claim — confirm or click ❌ Cancel / Disagree first.`,
        'ROUND_CLAIM_ALREADY_PENDING',
      );
    }

    // Symmetric 2-step confirmation: EVERY round claim enters pending so a single misclick
    // can never permanently lock a round. Either player can cancel before opponent confirms.
    const updated = await this.store.updateRoundTrackerState(match.id, {
      pendingRoundNumber: params.roundNumber,
      pendingRoundClaim: params.claimedOutcome,
      pendingRoundClaimedBy: params.actorDiscordId,
    });

    const next = computeRoundScores(updated);
    return {
      match: updated,
      activeRound: next.activeRound,
      allRoundsLocked: next.allRoundsLocked,
      lockedImmediately: false,
      needsOpponentConfirm: true,
      scoreA: next.scoreA,
      scoreB: next.scoreB,
    };
  }

  async confirmPendingRound(params: {
    guildId: string;
    matchCode: string;
    actorDiscordId: string;
    roundNumber: 1 | 2 | 3;
  }): Promise<RoundTrackerActionResult> {
    if (!this.store.updateRoundTrackerState) {
      throw new Error('MatchStore does not support updateRoundTrackerState');
    }
    const match = await this.store.findMatchByCode(params.guildId, params.matchCode);
    if (!match || !match.playerBDiscordId) {
      throw new NotFoundError('couldnt find that active match', 'MATCH_NOT_FOUND');
    }
    if (match.status !== 'IN_PROGRESS') {
      throw new ConflictError(
        `match is already ${match.status.toLowerCase().replaceAll('_', ' ')}`,
        'INVALID_MATCH_STATE',
      );
    }

    const isParticipant =
      match.playerADiscordId === params.actorDiscordId ||
      match.playerBDiscordId === params.actorDiscordId;
    if (!isParticipant) {
      throw new AuthorizationError('ur not in this match', 'NOT_MATCH_PARTICIPANT');
    }

    if (
      match.pendingRoundNumber !== params.roundNumber ||
      !match.pendingRoundClaim ||
      !match.pendingRoundClaimedBy
    ) {
      throw new ConflictError(
        `round ${params.roundNumber} has no pending claim to confirm`,
        'NO_PENDING_ROUND',
      );
    }

    // Strictly enforce Discord ID match — ZERO bypass for Moderator, Referee, Founder, or Server Owner.
    if (match.pendingRoundClaimedBy === params.actorDiscordId) {
      throw new AuthorizationError(
        'You claimed this round — only your opponent can confirm it. Click ❌ Cancel / Disagree if you misclicked.',
        'SELF_CONFIRM_FORBIDDEN',
      );
    }

    const expectedConfirmerDiscordId =
      match.pendingRoundClaimedBy === match.playerADiscordId
        ? match.playerBDiscordId
        : match.playerADiscordId;
    if (params.actorDiscordId !== expectedConfirmerDiscordId) {
      throw new AuthorizationError(
        'Only your opponent can confirm this round claim.',
        'NOT_EXPECTED_CONFIRMER',
      );
    }

    const roundField =
      params.roundNumber === 1
        ? { round1Result: match.pendingRoundClaim }
        : params.roundNumber === 2
          ? { round2Result: match.pendingRoundClaim }
          : { round3Result: match.pendingRoundClaim };

    const updated = await this.store.updateRoundTrackerState(match.id, {
      ...roundField,
      pendingRoundNumber: null,
      pendingRoundClaim: null,
      pendingRoundClaimedBy: null,
    });

    const next = computeRoundScores(updated);
    return {
      match: updated,
      activeRound: next.activeRound,
      allRoundsLocked: next.allRoundsLocked,
      lockedImmediately: true,
      needsOpponentConfirm: false,
      scoreA: next.scoreA,
      scoreB: next.scoreB,
    };
  }

  async cancelPendingRound(params: {
    guildId: string;
    matchCode: string;
    actorDiscordId: string;
    roundNumber: 1 | 2 | 3;
  }): Promise<RoundTrackerActionResult> {
    if (!this.store.updateRoundTrackerState) {
      throw new Error('MatchStore does not support updateRoundTrackerState');
    }
    const match = await this.store.findMatchByCode(params.guildId, params.matchCode);
    if (!match || !match.playerBDiscordId) {
      throw new NotFoundError('couldnt find that active match', 'MATCH_NOT_FOUND');
    }
    if (match.status !== 'IN_PROGRESS') {
      throw new ConflictError(
        `match is already ${match.status.toLowerCase().replaceAll('_', ' ')}`,
        'INVALID_MATCH_STATE',
      );
    }

    const isParticipant =
      match.playerADiscordId === params.actorDiscordId ||
      match.playerBDiscordId === params.actorDiscordId;
    if (!isParticipant) {
      throw new AuthorizationError('ur not in this match', 'NOT_MATCH_PARTICIPANT');
    }

    if (
      match.pendingRoundNumber !== params.roundNumber ||
      !match.pendingRoundClaim ||
      !match.pendingRoundClaimedBy
    ) {
      throw new ConflictError(
        `round ${params.roundNumber} has no pending claim to cancel`,
        'NO_PENDING_ROUND',
      );
    }

    const updated = await this.store.updateRoundTrackerState(match.id, {
      pendingRoundNumber: null,
      pendingRoundClaim: null,
      pendingRoundClaimedBy: null,
    });

    const next = computeRoundScores(updated);
    return {
      match: updated,
      activeRound: next.activeRound,
      allRoundsLocked: next.allRoundsLocked,
      lockedImmediately: false,
      needsOpponentConfirm: false,
      scoreA: next.scoreA,
      scoreB: next.scoreB,
    };
  }

  async submitClipAndFinalizeRoundMatch(params: {
    guildId: string;
    matchCode: string;
    submitterDiscordId: string;
    videoUrl: string;
    now?: Date;
  }): Promise<RoundClipFinalizedResult> {
    if (!this.store.finalizeFromRoundTrackerTx) {
      throw new Error('MatchStore does not support finalizeFromRoundTrackerTx');
    }
    const now = params.now ?? new Date();
    const policy = await this.loadGuildPolicy(params.guildId);
    const match = await this.store.findMatchByCode(params.guildId, params.matchCode);
    if (!match || !match.playerBDiscordId) {
      throw new NotFoundError('couldnt find that active match', 'MATCH_NOT_FOUND');
    }

    const isPlayerA = match.playerADiscordId === params.submitterDiscordId;
    const isPlayerB = match.playerBDiscordId === params.submitterDiscordId;
    if (!isPlayerA && !isPlayerB) {
      throw new AuthorizationError('ur not in this match', 'NOT_MATCH_PARTICIPANT');
    }

    if (match.status === 'PENDING_CONFIRMATION') {
      if (match.submittedByDiscordId === params.submitterDiscordId) {
        throw new ConflictError(
          'you already submitted your clip — waiting for your opponent to confirm or submit theirs.',
          'ALREADY_SUBMITTED',
        );
      }
      // Opponent submitting their own clip on a PENDING_CONFIRMATION round match confirms & finalizes!
      const opponentProof = validateAndNormalizeVideoUrl(
        params.videoUrl,
        policy.allowedVideoHosts,
      );
      if (this.integrityService) {
        await this.integrityService.assertUniqueVideoProof({
          guildId: params.guildId,
          matchId: match.id,
          matchCode: match.matchCode,
          submitterDiscordId: params.submitterDiscordId,
          normalizedUrl: opponentProof.normalizedUrl,
          rawUrl: opponentProof.rawUrl,
        });
      }
      await this.store.saveAdditionalProof({
        matchId: match.id,
        guildId: params.guildId,
        discordId: params.submitterDiscordId,
        isPlayerA,
        videoUrl: opponentProof.rawUrl,
        videoUrlNormalized: opponentProof.normalizedUrl,
        host: opponentProof.host,
      });
      const confirmed = await this.confirmResult({
        guildId: params.guildId,
        matchCode: match.matchCode,
        confirmerDiscordId: params.submitterDiscordId,
        now,
      });
      return {
        frozenUnderReview: false,
        match: confirmed.match,
        confirmed,
      };
    }

    if (match.status !== 'IN_PROGRESS') {
      throw new ConflictError(
        `this match is already ${match.status.toLowerCase().replaceAll('_', ' ')}`,
        'ALREADY_FINALIZED',
      );
    }

    const roundState = computeRoundScores(match);
    if (!roundState.allRoundsLocked) {
      throw new ValidationError(
        `finish locking all 3 rounds first (currently on round ${roundState.activeRound})`,
      );
    }

    // Mandatory canonical YouTube / Medal.tv clip validation
    const validatedProof = validateAndNormalizeVideoUrl(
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

    const pointsA = roundState.scoreA;
    const pointsB = roundState.scoreB;
    const winnerDiscordId =
      pointsA > pointsB
        ? match.playerADiscordId
        : pointsB > pointsA
          ? match.playerBDiscordId
          : null;

    // Speed anomaly check (<90s)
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
          throw new ConflictError('match was already finalized', 'ALREADY_FINALIZED');
        }
        return {
          frozenUnderReview: true,
          match: frozen.match,
          speedDurationSeconds: speedCheck.durationSeconds,
        };
      }
    }

    // Require mutual confirmation / opponent clip review before awarding ELO:
    // Transition IN_PROGRESS -> PENDING_CONFIRMATION so opponent can verify the clip and confirm or dispute.
    const opponentAlreadyClipped = isPlayerA
      ? Boolean(match.playerBVideoUrl)
      : Boolean(match.playerAVideoUrl);

    if (!opponentAlreadyClipped) {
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
        requiresVideoAudit: policy.requireVideoOnEveryMatch,
        submitterIsPlayerA: isPlayerA,
        videoProof: validatedProof,
        confirmDeadlineAt,
        now,
      });

      if (!submitted.submitted) {
        throw new ConflictError(
          'this match was already submitted or finalized',
          'ALREADY_FINALIZED',
        );
      }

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
        frozenUnderReview: false,
        match: submitted.match,
        pendingConfirmation: {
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
        },
      };
    }

    // Both players provided clips -> finalize atomically
    const claimed = await this.store.finalizeFromRoundTrackerTx({
      matchId: match.id,
      guildId: params.guildId,
      submittedByDiscordId: params.submitterDiscordId,
      pointsA,
      pointsB,
      winnerDiscordId,
      submitterIsPlayerA: isPlayerA,
      videoProof: validatedProof,
      now,
    });
    if (!claimed.claimed) {
      throw new ConflictError('this match was already finalized', 'ALREADY_FINALIZED');
    }

    let eloOutcome: ApplyRankedMatchOutcomeResult;
    let finalizedMatch: Match;
    if (this.eloService.supportsAtomicMatchClaim()) {
      const atomicRes = await this.eloService.applyMatchOutcomeWithAtomicClaim({
        input: {
          guildId: params.guildId,
          matchId: match.id,
          matchCode: match.matchCode,
          playerADiscordId: match.playerADiscordId,
          playerBDiscordId: match.playerBDiscordId,
          pointsA,
          pointsB,
          priorMatches24h: match.priorMatches24h,
          now,
        },
        expectedStatuses: ['COMPLETED'],
        nextStatus: 'COMPLETED',
        matchUpdate: {
          submittedByDiscordId: params.submitterDiscordId,
          pointsA,
          pointsB,
          winnerDiscordId,
          resultSource: 'PLAYER_CONFIRMED',
          confirmTimerPaused: false,
          completedAt: now,
        },
      });
      if (!atomicRes.claimed) {
        throw new ConflictError('this match was already finalized', 'ALREADY_FINALIZED');
      }
      eloOutcome = atomicRes.eloOutcome;
      finalizedMatch = atomicRes.match;
    } else {
      eloOutcome = await this.eloService.applyRankedMatchOutcome({
        guildId: params.guildId,
        matchId: match.id,
        matchCode: match.matchCode,
        playerADiscordId: match.playerADiscordId,
        playerBDiscordId: match.playerBDiscordId,
        pointsA,
        pointsB,
        priorMatches24h: match.priorMatches24h,
        now,
      });

      finalizedMatch = await this.store.updateMatchFinalElo(match.id, {
        playerAEloAfter: eloOutcome.eloAfterA,
        playerBEloAfter: eloOutcome.eloAfterB,
        playerAEloDelta: eloOutcome.deltaA,
        playerBEloDelta: eloOutcome.deltaB,
      });
    }

    if (finalizedMatch.threadId) {
      await this.scheduler.schedule({
        dedupeKey: buildThreadArchiveDedupeKey(match.id),
        guildId: params.guildId,
        jobType: 'MATCH_THREAD_ARCHIVE',
        runAt: new Date(now.getTime() + 15_000),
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
      frozenUnderReview: false,
      match: finalizedMatch,
      confirmed: {
        match: finalizedMatch,
        playerA,
        playerB,
        eloOutcome,
        integrityReport,
      },
    };
  }
}
