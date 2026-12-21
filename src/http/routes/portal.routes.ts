import { createReadStream, existsSync } from 'node:fs';
import path from 'node:path';
import type { FastifyInstance, FastifyReply } from 'fastify';
import type { PortalDataProvider } from '../portal/portal.data.js';
import { resolveCustomAalLogoPath } from '../portal/aal-brand.js';
import {
  renderHomePage,
  renderLeaderboardPage,
  renderMatchPage,
  renderNotFoundPage,
  renderPlayerPage,
  renderPrivacyPage,
  renderTermsPage,
} from '../portal/portal.pages.js';
import {
  renderComparePage,
  renderMatchesPage,
  renderMetaPage,
  renderRanksPage,
} from '../portal/portal.hub-pages.js';
import type { RenderedPortalPage } from '../portal/sng-theme.js';

function sendPortalPage(
  reply: FastifyReply,
  page: RenderedPortalPage,
  statusCode = 200,
  cacheControl = 'public, max-age=30',
) {
  return reply
    .status(statusCode)
    .header('Content-Type', 'text/html; charset=utf-8')
    .header('Content-Security-Policy', page.csp)
    .header('X-Content-Type-Options', 'nosniff')
    .header('Referrer-Policy', 'strict-origin-when-cross-origin')
    .header('X-Frame-Options', 'DENY')
    .header('Cache-Control', cacheControl)
    .send(page.html);
}

const fallbackPortalData: PortalDataProvider = {
  async getOverview() {
    return {
      verifiedPlayers: 0,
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
    return { season: 1, totalVerified: 0, completedMatches: 0, entries: [] };
  },
  async getPlayerProfile() {
    return null;
  },
  async getMatchCard() {
    return null;
  },
};

export function registerPortalRoutes(
  app: FastifyInstance,
  dataProvider: PortalDataProvider = fallbackPortalData,
): void {
  // Optional drop-in custom AAL logo endpoint (public/aal-logo.png or assets/aal-logo.png)
  app.get('/assets/aal-logo', async (_request, reply) => {
    const logoPath = resolveCustomAalLogoPath();
    if (!logoPath) {
      return reply.status(404).send('No custom AAL logo file configured');
    }
    const contentType = logoPath.endsWith('.svg')
      ? 'image/svg+xml'
      : logoPath.endsWith('.webp')
        ? 'image/webp'
        : 'image/png';
    return reply
      .status(200)
      .header('Content-Type', contentType)
      .header('Cache-Control', 'public, max-age=3600')
      .send(createReadStream(logoPath));
  });

  // Public Open Graph / Twitter launch banner (public/og-banner.jpg)
  app.get('/assets/og-banner.jpg', async (_request, reply) => {
    const bannerPath = path.resolve(process.cwd(), 'public', 'og-banner.jpg');
    if (!existsSync(bannerPath)) {
      return reply.status(404).send('OG banner not found');
    }
    return reply
      .status(200)
      .header('Content-Type', 'image/jpeg')
      .header('Cache-Control', 'public, max-age=86400')
      .header('X-Content-Type-Options', 'nosniff')
      .send(createReadStream(bannerPath));
  });

function sendPortalUnavailable(reply: FastifyReply) {
  return sendPortalPage(
    reply,
    renderNotFoundPage(
      'Temporarily Unavailable',
      'Ability Arena League (AAL) data is temporarily unavailable due to a brief database hiccup. Please refresh in a few seconds.',
    ),
    503,
    'no-store',
  );
}

  // Entry Link for Roblox Creator Hub & public landing page
  app.get('/', async (_request, reply) => {
    try {
      const stats = await dataProvider.getOverview();
      return sendPortalPage(reply, renderHomePage(stats), 200, 'public, max-age=30');
    } catch {
      return sendPortalUnavailable(reply);
    }
  });

  // Live AAL Competitive Rankings (Top 50 cached, optional ?region=EU|NA_E|NA_W|SA|ASIA|OCE)
  app.get<{ Querystring: { region?: string } }>('/leaderboard', async (request, reply) => {
    const region =
      typeof request.query.region === 'string'
        ? request.query.region.trim().slice(0, 12)
        : undefined;
    try {
      const board = await dataProvider.getLeaderboard(50, region);
      return sendPortalPage(reply, renderLeaderboardPage(board), 200, 'public, max-age=30');
    } catch {
      return sendPortalUnavailable(reply);
    }
  });

  // Lightweight cached global search API for Ctrl+K Command Palette (public data only)
  app.get<{ Querystring: { q?: string } }>('/api/portal/search', async (request, reply) => {
    const q = typeof request.query.q === 'string' ? request.query.q.trim().slice(0, 64) : '';
    try {
      const results = dataProvider.search
        ? await dataProvider.search(q)
        : { query: q, players: [], matches: [], abilities: [] };
      return reply
        .status(200)
        .header('Content-Type', 'application/json; charset=utf-8')
        .header('X-Content-Type-Options', 'nosniff')
        .header('Cache-Control', 'public, max-age=20')
        .send(results);
    } catch {
      return reply
        .status(503)
        .header('Content-Type', 'application/json; charset=utf-8')
        .header('Cache-Control', 'no-store')
        .send({ error: 'SERVICE_UNAVAILABLE', message: 'Search temporarily unavailable.' });
    }
  });

  // Live Broadcast Match Center & Verified Hall of Clips
  app.get('/matches', async (_request, reply) => {
    try {
      const feed = dataProvider.getMatchesFeed
        ? await dataProvider.getMatchesFeed(40)
        : {
            season: 1,
            liveCount: 0,
            completedCount: 0,
            disputedCount: 0,
            clipCount: 0,
            matches: [],
          };
      return sendPortalPage(reply, renderMatchesPage(feed), 200, 'public, max-age=25');
    } catch {
      return sendPortalUnavailable(reply);
    }
  });

  // Live Ability Arena Meta & Specialist Intel
  app.get<{ Querystring: { q?: string } }>('/meta', async (request, reply) => {
    const initialQuery =
      typeof request.query.q === 'string' ? request.query.q.trim().slice(0, 64) : '';
    try {
      const meta = dataProvider.getMetaIntel
        ? await dataProvider.getMetaIntel()
        : {
            season: 1,
            totalLoggedMatches: 0,
            f2pMatches: 0,
            p2wMatches: 0,
            mixedMatches: 0,
            abilities: [],
          };
      return sendPortalPage(reply, renderMetaPage(meta, initialQuery), 200, 'public, max-age=45');
    } catch {
      return sendPortalUnavailable(reply);
    }
  });

  // 1v1 Head-to-Head "Tale of the Tape" & Live ELO Outcome Simulator
  app.get<{ Querystring: { a?: string; b?: string } }>('/compare', async (request, reply) => {
    const a = typeof request.query.a === 'string' ? request.query.a.trim().slice(0, 64) : undefined;
    const b = typeof request.query.b === 'string' ? request.query.b.trim().slice(0, 64) : undefined;
    try {
      const data = dataProvider.getCompareData
        ? await dataProvider.getCompareData(a, b)
        : {
            season: 1,
            options: [],
            playerA: null,
            playerB: null,
            headToHead: { matches: 0, winsA: 0, winsB: 0, draws: 0 },
            stakesPreview: null,
          };
      return sendPortalPage(reply, renderComparePage(data), 200, 'public, max-age=25');
    } catch {
      return sendPortalUnavailable(reply);
    }
  });

  // Rank Pyramid (r1 -> r10 -> MAX) & Standalone ELO Calculator
  app.get('/ranks', async (_request, reply) => {
    try {
      const ranks = dataProvider.getRanksOverview
        ? await dataProvider.getRanksOverview()
        : {
            season: 1,
            totalVerified: 0,
            maxPlayerCount: 0,
            maxSharePercent: 0,
            tiers: [],
          };
      return sendPortalPage(reply, renderRanksPage(ranks), 200, 'public, max-age=60');
    } catch {
      return sendPortalUnavailable(reply);
    }
  });

  // Public Esports Operator Profile
  app.get<{ Params: { id: string } }>('/player/:id', async (request, reply) => {
    const player = await dataProvider
      .getPlayerProfile(request.params.id)
      .catch(() => null);
    if (!player) {
      return sendPortalPage(
        reply,
        renderNotFoundPage(
          'Operator Not Found',
          'No verified Ability Arena League (AAL) operator matched that identifier. Verify in Discord with /verify to claim your profile.',
        ),
        404,
        'no-store',
      );
    }
    return sendPortalPage(reply, renderPlayerPage(player), 200, 'public, max-age=30');
  });

  // Shareable Match Result Card
  app.get<{ Params: { code: string } }>('/match/:code', async (request, reply) => {
    const match = await dataProvider
      .getMatchCard(request.params.code)
      .catch(() => null);
    if (!match) {
      return sendPortalPage(
        reply,
        renderNotFoundPage(
          'Match Not Found',
          'Could not locate a ranked match with that 10-digit code.',
        ),
        404,
        'no-store',
      );
    }
    return sendPortalPage(reply, renderMatchPage(match), 200, 'public, max-age=45');
  });

  // Roblox Creator Hub Privacy Terms URL (HTTPS <= 256 chars)
  app.get('/privacy', async (_request, reply) => {
    return sendPortalPage(reply, renderPrivacyPage(), 200, 'public, max-age=300');
  });

  // Roblox Creator Hub Terms of Service URL (HTTPS <= 256 chars)
  app.get('/terms', async (_request, reply) => {
    return sendPortalPage(reply, renderTermsPage(), 200, 'public, max-age=300');
  });
}
