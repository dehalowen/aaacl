import type { MatchMode, MatchStatus, PrismaClient, RoundOutcome } from '@prisma/client';
import {
  formatRankDisplay,
  getDefaultRankDefinitions,
  resolveRankForElo,
  type RankTierDefinition,
} from '../../modules/elo/rank-sync.service.js';

export interface PortalOverviewStats {
  verifiedPlayers: number;
  completedMatches: number;
  currentSeason: number;
  topElo: number;
  topPlayerName: string | null;
}

export interface PortalLeaderboardEntry {
  rankPosition: number;
  id: string;
  discordId: string;
  robloxUserId: string | null;
  robloxUsername: string;
  robloxDisplayName: string;
  robloxAvatarUrl: string | null;
  elo: number;
  peakElo: number;
  rankNumber: number;
  rankName: string;
  wins: number;
  losses: number;
  draws: number;
  winRate: number;
  currentWinStreak: number;
  bestWinStreak: number;
}

export interface PortalPlayerMatchSummary {
  matchCode: string;
  opponentName: string;
  opponentId: string;
  abilityName: string;
  matchMode: MatchMode;
  result: 'WIN' | 'LOSS' | 'DRAW';
  scoreLabel: string;
  eloDelta: number | null;
  completedAt: Date | null;
}

export interface PortalPlayerProfile {
  discordId: string;
  robloxUserId: string | null;
  robloxUsername: string;
  robloxDisplayName: string;
  robloxAvatarUrl: string | null;
  elo: number;
  peakElo: number;
  rankNumber: number;
  rankName: string;
  peakRankName: string;
  wins: number;
  losses: number;
  draws: number;
  winRate: number;
  rankedMatchesPlayed: number;
  currentWinStreak: number;
  bestWinStreak: number;
  battleWins: number;
  battleLosses: number;
  verifiedAt: Date | null;
  recentMatches: PortalPlayerMatchSummary[];
}

export interface PortalMatchPlayerSide {
  discordId: string;
  robloxUsername: string;
  robloxAvatarUrl: string | null;
  eloBefore: number;
  eloAfter: number | null;
  eloDelta: number | null;
  rankName: string;
  videoUrl: string | null;
}

export interface PortalMatchCard {
  matchCode: string;
  status: MatchStatus;
  seasonNumber: number;
  matchMode: MatchMode;
  abilityName: string;
  opponentAbilityName: string | null;
  pointsA: number | null;
  pointsB: number | null;
  winnerSide: 'A' | 'B' | 'DRAW' | null;
  round1Result: RoundOutcome | null;
  round2Result: RoundOutcome | null;
  round3Result: RoundOutcome | null;
  playerA: PortalMatchPlayerSide;
  playerB: PortalMatchPlayerSide | null;
  completedAt: Date | null;
  createdAt: Date;
}

export interface PortalDataProvider {
  getOverview(): Promise<PortalOverviewStats>;
  getLeaderboard(limit?: number): Promise<{
    season: number;
    totalVerified: number;
    entries: PortalLeaderboardEntry[];
  }>;
  getPlayerProfile(identifier: string): Promise<PortalPlayerProfile | null>;
  getMatchCard(matchCode: string): Promise<PortalMatchCard | null>;
}

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

const DEFAULT_CACHE_TTL_MS = 45_000;
const MAX_CACHE_ENTRIES = 200;

export function sanitizeExternalHttpsUrl(raw: string | null | undefined): string | null {
  if (!raw) return null;
  try {
    const u = new URL(raw.trim());
    if (u.protocol !== 'https:') return null;
    return u.toString();
  } catch {
    return null;
  }
}

function calcWinRate(wins: number, losses: number): number {
  const decided = wins + losses;
  if (decided <= 0) return 0;
  return Math.round((wins / decided) * 100);
}

export class PrismaPortalDataProvider implements PortalDataProvider {
  private readonly cache = new Map<string, CacheEntry<unknown>>();
  private readonly ttlMs: number;

  constructor(
    private readonly prisma: PrismaClient,
    private readonly primaryGuildId?: string,
    ttlMs = DEFAULT_CACHE_TTL_MS,
  ) {
    this.ttlMs = ttlMs;
  }

  private async cached<T>(key: string, loader: () => Promise<T>): Promise<T> {
    const now = Date.now();
    const hit = this.cache.get(key) as CacheEntry<T> | undefined;
    if (hit && hit.expiresAt > now) {
      return hit.value;
    }

    const value = await loader();
    if (this.cache.size >= MAX_CACHE_ENTRIES) {
      // Prune expired first, then evict oldest
      for (const [k, v] of this.cache.entries()) {
        if (v.expiresAt <= now) this.cache.delete(k);
      }
      while (this.cache.size >= MAX_CACHE_ENTRIES) {
        const oldest = this.cache.keys().next().value;
        if (!oldest) break;
        this.cache.delete(oldest);
      }
    }
    this.cache.set(key, { value, expiresAt: now + this.ttlMs });
    return value;
  }

  private async resolvePrimaryGuildId(): Promise<string | null> {
    if (this.primaryGuildId && this.primaryGuildId.trim().length > 0) {
      return this.primaryGuildId.trim();
    }
    const cfg = await this.prisma.guildConfig.findFirst({
      orderBy: { createdAt: 'asc' },
      select: { guildId: true },
    });
    return cfg?.guildId ?? null;
  }

  private async loadRanks(guildId: string | null): Promise<RankTierDefinition[]> {
    if (!guildId) return getDefaultRankDefinitions();
    const rows = await this.prisma.eloRankDefinition.findMany({
      where: { guildId },
      orderBy: { rankNumber: 'asc' },
    });
    if (rows.length === 0) return getDefaultRankDefinitions();
    return rows.map((r) => ({
      rankNumber: r.rankNumber,
      code: r.code,
      name: r.name,
      minElo: r.minElo,
      maxElo: r.maxElo,
      discordRoleId: r.discordRoleId,
      colorHex: r.colorHex,
    }));
  }

  async getOverview(): Promise<PortalOverviewStats> {
    return this.cached('overview', async () => {
      const guildId = await this.resolvePrimaryGuildId();
      const guildWhere = guildId ? { guildId } : {};

      const [cfg, verifiedPlayers, completedMatches, topPlayer] = await Promise.all([
        guildId
          ? this.prisma.guildConfig.findUnique({
              where: { guildId },
              select: { currentSeasonNumber: true },
            })
          : Promise.resolve(null),
        this.prisma.playerProfile.count({
          where: { ...guildWhere, isVerified: true, underageFlagged: false },
        }),
        this.prisma.match.count({
          where: { ...guildWhere, status: { in: ['COMPLETED', 'FORFEITED'] } },
        }),
        this.prisma.playerProfile.findFirst({
          where: { ...guildWhere, isVerified: true, underageFlagged: false },
          orderBy: [{ elo: 'desc' }, { wins: 'desc' }],
          select: { elo: true, robloxUsername: true },
        }),
      ]);

      return {
        verifiedPlayers,
        completedMatches,
        currentSeason: cfg?.currentSeasonNumber ?? 1,
        topElo: topPlayer?.elo ?? 1000,
        topPlayerName: topPlayer?.robloxUsername ?? null,
      };
    });
  }

  async getLeaderboard(limit = 50): Promise<{
    season: number;
    totalVerified: number;
    entries: PortalLeaderboardEntry[];
  }> {
    const safeLimit = Math.min(100, Math.max(1, Math.floor(limit)));
    return this.cached(`leaderboard:${safeLimit}`, async () => {
      const guildId = await this.resolvePrimaryGuildId();
      const guildWhere = guildId ? { guildId } : {};

      const [cfg, ranks, totalVerified, rows] = await Promise.all([
        guildId
          ? this.prisma.guildConfig.findUnique({
              where: { guildId },
              select: { currentSeasonNumber: true },
            })
          : Promise.resolve(null),
        this.loadRanks(guildId),
        this.prisma.playerProfile.count({
          where: { ...guildWhere, isVerified: true, underageFlagged: false },
        }),
        this.prisma.playerProfile.findMany({
          where: { ...guildWhere, isVerified: true, underageFlagged: false },
          orderBy: [{ elo: 'desc' }, { wins: 'desc' }, { updatedAt: 'asc' }],
          take: safeLimit,
        }),
      ]);

      const entries: PortalLeaderboardEntry[] = rows.map((p, idx) => {
        const tier = resolveRankForElo(p.elo, ranks);
        return {
          rankPosition: idx + 1,
          id: p.robloxUserId ?? p.discordId,
          discordId: p.discordId,
          robloxUserId: p.robloxUserId,
          robloxUsername: p.robloxUsername ?? `Operator_${p.discordId.slice(-4)}`,
          robloxDisplayName:
            p.robloxDisplayName ?? p.robloxUsername ?? `Operator_${p.discordId.slice(-4)}`,
          robloxAvatarUrl: sanitizeExternalHttpsUrl(p.robloxAvatarUrl),
          elo: p.elo,
          peakElo: p.peakElo,
          rankNumber: tier.rankNumber,
          rankName: formatRankDisplay(tier),
          wins: p.wins,
          losses: p.losses,
          draws: p.draws,
          winRate: calcWinRate(p.wins, p.losses),
          currentWinStreak: p.currentWinStreak,
          bestWinStreak: p.bestWinStreak,
        };
      });

      return {
        season: cfg?.currentSeasonNumber ?? 1,
        totalVerified,
        entries,
      };
    });
  }

  async getPlayerProfile(rawIdentifier: string): Promise<PortalPlayerProfile | null> {
    const identifier = rawIdentifier.trim().slice(0, 64);
    if (!identifier) return null;

    return this.cached(`player:${identifier.toLowerCase()}`, async () => {
      const guildId = await this.resolvePrimaryGuildId();
      const guildWhere = guildId ? { guildId } : {};

      const profile = await this.prisma.playerProfile.findFirst({
        where: {
          ...guildWhere,
          isVerified: true,
          underageFlagged: false,
          OR: [
            { discordId: identifier },
            { robloxUserId: identifier },
            { robloxUsername: { equals: identifier, mode: 'insensitive' } },
          ],
        },
      });
      if (!profile) return null;

      const [ranks, matches] = await Promise.all([
        this.loadRanks(profile.guildId),
        this.prisma.match.findMany({
          where: {
            guildId: profile.guildId,
            status: { in: ['COMPLETED', 'FORFEITED'] },
            OR: [
              { playerADiscordId: profile.discordId },
              { playerBDiscordId: profile.discordId },
            ],
          },
          orderBy: { completedAt: 'desc' },
          take: 10,
        }),
      ]);

      const opponentIds = Array.from(
        new Set(
          matches
            .map((m) =>
              m.playerADiscordId === profile.discordId
                ? m.playerBDiscordId
                : m.playerADiscordId,
            )
            .filter((id): id is string => Boolean(id)),
        ),
      );

      const oppProfiles =
        opponentIds.length > 0
          ? await this.prisma.playerProfile.findMany({
              where: { guildId: profile.guildId, discordId: { in: opponentIds } },
              select: { discordId: true, robloxUserId: true, robloxUsername: true },
            })
          : [];
      const oppMap = new Map(oppProfiles.map((o) => [o.discordId, o]));

      const currentRank = resolveRankForElo(profile.elo, ranks);
      const peakRank = resolveRankForElo(profile.peakElo, ranks);

      const recentMatches: PortalPlayerMatchSummary[] = matches.map((m) => {
        const isA = m.playerADiscordId === profile.discordId;
        const oppDiscordId = (isA ? m.playerBDiscordId : m.playerADiscordId) ?? '';
        const opp = oppMap.get(oppDiscordId);
        const myPts = (isA ? m.pointsA : m.pointsB) ?? 0;
        const oppPts = (isA ? m.pointsB : m.pointsA) ?? 0;
        const result: 'WIN' | 'LOSS' | 'DRAW' =
          myPts > oppPts ? 'WIN' : myPts < oppPts ? 'LOSS' : 'DRAW';
        return {
          matchCode: m.matchCode,
          opponentName: opp?.robloxUsername ?? `Operator_${oppDiscordId.slice(-4)}`,
          opponentId: opp?.robloxUserId ?? oppDiscordId,
          abilityName: m.abilityName,
          matchMode: m.matchMode,
          result,
          scoreLabel: `${myPts}-${oppPts}`,
          eloDelta: isA ? m.playerAEloDelta : m.playerBEloDelta,
          completedAt: m.completedAt,
        };
      });

      return {
        discordId: profile.discordId,
        robloxUserId: profile.robloxUserId,
        robloxUsername: profile.robloxUsername ?? `Operator_${profile.discordId.slice(-4)}`,
        robloxDisplayName:
          profile.robloxDisplayName ??
          profile.robloxUsername ??
          `Operator_${profile.discordId.slice(-4)}`,
        robloxAvatarUrl: sanitizeExternalHttpsUrl(profile.robloxAvatarUrl),
        elo: profile.elo,
        peakElo: profile.peakElo,
        rankNumber: currentRank.rankNumber,
        rankName: formatRankDisplay(currentRank),
        peakRankName: formatRankDisplay(peakRank),
        wins: profile.wins,
        losses: profile.losses,
        draws: profile.draws,
        winRate: calcWinRate(profile.wins, profile.losses),
        rankedMatchesPlayed: profile.rankedMatchesPlayed,
        currentWinStreak: profile.currentWinStreak,
        bestWinStreak: profile.bestWinStreak,
        battleWins: profile.battleWins,
        battleLosses: profile.battleLosses,
        verifiedAt: profile.verifiedAt,
        recentMatches,
      };
    });
  }

  async getMatchCard(rawCode: string): Promise<PortalMatchCard | null> {
    const matchCode = rawCode.trim();
    if (!/^\d{6,16}$/.test(matchCode)) return null;

    return this.cached(`match:${matchCode}`, async () => {
      const guildId = await this.resolvePrimaryGuildId();
      const match = await this.prisma.match.findFirst({
        where: {
          ...(guildId ? { guildId } : {}),
          matchCode,
        },
      });
      if (!match) return null;

      const playerIds = [match.playerADiscordId, match.playerBDiscordId].filter(
        (id): id is string => Boolean(id),
      );
      const [ranks, profiles] = await Promise.all([
        this.loadRanks(match.guildId),
        this.prisma.playerProfile.findMany({
          where: { guildId: match.guildId, discordId: { in: playerIds } },
          select: {
            discordId: true,
            robloxUserId: true,
            robloxUsername: true,
            robloxAvatarUrl: true,
          },
        }),
      ]);
      const pMap = new Map(profiles.map((p) => [p.discordId, p]));

      const pA = pMap.get(match.playerADiscordId);
      const pB = match.playerBDiscordId ? pMap.get(match.playerBDiscordId) : undefined;

      const eloABefore = match.playerAEloBefore ?? 1000;
      const eloBBefore = match.playerBEloBefore ?? 1000;
      const eloA = match.playerAEloAfter ?? eloABefore;
      const eloB = match.playerBEloAfter ?? eloBBefore;

      let winnerSide: 'A' | 'B' | 'DRAW' | null = null;
      if (match.pointsA !== null && match.pointsB !== null) {
        if (match.pointsA > match.pointsB) winnerSide = 'A';
        else if (match.pointsB > match.pointsA) winnerSide = 'B';
        else winnerSide = 'DRAW';
      }

      return {
        matchCode: match.matchCode,
        status: match.status,
        seasonNumber: match.seasonNumber,
        matchMode: match.matchMode,
        abilityName: match.abilityName,
        opponentAbilityName: match.opponentAbilityName,
        pointsA: match.pointsA,
        pointsB: match.pointsB,
        winnerSide,
        round1Result: match.round1Result,
        round2Result: match.round2Result,
        round3Result: match.round3Result,
        playerA: {
          discordId: match.playerADiscordId,
          robloxUsername:
            pA?.robloxUsername ?? `Operator_${match.playerADiscordId.slice(-4)}`,
          robloxAvatarUrl: sanitizeExternalHttpsUrl(pA?.robloxAvatarUrl),
          eloBefore: eloABefore,
          eloAfter: match.playerAEloAfter,
          eloDelta: match.playerAEloDelta,
          rankName: formatRankDisplay(resolveRankForElo(eloA, ranks)),
          videoUrl: sanitizeExternalHttpsUrl(match.playerAVideoUrl),
        },
        playerB: match.playerBDiscordId
          ? {
              discordId: match.playerBDiscordId,
              robloxUsername:
                pB?.robloxUsername ?? `Operator_${match.playerBDiscordId.slice(-4)}`,
              robloxAvatarUrl: sanitizeExternalHttpsUrl(pB?.robloxAvatarUrl),
              eloBefore: eloBBefore,
              eloAfter: match.playerBEloAfter,
              eloDelta: match.playerBEloDelta,
              rankName: formatRankDisplay(resolveRankForElo(eloB, ranks)),
              videoUrl: sanitizeExternalHttpsUrl(match.playerBVideoUrl),
            }
          : null,
        completedAt: match.completedAt,
        createdAt: match.createdAt,
      };
    });
  }
}
