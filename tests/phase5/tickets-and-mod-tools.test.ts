import { describe, it, expect, beforeEach } from 'vitest';
import type {
  EloLedger,
  IntegrityFlag,
  IntegrityFlagStatus,
  Match,
  MatchProofSubmission,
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
  RateLimitError,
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
  generateTicketCode,
} from '../../src/modules/matches/match-utils.js';
import { buildConfirmTimeoutDedupeKey } from '../../src/modules/matches/matchmaking.service.js';
import type {
  CreateIntegrityFlagInput,
  IntegrityStore,
  ProofDuplicateHit,
} from '../../src/modules/integrity/integrity.store.js';
import { IntegrityService } from '../../src/modules/integrity/integrity.service.js';
import type {
  CreateTicketStoreInput,
  TicketStore,
} from '../../src/modules/tickets/ticket.store.js';
import { TicketService } from '../../src/modules/tickets/ticket.service.js';
import type { ModerationStore } from '../../src/modules/moderation/moderation.store.js';
import { ModerationService } from '../../src/modules/moderation/moderation.service.js';
import { CommandRegistry } from '../../src/bot/commands/registry.js';
import { HybridCommandRouter } from '../../src/bot/commands/router.js';
import type { CommandReplyPayload } from '../../src/bot/commands/types.js';
import { createPhase5Commands } from '../../src/bot/commands/moderation/moderation.commands.js';

class SharedPhase5MemoryDb
  implements
    AuditLogStore,
    ScheduledJobStore,
    EloStore,
    IntegrityStore,
    TicketStore,
    ModerationStore
{
  public audits: StaffAuditLog[] = [];
  public jobs = new Map<string, ScheduledJob>();
  public players = new Map<string, PlayerProfile>();
  public ledgers: EloLedger[] = [];
  public matches = new Map<string, Match>();
  public proofs: MatchProofSubmission[] = [];
  public flags: IntegrityFlag[] = [];
  public tickets = new Map<string, Ticket>();
  public queueBans: QueueBan[] = [];
  public pairLocks: PairLock[] = [];
  public ranks: RankTierDefinition[] = getDefaultRankDefinitions();
  private seq = 1;

  seedPlayer(guildId: string, discordId: string, elo = 1000): PlayerProfile {
    const now = new Date('2026-12-07T12:00:00Z');
    const rank = resolveRankForElo(elo, this.ranks);
    const p: PlayerProfile = {
      id: `p_${this.seq++}`,
      guildId,
      discordId,
      robloxUserId: `${200000 + this.seq}`,
      robloxUsername: `Rbx_${discordId}`,
      robloxDisplayName: `Rbx_${discordId}`,
      robloxAvatarUrl: null,
      robloxAccountCreatedAt: new Date('2023-01-01T00:00:00Z'),
      isVerified: true,
      verifiedAt: now,
      underageFlagged: false,
      unlinkedAt: null,
      relinkCooldownUntil: null,
      verificationOverriddenBy: null,
      verificationOverrideReason: null,
      verificationOverriddenAt: null,
      elo,
      peakElo: elo,
      currentRankCode: rank.code,
      peakRankCode: rank.code,
      rankedMatchesPlayed: 15,
      wins: 8,
      losses: 7,
      draws: 0,
      battleWins: 0,
      battleLosses: 0,
      currentWinStreak: 0,
      bestWinStreak: 3,
      streakStartedAt: null,
      lastStreakBrokenByDiscordId: null,
      kingslayerCount: 0,
      lastKingslayerAt: null,
      lastMatchAt: now,
      region: null,
      regionMode: 'BALANCED',
      regionUpdatedAt: null,
      createdAt: now,
      updatedAt: now,
    };
    this.players.set(`${guildId}:${discordId}`, p);
    return { ...p };
  }

  seedMatch(overrides: Partial<Match>): Match {
    const now = new Date('2026-12-07T15:00:00Z');
    const id = overrides.id ?? `m_${this.seq++}`;
    const m: Match = {
      id,
      matchCode: overrides.matchCode ?? `${4829100000 + this.seq}`,
      guildId: overrides.guildId ?? 'guild_1',
      seasonNumber: 1,
      status: overrides.status ?? 'PENDING_CONFIRMATION',
      matchMode: overrides.matchMode ?? 'F2P_VS_F2P',
      abilityCode: 'FIREBALL',
      abilityName: 'Fireball',
      opponentAbilityCode: null,
      opponentAbilityName: null,
      creatorDiscordId: overrides.playerADiscordId ?? '100000000000000001',
      playerADiscordId: overrides.playerADiscordId ?? '100000000000000001',
      playerBDiscordId: overrides.playerBDiscordId ?? '100000000000000002',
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
      submittedByDiscordId: overrides.playerADiscordId ?? '100000000000000001',
      confirmedByDiscordId: null,
      pointsA: 3,
      pointsB: 0,
      winnerDiscordId: overrides.playerADiscordId ?? '100000000000000001',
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
      confirmDeadlineAt: new Date(now.getTime() + 30 * 60_000),
      confirmTimerPaused: false,
      startedAt: new Date(now.getTime() - 300_000),
      submittedAt: now,
      completedAt: null,
      createdAt: now,
      updatedAt: now,
    };
    this.matches.set(id, m);
    return { ...m };
  }

  // AuditLogStore
  async create(entry: RecordAuditInput): Promise<StaffAuditLog> {
    const saved: StaffAuditLog = {
      id: `aud_${this.seq++}`,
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
    this.audits.push(saved);
    return saved;
  }
  async countRecentAllowedPenalties(
    guildId: string,
    actorDiscordId: string,
    since: Date,
  ): Promise<number> {
    return this.audits.filter(
      (a) =>
        a.guildId === guildId &&
        a.actorDiscordId === actorDiscordId &&
        a.isPenaltyAction &&
        a.allowed &&
        a.createdAt >= since,
    ).length;
  }

  // ScheduledJobStore
  async upsertJob(input: ScheduleJobInput): Promise<ScheduledJob> {
    const now = new Date();
    const job: ScheduledJob = {
      id: `job_${this.seq++}`,
      dedupeKey: input.dedupeKey,
      guildId: input.guildId,
      jobType: input.jobType,
      status: 'PENDING',
      runAt: input.runAt,
      payloadJson: input.payload as Prisma.JsonValue,
      attempts: 0,
      maxAttempts: 5,
      lastError: null,
      lockedAt: null,
      completedAt: null,
      createdAt: now,
      updatedAt: now,
    };
    this.jobs.set(job.id, job);
    return job;
  }
  async cancelByDedupeKey(dedupeKey: string): Promise<boolean> {
    for (const j of this.jobs.values()) {
      if (j.dedupeKey === dedupeKey && j.status === 'PENDING') {
        j.status = 'CANCELLED';
        return true;
      }
    }
    return false;
  }
  async recoverStaleRunningJobs(): Promise<number> {
    return 0;
  }
  async findDuePendingJobs(now: Date, limit: number): Promise<ScheduledJob[]> {
    return Array.from(this.jobs.values())
      .filter((j) => j.status === 'PENDING' && j.runAt <= now)
      .slice(0, limit);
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
      j.completedAt = now;
    }
  }
  async rescheduleForRetry(): Promise<void> {}
  async markFailed(): Promise<void> {}
  async countPendingJobs(): Promise<number> {
    return Array.from(this.jobs.values()).filter((j) => j.status === 'PENDING').length;
  }

  // EloStore
  async getRankDefinitions(): Promise<RankTierDefinition[]> {
    return this.ranks;
  }
  async findPlayer(guildId: string, discordId: string): Promise<PlayerProfile | null> {
    return this.players.get(`${guildId}:${discordId}`) ?? null;
  }
  async findOrCreatePlayer(guildId: string, discordId: string): Promise<PlayerProfile> {
    return (await this.findPlayer(guildId, discordId)) ?? this.seedPlayer(guildId, discordId);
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
        lastMatchAt: m.lastMatchAt,
        updatedAt: m.lastMatchAt,
      };
      this.players.set(`${params.guildId}:${m.discordId}`, next);
      return { ...next };
    };
    const profileA = updateP(params.playerAMutation);
    const profileB = updateP(params.playerBMutation);
    const ledgerA: EloLedger = { id: `l_${this.seq++}`, ...params.ledgerA, actorRole: params.ledgerA.actorRole ?? null, createdAt: new Date() };
    const ledgerB: EloLedger = { id: `l_${this.seq++}`, ...params.ledgerB, actorRole: params.ledgerB.actorRole ?? null, createdAt: new Date() };
    this.ledgers.push(ledgerA, ledgerB);
    return { alreadyApplied: false, profileA, profileB, ledgerA, ledgerB };
  }
  async commitStaffAdjustmentTx(): Promise<{ profile: PlayerProfile; ledger: EloLedger }> {
    throw new Error('unused');
  }
  async sumLedgerDeltaSince(guildId: string, discordId: string, since: Date) {
    return this.ledgers
      .filter((l) => l.guildId === guildId && l.discordId === discordId && l.createdAt >= since)
      .reduce((acc, r) => acc + r.delta, 0);
  }
  async countCompletedMatchesBetweenSince(): Promise<number> {
    return 0;
  }
  async listLedgerEntries() {
    return { items: [], total: 0 };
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

  // IntegrityStore
  async findDuplicateVideoProof(
    guildId: string,
    normalizedUrl: string,
  ): Promise<ProofDuplicateHit | null> {
    const found = this.proofs.find(
      (p) => p.guildId === guildId && p.videoUrlNormalized === normalizedUrl,
    );
    return found
      ? {
          source: 'MATCH_PROOF',
          matchId: found.matchId,
          submittedByDiscordId: found.submittedByDiscordId,
          videoUrl: found.videoUrl,
        }
      : null;
  }
  async createFlag(input: CreateIntegrityFlagInput): Promise<IntegrityFlag> {
    const f: IntegrityFlag = {
      id: `flg_${this.seq++}`,
      guildId: input.guildId,
      matchId: input.matchId ?? null,
      flagType: input.flagType,
      severity: input.severity,
      status: 'OPEN',
      primaryDiscordId: input.primaryDiscordId,
      secondaryDiscordId: input.secondaryDiscordId ?? null,
      summary: input.summary,
      metadataJson: input.metadata as Prisma.JsonValue,
      reviewedByDiscordId: null,
      reviewedAt: null,
      createdAt: new Date(),
    };
    this.flags.push(f);
    return { ...f };
  }
  async listFlags(guildId: string, status?: IntegrityFlagStatus, limit = 20) {
    return this.flags
      .filter((f) => f.guildId === guildId && (!status || f.status === status))
      .slice(0, limit);
  }
  async findFlagById(flagId: string) {
    return this.flags.find((f) => f.id === flagId) ?? null;
  }
  async resolveFlag(
    flagId: string,
    status: 'REVIEWED' | 'DISMISSED' | 'ACTIONED',
    reviewerDiscordId: string,
    note: string,
    now: Date,
  ) {
    const f = this.flags.find((x) => x.id === flagId)!;
    f.status = status;
    f.reviewedByDiscordId = reviewerDiscordId;
    f.reviewedAt = now;
    f.metadataJson = { resolutionNote: note } as Prisma.JsonValue;
    return { ...f };
  }
  async upsertDailyPairHistory(): Promise<never> {
    throw new Error('unused');
  }
  async listPairHistorySince() {
    return [];
  }
  async countActivePlayersInRankRange() {
    return 10;
  }
  async findActivePairLock() {
    return null;
  }
  async createAutoPairLock(): Promise<never> {
    throw new Error('unused');
  }
  async listRecentCompletedMatchesBetween() {
    return [];
  }
  async listRecentCompletedMatchesForPlayer() {
    return [];
  }

  // TicketStore
  async createTicket(input: CreateTicketStoreInput): Promise<Ticket> {
    const now = new Date();
    const t: Ticket = {
      id: `tkt_${this.seq++}`,
      ticketCode: generateTicketCode(),
      guildId: input.guildId,
      matchId: input.matchId,
      openerDiscordId: input.openerDiscordId,
      againstDiscordId: input.againstDiscordId,
      category: input.category,
      status: 'OPEN',
      threadId: null,
      claimedByDiscordId: null,
      description: input.description,
      resolutionSummary: null,
      resolvedByDiscordId: null,
      resolvedAt: null,
      transcriptPosted: false,
      transcriptMessageId: null,
      createdAt: now,
      updatedAt: now,
    };
    this.tickets.set(t.id, t);
    return { ...t };
  }
  async findTicketByCode(guildId: string, ticketCode: string): Promise<Ticket | null> {
    for (const t of this.tickets.values()) {
      if (
        t.guildId === guildId &&
        t.ticketCode.toLowerCase() === ticketCode.trim().toLowerCase()
      ) {
        return { ...t };
      }
    }
    return null;
  }
  async findOpenTicketForMatch(matchId: string) {
    for (const t of this.tickets.values()) {
      if (t.matchId === matchId && (t.status === 'OPEN' || t.status === 'CLAIMED')) {
        return { ...t };
      }
    }
    return null;
  }
  async attachTicketThread(ticketId: string, threadId: string) {
    const t = this.tickets.get(ticketId)!;
    t.threadId = threadId;
    return { ...t };
  }
  async claimTicket(ticketId: string, staffDiscordId: string) {
    const t = this.tickets.get(ticketId)!;
    t.status = 'CLAIMED';
    t.claimedByDiscordId = staffDiscordId;
    return { ...t };
  }
  async closeTicket(
    ticketId: string,
    staffDiscordId: string,
    resolutionSummary: string,
    now: Date,
  ) {
    const t = this.tickets.get(ticketId)!;
    t.status = 'CLOSED';
    t.resolvedByDiscordId = staffDiscordId;
    t.resolutionSummary = resolutionSummary;
    t.resolvedAt = now;
    return { ...t };
  }
  async findMatchByCode(guildId: string, matchCode: string) {
    for (const m of this.matches.values()) {
      if (m.guildId === guildId && m.matchCode === matchCode.trim()) {
        return { ...m };
      }
    }
    return null;
  }
  async findMatchById(matchId: string) {
    return this.matches.get(matchId) ?? null;
  }
  async freezeMatchForTicket(matchId: string) {
    const m = this.matches.get(matchId)!;
    m.status = 'DISPUTED';
    m.confirmTimerPaused = true;
    return { ...m };
  }
  async recordMatchProof(params: {
    matchId: string;
    guildId: string;
    submittedByDiscordId: string;
    isPlayerA: boolean | null;
    videoUrl: string;
    videoUrlNormalized: string;
    host: string;
  }) {
    const sub: MatchProofSubmission = {
      id: `prf_${this.seq++}`,
      matchId: params.matchId,
      guildId: params.guildId,
      submittedByDiscordId: params.submittedByDiscordId,
      videoUrl: params.videoUrl,
      videoUrlNormalized: params.videoUrlNormalized,
      host: params.host,
      createdAt: new Date(),
    };
    this.proofs.push(sub);
    return sub;
  }
  async closeOpenTicketsForMatch(
    matchId: string,
    staffDiscordId: string,
    summary: string,
    now: Date,
  ) {
    let count = 0;
    for (const t of this.tickets.values()) {
      if (t.matchId === matchId && (t.status === 'OPEN' || t.status === 'CLAIMED')) {
        t.status = 'RESOLVED';
        t.resolvedByDiscordId = staffDiscordId;
        t.resolutionSummary = summary;
        t.resolvedAt = now;
        count += 1;
      }
    }
    return count;
  }

  // ModerationStore
  async listReviewableMatches(guildId: string, limit: number) {
    return Array.from(this.matches.values())
      .filter(
        (m) =>
          m.guildId === guildId &&
          (m.status === 'DISPUTED' || m.status === 'UNDER_REVIEW'),
      )
      .slice(0, limit);
  }
  async updateMatchResolved(params: {
    matchId: string;
    status: 'COMPLETED' | 'CANCELLED' | 'FORFEITED';
    pointsA?: number | null;
    pointsB?: number | null;
    winnerDiscordId?: string | null;
    playerAEloAfter?: number | null;
    playerBEloAfter?: number | null;
    playerAEloDelta?: number | null;
    playerBEloDelta?: number | null;
    now: Date;
  }) {
    const m = this.matches.get(params.matchId)!;
    m.status = params.status;
    m.completedAt = params.now;
    if (params.pointsA !== undefined) m.pointsA = params.pointsA;
    if (params.pointsB !== undefined) m.pointsB = params.pointsB;
    if (params.winnerDiscordId !== undefined) m.winnerDiscordId = params.winnerDiscordId;
    if (params.playerAEloAfter !== undefined) m.playerAEloAfter = params.playerAEloAfter;
    if (params.playerBEloAfter !== undefined) m.playerBEloAfter = params.playerBEloAfter;
    return { ...m };
  }
  async createQueueBan(params: {
    guildId: string;
    targetDiscordId: string;
    issuedByDiscordId: string;
    reason: string;
    matchId?: string | null;
    expiresAt: Date;
  }) {
    const ban: QueueBan = {
      id: `qb_${this.seq++}`,
      guildId: params.guildId,
      targetDiscordId: params.targetDiscordId,
      issuedByDiscordId: params.issuedByDiscordId,
      isSystemAuto: false,
      reason: params.reason,
      matchId: params.matchId ?? null,
      expiresAt: params.expiresAt,
      revokedAt: null,
      revokedByDiscordId: null,
      revokeReason: null,
      createdAt: new Date(),
    };
    this.queueBans.push(ban);
    return { ...ban };
  }
  async revokeActiveQueueBans(params: {
    guildId: string;
    targetDiscordId: string;
    revokedByDiscordId: string;
    revokeReason: string;
    now: Date;
  }) {
    let count = 0;
    for (const b of this.queueBans) {
      if (
        b.guildId === params.guildId &&
        b.targetDiscordId === params.targetDiscordId &&
        b.revokedAt === null &&
        b.expiresAt > params.now
      ) {
        b.revokedAt = params.now;
        b.revokedByDiscordId = params.revokedByDiscordId;
        b.revokeReason = params.revokeReason;
        count += 1;
      }
    }
    return count;
  }
  async createPairLock(params: {
    guildId: string;
    playerADiscordId: string;
    playerBDiscordId: string;
    issuedByDiscordId: string;
    reason: string;
    expiresAt: Date;
  }) {
    const [low, high] = canonicalPair(
      params.playerADiscordId,
      params.playerBDiscordId,
    );
    const lock: PairLock = {
      id: `pl_${this.seq++}`,
      guildId: params.guildId,
      playerLowDiscordId: low,
      playerHighDiscordId: high,
      reason: params.reason,
      isAutoApplied: false,
      issuedByDiscordId: params.issuedByDiscordId,
      expiresAt: params.expiresAt,
      revokedAt: null,
      revokedByDiscordId: null,
      revokeReason: null,
      createdAt: new Date(),
    };
    this.pairLocks.push(lock);
    return { ...lock };
  }
  async revokeActivePairLocks(params: {
    guildId: string;
    playerADiscordId: string;
    playerBDiscordId: string;
    revokedByDiscordId: string;
    revokeReason: string;
    now: Date;
  }) {
    const [low, high] = canonicalPair(
      params.playerADiscordId,
      params.playerBDiscordId,
    );
    let count = 0;
    for (const l of this.pairLocks) {
      if (
        l.guildId === params.guildId &&
        l.playerLowDiscordId === low &&
        l.playerHighDiscordId === high &&
        l.revokedAt === null &&
        l.expiresAt > params.now
      ) {
        l.revokedAt = params.now;
        l.revokedByDiscordId = params.revokedByDiscordId;
        l.revokeReason = params.revokeReason;
        count += 1;
      }
    }
    return count;
  }
  async resolveOpenTicketsForMatch(
    matchId: string,
    staffDiscordId: string,
    summary: string,
    now: Date,
  ) {
    return this.closeOpenTicketsForMatch(matchId, staffDiscordId, summary, now);
  }
  async getPlayerInvestigationRecords(params: {
    guildId: string;
    discordId: string;
    now: Date;
  }) {
    return {
      frequentOpponents: [
        { opponentDiscordId: '100000000000000002', matches24h: 2, matches7d: 5 },
      ],
      queueBans: this.queueBans.filter(
        (b) => b.targetDiscordId === params.discordId,
      ),
      activePairLocks: this.pairLocks.filter(
        (l) =>
          l.revokedAt === null &&
          l.expiresAt > params.now &&
          (l.playerLowDiscordId === params.discordId ||
            l.playerHighDiscordId === params.discordId),
      ),
      integrityFlags: this.flags.filter(
        (f) =>
          f.primaryDiscordId === params.discordId ||
          f.secondaryDiscordId === params.discordId,
      ),
      tickets: Array.from(this.tickets.values()).filter(
        (t) =>
          t.openerDiscordId === params.discordId ||
          t.againstDiscordId === params.discordId,
      ),
    };
  }
}

describe('Phase 5: Dispute Tickets, /match-resolve & Zero-Trust Mod Commands', () => {
  let db: SharedPhase5MemoryDb;
  let ticketService: TicketService;
  let moderationService: ModerationService;
  let scheduler: JobSchedulerService;
  let router: HybridCommandRouter;
  const memberRoles = new Map<string, string[]>();

  beforeEach(() => {
    db = new SharedPhase5MemoryDb();
    memberRoles.clear();
    memberRoles.set('mod_1', ['role_mod']);
    memberRoles.set('mod_2', ['role_mod']);
    memberRoles.set('founder_1', []);

    const logger = createLogger({ level: 'silent' });
    const auditService = new StaffAuditService(db, logger);
    const rbacService = new RbacService(auditService);
    scheduler = new JobSchedulerService(db, logger);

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

    const eloService = new EloService(
      db,
      rankSync,
      streakService,
      rbacService,
      auditService,
      async (guildId) => ({
        guildId,
        currentSeasonNumber: 1,
        leaverPenaltyTotalElo: 25,
        streakConfig: {
          streaksChannelId: null,
          streakMilestones: [3, 5, 7],
          streakBreakerThreshold: 5,
          drawResetsStreak: false,
        },
        rbacPolicy: {
          guildId,
          founderIds: ['founder_1'],
          moderatorRoleIds: ['role_mod'],
          modMaxPenaltiesPerHour: 2,
        },
      }),
    );

    const integrityService = new IntegrityService(
      db,
      async (guildId) => ({
        guildId,
        staffAlertsChannelId: 'chan_alerts',
        minMatchDurationSeconds: 90,
        pairFarmingDailyThreshold: 3,
        pairFarmingConsecutiveDays: 3,
        pairFarmingWindowDays: 7,
        pairFarmingWindowMinDays: 4,
        pairLockDurationDays: 7,
        smallPoolActiveThreshold: 8,
        activePlayerWindowDays: 14,
        autoApplyPairLock: true,
      }),
      { sendAlertEmbed: async () => undefined },
      logger,
    );

    ticketService = new TicketService(
      db,
      integrityService,
      scheduler,
      rbacService,
      auditService,
      async (guildId) => ({
        guildId,
        ticketsChannelId: 'chan_tickets',
        moderatorRoleIds: ['role_mod'],
        allowedVideoHosts: ['medal.tv', 'youtube.com', 'youtu.be'],
        rbacPolicy: {
          guildId,
          founderIds: ['founder_1'],
          moderatorRoleIds: ['role_mod'],
          modMaxPenaltiesPerHour: 2,
        },
      }),
    );

    moderationService = new ModerationService(
      db,
      eloService,
      integrityService,
      scheduler,
      rbacService,
      auditService,
      async (guildId) => ({
        guildId,
        leaverQueueBanMinutes: 120,
        rbacPolicy: {
          guildId,
          founderIds: ['founder_1'],
          moderatorRoleIds: ['role_mod'],
          modMaxPenaltiesPerHour: 2,
        },
      }),
      async (_guildId, discordId) => memberRoles.get(discordId) ?? [],
    );

    const registry = new CommandRegistry();
    registry.registerMany(
      createPhase5Commands({ ticketService, moderationService }),
    );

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
          modMaxPenaltiesPerHour: 2,
        },
        staffChannelIds: new Set(['chan_staff_mod']),
      }),
    });

    db.seedPlayer('guild_1', '100000000000000001', 1000);
    db.seedPlayer('guild_1', '100000000000000002', 1000);
    db.seedPlayer('guild_1', '100000000000000003', 1000);
  });

  it('runs full dispute lifecycle: ticket pauses 30m timer -> claim -> proof (dup rejected) -> match-resolve -> close', async () => {
    const match = db.seedMatch({
      matchCode: '4829105731',
      status: 'PENDING_CONFIRMATION',
    });

    // Schedule pending 30m timeout job for this match
    await scheduler.schedule({
      dedupeKey: buildConfirmTimeoutDedupeKey(match.id),
      guildId: 'guild_1',
      jobType: 'MATCH_CONFIRM_TIMEOUT',
      runAt: new Date(Date.now() + 30 * 60_000),
      payload: { matchId: match.id },
    });

    // 1. Player opens ticket linked to match -> pauses 30m timer & freezes match as DISPUTED
    const created = await ticketService.createTicket({
      guildId: 'guild_1',
      openerDiscordId: '100000000000000002',
      category: 'MATCH_DISPUTE',
      description: 'he reported 3-0 when i won 2-1',
      matchCode: '4829105731',
    });
    expect(created.matchFrozen).toBe(true);
    expect((await db.findMatchById(match.id))?.status).toBe('DISPUTED');
    expect(await db.countPendingJobs()).toBe(0); // 30m timer cancelled!

    // 2. Mod claims ticket
    const claimed = await ticketService.claimTicket({
      guildId: 'guild_1',
      ticketCode: created.ticket.ticketCode,
      actor: { discordId: 'mod_1', roleIds: ['role_mod'] },
    });
    expect(claimed.status).toBe('CLAIMED');

    // 3. Proof upload rejects non-medal/yt hosts, accepts valid Medal.tv clip, rejects duplicate clip!
    await expect(
      ticketService.submitTicketProof({
        guildId: 'guild_1',
        ticketCode: created.ticket.ticketCode,
        submitterDiscordId: '100000000000000002',
        submitterRoleIds: [],
        videoUrl: 'https://imgur.com/badclip',
      }),
    ).rejects.toThrowError(ValidationError);

    await ticketService.submitTicketProof({
      guildId: 'guild_1',
      ticketCode: created.ticket.ticketCode,
      submitterDiscordId: '100000000000000002',
      submitterRoleIds: [],
      videoUrl: 'https://medal.tv/games/roblox/clips/proofclip01',
    });

    await expect(
      ticketService.submitTicketProof({
        guildId: 'guild_1',
        ticketCode: created.ticket.ticketCode,
        submitterDiscordId: '100000000000000001',
        submitterRoleIds: [],
        videoUrl: 'https://medal.tv/clips/proofclip01',
      }),
    ).rejects.toThrowError(ConflictError);

    // 4. Mod resolves match via forfeit_a (fake reporter!) with burned -25 Elo + 24h queue ban
    const resolved = await moderationService.resolveMatch({
      guildId: 'guild_1',
      actor: { discordId: 'mod_1', roleIds: ['role_mod'] },
      matchCode: '4829105731',
      action: 'forfeit_a',
      reason: 'Clip proved Player A submitted fake 3-0 score',
      queueBanHours: 24,
    });

    expect(resolved.match.status).toBe('FORFEITED');
    expect(resolved.eloOutcome?.deltaA).toBe(-25); // burned penalty
    expect(resolved.eloOutcome?.deltaB).toBe(10); // normal 3-0 gain, no extra penalty transferred
    expect(resolved.queueBan?.targetDiscordId).toBe('100000000000000001');
    expect(resolved.ticketsClosed).toBe(1);

    // Also verify enforce_score and void actions on separate disputed matches
    const mScore = db.seedMatch({ matchCode: '4829105732', status: 'DISPUTED' });
    const scoreRes = await moderationService.resolveMatch({
      guildId: 'guild_1',
      actor: { discordId: 'founder_1', roleIds: [] },
      matchCode: mScore.matchCode,
      action: 'enforce_score',
      scoreInput: '2-1',
      winnerDiscordId: '100000000000000002',
      reason: 'Verified 2-1 win from both clips',
    });
    expect(scoreRes.match.status).toBe('COMPLETED');
    expect(scoreRes.eloOutcome?.deltaB).toBeGreaterThan(0);

    const mVoid = db.seedMatch({ matchCode: '4829105733', status: 'UNDER_REVIEW' });
    const voidRes = await moderationService.resolveMatch({
      guildId: 'guild_1',
      actor: { discordId: 'mod_1', roleIds: ['role_mod'] },
      matchCode: mVoid.matchCode,
      action: 'void',
      reason: 'Roblox server crashed mid-match for both players',
    });
    expect(voidRes.match.status).toBe('CANCELLED');
    expect(voidRes.eloOutcome).toBeUndefined();
  });

  it('enforces Zero-Trust RBAC (no Founder/equal/self bans, hourly mod rate limit, immutable StaffAuditLog)', async () => {
    // Mod cannot ban Founder, equal Mod, or self
    await expect(
      moderationService.issueQueueBan({
        guildId: 'guild_1',
        actor: { discordId: 'mod_1', roleIds: ['role_mod'] },
        targetDiscordId: 'founder_1',
        durationHours: 2,
        reason: 'Trying to ban founder',
      }),
    ).rejects.toThrowError(AuthorizationError);

    await expect(
      moderationService.issueQueueBan({
        guildId: 'guild_1',
        actor: { discordId: 'mod_1', roleIds: ['role_mod'] },
        targetDiscordId: 'mod_2',
        durationHours: 2,
        reason: 'Trying to ban equal mod',
      }),
    ).rejects.toThrowError(AuthorizationError);

    await expect(
      moderationService.issueQueueBan({
        guildId: 'guild_1',
        actor: { discordId: 'mod_1', roleIds: ['role_mod'] },
        targetDiscordId: 'mod_1',
        durationHours: 2,
        reason: 'Trying to self ban',
      }),
    ).rejects.toThrowError(AuthorizationError);

    // Mod hourly penalty limit (configured to 2/hr in this test): 1st & 2nd succeed, 3rd hits RateLimitError
    await moderationService.issueQueueBan({
      guildId: 'guild_1',
      actor: { discordId: 'mod_1', roleIds: ['role_mod'] },
      targetDiscordId: '100000000000000001',
      durationHours: 2,
      reason: 'Penalty one valid reason',
    });
    await moderationService.issueQueueBan({
      guildId: 'guild_1',
      actor: { discordId: 'mod_1', roleIds: ['role_mod'] },
      targetDiscordId: '100000000000000002',
      durationHours: 2,
      reason: 'Penalty two valid reason',
    });
    await expect(
      moderationService.issueQueueBan({
        guildId: 'guild_1',
        actor: { discordId: 'mod_1', roleIds: ['role_mod'] },
        targetDiscordId: '100000000000000003',
        durationHours: 2,
        reason: 'Penalty three exceeds hourly limit',
      }),
    ).rejects.toThrowError(RateLimitError);

    // Every denied + allowed action was recorded in StaffAuditLog
    expect(db.audits.length).toBeGreaterThanOrEqual(6);
  });

  it('blocks sensitiveStaffOnly Phase 5 commands via ? in public channels and routes them via / & staff channels', async () => {
    const staffCommands = [
      { name: 'match-resolve', tokens: ['4829105731', 'void', 'testreason'] },
      { name: 'queue-ban', tokens: ['<@100000000000000001>', '2', 'left', 'match'] },
      {
        name: 'pair-lock',
        tokens: ['<@100000000000000001>', '<@100000000000000002>', '7', 'farming', 'test'],
      },
      { name: 'alerts', tokens: [] },
      { name: 'investigate', tokens: ['<@100000000000000001>'] },
    ];

    for (const cmd of staffCommands) {
      const replies: CommandReplyPayload[] = [];
      const blocked = await router.route({
        source: 'prefix',
        guildId: 'guild_1',
        channelId: 'chan_public_general',
        actorDiscordId: 'mod_1',
        actorRoleIds: ['role_mod'],
        commandName: cmd.name,
        prefixTokens: cmd.tokens,
        reply: async (p) => {
          replies.push(p);
        },
      });

      expect(blocked.executed).toBe(false);
      expect(blocked.blockedReason).toBe(
        'SENSITIVE_STAFF_PREFIX_PUBLIC_CHANNEL_BLOCKED',
      );
    }

    // Allowed via / slash (forces ephemeral: true) for /player-investigate
    const slashReplies: CommandReplyPayload[] = [];
    const invRes = await router.route({
      source: 'slash',
      guildId: 'guild_1',
      channelId: 'chan_public_general',
      actorDiscordId: 'mod_1',
      actorRoleIds: ['role_mod'],
      commandName: 'player-investigate',
      slashArgs: { member: '100000000000000001' },
      reply: async (p) => {
        slashReplies.push(p);
      },
    });
    expect(invRes.executed).toBe(true);
    expect(slashReplies[0]?.ephemeral).toBe(true);
    expect(JSON.stringify(slashReplies[0]?.embeds?.[0]?.toJSON())).toContain(
      'staff player dossier',
    );

    // Allowed via ? prefix inside locked staff channel for ?pair-lock & ?pair-unlock
    const staffReplies: CommandReplyPayload[] = [];
    const lockRes = await router.route({
      source: 'prefix',
      guildId: 'guild_1',
      channelId: 'chan_staff_mod',
      actorDiscordId: 'mod_1',
      actorRoleIds: ['role_mod'],
      commandName: 'pair-lock',
      prefixTokens: [
        '<@100000000000000001>',
        '<@100000000000000002>',
        '7',
        'manual',
        'farming',
        'lock',
      ],
      reply: async (p) => {
        staffReplies.push(p);
      },
    });
    expect(lockRes.executed).toBe(true);
    expect(db.pairLocks).toHaveLength(1);
  });
});
