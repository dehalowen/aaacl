import { describe, it, expect, beforeEach } from 'vitest';
import type { EmbedBuilder } from 'discord.js';
import type {
  IntegrityFlag,
  IntegrityFlagStatus,
  Match,
  PairLock,
  PairMatchHistory,
  Prisma,
} from '@prisma/client';
import { createLogger } from '../../src/shared/logger.js';
import { ConflictError } from '../../src/shared/errors.js';
import { getDefaultRankDefinitions } from '../../src/modules/elo/rank-sync.service.js';
import {
  canonicalPair,
  validateAndNormalizeVideoUrl,
} from '../../src/modules/matches/match-utils.js';
import type {
  CreateIntegrityFlagInput,
  IntegrityStore,
  ProofDuplicateHit,
} from '../../src/modules/integrity/integrity.store.js';
import {
  IntegrityService,
  formatUtcDateKey,
} from '../../src/modules/integrity/integrity.service.js';

class InMemoryIntegrityStore implements IntegrityStore {
  public flags: IntegrityFlag[] = [];
  public pairHistory = new Map<string, PairMatchHistory>();
  public pairLocks: PairLock[] = [];
  public proofs: ProofDuplicateHit[] = [];
  public normalizedProofUrls = new Map<string, ProofDuplicateHit>();
  public activePoolCount = 12;
  public completedMatches: Match[] = [];
  private seq = 1;

  addProofRecord(hit: ProofDuplicateHit, normalizedUrl: string): void {
    this.proofs.push(hit);
    this.normalizedProofUrls.set(normalizedUrl, hit);
  }

  async findDuplicateVideoProof(
    _guildId: string,
    normalizedUrl: string,
  ): Promise<ProofDuplicateHit | null> {
    return this.normalizedProofUrls.get(normalizedUrl) ?? null;
  }

  async createFlag(input: CreateIntegrityFlagInput): Promise<IntegrityFlag> {
    const flag: IntegrityFlag = {
      id: `flag_${this.seq++}`,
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
    this.flags.push(flag);
    return { ...flag };
  }

  async listFlags(
    guildId: string,
    status?: IntegrityFlagStatus,
    limit = 20,
  ): Promise<IntegrityFlag[]> {
    return this.flags
      .filter((f) => f.guildId === guildId && (!status || f.status === status))
      .slice(0, limit);
  }

  async findFlagById(flagId: string): Promise<IntegrityFlag | null> {
    return this.flags.find((f) => f.id === flagId) ?? null;
  }

  async resolveFlag(
    flagId: string,
    status: 'REVIEWED' | 'DISMISSED' | 'ACTIONED',
    reviewerDiscordId: string,
    note: string,
    now: Date,
  ): Promise<IntegrityFlag> {
    const f = this.flags.find((x) => x.id === flagId)!;
    f.status = status;
    f.reviewedByDiscordId = reviewerDiscordId;
    f.reviewedAt = now;
    f.metadataJson = { resolutionNote: note } as Prisma.JsonValue;
    return { ...f };
  }

  async upsertDailyPairHistory(params: {
    guildId: string;
    playerADiscordId: string;
    playerBDiscordId: string;
    utcDate: string;
    winnerDiscordId: string | null;
    now: Date;
  }): Promise<PairMatchHistory> {
    const [low, high] = canonicalPair(
      params.playerADiscordId,
      params.playerBDiscordId,
    );
    const key = `${params.guildId}:${low}:${high}:${params.utcDate}`;
    const prev = this.pairHistory.get(key);
    const lowWon = params.winnerDiscordId === low;
    const highWon = params.winnerDiscordId === high;
    const isDraw = params.winnerDiscordId === null;

    const next: PairMatchHistory = prev
      ? {
          ...prev,
          matchCount: prev.matchCount + 1,
          lowWins: prev.lowWins + (lowWon ? 1 : 0),
          highWins: prev.highWins + (highWon ? 1 : 0),
          draws: prev.draws + (isDraw ? 1 : 0),
          lastMatchAt: params.now,
          updatedAt: params.now,
        }
      : {
          id: `ph_${this.seq++}`,
          guildId: params.guildId,
          playerLowDiscordId: low,
          playerHighDiscordId: high,
          utcDate: params.utcDate,
          matchCount: 1,
          lowWins: lowWon ? 1 : 0,
          highWins: highWon ? 1 : 0,
          draws: isDraw ? 1 : 0,
          lastMatchAt: params.now,
          createdAt: params.now,
          updatedAt: params.now,
        };

    this.pairHistory.set(key, next);
    return { ...next };
  }

  async listPairHistorySince(
    guildId: string,
    playerADiscordId: string,
    playerBDiscordId: string,
    sinceUtcDate: string,
  ): Promise<PairMatchHistory[]> {
    const [low, high] = canonicalPair(playerADiscordId, playerBDiscordId);
    return Array.from(this.pairHistory.values())
      .filter(
        (h) =>
          h.guildId === guildId &&
          h.playerLowDiscordId === low &&
          h.playerHighDiscordId === high &&
          h.utcDate >= sinceUtcDate,
      )
      .sort((a, b) => a.utcDate.localeCompare(b.utcDate));
  }

  async countActivePlayersInRankRange(): Promise<number> {
    return this.activePoolCount;
  }

  async findActivePairLock(
    guildId: string,
    playerADiscordId: string,
    playerBDiscordId: string,
    now: Date,
  ): Promise<PairLock | null> {
    const [low, high] = canonicalPair(playerADiscordId, playerBDiscordId);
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

  async createAutoPairLock(params: {
    guildId: string;
    playerADiscordId: string;
    playerBDiscordId: string;
    reason: string;
    expiresAt: Date;
  }): Promise<PairLock> {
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
      isAutoApplied: true,
      issuedByDiscordId: null,
      expiresAt: params.expiresAt,
      revokedAt: null,
      revokedByDiscordId: null,
      revokeReason: null,
      createdAt: new Date(),
    };
    this.pairLocks.push(lock);
    return { ...lock };
  }

  async listRecentCompletedMatchesBetween(
    guildId: string,
    playerADiscordId: string,
    playerBDiscordId: string,
    limit: number,
  ): Promise<Match[]> {
    return this.completedMatches
      .filter(
        (m) =>
          m.guildId === guildId &&
          ((m.playerADiscordId === playerADiscordId &&
            m.playerBDiscordId === playerBDiscordId) ||
            (m.playerADiscordId === playerBDiscordId &&
              m.playerBDiscordId === playerADiscordId)),
      )
      .slice(0, limit);
  }

  async listRecentCompletedMatchesForPlayer(
    guildId: string,
    discordId: string,
    limit: number,
  ): Promise<Match[]> {
    return this.completedMatches
      .filter(
        (m) =>
          m.guildId === guildId &&
          (m.playerADiscordId === discordId || m.playerBDiscordId === discordId),
      )
      .slice(0, limit);
  }
}

function makeFakeMatch(overrides: Partial<Match>): Match {
  const now = new Date('2026-12-07T15:00:00Z');
  return {
    id: overrides.id ?? 'm_1',
    matchCode: overrides.matchCode ?? '4829105731',
    guildId: overrides.guildId ?? 'guild_1',
    seasonNumber: 1,
    status: overrides.status ?? 'COMPLETED',
    matchMode: overrides.matchMode ?? 'F2P_VS_F2P',
    abilityCode: 'FIREBALL',
    abilityName: 'Fireball',
    opponentAbilityCode: null,
    opponentAbilityName: null,
    creatorDiscordId: overrides.playerADiscordId ?? 'pA',
    playerADiscordId: overrides.playerADiscordId ?? 'pA',
    playerBDiscordId: overrides.playerBDiscordId ?? 'pB',
    playerAEloBefore: 1000,
    playerBEloBefore: 1000,
    playerAEloAfter: 1016,
    playerBEloAfter: 984,
    playerAEloDelta: 16,
    playerBEloDelta: -16,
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
    submittedByDiscordId: overrides.playerADiscordId ?? 'pA',
    confirmedByDiscordId: overrides.playerBDiscordId ?? 'pB',
    pointsA: 3,
    pointsB: 0,
    winnerDiscordId: overrides.winnerDiscordId ?? 'pA',
    resultSource: 'PLAYER_CONFIRMED',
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
    startedAt: overrides.startedAt ?? new Date(now.getTime() - 300_000),
    submittedAt: now,
    completedAt: now,
    createdAt: now,
    updatedAt: now,
  };
}

describe('Phase 5: Integrity / Anti-Abuse Detector & Rank-Aware Weekly Pair Lock', () => {
  const allRanks = getDefaultRankDefinitions();
  let store: InMemoryIntegrityStore;
  let staffAlerts: EmbedBuilder[];
  let service: IntegrityService;

  beforeEach(() => {
    store = new InMemoryIntegrityStore();
    staffAlerts = [];
    service = new IntegrityService(
      store,
      async (guildId) => ({
        guildId,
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
      {
        async sendAlertEmbed(_g, _ch, embed) {
          staffAlerts.push(embed);
        },
      },
      createLogger({ level: 'silent' }),
    );
  });

  it('flags TOO_FAST_MATCH when match is submitted under 90 seconds and alerts #staff-alerts', async () => {
    const startedAt = new Date('2026-12-07T15:00:00Z');
    const submittedAt = new Date(startedAt.getTime() + 42_000); // 42s < 90s
    const match = makeFakeMatch({ startedAt, status: 'IN_PROGRESS' });

    const res = await service.checkSpeedAnomaly({
      guildId: 'guild_1',
      match,
      submitterDiscordId: 'pA',
      now: submittedAt,
    });

    expect(res.isTooFast).toBe(true);
    expect(res.durationSeconds).toBe(42);
    expect(res.flag?.flagType).toBe('TOO_FAST_MATCH');
    expect(staffAlerts).toHaveLength(1);
    expect(staffAlerts[0]?.toJSON().title).toContain('TOO_FAST_MATCH');

    // Normal 120s match does NOT trigger
    const okRes = await service.checkSpeedAnomaly({
      guildId: 'guild_1',
      match,
      submitterDiscordId: 'pA',
      now: new Date(startedAt.getTime() + 120_000),
    });
    expect(okRes.isTooFast).toBe(false);
  });

  it('auto-applies a 7-day PairLock in populated ranks (>= 8 active players) on 3 consecutive heavy days', async () => {
    store.activePoolCount = 15; // Populated Rank 4 Improving bracket
    const rank4 = allRanks[3]!;

    const day1 = new Date('2026-12-05T14:00:00Z');
    const day2 = new Date('2026-12-06T14:00:00Z');
    const day3 = new Date('2026-12-07T14:00:00Z');

    // Seed 3 matches on Day 1 and 3 matches on Day 2
    for (const d of [day1, day2]) {
      for (let i = 0; i < 3; i += 1) {
        await store.upsertDailyPairHistory({
          guildId: 'guild_1',
          playerADiscordId: 'pA',
          playerBDiscordId: 'pB',
          utcDate: formatUtcDateKey(d),
          winnerDiscordId: 'pA',
          now: d,
        });
      }
    }
    // 2 matches already on Day 3 -> 3rd match triggers evaluation!
    for (let i = 0; i < 2; i += 1) {
      await store.upsertDailyPairHistory({
        guildId: 'guild_1',
        playerADiscordId: 'pA',
        playerBDiscordId: 'pB',
        utcDate: formatUtcDateKey(day3),
        winnerDiscordId: 'pA',
        now: day3,
      });
    }

    const report = await service.evaluateCompletedMatch({
      guildId: 'guild_1',
      match: makeFakeMatch({ id: 'm_farm', playerADiscordId: 'pA', playerBDiscordId: 'pB' }),
      playerARank: rank4,
      playerBRank: rank4,
      allRanks,
      now: day3,
    });

    expect(report.pairFarming.triggered).toBe(true);
    expect(report.pairFarming.exemptedSmallPool).toBe(false);
    expect(report.pairFarming.flagCreated?.flagType).toBe(
      'CONSTANT_DAILY_PAIR_FARMING',
    );
    expect(report.pairFarming.pairLockCreated).not.toBeNull();
    expect(store.pairLocks).toHaveLength(1);
    // Lock blocks pA & pB, does NOT block pA & pC!
    expect(await store.findActivePairLock('guild_1', 'pA', 'pB', day3)).not.toBeNull();
    expect(await store.findActivePairLock('guild_1', 'pA', 'pC', day3)).toBeNull();
  });

  it('exempts small top-rank pools (e.g. 3 active Rank 10 Elites) from auto PairLock and logs soft notice', async () => {
    store.activePoolCount = 3; // Only 3 active players in Rank 9/10!
    const rank10 = allRanks[9]!;

    const day1 = new Date('2026-12-05T14:00:00Z');
    const day2 = new Date('2026-12-06T14:00:00Z');
    const day3 = new Date('2026-12-07T14:00:00Z');

    for (const d of [day1, day2]) {
      for (let i = 0; i < 3; i += 1) {
        await store.upsertDailyPairHistory({
          guildId: 'guild_1',
          playerADiscordId: 'elite1',
          playerBDiscordId: 'elite2',
          utcDate: formatUtcDateKey(d),
          winnerDiscordId: 'elite1',
          now: d,
        });
      }
    }
    for (let i = 0; i < 2; i += 1) {
      await store.upsertDailyPairHistory({
        guildId: 'guild_1',
        playerADiscordId: 'elite1',
        playerBDiscordId: 'elite2',
        utcDate: formatUtcDateKey(day3),
        winnerDiscordId: 'elite2',
        now: day3,
      });
    }

    const report = await service.evaluateCompletedMatch({
      guildId: 'guild_1',
      match: makeFakeMatch({
        id: 'm_elite',
        playerADiscordId: 'elite1',
        playerBDiscordId: 'elite2',
        winnerDiscordId: 'elite1',
      }),
      playerARank: rank10,
      playerBRank: rank10,
      allRanks,
      now: day3,
    });

    expect(report.pairFarming.triggered).toBe(true);
    expect(report.pairFarming.exemptedSmallPool).toBe(true);
    expect(report.pairFarming.pairLockCreated).toBeNull();
    expect(store.pairLocks).toHaveLength(0);
    expect(report.pairFarming.flagCreated?.flagType).toBe(
      'LOW_POPULATION_POOL_EXEMPTION',
    );
    expect(report.pairFarming.flagCreated?.severity).toBe('INFO');
  });

  it('flags ONE_SIDED_BOOST_SUSPECT when Player A beats Player B 5+ times in a row while losing >=65% vs others', async () => {
    const rank4 = allRanks[3]!;

    // 5 consecutive wins of booster over feeder
    for (let i = 1; i <= 5; i += 1) {
      store.completedMatches.push(
        makeFakeMatch({
          id: `pair_${i}`,
          playerADiscordId: 'booster',
          playerBDiscordId: 'feeder',
          winnerDiscordId: 'booster',
        }),
      );
    }

    // 6 matches of booster vs random opponents -> loses 5/6 (83% loss rate >= 65%)
    for (let i = 1; i <= 6; i += 1) {
      store.completedMatches.push(
        makeFakeMatch({
          id: `other_${i}`,
          playerADiscordId: 'booster',
          playerBDiscordId: `random_${i}`,
          winnerDiscordId: i === 1 ? 'booster' : `random_${i}`,
        }),
      );
    }

    const report = await service.evaluateCompletedMatch({
      guildId: 'guild_1',
      match: store.completedMatches[0]!,
      playerARank: rank4,
      playerBRank: rank4,
      allRanks,
      now: new Date('2026-12-07T15:00:00Z'),
    });

    expect(report.oneSidedBoostFlag).not.toBeNull();
    expect(report.oneSidedBoostFlag?.flagType).toBe('ONE_SIDED_BOOST_SUSPECT');
  });

  it('rejects duplicate clips in the same match AND reused clips across matches (including youtu.be vs youtube.com equivalence)', async () => {
    const ytLong = validateAndNormalizeVideoUrl(
      'https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=42s',
    );
    const ytShort = validateAndNormalizeVideoUrl(
      'https://youtu.be/dQw4w9WgXcQ?si=tracking123',
    );
    expect(ytLong.normalizedUrl).toBe(ytShort.normalizedUrl);

    const medalA = validateAndNormalizeVideoUrl(
      'https://medal.tv/games/roblox/clips/clipXYZ999?invite=cr-1',
    );
    const medalB = validateAndNormalizeVideoUrl(
      'https://medal.tv/clips/clipXYZ999',
    );
    expect(medalA.normalizedUrl).toBe(medalB.normalizedUrl);

    // Record YouTube clip from Player A in match_1
    store.addProofRecord(
      {
        source: 'MATCH_PROOF',
        matchId: 'match_1',
        submittedByDiscordId: 'pA',
        videoUrl: ytLong.rawUrl,
      },
      ytLong.normalizedUrl,
    );

    // 1. Same match: Player B tries to submit equivalent youtu.be link -> REJECTED!
    await expect(
      service.assertUniqueVideoProof({
        guildId: 'guild_1',
        matchId: 'match_1',
        matchCode: '1111111111',
        submitterDiscordId: 'pB',
        normalizedUrl: ytShort.normalizedUrl,
        rawUrl: ytShort.rawUrl,
      }),
    ).rejects.toThrowError(ConflictError);

    // 2. Older match reuse: Player A tries to reuse same clip in match_2 -> REJECTED!
    await expect(
      service.assertUniqueVideoProof({
        guildId: 'guild_1',
        matchId: 'match_2',
        matchCode: '2222222222',
        submitterDiscordId: 'pA',
        normalizedUrl: ytShort.normalizedUrl,
        rawUrl: ytShort.rawUrl,
      }),
    ).rejects.toThrowError(ConflictError);

    expect(
      store.flags.filter((f) => f.flagType === 'DUPLICATE_VIDEO_PROOF'),
    ).toHaveLength(2);
  });
});
