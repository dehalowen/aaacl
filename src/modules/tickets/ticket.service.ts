import type { Match, Ticket, TicketCategory } from '@prisma/client';
import {
  AuthorizationError,
  ConflictError,
  NotFoundError,
  ValidationError,
} from '../../shared/errors.js';
import type { StaffAuditService } from '../security/audit.service.js';
import type {
  ActorIdentity,
  RbacGuildPolicy,
  RbacService,
} from '../security/rbac.service.js';
import type { JobSchedulerService } from '../scheduler/job-scheduler.service.js';
import { buildConfirmTimeoutDedupeKey } from '../matches/matchmaking.service.js';
import { validateAndNormalizeVideoUrl } from '../matches/match-utils.js';
import type { IntegrityService } from '../integrity/integrity.service.js';
import type { TicketStore } from './ticket.store.js';

export interface TicketGuildPolicy {
  guildId: string;
  ticketsChannelId: string | null;
  moderatorRoleIds: readonly string[];
  allowedVideoHosts: readonly string[];
  rbacPolicy: RbacGuildPolicy;
}

export interface TicketCreatedResult {
  ticket: Ticket;
  linkedMatch: Match | null;
  matchFrozen: boolean;
}

export const MAX_OPEN_TICKETS_PER_USER = 2;

export class TicketService {
  constructor(
    private readonly store: TicketStore,
    private readonly integrityService: IntegrityService,
    private readonly scheduler: JobSchedulerService,
    private readonly rbacService: RbacService,
    private readonly auditService: StaffAuditService,
    private readonly loadPolicy: (guildId: string) => Promise<TicketGuildPolicy>,
  ) {}

  async createTicket(params: {
    guildId: string;
    openerDiscordId: string;
    openerRoleIds?: readonly string[];
    category: TicketCategory;
    description: string;
    matchCode?: string | null;
    againstDiscordId?: string | null;
    bypassOpenLimit?: boolean;
  }): Promise<TicketCreatedResult> {
    const description = params.description.trim();
    if (description.length < 5) {
      throw new ValidationError('add a short description (at least 5 chars)');
    }

    if (!params.bypassOpenLimit && this.store.countOpenTicketsByOpener) {
      const policy = await this.loadPolicy(params.guildId);
      const actorLevel = this.rbacService.resolveRoleLevel(policy.rbacPolicy, {
        discordId: params.openerDiscordId,
        roleIds: params.openerRoleIds ?? [],
      });
      if (actorLevel === 'PLAYER') {
        const openCount = await this.store.countOpenTicketsByOpener(
          params.guildId,
          params.openerDiscordId,
        );
        if (openCount >= MAX_OPEN_TICKETS_PER_USER) {
          throw new ConflictError(
            `You already have ${openCount} open tickets (max ${MAX_OPEN_TICKETS_PER_USER}). Please wait for staff to close an existing ticket before opening another.`,
            'TICKET_OPEN_LIMIT_REACHED',
          );
        }
      }
    }

    let linkedMatch: Match | null = null;
    let matchFrozen = false;
    let againstDiscordId = params.againstDiscordId ?? null;

    if (params.matchCode && params.matchCode.trim().length > 0) {
      linkedMatch = await this.store.findMatchByCode(
        params.guildId,
        params.matchCode.trim(),
      );
      if (!linkedMatch) {
        throw new NotFoundError('couldnt find that match id', 'MATCH_NOT_FOUND');
      }

      if (!againstDiscordId) {
        againstDiscordId =
          linkedMatch.playerADiscordId === params.openerDiscordId
            ? linkedMatch.playerBDiscordId
            : linkedMatch.playerADiscordId;
      }

      // Pause/cancel 30-min auto-penalty timer and freeze match as DISPUTED
      if (
        linkedMatch.status === 'IN_PROGRESS' ||
        linkedMatch.status === 'PENDING_CONFIRMATION'
      ) {
        await this.scheduler.cancel(buildConfirmTimeoutDedupeKey(linkedMatch.id));
        linkedMatch = await this.store.freezeMatchForTicket(linkedMatch.id);
        matchFrozen = true;
      }
    }

    const ticket = await this.store.createTicket({
      guildId: params.guildId,
      matchId: linkedMatch?.id ?? null,
      openerDiscordId: params.openerDiscordId,
      againstDiscordId,
      category: params.category,
      description,
    });

    return { ticket, linkedMatch, matchFrozen };
  }

  async attachTicketThread(ticketId: string, threadId: string): Promise<Ticket> {
    return this.store.attachTicketThread(ticketId, threadId);
  }

  async submitTicketProof(params: {
    guildId: string;
    ticketCode: string;
    submitterDiscordId: string;
    submitterRoleIds: readonly string[];
    videoUrl: string;
  }): Promise<{ ticket: Ticket; videoUrl: string; normalizedUrl: string }> {
    const policy = await this.loadPolicy(params.guildId);
    const ticket = await this.store.findTicketByCode(
      params.guildId,
      params.ticketCode,
    );
    if (!ticket) {
      throw new NotFoundError('couldnt find that ticket id', 'TICKET_NOT_FOUND');
    }

    if (ticket.status === 'CLOSED' || ticket.status === 'RESOLVED') {
      throw new ConflictError('this ticket is already closed', 'TICKET_CLOSED');
    }

    const actorLevel = this.rbacService.resolveRoleLevel(policy.rbacPolicy, {
      discordId: params.submitterDiscordId,
      roleIds: params.submitterRoleIds,
    });

    const isParty =
      ticket.openerDiscordId === params.submitterDiscordId ||
      ticket.againstDiscordId === params.submitterDiscordId;

    if (!isParty && actorLevel === 'PLAYER') {
      throw new AuthorizationError(
        'only players in this ticket or mods can drop clips here',
        'NOT_TICKET_PARTICIPANT',
      );
    }

    if (!ticket.matchId) {
      throw new ValidationError('this ticket isnt linked to a match id');
    }

    const match = await this.store.findMatchById(ticket.matchId);
    if (!match) {
      throw new NotFoundError('linked match no longer exists', 'MATCH_NOT_FOUND');
    }

    const validated = validateAndNormalizeVideoUrl(
      params.videoUrl,
      policy.allowedVideoHosts,
    );

    // Reject duplicate / reused clips across the entire guild
    await this.integrityService.assertUniqueVideoProof({
      guildId: params.guildId,
      matchId: match.id,
      matchCode: match.matchCode,
      submitterDiscordId: params.submitterDiscordId,
      normalizedUrl: validated.normalizedUrl,
      rawUrl: validated.rawUrl,
    });

    const isPlayerA =
      match.playerADiscordId === params.submitterDiscordId
        ? true
        : match.playerBDiscordId === params.submitterDiscordId
          ? false
          : null;

    await this.store.recordMatchProof({
      matchId: match.id,
      guildId: params.guildId,
      submittedByDiscordId: params.submitterDiscordId,
      isPlayerA,
      videoUrl: validated.rawUrl,
      videoUrlNormalized: validated.normalizedUrl,
      host: validated.host,
    });

    return {
      ticket,
      videoUrl: validated.rawUrl,
      normalizedUrl: validated.normalizedUrl,
    };
  }

  async claimTicket(params: {
    guildId: string;
    ticketCode: string;
    actor: ActorIdentity;
  }): Promise<Ticket> {
    const policy = await this.loadPolicy(params.guildId);
    const level = await this.rbacService.assertAccessLevel(
      policy.rbacPolicy,
      params.actor,
      'MODERATOR',
      'ticket-claim',
    );

    const ticket = await this.store.findTicketByCode(
      params.guildId,
      params.ticketCode,
    );
    if (!ticket) {
      throw new NotFoundError('couldnt find that ticket id', 'TICKET_NOT_FOUND');
    }
    if (ticket.status === 'CLOSED' || ticket.status === 'RESOLVED') {
      throw new ConflictError('ticket is already closed', 'TICKET_CLOSED');
    }

    const claimed = await this.store.claimTicket(ticket.id, params.actor.discordId);

    await this.auditService.record({
      guildId: params.guildId,
      actorDiscordId: params.actor.discordId,
      actorRoleLevel: this.rbacService.toStaffRoleLevel(level),
      action: 'ticket-claim',
      targetDiscordId: ticket.openerDiscordId,
      targetEntityId: ticket.ticketCode,
      reason: `Claimed ticket ${ticket.ticketCode}`,
      allowed: true,
    });

    return claimed;
  }

  async closeTicket(params: {
    guildId: string;
    ticketCode: string;
    actor: ActorIdentity;
    reason: string;
    now?: Date;
  }): Promise<Ticket> {
    const now = params.now ?? new Date();
    const policy = await this.loadPolicy(params.guildId);
    const level = await this.rbacService.assertAccessLevel(
      policy.rbacPolicy,
      params.actor,
      'MODERATOR',
      'ticket-close',
    );
    const sanitizedReason = this.rbacService.assertMandatoryReason(params.reason);

    const ticket = await this.store.findTicketByCode(
      params.guildId,
      params.ticketCode,
    );
    if (!ticket) {
      throw new NotFoundError('couldnt find that ticket id', 'TICKET_NOT_FOUND');
    }
    if (ticket.status === 'CLOSED') {
      throw new ConflictError('ticket is already closed', 'TICKET_CLOSED');
    }

    const closed = await this.store.closeTicket(
      ticket.id,
      params.actor.discordId,
      sanitizedReason,
      now,
    );

    await this.auditService.record({
      guildId: params.guildId,
      actorDiscordId: params.actor.discordId,
      actorRoleLevel: this.rbacService.toStaffRoleLevel(level),
      action: 'ticket-close',
      targetDiscordId: ticket.openerDiscordId,
      targetEntityId: ticket.ticketCode,
      reason: sanitizedReason,
      allowed: true,
    });

    return closed;
  }

  async findTicketByCode(
    guildId: string,
    ticketCode: string,
  ): Promise<Ticket | null> {
    return this.store.findTicketByCode(guildId, ticketCode);
  }

  async findLinkedMatchById(matchId: string): Promise<Match | null> {
    return this.store.findMatchById(matchId);
  }

  async markTranscriptPosted(
    ticketId: string,
    messageId: string | null,
  ): Promise<void> {
    if (this.store.markTranscriptPosted) {
      await this.store.markTranscriptPosted(ticketId, messageId);
    }
  }

  async reopenTicket(params: {
    guildId: string;
    ticketCode: string;
    actor: ActorIdentity;
  }): Promise<Ticket> {
    const policy = await this.loadPolicy(params.guildId);
    const level = await this.rbacService.assertAccessLevel(
      policy.rbacPolicy,
      params.actor,
      'MODERATOR',
      'ticket-reopen',
    );
    const ticket = await this.store.findTicketByCode(
      params.guildId,
      params.ticketCode,
    );
    if (!ticket) {
      throw new NotFoundError('couldnt find that ticket id', 'TICKET_NOT_FOUND');
    }
    if (ticket.status === 'OPEN') {
      throw new ConflictError('ticket is already open', 'TICKET_ALREADY_OPEN');
    }
    if (!this.store.reopenTicket) {
      throw new ValidationError('ticket reopen is not supported by store');
    }
    const reopened = await this.store.reopenTicket(ticket.id);
    await this.auditService.record({
      guildId: params.guildId,
      actorDiscordId: params.actor.discordId,
      actorRoleLevel: this.rbacService.toStaffRoleLevel(level),
      action: 'ticket-reopen',
      targetDiscordId: ticket.openerDiscordId,
      targetEntityId: ticket.ticketCode,
      reason: `Reopened ticket ${ticket.ticketCode}`,
      allowed: true,
    });
    return reopened;
  }

  async recordTicketDeletedAudit(params: {
    guildId: string;
    ticket: Ticket;
    actor: ActorIdentity;
    transcriptMessageId: string | null;
  }): Promise<void> {
    const policy = await this.loadPolicy(params.guildId);
    const level = await this.rbacService.assertAccessLevel(
      policy.rbacPolicy,
      params.actor,
      'MODERATOR',
      'ticket-delete',
    );
    await this.auditService.record({
      guildId: params.guildId,
      actorDiscordId: params.actor.discordId,
      actorRoleLevel: this.rbacService.toStaffRoleLevel(level),
      action: 'ticket-delete',
      targetDiscordId: params.ticket.openerDiscordId,
      targetEntityId: params.ticket.ticketCode,
      reason: `Permanently deleted ticket ${params.ticket.ticketCode} (transcript saved)`,
      allowed: true,
      metadata: {
        ticketId: params.ticket.id,
        threadId: params.ticket.threadId,
        transcriptMessageId: params.transcriptMessageId,
      },
    });
  }
}
