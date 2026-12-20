import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import type { PortalDataProvider } from '../../src/http/portal/portal.data.js';
import { registerPortalRoutes } from '../../src/http/routes/portal.routes.js';

function createMockPortalProvider(): PortalDataProvider {
  const playerA = {
    discordId: '1001',
    robloxUserId: '5001',
    robloxUsername: 'AlphaPrime',
    robloxDisplayName: 'Alpha Prime',
    robloxAvatarUrl: null,
    elo: 1420,
    peakElo: 1480,
    rankName: 'r8',
    rankNumber: 8,
    peakRankName: 'r8',
    nextRankName: 'r9',
    eloToNextRank: 28,
    rankPosition: 1,
    wins: 18,
    losses: 4,
    draws: 1,
    rankedMatchesPlayed: 23,
    winRate: 82,
    currentWinStreak: 5,
    bestWinStreak: 7,
    battleWins: 2,
    battleLosses: 1,
    verifiedAt: new Date('2026-12-01T00:00:00Z'),
    kingslayerCount: 2,
    isBounty: true,
    progressPercent: 72,
    promotionTension: '28 ELO to r9',
    badges: [],
    nextTarget: null,
    nemesis: null,
    favoriteTarget: null,
    recentMatches: [],
    eloHistory: [
      { eloAfter: 1000, delta: 0, reason: 'INIT', createdAt: new Date('2026-12-01T00:00:00Z'), matchCode: null },
      { eloAfter: 1420, delta: 24, reason: 'MATCH_WIN', createdAt: new Date('2026-12-19T00:00:00Z'), matchCode: '9988776655' },
    ],
  };

  const playerB = {
    ...playerA,
    discordId: '1002',
    robloxUserId: '5002',
    robloxUsername: 'BetaSpark',
    robloxDisplayName: 'Beta Spark',
    elo: 1280,
    peakElo: 1300,
    rankName: 'r6',
    rankNumber: 6,
    nextRankName: 'r7',
    eloToNextRank: 20,
    rankPosition: 2,
    wins: 12,
    losses: 6,
    winRate: 67,
    currentWinStreak: 2,
    isBounty: false,
  };

  return {
    async getOverview() {
      return {
        verifiedPlayers: 42,
        completedMatches: 18,
        activeLiveMatches: 2,
        currentSeason: 1,
        topElo: 1420,
        topPlayerName: 'AlphaPrime',
        recentPulse: [
          {
            matchCode: '9988776655',
            winnerName: 'AlphaPrime',
            loserName: 'BetaSpark',
            scoreLabel: '3-0',
            eloGain: 24,
            isDraw: false,
            abilityName: 'HORSEMAN',
          },
          {
            matchCode: '1122334455',
            winnerName: 'BetaSpark',
            loserName: 'GammaRay',
            scoreLabel: '2-1',
            eloGain: 16,
            isDraw: false,
            abilityName: 'FIREBALL',
          },
        ],
        recentClips: [],
      };
    },
    async getLeaderboard() {
      return {
        season: 1,
        totalVerified: 42,
        completedMatches: 18,
        entries: [
          {
            id: 'p1',
            discordId: playerA.discordId,
            robloxUserId: playerA.robloxUserId,
            robloxUsername: playerA.robloxUsername,
            robloxDisplayName: playerA.robloxDisplayName,
            robloxAvatarUrl: null,
            elo: playerA.elo,
            peakElo: playerA.peakElo,
            rankName: playerA.rankName,
            rankNumber: playerA.rankNumber,
            rankPosition: 1,
            wins: playerA.wins,
            losses: playerA.losses,
            draws: playerA.draws,
            winRate: playerA.winRate,
            currentWinStreak: playerA.currentWinStreak,
            bestWinStreak: playerA.bestWinStreak,
            kingslayerCount: 2,
            isBounty: true,
            badges: [],
          },
          {
            id: 'p2',
            discordId: playerB.discordId,
            robloxUserId: playerB.robloxUserId,
            robloxUsername: playerB.robloxUsername,
            robloxDisplayName: playerB.robloxDisplayName,
            robloxAvatarUrl: null,
            elo: playerB.elo,
            peakElo: playerB.peakElo,
            rankName: playerB.rankName,
            rankNumber: playerB.rankNumber,
            rankPosition: 2,
            wins: playerB.wins,
            losses: playerB.losses,
            draws: playerB.draws,
            winRate: playerB.winRate,
            currentWinStreak: playerB.currentWinStreak,
            bestWinStreak: playerB.bestWinStreak,
            kingslayerCount: 0,
            isBounty: false,
            badges: [],
          },
        ],
      };
    },
    async getPlayerProfile() {
      return playerA;
    },
    async getMatchCard(code: string) {
      return {
        matchCode: code,
        seasonNumber: 1,
        status: 'IN_PROGRESS',
        matchMode: 'P2W_VS_P2W',
        abilityName: 'HORSEMAN',
        opponentAbilityName: 'HORSEMAN',
        pointsA: null,
        pointsB: null,
        winnerSide: null,
        round1Result: 'A',
        round2Result: null,
        round3Result: null,
        playerA: {
          discordId: '1001',
          robloxUsername: 'AlphaPrime',
          robloxAvatarUrl: null,
          rankName: 'r8',
          eloBefore: 1420,
          eloAfter: null,
          eloDelta: null,
          videoUrl: null,
        },
        playerB: {
          discordId: '1002',
          robloxUsername: 'BetaSpark',
          robloxAvatarUrl: null,
          rankName: 'r6',
          eloBefore: 1280,
          eloAfter: null,
          eloDelta: null,
          videoUrl: null,
        },
        createdAt: new Date(),
        completedAt: null,
      };
    },
    async getMatchesFeed() {
      return {
        season: 1,
        liveCount: 1,
        completedCount: 18,
        disputedCount: 0,
        clipCount: 3,
        matches: [
          {
            matchCode: '9988776655',
            status: 'IN_PROGRESS',
            matchMode: 'P2W_VS_P2W',
            abilityName: 'HORSEMAN',
            opponentAbilityName: 'HORSEMAN',
            playerAId: '5001',
            playerAName: 'AlphaPrime',
            playerBId: '5002',
            playerBName: 'BetaSpark',
            scoreLabel: 'LIVE',
            eloDeltaA: null,
            eloDeltaB: null,
            winnerSide: null,
            clipUrl: null,
            clipHost: null,
            createdAt: new Date(),
            completedAt: null,
          },
        ],
      };
    },
    async getMetaIntel() {
      return {
        season: 1,
        totalLoggedMatches: 18,
        f2pMatches: 8,
        p2wMatches: 7,
        mixedMatches: 3,
        abilities: [
          {
            code: 'HORSEMAN',
            name: 'HORSEMAN',
            tier: 'P2W',
            picks: 10,
            wins: 7,
            losses: 3,
            winRate: 70,
            topSpecialist: { id: '5001', username: 'AlphaPrime', wins: 5 },
          },
        ],
      };
    },
    async getCompareData() {
      return {
        season: 1,
        options: [
          { id: '5001', discordId: '1001', username: 'AlphaPrime', elo: 1420, rankName: 'r8' },
          { id: '5002', discordId: '1002', username: 'BetaSpark', elo: 1280, rankName: 'r6' },
        ],
        playerA,
        playerB,
        headToHead: { matches: 3, winsA: 2, winsB: 1, draws: 0 },
        stakesPreview: null,
      };
    },
    async getRanksOverview() {
      return {
        season: 1,
        totalVerified: 42,
        tiers: [
          { rankNumber: 1, code: 'r1', name: 'r1', minElo: 0, maxElo: 799, playerCount: 2, sharePercent: 5, colorHex: '#64748B' },
          { rankNumber: 10, code: 'r10', name: 'r10', minElo: 1700, maxElo: null, playerCount: 1, sharePercent: 2, colorHex: '#FACC15' },
        ],
      };
    },
  };
}

describe('Phase 10: 3D WebGL2 GLSL Black Hole Engine, Spatial 3D UI & Security Gates', () => {
  const routes = [
    '/',
    '/leaderboard',
    '/matches',
    '/meta',
    '/compare',
    '/ranks',
    '/player/5001',
    '/match/9988776655',
  ];

  it('1. serves all 8 portal routes with 200, unique per-request CSP nonces, zero external CDN scripts, and zero SNG/SINGULARITY leftovers', async () => {
    const app = Fastify();
    registerPortalRoutes(app, createMockPortalProvider());

    const seenNonces = new Set<string>();
    for (const url of routes) {
      const res = await app.inject({ method: 'GET', url });
      expect(res.statusCode, `Route ${url}`).toBe(200);
      const csp = String(res.headers['content-security-policy'] ?? '');
      const nonceMatch = /script-src 'nonce-([A-Za-z0-9+/=]+)'/.exec(csp);
      expect(nonceMatch, `CSP nonce on ${url}`).not.toBeNull();
      expect(csp).not.toMatch(/script-src[^;]*unsafe-inline/);
      expect(csp).toContain("style-src-attr 'unsafe-inline'");
      seenNonces.add(nonceMatch![1]!);

      // Zero external CDN script tags
      expect(res.body).not.toMatch(/<script[^>]+src=/i);
      // Zero legacy brand leftovers
      expect(res.body).not.toMatch(/SINGULARITY|\bSNG\b/);
    }
    expect(seenNonces.size).toBe(routes.length);
    await app.close();
  });

  it('2. embeds real-time WebGL2/WebGL1 GLSL black-hole shader uniforms, adaptive FPS governor, fallbacks, lifecycle cleanup, and reduced-motion single-frame mode', async () => {
    const app = Fastify();
    registerPortalRoutes(app, createMockPortalProvider());

    const res = await app.inject({ method: 'GET', url: '/' });
    expect(res.statusCode).toBe(200);
    const html = res.body;

    // WebGL2 & WebGL1 fragment outputs
    expect(html).toContain('out vec4 outColor;');
    expect(html).toContain('gl_FragColor');
    // Required black-hole raymarching & reactivity uniforms
    expect(html).toContain('uniform float uTime;');
    expect(html).toContain('uniform vec2 uMouse;');
    expect(html).toContain('uniform float uScroll;');
    expect(html).toContain('uniform float uQuality;');
    expect(html).toContain('uniform float uEnergy;');
    expect(html).toContain('data-live-matches="2"');
    // Context loss + Canvas2D fallback + adaptive FPS + lifecycle cleanup
    expect(html).toContain('webglcontextlost');
    expect(html).toContain('render2DFallback');
    expect(html).toContain('visibilitychange');
    expect(html).toContain('pagehide');
    expect(html).toContain('aal_fx_mode');
    expect(html).toContain('id="aal-fx-toggle"');
    expect(html).toContain('prefers-reduced-motion: reduce');
    // 3D CSS Hero Stage with preserve-3d and pointer-fine gating
    expect(html).toContain('hero-3d-stage');
    expect(html).toContain('transform-style:preserve-3d');
    expect(html).toContain('@media (hover: hover) and (pointer: fine)');

    await app.close();
  });
});
