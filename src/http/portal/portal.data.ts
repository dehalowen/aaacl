import type {
  AbilityTier,
  MatchMode,
  MatchStatus,
  PrismaClient,
  RoundOutcome,
} from '@prisma/client';
import {
  formatRankDisplay,
  formatRankLabelForElo,
  getDefaultRankDefinitions,
  getNextRankProgress,
  resolveRankForElo,
  type RankTierDefinition,
} from '../../modules/elo/rank-sync.service.js';
import {
  previewMatchStakes,
  type MatchStakesPreview,
} from '../../modules/elo/aacl-elo-calculator.js';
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

export interface PortalEloHistoryPoint {
  eloAfter: number;
  delta: number;
  reason: string;
  matchCode: string | null;
  createdAt: Date;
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
  eloHistory?: PortalEloHistoryPoint[];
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

export interface PortalSearchResults {
  query: string;
  players: Array<{
    id: string;
    username: string;
    elo: number;
    rankName: string;
  }>;
  matches: Array<{
    matchCode: string;
    status: MatchStatus;
    abilityName: string;
    scoreLabel: string;
  }>;
  abilities: Array<{
    name: string;
    tier: AbilityTier;
  }>;
}

export interface PortalMatchFeedItem {
  matchCode: string;
  status: MatchStatus;
  matchMode: MatchMode;
  abilityName: string;
  opponentAbilityName: string | null;
  playerAName: string;
  playerAId: string;
  playerBName: string | null;
  playerBId: string | null;
  scoreLabel: string;
  eloDeltaA: number | null;
  eloDeltaB: number | null;
  winnerSide: 'A' | 'B' | 'DRAW' | null;
  clipUrl: string | null;
  clipHost: 'Medal.tv' | 'YouTube' | null;
  createdAt: Date;
  completedAt: Date | null;
}

export interface PortalMatchesFeed {
  season: number;
  liveCount: number;
  completedCount: number;
  disputedCount: number;
  clipCount: number;
  matches: PortalMatchFeedItem[];
}

export interface PortalMetaAbilityStat {
  code: string;
  name: string;
  tier: AbilityTier;
  picks: number;
  wins: number;
  losses: number;
  winRate: number;
  topSpecialist: {
    username: string;
    id: string;
    wins: number;
  } | null;
}

export interface PortalMetaIntel {
  season: number;
  totalLoggedMatches: number;
  f2pMatches: number;
  p2wMatches: number;
  mixedMatches: number;
  abilities: PortalMetaAbilityStat[];
}

export interface PortalCompareOperatorOption {
  id: string;
  discordId: string;
  username: string;
  elo: number;
  rankName: string;
}

export interface PortalCompareData {
  season: number;
  options: PortalCompareOperatorOption[];
  playerA: PortalPlayerProfile | null;
  playerB: PortalPlayerProfile | null;
  headToHead: {
    matches: number;
    winsA: number;
    winsB: number;
    draws: number;
  };
  stakesPreview: MatchStakesPreview | null;
}

export interface PortalRankTierSummary {
  rankNumber: number;
  code: string;
  name: string;
  minElo: number;
  maxElo: number | null;
  playerCount: number;
  sharePercent: number;
  colorHex: string | null;
}

export interface PortalRanksOverview {
  season: number;
  totalVerified: number;
  maxPlayerCount?: number;
  maxSharePercent?: number;
  tiers: PortalRankTierSummary[];
}

export interface PortalDataProvider {
  getOverview(): Promise<PortalOverviewStats>;
  getLeaderboard(limit?: number, region?: string): Promise<{
    season: number;
    totalVerified: number;
    completedMatches: number;
    entries: PortalLeaderboardEntry[];
  }>;
  getPlayerProfile(identifier: string): Promise<PortalPlayerProfile | null>;
  getMatchCard(matchCode: string): Promise<PortalMatchCard | null>;
  search?(query: string): Promise<PortalSearchResults>;
  getMatchesFeed?(limit?: number): Promise<PortalMatchesFeed>;
  getMetaIntel?(): Promise<PortalMetaIntel>;
  getCompareData?(idA?: string, idB?: string): Promise<PortalCompareData>;
  getRanksOverview?(): Promise<PortalRanksOverview>;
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

  async getLeaderboard(limit = 50, region?: string): Promise<{
    season: number;
    totalVerified: number;
    completedMatches: number;
    entries: PortalLeaderboardEntry[];
  }> {
    const safeLimit = Math.min(100, Math.max(1, Math.floor(limit)));
    const normalizedRegion =
      region && region.toUpperCase() !== 'ALL'
        ? region.trim().toUpperCase().replace(/-/g, '_')
        : '';
    const cacheKey = normalizedRegion
      ? `leaderboard:${safeLimit}:${normalizedRegion}`
      : `leaderboard:${safeLimit}`;
    return this.cached(cacheKey, async () => {
      const guildId = await this.resolvePrimaryGuildId();
      const guildWhere = guildId ? { guildId } : {};
      const regionWhere = normalizedRegion ? { region: normalizedRegion } : {};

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
          where: { ...guildWhere, ...regionWhere, isVerified: true, underageFlagged: false },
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
          rankName: formatRankLabelForElo(p.elo, tier),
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

      const eloHistoryRows = await this.prisma.eloLedger.findMany({
        where: { guildId: profile.guildId, discordId: profile.discordId },
        orderBy: { createdAt: 'desc' },
        take: 30,
        select: {
          eloAfter: true,
          delta: true,
          reason: true,
          createdAt: true,
          match: {
            select: { matchCode: true },
          },
        },
      });
      const eloHistory: PortalEloHistoryPoint[] = eloHistoryRows
        .slice()
        .reverse()
        .map((row) => ({
          eloAfter: row.eloAfter,
          delta: row.delta,
          reason: row.reason,
          matchCode: row.match?.matchCode ?? null,
          createdAt: row.createdAt,
        }));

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
        rankName: formatRankLabelForElo(profile.elo, progress.currentRank),
        peakRankName: formatRankLabelForElo(profile.peakElo, peakRank),
        nextRankName: progress.nextRank ? progress.nextRank.name : null,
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
        eloHistory,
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
          rankName: formatRankLabelForElo(eloA, resolveRankForElo(eloA, ranks)),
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
              rankName: formatRankLabelForElo(eloB, resolveRankForElo(eloB, ranks)),
              videoUrl: sanitizeExternalHttpsUrl(match.playerBVideoUrl),
            }
          : null,
        completedAt: match.completedAt,
        createdAt: match.createdAt,
      };
    });
  }

  async search(rawQuery: string): Promise<PortalSearchResults> {
    const query = rawQuery.trim().slice(0, 64);
    const cacheKey = `search:${query.toLowerCase()}`;
    return this.cached(
      cacheKey,
      async () => {
        const guildId = await this.resolvePrimaryGuildId();
        if (!guildId) {
          return { query, players: [], matches: [], abilities: [] };
        }
        const ranks = await this.loadRanks(guildId);
        const [playerRows, matchRows, abilityRows] = await Promise.all([
          this.prisma.playerProfile.findMany({
            where: {
              guildId,
              isVerified: true,
              underageFlagged: false,
              ...(query
                ? {
                    OR: [
                      { robloxUsername: { contains: query, mode: 'insensitive' } },
                      { robloxDisplayName: { contains: query, mode: 'insensitive' } },
                      { robloxUserId: { contains: query } },
                      { discordId: { contains: query } },
                    ],
                  }
                : {}),
            },
            orderBy: { elo: 'desc' },
            take: 6,
            select: {
              discordId: true,
              robloxUserId: true,
              robloxUsername: true,
              elo: true,
            },
          }),
          this.prisma.match.findMany({
            where: {
              guildId,
              status: {
                in: [
                  'IN_PROGRESS',
                  'PENDING_CONFIRMATION',
                  'COMPLETED',
                  'DISPUTED',
                  'UNDER_REVIEW',
                  'FORFEITED',
                ],
              },
              ...(query
                ? {
                    OR: [
                      { matchCode: { contains: query } },
                      { abilityName: { contains: query, mode: 'insensitive' } },
                    ],
                  }
                : {}),
            },
            orderBy: { createdAt: 'desc' },
            take: 5,
            select: {
              matchCode: true,
              status: true,
              abilityName: true,
              pointsA: true,
              pointsB: true,
            },
          }),
          this.prisma.abilityOption.findMany({
            where: {
              guildId,
              isEnabled: true,
              ...(query
                ? { name: { contains: query, mode: 'insensitive' } }
                : {}),
            },
            orderBy: { name: 'asc' },
            take: 6,
            select: { name: true, tier: true },
          }),
        ]);

        return {
          query,
          players: playerRows.map((p) => ({
            id: p.robloxUserId ?? p.discordId,
            username: p.robloxUsername ?? `Operator_${p.discordId.slice(-4)}`,
            elo: p.elo,
            rankName: formatRankLabelForElo(p.elo, resolveRankForElo(p.elo, ranks)),
          })),
          matches: matchRows.map((m) => ({
            matchCode: m.matchCode,
            status: m.status,
            abilityName: m.abilityName,
            scoreLabel:
              m.pointsA !== null && m.pointsB !== null
                ? `${m.pointsA}-${m.pointsB}`
                : 'LIVE',
          })),
          abilities: abilityRows,
        };
      },
      25_000,
    );
  }

  async getMatchesFeed(limit = 40): Promise<PortalMatchesFeed> {
    const safeLimit = Math.min(Math.max(1, limit), 60);
    return this.cached(
      `matches:feed:${safeLimit}`,
      async () => {
        const guildId = await this.resolvePrimaryGuildId();
        if (!guildId) {
          return {
            season: 1,
            liveCount: 0,
            completedCount: 0,
            disputedCount: 0,
            clipCount: 0,
            matches: [],
          };
        }

        const [cfg, rows, liveCount, completedCount, disputedCount] =
          await Promise.all([
            this.prisma.guildConfig.findUnique({
              where: { guildId },
              select: { currentSeasonNumber: true },
            }),
            this.prisma.match.findMany({
              where: {
                guildId,
                status: {
                  in: [
                    'IN_PROGRESS',
                    'PENDING_CONFIRMATION',
                    'COMPLETED',
                    'DISPUTED',
                    'UNDER_REVIEW',
                    'FORFEITED',
                  ],
                },
              },
              orderBy: [{ createdAt: 'desc' }],
              take: safeLimit,
            }),
            this.prisma.match.count({
              where: {
                guildId,
                status: { in: ['IN_PROGRESS', 'PENDING_CONFIRMATION'] },
              },
            }),
            this.prisma.match.count({ where: { guildId, status: 'COMPLETED' } }),
            this.prisma.match.count({
              where: { guildId, status: { in: ['DISPUTED', 'UNDER_REVIEW'] } },
            }),
          ]);

        const playerIds = new Set<string>();
        for (const m of rows) {
          playerIds.add(m.playerADiscordId);
          if (m.playerBDiscordId) playerIds.add(m.playerBDiscordId);
        }
        const profiles =
          playerIds.size > 0
            ? await this.prisma.playerProfile.findMany({
                where: { guildId, discordId: { in: Array.from(playerIds) } },
                select: {
                  discordId: true,
                  robloxUserId: true,
                  robloxUsername: true,
                },
              })
            : [];
        const pMap = new Map(profiles.map((p) => [p.discordId, p]));

        let clipCount = 0;
        const matches: PortalMatchFeedItem[] = rows.map((m) => {
          const pA = pMap.get(m.playerADiscordId);
          const pB = m.playerBDiscordId ? pMap.get(m.playerBDiscordId) : undefined;
          const clip =
            classifyVerifiedClipUrl(m.playerAVideoUrl) ??
            classifyVerifiedClipUrl(m.playerBVideoUrl);
          if (clip) clipCount += 1;

          let winnerSide: 'A' | 'B' | 'DRAW' | null = null;
          if (m.pointsA !== null && m.pointsB !== null) {
            if (m.pointsA > m.pointsB) winnerSide = 'A';
            else if (m.pointsB > m.pointsA) winnerSide = 'B';
            else winnerSide = 'DRAW';
          }

          return {
            matchCode: m.matchCode,
            status: m.status,
            matchMode: m.matchMode,
            abilityName: m.abilityName,
            opponentAbilityName: m.opponentAbilityName,
            playerAName:
              pA?.robloxUsername ?? `Operator_${m.playerADiscordId.slice(-4)}`,
            playerAId: pA?.robloxUserId ?? m.playerADiscordId,
            playerBName: m.playerBDiscordId
              ? pB?.robloxUsername ?? `Operator_${m.playerBDiscordId.slice(-4)}`
              : null,
            playerBId: m.playerBDiscordId
              ? pB?.robloxUserId ?? m.playerBDiscordId
              : null,
            scoreLabel:
              m.pointsA !== null && m.pointsB !== null
                ? `${m.pointsA}-${m.pointsB}`
                : 'LIVE',
            eloDeltaA: m.playerAEloDelta,
            eloDeltaB: m.playerBEloDelta,
            winnerSide,
            clipUrl: clip?.url ?? null,
            clipHost: clip?.hostLabel ?? null,
            createdAt: m.createdAt,
            completedAt: m.completedAt,
          };
        });

        return {
          season: cfg?.currentSeasonNumber ?? 1,
          liveCount,
          completedCount,
          disputedCount,
          clipCount,
          matches,
        };
      },
      30_000,
    );
  }

  async getMetaIntel(): Promise<PortalMetaIntel> {
    return this.cached(
      'meta:intel',
      async () => {
        const guildId = await this.resolvePrimaryGuildId();
        if (!guildId) {
          return {
            season: 1,
            totalLoggedMatches: 0,
            f2pMatches: 0,
            p2wMatches: 0,
            mixedMatches: 0,
            abilities: [],
          };
        }

        const [cfg, abilityOptions, completedMatches] = await Promise.all([
          this.prisma.guildConfig.findUnique({
            where: { guildId },
            select: { currentSeasonNumber: true },
          }),
          this.prisma.abilityOption.findMany({
            where: { guildId, isEnabled: true },
            orderBy: [{ tier: 'asc' }, { name: 'asc' }],
          }),
          this.prisma.match.findMany({
            where: { guildId, status: 'COMPLETED' },
            select: {
              matchMode: true,
              abilityCode: true,
              abilityName: true,
              opponentAbilityCode: true,
              opponentAbilityName: true,
              playerADiscordId: true,
              playerBDiscordId: true,
              pointsA: true,
              pointsB: true,
            },
            take: 500,
            orderBy: { completedAt: 'desc' },
          }),
        ]);

        const playerIds = new Set<string>();
        for (const m of completedMatches) {
          playerIds.add(m.playerADiscordId);
          if (m.playerBDiscordId) playerIds.add(m.playerBDiscordId);
        }
        const profiles =
          playerIds.size > 0
            ? await this.prisma.playerProfile.findMany({
                where: { guildId, discordId: { in: Array.from(playerIds) } },
                select: {
                  discordId: true,
                  robloxUserId: true,
                  robloxUsername: true,
                },
              })
            : [];
        const pMap = new Map(profiles.map((p) => [p.discordId, p]));

        let f2pMatches = 0;
        let p2wMatches = 0;
        let mixedMatches = 0;

        const bucket = new Map<
          string,
          {
            code: string;
            name: string;
            tier: AbilityTier;
            picks: number;
            wins: number;
            losses: number;
            winnerCounts: Map<string, number>;
          }
        >();

        for (const ab of abilityOptions) {
          bucket.set(ab.code.toLowerCase(), {
            code: ab.code,
            name: ab.name,
            tier: ab.tier,
            picks: 0,
            wins: 0,
            losses: 0,
            winnerCounts: new Map(),
          });
        }

        const ensureBucket = (code: string, name: string, fallbackTier: AbilityTier) => {
          const key = code.toLowerCase();
          let entry = bucket.get(key);
          if (!entry) {
            entry = {
              code,
              name,
              tier: fallbackTier,
              picks: 0,
              wins: 0,
              losses: 0,
              winnerCounts: new Map(),
            };
            bucket.set(key, entry);
          }
          return entry;
        };

        for (const m of completedMatches) {
          if (m.matchMode === 'F2P_VS_F2P') f2pMatches += 1;
          else if (m.matchMode === 'P2W_VS_P2W') p2wMatches += 1;
          else mixedMatches += 1;

          const fallbackTier: AbilityTier =
            m.matchMode === 'P2W_VS_P2W' || m.matchMode === 'P2W_VS_F2P'
              ? 'P2W'
              : 'F2P';
          const abA = ensureBucket(m.abilityCode, m.abilityName, fallbackTier);
          const abB = ensureBucket(
            m.opponentAbilityCode ?? m.abilityCode,
            m.opponentAbilityName ?? m.abilityName,
            m.matchMode === 'P2W_VS_F2P' ? 'F2P' : fallbackTier,
          );

          abA.picks += 1;
          if (m.playerBDiscordId) abB.picks += 1;

          if (m.pointsA !== null && m.pointsB !== null) {
            if (m.pointsA > m.pointsB) {
              abA.wins += 1;
              abB.losses += 1;
              abA.winnerCounts.set(
                m.playerADiscordId,
                (abA.winnerCounts.get(m.playerADiscordId) ?? 0) + 1,
              );
            } else if (m.pointsB > m.pointsA && m.playerBDiscordId) {
              abB.wins += 1;
              abA.losses += 1;
              abB.winnerCounts.set(
                m.playerBDiscordId,
                (abB.winnerCounts.get(m.playerBDiscordId) ?? 0) + 1,
              );
            }
          }
        }

        const abilities: PortalMetaAbilityStat[] = Array.from(bucket.values())
          .map((item) => {
            let bestId: string | null = null;
            let bestWins = 0;
            for (const [did, w] of item.winnerCounts.entries()) {
              if (w > bestWins) {
                bestId = did;
                bestWins = w;
              }
            }
            const sp = bestId ? pMap.get(bestId) : undefined;
            return {
              code: item.code,
              name: item.name,
              tier: item.tier,
              picks: item.picks,
              wins: item.wins,
              losses: item.losses,
              winRate: calcWinRate(item.wins, item.losses),
              topSpecialist: bestId
                ? {
                    username: sp?.robloxUsername ?? `Operator_${bestId.slice(-4)}`,
                    id: sp?.robloxUserId ?? bestId,
                    wins: bestWins,
                  }
                : null,
            };
          })
          .sort((a, b) => b.picks - a.picks || b.winRate - a.winRate || a.name.localeCompare(b.name));

        return {
          season: cfg?.currentSeasonNumber ?? 1,
          totalLoggedMatches: completedMatches.length,
          f2pMatches,
          p2wMatches,
          mixedMatches,
          abilities,
        };
      },
      60_000,
    );
  }

  async getCompareData(idA?: string, idB?: string): Promise<PortalCompareData> {
    const guildId = await this.resolvePrimaryGuildId();
    if (!guildId) {
      return {
        season: 1,
        options: [],
        playerA: null,
        playerB: null,
        headToHead: { matches: 0, winsA: 0, winsB: 0, draws: 0 },
        stakesPreview: null,
      };
    }

    const [cfg, ranks, topPlayers] = await Promise.all([
      this.prisma.guildConfig.findUnique({
        where: { guildId },
        select: { currentSeasonNumber: true },
      }),
      this.loadRanks(guildId),
      this.prisma.playerProfile.findMany({
        where: { guildId, isVerified: true, underageFlagged: false },
        orderBy: { elo: 'desc' },
        take: 50,
        select: {
          discordId: true,
          robloxUserId: true,
          robloxUsername: true,
          elo: true,
        },
      }),
    ]);

    const options: PortalCompareOperatorOption[] = topPlayers.map((p) => ({
      id: p.robloxUserId ?? p.discordId,
      discordId: p.discordId,
      username: p.robloxUsername ?? `Operator_${p.discordId.slice(-4)}`,
      elo: p.elo,
      rankName: formatRankDisplay(resolveRankForElo(p.elo, ranks)),
    }));

    const pickA = idA?.trim() || options[0]?.id;
    const pickB = idB?.trim() || (options.length > 1 ? options[1]?.id : undefined);

    const [playerA, playerB] = await Promise.all([
      pickA ? this.getPlayerProfile(pickA) : Promise.resolve(null),
      pickB && pickB !== pickA ? this.getPlayerProfile(pickB) : Promise.resolve(null),
    ]);

    const headToHead = { matches: 0, winsA: 0, winsB: 0, draws: 0 };
    let stakesPreview: MatchStakesPreview | null = null;

    if (playerA && playerB) {
      const h2hMatches = await this.prisma.match.findMany({
        where: {
          guildId,
          status: 'COMPLETED',
          OR: [
            { playerADiscordId: playerA.discordId, playerBDiscordId: playerB.discordId },
            { playerADiscordId: playerB.discordId, playerBDiscordId: playerA.discordId },
          ],
        },
        select: {
          playerADiscordId: true,
          pointsA: true,
          pointsB: true,
        },
      });
      for (const m of h2hMatches) {
        if (m.pointsA === null || m.pointsB === null) continue;
        headToHead.matches += 1;
        const aIsP1 = m.playerADiscordId === playerA.discordId;
        const pA = aIsP1 ? m.pointsA : m.pointsB;
        const pB = aIsP1 ? m.pointsB : m.pointsA;
        if (pA > pB) headToHead.winsA += 1;
        else if (pB > pA) headToHead.winsB += 1;
        else headToHead.draws += 1;
      }

      stakesPreview = previewMatchStakes(
        {
          elo: playerA.elo,
          rankedMatchesPlayed: playerA.rankedMatchesPlayed,
        },
        {
          elo: playerB.elo,
          rankedMatchesPlayed: playerB.rankedMatchesPlayed,
        },
        0,
      );
    } else if (playerA) {
      stakesPreview = previewMatchStakes(
        {
          elo: playerA.elo,
          rankedMatchesPlayed: playerA.rankedMatchesPlayed,
        },
        {
          elo: 1000,
          rankedMatchesPlayed: 10,
        },
        0,
      );
    }

    return {
      season: cfg?.currentSeasonNumber ?? 1,
      options,
      playerA,
      playerB,
      headToHead,
      stakesPreview,
    };
  }

  async getRanksOverview(): Promise<PortalRanksOverview> {
    return this.cached(
      'ranks:overview',
      async () => {
        const guildId = await this.resolvePrimaryGuildId();
        const ranks = guildId ? await this.loadRanks(guildId) : getDefaultRankDefinitions();
        if (!guildId) {
          return {
            season: 1,
            totalVerified: 0,
            maxPlayerCount: 0,
            maxSharePercent: 0,
            tiers: ranks.map((r) => ({
              rankNumber: r.rankNumber,
              code: r.code,
              name: formatRankDisplay(r),
              minElo: r.minElo,
              maxElo: r.maxElo,
              playerCount: 0,
              sharePercent: 0,
              colorHex: r.colorHex ?? null,
            })),
          };
        }

        const [cfg, profiles] = await Promise.all([
          this.prisma.guildConfig.findUnique({
            where: { guildId },
            select: { currentSeasonNumber: true },
          }),
          this.prisma.playerProfile.findMany({
            where: { guildId, isVerified: true, underageFlagged: false },
            select: { elo: true },
          }),
        ]);

        const counts = new Map<number, number>();
        for (const p of profiles) {
          const tier = resolveRankForElo(p.elo, ranks);
          counts.set(tier.rankNumber, (counts.get(tier.rankNumber) ?? 0) + 1);
        }

        const totalVerified = profiles.length;
        const maxPlayerCount = profiles.filter((p) => p.elo >= 2200).length;
        const maxSharePercent =
          totalVerified > 0 ? Math.round((maxPlayerCount / totalVerified) * 100) : 0;
        const tiers: PortalRankTierSummary[] = ranks.map((r) => {
          const playerCount = counts.get(r.rankNumber) ?? 0;
          return {
            rankNumber: r.rankNumber,
            code: r.code,
            name: formatRankDisplay(r),
            minElo: r.minElo,
            maxElo: r.maxElo,
            playerCount,
            sharePercent:
              totalVerified > 0 ? Math.round((playerCount / totalVerified) * 100) : 0,
            colorHex: r.colorHex ?? null,
          };
        });

        return {
          season: cfg?.currentSeasonNumber ?? 1,
          totalVerified,
          maxPlayerCount,
          maxSharePercent,
          tiers,
        };
      },
      60_000,
    );
  }
}
