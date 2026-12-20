import type { RankTierDefinition } from './rank-sync.service.js';

export const BOUNTY_STREAK_THRESHOLD = 3;
export const KINGSLAYER_STREAK_THRESHOLD = 3;
export const SEASON_PIONEER_LIMIT = 10;

export interface RivalryStat {
  opponentDiscordId: string;
  opponentName: string;
  opponentProfileId: string;
  wins: number;
  losses: number;
  draws: number;
}

export interface NextTargetRival {
  rankPosition: number;
  discordId: string;
  profileId: string;
  robloxUsername: string;
  elo: number;
  eloAhead: number;
}

export interface PrestigeBadge {
  code: 'FIRST_BLOOD' | 'S1_PIONEER' | 'KINGSLAYER' | 'BOUNTY';
  label: string;
  emoji: string;
  tone: 'gold' | 'violet' | 'crimson' | 'flame';
}

export interface PlayerHypeSnapshot {
  rankPosition: number | null;
  nextTarget: NextTargetRival | null;
  nemesis: RivalryStat | null;
  favoriteTarget: RivalryStat | null;
  isSeasonPioneer: boolean;
  isFirstBlood: boolean;
  badges: PrestigeBadge[];
}

export function isBountyActive(currentWinStreak: number): boolean {
  return currentWinStreak >= BOUNTY_STREAK_THRESHOLD;
}

export function getTierAuraClass(rankNumber: number): string {
  if (rankNumber >= 11) return 'aura-max';
  if (rankNumber >= 10) return 'aura-singularity';
  if (rankNumber >= 7) return 'aura-amethyst';
  if (rankNumber >= 4) return 'aura-plasma';
  return 'aura-obsidian';
}

export function formatPromotionTension(params: {
  nextRank: Pick<RankTierDefinition, 'name'> | null;
  eloToNextRank: number;
}): string {
  if (!params.nextRank) {
    return 'MAX TIER — UNCAPPED';
  }
  if (params.eloToNextRank <= 10) {
    return `${params.eloToNextRank} ELO to ${params.nextRank.name} — 1 win away!`;
  }
  return `${params.eloToNextRank} ELO to ${params.nextRank.name}`;
}

export function computeSeasonBadges(params: {
  currentWinStreak: number;
  kingslayerCount: number;
  isSeasonPioneer: boolean;
  isFirstBlood: boolean;
}): PrestigeBadge[] {
  const badges: PrestigeBadge[] = [];
  if (params.isFirstBlood) {
    badges.push({
      code: 'FIRST_BLOOD',
      label: 'S1 FIRST BLOOD',
      emoji: '🩸',
      tone: 'gold',
    });
  }
  if (params.isSeasonPioneer) {
    badges.push({
      code: 'S1_PIONEER',
      label: 'S1 PIONEER',
      emoji: '⚡',
      tone: 'violet',
    });
  }
  if (params.kingslayerCount > 0) {
    badges.push({
      code: 'KINGSLAYER',
      label:
        params.kingslayerCount > 1
          ? `KINGSLAYER ×${params.kingslayerCount}`
          : 'KINGSLAYER',
      emoji: '👑',
      tone: 'crimson',
    });
  }
  if (isBountyActive(params.currentWinStreak)) {
    badges.push({
      code: 'BOUNTY',
      label: `BOUNTY • 🔥${params.currentWinStreak}W`,
      emoji: '🔥',
      tone: 'flame',
    });
  }
  return badges;
}

export function computeRivalriesFromMatches(
  targetDiscordId: string,
  matches: ReadonlyArray<{
    playerADiscordId: string;
    playerBDiscordId: string | null;
    pointsA: number | null;
    pointsB: number | null;
  }>,
  opponentInfoMap: ReadonlyMap<
    string,
    { username: string; profileId: string }
  >,
): { nemesis: RivalryStat | null; favoriteTarget: RivalryStat | null } {
  const stats = new Map<string, RivalryStat>();

  for (const m of matches) {
    if (!m.playerBDiscordId || m.pointsA === null || m.pointsB === null) continue;
    const isA = m.playerADiscordId === targetDiscordId;
    const isB = m.playerBDiscordId === targetDiscordId;
    if (!isA && !isB) continue;

    const oppId = isA ? m.playerBDiscordId : m.playerADiscordId;
    const myPts = isA ? m.pointsA : m.pointsB;
    const oppPts = isA ? m.pointsB : m.pointsA;

    const info = opponentInfoMap.get(oppId);
    const cur = stats.get(oppId) ?? {
      opponentDiscordId: oppId,
      opponentName: info?.username ?? `Operator_${oppId.slice(-4)}`,
      opponentProfileId: info?.profileId ?? oppId,
      wins: 0,
      losses: 0,
      draws: 0,
    };

    if (myPts > oppPts) cur.wins += 1;
    else if (myPts < oppPts) cur.losses += 1;
    else cur.draws += 1;

    stats.set(oppId, cur);
  }

  let nemesis: RivalryStat | null = null;
  let favoriteTarget: RivalryStat | null = null;

  for (const entry of stats.values()) {
    if (
      entry.losses > 0 &&
      (!nemesis ||
        entry.losses > nemesis.losses ||
        (entry.losses === nemesis.losses && entry.wins < nemesis.wins))
    ) {
      nemesis = entry;
    }
    if (
      entry.wins > 0 &&
      (!favoriteTarget ||
        entry.wins > favoriteTarget.wins ||
        (entry.wins === favoriteTarget.wins && entry.losses < favoriteTarget.losses))
    ) {
      favoriteTarget = entry;
    }
  }

  return { nemesis, favoriteTarget };
}
