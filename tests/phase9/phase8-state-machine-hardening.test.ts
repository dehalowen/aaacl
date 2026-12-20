import { describe, expect, it } from 'vitest';
import type { Ticket } from '@prisma/client';
import pino from 'pino';
import {
  TICKET_DELETE_BUTTON_PREFIX,
  TICKET_REOPEN_BUTTON_PREFIX,
  buildTicketPostCloseButtons,
  buildTicketSummaryEmbed,
  handleTicketButtonInteraction,
} from '../../src/modules/tickets/ticket-discord.handlers.js';
import {
  buildMatchResultButtons,
  MATCH_MUTUAL_CANCEL_BUTTON_PREFIX,
} from '../../src/modules/matches/match-embeds.js';

const silentLogger = pino({ enabled: false });

describe('Phase 8: Bulletproof State-Machine Hardening', () => {
  it('1. buildMatchResultButtons includes working Mutual Cancel button alongside Confirm Results & Report', () => {
    const rows = buildMatchResultButtons('1234567890', false, 'https://aacl-bot.onrender.com');
    const comps = rows[0]!.toJSON().components as Array<{
      label?: string;
      custom_id?: string;
      url?: string;
    }>;
    expect(comps.some((c) => c.label === 'Confirm Results')).toBe(true);
    expect(comps.some((c) => c.label === 'Report')).toBe(true);
    expect(
      comps.some(
        (c) =>
          c.label === 'Mutual Cancel' &&
          c.custom_id === `${MATCH_MUTUAL_CANCEL_BUTTON_PREFIX}1234567890`,
      ),
    ).toBe(true);
    expect(comps.some((c) => c.label === 'Match Card' && Boolean(c.url))).toBe(true);
  });

  it('2. buildTicketSummaryEmbed shows Status: CLOSED and Closed By when ticket is closed', () => {
    const ticket: Ticket = {
      id: 't1',
      ticketCode: 'TKT-699352',
      guildId: 'g1',
      matchId: null,
      openerDiscordId: 'u_open',
      againstDiscordId: null,
      category: 'PLAYER_REPORT',
      status: 'CLOSED',
      threadId: 'th_1',
      claimedByDiscordId: 'u_mod',
      description: 'Test closed ticket',
      resolutionSummary: 'Resolved',
      resolvedByDiscordId: 'u_mod',
      resolvedAt: new Date('2026-12-20T18:00:00Z'),
      transcriptPosted: true,
      transcriptMessageId: 'msg_tr_1',
      createdAt: new Date('2026-12-20T17:00:00Z'),
      updatedAt: new Date('2026-12-20T18:00:00Z'),
    };
    const json = buildTicketSummaryEmbed({ ticket, linkedMatch: null }).toJSON();
    const statusField = json.fields?.find((f) => f.name === 'Status');
    const closedByField = json.fields?.find((f) => f.name === 'Closed By');
    expect(statusField?.value).toContain('CLOSED');
    expect(closedByField?.value).toContain('<@u_mod>');
  });

  it('3. buildTicketPostCloseButtons renders Reopen + Delete for regular tickets and Delete-only for resolved match disputes', () => {
    const regular = buildTicketPostCloseButtons('TKT-111111', true)[0]!.toJSON()
      .components as Array<{ custom_id?: string; label?: string }>;
    expect(regular).toHaveLength(2);
    expect(regular[0]!.custom_id).toBe(`${TICKET_REOPEN_BUTTON_PREFIX}TKT-111111`);
    expect(regular[1]!.custom_id).toBe(`${TICKET_DELETE_BUTTON_PREFIX}TKT-111111`);

    const dispute = buildTicketPostCloseButtons('TKT-222222', false)[0]!.toJSON()
      .components as Array<{ custom_id?: string; label?: string }>;
    expect(dispute).toHaveLength(1);
    expect(dispute[0]!.custom_id).toBe(`${TICKET_DELETE_BUTTON_PREFIX}TKT-222222`);
  });

  it('4. Delete Ticket blocks deletion when #ticket-logs transcript upload fails or is unconfigured', async () => {
    const ticket: Ticket = {
      id: 't1',
      ticketCode: 'TKT-999111',
      guildId: 'g1',
      matchId: null,
      openerDiscordId: 'u_open',
      againstDiscordId: null,
      category: 'PLAYER_REPORT',
      status: 'CLOSED',
      threadId: 'th_1',
      claimedByDiscordId: null,
      description: 'Test delete guard',
      resolutionSummary: null,
      resolvedByDiscordId: 'u_mod',
      resolvedAt: new Date(),
      transcriptPosted: false,
      transcriptMessageId: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    const replies: Array<{ content?: string }> = [];
    await handleTicketButtonInteraction({
      interaction: {
        customId: `${TICKET_DELETE_BUTTON_PREFIX}TKT-999111`,
        guildId: 'g1',
        user: { id: 'u_mod' },
        member: { roles: ['mod_role'] },
        replied: false,
        deferred: false,
        async reply(payload: { content?: string }) {
          replies.push(payload);
        },
        async followUp(payload: { content?: string }) {
          replies.push(payload);
        },
      } as never,
      client: { isReady: () => true } as never,
      ticketService: {
        async findTicketByCode() {
          return ticket;
        },
      } as never,
      logger: silentLogger,
      isStaffMember: async () => true,
      onTicketClosed: async () => ({ posted: false, messageId: null, channelId: null }),
    });

    expect(replies[0]?.content).toContain('Cannot delete ticket');
    expect(replies[0]?.content).toContain('ticketLogsChannelId');
  });

  it('5. Close Ticket redirects linked unresolved Match Disputes to onDisputeCloseRequested instead of closing blindly', async () => {
    const ticket: Ticket = {
      id: 't_disp',
      ticketCode: 'TKT-555555',
      guildId: 'g1',
      matchId: 'm_1',
      openerDiscordId: 'u_a',
      againstDiscordId: 'u_b',
      category: 'MATCH_DISPUTE',
      status: 'OPEN',
      threadId: 'th_disp',
      claimedByDiscordId: null,
      description: 'Dispute',
      resolutionSummary: null,
      resolvedByDiscordId: null,
      resolvedAt: null,
      transcriptPosted: false,
      transcriptMessageId: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    let disputeRedirected = false;
    await handleTicketButtonInteraction({
      interaction: {
        customId: 'aacl:ticket:close:TKT-555555',
        guildId: 'g1',
        user: { id: 'u_mod' },
        member: { roles: ['mod_role'] },
        message: { id: 'msg_1' },
        replied: false,
        deferred: false,
        async reply() {
          // should not be reached
        },
      } as never,
      client: { isReady: () => true } as never,
      ticketService: {
        async findTicketByCode() {
          return ticket;
        },
        async findLinkedMatchById() {
          return { id: 'm_1', matchCode: '8684459839', status: 'DISPUTED' };
        },
      } as never,
      logger: silentLogger,
      onDisputeCloseRequested: async () => {
        disputeRedirected = true;
      },
    });

    expect(disputeRedirected).toBe(true);
  });
});
