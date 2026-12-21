import { describe, it, expect } from 'vitest';
import type {
  AbilityOption,
  EloLedger,
  Match,
  PlayerProfile,
  Prisma,
  QueueBan,
  ScheduledJob,
  StaffAuditLog,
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
} from '../../src/modules/elo/rank-sync.service.js';
import { StreakService } from '../../src/modules/streaks/streak.service.js';
import type {
  EloStore,
  LedgerEntryWrite,
  PlayerEloUpdateMutation,
} from '../../src/modules/elo/elo.store.js';
import { EloService } from '../../src/modules/elo/elo.service.js';
import type {
  ForfeitTransitionInput,
  MatchStore,
} from '../../src/modules/matches/match.store.js';
import {
  MatchmakingService,
  buildConfirmTimeoutDedupeKey,
} from '../../src/modules/matches/matchmaking.service.js';

describe('Phase 6: Crash & Restart Recovery (Stale RUNNING Job Reclaim & Exactly-Once Forfeit)', () => {
  it('reclaims a stale RUNNING MATCH_CONFIRM_TIMEOUT job after crash and executes forfeit strictly once', async () => {
    const logger = createLogger({ level: 'silent' });
    const tSubmit = new Date('2026-12-07T15:00:00Z');
    const tDeadline = new Date(tSubmit.getTime() + 30 * 60_000);
    const tCrashLocked = new Date(tDeadline.getTime() + 1_000);
    const tReboot = new Date(tCrashLocked.getTime() + 120_000); // 2 mins after crash (>60s stale lock)

    // Persistent DB tables surviving across "process restart"
    const persistedJobs = new Map<string, ScheduledJob>();
    const persistedLedgers: EloLedger[] = [];
    const persistedBans: QueueBan[] = [];
    const ranks = getDefaultRankDefinitions();

    const makeProfile = (discordId: string): PlayerProfile => ({
      id: `p_${discordId}`,
      guildId: 'guild_rr',
      discordId,
      robloxUserId: discordId,
      robloxUsername: `U_${discordId}`,
      robloxDisplayName: `U_${discordId}`,
      robloxAvatarUrl: null,
      robloxAccountCreatedAt: new Date('2022-01-01T00:00:00Z'),
      isVerified: true,
      verifiedAt: tSubmit,
      underageFlagged: false,
      unlinkedAt: null,
      relinkCooldownUntil: null,
      verificationOverriddenBy: null,
      verificationOverrideReason: null,
      verificationOverriddenAt: null,
      elo: 1000,
      peakElo: 1000,
      currentRankCode: 'RANK_4_IMPROVING',
      peakRankCode: 'RANK_4_IMPROVING',
      rankedMatchesPlayed: 15,
      wins: 5,
      losses: 5,
      draws: 0,
      battleWins: 0,
      battleLosses: 0,
      currentWinStreak: 0,
      bestWinStreak: 0,
      streakStartedAt: null,
      lastStreakBrokenByDiscordId: null,
      kingslayerCount: 0,
      lastKingslayerAt: null,
      lastMatchAt: tSubmit,
      region: null,
      regionMode: 'BALANCED',
      regionUpdatedAt: null,
      createdAt: tSubmit,
      updatedAt: tSubmit,
    });

    const persistedPlayers = new Map<string, PlayerProfile>([
      ['p1', makeProfile('p1')],
      ['p2', makeProfile('p2')],
    ]);

    const persistedMatch: Match = {
      id: 'm_crash_1',
      matchCode: '7744112299',
      guildId: 'guild_rr',
      seasonNumber: 1,
      status: 'PENDING_CONFIRMATION',
      matchMode: 'F2P_VS_F2P',
      abilityCode: 'FIREBALL',
      abilityName: 'Fireball',
      opponentAbilityCode: null,
      opponentAbilityName: null,
      creatorDiscordId: 'p1',
      playerADiscordId: 'p1',
      playerBDiscordId: 'p2',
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
      submittedByDiscordId: 'p1',
      confirmedByDiscordId: null,
      pointsA: 3,
      pointsB: 0,
      winnerDiscordId: 'p1',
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
      confirmDeadlineAt: tDeadline,
      confirmTimerPaused: false,
      startedAt: new Date(tSubmit.getTime() - 240_000),
      submittedAt: tSubmit,
      completedAt: null,
      createdAt: tSubmit,
      updatedAt: tSubmit,
    };

    // Simulate job stuck in RUNNING from crashed process before reboot
    persistedJobs.set('job_crashed', {
      id: 'job_crashed',
      dedupeKey: buildConfirmTimeoutDedupeKey(persistedMatch.id),
      guildId: 'guild_rr',
      jobType: 'MATCH_CONFIRM_TIMEOUT',
      status: 'RUNNING',
      runAt: tDeadline,
      payloadJson: { guildId: 'guild_rr', matchId: persistedMatch.id } as Prisma.JsonValue,
      attempts: 1,
      maxAttempts: 5,
      lastError: null,
      lockedAt: tCrashLocked,
      completedAt: null,
      createdAt: tSubmit,
      updatedAt: tCrashLocked,
    });

    const jobStore: ScheduledJobStore = {
      async upsertJob(input: ScheduleJobInput) {
        const j: ScheduledJob = {
          id: `j_${persistedJobs.size + 1}`,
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
          createdAt: new Date(),
          updatedAt: new Date(),
        };
        persistedJobs.set(j.id, j);
        return j;
      },
      async cancelByDedupeKey(dedupeKey) {
        for (const j of persistedJobs.values()) {
          if (j.dedupeKey === dedupeKey && j.status === 'PENDING') {
            j.status = 'CANCELLED';
            return true;
          }
        }
        return false;
      },
      async recoverStaleRunningJobs(staleBefore) {
        let count = 0;
        for (const j of persistedJobs.values()) {
          if (j.status === 'RUNNING' && j.lockedAt && j.lockedAt < staleBefore) {
            j.status = 'PENDING';
            j.lockedAt = null;
            count += 1;
          }
        }
        return count;
      },
      async findDuePendingJobs(now, limit) {
        return Array.from(persistedJobs.values())
          .filter((j) => j.status === 'PENDING' && j.runAt <= now)
          .slice(0, limit)
          .map((j) => ({ ...j }));
      },
      async claimJob(jobId, now) {
        const j = persistedJobs.get(jobId);
        if (!j || j.status !== 'PENDING') return false;
        j.status = 'RUNNING';
        j.lockedAt = now;
        j.attempts += 1;
        return true;
      },
      async markCompleted(jobId, now) {
        const j = persistedJobs.get(jobId);
        if (j) {
          j.status = 'COMPLETED';
          j.lockedAt = null;
          j.completedAt = now;
        }
      },
      async rescheduleForRetry() {},
      async markFailed() {},
      async countPendingJobs() {
        return Array.from(persistedJobs.values()).filter((j) => j.status === 'PENDING').length;
      },
    };

    const auditStore: AuditLogStore = {
      async create(e: RecordAuditInput): Promise<StaffAuditLog> {
        return {
          id: 'aud_1',
          ...e,
          isPenaltyAction: e.isPenaltyAction ?? false,
          targetDiscordId: e.targetDiscordId ?? null,
          targetEntityId: e.targetEntityId ?? null,
          metadataJson: null,
          createdAt: new Date(),
        };
      },
      async countRecentAllowedPenalties() {
        return 0;
      },
    };

    const eloStore: EloStore = {
      async getRankDefinitions() {
        return ranks;
      },
      async findPlayer(_g, d) {
        return persistedPlayers.get(d) ?? null;
      },
      async findOrCreatePlayer(_g, d) {
        return persistedPlayers.get(d)!;
      },
      async hasLedgerIdempotencyKey(k) {
        return persistedLedgers.some((l) => l.idempotencyKey === k);
      },
      async commitMatchOutcomeTx(params: {
        guildId: string;
        playerAMutation: PlayerEloUpdateMutation;
        playerBMutation: PlayerEloUpdateMutation;
        ledgerA: LedgerEntryWrite;
        ledgerB: LedgerEntryWrite;
      }) {
        const existing = persistedLedgers.find(
          (l) => l.idempotencyKey === params.ledgerA.idempotencyKey,
        );
        if (existing) {
          return {
            alreadyApplied: true,
            profileA: persistedPlayers.get('p1')!,
            profileB: persistedPlayers.get('p2')!,
          };
        }
        const p1 = persistedPlayers.get('p1')!;
        const p2 = persistedPlayers.get('p2')!;
        p1.elo = params.playerAMutation.eloAfter;
        p1.currentRankCode = resolveRankForElo(p1.elo, ranks).code;
        p2.elo = params.playerBMutation.eloAfter;
        p2.currentRankCode = resolveRankForElo(p2.elo, ranks).code;
        const lA: EloLedger = { id: 'l1', ...params.ledgerA, actorRole: params.ledgerA.actorRole ?? null, createdAt: tReboot };
        const lB: EloLedger = { id: 'l2', ...params.ledgerB, actorRole: params.ledgerB.actorRole ?? null, createdAt: tReboot };
        persistedLedgers.push(lA, lB);
        return { alreadyApplied: false, profileA: p1, profileB: p2, ledgerA: lA, ledgerB: lB };
      },
      async commitStaffAdjustmentTx(): Promise<{ profile: PlayerProfile; ledger: EloLedger }> {
        throw new Error('unused');
      },
      async sumLedgerDeltaSince() {
        return 0;
      },
      async countCompletedMatchesBetweenSince() {
        return 0;
      },
      async listLedgerEntries() {
        return { items: [], total: 0 };
      },
      async listLeaderboard() {
        return { items: [], total: 0 };
      },
      async listActiveStreaks() {
        return [];
      },
      async listBestStreaks() {
        return [];
      },
    };

    const matchStore: MatchStore = {
      async listEnabledAbilities(): Promise<AbilityOption[]> {
        return [];
      },
      async findAbilityByInput() {
        return null;
      },
      async findMatchByCode() {
        return { ...persistedMatch };
      },
      async findMatchById() {
        return { ...persistedMatch };
      },
      async findActiveMatchForPlayer() {
        return null;
      },
      async listActiveMatchesForPlayer() {
        return [];
      },
      async findActiveQueueBan() {
        return null;
      },
      async findActivePairLock() {
        return null;
      },
      async createOpenMatch(): Promise<never> {
        throw new Error('unused');
      },
      async attachSearchMessage(): Promise<never> {
        throw new Error('unused');
      },
      async joinOpenMatchAtomically(): Promise<never> {
        throw new Error('unused');
      },
      async attachThreadId(): Promise<never> {
        throw new Error('unused');
      },
      async cancelOpenMatchAtomically(): Promise<never> {
        throw new Error('unused');
      },
      async requestMutualCancelTx(): Promise<never> {
        throw new Error('unused');
      },
      async submitResultAtomically(): Promise<never> {
        throw new Error('unused');
      },
      async freezeMatchUnderReviewAtomically(): Promise<never> {
        throw new Error('unused');
      },
      async attachResultMessage(): Promise<never> {
        throw new Error('unused');
      },
      async saveAdditionalProof(): Promise<never> {
        throw new Error('unused');
      },
      async claimConfirmTransition(): Promise<never> {
        throw new Error('unused');
      },
      async updateMatchFinalElo(_id, data) {
        Object.assign(persistedMatch, data);
        return { ...persistedMatch };
      },
      async freezeMatchAsDisputedTx(input) {
        persistedMatch.status = 'DISPUTED';
        persistedMatch.confirmTimerPaused = true;
        const ticket = {
          id: `tkt_${persistedBans.length + 1}`,
          ticketCode: `TKT-100001`,
          guildId: input.guildId,
          openerDiscordId: input.reporterDiscordId,
          againstDiscordId: input.againstDiscordId,
          matchId: input.matchId,
          category: 'MATCH_DISPUTE' as const,
          status: 'OPEN' as const,
          description: input.reason,
          videoUrls: [],
          claimedByDiscordId: null,
          resolvedByDiscordId: null,
          resolutionSummary: null,
          threadId: null,
          transcriptPosted: false,
          transcriptMessageId: null,
          createdAt: input.now,
          updatedAt: input.now,
          resolvedAt: null,
        };
        return { match: { ...persistedMatch }, ticket };
      },
      async claimForfeitAndBanTx(input: ForfeitTransitionInput) {
        if (persistedMatch.status !== 'PENDING_CONFIRMATION') {
          return { claimed: false as const };
        }
        persistedMatch.status = 'FORFEITED';
        persistedMatch.completedAt = input.now;
        const qb: QueueBan = {
          id: `qb_${persistedBans.length + 1}`,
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
        persistedBans.push(qb);
        return { claimed: true as const, match: { ...persistedMatch }, queueBan: qb };
      },
      async recordDisconnectRedoTx(): Promise<never> {
        throw new Error('unused');
      },
    };

    // Boot fresh post-crash scheduler & matchmaking instances
    const scheduler = new JobSchedulerService(jobStore, logger, {
      staleLockMs: 60_000,
    });
    const auditService = new StaffAuditService(auditStore, logger);
    const rbacService = new RbacService(auditService);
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
      eloStore,
      rankSync,
      streakService,
      rbacService,
      auditService,
      async () => ({
        guildId: 'guild_rr',
        currentSeasonNumber: 1,
        leaverPenaltyTotalElo: 25,
        streakConfig: {
          streaksChannelId: null,
          streakMilestones: [3, 5],
          streakBreakerThreshold: 5,
          drawResetsStreak: false,
        },
        rbacPolicy: {
          guildId: 'guild_rr',
          founderIds: ['founder_1'],
          moderatorRoleIds: ['role_mod'],
          modMaxPenaltiesPerHour: 5,
        },
      }),
    );

    const matchmaking = new MatchmakingService(
      matchStore,
      eloService,
      scheduler,
      async () => ({
        guildId: 'guild_rr',
        currentSeasonNumber: 1,
        searchChannelId: null,
        resultsChannelId: null,
        moderatorRoleIds: ['role_mod'],
        confirmTimeoutMinutes: 30,
        leaverPenaltyTotalElo: 25,
        leaverQueueBanMinutes: 120,
        randomAuditPercent: 0,
        requireVideoOnEveryMatch: false,
        allowedVideoHosts: ['medal.tv', 'youtube.com', 'youtu.be'],
      }),
      logger,
    );
    matchmaking.registerSchedulerHandlers();

    // First post-reboot tick reclaims stale RUNNING job and escalates unconfirmed match to DISPUTED strictly once
    const firstTick = await scheduler.tick(tReboot);
    expect(firstTick).toEqual({ processed: 1, completed: 1, retried: 0, failed: 0 });
    expect(persistedMatch.status).toBe('DISPUTED');
    expect(persistedPlayers.get('p1')?.elo).toBe(1000);
    expect(persistedPlayers.get('p2')?.elo).toBe(1000);
    expect(persistedBans).toHaveLength(0);
    expect(persistedLedgers).toHaveLength(0);

    // Subsequent ticks are strictly idempotent (zero duplicate escalation)
    const secondTick = await scheduler.tick(new Date(tReboot.getTime() + 60_000));
    expect(secondTick.processed).toBe(0);
    expect(persistedBans).toHaveLength(0);
    expect(persistedLedgers).toHaveLength(0);
  });
});
