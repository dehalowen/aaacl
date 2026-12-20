import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import {
  getAalFaviconDataUri,
  renderAalHero3DStage,
  renderAalLogoMark,
} from '../../src/http/portal/aal-brand.js';
import { registerPortalRoutes } from '../../src/http/routes/portal.routes.js';
import type { PortalDataProvider } from '../../src/http/portal/portal.data.js';

const minimalProvider: PortalDataProvider = {
  async getOverview() {
    return {
      verifiedPlayers: 5,
      completedMatches: 0,
      activeLiveMatches: 0,
      currentSeason: 1,
      topElo: 1000,
      topPlayerName: null,
      recentPulse: [],
      recentClips: [],
    };
  },
  async getLeaderboard() {
    return { season: 1, totalVerified: 5, completedMatches: 0, entries: [] };
  },
  async getPlayerProfile() {
    return {
      discordId: '1001',
      robloxUserId: '5001',
      robloxUsername: 'OrbitalAce',
      robloxDisplayName: 'Orbital Ace',
      robloxAvatarUrl: null,
      elo: 1750,
      peakElo: 1750,
      rankName: 'r10',
      rankNumber: 10,
      peakRankName: 'r10',
      nextRankName: null,
      eloToNextRank: null,
      rankPosition: 1,
      wins: 25,
      losses: 3,
      draws: 0,
      rankedMatchesPlayed: 28,
      winRate: 89,
      currentWinStreak: 6,
      bestWinStreak: 8,
      battleWins: 0,
      battleLosses: 0,
      verifiedAt: new Date('2026-12-01T00:00:00Z'),
      kingslayerCount: 3,
      isBounty: true,
      progressPercent: 100,
      promotionTension: 'PEAK TIER r10',
      badges: [],
      nextTarget: null,
      nemesis: null,
      favoriteTarget: null,
      recentMatches: [],
      eloHistory: [],
    };
  },
  async getMatchCard(code: string) {
    return {
      matchCode: code,
      seasonNumber: 1,
      status: 'COMPLETED',
      matchMode: 'F2P_VS_F2P',
      abilityName: 'FIREBALL',
      opponentAbilityName: 'FIREBALL',
      pointsA: 3,
      pointsB: 0,
      winnerSide: 'A',
      round1Result: 'A',
      round2Result: 'A',
      round3Result: 'A',
      playerA: {
        discordId: '1001',
        robloxUsername: 'OrbitalAce',
        robloxAvatarUrl: null,
        rankName: 'r10',
        eloBefore: 1720,
        eloAfter: 1750,
        eloDelta: 30,
        videoUrl: 'https://medal.tv/games/roblox/clips/abc123',
      },
      playerB: {
        discordId: '1002',
        robloxUsername: 'RivalTwo',
        robloxAvatarUrl: null,
        rankName: 'r7',
        eloBefore: 1320,
        eloAfter: 1290,
        eloDelta: -30,
        videoUrl: null,
      },
      createdAt: new Date(),
      completedAt: new Date(),
    };
  },
};

describe('Phase 11: Orbital-Ring & Starburst AAL Logo + GPU-Only Motion Architecture', () => {
  it('1. renders Orbital-Ring & Starburst AAL SVG geometry (back/front orbit arcs, 2 satellites, 2 four-point stars, diagonal slash) and simplified favicon', () => {
    const lockup = renderAalLogoMark(38, 'aal-emblem', 'lockup');
    const plate = renderAalLogoMark(248, 'aal-emblem', 'plate');
    const heroStage = renderAalHero3DStage();

    for (const svg of [lockup, plate, heroStage]) {
      expect(svg).toContain('aal-orbit-back');
      expect(svg).toContain('aal-orbit-front');
      expect(svg).toContain('aal-sat-1');
      expect(svg).toContain('aal-sat-2');
      expect(svg).toContain('aal-star-1');
      expect(svg).toContain('aal-star-2');
      expect(svg).not.toContain('<text');
    }

    expect(heroStage).toContain('hero-z-back-orbit');
    expect(heroStage).toContain('hero-z-float');
    expect(heroStage).toContain('hero-slash-flash');

    const fav = decodeURIComponent(getAalFaviconDataUri());
    expect(fav).toContain('data:image/svg+xml');
    expect(fav).toContain('#7C3AED');
    expect(fav).toContain('#4C1D95');
    expect(fav).toContain('#EDE9FE');
  });

  it('2. enforces zero transition:all across all 8 routes and wires interactive shader lensing ripple, scroll warp, energy-ring, and sparkle burst', async () => {
    const app = Fastify();
    registerPortalRoutes(app, minimalProvider);

    const routes = [
      '/',
      '/leaderboard',
      '/matches',
      '/meta',
      '/compare',
      '/ranks',
      '/player/5001',
      '/match/1234567890',
    ];

    for (const url of routes) {
      const res = await app.inject({ method: 'GET', url });
      expect(res.statusCode, `Route ${url}`).toBe(200);
      expect(res.body, `No transition:all on ${url}`).not.toMatch(/transition\s*:\s*all/i);
      expect(res.body).toContain('uniform vec2 uPulsePos;');
      expect(res.body).toContain('uniform float uPulseTime;');
      expect(res.body).toContain('uniform float uScrollVel;');
      expect(res.body).toContain('@property --angle');
      expect(res.body).toContain('aalSparkBurst');
    }

    // Specific page 3D/motion structures
    const compareRes = await app.inject({ method: 'GET', url: '/compare' });
    expect(compareRes.body).toContain('vs-slash-divider');
    expect(compareRes.body).toContain('op-box-a');
    expect(compareRes.body).toContain('op-box-b');

    const homeRes = await app.inject({ method: 'GET', url: '/' });
    expect(homeRes.body).toContain('kinetic-mask');
    expect(homeRes.body).toContain('kinetic-line');
    expect(homeRes.body).toContain('energy-ring');

    await app.close();
  });
});
