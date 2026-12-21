import { describe, it, expect, beforeEach } from 'vitest';
import type {
  EloLedger,
  PlayerProfile,
  Prisma,
  StaffAuditLog,
} from '@prisma/client';
import type { EmbedBuilder as DiscordEmbedBuilder } from 'discord.js';
import { createLogger } from '../../src/shared/logger.js';
import { AuthorizationError } from '../../src/shared/errors.js';
import {
  StaffAuditService,
  type AuditLogStore,
  type RecordAuditInput,
} from '../../src/modules/security/audit.service.js';
import { RbacService } from '../../src/modules/security/rbac.service.js';
import {
  RankSyncService,
  getDefaultRankDefinitions,
  resolveRankForElo,
  type DiscordMemberRoleAdapter,
  type RankTierDefinition,
} from '../../src/modules/elo/rank-sync.service.js';
import { StreakService } from '../../src/modules/streaks/streak.service.js';
import type {
  EloStore,
  LedgerEntryWrite,
  PlayerEloUpdateMutation,
} from '../../src/modules/elo/elo.store.js';
import { EloService } from '../../src/modules/elo/elo.service.js';
import { CommandRegistry } from '../../src/bot/commands/registry.js';
import { HybridCommandRouter } from '../../src/bot/commands/router.js';
import type { CommandReplyPayload } from '../../src/bot/commands/types.js';
import { createEloCommands } from '../../src/bot/commands/elo/elo.commands.js';

class InMemoryAuditStore implements AuditLogStore {
  public entries: StaffAuditLog[] = [];
  async create(entry: RecordAuditInput): Promise<StaffAuditLog> {
    const saved: StaffAuditLog = {
      id: `audit_${this.entries.length + 1}`,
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
    this.entries.push(saved);
    return saved;
  }
  async countRecentAllowedPenalties(): Promise<number> {
    return 0;
  }
}

class InMemoryEloStore implements EloStore {
  public players = new Map<string, PlayerProfile>();
  public ledgers: EloLedger[] = [];
  public ranks: RankTierDefinition[] = getDefaultRankDefinitions().map((r) => ({
    ...r,
    discordRoleId: `role_rank_${r.rankNumber}`,
  }));
  public priorMatchesCount = 0;
  private seq = 1;

  private key(guildId: string, discordId: string): string {
    return `${guildId}:${discordId}`;
  }

  seedPlayer(
    guildId: string,
    discordId: string,
    overrides: Partial<PlayerProfile> = {},
  ): PlayerProfile {
    const now = new Date('2026-12-07T10:00:00Z');
    const elo = overrides.elo ?? 1000;
    const rank = resolveRankForElo(elo, this.ranks);
    const profile: PlayerProfile = {
      id: `p_${this.seq++}`,
      guildId,
      discordId,
      robloxUserId: overrides.robloxUserId ?? `${100000 + this.seq}`,
      robloxUsername: overrides.robloxUsername ?? `Player_${discordId}`,
      robloxDisplayName: overrides.robloxDisplayName ?? `Player_${discordId}`,
      robloxAvatarUrl: overrides.robloxAvatarUrl ?? null,
      robloxAccountCreatedAt: new Date('2023-01-01T00:00:00Z'),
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
      currentRankCode: overrides.currentRankCode ?? rank.code,
      peakRankCode: overrides.peakRankCode ?? rank.code,
      rankedMatchesPlayed: overrides.rankedMatchesPlayed ?? 12,
      wins: overrides.wins ?? 0,
      losses: overrides.losses ?? 0,
      draws: overrides.draws ?? 0,
      battleWins: overrides.battleWins ?? 0,
      battleLosses: overrides.battleLosses ?? 0,
      currentWinStreak: overrides.currentWinStreak ?? 0,
      bestWinStreak: overrides.bestWinStreak ?? 0,
      streakStartedAt: overrides.streakStartedAt ?? null,
      lastStreakBrokenByDiscordId: null,
      kingslayerCount: overrides.kingslayerCount ?? 0,
      lastKingslayerAt: overrides.lastKingslayerAt ?? null,
      lastMatchAt: overrides.lastMatchAt ?? null,
      region: overrides.region ?? null,
      regionMode: overrides.regionMode ?? 'BALANCED',
      regionUpdatedAt: overrides.regionUpdatedAt ?? null,
      createdAt: now,
      updatedAt: now,
    };
    this.players.set(this.key(guildId, discordId), profile);
    return { ...profile };
  }

  async getRankDefinitions(): Promise<RankTierDefinition[]> {
    return this.ranks.map((r) => ({ ...r }));
  }

  async findPlayer(guildId: string, discordId: string): Promise<PlayerProfile | null> {
    const found = this.players.get(this.key(guildId, discordId));
    return found ? { ...found } : null;
  }

  async findOrCreatePlayer(guildId: string, discordId: string): Promise<PlayerProfile> {
    const found = this.players.get(this.key(guildId, discordId));
    if (found) return { ...found };
    return this.seedPlayer(guildId, discordId, { isVerified: true, rankedMatchesPlayed: 12 });
  }

  async hasLedgerIdempotencyKey(idempotencyKey: string): Promise<boolean> {
    return this.ledgers.some((l) => l.idempotencyKey === idempotencyKey);
  }

  private applyMutation(guildId: string, m: PlayerEloUpdateMutation): PlayerProfile {
    const existing = this.players.get(this.key(guildId, m.discordId));
    const base = existing ?? this.seedPlayer(guildId, m.discordId);
    const updated: PlayerProfile = {
      ...base,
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
    this.players.set(this.key(guildId, m.discordId), updated);
    return { ...updated };
  }

  private writeLedger(entry: LedgerEntryWrite, createdAt = new Date()): EloLedger {
    const row: EloLedger = {
      id: `led_${this.seq++}`,
      ...entry,
      actorRole: entry.actorRole ?? null,
      createdAt,
    };
    this.ledgers.push(row);
    return { ...row };
  }

  async commitMatchOutcomeTx(params: {
    guildId: string;
    playerAMutation: PlayerEloUpdateMutation;
    playerBMutation: PlayerEloUpdateMutation;
    ledgerA: LedgerEntryWrite;
    ledgerB: LedgerEntryWrite;
  }) {
    const existingA = this.ledgers.find(
      (l) => l.idempotencyKey === params.ledgerA.idempotencyKey,
    );
    const existingB = this.ledgers.find(
      (l) => l.idempotencyKey === params.ledgerB.idempotencyKey,
    );
    if (existingA || existingB) {
      const profileA = await this.findOrCreatePlayer(
        params.guildId,
        params.playerAMutation.discordId,
      );
      const profileB = await this.findOrCreatePlayer(
        params.guildId,
        params.playerBMutation.discordId,
      );
      return {
        alreadyApplied: true,
        profileA,
        profileB,
        ledgerA: existingA,
        ledgerB: existingB,
      };
    }

    const profileA = this.applyMutation(params.guildId, params.playerAMutation);
    const profileB = this.applyMutation(params.guildId, params.playerBMutation);
    const ledgerA = this.writeLedger(params.ledgerA, params.playerAMutation.lastMatchAt);
    const ledgerB = this.writeLedger(params.ledgerB, params.playerBMutation.lastMatchAt);
    return { alreadyApplied: false, profileA, profileB, ledgerA, ledgerB };
  }

  async commitStaffAdjustmentTx(params: {
    guildId: string;
    discordId: string;
    eloAfter: number;
    peakElo: number;
    currentRankCode: string;
    peakRankCode: string;
    ledger: LedgerEntryWrite;
  }) {
    const existing = await this.findOrCreatePlayer(params.guildId, params.discordId);
    const updated: PlayerProfile = {
      ...existing,
      elo: params.eloAfter,
      peakElo: params.peakElo,
      currentRankCode: params.currentRankCode,
      peakRankCode: params.peakRankCode,
      updatedAt: new Date(),
    };
    this.players.set(this.key(params.guildId, params.discordId), updated);
    const ledger = this.writeLedger(params.ledger);
    return { profile: { ...updated }, ledger };
  }

  async sumLedgerDeltaSince(guildId: string, discordId: string, since: Date) {
    return this.ledgers
      .filter(
        (l) =>
          l.guildId === guildId &&
          l.discordId === discordId &&
          l.createdAt >= since,
      )
      .reduce((acc, row) => acc + row.delta, 0);
  }

  async countCompletedMatchesBetweenSince(): Promise<number> {
    return this.priorMatchesCount;
  }

  async listLedgerEntries(
    guildId: string,
    discordId: string,
    offset: number,
    limit: number,
  ) {
    const filtered = this.ledgers
      .filter((l) => l.guildId === guildId && l.discordId === discordId)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
    return {
      items: filtered.slice(offset, offset + limit),
      total: filtered.length,
    };
  }

  async listLeaderboard(guildId: string, offset: number, limit: number) {
    const sorted = Array.from(this.players.values())
      .filter((p) => p.guildId === guildId && p.isVerified)
      .sort((a, b) => b.elo - a.elo || b.wins - a.wins);
    return {
      items: sorted.slice(offset, offset + limit),
      total: sorted.length,
    };
  }

  async listActiveStreaks(guildId: string, minStreak: number, limit: number) {
    return Array.from(this.players.values())
      .filter(
        (p) => p.guildId === guildId && p.isVerified && p.currentWinStreak >= minStreak,
      )
      .sort((a, b) => b.currentWinStreak - a.currentWinStreak || b.elo - a.elo)
      .slice(0, limit);
  }

  async listBestStreaks(guildId: string, limit: number) {
    return Array.from(this.players.values())
      .filter((p) => p.guildId === guildId && p.isVerified && p.bestWinStreak >= 1)
      .sort((a, b) => b.bestWinStreak - a.bestWinStreak || b.elo - a.elo)
      .slice(0, limit);
  }
}

describe('Phase 3: Transactional EloLedger, 10-Rank Sync, #streaks & Dual Commands', () => {
  let store: InMemoryEloStore;
  let auditStore: InMemoryAuditStore;
  let memberRoles: Map<string, Set<string>>;
  let publishedStreakEmbeds: DiscordEmbedBuilder[];
  let eloService: EloService;
  let router: HybridCommandRouter;

  beforeEach(() => {
    store = new InMemoryEloStore();
    auditStore = new InMemoryAuditStore();
    memberRoles = new Map();
    publishedStreakEmbeds = [];

    const logger = createLogger({ level: 'silent' });
    const auditService = new StaffAuditService(auditStore, logger);
    const rbacService = new RbacService(auditService);

    const roleAdapter: DiscordMemberRoleAdapter = {
      async getMemberRoleIds(_guildId, discordId) {
        return Array.from(memberRoles.get(discordId) ?? []);
      },
      async addRole(_guildId, discordId, roleId) {
        const set = memberRoles.get(discordId) ?? new Set<string>();
        set.add(roleId);
        memberRoles.set(discordId, set);
      },
      async removeRole(_guildId, discordId, roleId) {
        const set = memberRoles.get(discordId) ?? new Set<string>();
        set.delete(roleId);
        memberRoles.set(discordId, set);
      },
    };

    const rankSyncService = new RankSyncService(roleAdapter, logger);
    const streakService = new StreakService(
      {
        async sendEmbed(_guildId, _channelId, embed) {
          publishedStreakEmbeds.push(embed);
        },
      },
      logger,
    );

    eloService = new EloService(
      store,
      rankSyncService,
      streakService,
      rbacService,
      auditService,
      async (guildId) => ({
        guildId,
        currentSeasonNumber: 1,
        leaverPenaltyTotalElo: 25,
        streakConfig: {
          streaksChannelId: 'chan_streaks',
          streakMilestones: [3, 5, 7, 10, 15, 20, 25],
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

    const registry = new CommandRegistry();
    registry.registerMany(createEloCommands(eloService));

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
        staffChannelIds: new Set(['chan_staff_mod']),
      }),
    });
  });

  it('applies ranked match Elo transactionally, enforces idempotencyKey, and computes Elo Earned Today', async () => {
    store.seedPlayer('guild_1', 'pA', { elo: 1000, rankedMatchesPlayed: 15 });
    store.seedPlayer('guild_1', 'pB', { elo: 1000, rankedMatchesPlayed: 15 });

    const today = new Date('2026-12-07T14:00:00Z');
    const first = await eloService.applyRankedMatchOutcome({
      guildId: 'guild_1',
      matchId: 'm_1',
      matchCode: '4829105731',
      playerADiscordId: 'pA',
      playerBDiscordId: 'pB',
      pointsA: 3,
      pointsB: 0,
      now: today,
    });

    expect(first.alreadyApplied).toBe(false);
    expect(first.deltaA).toBe(10);
    expect(first.eloAfterA).toBe(1010);
    expect(first.deltaB).toBe(-10);
    expect(first.eloAfterB).toBe(990);

    // Duplicate confirmation with same matchId -> idempotent NO-OP
    const duplicate = await eloService.applyRankedMatchOutcome({
      guildId: 'guild_1',
      matchId: 'm_1',
      matchCode: '4829105731',
      playerADiscordId: 'pA',
      playerBDiscordId: 'pB',
      pointsA: 3,
      pointsB: 0,
      now: today,
    });
    expect(duplicate.alreadyApplied).toBe(true);
    expect(store.ledgers).toHaveLength(2);
    expect((await store.findPlayer('guild_1', 'pA'))?.elo).toBe(1010);
    // Elo Earned Today
    expect(await eloService.getEloEarnedToday('guild_1', 'pA', today)).toBe(10);
    expect(await eloService.getEloEarnedToday('guild_1', 'pB', today)).toBe(-10);
  });

  it('auto promotes and auto demotes across all 10 rank boundaries while NEVER touching non-rank roles', async () => {
    const ranks = await eloService.getRankDefinitions('guild_1');
    expect(resolveRankForElo(0, ranks).code).toBe('RANK_1_STARTER');
    expect(resolveRankForElo(1099, ranks).code).toBe('RANK_1_STARTER');
    expect(resolveRankForElo(1100, ranks).code).toBe('RANK_2_BEGINNER');
    expect(resolveRankForElo(1299, ranks).code).toBe('RANK_3_LEARNER');
    expect(resolveRankForElo(1300, ranks).code).toBe('RANK_4_IMPROVING');
    expect(resolveRankForElo(2049, ranks).code).toBe('RANK_9_MASTER');
    expect(resolveRankForElo(2050, ranks).code).toBe('RANK_10_ELITE');

    // Seed pA at 1095 (r1) and pB at 1105 (r2) with non-rank roles intact
    store.seedPlayer('guild_1', 'pA', { elo: 1095, rankedMatchesPlayed: 15 });
    store.seedPlayer('guild_1', 'pB', { elo: 1105, rankedMatchesPlayed: 15 });

    memberRoles.set(
      'pA',
      new Set(['role_verified', 'role_booster', 'role_mod', 'role_rank_1']),
    );
    memberRoles.set(
      'pB',
      new Set(['role_verified', 'role_founder', 'role_rank_2']),
    );

    const promo = await eloService.applyRankedMatchOutcome({
      guildId: 'guild_1',
      matchId: 'm_boundary',
      matchCode: '5511223344',
      playerADiscordId: 'pA',
      playerBDiscordId: 'pB',
      pointsA: 3,
      pointsB: 0,
    });

    // pA promoted 795 -> 811 (Starter -> Beginner), pB demoted 805 -> 789 (Beginner -> Starter)
    expect(promo.rankSyncA?.direction).toBe('PROMOTED');
    expect(promo.rankSyncA?.newRank.code).toBe('RANK_2_BEGINNER');
    expect(promo.rankSyncB?.direction).toBe('DEMOTED');
    expect(promo.rankSyncB?.newRank.code).toBe('RANK_1_STARTER');

    // Non-rank roles MUST remain untouched!
    expect(Array.from(memberRoles.get('pA') ?? []).sort()).toEqual([
      'role_booster',
      'role_mod',
      'role_rank_2',
      'role_verified',
    ]);
    expect(Array.from(memberRoles.get('pB') ?? []).sort()).toEqual([
      'role_founder',
      'role_rank_1',
      'role_verified',
    ]);
  });

  it('triggers #streaks milestone at 3 wins, preserves streak on 1.5-1.5 draw, and triggers STREAK BROKEN at >= 5', async () => {
    store.seedPlayer('guild_1', 'streaker', {
      elo: 1100,
      rankedMatchesPlayed: 15,
      currentWinStreak: 2,
      bestWinStreak: 2,
    });
    store.seedPlayer('guild_1', 'opp', {
      elo: 1100,
      rankedMatchesPlayed: 15,
      currentWinStreak: 0,
      bestWinStreak: 0,
    });

    // Win #3 -> hits milestone 3 -> posts 🔥 3 WIN STREAK!
    const win3 = await eloService.applyRankedMatchOutcome({
      guildId: 'guild_1',
      matchId: 'm_s3',
      matchCode: '1111111111',
      playerADiscordId: 'streaker',
      playerBDiscordId: 'opp',
      pointsA: 2,
      pointsB: 1,
    });
    expect(win3.streakAnnouncement?.milestonePosted).toBe(true);
    expect(publishedStreakEmbeds).toHaveLength(1);
    expect(publishedStreakEmbeds[0]?.toJSON().title).toContain('3 WIN STREAK');

    // 1.5 - 1.5 Draw is rejected in AAL and preserves streak at 3
    await expect(
      eloService.applyRankedMatchOutcome({
        guildId: 'guild_1',
        matchId: 'm_draw',
        matchCode: '2222222222',
        playerADiscordId: 'streaker',
        playerBDiscordId: 'opp',
        pointsA: 1.5,
        pointsB: 1.5,
      }),
    ).rejects.toThrow(/Draws are disabled in AAL/);
    expect((await store.findPlayer('guild_1', 'streaker'))?.currentWinStreak).toBe(3);

    // Push streaker to 5 wins, then opp beats streaker -> 💥 STREAK BROKEN!
    const pStreaker = store.players.get('guild_1:streaker')!;
    pStreaker.currentWinStreak = 5;
    pStreaker.bestWinStreak = 5;

    const shutdown = await eloService.applyRankedMatchOutcome({
      guildId: 'guild_1',
      matchId: 'm_break',
      matchCode: '3333333333',
      playerADiscordId: 'opp',
      playerBDiscordId: 'streaker',
      pointsA: 3,
      pointsB: 0,
    });
    expect(shutdown.streakAnnouncement?.breakerPosted).toBe(true);
    expect((await store.findPlayer('guild_1', 'streaker'))?.currentWinStreak).toBe(0);
    expect((await store.findPlayer('guild_1', 'streaker'))?.bestWinStreak).toBe(5);
    expect(publishedStreakEmbeds[1]?.toJSON().title).toContain('STREAK BROKEN');
  });

  it('enforces Founder-only /elo-adjust + StaffAuditLog + sensitiveStaffOnly public prefix block', async () => {
    store.seedPlayer('guild_1', '123456789012345678', { elo: 1000 });

    // Non-Founder moderator exceeding ±100 cap denied directly
    await expect(
      eloService.adjustPlayerElo({
        guildId: 'guild_1',
        actor: { discordId: 'mod_1', roleIds: ['role_mod'] },
        targetDiscordId: '123456789012345678',
        delta: 150,
        reason: 'Unauthorized mod elo bump over cap',
      }),
    ).rejects.toThrowError(AuthorizationError);

    const replies: CommandReplyPayload[] = [];
    // Public channel ?elo-adjust blocked by sensitiveStaffOnly
    const blockedPublic = await router.route({
      source: 'prefix',
      guildId: 'guild_1',
      channelId: 'chan_public',
      actorDiscordId: 'founder_1',
      actorRoleIds: [],
      commandName: 'elo-adjust',
      prefixTokens: ['<@123456789012345678>', '50', 'Season', 'compensation'],
      reply: async (p) => {
        replies.push(p);
      },
    });
    expect(blockedPublic.executed).toBe(false);
    expect(blockedPublic.blockedReason).toBe(
      'SENSITIVE_STAFF_PREFIX_PUBLIC_CHANNEL_BLOCKED',
    );

    // Founder /elo-adjust via slash succeeds ephemerally + writes ledger & StaffAuditLog
    const allowedSlash = await router.route({
      source: 'slash',
      guildId: 'guild_1',
      channelId: 'chan_public',
      actorDiscordId: 'founder_1',
      actorRoleIds: [],
      commandName: 'elo-adjust',
      slashArgs: {
        member: '123456789012345678',
        delta: 50,
        reason: 'Compensating adjustment for bugged match',
      },
      reply: async (p) => {
        replies.push(p);
      },
    });
    expect(allowedSlash.executed).toBe(true);
    expect(replies[1]?.ephemeral).toBe(true);
    expect((await store.findPlayer('guild_1', '123456789012345678'))?.elo).toBe(1050);
    expect(
      auditStore.entries.some(
        (e) => e.action === 'elo-adjust' && e.allowed === true,
      ),
    ).toBe(true);
  });

  it('routes /elo, /elo-preview, /ranks, /streaks, /leaderboard (?lb), and /profile (?p) via both / and ?', async () => {
    store.seedPlayer('guild_1', '111111111111111111', {
      elo: 1350,
      wins: 10,
      losses: 2,
      currentWinStreak: 4,
      bestWinStreak: 6,
      robloxUsername: 'TopAce',
    });
    store.seedPlayer('guild_1', '222222222222222222', {
      elo: 1050,
      wins: 5,
      losses: 4,
      robloxUsername: 'ChallengerB',
    });

    const commandsToVerify: Array<{
      source: 'slash' | 'prefix';
      name: string;
      slashArgs?: Record<string, string | number>;
      prefixTokens?: string[];
      expectText: string;
    }> = [
      {
        source: 'slash',
        name: 'elo',
        slashArgs: { member: '111111111111111111' },
        expectText: '1350',
      },
      {
        source: 'prefix',
        name: 'elo-preview',
        prefixTokens: ['<@222222222222222222>'],
        expectText: 'Pre-Match 3-Round Elo Stakes Preview',
      },
      {
        source: 'prefix',
        name: 'ranks',
        prefixTokens: [],
        expectText: '**r10:**',
      },
      {
        source: 'slash',
        name: 'streaks',
        slashArgs: {},
        expectText: 'TopAce',
      },
      {
        source: 'prefix',
        name: 'lb',
        prefixTokens: [],
        expectText: 'Ability Arena League (AAL) • Competitive 1v1 Leaderboard',
      },
      {
        source: 'prefix',
        name: 'p',
        prefixTokens: ['<@111111111111111111>'],
        expectText: 'Ability Arena League (AAL) • Operator Profile',
      },
    ];

    for (const tc of commandsToVerify) {
      const replies: CommandReplyPayload[] = [];
      const res = await router.route({
        source: tc.source,
        guildId: 'guild_1',
        channelId: 'chan_bot_cmds',
        actorDiscordId: '111111111111111111',
        actorRoleIds: [],
        commandName: tc.name,
        slashArgs: tc.slashArgs,
        prefixTokens: tc.prefixTokens,
        reply: async (p) => {
          replies.push(p);
        },
      });

      expect(res.executed).toBe(true);
      const serialized = JSON.stringify(
        replies.map((r) => ({
          content: r.content,
          embeds: r.embeds?.map((e) => e.toJSON()),
        })),
      );
      expect(serialized).toContain(tc.expectText);
    }
  });
});
