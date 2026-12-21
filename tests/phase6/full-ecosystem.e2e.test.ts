import { describe, it, expect, beforeEach } from 'vitest';
import type {
  AbilityOption,
  EloLedger,
  GuildConfig,
  IntegrityFlag,
  Match,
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
} from '../../src/modules/matches/match-utils.js';
import type {
  CreateOpenMatchInput,
  ForfeitTransitionInput,
  JoinMatchAtomicInput,
  MatchStore,
  RecordDisconnectRedoInput,
  SubmitResultAtomicInput,
} from '../../src/modules/matches/match.store.js';
import { MatchmakingService } from '../../src/modules/matches/matchmaking.service.js';
import type {
  CreateIntegrityFlagInput,
  IntegrityStore,
} from '../../src/modules/integrity/integrity.store.js';
import { IntegrityService } from '../../src/modules/integrity/integrity.service.js';
import type {
  AdminStore,
  SeasonRolloverPlayerMutation,
} from '../../src/modules/admin/admin.store.js';
import {
  AdminService,
  computeSeasonSoftResetElo,
  type GuildProvisioningAdapter,
} from '../../src/modules/admin/admin.service.js';
import { DEFAULT_ABILITY_POOL } from '../../src/modules/guild/guild-config.service.js';

class FullEcosystemMemoryDb
  implements
    AuditLogStore,
    ScheduledJobStore,
    EloStore,
    MatchStore,
    IntegrityStore,
    AdminStore
{
  public guildConfig: GuildConfig;
  public ranks: RankTierDefinition[] = getDefaultRankDefinitions();
  public abilities: AbilityOption[] = DEFAULT_ABILITY_POOL.map((a, idx) => ({
    id: `ab_${idx + 1}`,
    guildId: 'guild_e2e',
    code: a.code,
    name: a.name,
    tier: a.tier,
    isEnabled: true,
    createdAt: new Date(),
    updatedAt: new Date(),
  }));
  public players = new Map<string, PlayerProfile>();
  public matches = new Map<string, Match>();
  public ledgers: EloLedger[] = [];
  public jobs = new Map<string, ScheduledJob>();
  public flags: IntegrityFlag[] = [];
  public queueBans: QueueBan[] = [];
  public pairLocks: PairLock[] = [];
  public tickets: Ticket[] = [];
  public audits: StaffAuditLog[] = [];
  public snapshots: Array<{ seasonNumber: number; discordId: string; finalElo: number; peakElo: number }> = [];
  public streakEmbeds: string[] = [];
  public memberRoles = new Map<string, Set<string>>();
  private seq = 1;

  constructor() {
    const now = new Date('2026-12-07T12:00:00Z');
    this.guildConfig = {
      id: 'cfg_1',
      guildId: 'guild_e2e',
      commandPrefix: '?',
      founderIds: ['founder_1', 'founder_2'],
      moderatorRoleIds: ['role_mod'],
      verifiedRoleId: 'role_verified',
      maxRoleId: null,
      lockedRoleId: null,
      quarantineRoleId: null,
      quarantinedRoleId: null,
      welcomeChannelId: null,
      verificationChannelId: null,
      rulesChannelId: null,
      doNotTypeChannelId: null,
      searchChannelId: null,
      searchPanelMessageId: null,
      duelChannelId: null,
      resultsChannelId: null,
    clipsChannelId: null,
    requireModClipApproval: false,
      streaksChannelId: 'chan_streaks',
      leaderboardChannelId: null,
      botCommandsChannelId: null,
      ticketsChannelId: null,
      ticketLogsChannelId: null,
      honeypotChannelId: null,
      staffAlertsChannelId: 'chan_staff_alerts',
      staffAuditLogChannelId: null,
      staffSecurityAlertsChannelId: null,
      staffModChatChannelId: null,
      messageLogChannelId: null,
      minRobloxAccountAgeDays: 30,
      blockUnderageRobloxAccounts: true,
      relinkCooldownHours: 24,
      confirmTimeoutMinutes: 30,
      leaverPenaltyTotalElo: 25,
      leaverQueueBanMinutes: 120,
      randomAuditPercent: 0,
      requireVideoOnEveryMatch: false,
      allowedVideoHosts: ['medal.tv', 'youtube.com', 'youtu.be'],
      streakMilestones: [3, 5, 7, 10],
      streakBreakerThreshold: 5,
      drawResetsStreak: false,
      minMatchDurationSeconds: 90,
      pairFarmingDailyThreshold: 3,
      pairFarmingConsecutiveDays: 3,
      pairFarmingWindowDays: 7,
      pairFarmingWindowMinDays: 4,
      pairLockDurationDays: 7,
      smallPoolActiveThreshold: 8,
      activePlayerWindowDays: 14,
      autoApplyPairLock: true,
      modMaxPenaltiesPerHour: 5,
      minDiscordAccountAgeDays: 7,
      raidJoinThreshold: 6,
      raidJoinWindowSeconds: 15,
      lockdownActive: false,
      antiNukeEnabled: true,
      antiNukeLockdownEnabled: false,
      antiNukeWindowSeconds: 60,
      antiNukeDeleteThreshold: 3,
      antiNukeBanKickThreshold: 3,
      antiNukeWebhookThreshold: 2,
      currentSeasonNumber: 1,
      createdAt: now,
      updatedAt: now,
    };
  }

  seedVerifiedPlayer(
    discordId: string,
    overrides: Partial<PlayerProfile> = {},
  ): PlayerProfile {
    const now = new Date('2026-12-07T12:00:00Z');
    const elo = overrides.elo ?? 1000;
    const rank = resolveRankForElo(elo, this.ranks);
    const p: PlayerProfile = {
      id: `p_${this.seq++}`,
      guildId: 'guild_e2e',
      discordId,
      robloxUserId: overrides.robloxUserId ?? `${900000 + this.seq}`,
      robloxUsername: overrides.robloxUsername ?? `Rbx_${discordId}`,
      robloxDisplayName: overrides.robloxDisplayName ?? `Rbx_${discordId}`,
      robloxAvatarUrl: overrides.robloxAvatarUrl ?? null,
      robloxAccountCreatedAt: new Date('2022-01-01T00:00:00Z'),
      isVerified: overrides.isVerified ?? true,
      verifiedAt: now,
      underageFlagged: false,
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
      wins: overrides.wins ?? 0,
      losses: overrides.losses ?? 0,
      draws: overrides.draws ?? 0,
      battleWins: overrides.battleWins ?? 0,
      battleLosses: overrides.battleLosses ?? 0,
      currentWinStreak: overrides.currentWinStreak ?? 0,
      bestWinStreak: overrides.bestWinStreak ?? 0,
      streakStartedAt: null,
      lastStreakBrokenByDiscordId: null,
      kingslayerCount: overrides.kingslayerCount ?? 0,
      lastKingslayerAt: overrides.lastKingslayerAt ?? null,
      lastMatchAt: now,
      region: null,
      regionMode: 'BALANCED',
      regionUpdatedAt: null,
      createdAt: now,
      updatedAt: now,
    };
    this.players.set(discordId, p);
    return { ...p };
  }

  // AuditLogStore
  async create(entry: RecordAuditInput): Promise<StaffAuditLog> {
    const row: StaffAuditLog = {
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
    this.audits.push(row);
    return row;
  }
  async countRecentAllowedPenalties() {
    return 0;
  }

  // ScheduledJobStore
  async upsertJob(input: ScheduleJobInput): Promise<ScheduledJob> {
    const now = new Date();
    const job: ScheduledJob = {
      id: `j_${this.seq++}`,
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
    return { ...job };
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
  async findDuePendingJobs(now: Date, limit: number) {
    return Array.from(this.jobs.values())
      .filter((j) => j.status === 'PENDING' && j.runAt <= now)
      .slice(0, limit)
      .map((j) => ({ ...j }));
  }
  async claimJob(jobId: string, now: Date) {
    const j = this.jobs.get(jobId);
    if (!j || j.status !== 'PENDING') return false;
    j.status = 'RUNNING';
    j.lockedAt = now;
    j.attempts += 1;
    return true;
  }
  async markCompleted(jobId: string, now: Date) {
    const j = this.jobs.get(jobId);
    if (j) {
      j.status = 'COMPLETED';
      j.completedAt = now;
    }
  }
  async rescheduleForRetry() {}
  async markFailed() {}
  async countPendingJobs() {
    return Array.from(this.jobs.values()).filter((j) => j.status === 'PENDING').length;
  }

  // EloStore
  async getRankDefinitions() {
    return this.ranks;
  }
  async findPlayer(_g: string, d: string) {
    const p = this.players.get(d);
    return p ? { ...p } : null;
  }
  async findOrCreatePlayer(_g: string, d: string) {
    return (await this.findPlayer(_g, d)) ?? this.seedVerifiedPlayer(d);
  }
  async hasLedgerIdempotencyKey(k: string) {
    return this.ledgers.some((l) => l.idempotencyKey === k);
  }
  async commitMatchOutcomeTx(params: {
    guildId: string;
    playerAMutation: PlayerEloUpdateMutation;
    playerBMutation: PlayerEloUpdateMutation;
    ledgerA: LedgerEntryWrite;
    ledgerB: LedgerEntryWrite;
  }) {
    const apply = (m: PlayerEloUpdateMutation) => {
      const prev = this.players.get(m.discordId)!;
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
      this.players.set(m.discordId, next);
      return { ...next };
    };
    const profileA = apply(params.playerAMutation);
    const profileB = apply(params.playerBMutation);
    const ledgerA: EloLedger = { id: `l_${this.seq++}`, ...params.ledgerA, actorRole: params.ledgerA.actorRole ?? null, createdAt: params.playerAMutation.lastMatchAt };
    const ledgerB: EloLedger = { id: `l_${this.seq++}`, ...params.ledgerB, actorRole: params.ledgerB.actorRole ?? null, createdAt: params.playerBMutation.lastMatchAt };
    this.ledgers.push(ledgerA, ledgerB);
    return { alreadyApplied: false, profileA, profileB, ledgerA, ledgerB };
  }
  async commitStaffAdjustmentTx(): Promise<{ profile: PlayerProfile; ledger: EloLedger }> {
    throw new Error('unused');
  }
  async sumLedgerDeltaSince(_g: string, d: string, since: Date) {
    return this.ledgers
      .filter((l) => l.discordId === d && l.createdAt >= since)
      .reduce((s, r) => s + r.delta, 0);
  }
  async countCompletedMatchesBetweenSince() {
    return 0;
  }
  async listLedgerEntries(_g: string, d: string, offset: number, limit: number) {
    const items = this.ledgers.filter((l) => l.discordId === d);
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

  // MatchStore
  async listEnabledAbilities() {
    return this.abilities.filter((a) => a.isEnabled);
  }
  async findAbilityByInput(_g: string, input: string) {
    const q = input.toLowerCase();
    return this.abilities.find((a) => a.code.toLowerCase() === q || a.name.toLowerCase() === q) ?? null;
  }
  async findMatchByCode(_g: string, code: string) {
    for (const m of this.matches.values()) if (m.matchCode === code) return { ...m };
    return null;
  }
  async findMatchById(id: string) {
    const m = this.matches.get(id);
    return m ? { ...m } : null;
  }
  async findActiveMatchForPlayer(_g: string, d: string) {
    for (const m of this.matches.values()) {
      if (['OPEN', 'IN_PROGRESS', 'PENDING_CONFIRMATION'].includes(m.status) && (m.playerADiscordId === d || m.playerBDiscordId === d)) {
        return { ...m };
      }
    }
    return null;
  }
  async listActiveMatchesForPlayer() {
    return [];
  }
  async findActiveQueueBan(_g: string, d: string, now: Date) {
    return this.queueBans.find((b) => b.targetDiscordId === d && !b.revokedAt && b.expiresAt > now) ?? null;
  }
  async findActivePairLock(_g: string, a: string, b: string, now: Date) {
    const [low, high] = canonicalPair(a, b);
    return this.pairLocks.find((l) => l.playerLowDiscordId === low && l.playerHighDiscordId === high && !l.revokedAt && l.expiresAt > now) ?? null;
  }
  async createOpenMatch(input: CreateOpenMatchInput): Promise<Match> {
    const now = new Date();
    const m: Match = {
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
      startedAt: null,
      submittedAt: null,
      completedAt: null,
      createdAt: now,
      updatedAt: now,
    };
    this.matches.set(m.id, m);
    return { ...m };
  }
  async attachSearchMessage(id: string) {
    return this.matches.get(id)!;
  }
  async joinOpenMatchAtomically(input: JoinMatchAtomicInput) {
    const m = this.matches.get(input.matchId)!;
    if (m.status !== 'OPEN') return { joined: false as const };
    m.status = 'IN_PROGRESS';
    m.playerBDiscordId = input.joinerDiscordId;
    m.playerBEloBefore = input.joinerElo;
    m.startedAt = input.now;
    return { joined: true as const, match: { ...m } };
  }
  async attachThreadId(id: string, threadId: string) {
    const m = this.matches.get(id)!;
    m.threadId = threadId;
    return { ...m };
  }
  async cancelOpenMatchAtomically() {
    return { cancelled: false as const };
  }
  async requestMutualCancelTx(): Promise<never> {
    throw new Error('unused');
  }
  async submitResultAtomically(input: SubmitResultAtomicInput) {
    const m = this.matches.get(input.matchId)!;
    if (m.status !== 'IN_PROGRESS') return { submitted: false as const };
    m.status = 'PENDING_CONFIRMATION';
    m.submittedByDiscordId = input.submittedByDiscordId;
    m.pointsA = input.pointsA;
    m.pointsB = input.pointsB;
    m.winnerDiscordId = input.winnerDiscordId;
    m.confirmDeadlineAt = input.confirmDeadlineAt;
    m.submittedAt = input.now;
    return { submitted: true as const, match: { ...m } };
  }
  async freezeMatchUnderReviewAtomically(input: SubmitResultAtomicInput) {
    const m = this.matches.get(input.matchId)!;
    m.status = 'UNDER_REVIEW';
    m.confirmTimerPaused = true;
    m.submittedByDiscordId = input.submittedByDiscordId;
    m.pointsA = input.pointsA;
    m.pointsB = input.pointsB;
    return { frozen: true as const, match: { ...m } };
  }
  async attachResultMessage(id: string) {
    return this.matches.get(id)!;
  }
  async saveAdditionalProof(params: { matchId: string }) {
    return this.matches.get(params.matchId)!;
  }
  async claimConfirmTransition(matchId: string, confirmer: string, now: Date) {
    const m = this.matches.get(matchId)!;
    if (m.status !== 'PENDING_CONFIRMATION') return { claimed: false as const };
    m.status = 'COMPLETED';
    m.confirmedByDiscordId = confirmer;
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
  ) {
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
    const t: Ticket = {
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
    this.tickets.push(t);
    return { match: { ...m }, ticket: t };
  }
  async claimForfeitAndBanTx(input: ForfeitTransitionInput) {
    const m = this.matches.get(input.matchId)!;
    m.status = 'FORFEITED';
    const qb: QueueBan = {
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
    this.queueBans.push(qb);
    return { claimed: true as const, match: { ...m }, queueBan: qb };
  }
  async recordDisconnectRedoTx(_i: RecordDisconnectRedoInput): Promise<never> {
    throw new Error('unused');
  }

  // IntegrityStore
  async findDuplicateVideoProof() {
    return null;
  }
  async createFlag(input: CreateIntegrityFlagInput): Promise<IntegrityFlag> {
    const f: IntegrityFlag = {
      id: `f_${this.seq++}`,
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
    return f;
  }
  async listFlags() {
    return this.flags;
  }
  async findFlagById(id: string) {
    return this.flags.find((f) => f.id === id) ?? null;
  }
  async resolveFlag(): Promise<never> {
    throw new Error('unused');
  }
  async upsertDailyPairHistory(): Promise<never> {
    return {} as never;
  }
  async listPairHistorySince() {
    return [];
  }
  async countActivePlayersInRankRange() {
    return 10;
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

  // AdminStore
  async getGuildConfig() {
    return { ...this.guildConfig };
  }
  async updateGuildConfig(_g: string, patch: Prisma.GuildConfigUpdateInput) {
    Object.assign(this.guildConfig, patch);
    return { ...this.guildConfig };
  }
  async listRanks() {
    return this.ranks;
  }
  async updateRank(
    _g: string,
    rankNumber: number,
    patch: {
      name?: string;
      minElo?: number;
      maxElo?: number | null;
      discordRoleId?: string | null;
    },
  ) {
    const r = this.ranks.find((x) => x.rankNumber === rankNumber)!;
    Object.assign(r, patch);
    return { ...r };
  }
  async listAbilities() {
    return this.abilities;
  }
  async addAbility(_g: string, code: string, name: string, tier: 'F2P' | 'P2W' = 'F2P') {
    const ab: AbilityOption = {
      id: `ab_${this.seq++}`,
      guildId: 'guild_e2e',
      code,
      name,
      tier,
      isEnabled: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    this.abilities.push(ab);
    return ab;
  }
  async removeAbility(_g: string, input: string) {
    const idx = this.abilities.findIndex(
      (a) => a.code.toLowerCase() === input.toLowerCase() || a.name.toLowerCase() === input.toLowerCase(),
    );
    if (idx < 0) return false;
    this.abilities.splice(idx, 1);
    return true;
  }
  async toggleAbility(_g: string, input: string, isEnabled: boolean) {
    const ab = this.abilities.find(
      (a) => a.code.toLowerCase() === input.toLowerCase() || a.name.toLowerCase() === input.toLowerCase(),
    );
    if (!ab) return null;
    ab.isEnabled = isEnabled;
    return ab;
  }
  async listVerifiedPlayers() {
    return Array.from(this.players.values())
      .filter((p) => p.isVerified)
      .sort((a, b) => b.elo - a.elo);
  }
  async commitSeasonRolloverTx(params: {
    guildId: string;
    closingSeasonNumber: number;
    nextSeasonNumber: number;
    seasonName: string;
    actorDiscordId: string;
    reason: string;
    mutations: readonly SeasonRolloverPlayerMutation[];
  }) {
    for (const m of params.mutations) {
      this.snapshots.push({
        seasonNumber: params.closingSeasonNumber,
        discordId: m.discordId,
        finalElo: m.eloBefore,
        peakElo: m.peakElo,
      });
      const p = this.players.get(m.discordId)!;
      p.elo = m.eloAfter;
      p.currentRankCode = m.rankAfterCode;
      p.currentWinStreak = 0;
      this.ledgers.push({
        id: `led_sr_${this.seq++}`,
        idempotencyKey: `season-reset:${params.closingSeasonNumber}->${params.nextSeasonNumber}:${m.discordId}`,
        guildId: params.guildId,
        seasonNumber: params.nextSeasonNumber,
        discordId: m.discordId,
        matchId: null,
        reason: 'SEASON_SOFT_RESET',
        eloBefore: m.eloBefore,
        delta: m.delta,
        eloAfter: m.eloAfter,
        burnedPenaltyDelta: 0,
        rankBefore: m.rankBeforeCode,
        rankAfter: m.rankAfterCode,
        actorDiscordId: params.actorDiscordId,
        actorRole: null,
        note: params.reason,
        createdAt: new Date(),
      });
    }
    this.guildConfig.currentSeasonNumber = params.nextSeasonNumber;
    return {
      snapshotsCreated: params.mutations.length,
      playersReset: params.mutations.length,
    };
  }
}

describe('Phase 6: Full Cross-Module E2E Lifecycle (/staff-setup -> 1v1 -> Streaks -> Speed Freeze -> Season Rollover)', () => {
  let db: FullEcosystemMemoryDb;
  let adminService: AdminService;
  let matchmaking: MatchmakingService;
  let createdChannels: string[];
  let createdRoles: string[];

  beforeEach(() => {
    db = new FullEcosystemMemoryDb();
    createdChannels = [];
    createdRoles = [];
    const logger = createLogger({ level: 'silent' });
    const auditService = new StaffAuditService(db, logger);
    const rbacService = new RbacService(auditService);
    const scheduler = new JobSchedulerService(db, logger);

    const rankSync = new RankSyncService(
      {
        async getMemberRoleIds(_g, d) {
          return Array.from(db.memberRoles.get(d) ?? []);
        },
        async addRole(_g, d, r) {
          const set = db.memberRoles.get(d) ?? new Set<string>();
          set.add(r);
          db.memberRoles.set(d, set);
        },
        async removeRole(_g, d, r) {
          db.memberRoles.get(d)?.delete(r);
        },
      },
      logger,
    );

    const streakService = new StreakService(
      {
        async sendEmbed(_g, _ch, embed) {
          db.streakEmbeds.push(embed.toJSON().title ?? '');
        },
      },
      logger,
    );

    const eloService = new EloService(
      db,
      rankSync,
      streakService,
      rbacService,
      auditService,
      async () => ({
        guildId: 'guild_e2e',
        currentSeasonNumber: db.guildConfig.currentSeasonNumber,
        leaverPenaltyTotalElo: 25,
        streakConfig: {
          streaksChannelId: db.guildConfig.streaksChannelId,
          streakMilestones: [3, 5, 7],
          streakBreakerThreshold: 5,
          drawResetsStreak: false,
        },
        rbacPolicy: {
          guildId: 'guild_e2e',
          founderIds: db.guildConfig.founderIds,
          moderatorRoleIds: db.guildConfig.moderatorRoleIds,
          modMaxPenaltiesPerHour: 5,
        },
      }),
    );

    const integrityService = new IntegrityService(
      db,
      async () => ({
        guildId: 'guild_e2e',
        staffAlertsChannelId: 'chan_staff_alerts',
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

    matchmaking = new MatchmakingService(
      db,
      eloService,
      scheduler,
      async () => ({
        guildId: 'guild_e2e',
        currentSeasonNumber: db.guildConfig.currentSeasonNumber,
        searchChannelId: db.guildConfig.searchChannelId,
        resultsChannelId: db.guildConfig.resultsChannelId,
        moderatorRoleIds: db.guildConfig.moderatorRoleIds,
        confirmTimeoutMinutes: 30,
        leaverPenaltyTotalElo: 25,
        leaverQueueBanMinutes: 120,
        randomAuditPercent: 0,
        requireVideoOnEveryMatch: false,
        allowedVideoHosts: ['medal.tv', 'youtube.com', 'youtu.be'],
      }),
      logger,
      {},
      undefined,
      integrityService,
    );

    const provisioning: GuildProvisioningAdapter = {
      async findChannelByName(_g, name) {
        if (name === 'welcome') return { id: 'existing_welcome', name: 'welcome' };
        return null;
      },
      async createTextChannel({ name }) {
        createdChannels.push(name);
        return { id: `ch_${name}`, name };
      },
      async findRoleByName() {
        return null;
      },
      async createRankRole({ name }) {
        createdRoles.push(name);
        return { id: `role_${name.toLowerCase()}`, name };
      },
    };

    adminService = new AdminService(
      db,
      rankSync,
      rbacService,
      auditService,
      provisioning,
    );
  });

  it('runs complete server setup (dry-run -> apply), 1v1 match + promotion + streak, speed freeze, and season soft-reset', async () => {
    // 1. /staff-setup dry-run creates NOTHING
    const drySetup = await adminService.runStaffSetup({
      guildId: 'guild_e2e',
      actor: { discordId: 'founder_1', roleIds: [] },
      dryRun: true,
      setupRankRoles: true,
    });
    expect(drySetup.dryRun).toBe(true);
    expect(createdChannels).toHaveLength(0);
    expect(createdRoles).toHaveLength(0);

    // 2. /staff-setup apply binds existing #welcome, creates missing channels & 10 rank roles
    const applySetup = await adminService.runStaffSetup({
      guildId: 'guild_e2e',
      actor: { discordId: 'founder_1', roleIds: [] },
      dryRun: false,
      setupRankRoles: true,
    });
    expect(applySetup.dryRun).toBe(false);
    expect(db.guildConfig.welcomeChannelId).toBe('existing_welcome');
    expect(createdChannels).toContain('⚔️・1vs1-search');
    expect(createdChannels).toContain('🚫・do-not-type');
    expect(createdChannels).toContain('🛡️・staff-security-alerts');
    expect(createdChannels).toContain('🗂️・message-logs');
    // 10 r1..r10 rank roles are unhardcoded and created fresh by /staff-setup, plus Quarantined
    expect(
      applySetup.items.filter(
        (i) => i.kind === 'RANK_ROLE' && i.action === 'CREATED',
      ),
    ).toHaveLength(10);
    expect(createdRoles).toContain('Quarantined');
    expect(createdRoles).toHaveLength(11);

    // 3. Verified players complete a 3-0 match -> Elo updated, promoted to Rank 10 Elite, 5-win streak milestone posted
    db.seedVerifiedPlayer('player_elite', {
      elo: 1590,
      peakElo: 1590,
      currentWinStreak: 4,
      bestWinStreak: 4,
    });
    db.seedVerifiedPlayer('player_low', { elo: 800, peakElo: 800 });
    db.memberRoles.set('player_elite', new Set(['role_verified', 'role_master']));

    const t0 = new Date('2026-12-07T15:00:00Z');
    const created = await matchmaking.createMatchRequest({
      guildId: 'guild_e2e',
      creatorDiscordId: 'player_elite',
      abilityInput: 'Fire',
      now: t0,
    });
    await matchmaking.joinMatch({
      guildId: 'guild_e2e',
      matchCode: created.match.matchCode,
      joinerDiscordId: 'player_low',
      now: t0,
    });

    // Submit after 3 minutes (valid duration > 90s)
    const submitted = await matchmaking.submitResult({
      guildId: 'guild_e2e',
      matchCode: created.match.matchCode,
      submitterDiscordId: 'player_elite',
      scoreInput: '3-0',
      winnerDiscordId: 'player_elite',
      now: new Date(t0.getTime() + 180_000),
    });
    expect(submitted.frozenUnderReview).toBe(false);

    const confirmed = await matchmaking.confirmResult({
      guildId: 'guild_e2e',
      matchCode: created.match.matchCode,
      confirmerDiscordId: 'player_low',
      now: new Date(t0.getTime() + 200_000),
    });
    expect(confirmed.eloOutcome.deltaA).toBeGreaterThanOrEqual(1);
    expect(db.streakEmbeds.some((t) => t.includes('5 WIN STREAK'))).toBe(true);

    // 4. Speed anomaly (<90s) freezes match as UNDER_REVIEW with 0 Elo
    const fastReq = await matchmaking.createMatchRequest({
      guildId: 'guild_e2e',
      creatorDiscordId: 'player_elite',
      abilityInput: 'Ice',
      now: new Date(t0.getTime() + 300_000),
    });
    await matchmaking.joinMatch({
      guildId: 'guild_e2e',
      matchCode: fastReq.match.matchCode,
      joinerDiscordId: 'player_low',
      now: new Date(t0.getTime() + 300_000),
    });
    const fastSub = await matchmaking.submitResult({
      guildId: 'guild_e2e',
      matchCode: fastReq.match.matchCode,
      submitterDiscordId: 'player_elite',
      scoreInput: '3-0',
      winnerDiscordId: 'player_elite',
      now: new Date(t0.getTime() + 320_000), // 20s < 90s!
    });
    expect(fastSub.frozenUnderReview).toBe(true);
    expect(fastSub.match.status).toBe('UNDER_REVIEW');

    // 5. Season Rollover soft-reset: 1600 -> 1300, 800 -> 900, peakElo preserved!
    expect(computeSeasonSoftResetElo(1600)).toBe(1300);
    expect(computeSeasonSoftResetElo(800)).toBe(900);

    db.players.get('player_elite')!.elo = 1600;
    db.players.get('player_elite')!.peakElo = 1650;
    db.players.get('player_low')!.elo = 800;
    db.players.get('player_low')!.peakElo = 1050;

    // Dry-run does not mutate Elo
    const drySeason = await adminService.executeSeasonRollover({
      guildId: 'guild_e2e',
      actor: { discordId: 'founder_1', roleIds: [] },
      dryRun: true,
    });
    expect(drySeason.dryRun).toBe(true);
    expect(db.players.get('player_elite')?.elo).toBe(1600);

    // Apply Season 2 rollover
    const appliedSeason = await adminService.executeSeasonRollover({
      guildId: 'guild_e2e',
      actor: { discordId: 'founder_1', roleIds: [] },
      dryRun: false,
      seasonName: 'Season 2',
      reason: 'End of Season 1 competitive ladder',
    });
    expect(appliedSeason.dryRun).toBe(false);
    expect(appliedSeason.snapshotsCreated).toBe(2);
    expect(db.guildConfig.currentSeasonNumber).toBe(2);
    expect(db.players.get('player_elite')?.elo).toBe(1300);
    expect(db.players.get('player_elite')?.peakElo).toBe(1650); // preserved!
    expect(db.players.get('player_low')?.elo).toBe(900);
    expect(db.players.get('player_low')?.peakElo).toBe(1050); // preserved!
    expect(db.ledgers.filter((l) => l.reason === 'SEASON_SOFT_RESET')).toHaveLength(2);
  });
});
