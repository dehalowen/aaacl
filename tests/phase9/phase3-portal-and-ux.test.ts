import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import pino from 'pino';
import { createHttpServer } from '../../src/http/server.js';
import type { PortalDataProvider } from '../../src/http/portal/portal.data.js';
import { buildMatchResultButtons } from '../../src/modules/matches/match-embeds.js';
import { buildLeaderboardMessagePayload } from '../../src/bot/commands/elo/elo.commands.js';
import { getDefaultRankDefinitions } from '../../src/modules/elo/rank-sync.service.js';

const silentLogger = pino({ enabled: false });

describe('Phase 3: SINGULARITY (SNG) Web Portal, CSP Security Headers & Discord Web Links', () => {
  let server: FastifyInstance | null = null;

  afterEach(async () => {
    if (server) {
      await server.close();
      server = null;
    }
  });

  it('serves /, /leaderboard, /player/:id, /match/:code, /privacy, and /terms with 200 text/html, strict nonce CSP, and HTML XSS escaping', async () => {
    const portalData: PortalDataProvider = {
      async getOverview() {
        return {
          verifiedPlayers: 142,
          completedMatches: 889,
          currentSeason: 2,
          topElo: 1785,
          topPlayerName: 'SNG_Apex<script>',
          activeLiveMatches: 2,
          recentPulse: [
            {
              matchCode: '1234567890',
              winnerName: 'SNG_Apex<script>',
              loserName: 'Rival_Two',
              scoreLabel: '3-0',
              eloGain: 18,
              isDraw: false,
              abilityName: 'Fire Ability',
            },
          ],
          recentClips: [
            {
              matchCode: '1234567890',
              playerAName: 'SNG_Apex<script>',
              playerBName: 'Rival_Two',
              abilityName: 'Fire Ability',
              scoreLabel: '3-0',
              eloSwing: 18,
              videoUrl: 'https://medal.tv/games/roblox/clips/sng123',
              hostLabel: 'Medal.tv',
            },
          ],
        };
      },
      async getLeaderboard() {
        return {
          season: 2,
          totalVerified: 142,
          completedMatches: 889,
          entries: [
            {
              rankPosition: 1,
              id: '10101',
              discordId: '100000000000000001',
              robloxUserId: '10101',
              robloxUsername: 'SNG_Apex<script>',
              robloxDisplayName: 'Apex',
              robloxAvatarUrl: 'https://tr.rbxcdn.com/avatar/10101.png',
              elo: 1785,
              peakElo: 1810,
              rankNumber: 10,
              rankName: 'r10',
              wins: 48,
              losses: 9,
              draws: 1,
              winRate: 84,
              currentWinStreak: 7,
              bestWinStreak: 11,
              kingslayerCount: 2,
              isBounty: true,
              badges: [
                { code: 'BOUNTY', label: 'BOUNTY • 🔥7W', emoji: '🔥', tone: 'flame' },
              ],
            },
          ],
        };
      },
      async getPlayerProfile(id) {
        if (id !== '10101' && id !== '100000000000000001') return null;
        return {
          discordId: '100000000000000001',
          robloxUserId: '10101',
          robloxUsername: 'SNG_Apex<script>',
          robloxDisplayName: 'Apex <b>One</b>',
          robloxAvatarUrl: 'https://tr.rbxcdn.com/avatar/10101.png',
          elo: 1785,
          peakElo: 1810,
          rankNumber: 10,
          rankName: 'r10',
          peakRankName: 'r10',
          nextRankName: null,
          eloToNextRank: 0,
          progressPercent: 100,
          promotionTension: 'PEAK TIER r10 — SINGULARITY',
          rankPosition: 1,
          nextTarget: null,
          nemesis: null,
          favoriteTarget: null,
          kingslayerCount: 2,
          isBounty: true,
          badges: [
            { code: 'KINGSLAYER', label: 'KINGSLAYER ×2', emoji: '👑', tone: 'crimson' },
            { code: 'BOUNTY', label: 'BOUNTY • 🔥7W', emoji: '🔥', tone: 'flame' },
          ],
          wins: 48,
          losses: 9,
          draws: 1,
          winRate: 84,
          rankedMatchesPlayed: 58,
          currentWinStreak: 7,
          bestWinStreak: 11,
          battleWins: 12,
          battleLosses: 4,
          verifiedAt: new Date('2026-10-01T00:00:00Z'),
          recentMatches: [
            {
              matchCode: '1234567890',
              opponentName: 'Rival_Two',
              opponentId: '20202',
              abilityName: 'Fire Ability',
              matchMode: 'F2P_VS_F2P',
              result: 'WIN',
              scoreLabel: '3-0',
              eloDelta: 18,
              completedAt: new Date('2026-12-19T12:00:00Z'),
            },
          ],
        };
      },
      async getMatchCard(code) {
        if (code !== '1234567890') return null;
        return {
          matchCode: '1234567890',
          status: 'COMPLETED',
          seasonNumber: 2,
          matchMode: 'F2P_VS_F2P',
          abilityName: 'Fire Ability',
          opponentAbilityName: null,
          pointsA: 3,
          pointsB: 0,
          winnerSide: 'A',
          round1Result: 'A',
          round2Result: 'A',
          round3Result: 'A',
          playerA: {
            discordId: '100000000000000001',
            robloxUsername: 'SNG_Apex<script>',
            robloxAvatarUrl: null,
            eloBefore: 1767,
            eloAfter: 1785,
            eloDelta: 18,
            rankName: 'r10',
            videoUrl: 'https://youtu.be/dQw4w9WgXcQ',
          },
          playerB: {
            discordId: '100000000000000002',
            robloxUsername: 'Rival_Two',
            robloxAvatarUrl: null,
            eloBefore: 1620,
            eloAfter: 1602,
            eloDelta: -18,
            rankName: 'r10',
            videoUrl: 'https://medal.tv/clips/abc12345',
          },
          completedAt: new Date('2026-12-19T12:00:00Z'),
          createdAt: new Date('2026-12-19T11:45:00Z'),
        };
      },
    };

    server = await createHttpServer({
      logger: silentLogger,
      rateLimitMax: 100,
      rateLimitWindowMs: 60_000,
      portalData,
    });

    const routes = [
      '/',
      '/leaderboard',
      '/player/10101',
      '/match/1234567890',
      '/privacy',
      '/terms',
    ];

    for (const url of routes) {
      const res = await server.inject({ method: 'GET', url });
      expect(res.statusCode).toBe(200);
      expect(res.headers['content-type']).toContain('text/html');
      expect(res.headers['x-content-type-options']).toBe('nosniff');
      expect(res.headers['x-frame-options']).toBe('DENY');
      expect(res.headers['referrer-policy']).toBe('strict-origin-when-cross-origin');

      const csp = String(res.headers['content-security-policy'] ?? '');
      expect(csp).toContain("default-src 'self'");
      expect(csp).toContain("script-src 'nonce-");
      expect(csp).not.toContain('unsafe-eval');
      expect(csp).not.toMatch(/script-src[^;]*unsafe-inline/);
      expect(csp).toContain("style-src-attr 'unsafe-inline'");

      expect(res.body).toContain('Ability Arena League');
      expect(res.body).toContain('aal-emblem');
      expect(res.body).not.toContain('SNG_Apex<script>');
    }

    // Verify dynamic XSS escaping & OpenGraph tags on player and match pages
    const playerRes = await server.inject({ method: 'GET', url: '/player/10101' });
    expect(playerRes.body).toContain('SNG_Apex&lt;script&gt;');
    expect(playerRes.body).toContain('og:title');
    expect(playerRes.body).toContain('theme-color" content="#7C3AED"');

    const matchRes = await server.inject({ method: 'GET', url: '/match/1234567890' });
    expect(matchRes.body).toContain('Match #1234567890');
    expect(matchRes.body).toContain('https://youtu.be/dQw4w9WgXcQ');
    expect(matchRes.body).toContain('https://medal.tv/clips/abc12345');

    // Unknown player & match return clean 404 HTML
    const missingPlayer = await server.inject({ method: 'GET', url: '/player/unknown_999' });
    expect(missingPlayer.statusCode).toBe(404);
    expect(missingPlayer.headers['content-type']).toContain('text/html');

    const missingMatch = await server.inject({ method: 'GET', url: '/match/9999999999' });
    expect(missingMatch.statusCode).toBe(404);
    expect(missingMatch.headers['content-type']).toContain('text/html');
  });

  it('adds Live Leaderboard and Match Card web link buttons when PUBLIC_BASE_URL is configured', async () => {
    const lbPayload = await buildLeaderboardMessagePayload(
      {
        getLeaderboardPage: async () => ({
          page: 1,
          totalPages: 1,
          total: 0,
          items: [],
          ranks: getDefaultRankDefinitions(),
        }),
      } as never,
      'g1',
      1,
      10,
      'https://sng-portal.onrender.com',
    );
    const lbJson = JSON.stringify(lbPayload.components.map((c) => c.toJSON()));
    expect(lbJson).toContain('https://sng-portal.onrender.com/leaderboard');

    const matchBtns = buildMatchResultButtons(
      '1234567890',
      true,
      'https://sng-portal.onrender.com',
    );
    const matchJson = JSON.stringify(matchBtns.map((c) => c.toJSON()));
    expect(matchJson).toContain('https://sng-portal.onrender.com/match/1234567890');
  });
});
