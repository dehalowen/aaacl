import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  MessageFlags,
  type ButtonInteraction,
  type Client,
  type MessageActionRowComponentBuilder,
  type TextChannel,
  type ThreadChannel,
} from 'discord.js';
import type { Match, PrismaClient, Ticket } from '@prisma/client';
import type { Logger } from 'pino';
import { AuthorizationError, DomainError, NotFoundError } from '../../shared/errors.js';
import type { HybridCommandDefinition } from '../../bot/commands/types.js';
import type {
  MatchResolveAction,
  ModerationService,
} from '../moderation/moderation.service.js';
import type { StaffAuditService } from '../security/audit.service.js';
import type { RbacGuildPolicy, RbacService } from '../security/rbac.service.js';
import {
  archiveMatchThreadSafe,
  disableRoundTrackerMessageSafe,
} from '../matches/match-discord.handlers.js';
import { buildMatchDeleteThreadRow } from '../matches/match-embeds.js';
import type { TicketLogService } from './ticket-log.service.js';

export const T1V1CLOSE_PICK_PREFIX = 'sng:t1c:pick:';
export const T1V1CLOSE_SCORE_PREFIX = 'sng:t1c:score:';

export function buildTicket1v1CloseButtons(params: {
  matchCode: string;
  playerALabel: string;
  playerBLabel: string;
}): ActionRowBuilder<MessageActionRowComponentBuilder>[] {
  return [
    new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(
      new ButtonBuilder()
        .setCustomId(`${T1V1CLOSE_PICK_PREFIX}${params.matchCode}:A`)
        .setLabel(`🏆 ${params.playerALabel.slice(0, 60)}`)
        .setStyle(ButtonStyle.Success),
      new ButtonBuilder()
        .setCustomId(`${T1V1CLOSE_PICK_PREFIX}${params.matchCode}:B`)
        .setLabel(`🏆 ${params.playerBLabel.slice(0, 60)}`)
        .setStyle(ButtonStyle.Success),
      new ButtonBuilder()
        .setCustomId(`${T1V1CLOSE_PICK_PREFIX}${params.matchCode}:DRAW`)
        .setLabel('🤝 Draw (1.5 - 1.5)')
        .setStyle(ButtonStyle.Primary),
      new ButtonBuilder()
        .setCustomId(`${T1V1CLOSE_PICK_PREFIX}${params.matchCode}:VOID`)
        .setLabel('🚫 No one (Void / 0 ELO)')
        .setStyle(ButtonStyle.Danger),
    ),
  ];
}

export function buildTicket1v1ScoreButtons(params: {
  matchCode: string;
  winnerSide: 'A' | 'B';
  winnerLabel: string;
}): ActionRowBuilder<MessageActionRowComponentBuilder>[] {
  return [
    new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(
      new ButtonBuilder()
        .setCustomId(`${T1V1CLOSE_SCORE_PREFIX}${params.matchCode}:${params.winnerSide}:3-0`)
        .setLabel(`3-0 (Sweep / Forfeit) — ${params.winnerLabel.slice(0, 35)}`)
        .setStyle(ButtonStyle.Success),
      new ButtonBuilder()
        .setCustomId(`${T1V1CLOSE_SCORE_PREFIX}${params.matchCode}:${params.winnerSide}:2-1`)
        .setLabel(`2-1 — ${params.winnerLabel.slice(0, 45)}`)
        .setStyle(ButtonStyle.Primary),
    ),
  ];
}

async function resolveMatchAndTicket(params: {
  prisma: PrismaClient;
  guildId: string;
  channelId: string;
  explicitMatchCode?: string | null;
}): Promise<{ match: Match; ticket: Ticket | null }> {
  const { prisma, guildId, channelId, explicitMatchCode } = params;

  if (explicitMatchCode && explicitMatchCode.trim().length > 0) {
    const match = await prisma.match.findFirst({
      where: { guildId, matchCode: explicitMatchCode.trim() },
    });
    if (!match) {
      throw new NotFoundError(
        `Could not find match \`${explicitMatchCode.trim()}\`.`,
        'MATCH_NOT_FOUND',
      );
    }
    const ticket = await prisma.ticket.findFirst({
      where: { matchId: match.id, status: { in: ['OPEN', 'CLAIMED'] } },
      orderBy: { createdAt: 'desc' },
    });
    return { match, ticket };
  }

  // Try resolving from current channel being a ticket thread
  const ticket = await prisma.ticket.findFirst({
    where: { guildId, threadId: channelId },
    orderBy: { createdAt: 'desc' },
  });
  if (ticket?.matchId) {
    const match = await prisma.match.findUnique({ where: { id: ticket.matchId } });
    if (match) return { match, ticket };
  }

  // Try resolving from current channel being a match thread
  const match = await prisma.match.findFirst({
    where: { guildId, threadId: channelId },
  });
  if (match) {
    const linkedTicket = await prisma.ticket.findFirst({
      where: { matchId: match.id, status: { in: ['OPEN', 'CLAIMED'] } },
      orderBy: { createdAt: 'desc' },
    });
    return { match, ticket: linkedTicket };
  }

  throw new NotFoundError(
    'No linked 1v1 match found for this channel. Run this inside a 1v1/dispute thread or pass `match_id:`.',
    'MATCH_NOT_FOUND',
  );
}

export function createTicket1v1CloseCommand(deps: {
  prisma: PrismaClient;
  rbacService: RbacService;
  auditService: StaffAuditService;
  loadPolicy: (guildId: string) => Promise<RbacGuildPolicy>;
}): HybridCommandDefinition {
  return {
    name: 'ticket1v1close',
    description: 'moderator resolution menu to close a disputed 1v1 match and archive ticket/match threads',
    accessLevel: 'MODERATOR',
    sensitiveStaffOnly: true,
    options: [
      {
        name: 'match_id',
        description: 'optional 10-digit match id (auto-detected if run inside match/ticket thread)',
        type: 'string',
        required: false,
      },
    ],
    async execute(ctx) {
      const policy = await deps.loadPolicy(ctx.guildId);
      const level = await deps.rbacService.assertAccessLevel(
        policy,
        { discordId: ctx.actorDiscordId, roleIds: ctx.actorRoleIds },
        'MODERATOR',
        'ticket1v1close',
      );

      const explicitCode =
        typeof ctx.args.match_id === 'string' && ctx.args.match_id.trim().length > 0
          ? ctx.args.match_id.trim()
          : null;

      const { match } = await resolveMatchAndTicket({
        prisma: deps.prisma,
        guildId: ctx.guildId,
        channelId: ctx.channelId,
        explicitMatchCode: explicitCode,
      });

      // Conflict of Interest guard (non-FOUNDER mod cannot close their own match)
      const isParticipant =
        match.playerADiscordId === ctx.actorDiscordId ||
        match.playerBDiscordId === ctx.actorDiscordId;
      if (isParticipant && level !== 'FOUNDER') {
        await deps.auditService.record({
          guildId: ctx.guildId,
          actorDiscordId: ctx.actorDiscordId,
          actorRoleLevel: deps.rbacService.toStaffRoleLevel(level),
          action: 'ticket1v1close',
          targetEntityId: match.matchCode,
          reason: 'Blocked COI attempt: moderator is a participant in this match',
          allowed: false,
        });
        throw new AuthorizationError(
          'Conflict of Interest: you cannot resolve a match you participated in (Founder required).',
          'COI_SELF_MATCH',
        );
      }

      const ids = [match.playerADiscordId, match.playerBDiscordId].filter(
        (x): x is string => Boolean(x),
      );
      const profiles = await deps.prisma.playerProfile.findMany({
        where: { guildId: ctx.guildId, discordId: { in: ids } },
        select: { discordId: true, robloxUsername: true },
      });
      const pMap = new Map(profiles.map((p) => [p.discordId, p.robloxUsername]));

      const labelA =
        pMap.get(match.playerADiscordId) ?? `PlayerA_${match.playerADiscordId.slice(-4)}`;
      const labelB = match.playerBDiscordId
        ? pMap.get(match.playerBDiscordId) ?? `PlayerB_${match.playerBDiscordId.slice(-4)}`
        : 'Player B';

      await ctx.reply({
        content: `⚖️ **Close Match \`${match.matchCode}\`** — Who won?\nPlayer A: <@${match.playerADiscordId}> (\`${labelA}\`) vs Player B: ${match.playerBDiscordId ? `<@${match.playerBDiscordId}> (\`${labelB}\`)` : 'TBD'}`,
        components: buildTicket1v1CloseButtons({
          matchCode: match.matchCode,
          playerALabel: labelA,
          playerBLabel: labelB,
        }),
        ephemeral: true,
      });
    },
  };
}

export async function handleTicket1v1CloseButtonInteraction(params: {
  interaction: ButtonInteraction;
  client: Client;
  prisma: PrismaClient;
  moderationService: ModerationService;
  rbacService: RbacService;
  auditService: StaffAuditService;
  ticketLogService: TicketLogService;
  loadGuildInfo: (guildId: string) => Promise<{
    rbacPolicy: RbacGuildPolicy;
    resultsChannelId: string | null;
    ticketLogsChannelId: string | null;
  }>;
  logger: Logger;
}): Promise<boolean> {
  const {
    interaction,
    client,
    prisma,
    moderationService,
    rbacService,
    auditService,
    ticketLogService,
    loadGuildInfo,
    logger,
  } = params;
  const id = interaction.customId;
  const isPick = id.startsWith(T1V1CLOSE_PICK_PREFIX);
  const isScore = id.startsWith(T1V1CLOSE_SCORE_PREFIX);
  if (!isPick && !isScore) return false;
  if (!interaction.guildId) return true;

  await interaction.deferReply({ flags: MessageFlags.Ephemeral });

  const memberRoles = interaction.member?.roles;
  const roleIds = Array.isArray(memberRoles)
    ? memberRoles
    : memberRoles
      ? Array.from(memberRoles.cache.keys())
      : [];

  try {
    const guildInfo = await loadGuildInfo(interaction.guildId);
    const level = await rbacService.assertAccessLevel(
      guildInfo.rbacPolicy,
      { discordId: interaction.user.id, roleIds },
      'MODERATOR',
      'ticket1v1close',
    );

    const finalize = async (opts: {
      match: Match;
      action: MatchResolveAction;
      scoreInput?: string | null;
      winnerDiscordId?: string | null;
      verdictLabel: string;
    }) => {
      const { match, action, scoreInput, winnerDiscordId, verdictLabel } = opts;

      const resolved = await moderationService.resolveMatch({
        guildId: interaction.guildId!,
        actor: { discordId: interaction.user.id, roleIds },
        matchCode: match.matchCode,
        action,
        reason: `Resolved via /ticket1v1close (${verdictLabel})`,
        scoreInput: scoreInput ?? null,
        winnerDiscordId: winnerDiscordId ?? null,
      });

      const linkedTickets = await prisma.ticket.findMany({
        where: { matchId: match.id },
        select: { id: true, ticketCode: true, threadId: true, openerDiscordId: true, category: true },
      });

      const channelIdsToArchive: string[] = [];
      if (match.threadId) channelIdsToArchive.push(match.threadId);
      for (const t of linkedTickets) {
        if (t.threadId) channelIdsToArchive.push(t.threadId);
      }

      // Generate & post tamper-proof #ticket-logs HTML transcript
      const primaryTicket = linkedTickets[0] ?? null;
      await ticketLogService
        .postTranscriptToTicketLogs({
          client,
          guildId: interaction.guildId!,
          ticketLogsChannelId: guildInfo.ticketLogsChannelId,
          code: primaryTicket?.ticketCode ?? `MATCH-${match.matchCode}`,
          category: primaryTicket?.category ?? 'MATCH_DISPUTE',
          openerDiscordId: primaryTicket?.openerDiscordId ?? match.playerADiscordId,
          closerDiscordId: interaction.user.id,
          verdict: verdictLabel,
          channelIds: channelIdsToArchive,
        })
        .catch((err) => logger.warn({ err, matchCode: match.matchCode }, 'Transcript post failed'));

      // Disable match round tracker message
      await disableRoundTrackerMessageSafe({
        client,
        threadId: match.threadId,
        roundTrackerMessageId: match.roundTrackerMessageId,
        statusNote:
          action === 'void'
            ? 'Match cancelled (0 ELO change).'
            : `⚖️ Match \`${match.matchCode}\` resolved by <@${interaction.user.id}>: **${verdictLabel}**`,
        embedTitle:
          action === 'void'
            ? `1v1 match cancelled (${match.matchCode})`
            : `1v1 match resolved (${match.matchCode})`,
        embedColor: action === 'void' ? 0x64748b : 0x22c55e,
      });

      // Announce in match thread and #match-results (if not voided)
      if (client.isReady()) {
        const announceText = `⚖️ Match \`${match.matchCode}\` resolved by <@${interaction.user.id}> — **${verdictLabel}**`;
        if (match.threadId) {
          const ch = await client.channels.fetch(match.threadId).catch(() => null);
          if (ch && ch.isTextBased() && 'send' in ch) {
            await (ch as TextChannel)
              .send({
                content: announceText,
                components: buildMatchDeleteThreadRow(match.matchCode),
              })
              .catch(() => undefined);
          }
        }
        if (action !== 'void' && guildInfo.resultsChannelId) {
          const rCh = await client.channels
            .fetch(guildInfo.resultsChannelId)
            .catch(() => null);
          if (rCh && rCh.isTextBased() && 'send' in rCh) {
            await (rCh as TextChannel)
              .send(
                `${announceText}${
                  resolved.eloOutcome
                    ? ` (P1 ${resolved.eloOutcome.deltaA >= 0 ? '+' : ''}${resolved.eloOutcome.deltaA} / P2 ${resolved.eloOutcome.deltaB >= 0 ? '+' : ''}${resolved.eloOutcome.deltaB} ELO)`
                    : ''
                }`,
              )
              .catch(() => undefined);
          }
        }
      }

      // Lock & archive both ticket and match threads
      for (const cid of new Set(channelIdsToArchive)) {
        const ch = await client.channels.fetch(cid).catch(() => null);
        if (ch && ch.isThread()) {
          await archiveMatchThreadSafe(client, cid, logger);
        } else if (ch && ch.type === ChannelType.GuildText) {
          await (ch as TextChannel).permissionOverwrites
            .edit(match.playerADiscordId, { SendMessages: false })
            .catch(() => undefined);
          if (match.playerBDiscordId) {
            await (ch as TextChannel).permissionOverwrites
              .edit(match.playerBDiscordId, { SendMessages: false })
              .catch(() => undefined);
          }
        }
      }

      await interaction.editReply({
        content: `✅ Match \`${match.matchCode}\` closed (**${verdictLabel}**). Transcript posted to \`#ticket-logs\`, threads locked & archived.`,
      });
    };

    if (isPick) {
      const rest = id.slice(T1V1CLOSE_PICK_PREFIX.length);
      const [matchCode, choice] = rest.split(':');
      if (!matchCode || !choice) return true;

      const match = await prisma.match.findFirst({
        where: { guildId: interaction.guildId, matchCode },
      });
      if (!match) {
        throw new NotFoundError('Match not found.', 'MATCH_NOT_FOUND');
      }

      const isParticipant =
        match.playerADiscordId === interaction.user.id ||
        match.playerBDiscordId === interaction.user.id;
      if (isParticipant && level !== 'FOUNDER') {
        await auditService.record({
          guildId: interaction.guildId,
          actorDiscordId: interaction.user.id,
          actorRoleLevel: rbacService.toStaffRoleLevel(level),
          action: 'ticket1v1close',
          targetEntityId: match.matchCode,
          reason: 'Blocked COI attempt on /ticket1v1close button',
          allowed: false,
        });
        throw new AuthorizationError(
          'Conflict of Interest: you cannot resolve a match you participated in (Founder required).',
          'COI_SELF_MATCH',
        );
      }

      if (choice === 'VOID') {
        await finalize({
          match,
          action: 'void',
          verdictLabel: 'No one (Void / 0 ELO)',
        });
        return true;
      }

      if (choice === 'DRAW') {
        await finalize({
          match,
          action: 'enforce_score',
          scoreInput: '1.5-1.5',
          verdictLabel: 'Draw (1.5 - 1.5)',
        });
        return true;
      }

      // Step 2: 3-0 vs 2-1 score selection
      const winnerSide: 'A' | 'B' = choice === 'B' ? 'B' : 'A';
      const winnerId =
        winnerSide === 'A' ? match.playerADiscordId : match.playerBDiscordId;
      const wp = winnerId
        ? await prisma.playerProfile.findUnique({
            where: {
              guildId_discordId: { guildId: interaction.guildId, discordId: winnerId },
            },
            select: { robloxUsername: true },
          })
        : null;
      const wLabel = wp?.robloxUsername ?? (winnerSide === 'A' ? 'Player A' : 'Player B');

      await interaction.editReply({
        content: `⚖️ Select final score for **${wLabel}** in match \`${match.matchCode}\`:`,
        components: buildTicket1v1ScoreButtons({
          matchCode: match.matchCode,
          winnerSide,
          winnerLabel: wLabel,
        }),
      });
      return true;
    }

    if (isScore) {
      const rest = id.slice(T1V1CLOSE_SCORE_PREFIX.length);
      const [matchCode, winnerSide, scoreInput] = rest.split(':');
      if (!matchCode || (winnerSide !== 'A' && winnerSide !== 'B') || !scoreInput) {
        return true;
      }

      const match = await prisma.match.findFirst({
        where: { guildId: interaction.guildId, matchCode },
      });
      if (!match) {
        throw new NotFoundError('Match not found.', 'MATCH_NOT_FOUND');
      }

      const winnerDiscordId =
        winnerSide === 'A' ? match.playerADiscordId : match.playerBDiscordId;
      if (!winnerDiscordId) {
        throw new NotFoundError('Opponent missing on match.', 'MATCH_NOT_FOUND');
      }

      await finalize({
        match,
        action: 'enforce_score',
        scoreInput,
        winnerDiscordId,
        verdictLabel: `<@${winnerDiscordId}> won (${scoreInput})`,
      });
      return true;
    }

    return true;
  } catch (err) {
    const msg =
      err instanceof DomainError
        ? err.message
        : 'Could not complete `/ticket1v1close` action.';
    if (!(err instanceof DomainError)) {
      logger.error({ err, id }, 'Unhandled /ticket1v1close button error');
    }
    await interaction.editReply({ content: msg }).catch(() => undefined);
    return true;
  }
}

export { ThreadChannel };
