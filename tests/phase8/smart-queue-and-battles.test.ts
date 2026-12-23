import { describe, expect, it } from 'vitest';
import pino from 'pino';
import type {
  AbilityOption,
  EloLedger,
  IntegrityFlag,
  Match,
  MatchDisconnectRedo,
  OrganizedBattle,
  PairLock,
  PlayerMatchPreference,
  PlayerProfile,
  QueueBan,
  ScheduledJob,
  Ticket,
} from '@prisma/client';
import {
  DEFAULT_ABILITY_POOL,
} from '../../src/modules/guild/guild-config.service.js';
import {
  SmartQueueService,
  type SmartQueueStore,
} from '../../src/modules/matches/smart-queue.service.js';
import { buildBlindOfferPayload } from '../../src/modules/matches/smart-queue.discord.js';
import {
  MatchmakingService,
  type MatchGuildPolicy,
} from '../../src/modules/matches/matchmaking.service.js';
import type {
  CreateActiveMatchedPairInput,
  CreateOpenMatchInput,
  FinalizeRoundTrackerTxInput,
  ForfeitTransitionInput,
  JoinMatchAtomicInput,
  MatchStore,
  RecordDisconnectRedoInput,
  SubmitResultAtomicInput,
  UpdateRoundTrackerInput,
} from '../../src/modules/matches/match.store.js';
import { EloService } from '../../src/modules/elo/elo.service.js';
import type { EloStore } from '../../src/modules/elo/elo.store.js';
import {
  RankSyncService,
  getDefaultRankDefinitions,
} from '../../src/modules/elo/rank-sync.service.js';
import { StreakService } from '../../src/modules/streaks/streak.service.js';
import { JobSchedulerService } from '../../src/modules/scheduler/job-scheduler.service.js';
import { IntegrityService } from '../../src/modules/integrity/integrity.service.js';
import type { IntegrityStore } from '../../src/modules/integrity/integrity.store.js';
import { RbacService } from '../../src/modules/security/rbac.service.js';
import { StaffAuditService } from '../../src/modules/security/audit.service.js';
import {
  canonicalPair,
  generateTenDigitMatchCode,
} from '../../src/modules/matches/match-utils.js';
import {
  BattleService,
  autoBalanceTeamsByElo,
  type BattleStore,
} from '../../src/modules/battles/battle.service.js';

const silentLogger = pino({ enabled: false });

function makeProfile(
  guildId: string,
  discordId: string,
  elo = 1000,
): PlayerProfile {
  return {
    id: `prof_${discordId}`,
    guildId,
    discordId,
    robloxUserId: `rbx_${discordId}`,
    robloxUsername: `User_${discordId}`,
    robloxDisplayName: `User_${discordId}`,
    robloxAvatarUrl: null,
    robloxAccountCreatedAt: new Date('2020-01-01T00:00:00Z'),
    isVerified: true,
    verifiedAt: new Date('2026-01-01T00:00:00Z'),
    underageFlagged: false,
    unlinkedAt: null,
    relinkCooldownUntil: null,
    verificationOverriddenBy: null,
    verificationOverrideReason: null,
    verificationOverriddenAt: null,
    elo,
    peakElo: elo,
    currentRankCode: 'RANK_4_IMPROVING',
    peakRankCode: 'RANK_4_IMPROVING',
    rankedMatchesPlayed: 0,
    wins: 0,
    losses: 0,
    draws: 0,
    battleWins: 0,
    battleLosses: 0,
    currentWinStreak: 0,
    bestWinStreak: 0,
    streakStartedAt: null,
    lastStreakBrokenByDiscordId: null,
    kingslayerCount: 0,
    lastKingslayerAt: null,
    lastMatchAt: null,
    region: null,
    regionMode: 'BALANCED',
    regionUpdatedAt: null,
    createdAt: new Date(),
    updatedAt: new Date(),
  };
}

describe('Phase 8: Smart #1v1-search Queue, Mandatory Video + Round Tracker, and Organized Battles', () => {
  it('enforces 3-stage queue, allowP2W:false, blind accept + 2m cooldown, and 15m AFK cleanup', async () => {
    const testSearchChannelId = '1579441895891935365';

    const guildId = '1579440202265530410';
    const abilities: AbilityOption[] = DEFAULT_ABILITY_POOL.map((a, i) => ({
      id: `ab_${i}`,
      guildId,
      code: a.code,
      name: a.name,
      tier: a.tier,
      isEnabled: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    }));
    const prefs = new Map<string, PlayerMatchPreference>();
    const profiles = new Map<string, PlayerProfile>([
      ['p1', makeProfile(guildId, 'p1', 1000)],
      ['p2', makeProfile(guildId, 'p2', 1080)],
      ['p_p2w', makeProfile(guildId, 'p_p2w', 1020)],
      ['p_far', makeProfile(guildId, 'p_far', 1250)],
      ['p_afk', makeProfile(guildId, 'p_afk', 1600)],
    ]);

    const store: SmartQueueStore = {
      getPreference: async (_g, d) => prefs.get(d) ?? null,
      upsertPreference: async (g, d, input) => {
        const rec: PlayerMatchPreference = {
          id: `pref_${d}`,
          guildId: g,
          discordId: d,
          topAbilities: input.topAbilities,
          wantedOpponentAbility: input.wantedOpponentAbility,
          modePreference: input.modePreference,
          allowP2W: input.allowP2W,
          createdAt: new Date(),
          updatedAt: new Date(),
        };
        prefs.set(d, rec);
        return rec;
      },
      listEnabledAbilities: async () => abilities,
      getPlayerProfile: async (_g, d) => profiles.get(d) ?? null,
      findActiveQueueBan: async () => null,
      findActiveMatchForPlayer: async () => null,
      findActivePairLock: async () => null,
      countCompletedMatchesBetweenSince: async () => 0,
      countActiveMatches: async () => 0,
      getSearchPanelInfo: async () => ({
        searchChannelId: testSearchChannelId,
        searchPanelMessageId: null,
      }),
      saveSearchPanelMessage: async () => undefined,
    };

    const queue = new SmartQueueService(store, silentLogger);
    const t0 = new Date('2026-12-15T10:00:00Z');

    // First-time player without saved prefs is prompted to configure prefs
    const first = await queue.joinQueue({ guildId, discordId: 'p1', now: t0 });
    expect(first.status).toBe('NEEDS_PREFERENCES');

    // Save preferences: p1 is F2P Only (allowP2W: false), p_p2w only plays P2W
    await queue.savePreference({
      guildId,
      discordId: 'p1',
      topAbilities: ['Fire Ability', 'Ice Ability', 'Wind Ability'],
      wantedOpponentAbility: null,
      modePreference: 'MIRROR',
      allowP2W: false,
    });
    await queue.savePreference({
      guildId,
      discordId: 'p_p2w',
      topAbilities: ['Space Outlaw Ability', 'Ascendent Ability'],
      wantedOpponentAbility: null,
      modePreference: 'ANY',
      allowP2W: true,
    });

    await queue.joinQueue({ guildId, discordId: 'p1', now: t0 });
    await queue.joinQueue({ guildId, discordId: 'p_p2w', now: t0 });

    // Even after 200s (Stage 3 Wildcard), allowP2W: false NEVER pairs F2P-only p1 against P2W-only p_p2w!
    const stage3 = await queue.tick(new Date(t0.getTime() + 200_000));
    expect(stage3.newOffers).toHaveLength(0);

    // Now p2 joins with Fire Ability (within ±150 Elo) -> Stage 1 Exact Mirror Match immediately!
    await queue.savePreference({
      guildId,
      discordId: 'p2',
      topAbilities: ['Fire Ability', 'Ninja Ability'],
      wantedOpponentAbility: 'Fire Ability',
      modePreference: 'MIRROR',
      allowP2W: true,
    });

    const tJoin = new Date(t0.getTime() + 10_000);
    const joined2 = await queue.joinQueue({ guildId, discordId: 'p2', now: tJoin });
    expect(joined2.status).toBe('QUEUED');
    if (joined2.status !== 'QUEUED') throw new Error('expected queued');
    expect(joined2.offer).not.toBeNull();
    const offer = joined2.offer!;
    expect(offer.stage).toBe('EXACT');
    expect(offer.abilityA.name).toBe('Fire Ability');
    expect(offer.abilityB.name).toBe('Fire Ability');

    // Blind accept payload hides opponent Discord ID / Elo
    const blindJson = JSON.stringify(buildBlindOfferPayload(offer).embeds[0]!.toJSON());
    expect(blindJson).toContain('match found! click accept within 30s');
    expect(blindJson).not.toContain('p1');
    expect(blindJson).not.toContain('p2');
    expect(blindJson).not.toContain('1080');

    // p2 declines -> 2m queue cooldown on p2, p1 returned to FRONT of queue!
    const dec = await queue.declineOffer(offer.offerId, 'p2', new Date(tJoin.getTime() + 5_000));
    expect(dec.requeuedDiscordId).toBe('p1');
    expect(queue.isQueued(guildId, 'p1')).toBe(true);

    await expect(
      queue.joinQueue({
        guildId,
        discordId: 'p2',
        now: new Date(tJoin.getTime() + 30_000),
      }),
    ).rejects.toThrow(/wait \d+s before queueing again/i);

    // Stage 2 Flexible (±300 Elo after 60s): p_far (1250 Elo, diff 250 from p1) matches p1 at 70s!
    await queue.savePreference({
      guildId,
      discordId: 'p_far',
      topAbilities: ['Rock Ability'],
      wantedOpponentAbility: null,
      modePreference: 'ANY',
      allowP2W: false,
    });
    const t70 = new Date(t0.getTime() + 70_000);
    const farJoin = await queue.joinQueue({ guildId, discordId: 'p_far', now: t70 });
    expect(farJoin.status === 'QUEUED' && farJoin.offer?.stage).toBe('FLEXIBLE');
    if (farJoin.status === 'QUEUED' && farJoin.offer) {
      const a1 = await queue.acceptOffer(farJoin.offer.offerId, 'p1', t70);
      expect(a1.bothAccepted).toBe(false);
      const a2 = await queue.acceptOffer(farJoin.offer.offerId, 'p_far', t70);
      expect(a2.bothAccepted).toBe(true);
    }

    // 15-minute AFK cleanup automatically removes stale players
    await queue.savePreference({
      guildId,
      discordId: 'p_afk',
      topAbilities: ['Wind Ability'],
      wantedOpponentAbility: null,
      modePreference: 'ANY',
      allowP2W: true,
    });
    await queue.joinQueue({ guildId, discordId: 'p_afk', now: t0 });
    const afkTick = await queue.tick(new Date(t0.getTime() + 16 * 60_000));
    expect(afkTick.afkRemoved.some((e) => e.discordId === 'p_afk')).toBe(true);
    expect(queue.isQueued(guildId, 'p_afk')).toBe(false);
  });

  it('enforces requireVideoOnEveryMatch=true, blocks duplicate clips, runs live round-by-round smart lock, and prevents double-finalization', async () => {
    const guildId = '1579440202265530410';
    const players = new Map<string, PlayerProfile>([
      ['p1', makeProfile(guildId, 'p1', 1000)],
      ['p2', makeProfile(guildId, 'p2', 1000)],
    ]);
    const matches = new Map<string, Match>();
    const ledgers: EloLedger[] = [];
    const proofs: Array<{ matchId: string; matchCode: string; normalizedUrl: string }> = [];
    const flags: IntegrityFlag[] = [];
    const jobs = new Map<string, ScheduledJob>();

    const eloStore: EloStore = {
      getRankDefinitions: async () => getDefaultRankDefinitions(),
      findOrCreatePlayer: async (_g, d) => players.get(d)!,
      findPlayer: async (_g, d) => players.get(d) ?? null,
      hasLedgerIdempotencyKey: async (key) =>
        ledgers.some((l) => l.idempotencyKey === key),
      commitMatchOutcomeTx: async (params) => {
        const pA = players.get(params.playerAMutation.discordId)!;
        const pB = players.get(params.playerBMutation.discordId)!;
        const already = ledgers.some(
          (l) => l.idempotencyKey === params.ledgerA.idempotencyKey,
        );
        if (already) {
          return {
            alreadyApplied: true,
            profileA: pA,
            profileB: pB,
            ledgerA: ledgers[0],
            ledgerB: ledgers[1],
          };
        }
        pA.elo = params.playerAMutation.eloAfter;
        pB.elo = params.playerBMutation.eloAfter;
        pA.peakElo = params.playerAMutation.peakElo;
        pB.peakElo = params.playerBMutation.peakElo;
        pA.rankedMatchesPlayed += 1;
        pB.rankedMatchesPlayed += 1;
        const lA = {
          id: `led_a_${ledgers.length}`,
          ...params.ledgerA,
          createdAt: new Date(),
        } as unknown as EloLedger;
        const lB = {
          id: `led_b_${ledgers.length}`,
          ...params.ledgerB,
          createdAt: new Date(),
        } as unknown as EloLedger;
        ledgers.push(lA, lB);
        return {
          alreadyApplied: false,
          profileA: pA,
          profileB: pB,
          ledgerA: lA,
          ledgerB: lB,
        };
      },
      commitStaffAdjustmentTx: async () => {
        throw new Error('unused');
      },
      sumLedgerDeltaSince: async () => 0,
      countCompletedMatchesBetweenSince: async () => 0,
      listLedgerEntries: async () => ({ items: [], total: 0 }),
      listLeaderboard: async () => ({ total: 0, items: [] }),
      listActiveStreaks: async () => [],
      listBestStreaks: async () => [],
    };

    const audit = new StaffAuditService(
      {
        create: async () => ({ id: 'aud_1' } as never),
        countRecentAllowedPenalties: async () => 0,
      },
      silentLogger,
    );
    const rbac = new RbacService(audit);
    const rankSync = new RankSyncService(
      {
        getMemberRoleIds: async () => [],
        addRole: async () => undefined,
        removeRole: async () => undefined,
      },
      silentLogger,
    );
    const streaks = new StreakService({ sendEmbed: async () => undefined }, silentLogger);
    const eloService = new EloService(
      eloStore,
      rankSync,
      streaks,
      rbac,
      audit,
      async () => ({
        guildId,
        currentSeasonNumber: 1,
        leaverPenaltyTotalElo: 25,
        streakConfig: {
          streaksChannelId: null,
          streakMilestones: [3, 5, 10],
          streakBreakerThreshold: 5,
          drawResetsStreak: false,
        },
        rbacPolicy: {
          guildId,
          founderIds: ['founder_1'],
          moderatorRoleIds: [],
          modMaxPenaltiesPerHour: 5,
        },
      }),
    );

    const scheduler = new JobSchedulerService(
      {
        upsertJob: async (input) => {
          const j: ScheduledJob = {
            id: `j_${jobs.size}`,
            dedupeKey: input.dedupeKey,
            guildId: input.guildId,
            jobType: input.jobType,
            status: 'PENDING',
            runAt: input.runAt,
            payloadJson: input.payload as never,
            attempts: 0,
            maxAttempts: 5,
            lastError: null,
            lockedAt: null,
            completedAt: null,
            createdAt: new Date(),
            updatedAt: new Date(),
          };
          jobs.set(j.dedupeKey, j);
          return j;
        },
        cancelByDedupeKey: async (k) => jobs.delete(k),
        recoverStaleRunningJobs: async () => 0,
        findDuePendingJobs: async () => [],
        claimJob: async () => false,
        markCompleted: async () => undefined,
        rescheduleForRetry: async () => undefined,
        markFailed: async () => undefined,
        countPendingJobs: async () => 0,
      },
      silentLogger,
    );

    const integrityStore: IntegrityStore = {
      findDuplicateVideoProof: async (_g: string, normalizedUrl: string) => {
        const hit = proofs.find((p) => p.normalizedUrl === normalizedUrl);
        return hit
          ? {
              matchId: hit.matchId,
              submittedByDiscordId: 'p1',
              videoUrl: hit.normalizedUrl,
              source: 'MATCH_PROOF',
            }
          : null;
      },
      createFlag: async (input) => {
        const f = {
          id: `fl_${flags.length}`,
          ...input,
          createdAt: new Date(),
        } as unknown as IntegrityFlag;
        flags.push(f);
        return f;
      },
      listFlags: async () => flags,
      findFlagById: async () => null,
      resolveFlag: async () => {
        throw new Error('unused');
      },
      upsertDailyPairHistory: async () => ({
        id: 'ph_1',
        guildId,
        playerLowDiscordId: 'p1',
        playerHighDiscordId: 'p2',
        utcDate: '2026-12-15',
        matchCount: 1,
        lowWins: 1,
        highWins: 0,
        draws: 0,
        lastMatchAt: new Date(),
        createdAt: new Date(),
        updatedAt: new Date(),
      }),
      listPairHistorySince: async () => [],
      countActivePlayersInRankRange: async () => 20,
      findActivePairLock: async () => null,
      createAutoPairLock: async () => {
        throw new Error('unused');
      },
      listRecentCompletedMatchesBetween: async () => [],
      listRecentCompletedMatchesForPlayer: async () => [],
    };
    const integrityService = new IntegrityService(
      integrityStore,
      async () => ({
        guildId,
        minMatchDurationSeconds: 90,
        pairFarmingDailyThreshold: 3,
        pairFarmingConsecutiveDays: 3,
        pairFarmingWindowDays: 7,
        pairFarmingWindowMinDays: 4,
        pairLockDurationDays: 7,
        smallPoolActiveThreshold: 8,
        activePlayerWindowDays: 14,
        autoApplyPairLock: true,
        staffAlertsChannelId: null,
        staffSecurityAlertsChannelId: null,
      }),
      { sendAlertEmbed: async () => undefined },
      silentLogger,
    );

    const abilities: AbilityOption[] = DEFAULT_ABILITY_POOL.map((a, i) => ({
      id: `ab_${i}`,
      guildId,
      code: a.code,
      name: a.name,
      tier: a.tier,
      isEnabled: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    }));

    const matchStore: MatchStore = {
      listEnabledAbilities: async () => abilities,
      findAbilityByInput: async (_g, inp) =>
        abilities.find(
          (a) =>
            a.name.toLowerCase() === inp.toLowerCase() ||
            a.code.toLowerCase() === inp.toLowerCase(),
        ) ?? null,
      findMatchByCode: async (_g, code) =>
        Array.from(matches.values()).find((m) => m.matchCode === code) ?? null,
      findMatchById: async (id) => matches.get(id) ?? null,
      findActiveMatchForPlayer: async (_g, d) =>
        Array.from(matches.values()).find(
          (m) =>
            ['OPEN', 'IN_PROGRESS', 'PENDING_CONFIRMATION'].includes(m.status) &&
            (m.playerADiscordId === d || m.playerBDiscordId === d),
        ) ?? null,
      listActiveMatchesForPlayer: async () => [],
      findActiveQueueBan: async () => null,
      findActivePairLock: async () => null,
      createOpenMatch: async (input: CreateOpenMatchInput) => {
        const m = {
          id: `m_${matches.size + 1}`,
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
          playerADisconnectRedos: 0,
          playerBDisconnectRedos: 0,
          cancelRequestedByA: false,
          cancelRequestedByB: false,
          confirmDeadlineAt: null,
          confirmTimerPaused: false,
          startedAt: null,
          submittedAt: null,
          completedAt: null,
          createdAt: new Date(),
          updatedAt: new Date(),
        } as Match;
        matches.set(m.id, m);
        return m;
      },
      createActiveMatchedPair: async (input: CreateActiveMatchedPairInput) => {
        const m = {
          id: `m_${matches.size + 1}`,
          matchCode: generateTenDigitMatchCode(),
          guildId: input.guildId,
          seasonNumber: input.seasonNumber,
          status: 'IN_PROGRESS',
          matchMode: input.matchMode,
          abilityCode: input.abilityCode,
          abilityName: input.abilityName,
          opponentAbilityCode: input.opponentAbilityCode ?? null,
          opponentAbilityName: input.opponentAbilityName ?? null,
          creatorDiscordId: input.playerADiscordId,
          playerADiscordId: input.playerADiscordId,
          playerBDiscordId: input.playerBDiscordId,
          playerAEloBefore: input.playerAEloBefore,
          playerBEloBefore: input.playerBEloBefore,
          playerAEloAfter: null,
          playerBEloAfter: null,
          playerAEloDelta: null,
          playerBEloDelta: null,
          sameOpponentMultiplier: input.sameOpponentMultiplier,
          priorMatches24h: input.priorMatches24h,
          searchChannelId: '1579441895891935365',
          searchMessageId: null,
          threadId: 'thread_1',
          resultMessageId: null,
          roundTrackerMessageId: null,
          matchmakingNote: input.matchmakingNote ?? null,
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
          playerADisconnectRedos: 0,
          playerBDisconnectRedos: 0,
          cancelRequestedByA: false,
          cancelRequestedByB: false,
          confirmDeadlineAt: null,
          confirmTimerPaused: false,
          startedAt: input.now,
          submittedAt: null,
          completedAt: null,
          createdAt: input.now,
          updatedAt: input.now,
        } as Match;
        matches.set(m.id, m);
        return m;
      },
      updateRoundTrackerState: async (id: string, data: UpdateRoundTrackerInput) => {
        const m = matches.get(id)!;
        Object.assign(m, data);
        return m;
      },
      finalizeFromRoundTrackerTx: async (input: FinalizeRoundTrackerTxInput) => {
        const m = matches.get(input.matchId)!;
        if (m.status !== 'IN_PROGRESS') return { claimed: false };
        m.status = 'COMPLETED';
        m.pointsA = input.pointsA;
        m.pointsB = input.pointsB;
        m.winnerDiscordId = input.winnerDiscordId;
        m.playerAVideoUrl = input.submitterIsPlayerA ? input.videoProof.rawUrl : m.playerAVideoUrl;
        m.playerBVideoUrl = !input.submitterIsPlayerA ? input.videoProof.rawUrl : m.playerBVideoUrl;
        m.completedAt = input.now;
        proofs.push({
          matchId: m.id,
          matchCode: m.matchCode,
          normalizedUrl: input.videoProof.normalizedUrl,
        });
        return { claimed: true, match: m };
      },
      attachSearchMessage: async (id) => matches.get(id)!,
      joinOpenMatchAtomically: async (_i: JoinMatchAtomicInput) => ({ joined: false }),
      attachThreadId: async (id, tid) => {
        const m = matches.get(id)!;
        m.threadId = tid;
        return m;
      },
      cancelOpenMatchAtomically: async () => ({ cancelled: false }),
      requestMutualCancelTx: async (id) => ({ bothAgreed: false, match: matches.get(id)! }),
      submitResultAtomically: async (i: SubmitResultAtomicInput) => {
        const m = matches.get(i.matchId)!;
        if (m.status !== 'IN_PROGRESS') return { submitted: false };
        m.status = 'PENDING_CONFIRMATION';
        m.submittedByDiscordId = i.submittedByDiscordId;
        m.pointsA = i.pointsA;
        m.pointsB = i.pointsB;
        m.winnerDiscordId = i.winnerDiscordId;
        m.confirmDeadlineAt = i.confirmDeadlineAt;
        m.submittedAt = i.now;
        if (i.videoProof) {
          if (i.submitterIsPlayerA) m.playerAVideoUrl = i.videoProof.rawUrl;
          else m.playerBVideoUrl = i.videoProof.rawUrl;
          proofs.push({
            matchId: m.id,
            matchCode: m.matchCode,
            normalizedUrl: i.videoProof.normalizedUrl,
          });
        }
        return { submitted: true, match: m };
      },
      freezeMatchUnderReviewAtomically: async (i: SubmitResultAtomicInput) => {
        const m = matches.get(i.matchId)!;
        m.status = 'UNDER_REVIEW';
        return { frozen: true, match: m };
      },
      attachResultMessage: async (id) => matches.get(id)!,
      saveAdditionalProof: async (p) => matches.get(p.matchId)!,
      claimConfirmTransition: async (matchId, confirmedByDiscordId, now) => {
        const m = matches.get(matchId)!;
        if (m.status !== 'PENDING_CONFIRMATION') return { claimed: false };
        m.status = 'COMPLETED';
        m.confirmedByDiscordId = confirmedByDiscordId;
        m.completedAt = now;
        return { claimed: true, match: m };
      },
      updateMatchFinalElo: async (id, d) => {
        const m = matches.get(id)!;
        Object.assign(m, d);
        return m;
      },
      freezeMatchAsDisputedTx: async () => {
        throw new Error('unused');
      },
      claimForfeitAndBanTx: async (_i: ForfeitTransitionInput) => ({ claimed: false }),
      recordDisconnectRedoTx: async (_i: RecordDisconnectRedoInput) => {
        throw new Error('unused');
      },
    };

    const policy: MatchGuildPolicy = {
      guildId,
      currentSeasonNumber: 1,
      searchChannelId: '1579441895891935365',
      resultsChannelId: '1579632054956466237',
      moderatorRoleIds: [],
      confirmTimeoutMinutes: 30,
      leaverPenaltyTotalElo: 25,
      leaverQueueBanMinutes: 120,
      randomAuditPercent: 10,
      requireVideoOnEveryMatch: true,
      allowedVideoHosts: ['medal.tv', 'youtube.com', 'youtu.be'],
    };

    const mm = new MatchmakingService(
      matchStore,
      eloService,
      scheduler,
      async () => policy,
      silentLogger,
      {},
      () => 0.99,
      integrityService,
    );

    const t0 = new Date('2026-12-15T12:00:00Z');
    const joined = await mm.createMatchedPairFromQueue({
      guildId,
      playerADiscordId: 'p1',
      playerBDiscordId: 'p2',
      matchMode: 'F2P_VS_F2P',
      abilityCode: 'FIRE',
      abilityName: 'Fire Ability',
      matchmakingNote: 'exact mirror match',
      now: t0,
    });

    // Submitting via /1vs1-results WITHOUT a video clip is rejected when requireVideoOnEveryMatch = true
    await expect(
      mm.submitResult({
        guildId,
        matchCode: joined.match.matchCode,
        submitterDiscordId: 'p1',
        scoreInput: '3-0',
        winnerDiscordId: 'p1',
        now: new Date(t0.getTime() + 180_000),
      }),
    ).rejects.toThrow(/video clip is required/i);

    // Round 1: Symmetric 2-step confirmation (p2 clicks A -> p1 confirms)
    const r1Claim = await mm.recordRoundClaim({
      guildId,
      matchCode: joined.match.matchCode,
      actorDiscordId: 'p2',
      roundNumber: 1,
      claimedOutcome: 'A',
    });
    expect(r1Claim.lockedImmediately).toBe(false);
    expect(r1Claim.needsOpponentConfirm).toBe(true);
    const r1 = await mm.confirmPendingRound({
      guildId,
      matchCode: joined.match.matchCode,
      actorDiscordId: 'p1',
      roundNumber: 1,
    });
    expect(r1.activeRound).toBe(2);

    // Round 2: Winner (p1) claims own win -> requires opponent confirm
    const r2Claim = await mm.recordRoundClaim({
      guildId,
      matchCode: joined.match.matchCode,
      actorDiscordId: 'p1',
      roundNumber: 2,
      claimedOutcome: 'A',
    });
    expect(r2Claim.needsOpponentConfirm).toBe(true);
    await expect(
      mm.confirmPendingRound({
        guildId,
        matchCode: joined.match.matchCode,
        actorDiscordId: 'p1',
        roundNumber: 2,
      }),
    ).rejects.toThrow(/only your opponent can confirm it/i);

    const r2Done = await mm.confirmPendingRound({
      guildId,
      matchCode: joined.match.matchCode,
      actorDiscordId: 'p2',
      roundNumber: 2,
    });
    expect(r2Done.activeRound).toBe(3); // Must still play Round 3 even at 2-0!

    // Round 3: p1 claims B -> p2 confirms (decisive 2 - 1, no draws)
    await mm.recordRoundClaim({
      guildId,
      matchCode: joined.match.matchCode,
      actorDiscordId: 'p1',
      roundNumber: 3,
      claimedOutcome: 'B',
    });
    const r3Done = await mm.confirmPendingRound({
      guildId,
      matchCode: joined.match.matchCode,
      actorDiscordId: 'p2',
      roundNumber: 3,
    });
    expect(r3Done.allRoundsLocked).toBe(true);
    expect(r3Done.scoreA).toBe(2);
    expect(r3Done.scoreB).toBe(1);

    // Non-YouTube/Medal link rejected
    await expect(
      mm.submitClipAndFinalizeRoundMatch({
        guildId,
        matchCode: joined.match.matchCode,
        submitterDiscordId: 'p1',
        videoUrl: 'https://example.com/fake-video',
        now: new Date(t0.getTime() + 200_000),
      }),
    ).rejects.toThrow();

    // 1st player's valid Medal.tv clip moves match to PENDING_CONFIRMATION (requires opponent clip/confirmation before awarding Elo)
    const firstClip = await mm.submitClipAndFinalizeRoundMatch({
      guildId,
      matchCode: joined.match.matchCode,
      submitterDiscordId: 'p1',
      videoUrl: 'https://medal.tv/games/roblox/clips/abc12345',
      now: new Date(t0.getTime() + 200_000),
    });
    expect(firstClip.frozenUnderReview).toBe(false);
    expect(firstClip.pendingConfirmation).toBeDefined();
    expect(firstClip.confirmed).toBeUndefined();

    // Opponent submits their clip -> finalizes match and awards Elo
    const finalized = await mm.submitClipAndFinalizeRoundMatch({
      guildId,
      matchCode: joined.match.matchCode,
      submitterDiscordId: 'p2',
      videoUrl: 'https://youtu.be/dQw4w9WgXcQ',
      now: new Date(t0.getTime() + 205_000),
    });
    expect(finalized.frozenUnderReview).toBe(false);
    expect(finalized.confirmed?.eloOutcome.deltaA).toBeGreaterThan(0);

    // Double-finalization blocked
    await expect(
      mm.submitClipAndFinalizeRoundMatch({
        guildId,
        matchCode: joined.match.matchCode,
        submitterDiscordId: 'p2',
        videoUrl: 'https://youtu.be/dQw4w9WgXcQ',
        now: new Date(t0.getTime() + 210_000),
      }),
    ).rejects.toThrow(/already completed/i);

    // Reusing the exact same Medal.tv clip in a 2nd match is blocked by duplicate-clip detector!
    const match2 = await mm.createMatchedPairFromQueue({
      guildId,
      playerADiscordId: 'p1',
      playerBDiscordId: 'p2',
      matchMode: 'F2P_VS_F2P',
      abilityCode: 'ICE',
      abilityName: 'Ice Ability',
      now: new Date(t0.getTime() + 300_000),
    });
    await mm.recordRoundClaim({ guildId, matchCode: match2.match.matchCode, actorDiscordId: 'p2', roundNumber: 1, claimedOutcome: 'A' });
    await mm.confirmPendingRound({ guildId, matchCode: match2.match.matchCode, actorDiscordId: 'p1', roundNumber: 1 });
    await mm.recordRoundClaim({ guildId, matchCode: match2.match.matchCode, actorDiscordId: 'p2', roundNumber: 2, claimedOutcome: 'A' });
    await mm.confirmPendingRound({ guildId, matchCode: match2.match.matchCode, actorDiscordId: 'p1', roundNumber: 2 });
    await mm.recordRoundClaim({ guildId, matchCode: match2.match.matchCode, actorDiscordId: 'p2', roundNumber: 3, claimedOutcome: 'A' });
    await mm.confirmPendingRound({ guildId, matchCode: match2.match.matchCode, actorDiscordId: 'p1', roundNumber: 3 });

    await expect(
      mm.submitClipAndFinalizeRoundMatch({
        guildId,
        matchCode: match2.match.matchCode,
        submitterDiscordId: 'p1',
        videoUrl: 'https://medal.tv/games/roblox/clips/abc12345?invite=dup',
        now: new Date(t0.getTime() + 500_000),
      }),
    ).rejects.toThrow(/already used in another match/i);
  });

  it('auto-balances 2v2/3v3/4v4 Organized Battles by 1v1 Elo and causes ZERO change to 1v1 Elo', async () => {
    // 2v2 exact balance: (1600+1000=2600) vs (1400+1200=2600)
    const split2v2 = autoBalanceTeamsByElo([
      { discordId: 'u1', elo: 1600 },
      { discordId: 'u2', elo: 1400 },
      { discordId: 'u3', elo: 1200 },
      { discordId: 'u4', elo: 1000 },
    ]);
    expect(split2v2.eloDiff).toBe(0);
    expect(split2v2.avgEloA).toBe(1300);
    expect(split2v2.avgEloB).toBe(1300);

    // 3v3 & 4v4 exact balance
    const split3v3 = autoBalanceTeamsByElo([
      { discordId: 'u1', elo: 1500 },
      { discordId: 'u2', elo: 1400 },
      { discordId: 'u3', elo: 1200 },
      { discordId: 'u4', elo: 1100 },
      { discordId: 'u5', elo: 1000 },
      { discordId: 'u6', elo: 800 },
    ]);
    expect(split3v3.teamA).toHaveLength(3);
    expect(split3v3.teamB).toHaveLength(3);
    expect(split3v3.eloDiff).toBeLessThanOrEqual(100);

    const split4v4 = autoBalanceTeamsByElo([
      { discordId: 'u1', elo: 1600 },
      { discordId: 'u2', elo: 1500 },
      { discordId: 'u3', elo: 1400 },
      { discordId: 'u4', elo: 1300 },
      { discordId: 'u5', elo: 1200 },
      { discordId: 'u6', elo: 1100 },
      { discordId: 'u7', elo: 1000 },
      { discordId: 'u8', elo: 900 },
    ]);
    expect(split4v4.eloDiff).toBe(0);

    // Full BattleService flow verifying ZERO 1v1 Elo mutation
    const guildId = '1579440202265530410';
    const profiles = new Map<string, PlayerProfile>([
      ['u1', makeProfile(guildId, 'u1', 1600)],
      ['u2', makeProfile(guildId, 'u2', 1400)],
      ['u3', makeProfile(guildId, 'u3', 1200)],
      ['u4', makeProfile(guildId, 'u4', 1000)],
    ]);
    const battles = new Map<string, OrganizedBattle>();

    const battleStore: BattleStore = {
      createBattle: async (input) => {
        const b: OrganizedBattle = {
          id: `btl_${battles.size + 1}`,
          battleCode: input.battleCode,
          guildId: input.guildId,
          hostDiscordId: input.hostDiscordId,
          mode: input.mode,
          teamSetup: input.teamSetup,
          allowP2W: input.allowP2W,
          status: 'OPEN',
          note: input.note,
          channelId: input.channelId,
          lobbyMessageId: null,
          threadId: null,
          rosterDiscordIds: [],
          teamADiscordIds: [],
          teamBDiscordIds: [],
          captainADiscordId: null,
          captainBDiscordId: null,
          nextPickCaptain: null,
          winnerTeam: null,
          videoUrl: null,
          startedAt: null,
          completedAt: null,
          createdAt: new Date(),
          updatedAt: new Date(),
        };
        battles.set(b.id, b);
        return b;
      },
      findBattleByCode: async (_g, code) =>
        Array.from(battles.values()).find((b) => b.battleCode === code) ?? null,
      updateBattle: async (id, data) => {
        const b = battles.get(id)!;
        Object.assign(b, data);
        return b;
      },
      getPlayersInfo: async (_g, ids) => {
        const map = new Map<string, { elo: number; isVerified: boolean }>();
        for (const id of ids) {
          const p = profiles.get(id);
          if (p) map.set(id, { elo: p.elo, isVerified: p.isVerified });
        }
        return map;
      },
      completeBattleTx: async (params) => {
        const b = battles.get(params.battleId)!;
        if (b.status !== 'IN_PROGRESS') return { completed: false };
        b.status = 'COMPLETED';
        b.winnerTeam = params.winnerTeam;
        b.videoUrl = params.videoUrl;
        for (const id of params.winnerDiscordIds) profiles.get(id)!.battleWins += 1;
        for (const id of params.loserDiscordIds) profiles.get(id)!.battleLosses += 1;
        return { completed: true, battle: b };
      },
    };

    const audit = new StaffAuditService(
      {
        create: async () => ({ id: 'a1' } as never),
        countRecentAllowedPenalties: async () => 0,
      },
      silentLogger,
    );
    const rbac = new RbacService(audit);
    const svc = new BattleService(battleStore, rbac, async () => ({
      guildId,
      founderIds: ['founder_1'],
      moderatorRoleIds: [],
      modMaxPenaltiesPerHour: 5,
    }));

    const lobby = await svc.createBattle({
      guildId,
      hostDiscordId: 'founder_1',
      modeInput: '2v2',
      teamSetupInput: 'auto_balance',
    });

    for (const id of ['u1', 'u2', 'u3', 'u4']) {
      await svc.joinBattle({ guildId, battleCode: lobby.battleCode, discordId: id });
    }

    const started = await svc.startAndSplitTeams({
      guildId,
      battleCode: lobby.battleCode,
      actor: { discordId: 'founder_1', roleIds: [] },
    });
    expect(started.drafting).toBe(false);
    expect(started.avgEloA).toBe(1300);
    expect(started.avgEloB).toBe(1300);

    const completed = await svc.completeBattle({
      guildId,
      battleCode: lobby.battleCode,
      winnerTeam: 'A',
      actor: { discordId: 'founder_1', roleIds: [] },
    });
    expect(completed.status).toBe('COMPLETED');

    // Assert 1v1 Elo is 100% UNCHANGED for every single participant!
    expect(profiles.get('u1')!.elo).toBe(1600);
    expect(profiles.get('u2')!.elo).toBe(1400);
    expect(profiles.get('u3')!.elo).toBe(1200);
    expect(profiles.get('u4')!.elo).toBe(1000);

    // Assert separate battleWins / battleLosses counters updated cleanly
    for (const id of started.battle.teamADiscordIds) {
      expect(profiles.get(id)!.battleWins).toBe(1);
      expect(profiles.get(id)!.wins).toBe(0);
    }
    for (const id of started.battle.teamBDiscordIds) {
      expect(profiles.get(id)!.battleLosses).toBe(1);
      expect(profiles.get(id)!.losses).toBe(0);
    }
  });
});
