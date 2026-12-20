import type { FastifyInstance, FastifyReply } from 'fastify';
import type { PortalDataProvider } from '../portal/portal.data.js';
import {
  renderHomePage,
  renderLeaderboardPage,
  renderMatchPage,
  renderNotFoundPage,
  renderPlayerPage,
  renderPrivacyPage,
  renderTermsPage,
} from '../portal/portal.pages.js';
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
  // Entry Link for Roblox Creator Hub & public landing page
  app.get('/', async (_request, reply) => {
    const stats = await dataProvider.getOverview().catch(() => ({
      verifiedPlayers: 0,
      completedMatches: 0,
      activeLiveMatches: 0,
      currentSeason: 1,
      topElo: 1000,
      topPlayerName: null,
      recentPulse: [],
      recentClips: [],
    }));
    return sendPortalPage(reply, renderHomePage(stats), 200, 'public, max-age=30');
  });

  // Live SNG Competitive Rankings (Top 50 cached)
  app.get('/leaderboard', async (_request, reply) => {
    const board = await dataProvider.getLeaderboard(50).catch(() => ({
      season: 1,
      totalVerified: 0,
      completedMatches: 0,
      entries: [],
    }));
    return sendPortalPage(reply, renderLeaderboardPage(board), 200, 'public, max-age=30');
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
          'No verified SINGULARITY (SNG) operator matched that identifier. Verify in Discord with /verify to claim your profile.',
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
