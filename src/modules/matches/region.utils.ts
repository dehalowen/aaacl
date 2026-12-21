/**
 * Phase 17: Chess.com-style expanding ELO + Regional Ping-Ring Matchmaking
 * and Anti-Stalling / Extreme Passivity competitive rule source of truth.
 */

export type AalRegion = 'EU' | 'NA_E' | 'NA_W' | 'SA' | 'ASIA' | 'OCE';
export type RegionMatchMode = 'STRICT' | 'BALANCED';

export const AAL_REGIONS: readonly AalRegion[] = [
  'EU',
  'NA_E',
  'NA_W',
  'SA',
  'ASIA',
  'OCE',
] as const;

export const REGION_CHANGE_COOLDOWN_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
export const LARGE_ELO_GAP_THRESHOLD = 250;

export const ANTI_STALLING_RULE_SHORT =
  'No Extreme Passivity / Full-Map Running — stalling across floors (e.g. bottom → top) = clip reject / void / forfeit.';

export const ANTI_STALLING_RULE_FULL =
  'No Extreme Passivity / Full-Map Running: Tactical spacing and cooldown kiting are allowed, but continuously running across the entire map (e.g., fleeing from the bottom floor all the way to the top floor to stall or avoid fighting) is strictly forbidden and results in clip rejection, void, or forfeit.';

export const ANTI_STALLING_VIOLATION_REASON =
  'Extreme Passivity / Full-Map Running (Stalling)';

export const CROSS_REGION_HOST_RULE =
  'Cross-Region Host Rule: Round 1 Player A\'s region, Round 2 Player B\'s region, Round 3 middle server or coin flip.';

export function normalizeRegionInput(raw: string | null | undefined): AalRegion | null {
  if (!raw) return null;
  const cleaned = raw.trim().toUpperCase().replace(/-/g, '_');
  if ((AAL_REGIONS as readonly string[]).includes(cleaned)) {
    return cleaned as AalRegion;
  }
  return null;
}

export function formatRegionBadge(region: string | null | undefined): string {
  const norm = normalizeRegionInput(region);
  if (!norm) return '[GLOBAL]';
  return `[${norm.replace(/_/g, '-')}]`;
}

export function formatRegionLabel(region: string | null | undefined): string {
  const norm = normalizeRegionInput(region);
  return norm ? norm.replace(/_/g, '-') : 'Unset';
}

/**
 * Ping-Ring Adjacency Matrix:
 *   Ring 0 = Same region (Local / low ping)
 *   Ring 1 = Playable neighbor (Cross-region / medium ping)
 *   Ring 2 = Far / high ping (NEVER auto-matched without explicit opt-in)
 */
const RING_1_PAIRS = new Set<string>([
  'EU:NA_E',
  'NA_E:EU',
  'NA_E:NA_W',
  'NA_W:NA_E',
  'NA_E:SA',
  'SA:NA_E',
  'ASIA:NA_W',
  'NA_W:ASIA',
  'ASIA:OCE',
  'OCE:ASIA',
]);

export function getPingRing(
  regionA: string | null | undefined,
  regionB: string | null | undefined,
): 0 | 1 | 2 {
  const a = normalizeRegionInput(regionA);
  const b = normalizeRegionInput(regionB);
  if (!a || !b) return 0; // unset players treated neutrally until they pick a region
  if (a === b) return 0;
  if (RING_1_PAIRS.has(`${a}:${b}`)) return 1;
  return 2;
}

export function getPingTierBadge(
  regionA: string | null | undefined,
  regionB: string | null | undefined,
): { ring: 0 | 1 | 2; label: string; isCrossRegion: boolean } {
  const ring = getPingRing(regionA, regionB);
  if (ring === 0) return { ring: 0, label: '🟢 Local', isCrossRegion: false };
  if (ring === 1) return { ring: 1, label: '🟡 Cross-Region', isCrossRegion: true };
  return { ring: 2, label: '🔴 High Ping', isCrossRegion: true };
}

export function canChangeRegion(params: {
  existingRegion: string | null;
  regionUpdatedAt: Date | null;
  now?: Date;
  bypassCooldown?: boolean;
}): { allowed: boolean; remainingMs: number } {
  if (params.bypassCooldown || !params.existingRegion || !params.regionUpdatedAt) {
    return { allowed: true, remainingMs: 0 };
  }
  const nowMs = (params.now ?? new Date()).getTime();
  const elapsed = nowMs - params.regionUpdatedAt.getTime();
  if (elapsed >= REGION_CHANGE_COOLDOWN_MS) {
    return { allowed: true, remainingMs: 0 };
  }
  return { allowed: false, remainingMs: REGION_CHANGE_COOLDOWN_MS - elapsed };
}

export interface ChessEloWindow {
  maxEloDiff: number;
  allowRing1: boolean;
  allowGlobal: boolean;
  needsExpandPrompt: boolean;
}

/**
 * Density-aware Chess.com-style expanding ELO & Ping-Ring window.
 *
 * Crowded (>= 6 active players):
 *   0–25s:   ±50 ELO  (Ring 0)
 *   25–60s:  ±100 ELO (Ring 0)
 *   60–120s: ±175 ELO (Ring 0; + Ring 1 if BALANCED)
 *   120–180s:±300 ELO (Ring 0; + Ring 1 if BALANCED)
 *   180s+:   prompt user to expand to Global / Any ELO
 *
 * Low population (< 6 active players):
 *   0–15s:   ±75 ELO  (Ring 0)
 *   15–45s:  ±150 ELO (Ring 0; + Ring 1 if BALANCED)
 *   45–90s:  ±300 ELO (Ring 0; + Ring 1 if BALANCED)
 *   90–150s: ±500 ELO (Ring 0; + Ring 1 if BALANCED)
 *   150s+:   prompt user to expand to Global / Any ELO
 */
export function computeChessQueueWindow(params: {
  waitedSeconds: number;
  queueSize: number;
  regionMode: RegionMatchMode;
  expandedGlobal?: boolean;
}): ChessEloWindow {
  if (params.expandedGlobal) {
    return {
      maxEloDiff: Number.POSITIVE_INFINITY,
      allowRing1: true,
      allowGlobal: true,
      needsExpandPrompt: false,
    };
  }

  const w = Math.max(0, params.waitedSeconds);
  const crowded = params.queueSize >= 6;
  const allowCross = params.regionMode !== 'STRICT';

  if (crowded) {
    if (w < 25) return { maxEloDiff: 50, allowRing1: false, allowGlobal: false, needsExpandPrompt: false };
    if (w < 60) return { maxEloDiff: 100, allowRing1: false, allowGlobal: false, needsExpandPrompt: false };
    if (w < 120) return { maxEloDiff: 175, allowRing1: allowCross, allowGlobal: false, needsExpandPrompt: false };
    if (w < 180) return { maxEloDiff: 300, allowRing1: allowCross, allowGlobal: false, needsExpandPrompt: false };
    return { maxEloDiff: 300, allowRing1: allowCross, allowGlobal: false, needsExpandPrompt: true };
  }

  if (w < 15) return { maxEloDiff: 75, allowRing1: false, allowGlobal: false, needsExpandPrompt: false };
  if (w < 45) return { maxEloDiff: 150, allowRing1: allowCross, allowGlobal: false, needsExpandPrompt: false };
  if (w < 90) return { maxEloDiff: 300, allowRing1: allowCross, allowGlobal: false, needsExpandPrompt: false };
  if (w < 150) return { maxEloDiff: 500, allowRing1: allowCross, allowGlobal: false, needsExpandPrompt: false };
  return { maxEloDiff: 500, allowRing1: allowCross, allowGlobal: false, needsExpandPrompt: true };
}

/**
 * Scores a candidate match pair — lower score is better.
 * Ring penalty ensures same-region close-ELO pairs always win over cross-region.
 */
export function scoreQueueCandidate(params: {
  eloA: number;
  eloB: number;
  regionA: string | null | undefined;
  regionB: string | null | undefined;
}): number {
  const ring = getPingRing(params.regionA, params.regionB);
  const ringPenalty = ring === 0 ? 0 : ring === 1 ? 150 : 600;
  return ringPenalty + Math.abs(params.eloA - params.eloB);
}
