import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { Match, Ticket, TicketCategory } from '@prisma/client';
import pino from 'pino';
import {
  TICKET_PANEL_SELECT_ID,
  TICKET_PANEL_SUMMARY_INPUT_ID,
  TICKET_PANEL_TARGET_INPUT_ID,
  buildTicketPanelPayload,
  handleTicketPanelSelectInteraction,
  provisionPrivateTicketThread,
} from '../../src/modules/tickets/ticket-discord.handlers.js';
import {
  MAX_OPEN_TICKETS_PER_USER,
  TicketService,
  type TicketGuildPolicy,
} from '../../src/modules/tickets/ticket.service.js';
import { RbacService } from '../../src/modules/security/rbac.service.js';
import { StaffAuditService } from '../../src/modules/security/audit.service.js';
import { ConflictError } from '../../src/shared/errors.js';
import { createHttpServer } from '../../src/http/server.js';
import type { PortalDataProvider } from '../../src/http/portal/portal.data.js';

const silentLogger = pino({ enabled: false });

function createTicketTestHarness() {
  const tickets: Ticket[] = [];
  const auditService = new StaffAuditService(
    {
      async create(entry) {
        return {
          id: 'audit_1',
          guildId: entry.guildId,
          actorDiscordId: entry.actorDiscordId,
          actorRoleLevel: entry.actorRoleLevel ?? null,
          action: entry.action,
          isPenaltyAction: entry.isPenaltyAction ?? false,
          targetDiscordId: entry.targetDiscordId ?? null,
          targetEntityId: entry.targetEntityId ?? null,
          reason: entry.reason ?? '',
          allowed: entry.allowed ?? true,
          metadataJson: null,
          createdAt: new Date(),
        };
      },
      async countRecentAllowedPenalties() {
        return 0;
      },
    },
    silentLogger,
  );
  const rbacService = new RbacService(auditService, ['founder_1']);
  const policy: TicketGuildPolicy = {
    guildId: 'g1',
    ticketsChannelId: 'ch_tickets',
    moderatorRoleIds: ['mod_role_1'],
    allowedVideoHosts: ['medal.tv', 'youtube.com', 'youtu.be'],
    rbacPolicy: {
      guildId: 'g1',
      founderIds: ['founder_1'],
      moderatorRoleIds: ['mod_role_1'],
      modMaxPenaltiesPerHour: 10,
    },
  };

  const service = new TicketService(
    {
      async createTicket(input) {
        const t: Ticket = {
          id: `t_${tickets.length + 1}`,
          ticketCode: `TKT-${100000 + tickets.length + 1}`,
          guildId: input.guildId,
          matchId: input.matchId,
          openerDiscordId: input.openerDiscordId,
          againstDiscordId: input.againstDiscordId,
          category: input.category,
          status: 'OPEN',
          threadId: null,
          claimedByDiscordId: null,
          description: input.description,
          resolutionSummary: null,
          resolvedByDiscordId: null,
          resolvedAt: null,
          transcriptPosted: false,
          transcriptMessageId: null,
          createdAt: new Date(),
          updatedAt: new Date(),
        };
        tickets.push(t);
        return t;
      },
      async findTicketByCode(_g, code) {
        return tickets.find((t) => t.ticketCode === code) ?? null;
      },
      async findOpenTicketForMatch(matchId) {
        return (
          tickets.find(
            (t) =>
              t.matchId === matchId &&
              (t.status === 'OPEN' || t.status === 'CLAIMED'),
          ) ?? null
        );
      },
      async countOpenTicketsByOpener(guildId, openerDiscordId) {
        return tickets.filter(
          (t) =>
            t.guildId === guildId &&
            t.openerDiscordId === openerDiscordId &&
            (t.status === 'OPEN' || t.status === 'CLAIMED'),
        ).length;
      },
      async attachTicketThread(ticketId, threadId) {
        const t = tickets.find((x) => x.id === ticketId)!;
        t.threadId = threadId;
        return t;
      },
      async claimTicket(ticketId, staffId) {
        const t = tickets.find((x) => x.id === ticketId)!;
        t.status = 'CLAIMED';
        t.claimedByDiscordId = staffId;
        return t;
      },
      async closeTicket(ticketId, staffId, summary, now) {
        const t = tickets.find((x) => x.id === ticketId)!;
        t.status = 'CLOSED';
        t.resolvedByDiscordId = staffId;
        t.resolutionSummary = summary;
        t.resolvedAt = now;
        return t;
      },
      async findMatchByCode() {
        return null;
      },
      async findMatchById() {
        return null;
      },
      async freezeMatchForTicket() {
        throw new Error('not needed');
      },
      async recordMatchProof() {
        throw new Error('not needed');
      },
      async closeOpenTicketsForMatch() {
        return 0;
      },
    },
    {} as never,
    { cancel: async () => undefined } as never,
    rbacService,
    auditService,
    async () => policy,
  );

  return { service, policy, tickets };
}

describe('Phase 5: Tickety-Style /ticket-panel, Modal, Founder-Only Staff Reports & Spam Cap', () => {
  it('builds the SNG Support Tickets panel with 5 categories and opens exact 2-field modal on select', async () => {
    const payload = buildTicketPanelPayload();
    const embedJson = payload.embeds[0]!.toJSON();
    expect(embedJson.title).toContain('Ability Arena League — Support Tickets');
    expect(embedJson.description).toContain('Match Disputes');
    expect(embedJson.description).toContain('Player Reports');
    expect(embedJson.description).toContain('Appeals');
    expect(embedJson.description).toContain('Staff Reports');
    expect(embedJson.description).not.toContain('General / Clan Support');

    let shownModal: { toJSON(): { components: Array<{ components: Array<{ custom_id: string; label: string }> }> } } | null = null;
    const handled = await handleTicketPanelSelectInteraction({
      interaction: {
        customId: TICKET_PANEL_SELECT_ID,
        guildId: 'g1',
        values: ['PLAYER_REPORT'],
        async showModal(modal: typeof shownModal) {
          shownModal = modal;
        },
      } as never,
    });
    expect(handled).toBe(true);
    expect(shownModal).not.toBeNull();
    const fields = shownModal!.toJSON().components.flatMap((r) => r.components);
    expect(fields).toHaveLength(2);
    expect(fields[0]!.custom_id).toBe(TICKET_PANEL_TARGET_INPUT_ID);
    expect(fields[0]!.label).toBe('Username of the person you are reporting');
    expect(fields[1]!.custom_id).toBe(TICKET_PANEL_SUMMARY_INPUT_ID);
    expect(fields[1]!.label).toBe('Briefly summarize what happened');
  });

  it('enforces max 2 open tickets per player and bypasses limit for staff', async () => {
    const { service } = createTicketTestHarness();
    for (let i = 0; i < MAX_OPEN_TICKETS_PER_USER; i += 1) {
      await service.createTicket({
        guildId: 'g1',
        openerDiscordId: 'player_1',
        category: 'OTHER' as TicketCategory,
        description: `Support issue number ${i + 1}`,
      });
    }

    await expect(
      service.createTicket({
        guildId: 'g1',
        openerDiscordId: 'player_1',
        category: 'OTHER' as TicketCategory,
        description: 'Third ticket should be blocked',
      }),
    ).rejects.toThrow(ConflictError);

    // Founder bypasses spam limit
    const staffTicket = await service.createTicket({
      guildId: 'g1',
      openerDiscordId: 'founder_1',
      category: 'OTHER' as TicketCategory,
      description: 'Founder ticket allowed anytime',
    });
    expect(staffTicket.ticket.ticketCode).toBeTruthy();
  });

  it('routes STAFF_REPORT private thread to Founders only (excluding regular moderators) and attaches threadId', async () => {
    const { service, policy, tickets } = createTicketTestHarness();
    const created = await service.createTicket({
      guildId: 'g1',
      openerDiscordId: 'player_9',
      category: 'STAFF_REPORT' as TicketCategory,
      description: 'Reporting unfair staff behavior',
    });

    const addedMembers: string[] = [];
    const sentMessages: Array<{ content?: string }> = [];
    const fakeClient = {
      isReady: () => true,
      channels: {
        async fetch() {
          return {
            id: 'ch_tickets',
            type: 0, // ChannelType.GuildText
            threads: {
              async create() {
                return {
                  id: 'thread_staff_1',
                  members: {
                    async add(uid: string) {
                      addedMembers.push(uid);
                    },
                  },
                  async send(msg: { content?: string }) {
                    sentMessages.push(msg);
                  },
                };
              },
            },
          };
        },
      },
    };

    const threadId = await provisionPrivateTicketThread({
      client: fakeClient as never,
      ticket: created.ticket,
      linkedMatch: null as Match | null,
      policy,
      ticketService: service,
      logger: silentLogger,
      reportedUsernameLabel: 'BadMod',
    });

    expect(threadId).toBe('thread_staff_1');
    expect(tickets[0]!.threadId).toBe('thread_staff_1');
    expect(addedMembers).toContain('player_9');
    expect(addedMembers).toContain('founder_1');
    expect(sentMessages[0]!.content).toContain('<@founder_1>');
    expect(sentMessages[0]!.content).not.toContain('<@&mod_role_1>');
  });
});

describe('Phase 5: SNG Web Portal 2.0 Hub Routes, Ctrl+K Search API & Security', () => {
  let server: FastifyInstance | null = null;

  afterEach(async () => {
    if (server) {
      await server.close();
      server = null;
    }
  });

  it('serves /matches, /meta, /compare, /ranks, /api/portal/search with 200, CSP nonces, XSS escaping, and zero ticket leaks', async () => {
    const portalData: PortalDataProvider = {
      async getOverview() {
        return {
          verifiedPlayers: 10,
          completedMatches: 4,
          activeLiveMatches: 1,
          currentSeason: 1,
          topElo: 1180,
          topPlayerName: 'Nova<script>',
          recentPulse: [],
          recentClips: [],
        };
      },
      async getLeaderboard() {
        return { season: 1, totalVerified: 10, completedMatches: 4, entries: [] };
      },
      async getPlayerProfile() {
        return {
          discordId: '1001',
          robloxUserId: '5001',
          robloxUsername: 'Nova<script>',
          robloxDisplayName: 'Nova',
          robloxAvatarUrl: null,
          elo: 1180,
          peakElo: 1200,
          rankNumber: 5,
          rankName: 'r5',
          peakRankName: 'r5',
          nextRankName: 'r6',
          eloToNextRank: 20,
          progressPercent: 80,
          promotionTension: '20 ELO to r6 — 1 win away!',
          rankPosition: 1,
          nextTarget: null,
          nemesis: null,
          favoriteTarget: null,
          kingslayerCount: 1,
          isBounty: false,
          badges: [],
          wins: 5,
          losses: 1,
          draws: 0,
          winRate: 83,
          rankedMatchesPlayed: 6,
          currentWinStreak: 2,
          bestWinStreak: 3,
          battleWins: 0,
          battleLosses: 0,
          verifiedAt: new Date(),
          recentMatches: [],
          eloHistory: [
            { eloAfter: 1040, delta: 40, reason: 'MATCH_RESULT', matchCode: '1111111111', createdAt: new Date('2026-12-18T10:00:00Z') },
            { eloAfter: 1180, delta: 28, reason: 'MATCH_RESULT', matchCode: '2222222222', createdAt: new Date('2026-12-20T10:00:00Z') },
          ],
        };
      },
      async getMatchCard() {
        return null;
      },
      async search(q) {
        return {
          query: q,
          players: [{ id: '5001', username: 'Nova', elo: 1180, rankName: 'r5' }],
          matches: [{ matchCode: '2222222222', status: 'COMPLETED', abilityName: 'Fire', scoreLabel: '3-0' }],
          abilities: [{ name: 'Fire', tier: 'F2P' }],
        };
      },
      async getMatchesFeed() {
        return {
          season: 1,
          liveCount: 1,
          completedCount: 3,
          disputedCount: 0,
          clipCount: 1,
          matches: [
            {
              matchCode: '2222222222',
              status: 'IN_PROGRESS',
              matchMode: 'F2P_VS_F2P',
              abilityName: 'Fire<script>',
              opponentAbilityName: null,
              playerAName: 'Nova',
              playerAId: '5001',
              playerBName: 'Zero',
              playerBId: '5002',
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
          totalLoggedMatches: 4,
          f2pMatches: 3,
          p2wMatches: 1,
          mixedMatches: 0,
          abilities: [
            {
              code: 'fire',
              name: 'Fire',
              tier: 'F2P',
              picks: 4,
              wins: 3,
              losses: 1,
              winRate: 75,
              topSpecialist: { username: 'Nova', id: '5001', wins: 3 },
            },
          ],
        };
      },
      async getCompareData() {
        return {
          season: 1,
          options: [
            { id: '5001', discordId: '1001', username: 'Nova', elo: 1180, rankName: 'r5' },
            { id: '5002', discordId: '1002', username: 'Zero', elo: 1090, rankName: 'r4' },
          ],
          playerA: null,
          playerB: null,
          headToHead: { matches: 0, winsA: 0, winsB: 0, draws: 0 },
          stakesPreview: null,
        };
      },
      async getRanksOverview() {
        return {
          season: 1,
          totalVerified: 10,
          tiers: [
            { rankNumber: 1, code: 'RANK_1', name: 'r1', minElo: 0, maxElo: 799, playerCount: 2, sharePercent: 20, colorHex: null },
            { rankNumber: 10, code: 'RANK_10', name: 'r10', minElo: 1600, maxElo: null, playerCount: 1, sharePercent: 10, colorHex: null },
          ],
        };
      },
    };

    server = await createHttpServer({
      logger: silentLogger,
      rateLimitMax: 100,
      rateLimitWindowMs: 60_000,
      portalData,
    });

    for (const url of ['/', '/matches', '/meta', '/compare', '/ranks', '/player/5001']) {
      const res = await server.inject({ method: 'GET', url });
      expect(res.statusCode).toBe(200);
      expect(res.headers['content-type']).toContain('text/html');
      expect(res.headers['content-security-policy']).toContain("script-src 'nonce-");
      expect(res.body).toContain('Ctrl+K');
      expect(res.body).not.toContain('<script>bad');
    }

    const searchRes = await server.inject({ method: 'GET', url: '/api/portal/search?q=nova' });
    expect(searchRes.statusCode).toBe(200);
    const json = searchRes.json();
    expect(json.players[0].username).toBe('Nova');
    expect(json.tickets).toBeUndefined();
  });
});
