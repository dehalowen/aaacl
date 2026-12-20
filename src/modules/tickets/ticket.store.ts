import type {
  Match,
  MatchProofSubmission,
  PrismaClient,
  Ticket,
  TicketCategory,
} from '@prisma/client';
import { generateTicketCode } from '../matches/match-utils.js';

export interface CreateTicketStoreInput {
  guildId: string;
  matchId: string | null;
  openerDiscordId: string;
  againstDiscordId: string | null;
  category: TicketCategory;
  description: string;
}

export interface TicketStore {
  createTicket(input: CreateTicketStoreInput): Promise<Ticket>;
  findTicketByCode(guildId: string, ticketCode: string): Promise<Ticket | null>;
  findOpenTicketForMatch(matchId: string): Promise<Ticket | null>;
  countOpenTicketsByOpener?(guildId: string, openerDiscordId: string): Promise<number>;
  attachTicketThread(ticketId: string, threadId: string): Promise<Ticket>;
  reopenTicket?(ticketId: string): Promise<Ticket>;
  markTranscriptPosted?(ticketId: string, messageId: string | null): Promise<Ticket>;
  claimTicket(ticketId: string, staffDiscordId: string): Promise<Ticket>;
  closeTicket(
    ticketId: string,
    staffDiscordId: string,
    resolutionSummary: string,
    now: Date,
  ): Promise<Ticket>;
  findMatchByCode(guildId: string, matchCode: string): Promise<Match | null>;
  findMatchById(matchId: string): Promise<Match | null>;
  freezeMatchForTicket(matchId: string): Promise<Match>;
  recordMatchProof(params: {
    matchId: string;
    guildId: string;
    submittedByDiscordId: string;
    isPlayerA: boolean | null;
    videoUrl: string;
    videoUrlNormalized: string;
    host: string;
  }): Promise<MatchProofSubmission>;
  closeOpenTicketsForMatch(
    matchId: string,
    staffDiscordId: string,
    summary: string,
    now: Date,
  ): Promise<number>;
}

export class PrismaTicketStore implements TicketStore {
  constructor(private readonly prisma: PrismaClient) {}

  async createTicket(input: CreateTicketStoreInput): Promise<Ticket> {
    for (let i = 0; i < 5; i += 1) {
      const ticketCode = generateTicketCode();
      try {
        return await this.prisma.ticket.create({
          data: {
            ticketCode,
            guildId: input.guildId,
            matchId: input.matchId,
            openerDiscordId: input.openerDiscordId,
            againstDiscordId: input.againstDiscordId,
            category: input.category,
            status: 'OPEN',
            description: input.description,
          },
        });
      } catch (err) {
        const code = (err as { code?: string }).code;
        if (code === 'P2002' && i < 4) continue;
        throw err;
      }
    }
    throw new Error('Failed to generate unique ticket code');
  }

  async findTicketByCode(
    guildId: string,
    ticketCode: string,
  ): Promise<Ticket | null> {
    return this.prisma.ticket.findFirst({
      where: {
        guildId,
        ticketCode: { equals: ticketCode.trim(), mode: 'insensitive' },
      },
    });
  }

  async findOpenTicketForMatch(matchId: string): Promise<Ticket | null> {
    return this.prisma.ticket.findFirst({
      where: {
        matchId,
        status: { in: ['OPEN', 'CLAIMED'] },
      },
    });
  }

  async countOpenTicketsByOpener(
    guildId: string,
    openerDiscordId: string,
  ): Promise<number> {
    return this.prisma.ticket.count({
      where: {
        guildId,
        openerDiscordId,
        status: { in: ['OPEN', 'CLAIMED'] },
      },
    });
  }

  async attachTicketThread(ticketId: string, threadId: string): Promise<Ticket> {
    return this.prisma.ticket.update({
      where: { id: ticketId },
      data: { threadId },
    });
  }

  async reopenTicket(ticketId: string): Promise<Ticket> {
    return this.prisma.ticket.update({
      where: { id: ticketId },
      data: {
        status: 'OPEN',
        resolvedByDiscordId: null,
        resolutionSummary: null,
        resolvedAt: null,
      },
    });
  }

  async markTranscriptPosted(
    ticketId: string,
    messageId: string | null,
  ): Promise<Ticket> {
    return this.prisma.ticket.update({
      where: { id: ticketId },
      data: {
        transcriptPosted: true,
        transcriptMessageId: messageId,
      },
    });
  }

  async claimTicket(ticketId: string, staffDiscordId: string): Promise<Ticket> {
    return this.prisma.ticket.update({
      where: { id: ticketId },
      data: {
        status: 'CLAIMED',
        claimedByDiscordId: staffDiscordId,
      },
    });
  }

  async closeTicket(
    ticketId: string,
    staffDiscordId: string,
    resolutionSummary: string,
    now: Date,
  ): Promise<Ticket> {
    return this.prisma.ticket.update({
      where: { id: ticketId },
      data: {
        status: 'CLOSED',
        resolvedByDiscordId: staffDiscordId,
        resolutionSummary,
        resolvedAt: now,
      },
    });
  }

  async findMatchByCode(
    guildId: string,
    matchCode: string,
  ): Promise<Match | null> {
    return this.prisma.match.findFirst({
      where: { guildId, matchCode: matchCode.trim() },
    });
  }

  async findMatchById(matchId: string): Promise<Match | null> {
    return this.prisma.match.findUnique({ where: { id: matchId } });
  }

  async freezeMatchForTicket(matchId: string): Promise<Match> {
    return this.prisma.match.update({
      where: { id: matchId },
      data: {
        status: 'DISPUTED',
        confirmTimerPaused: true,
      },
    });
  }

  async recordMatchProof(params: {
    matchId: string;
    guildId: string;
    submittedByDiscordId: string;
    isPlayerA: boolean | null;
    videoUrl: string;
    videoUrlNormalized: string;
    host: string;
  }): Promise<MatchProofSubmission> {
    return this.prisma.$transaction(async (tx) => {
      const submission = await tx.matchProofSubmission.create({
        data: {
          matchId: params.matchId,
          guildId: params.guildId,
          submittedByDiscordId: params.submittedByDiscordId,
          videoUrl: params.videoUrl,
          videoUrlNormalized: params.videoUrlNormalized,
          host: params.host,
        },
      });

      if (params.isPlayerA !== null) {
        await tx.match.update({
          where: { id: params.matchId },
          data: params.isPlayerA
            ? { playerAVideoUrl: params.videoUrl }
            : { playerBVideoUrl: params.videoUrl },
        });
      }

      return submission;
    });
  }

  async closeOpenTicketsForMatch(
    matchId: string,
    staffDiscordId: string,
    summary: string,
    now: Date,
  ): Promise<number> {
    const res = await this.prisma.ticket.updateMany({
      where: {
        matchId,
        status: { in: ['OPEN', 'CLAIMED'] },
      },
      data: {
        status: 'RESOLVED',
        resolvedByDiscordId: staffDiscordId,
        resolutionSummary: summary,
        resolvedAt: now,
      },
    });
    return res.count;
  }
}
