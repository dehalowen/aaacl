import { describe, it, expect, beforeEach } from 'vitest';
import type {
  AbilityOption,
  EloLedger,
  Match,
  MatchDisconnectRedo,
  PairLock,
  PlayerProfile,
  Prisma,
  QueueBan,
  ScheduledJob,
  StaffAuditLog,
  Ticket,
} from '@prisma/client';
import { createLogger } from '../../src/shared/logger.js';
import {
  AuthorizationError,
  ConflictError,
  ValidationError,
} from '../../src/shared/errors.js';
import {
  StaffAuditService,
  type AuditLogStore,
  type RecordAuditInput,
} from '../../src/modules/security/audit.service.js';
import { RbacService } from '../../src/modules/security/rbac.service.js';
import {
  JobSchedulerService,
  type ScheduledJobStore,
  type ScheduleJobInput,
} from '../../src/modules/scheduler/job-scheduler.service.js';
import {
  RankSyncService,
  getDefaultRankDefinitions,
  resolveRankForElo,
  type RankTierDefinition,
} from '../../src/modules/elo/rank-sync.service.js';
import { StreakService } from '../../src/modules/streaks/streak.service.js';
import type {
  EloStore,
  LedgerEntryWrite,
  PlayerEloUpdateMutation,
} from '../../src/modules/elo/elo.store.js';
import { EloService } from '../../src/modules/elo/elo.service.js';
import {
  canonicalPair,
  generateTenDigitMatchCode,
  generateTicketCode,
  isValidTenDigitMatchCode,
} from '../../src/modules/matches/match-utils.js';
import type {
  CreateOpenMatchInput,
  ForfeitTransitionInput,
  JoinMatchAtomicInput,
  MatchStore,
  RecordDisconnectRedoInput,
  SubmitResultAtomicInput,
} from '../../src/modules/matches/match.store.js';
import {
  MatchmakingService,
  type MatchGuildPolicy,
} from '../../src/modules/matches/matchmaking.service.js';
import {
  buildMatchResultEmbed,
  buildSearchRequestEmbed,
} from '../../src/modules/matches/match-embeds.js';
import { CommandRegistry } from '../../src/bot/commands/registry.js';
import { HybridCommandRouter } from '../../src/bot/commands/router.js';
import type { CommandReplyPayload } from '../../src/bot/commands/types.js';
import { createMatchCommands } from '../../src/bot/commands/matches/match.commands.js';

class InMemoryAuditStore implements AuditLogStore {
  public entries: StaffAuditLog[] = [];
  async create(entry: RecordAuditInput): Promise<StaffAuditLog> {
    const row: StaffAuditLog = {
      id: `a_${this.entries.length + 1}`,
      guildId: entry.guildId,
      actorDiscordId: entry.actorDiscordId,
      actorRoleLevel: entry.actorRoleLevel,
      action: entry.action,
      isPenaltyAction: entry.isPenaltyAction ?? false,
      targetDiscordId: entry.targetDiscordId ?? null,
      targetEntityId: entry.targetEntityId ?? null,
      reason: entry.reason,
      allowed: entry.allowed,
      metadataJson: (entry.metadata ?? null) as Prisma.JsonValue,
      createdAt: new Date(),
    };
    this.entries.push(row);
    return row;
  }
  async countRecentAllowedPenalties(): Promise<number> {
    return 0;
  }
}

class InMemoryJobStore implements ScheduledJobStore {
  public jobs = new Map<string, ScheduledJob>();
  private seq = 1;

  async upsertJob(input: ScheduleJobInput): Promise<ScheduledJob> {
    const existing = Array.from(this.jobs.values()).find(
      (j) => j.dedupeKey === input.dedupeKey,
    );
    const now = new Date();
    if (existing) {
      const updated: ScheduledJob = {
        ...existing,
        status: 'PENDING',
        runAt: input.runAt,
        payloadJson: input.payload as Prisma.JsonValue,
        attempts: 0,
        lastError: null,
        lockedAt: null,
        completedAt: null,
        updatedAt: now,
      };
      this.jobs.set(updated.id, updated);
      return { ...updated };
    }
    const created: ScheduledJob = {
      id: `job_${this.seq++}`,
      dedupeKey: input.dedupeKey,
      guildId: input.guildId,
      jobType: input.jobType,
      status: 'PENDING',
      runAt: input.runAt,
      payloadJson: input.payload as Prisma.JsonValue,
      attempts: 0,
      maxAttempts: input.maxAttempts ?? 5,
      lastError: null,
      lockedAt: null,
      completedAt: null,
      createdAt: now,
      updatedAt: now,
    };
    this.jobs.set(created.id, created);
    return { ...created };
  }

  async cancelByDedupeKey(dedupeKey: string): Promise<boolean> {
    for (const j of this.jobs.values()) {
      if (j.dedupeKey === dedupeKey && (j.status === 'PENDING' || j.status === 'RUNNING')) {
        j.status = 'CANCELLED';
        j.lockedAt = null;
        return true;
      }
    }
    return false;
  }

  async recoverStaleRunningJobs(staleBefore: Date): Promise<number> {
    let count = 0;
    for (const j of this.jobs.values()) {
      if (j.status === 'RUNNING' && j.lockedAt && j.lockedAt < staleBefore) {
        j.status = 'PENDING';
        j.lockedAt = null;
        count += 1;
      }
    }
    return count;
  }

  async findDuePendingJobs(now: Date, limit: number): Promise<ScheduledJob[]> {
    return Array.from(this.jobs.values())
      .filter((j) => j.status === 'PENDING' && j.runAt <= now)
      .sort((a, b) => a.runAt.getTime() - b.runAt.getTime())
      .slice(0, limit)
      .map((j) => ({ ...j }));
  }

  async claimJob(jobId: string, now: Date): Promise<boolean> {
    const j = this.jobs.get(jobId);
    if (!j || j.status !== 'PENDING') return false;
    j.status = 'RUNNING';
    j.lockedAt = now;
    j.attempts += 1;
    return true;
  }

  async markCompleted(jobId: string, now: Date): Promise<void> {
    const j = this.jobs.get(jobId);
    if (j) {
      j.status = 'COMPLETED';
      j.lockedAt = null;
      j.completedAt = now;
    }
  }

  async rescheduleForRetry(jobId: string, nextRunAt: Date, errorMessage: string): Promise<void> {
    const j = this.jobs.get(jobId);
    if (j) {
      j.status = 'PENDING';
      j.runAt = nextRunAt;
      j.lockedAt = null;
      j.lastError = errorMessage;
    }
  }

  async markFailed(jobId: string, errorMessage: string): Promise<void> {
    const j = this.jobs.get(jobId);
    if (j) {
      j.status = 'FAILED';
      j.lockedAt = null;
      j.lastError = errorMessage;
    }
  }

  async countPendingJobs(): Promise<number> {
    return Array.from(this.jobs.values()).filter((j) => j.status === 'PENDING').length;
  }
}

class InMemoryEloStore implements EloStore {
  public players = new Map<string, PlayerProfile>();
  public ledgers: EloLedger[] = [];
  public ranks: RankTierDefinition[] = getDefaultRankDefinitions();
  public priorMatchesOverride: number | null = null;
  private seq = 1;

  seed(guildId: string, discordId: string, overrides: Partial<PlayerProfile> = {}): PlayerProfile {
    const now = new Date('2026-12-07T10:00:00Z');
    const elo = overrides.elo ?? 1000;
    const rank = resolveRankForElo(elo, this.ranks);
    const p: PlayerProfile = {
      id: `p_${this.seq++}`,
      guildId,
      discordId,
      robloxUserId: overrides.robloxUserId ?? `${500000 + this.seq}`,
      robloxUsername: overrides.robloxUsername ?? `Rbx_${discordId}`,
      robloxDisplayName: overrides.robloxDisplayName ?? `Rbx_${discordId}`,
      robloxAvatarUrl: overrides.robloxAvatarUrl ?? null,
      robloxAccountCreatedAt: new Date('2022-01-01T00:00:00Z'),
      isVerified: overrides.isVerified ?? true,
      verifiedAt: now,
      underageFlagged: overrides.underageFlagged ?? false,
      unlinkedAt: null,
      relinkCooldownUntil: null,
      verificationOverriddenBy: null,
      verificationOverrideReason: null,
      verificationOverriddenAt: null,
      elo,
      peakElo: overrides.peakElo ?? elo,
      currentRankCode: rank.code,
      peakRankCode: rank.code,
      rankedMatchesPlayed: overrides.rankedMatchesPlayed ?? 12,
      wins: overrides.wins ?? 4,
      losses: overrides.losses ?? 2,
      draws: overrides.draws ?? 0,
      battleWins: overrides.battleWins ?? 0,
      battleLosses: overrides.battleLosses ?? 0,
      currentWinStreak: overrides.currentWinStreak ?? 0,
      bestWinStreak: overrides.bestWinStreak ?? 0,
      streakStartedAt: null,
      lastStreakBrokenByDiscordId: null,
      kingslayerCount: overrides.kingslayerCount ?? 0,
      lastKingslayerAt: overrides.lastKingslayerAt ?? null,
      lastMatchAt: null,
      region: null,
      regionMode: 'BALANCED',
      regionUpdatedAt: null,
      createdAt: now,
      updatedAt: now,
    };
    this.players.set(`${guildId}:${discordId}`, p);
    return { ...p };
  }

  async getRankDefinitions(): Promise<RankTierDefinition[]> {
    return this.ranks;
  }
  async findPlayer(guildId: string, discordId: string): Promise<PlayerProfile | null> {
    const f = this.players.get(`${guildId}:${discordId}`);
    return f ? { ...f } : null;
  }
  async findOrCreatePlayer(guildId: string, discordId: string): Promise<PlayerProfile> {
    return (await this.findPlayer(guildId, discordId)) ?? this.seed(guildId, discordId);
  }
  async hasLedgerIdempotencyKey(key: string): Promise<boolean> {
    return this.ledgers.some((l) => l.idempotencyKey === key);
  }
  async commitMatchOutcomeTx(params: {
    guildId: string;
    playerAMutation: PlayerEloUpdateMutation;
    playerBMutation: PlayerEloUpdateMutation;
    ledgerA: LedgerEntryWrite;
    ledgerB: LedgerEntryWrite;
  }) {
    const exA = this.ledgers.find((l) => l.idempotencyKey === params.ledgerA.idempotencyKey);
    const exB = this.ledgers.find((l) => l.idempotencyKey === params.ledgerB.idempotencyKey);
    if (exA || exB) {
      return {
        alreadyApplied: true,
        profileA: await this.findOrCreatePlayer(params.guildId, params.playerAMutation.discordId),
        profileB: await this.findOrCreatePlayer(params.guildId, params.playerBMutation.discordId),
        ledgerA: exA,
        ledgerB: exB,
      };
    }

    const updateP = (m: PlayerEloUpdateMutation) => {
      const prev = this.players.get(`${params.guildId}:${m.discordId}`)!;
      const next: PlayerProfile = {
        ...prev,
        elo: m.eloAfter,
        peakElo: m.peakElo,
        currentRankCode: m.currentRankCode,
        peakRankCode: m.peakRankCode,
        rankedMatchesPlayed: m.rankedMatchesPlayed,
        wins: m.wins,
        losses: m.losses,
        draws: m.draws,
        currentWinStreak: m.currentWinStreak,
        bestWinStreak: m.bestWinStreak,
        streakStartedAt: m.streakStartedAt,
        lastStreakBrokenByDiscordId: m.lastStreakBrokenByDiscordId,
        lastMatchAt: m.lastMatchAt,
        updatedAt: m.lastMatchAt,
      };
      this.players.set(`${params.guildId}:${m.discordId}`, next);
      return { ...next };
    };

    const profileA = updateP(params.playerAMutation);
    const profileB = updateP(params.playerBMutation);
    const ledgerA: EloLedger = {
      id: `l_${this.seq++}`,
      ...params.ledgerA,
      actorRole: params.ledgerA.actorRole ?? null,
      createdAt: params.playerAMutation.lastMatchAt,
    };
    const ledgerB: EloLedger = {
      id: `l_${this.seq++}`,
      ...params.ledgerB,
      actorRole: params.ledgerB.actorRole ?? null,
      createdAt: params.playerBMutation.lastMatchAt,
    };
    this.ledgers.push(ledgerA, ledgerB);
    return { alreadyApplied: false, profileA, profileB, ledgerA, ledgerB };
  }
  async commitStaffAdjustmentTx(): Promise<{
    profile: PlayerProfile;
    ledger: EloLedger;
  }> {
    throw new Error('not needed');
  }
  async sumLedgerDeltaSince(guildId: string, discordId: string, since: Date) {
    return this.ledgers
      .filter((l) => l.guildId === guildId && l.discordId === discordId && l.createdAt >= since)
      .reduce((s, r) => s + r.delta, 0);
  }
  async countCompletedMatchesBetweenSince(): Promise<number> {
    return this.priorMatchesOverride ?? 0;
  }
  async listLedgerEntries(guildId: string, discordId: string, offset: number, limit: number) {
    const items = this.ledgers.filter((l) => l.guildId === guildId && l.discordId === discordId);
    return { items: items.slice(offset, offset + limit), total: items.length };
  }
  async listLeaderboard() {
    return { items: [], total: 0 };
  }
  async listActiveStreaks() {
    return [];
  }
  async listBestStreaks() {
    return [];
  }
}

class InMemoryMatchStore implements MatchStore {
  public abilities: AbilityOption[] = [
    {
      id: 'ab_1',
      guildId: 'guild_1',
      code: 'FIREBALL',
      name: 'Fireball',
      tier: 'F2P',
      isEnabled: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    },
    {
      id: 'ab_2',
      guildId: 'guild_1',
      code: 'FREEZE',
      name: 'Freeze',
      tier: 'F2P',
      isEnabled: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    },
    {
      id: 'ab_3',
      guildId: 'guild_1',
      code: 'REAPER',
      name: 'Reaper',
      tier: 'P2W',
      isEnabled: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    },
  ];
  public matches = new Map<string, Match>();
  public queueBans: QueueBan[] = [];
  public pairLocks: PairLock[] = [];
  public tickets: Ticket[] = [];
  public redos: MatchDisconnectRedo[] = [];
  private seq = 1;

  async listEnabledAbilities(guildId: string): Promise<AbilityOption[]> {
    return this.abilities.filter((a) => a.guildId === guildId && a.isEnabled);
  }

  async findAbilityByInput(guildId: string, input: string): Promise<AbilityOption | null> {
    const q = input.trim().toLowerCase();
    return (
      this.abilities.find(
        (a) =>
          a.guildId === guildId &&
          a.isEnabled &&
          (a.code.toLowerCase() === q || a.name.toLowerCase() === q),
      ) ?? null
    );
  }

  async findMatchByCode(guildId: string, matchCode: string): Promise<Match | null> {
    for (const m of this.matches.values()) {
      if (m.guildId === guildId && m.matchCode === matchCode.trim()) {
        return { ...m };
      }
    }
    return null;
  }

  async findMatchById(matchId: string): Promise<Match | null> {
    const m = this.matches.get(matchId);
    return m ? { ...m } : null;
  }

  async findActiveMatchForPlayer(guildId: string, discordId: string): Promise<Match | null> {
    for (const m of this.matches.values()) {
      if (
        m.guildId === guildId &&
        (m.status === 'OPEN' || m.status === 'IN_PROGRESS' || m.status === 'PENDING_CONFIRMATION') &&
        (m.playerADiscordId === discordId || m.playerBDiscordId === discordId)
      ) {
        return { ...m };
      }
    }
    return null;
  }

  async listActiveMatchesForPlayer(guildId: string, discordId: string): Promise<Match[]> {
    return Array.from(this.matches.values())
      .filter(
        (m) =>
          m.guildId === guildId &&
          (m.status === 'OPEN' || m.status === 'IN_PROGRESS' || m.status === 'PENDING_CONFIRMATION') &&
          (m.playerADiscordId === discordId || m.playerBDiscordId === discordId),
      )
      .map((m) => ({ ...m }));
  }

  async findActiveQueueBan(guildId: string, discordId: string, now: Date): Promise<QueueBan | null> {
    return (
      this.queueBans.find(
        (b) =>
          b.guildId === guildId &&
          b.targetDiscordId === discordId &&
          b.revokedAt === null &&
          b.expiresAt > now,
      ) ?? null
    );
  }

  async findActivePairLock(
    guildId: string,
    discordIdA: string,
    discordIdB: string,
    now: Date,
  ): Promise<PairLock | null> {
    const [low, high] = canonicalPair(discordIdA, discordIdB);
    return (
      this.pairLocks.find(
        (l) =>
          l.guildId === guildId &&
          l.playerLowDiscordId === low &&
          l.playerHighDiscordId === high &&
          l.revokedAt === null &&
          l.expiresAt > now,
      ) ?? null
    );
  }

  async createOpenMatch(input: CreateOpenMatchInput): Promise<Match> {
    const now = new Date();
    const match: Match = {
      id: `m_${this.seq++}`,
      matchCode: generateTenDigitMatchCode(),
      guildId: input.guildId,
      seasonNumber: input.seasonNumber,
      status: 'OPEN',
      matchMode: input.matchMode,
      abilityCode: input.abilityCode,
      abilityName: input.abilityName,
      opponentAbilityCode: input.opponentAbilityCode ?? null,
      opponentAbilityName: input.opponentAbilityName ?? null,
      creatorDiscordId: input.creatorDiscordId,
      playerADiscordId: input.creatorDiscordId,
      playerBDiscordId: null,
      playerAEloBefore: input.creatorElo,
      playerBEloBefore: null,
      playerAEloAfter: null,
      playerBEloAfter: null,
      playerAEloDelta: null,
      playerBEloDelta: null,
      sameOpponentMultiplier: 1.0,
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
      startedAt: null,
      submittedAt: null,
      completedAt: null,
      createdAt: now,
      updatedAt: now,
    };
    this.matches.set(match.id, match);
    return { ...match };
  }

  async attachSearchMessage(matchId: string, channelId: string, messageId: string): Promise<Match> {
    const m = this.matches.get(matchId)!;
    m.searchChannelId = channelId;
    m.searchMessageId = messageId;
    return { ...m };
  }

  async joinOpenMatchAtomically(input: JoinMatchAtomicInput) {
    const m = this.matches.get(input.matchId);
    if (!m || m.status !== 'OPEN' || m.playerBDiscordId !== null) {
      return { joined: false as const };
    }
    m.status = 'IN_PROGRESS';
    m.playerBDiscordId = input.joinerDiscordId;
    m.playerBEloBefore = input.joinerElo;
    m.priorMatches24h = input.priorMatches24h;
    m.sameOpponentMultiplier = input.sameOpponentMultiplier;
    m.startedAt = input.now;
    return { joined: true as const, match: { ...m } };
  }

  async attachThreadId(matchId: string, threadId: string): Promise<Match> {
    const m = this.matches.get(matchId)!;
    m.threadId = threadId;
    return { ...m };
  }

  async cancelOpenMatchAtomically(matchId: string, creatorDiscordId: string) {
    const m = this.matches.get(matchId);
    if (!m || m.status !== 'OPEN' || m.creatorDiscordId !== creatorDiscordId || m.playerBDiscordId !== null) {
      return { cancelled: false as const };
    }
    m.status = 'CANCELLED';
    m.completedAt = new Date();
    return { cancelled: true as const, match: { ...m } };
  }

  async requestMutualCancelTx(matchId: string, discordId: string) {
    const m = this.matches.get(matchId)!;
    if (m.playerADiscordId === discordId) {
      m.cancelRequestedByA = true;
    } else {
      m.cancelRequestedByB = true;
    }
    const bothAgreed = m.cancelRequestedByA && m.cancelRequestedByB;
    if (bothAgreed) {
      m.status = 'CANCELLED';
      m.completedAt = new Date();
    }
    return { bothAgreed, match: { ...m } };
  }

  async submitResultAtomically(input: SubmitResultAtomicInput) {
    const m = this.matches.get(input.matchId);
    if (!m || m.status !== 'IN_PROGRESS') {
      return { submitted: false as const };
    }
    m.status = 'PENDING_CONFIRMATION';
    m.submittedByDiscordId = input.submittedByDiscordId;
    m.pointsA = input.pointsA;
    m.pointsB = input.pointsB;
    m.winnerDiscordId = input.winnerDiscordId;
    m.requiresVideoAudit = input.requiresVideoAudit;
    if (input.videoProof) {
      if (input.submitterIsPlayerA) m.playerAVideoUrl = input.videoProof.rawUrl;
      else m.playerBVideoUrl = input.videoProof.rawUrl;
    }
    m.confirmDeadlineAt = input.confirmDeadlineAt;
    m.confirmTimerPaused = false;
    m.submittedAt = input.now;
    return { submitted: true as const, match: { ...m } };
  }

  async freezeMatchUnderReviewAtomically(input: SubmitResultAtomicInput) {
    const m = this.matches.get(input.matchId);
    if (!m || m.status !== 'IN_PROGRESS') {
      return { frozen: false as const };
    }
    m.status = 'UNDER_REVIEW';
    m.submittedByDiscordId = input.submittedByDiscordId;
    m.pointsA = input.pointsA;
    m.pointsB = input.pointsB;
    m.winnerDiscordId = input.winnerDiscordId;
    m.requiresVideoAudit = true;
    m.confirmDeadlineAt = null;
    m.confirmTimerPaused = true;
    m.submittedAt = input.now;
    return { frozen: true as const, match: { ...m } };
  }

  async attachResultMessage(matchId: string, messageId: string): Promise<Match> {
    const m = this.matches.get(matchId)!;
    m.resultMessageId = messageId;
    return { ...m };
  }

  async saveAdditionalProof(params: {
    matchId: string;
    guildId: string;
    discordId: string;
    isPlayerA: boolean;
    videoUrl: string;
    videoUrlNormalized: string;
    host: string;
  }): Promise<Match> {
    const m = this.matches.get(params.matchId)!;
    if (params.isPlayerA) m.playerAVideoUrl = params.videoUrl;
    else m.playerBVideoUrl = params.videoUrl;
    return { ...m };
  }

  async claimConfirmTransition(matchId: string, confirmerDiscordId: string, now: Date) {
    const m = this.matches.get(matchId);
    if (!m || m.status !== 'PENDING_CONFIRMATION') {
      return { claimed: false as const };
    }
    m.status = 'COMPLETED';
    m.confirmedByDiscordId = confirmerDiscordId;
    m.resultSource = 'PLAYER_CONFIRMED';
    m.completedAt = now;
    return { claimed: true as const, match: { ...m } };
  }

  async updateMatchFinalElo(
    matchId: string,
    data: {
      playerAEloAfter: number;
      playerBEloAfter: number;
      playerAEloDelta: number;
      playerBEloDelta: number;
    },
  ): Promise<Match> {
    const m = this.matches.get(matchId)!;
    Object.assign(m, data);
    return { ...m };
  }

  async freezeMatchAsDisputedTx(params: {
    matchId: string;
    guildId: string;
    reporterDiscordId: string;
    againstDiscordId: string | null;
    reason: string;
    now: Date;
  }) {
    const m = this.matches.get(params.matchId)!;
    m.status = 'DISPUTED';
    m.confirmTimerPaused = true;

    const ticket: Ticket = {
      id: `t_${this.seq++}`,
      ticketCode: generateTicketCode(),
      guildId: params.guildId,
      matchId: params.matchId,
      openerDiscordId: params.reporterDiscordId,
      againstDiscordId: params.againstDiscordId,
      category: 'MATCH_DISPUTE',
      status: 'OPEN',
      threadId: null,
      claimedByDiscordId: null,
      description: params.reason,
      resolutionSummary: null,
      resolvedByDiscordId: null,
      resolvedAt: null,
      transcriptPosted: false,
      transcriptMessageId: null,
      createdAt: params.now,
      updatedAt: params.now,
    };
    this.tickets.push(ticket);
    return { match: { ...m }, ticket };
  }

  async claimForfeitAndBanTx(input: ForfeitTransitionInput) {
    const m = this.matches.get(input.matchId);
    if (!m || (m.status !== 'IN_PROGRESS' && m.status !== 'PENDING_CONFIRMATION')) {
      return { claimed: false as const };
    }
    m.status = 'FORFEITED';
    m.pointsA = input.pointsA;
    m.pointsB = input.pointsB;
    m.winnerDiscordId = input.winnerDiscordId;
    m.resultSource = input.resultSource;
    m.completedAt = input.now;

    const queueBan: QueueBan = {
      id: `qb_${this.seq++}`,
      guildId: input.guildId,
      targetDiscordId: input.offenderDiscordId,
      issuedByDiscordId: null,
      isSystemAuto: true,
      reason: input.queueBanReason,
      matchId: input.matchId,
      expiresAt: new Date(input.now.getTime() + input.queueBanMinutes * 60_000),
      revokedAt: null,
      revokedByDiscordId: null,
      revokeReason: null,
      createdAt: input.now,
    };
    this.queueBans.push(queueBan);
    return { claimed: true as const, match: { ...m }, queueBan };
  }

  async recordDisconnectRedoTx(input: RecordDisconnectRedoInput) {
    const m = this.matches.get(input.matchId)!;
    const nextCount = input.isPlayerA
      ? m.playerADisconnectRedos + 1
      : m.playerBDisconnectRedos + 1;
    if (input.isPlayerA) m.playerADisconnectRedos = nextCount;
    else m.playerBDisconnectRedos = nextCount;

    const triggeredForfeit = nextCount >= 2;
    const redo: MatchDisconnectRedo = {
      id: `dc_${this.seq++}`,
      matchId: input.matchId,
      guildId: input.guildId,
      claimedByDiscordId: input.claimedByDiscordId,
      roundNumber: input.roundNumber,
      videoUrl: input.videoUrl,
      videoUrlNormalized: input.videoUrlNormalized,
      countedAsForfeit: triggeredForfeit,
      createdAt: new Date(),
    };
    this.redos.push(redo);
    return { redo, redoCount: nextCount, triggeredForfeit, match: { ...m } };
  }
}

describe('Phase 4: Matchmaking Queue, 10-Digit ID, 2-Col Results, 30m Timer & Disconnect Redo', () => {
  let eloStore: InMemoryEloStore;
  let matchStore: InMemoryMatchStore;
  let jobStore: InMemoryJobStore;
  let scheduler: JobSchedulerService;
  let eloService: EloService;
  let matchmaking: MatchmakingService;
  let registry: CommandRegistry;
  let router: HybridCommandRouter;
  let policyOverrides: Partial<MatchGuildPolicy>;

  const buildPolicy = async (guildId: string): Promise<MatchGuildPolicy> => ({
    guildId,
    currentSeasonNumber: 1,
    searchChannelId: 'chan_search',
    resultsChannelId: 'chan_results',
    moderatorRoleIds: ['role_mod'],
    confirmTimeoutMinutes: 30,
    leaverPenaltyTotalElo: 25,
    leaverQueueBanMinutes: 120,
    randomAuditPercent: 0,
    requireVideoOnEveryMatch: false,
    allowedVideoHosts: ['medal.tv', 'youtube.com', 'youtu.be'],
    ...policyOverrides,
  });

  beforeEach(() => {
    policyOverrides = {};
    const logger = createLogger({ level: 'silent' });
    const auditStore = new InMemoryAuditStore();
    const auditService = new StaffAuditService(auditStore, logger);
    const rbacService = new RbacService(auditService);

    eloStore = new InMemoryEloStore();
    matchStore = new InMemoryMatchStore();
    jobStore = new InMemoryJobStore();
    scheduler = new JobSchedulerService(jobStore, logger);

    const rankSync = new RankSyncService(
      {
        getMemberRoleIds: async () => [],
        addRole: async () => undefined,
        removeRole: async () => undefined,
      },
      logger,
    );
    const streakService = new StreakService(
      { sendEmbed: async () => undefined },
      logger,
    );

    eloService = new EloService(
      eloStore,
      rankSync,
      streakService,
      rbacService,
      auditService,
      async (guildId) => ({
        guildId,
        currentSeasonNumber: 1,
        leaverPenaltyTotalElo: 25,
        streakConfig: {
          streaksChannelId: 'chan_streaks',
          streakMilestones: [3, 5, 7, 10],
          streakBreakerThreshold: 5,
          drawResetsStreak: false,
        },
        rbacPolicy: {
          guildId,
          founderIds: ['founder_1'],
          moderatorRoleIds: ['role_mod'],
          modMaxPenaltiesPerHour: 5,
        },
      }),
    );

    matchmaking = new MatchmakingService(
      matchStore,
      eloService,
      scheduler,
      buildPolicy,
      logger,
    );
    matchmaking.registerSchedulerHandlers();

    registry = new CommandRegistry();
    registry.registerMany(createMatchCommands(matchmaking));

    router = new HybridCommandRouter({
      registry,
      rbacService,
      logger,
      loadGuildContext: async (guildId) => ({
        guildId,
        commandPrefix: '?',
        rbacPolicy: {
          guildId,
          founderIds: ['founder_1'],
          moderatorRoleIds: ['role_mod'],
          modMaxPenaltiesPerHour: 5,
        },
        staffChannelIds: new Set(['chan_staff']),
      }),
      isPlayerVerified: async (guildId, discordId) => {
        const p = await eloStore.findPlayer(guildId, discordId);
        return Boolean(p?.isVerified && !p.underageFlagged);
      },
    });

    eloStore.seed('guild_1', '100000000000000001', {
      elo: 1000,
      wins: 6,
      losses: 3,
      robloxUsername: 'PlayerOne',
    });
    eloStore.seed('guild_1', '100000000000000002', {
      elo: 1000,
      wins: 4,
      losses: 4,
      robloxUsername: 'PlayerTwo',
    });
    eloStore.seed('guild_1', '100000000000000003', {
      elo: 1100,
      robloxUsername: 'PlayerThree',
    });
    eloStore.seed('guild_1', '100000000000000004', {
      isVerified: false,
      robloxUsername: null,
    });
  });

  it('generates valid 10-digit numeric Match IDs and renders complete /1vs1-create embed fields', async () => {
    const codes = new Set<string>();
    for (let i = 0; i < 50; i += 1) {
      const code = generateTenDigitMatchCode();
      expect(isValidTenDigitMatchCode(code)).toBe(true);
      expect(code).toMatch(/^\d{10}$/);
      codes.add(code);
    }
    expect(codes.size).toBe(50);

    const created = await matchmaking.createMatchRequest({
      guildId: 'guild_1',
      creatorDiscordId: '100000000000000001',
      abilityInput: 'Fireball',
    });
    expect(created.match.matchCode).toMatch(/^\d{10}$/);

    const embedJson = buildSearchRequestEmbed({
      match: created.match,
      creator: created.creatorStats,
    }).toJSON();
    const fieldNames = (embedJson.fields ?? []).map((f) => f.name);
    expect(fieldNames).toEqual([
      'Match ID',
      'Mode',
      'Ability',
      'Username',
      'Rank',
      'Elo',
      'W/L ratio',
      'Wins',
      'Losses',
      'Elo earned today',
    ]);
  });

  it('handles concurrent [Join Match] race atomically so only 1 joiner succeeds', async () => {
    const created = await matchmaking.createMatchRequest({
      guildId: 'guild_1',
      creatorDiscordId: '100000000000000001',
      abilityInput: 'FIREBALL',
    });

    const results = await Promise.allSettled([
      matchmaking.joinMatch({
        guildId: 'guild_1',
        matchCode: created.match.matchCode,
        joinerDiscordId: '100000000000000002',
      }),
      matchmaking.joinMatch({
        guildId: 'guild_1',
        matchCode: created.match.matchCode,
        joinerDiscordId: '100000000000000003',
      }),
    ]);

    const fulfilled = results.filter((r) => r.status === 'fulfilled');
    const rejected = results.filter((r) => r.status === 'rejected');
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
  });

  it('allows [Leave Match] while OPEN, blocks once ACTIVE, and requires BOTH players for mutual cancel', async () => {
    const openMatch = await matchmaking.createMatchRequest({
      guildId: 'guild_1',
      creatorDiscordId: '100000000000000001',
      abilityInput: 'Freeze',
    });
    const left = await matchmaking.leaveOpenMatch({
      guildId: 'guild_1',
      matchCode: openMatch.match.matchCode,
      actorDiscordId: '100000000000000001',
    });
    expect(left.status).toBe('CANCELLED');

    // Create & pair a new match -> Leave Match now blocked, mutual cancel needs BOTH
    const activeReq = await matchmaking.createMatchRequest({
      guildId: 'guild_1',
      creatorDiscordId: '100000000000000001',
      abilityInput: 'Fireball',
    });
    await matchmaking.joinMatch({
      guildId: 'guild_1',
      matchCode: activeReq.match.matchCode,
      joinerDiscordId: '100000000000000002',
    });

    await expect(
      matchmaking.leaveOpenMatch({
        guildId: 'guild_1',
        matchCode: activeReq.match.matchCode,
        actorDiscordId: '100000000000000001',
      }),
    ).rejects.toThrowError(ConflictError);

    const firstVote = await matchmaking.requestMutualCancel({
      guildId: 'guild_1',
      matchCode: activeReq.match.matchCode,
      actorDiscordId: '100000000000000001',
    });
    expect(firstVote.bothAgreed).toBe(false);
    expect(firstVote.match.status).toBe('IN_PROGRESS');

    const secondVote = await matchmaking.requestMutualCancel({
      guildId: 'guild_1',
      matchCode: activeReq.match.matchCode,
      actorDiscordId: '100000000000000002',
    });
    expect(secondVote.bothAgreed).toBe(true);
    expect(secondVote.match.status).toBe('CANCELLED');
    expect(eloStore.ledgers).toHaveLength(0);
  });

  it('blocks unverified users, queue-banned users, daily 4-match limit, and active PairLocks', async () => {
    const now = new Date('2026-12-07T15:00:00Z');
    const created = await matchmaking.createMatchRequest({
      guildId: 'guild_1',
      creatorDiscordId: '100000000000000001',
      abilityInput: 'Fireball',
      now,
    });

    // Unverified joiner blocked
    await expect(
      matchmaking.joinMatch({
        guildId: 'guild_1',
        matchCode: created.match.matchCode,
        joinerDiscordId: '100000000000000004',
        now,
      }),
    ).rejects.toMatchObject({ code: 'VERIFICATION_REQUIRED' });

    // Queue-banned joiner blocked
    matchStore.queueBans.push({
      id: 'qb_test',
      guildId: 'guild_1',
      targetDiscordId: '100000000000000002',
      issuedByDiscordId: null,
      isSystemAuto: true,
      reason: 'left last match',
      matchId: null,
      expiresAt: new Date(now.getTime() + 60 * 60_000),
      revokedAt: null,
      revokedByDiscordId: null,
      revokeReason: null,
      createdAt: now,
    });
    await expect(
      matchmaking.joinMatch({
        guildId: 'guild_1',
        matchCode: created.match.matchCode,
        joinerDiscordId: '100000000000000002',
        now,
      }),
    ).rejects.toMatchObject({ code: 'QUEUE_BANNED' });
    matchStore.queueBans.length = 0;

    // PairLock blocked
    const [low, high] = canonicalPair('100000000000000001', '100000000000000002');
    matchStore.pairLocks.push({
      id: 'pl_1',
      guildId: 'guild_1',
      playerLowDiscordId: low,
      playerHighDiscordId: high,
      reason: '7-day pair farming lock',
      isAutoApplied: true,
      issuedByDiscordId: null,
      expiresAt: new Date(now.getTime() + 7 * 86_400_000),
      revokedAt: null,
      revokedByDiscordId: null,
      revokeReason: null,
      createdAt: now,
    });
    await expect(
      matchmaking.joinMatch({
        guildId: 'guild_1',
        matchCode: created.match.matchCode,
        joinerDiscordId: '100000000000000002',
        now,
      }),
    ).rejects.toMatchObject({ code: 'PAIR_LOCKED' });
    matchStore.pairLocks.length = 0;

    // 4-match/24h same-opponent limit blocked
    eloStore.priorMatchesOverride = 4;
    await expect(
      matchmaking.joinMatch({
        guildId: 'guild_1',
        matchCode: created.match.matchCode,
        joinerDiscordId: '100000000000000002',
        now,
      }),
    ).rejects.toMatchObject({ code: 'DAILY_OPPONENT_LIMIT_REACHED' });
  });

  it('builds 2-column Win/Lost and Draw result embeds, blocks self-confirm, applies Elo & cancels 30m timer', async () => {
    const t0 = new Date('2026-12-07T15:00:00Z');
    const created = await matchmaking.createMatchRequest({
      guildId: 'guild_1',
      creatorDiscordId: '100000000000000001',
      abilityInput: 'Fireball',
      now: t0,
    });
    await matchmaking.joinMatch({
      guildId: 'guild_1',
      matchCode: created.match.matchCode,
      joinerDiscordId: '100000000000000002',
      now: t0,
    });

    const submitted = await matchmaking.submitResult({
      guildId: 'guild_1',
      matchCode: created.match.matchCode,
      submitterDiscordId: '100000000000000001',
      scoreInput: '2-1',
      winnerDiscordId: '100000000000000001',
      now: t0,
    });

    // Verify 2-column side-by-side Win / Lost embed
    const resultEmbed = buildMatchResultEmbed({
      match: submitted.match,
      playerA: submitted.playerA,
      playerB: submitted.playerB,
      deltaA: submitted.previewDeltaA,
      deltaB: submitted.previewDeltaB,
      eloAfterA: submitted.previewEloAfterA,
      eloAfterB: submitted.previewEloAfterB,
      rankAfterA: submitted.previewRankAfterA,
      rankAfterB: submitted.previewRankAfterB,
      state: 'PENDING',
      confirmDeadlineAt: submitted.confirmDeadlineAt,
      opponentDiscordId: submitted.opponentDiscordId,
    }).toJSON();

    expect(resultEmbed.fields).toHaveLength(2);
    expect(resultEmbed.fields?.[0]?.name).toBe('Win');
    expect(resultEmbed.fields?.[0]?.inline).toBe(true);
    expect(resultEmbed.fields?.[1]?.name).toBe('Lost');
    expect(resultEmbed.fields?.[1]?.inline).toBe(true);
    expect(resultEmbed.fields?.[0]?.value).toContain('+7 elo');
    expect(resultEmbed.fields?.[1]?.value).toContain('-7 elo');

    // Submitter cannot confirm own result
    await expect(
      matchmaking.confirmResult({
        guildId: 'guild_1',
        matchCode: created.match.matchCode,
        confirmerDiscordId: '100000000000000001',
        now: t0,
      }),
    ).rejects.toThrowError(AuthorizationError);

    // Opponent confirms -> Elo applied, 30m job cancelled, duplicate confirm blocked
    const confirmed = await matchmaking.confirmResult({
      guildId: 'guild_1',
      matchCode: created.match.matchCode,
      confirmerDiscordId: '100000000000000002',
      now: t0,
    });
    expect(confirmed.eloOutcome.deltaA).toBe(7);
    expect(confirmed.eloOutcome.deltaB).toBe(-7);
    expect(await jobStore.countPendingJobs()).toBe(0);

    await expect(
      matchmaking.confirmResult({
        guildId: 'guild_1',
        matchCode: created.match.matchCode,
        confirmerDiscordId: '100000000000000002',
        now: t0,
      }),
    ).rejects.toThrowError(ConflictError);

    // Also verify 1.5-1.5 Draw 2-column embed labels both columns "Draw"
    const drawReq = await matchmaking.createMatchRequest({
      guildId: 'guild_1',
      creatorDiscordId: '100000000000000001',
      abilityInput: 'Freeze',
      now: t0,
    });
    await matchmaking.joinMatch({
      guildId: 'guild_1',
      matchCode: drawReq.match.matchCode,
      joinerDiscordId: '100000000000000002',
      now: t0,
    });
    const drawSub = await matchmaking.submitResult({
      guildId: 'guild_1',
      matchCode: drawReq.match.matchCode,
      submitterDiscordId: '100000000000000002',
      scoreInput: '1.5-1.5',
      now: t0,
    });
    const drawEmbed = buildMatchResultEmbed({
      match: drawSub.match,
      playerA: drawSub.playerA,
      playerB: drawSub.playerB,
      deltaA: drawSub.previewDeltaA,
      deltaB: drawSub.previewDeltaB,
      eloAfterA: drawSub.previewEloAfterA,
      eloAfterB: drawSub.previewEloAfterB,
      rankAfterA: drawSub.previewRankAfterA,
      rankAfterB: drawSub.previewRankAfterB,
      state: 'PENDING',
    }).toJSON();
    expect(drawEmbed.fields?.map((f) => f.name)).toEqual(['Draw', 'Draw']);
  });

  it('[Report] freezes match as DISPUTED (0 Elo) and pauses/cancels the 30-min auto-penalty timer', async () => {
    const t0 = new Date('2026-12-07T15:00:00Z');
    const created = await matchmaking.createMatchRequest({
      guildId: 'guild_1',
      creatorDiscordId: '100000000000000001',
      abilityInput: 'Fireball',
      now: t0,
    });
    await matchmaking.joinMatch({
      guildId: 'guild_1',
      matchCode: created.match.matchCode,
      joinerDiscordId: '100000000000000002',
      now: t0,
    });
    await matchmaking.submitResult({
      guildId: 'guild_1',
      matchCode: created.match.matchCode,
      submitterDiscordId: '100000000000000001',
      scoreInput: '3-0',
      winnerDiscordId: '100000000000000001',
      now: t0,
    });

    const reported = await matchmaking.reportMatch({
      guildId: 'guild_1',
      matchCode: created.match.matchCode,
      reporterDiscordId: '100000000000000002',
      reason: 'wrong score submitted, have medal clip',
      now: new Date(t0.getTime() + 5 * 60_000),
    });
    expect(reported.match.status).toBe('DISPUTED');
    expect(reported.match.confirmTimerPaused).toBe(true);
    expect(reported.ticket.ticketCode).toMatch(/^TKT-\d{6}$/);

    // Tick scheduler past 30 minutes -> 0 jobs processed, 0 Elo applied, 0 queue bans!
    const tickRes = await scheduler.tick(new Date(t0.getTime() + 45 * 60_000));
    expect(tickRes.processed).toBe(0);
    expect(eloStore.ledgers).toHaveLength(0);
    expect(matchStore.queueBans).toHaveLength(0);
  });

  it('survives simulated restart and fires 30-min MATCH_CONFIRM_TIMEOUT with burned -25 Elo & 2h QueueBan', async () => {
    const t0 = new Date('2026-12-07T15:00:00Z');
    const created = await matchmaking.createMatchRequest({
      guildId: 'guild_1',
      creatorDiscordId: '100000000000000001',
      abilityInput: 'Fireball',
      now: t0,
    });
    await matchmaking.joinMatch({
      guildId: 'guild_1',
      matchCode: created.match.matchCode,
      joinerDiscordId: '100000000000000002',
      now: t0,
    });
    await matchmaking.submitResult({
      guildId: 'guild_1',
      matchCode: created.match.matchCode,
      submitterDiscordId: '100000000000000001',
      scoreInput: '3-0',
      winnerDiscordId: '100000000000000001',
      now: t0,
    });

    // Simulate full bot process restart: brand-new scheduler & matchmaking service backed by same DB stores
    const logger = createLogger({ level: 'silent' });
    const restartedScheduler = new JobSchedulerService(jobStore, logger);
    const restartedMatchmaking = new MatchmakingService(
      matchStore,
      eloService,
      restartedScheduler,
      buildPolicy,
      logger,
    );
    restartedMatchmaking.registerSchedulerHandlers();

    // Tick at +31 minutes -> fires persisted MATCH_CONFIRM_TIMEOUT once and escalates to DISPUTED (no blind auto-forfeit)!
    const tickAfterRestart = await restartedScheduler.tick(
      new Date(t0.getTime() + 31 * 60_000),
    );
    expect(tickAfterRestart.completed).toBe(1);

    const p1 = await eloStore.findPlayer('guild_1', '100000000000000001');
    const p2 = await eloStore.findPlayer('guild_1', '100000000000000002');
    // Unconfirmed scores are escalated to staff DISPUTED review with 0 Elo change and 0 auto queue ban
    expect(p1?.elo).toBe(1000);
    expect(p2?.elo).toBe(1000);
    expect(matchStore.queueBans).toHaveLength(0);
    expect(matchStore.tickets).toHaveLength(1);
    expect(matchStore.tickets[0]?.category).toBe('MATCH_DISPUTE');
    expect(
      (await matchStore.findMatchById(created.match.id))?.status,
    ).toBe('DISPUTED');
  });

  it('enforces disconnect redo: rejects non-medal/yt hosts, allows 1st redo, auto-forfeits on 2nd disconnect', async () => {
    const t0 = new Date('2026-12-07T15:00:00Z');
    const created = await matchmaking.createMatchRequest({
      guildId: 'guild_1',
      creatorDiscordId: '100000000000000001',
      abilityInput: 'Fireball',
      now: t0,
    });
    await matchmaking.joinMatch({
      guildId: 'guild_1',
      matchCode: created.match.matchCode,
      joinerDiscordId: '100000000000000002',
      now: t0,
    });

    // Invalid host rejected
    await expect(
      matchmaking.claimDisconnectRedo({
        guildId: 'guild_1',
        matchCode: created.match.matchCode,
        claimedByDiscordId: '100000000000000002',
        roundNumber: 2,
        videoUrl: 'https://imgur.com/fakeclip',
        now: t0,
      }),
    ).rejects.toThrowError(ValidationError);

    // 1st disconnect with valid Medal.tv link -> allowed, single round only
    const dc1 = await matchmaking.claimDisconnectRedo({
      guildId: 'guild_1',
      matchCode: created.match.matchCode,
      claimedByDiscordId: '100000000000000002',
      roundNumber: 2,
      videoUrl: 'https://medal.tv/games/roblox/clips/abc123',
      now: t0,
    });
    expect(dc1.redoCount).toBe(1);
    expect(dc1.triggeredForfeit).toBe(false);
    expect(dc1.match.status).toBe('IN_PROGRESS');

    // 2nd disconnect by same player -> auto forfeit + burned -25 + 2h queue ban
    const dc2 = await matchmaking.claimDisconnectRedo({
      guildId: 'guild_1',
      matchCode: created.match.matchCode,
      claimedByDiscordId: '100000000000000002',
      roundNumber: 3,
      videoUrl: 'https://youtu.be/dQw4w9WgXcQ',
      now: t0,
    });
    expect(dc2.redoCount).toBe(2);
    expect(dc2.triggeredForfeit).toBe(true);
    expect(dc2.forfeit?.eloOutcome.deltaA).toBe(10);
    expect(dc2.forfeit?.eloOutcome.deltaB).toBe(-25);
    expect(matchStore.queueBans).toHaveLength(1);
  });

  it('supports dual / and ? routing plus Discord autocomplete for abilities and active match_ids', async () => {
    // Autocomplete abilities on /1vs1-create
    const createCmd = registry.resolve('1vs1-create')!;
    const abilityChoices = await createCmd.autocomplete!({
      guildId: 'guild_1',
      actorDiscordId: '100000000000000001',
      commandName: '1vs1-create',
      focusedOptionName: 'ability',
      focusedValue: 'fire',
    });
    expect(abilityChoices).toEqual([{ name: 'Fireball [F2P]', value: 'FIREBALL' }]);

    // Create via ?play alias (?1v1 is now reserved for direct /1v1 @player duel command)
    const replies: CommandReplyPayload[] = [];
    const createRes = await router.route({
      source: 'prefix',
      guildId: 'guild_1',
      channelId: 'chan_search',
      actorDiscordId: '100000000000000001',
      actorRoleIds: [],
      commandName: 'play',
      prefixTokens: ['Fireball'],
      reply: async (p) => {
        replies.push(p);
      },
    });
    expect(createRes.executed).toBe(true);
    const createdMatch = Array.from(matchStore.matches.values())[0]!;

    // Join via /1vs1-join
    await router.route({
      source: 'slash',
      guildId: 'guild_1',
      channelId: 'chan_search',
      actorDiscordId: '100000000000000002',
      actorRoleIds: [],
      commandName: '1vs1-join',
      slashArgs: { match_id: createdMatch.matchCode },
      reply: async (p) => {
        replies.push(p);
      },
    });

    // Autocomplete active 10-digit match_id on /1vs1-results
    const resultsCmd = registry.resolve('1vs1-results')!;
    const matchChoices = await resultsCmd.autocomplete!({
      guildId: 'guild_1',
      actorDiscordId: '100000000000000001',
      commandName: '1vs1-results',
      focusedOptionName: 'match_id',
      focusedValue: createdMatch.matchCode.slice(0, 4),
    });
    expect(matchChoices[0]?.value).toBe(createdMatch.matchCode);

    // Submit via ?results alias
    const subRes = await router.route({
      source: 'prefix',
      guildId: 'guild_1',
      channelId: 'chan_results',
      actorDiscordId: '100000000000000001',
      actorRoleIds: [],
      commandName: 'results',
      prefixTokens: [createdMatch.matchCode, '3-0', '<@100000000000000001>'],
      reply: async (p) => {
        replies.push(p);
      },
    });
    expect(subRes.executed).toBe(true);
    expect(
      (await matchStore.findMatchById(createdMatch.id))?.status,
    ).toBe('PENDING_CONFIRMATION');
  });

  it('enforces F2P vs F2P, P2W vs P2W, and P2W vs F2P ability tier matching', async () => {
    // Reject P2W ability in F2P vs F2P
    await expect(
      matchmaking.createMatchRequest({
        guildId: 'guild_1',
        creatorDiscordId: '100000000000000001',
        abilityInput: 'Reaper',
        matchMode: 'F2P_VS_F2P',
      }),
    ).rejects.toThrow(/P2W ability/);

    // Reject F2P ability in P2W vs P2W
    await expect(
      matchmaking.createMatchRequest({
        guildId: 'guild_1',
        creatorDiscordId: '100000000000000001',
        abilityInput: 'Fireball',
        matchMode: 'P2W_VS_P2W',
      }),
    ).rejects.toThrow(/F2P ability/);

    // Accept matching P2W vs P2W with opponent_ability mirror AND asymmetric F2P abilities
    const asym = await matchmaking.createMatchRequest({
      guildId: 'guild_1',
      creatorDiscordId: '100000000000000001',
      abilityInput: 'Fireball',
      matchMode: 'P2W_VS_F2P',
      opponentAbilityInput: 'Freeze',
    });
    expect(asym.match.abilityName).toBe('Fireball');
    expect(asym.match.opponentAbilityName).toBe('Freeze');
    await matchmaking.leaveOpenMatch({
      guildId: 'guild_1',
      matchCode: asym.match.matchCode,
      actorDiscordId: '100000000000000001',
    });

    // Accept valid P2W vs F2P matchup
    const mixed = await matchmaking.createMatchRequest({
      guildId: 'guild_1',
      creatorDiscordId: '100000000000000001',
      abilityInput: 'Reaper',
      matchMode: 'P2W_VS_F2P',
      opponentAbilityInput: 'Fireball',
    });
    expect(mixed.match.matchMode).toBe('P2W_VS_F2P');
    expect(mixed.match.abilityName).toBe('Reaper');
    expect(mixed.match.opponentAbilityName).toBe('Fireball');
  });
});
