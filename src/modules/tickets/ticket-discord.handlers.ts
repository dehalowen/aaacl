import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  EmbedBuilder,
  MessageFlags,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
  type ButtonInteraction,
  type Client,
  type MessageActionRowComponentBuilder,
  type ModalSubmitInteraction,
  type TextChannel,
  type ThreadChannel,
} from 'discord.js';
import type { Match, Ticket } from '@prisma/client';
import type { Logger } from 'pino';
import { DomainError } from '../../shared/errors.js';
import type { TicketGuildPolicy, TicketService } from './ticket.service.js';

export const TICKET_PROOF_BUTTON_PREFIX = 'aacl:ticket:proof:';
export const TICKET_CLAIM_BUTTON_PREFIX = 'aacl:ticket:claim:';
export const TICKET_CLOSE_BUTTON_PREFIX = 'aacl:ticket:close:';
export const TICKET_PROOF_MODAL_PREFIX = 'aacl:ticket:proofmodal:';

export function buildTicketSummaryEmbed(params: {
  ticket: Ticket;
  linkedMatch: Match | null;
  playerARoblox?: string | null;
  playerBRoblox?: string | null;
}): EmbedBuilder {
  const { ticket, linkedMatch, playerARoblox, playerBRoblox } = params;

  const embed = new EmbedBuilder()
    .setTitle(`ticket ${ticket.ticketCode}`)
    .setColor(
      ticket.status === 'CLOSED' || ticket.status === 'RESOLVED'
        ? 0x95a5a6
        : ticket.status === 'CLAIMED'
          ? 0x3498db
          : 0xf39c12,
    )
    .setDescription(ticket.description)
    .addFields(
      { name: 'Category', value: ticket.category, inline: true },
      { name: 'Status', value: ticket.status, inline: true },
      { name: 'Opened by', value: `<@${ticket.openerDiscordId}>`, inline: true },
    )
    .setTimestamp(ticket.createdAt);

  if (linkedMatch) {
    const pALabel = playerARoblox
      ? `<@${linkedMatch.playerADiscordId}> (\`@${playerARoblox}\`)`
      : `<@${linkedMatch.playerADiscordId}>`;
    const pBLabel = linkedMatch.playerBDiscordId
      ? playerBRoblox
        ? `<@${linkedMatch.playerBDiscordId}> (\`@${playerBRoblox}\`)`
        : `<@${linkedMatch.playerBDiscordId}>`
      : 'none';

    embed.addFields(
      { name: 'Match ID', value: `\`${linkedMatch.matchCode}\``, inline: true },
      { name: 'Ability', value: linkedMatch.abilityName, inline: true },
      { name: 'Players', value: `${pALabel} vs ${pBLabel}`, inline: false },
    );
  } else if (ticket.againstDiscordId) {
    embed.addFields({
      name: 'Reported player',
      value: `<@${ticket.againstDiscordId}>`,
      inline: true,
    });
  }

  if (ticket.claimedByDiscordId) {
    embed.addFields({
      name: 'Claimed by',
      value: `<@${ticket.claimedByDiscordId}>`,
      inline: true,
    });
  }

  return embed;
}

export function buildTicketButtons(
  ticketCode: string,
  disabled = false,
): ActionRowBuilder<MessageActionRowComponentBuilder>[] {
  return [
    new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(
      new ButtonBuilder()
        .setCustomId(`${TICKET_PROOF_BUTTON_PREFIX}${ticketCode}`)
        .setLabel('Submit Clip')
        .setStyle(ButtonStyle.Primary)
        .setDisabled(disabled),
      new ButtonBuilder()
        .setCustomId(`${TICKET_CLAIM_BUTTON_PREFIX}${ticketCode}`)
        .setLabel('Claim Ticket')
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(disabled),
      new ButtonBuilder()
        .setCustomId(`${TICKET_CLOSE_BUTTON_PREFIX}${ticketCode}`)
        .setLabel('Close Ticket')
        .setStyle(ButtonStyle.Danger)
        .setDisabled(disabled),
    ),
  ];
}

export async function provisionPrivateTicketThread(params: {
  client: Client;
  ticket: Ticket;
  linkedMatch: Match | null;
  policy: TicketGuildPolicy;
  fallbackChannelId: string;
  ticketService: TicketService;
  logger: Logger;
}): Promise<string | null> {
  const { client, ticket, linkedMatch, policy, fallbackChannelId, ticketService, logger } =
    params;
  if (!client.isReady()) return null;

  const parentChannelId = policy.ticketsChannelId ?? fallbackChannelId;
  try {
    const ch = await client.channels.fetch(parentChannelId);
    if (!ch || ch.type !== ChannelType.GuildText) return null;

    const textChannel = ch as TextChannel;
    const thread = await textChannel.threads.create({
      name: `ticket-${ticket.ticketCode.toLowerCase()}`,
      type: ChannelType.PrivateThread,
      invitable: false,
      autoArchiveDuration: 1440,
      reason: `AACL ticket ${ticket.ticketCode}`,
    });

    await Promise.allSettled([
      thread.members.add(ticket.openerDiscordId),
      ...(ticket.againstDiscordId
        ? [thread.members.add(ticket.againstDiscordId)]
        : []),
    ]);

    const staffPings = policy.moderatorRoleIds
      .map((id) => `<@&${id}>`)
      .join(' ');

    await thread.send({
      content: `<@${ticket.openerDiscordId}>${ticket.againstDiscordId ? ` <@${ticket.againstDiscordId}>` : ''}${staffPings ? ` ${staffPings}` : ''}`,
      embeds: [buildTicketSummaryEmbed({ ticket, linkedMatch })],
      components: buildTicketButtons(ticket.ticketCode, false),
    });

    await ticketService.attachTicketThread(ticket.id, thread.id);
    return thread.id;
  } catch (err) {
    logger.warn(
      { err, ticketCode: ticket.ticketCode, parentChannelId },
      'Failed to create private ticket thread',
    );
    return null;
  }
}

export async function handleTicketButtonInteraction(params: {
  interaction: ButtonInteraction;
  client: Client;
  ticketService: TicketService;
  logger: Logger;
}): Promise<boolean> {
  const { interaction, client, ticketService, logger } = params;
  const id = interaction.customId;

  const isTicketBtn =
    id.startsWith(TICKET_PROOF_BUTTON_PREFIX) ||
    id.startsWith(TICKET_CLAIM_BUTTON_PREFIX) ||
    id.startsWith(TICKET_CLOSE_BUTTON_PREFIX);

  if (!isTicketBtn) return false;
  if (!interaction.guildId) return true;

  const memberRoles = interaction.member?.roles;
  const roleIds = Array.isArray(memberRoles)
    ? memberRoles
    : memberRoles
      ? Array.from(memberRoles.cache.keys())
      : [];

  try {
    if (id.startsWith(TICKET_PROOF_BUTTON_PREFIX)) {
      const ticketCode = id.slice(TICKET_PROOF_BUTTON_PREFIX.length);
      const modal = new ModalBuilder()
        .setCustomId(`${TICKET_PROOF_MODAL_PREFIX}${ticketCode}`)
        .setTitle(`Submit Clip (${ticketCode})`);

      const urlInput = new TextInputBuilder()
        .setCustomId('video_url')
        .setLabel('Medal.tv or YouTube link')
        .setPlaceholder('https://medal.tv/... or https://youtu.be/...')
        .setStyle(TextInputStyle.Short)
        .setRequired(true);

      modal.addComponents(
        new ActionRowBuilder<TextInputBuilder>().addComponents(urlInput),
      );
      await interaction.showModal(modal);
      return true;
    }

    if (id.startsWith(TICKET_CLAIM_BUTTON_PREFIX)) {
      await interaction.deferReply();
      const ticketCode = id.slice(TICKET_CLAIM_BUTTON_PREFIX.length);
      await ticketService.claimTicket({
        guildId: interaction.guildId,
        ticketCode,
        actor: { discordId: interaction.user.id, roleIds },
      });
      await interaction.editReply({
        content: `<@${interaction.user.id}> claimed ticket \`${ticketCode}\``,
      });
      return true;
    }

    if (id.startsWith(TICKET_CLOSE_BUTTON_PREFIX)) {
      await interaction.deferUpdate();
      const ticketCode = id.slice(TICKET_CLOSE_BUTTON_PREFIX.length);
      const closed = await ticketService.closeTicket({
        guildId: interaction.guildId,
        ticketCode,
        actor: { discordId: interaction.user.id, roleIds },
        reason: 'Closed via ticket button after mod review',
      });
      await interaction.editReply({
        components: buildTicketButtons(ticketCode, true),
      });
      await interaction.followUp({
        content: `ticket \`${ticketCode}\` closed by <@${interaction.user.id}>`,
      });

      if (closed.threadId && client.isReady()) {
        const ch = await client.channels.fetch(closed.threadId).catch(() => null);
        if (ch && ch.isThread()) {
          const thread = ch as ThreadChannel;
          await thread.setLocked(true, 'AACL ticket closed').catch(() => undefined);
          await thread.setArchived(true, 'AACL ticket closed').catch(() => undefined);
        }
      }
      return true;
    }

    return true;
  } catch (err) {
    const msg =
      err instanceof DomainError
        ? err.message
        : 'something went wrong on that ticket action';
    if (!(err instanceof DomainError)) {
      logger.error({ err, id }, 'Unhandled ticket button error');
    }
    if (interaction.replied || interaction.deferred) {
      await interaction.followUp({ content: msg, flags: MessageFlags.Ephemeral });
    } else {
      await interaction.reply({ content: msg, flags: MessageFlags.Ephemeral });
    }
    return true;
  }
}

export async function handleTicketProofModalSubmit(params: {
  interaction: ModalSubmitInteraction;
  ticketService: TicketService;
  logger: Logger;
}): Promise<boolean> {
  const { interaction, ticketService, logger } = params;
  if (!interaction.customId.startsWith(TICKET_PROOF_MODAL_PREFIX)) {
    return false;
  }
  if (!interaction.guildId) return true;

  await interaction.deferReply();

  const ticketCode = interaction.customId.slice(TICKET_PROOF_MODAL_PREFIX.length);
  const videoUrl = interaction.fields.getTextInputValue('video_url');
  const memberRoles = interaction.member?.roles;
  const roleIds = Array.isArray(memberRoles)
    ? memberRoles
    : memberRoles
      ? Array.from(memberRoles.cache.keys())
      : [];

  try {
    const saved = await ticketService.submitTicketProof({
      guildId: interaction.guildId,
      ticketCode,
      submitterDiscordId: interaction.user.id,
      submitterRoleIds: roleIds,
      videoUrl,
    });

    await interaction.editReply({
      content: `clip logged for \`${saved.ticket.ticketCode}\` by <@${interaction.user.id}>: ${saved.videoUrl}`,
    });
  } catch (err) {
    const msg =
      err instanceof DomainError ? err.message : 'couldnt save that clip link';
    if (!(err instanceof DomainError)) {
      logger.error({ err, ticketCode }, 'Unhandled ticket proof modal error');
    }
    await interaction.deleteReply().catch(() => undefined);
    await interaction.followUp({ content: msg, flags: MessageFlags.Ephemeral });
  }

  return true;
}
