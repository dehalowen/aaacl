import type { MatchMode, MatchStatus, PrismaClient, RoundOutcome } from '@prisma/client';
import {
  formatRankDisplay,
  getDefaultRankDefinitions,
  getNextRankProgress,
  resolveRankForElo,
  type RankTierDefinition,
} from '../../modules/elo/rank-sync.service.js';
import {
  SEASON_PIONEER_LIMIT,
  computeRivalriesFromMatches,
  computeSeasonBadges,
  formatPromotionTension,
  isBountyActive,
  type NextTargetRival,
  type PrestigeBadge,
  type RivalryStat,
} from '../../modules/elo/hype.utils.js';

export interface ArenaPulseMatchItem {
  matchCode: string;
  winnerName: string;
  loserName: string;
  scoreLabel: string;
  eloGain: number;
  isDraw: boolean;
  abilityName: string;
}

export interface HallOfClipsItem {
  matchCode: string;
  playerAName: string;
  playerBName: string;
  scoreLabel: string;
  eloSwing: number;
  abilityName: string;
  videoUrl: string;
  hostLabel: 'Medal.tv' | 'YouTube';
}

export interface PortalOverviewStats {
  verifiedPlayers: number;
  completedMatches: number;
  activeLiveMatches: number;
  currentSeason: number;
  topElo: number;
  topPlayerName: string | null;
  recentPulse: ArenaPulseMatchItem[];
  recentClips: HallOfClipsItem[];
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
  kingslayerCount: number;
  isBounty: boolean;
  badges: PrestigeBadge[];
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
  nextRankName: string | null;
  eloToNextRank: number | null;
  progressPercent: number;
  promotionTension: string;
  rankPosition: number | null;
  nextTarget: NextTargetRival | null;
  nemesis: RivalryStat | null;
  favoriteTarget: RivalryStat | null;
  kingslayerCount: number;
  isBounty: boolean;
  badges: PrestigeBadge[];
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
    completedMatches: number;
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
const OVERVIEW_CACHE_TTL_MS = 30_000;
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

export function classifyVerifiedClipUrl(
  raw: string | null | undefined,
): { url: string; hostLabel: 'Medal.tv' | 'YouTube' } | null {
  const safe = sanitizeExternalHttpsUrl(raw);
  if (!safe) return null;
  try {
    const host = new URL(safe).hostname.toLowerCase().replace(/^www\./, '');
    if (host === 'medal.tv' || host.endsWith('.medal.tv')) {
      return { url: safe, hostLabel: 'Medal.tv' };
    }
    if (
      host === 'youtube.com' ||
      host === 'youtu.be' ||
      host === 'm.youtube.com' ||
      host.endsWith('.youtube.com')
    ) {
      return { url: safe, hostLabel: 'YouTube' };
    }
    return null;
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

  private async cached<T>(
    key: string,
    loader: () => Promise<T>,
    customTtlMs?: number,
  ): Promise<T> {
    const now = Date.now();
    const hit = this.cache.get(key) as CacheEntry<T> | undefined;
    if (hit && hit.expiresAt > now) {
      return hit.value;
    }

    const value = await loader();
    if (this.cache.size >= MAX_CACHE_ENTRIES) {
      for (const [k, v] of this.cache.entries()) {
        if (v.expiresAt <= now) this.cache.delete(k);
      }
      while (this.cache.size >= MAX_CACHE_ENTRIES) {
        const oldest = this.cache.keys().next().value;
        if (!oldest) break;
        this.cache.delete(oldest);
      }
    }
    this.cache.set(key, { value, expiresAt: now + (customTtlMs ?? this.ttlMs) });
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

  private async loadSeasonPrestigeIds(
    guildId: string | null,
    seasonNumber: number,
  ): Promise<{ pioneerIds: Set<string>; firstBloodDiscordId: string | null }> {
    const guildWhere = guildId ? { guildId } : {};
    const [pioneers, firstMatch] = await Promise.all([
      this.prisma.playerProfile.findMany({
        where: { ...guildWhere, isVerified: true, underageFlagged: false, verifiedAt: { not: null } },
        orderBy: { verifiedAt: 'asc' },
        take: SEASON_PIONEER_LIMIT,
        select: { discordId: true },
      }),
      this.prisma.match.findFirst({
        where: {
          ...guildWhere,
          seasonNumber,
          status: { in: ['COMPLETED', 'FORFEITED'] },
          winnerDiscordId: { not: null },
        },
        orderBy: { completedAt: 'asc' },
        select: { winnerDiscordId: true },
      }),
    ]);

    return {
      pioneerIds: new Set(pioneers.map((p) => p.discordId)),
      firstBloodDiscordId: firstMatch?.winnerDiscordId ?? null,
    };
  }

  async getOverview(): Promise<PortalOverviewStats> {
    return this.cached(
      'overview',
      async () => {
        const guildId = await this.resolvePrimaryGuildId();
        const guildWhere = guildId ? { guildId } : {};

        const [
          cfg,
          verifiedPlayers,
          completedMatches,
          activeLiveMatches,
          topPlayer,
          recentMatches,
        ] = await Promise.all([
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
          this.prisma.match.count({
            where: {
              ...guildWhere,
              status: { in: ['IN_PROGRESS', 'PENDING_CONFIRMATION'] },
            },
          }),
          this.prisma.playerProfile.findFirst({
            where: { ...guildWhere, isVerified: true, underageFlagged: false },
            orderBy: [{ elo: 'desc' }, { wins: 'desc' }],
            select: { elo: true, robloxUsername: true },
          }),
          this.prisma.match.findMany({
            where: {
              ...guildWhere,
              status: { in: ['COMPLETED', 'FORFEITED'] },
              playerBDiscordId: { not: null },
            },
            orderBy: { completedAt: 'desc' },
            take: 12,
            select: {
              matchCode: true,
              playerADiscordId: true,
              playerBDiscordId: true,
              pointsA: true,
              pointsB: true,
              playerAEloDelta: true,
              playerBEloDelta: true,
              abilityName: true,
              playerAVideoUrl: true,
              playerBVideoUrl: true,
            },
          }),
        ]);

        const involvedIds = Array.from(
          new Set(
            recentMatches
              .flatMap((m) => [m.playerADiscordId, m.playerBDiscordId])
              .filter((id): id is string => Boolean(id)),
          ),
        );
        const profiles =
          involvedIds.length > 0
            ? await this.prisma.playerProfile.findMany({
                where: { ...guildWhere, discordId: { in: involvedIds } },
                select: { discordId: true, robloxUsername: true },
              })
            : [];
        const nameMap = new Map(
          profiles.map((p) => [
            p.discordId,
            p.robloxUsername ?? `Operator_${p.discordId.slice(-4)}`,
          ]),
        );

        const recentPulse: ArenaPulseMatchItem[] = recentMatches.slice(0, 8).map((m) => {
          const nameA = nameMap.get(m.playerADiscordId) ?? `Operator_${m.playerADiscordId.slice(-4)}`;
          const nameB = m.playerBDiscordId
            ? (nameMap.get(m.playerBDiscordId) ?? `Operator_${m.playerBDiscordId.slice(-4)}`)
            : 'Opponent';
          const pA = m.pointsA ?? 0;
          const pB = m.pointsB ?? 0;
          const isDraw = pA === pB;
          const aWon = pA >= pB;
          return {
            matchCode: m.matchCode,
            winnerName: aWon ? nameA : nameB,
            loserName: aWon ? nameB : nameA,
            scoreLabel: aWon ? `${pA}-${pB}` : `${pB}-${pA}`,
            eloGain: Math.max(0, aWon ? (m.playerAEloDelta ?? 0) : (m.playerBEloDelta ?? 0)),
            isDraw,
            abilityName: m.abilityName,
          };
        });

        const recentClips: HallOfClipsItem[] = [];
        for (const m of recentMatches) {
          if (recentClips.length >= 6) break;
          const clip =
            classifyVerifiedClipUrl(m.playerAVideoUrl) ??
            classifyVerifiedClipUrl(m.playerBVideoUrl);
          if (!clip) continue;
          const nameA = nameMap.get(m.playerADiscordId) ?? `Operator_${m.playerADiscordId.slice(-4)}`;
          const nameB = m.playerBDiscordId
            ? (nameMap.get(m.playerBDiscordId) ?? `Operator_${m.playerBDiscordId.slice(-4)}`)
            : 'Opponent';
          recentClips.push({
            matchCode: m.matchCode,
            playerAName: nameA,
            playerBName: nameB,
            scoreLabel: `${m.pointsA ?? 0}-${m.pointsB ?? 0}`,
            eloSwing: Math.max(
              Math.abs(m.playerAEloDelta ?? 0),
              Math.abs(m.playerBEloDelta ?? 0),
            ),
            abilityName: m.abilityName,
            videoUrl: clip.url,
            hostLabel: clip.hostLabel,
          });
        }

        return {
          verifiedPlayers,
          completedMatches,
          activeLiveMatches,
          currentSeason: cfg?.currentSeasonNumber ?? 1,
          topElo: topPlayer?.elo ?? 1000,
          topPlayerName: topPlayer?.robloxUsername ?? null,
          recentPulse,
          recentClips,
        };
      },
      Math.min(this.ttlMs, OVERVIEW_CACHE_TTL_MS),
    );
  }

  async getLeaderboard(limit = 50): Promise<{
    season: number;
    totalVerified: number;
    completedMatches: number;
    entries: PortalLeaderboardEntry[];
  }> {
    const safeLimit = Math.min(100, Math.max(1, Math.floor(limit)));
    return this.cached(`leaderboard:${safeLimit}`, async () => {
      const guildId = await this.resolvePrimaryGuildId();
      const guildWhere = guildId ? { guildId } : {};

      const [cfg, ranks, totalVerified, completedMatches, rows] = await Promise.all([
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
        this.prisma.match.count({
          where: { ...guildWhere, status: { in: ['COMPLETED', 'FORFEITED'] } },
        }),
        this.prisma.playerProfile.findMany({
          where: { ...guildWhere, isVerified: true, underageFlagged: false },
          orderBy: [{ elo: 'desc' }, { wins: 'desc' }, { updatedAt: 'asc' }],
          take: safeLimit,
        }),
      ]);

      const season = cfg?.currentSeasonNumber ?? 1;
      const prestige = await this.loadSeasonPrestigeIds(guildId, season);

      const entries: PortalLeaderboardEntry[] = rows.map((p, idx) => {
        const tier = resolveRankForElo(p.elo, ranks);
        const badges = computeSeasonBadges({
          currentWinStreak: p.currentWinStreak,
          kingslayerCount: p.kingslayerCount,
          isSeasonPioneer: prestige.pioneerIds.has(p.discordId),
          isFirstBlood: prestige.firstBloodDiscordId === p.discordId,
        });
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
          kingslayerCount: p.kingslayerCount,
          isBounty: isBountyActive(p.currentWinStreak),
          badges,
        };
      });

      return {
        season,
        totalVerified,
        completedMatches,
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

      const [cfg, ranks, allMatches, aheadCount] = await Promise.all([
        this.prisma.guildConfig.findUnique({
          where: { guildId: profile.guildId },
          select: { currentSeasonNumber: true },
        }),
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
          take: 150,
        }),
        this.prisma.playerProfile.count({
          where: {
            guildId: profile.guildId,
            isVerified: true,
            underageFlagged: false,
            OR: [
              { elo: { gt: profile.elo } },
              { elo: profile.elo, wins: { gt: profile.wins } },
              {
                elo: profile.elo,
                wins: profile.wins,
                discordId: { lt: profile.discordId },
              },
            ],
          },
        }),
      ]);

      const season = cfg?.currentSeasonNumber ?? 1;
      const prestige = await this.loadSeasonPrestigeIds(profile.guildId, season);

      let nextTarget: NextTargetRival | null = null;
      if (aheadCount > 0) {
        const target = await this.prisma.playerProfile.findFirst({
          where: {
            guildId: profile.guildId,
            isVerified: true,
            underageFlagged: false,
            discordId: { not: profile.discordId },
            OR: [
              { elo: { gt: profile.elo } },
              { elo: profile.elo, wins: { gt: profile.wins } },
              {
                elo: profile.elo,
                wins: profile.wins,
                discordId: { lt: profile.discordId },
              },
            ],
          },
          orderBy: [{ elo: 'asc' }, { wins: 'asc' }, { discordId: 'desc' }],
          select: {
            discordId: true,
            robloxUserId: true,
            robloxUsername: true,
            elo: true,
          },
        });
        if (target) {
          nextTarget = {
            rankPosition: aheadCount,
            discordId: target.discordId,
            profileId: target.robloxUserId ?? target.discordId,
            robloxUsername:
              target.robloxUsername ?? `Operator_${target.discordId.slice(-4)}`,
            elo: target.elo,
            eloAhead: Math.max(0, target.elo - profile.elo),
          };
        }
      }

      const opponentIds = Array.from(
        new Set(
          allMatches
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
      const rivalryOppMap = new Map(
        oppProfiles.map((o) => [
          o.discordId,
          {
            username: o.robloxUsername ?? `Operator_${o.discordId.slice(-4)}`,
            profileId: o.robloxUserId ?? o.discordId,
          },
        ]),
      );

      const { nemesis, favoriteTarget } = computeRivalriesFromMatches(
        profile.discordId,
        allMatches,
        rivalryOppMap,
      );

      const progress = getNextRankProgress(profile.elo, ranks);
      const peakRank = resolveRankForElo(profile.peakElo, ranks);
      const badges = computeSeasonBadges({
        currentWinStreak: profile.currentWinStreak,
        kingslayerCount: profile.kingslayerCount,
        isSeasonPioneer: prestige.pioneerIds.has(profile.discordId),
        isFirstBlood: prestige.firstBloodDiscordId === profile.discordId,
      });

      const recentMatches: PortalPlayerMatchSummary[] = allMatches.slice(0, 10).map((m) => {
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
        rankNumber: progress.currentRank.rankNumber,
        rankName: formatRankDisplay(progress.currentRank),
        peakRankName: formatRankDisplay(peakRank),
        nextRankName: progress.nextRank ? formatRankDisplay(progress.nextRank) : null,
        eloToNextRank: progress.eloToNextRank,
        progressPercent: progress.progressPercent,
        promotionTension: formatPromotionTension({
          nextRank: progress.nextRank,
          eloToNextRank: progress.eloToNextRank ?? 0,
        }),
        rankPosition: aheadCount + 1,
        nextTarget,
        nemesis,
        favoriteTarget,
        kingslayerCount: profile.kingslayerCount,
        isBounty: isBountyActive(profile.currentWinStreak),
        badges,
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
