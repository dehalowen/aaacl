import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  EmbedBuilder,
  MessageFlags,
  ModalBuilder,
  OverwriteType,
  PermissionFlagsBits,
  StringSelectMenuBuilder,
  StringSelectMenuOptionBuilder,
  TextInputBuilder,
  TextInputStyle,
  type ButtonInteraction,
  type Client,
  type MessageActionRowComponentBuilder,
  type ModalSubmitInteraction,
  type StringSelectMenuInteraction,
  type TextChannel,
  type ThreadChannel,
} from 'discord.js';
import type { Match, Ticket, TicketCategory } from '@prisma/client';
import type { Logger } from 'pino';
import { DomainError } from '../../shared/errors.js';
import type { HybridCommandDefinition } from '../../bot/commands/types.js';
import type { TicketGuildPolicy, TicketService } from './ticket.service.js';

export const TICKET_PROOF_BUTTON_PREFIX = 'aacl:ticket:proof:';
export const TICKET_CLAIM_BUTTON_PREFIX = 'aacl:ticket:claim:';
export const TICKET_CLOSE_BUTTON_PREFIX = 'aacl:ticket:close:';
export const TICKET_CLOSE_CONFIRM_PREFIX = 'aal:ticket:closeconf:';
export const TICKET_REOPEN_BUTTON_PREFIX = 'aal:ticket:reopen:';
export const TICKET_DELETE_BUTTON_PREFIX = 'aal:ticket:del:';
export const TICKET_DELETE_CONFIRM_PREFIX = 'aal:ticket:delconf:';
export const TICKET_ACTION_CANCEL_PREFIX = 'aal:ticket:actcan:';
export const TICKET_PROOF_MODAL_PREFIX = 'aacl:ticket:proofmodal:';
export const TICKET_PANEL_SELECT_ID = 'sng:ticket:panel:category';
export const TICKET_PANEL_MODAL_PREFIX = 'sng:ticket:panel:modal:';
export const TICKET_PANEL_TARGET_INPUT_ID = 'reported_username';
export const TICKET_PANEL_SUMMARY_INPUT_ID = 'incident_summary';

export function buildTicketPostCloseButtons(
  ticketCode: string,
  allowReopen = true,
): ActionRowBuilder<MessageActionRowComponentBuilder>[] {
  const row = new ActionRowBuilder<MessageActionRowComponentBuilder>();
  if (allowReopen) {
    row.addComponents(
      new ButtonBuilder()
        .setCustomId(`${TICKET_REOPEN_BUTTON_PREFIX}${ticketCode}`)
        .setLabel('Reopen Ticket')
        .setEmoji('🔓')
        .setStyle(ButtonStyle.Secondary),
    );
  }
  row.addComponents(
    new ButtonBuilder()
      .setCustomId(`${TICKET_DELETE_BUTTON_PREFIX}${ticketCode}`)
      .setLabel('Delete Ticket')
      .setEmoji('🗑️')
      .setStyle(ButtonStyle.Danger),
  );
  return [row];
}

const SNG_COLOR_VIOLET = 0x7c3aed;

export interface TicketPanelCategoryDef {
  value: TicketCategory;
  label: string;
  description: string;
  emoji: string;
  founderOnly?: boolean;
}

export const TICKET_PANEL_CATEGORIES: readonly TicketPanelCategoryDef[] = [
  {
    value: 'MATCH_DISPUTE',
    label: 'Match Disputes',
    description: 'Report disputed scores, fake clips, dodging, or frozen ranked matches.',
    emoji: '⚔️',
  },
  {
    value: 'PLAYER_REPORT',
    label: 'Player Reports',
    description: 'Report a player for misconduct, cheating, alt-accounts, clan jumping, or toxicity.',
    emoji: '🚨',
  },
  {
    value: 'APPEAL',
    label: 'Appeals',
    description: 'Appeal a queue ban, ELO penalty, or competitive sanction.',
    emoji: '⚖️',
  },
  {
    value: 'STAFF_REPORT',
    label: 'Staff Reports',
    description: 'Report misconduct by a staff member (Founders / Management only).',
    emoji: '🛡️',
    founderOnly: true,
  },
];

function getCategoryMeta(category: TicketCategory): {
  label: string;
  emoji: string;
  founderOnly: boolean;
} {
  const found = TICKET_PANEL_CATEGORIES.find((c) => c.value === category);
  if (found) {
    return {
      label: found.label,
      emoji: found.emoji,
      founderOnly: Boolean(found.founderOnly),
    };
  }
  return {
    label: category.replaceAll('_', ' '),
    emoji: '🎫',
    founderOnly: false,
  };
}

export function buildTicketPanelPayload(): {
  embeds: EmbedBuilder[];
  components: ActionRowBuilder<MessageActionRowComponentBuilder>[];
} {
  const description = [
    'To open a support ticket, please select one of the categories from the menu below. Please read the description of each category before opening a ticket.',
    '',
    '• **⚔️ Match Disputes**',
    '> Report disputed scores, fake clips, dodging, or frozen ranked matches.',
    '',
    '• **🚨 Player Reports**',
    '> Report a player for misconduct, cheating, alt-accounts, clan jumping, or toxicity (in-game or Discord).',
    '',
    '• **⚖️ Appeals**',
    '> Appeal a queue ban, ELO penalty, or competitive sanction.',
    '',
    '• **🛡️ Staff Reports**',
    '> Report misconduct by a staff member (restricted to Founders / Management only).',
    '',
    '**Please ensure you do not misuse tickets. False reports or trolling in tickets may result in a ticket blacklist or queue ban.**',
  ].join('\n');

  const embed = new EmbedBuilder()
    .setTitle('🎫 Ability Arena League — Support Tickets')
    .setColor(SNG_COLOR_VIOLET)
    .setDescription(description)
    .setFooter({ text: 'Ability Arena League (AAL) • Private & Audited Ticket System' })
    .setTimestamp();

  const select = new StringSelectMenuBuilder()
    .setCustomId(TICKET_PANEL_SELECT_ID)
    .setPlaceholder('Select a category...')
    .addOptions(
      TICKET_PANEL_CATEGORIES.map((c) =>
        new StringSelectMenuOptionBuilder()
          .setValue(c.value)
          .setLabel(c.label)
          .setDescription(c.description.slice(0, 100))
          .setEmoji(c.emoji),
      ),
    );

  return {
    embeds: [embed],
    components: [
      new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(select),
    ],
  };
}

export function buildTicketSummaryEmbed(params: {
  ticket: Ticket;
  linkedMatch: Match | null;
  playerARoblox?: string | null;
  playerBRoblox?: string | null;
  reportedUsernameLabel?: string | null;
}): EmbedBuilder {
  const {
    ticket,
    linkedMatch,
    playerARoblox,
    playerBRoblox,
    reportedUsernameLabel,
  } = params;

  const meta = getCategoryMeta(ticket.category);
  const color =
    ticket.status === 'CLOSED' || ticket.status === 'RESOLVED'
      ? 0x64748b
      : ticket.status === 'CLAIMED'
        ? 0x3b82f6
        : meta.founderOnly
          ? 0xef4444
          : SNG_COLOR_VIOLET;

  const embed = new EmbedBuilder()
    .setTitle(`🎫 Ability Arena League Ticket • ${ticket.ticketCode}`)
    .setColor(color)
    .setDescription(ticket.description)
    .addFields(
      { name: 'Ticket Code', value: `\`${ticket.ticketCode}\``, inline: true },
      { name: 'Category', value: `${meta.emoji} ${meta.label}`, inline: true },
      { name: 'Status', value: `**${ticket.status}**`, inline: true },
      { name: 'Reporter', value: `<@${ticket.openerDiscordId}>`, inline: true },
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
    const matchLink = linkedMatch.threadId
      ? `\`${linkedMatch.matchCode}\` • <#${linkedMatch.threadId}>`
      : `\`${linkedMatch.matchCode}\``;

    embed.addFields(
      { name: 'Match', value: matchLink, inline: true },
      { name: 'Ability', value: linkedMatch.abilityName, inline: true },
      { name: 'Players', value: `${pALabel} vs ${pBLabel}`, inline: false },
    );
  } else if (reportedUsernameLabel) {
    embed.addFields({
      name: 'Reported User / Subject',
      value: reportedUsernameLabel,
      inline: true,
    });
  } else if (ticket.againstDiscordId) {
    embed.addFields({
      name: 'Reported User',
      value: `<@${ticket.againstDiscordId}>`,
      inline: true,
    });
  }

  if (ticket.claimedByDiscordId) {
    embed.addFields({
      name: 'Claimed By',
      value: `<@${ticket.claimedByDiscordId}>`,
      inline: true,
    });
  }

  if (
    (ticket.status === 'CLOSED' || ticket.status === 'RESOLVED') &&
    ticket.resolvedByDiscordId
  ) {
    embed.addFields({
      name: 'Closed By',
      value: `<@${ticket.resolvedByDiscordId}>`,
      inline: true,
    });
  }

  if (meta.founderOnly) {
    embed.setFooter({
      text: 'RESTRICTED • Founders / Management Only — Regular moderators are excluded.',
    });
  } else {
    embed.setFooter({
      text: 'Ability Arena League (AAL) • Attach Medal.tv or YouTube proof clips using the button below.',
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
        .setCustomId(`${TICKET_CLAIM_BUTTON_PREFIX}${ticketCode}`)
        .setLabel('Claim Ticket')
        .setEmoji('🙋')
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(disabled),
      new ButtonBuilder()
        .setCustomId(`${TICKET_PROOF_BUTTON_PREFIX}${ticketCode}`)
        .setLabel('Attach Proof / Clip')
        .setEmoji('🎬')
        .setStyle(ButtonStyle.Primary)
        .setDisabled(disabled),
      new ButtonBuilder()
        .setCustomId(`${TICKET_CLOSE_BUTTON_PREFIX}${ticketCode}`)
        .setLabel('Close Ticket')
        .setEmoji('🔒')
        .setStyle(ButtonStyle.Danger)
        .setDisabled(disabled),
    ),
  ];
}

async function resolveTicketsParentChannel(params: {
  client: Client;
  guildId: string;
  configuredChannelId: string | null;
  fallbackChannelId?: string | null;
  logger: Logger;
}): Promise<TextChannel | null> {
  const { client, guildId, configuredChannelId, fallbackChannelId, logger } = params;

  if (configuredChannelId) {
    const ch = await client.channels.fetch(configuredChannelId).catch(() => null);
    if (ch && ch.type === ChannelType.GuildText) {
      return ch as TextChannel;
    }
    logger.warn(
      { guildId, configuredChannelId },
      'Configured ticketsChannelId was not found or is not a GuildText channel; searching fallback #tickets channel',
    );
  }

  // Fallback: look for a text channel named "tickets" or containing "tickets"
  const guild = await client.guilds.fetch(guildId).catch(() => null);
  if (guild) {
    const channels = await guild.channels.fetch().catch(() => null);
    if (channels) {
      const exact = channels.find(
        (c): c is TextChannel =>
          Boolean(c) &&
          c!.type === ChannelType.GuildText &&
          c!.name.toLowerCase() === 'tickets',
      );
      if (exact) return exact;

      const partial = channels.find(
        (c): c is TextChannel =>
          Boolean(c) &&
          c!.type === ChannelType.GuildText &&
          c!.name.toLowerCase().includes('tickets'),
      );
      if (partial) return partial;
    }
  }

  if (fallbackChannelId) {
    const fb = await client.channels.fetch(fallbackChannelId).catch(() => null);
    if (fb && fb.type === ChannelType.GuildText) {
      return fb as TextChannel;
    }
  }

  logger.warn(
    { guildId },
    'No #tickets channel configured or found. Run /guild-config or create a #tickets channel.',
  );
  return null;
}

export async function provisionPrivateTicketThread(params: {
  client: Client;
  ticket: Ticket;
  linkedMatch: Match | null;
  policy: TicketGuildPolicy;
  fallbackChannelId?: string | null;
  ticketService: TicketService;
  logger: Logger;
  reportedUsernameLabel?: string | null;
}): Promise<string | null> {
  const {
    client,
    ticket,
    linkedMatch,
    policy,
    fallbackChannelId,
    ticketService,
    logger,
    reportedUsernameLabel,
  } = params;
  if (!client.isReady()) return null;

  const meta = getCategoryMeta(ticket.category);
  const founderOnly = meta.founderOnly;
  const threadName = `ticket-${ticket.ticketCode.toLowerCase()}`;

  const pingParts: string[] = [`<@${ticket.openerDiscordId}>`];
  if (ticket.againstDiscordId && ticket.againstDiscordId !== ticket.openerDiscordId) {
    pingParts.push(`<@${ticket.againstDiscordId}>`);
  }
  if (founderOnly) {
    for (const fid of policy.rbacPolicy.founderIds) {
      if (fid && !pingParts.includes(`<@${fid}>`)) {
        pingParts.push(`<@${fid}>`);
      }
    }
  } else {
    for (const rid of policy.moderatorRoleIds) {
      pingParts.push(`<@&${rid}>`);
    }
  }

  const embed = buildTicketSummaryEmbed({
    ticket,
    linkedMatch,
    reportedUsernameLabel,
  });
  const components = buildTicketButtons(ticket.ticketCode, false);

  const parentChannel = await resolveTicketsParentChannel({
    client,
    guildId: ticket.guildId,
    configuredChannelId: policy.ticketsChannelId,
    fallbackChannelId,
    logger,
  });

  // Primary: PrivateThread inside #tickets
  if (parentChannel) {
    try {
      const thread = await parentChannel.threads.create({
        name: threadName,
        type: ChannelType.PrivateThread,
        invitable: false,
        autoArchiveDuration: 1440,
        reason: `AAL ticket ${ticket.ticketCode}${founderOnly ? ' (Founder-only)' : ''}`,
      });

      const memberIdsToAdd = new Set<string>([ticket.openerDiscordId]);
      if (ticket.againstDiscordId && !founderOnly) {
        memberIdsToAdd.add(ticket.againstDiscordId);
      }
      if (founderOnly) {
        for (const fid of policy.rbacPolicy.founderIds) {
          if (fid) memberIdsToAdd.add(fid);
        }
      }

      await Promise.allSettled(
        Array.from(memberIdsToAdd).map((uid) => thread.members.add(uid)),
      );

      await thread.send({
        content: pingParts.join(' '),
        embeds: [embed],
        components,
      });

      await ticketService.attachTicketThread(ticket.id, thread.id);
      return thread.id;
    } catch (err) {
      logger.warn(
        { err, ticketCode: ticket.ticketCode, parentChannelId: parentChannel.id },
        'Failed to create private ticket thread; attempting private text channel fallback',
      );
    }
  }

  // Fallback: Private GuildText channel under the same category (or top-level)
  try {
    const guild = await client.guilds.fetch(ticket.guildId);
    const botId = client.user?.id;
    const overwrites: Array<{
      id: string;
      type: OverwriteType;
      allow?: bigint[];
      deny?: bigint[];
    }> = [
      {
        id: guild.roles.everyone.id,
        type: OverwriteType.Role,
        deny: [PermissionFlagsBits.ViewChannel],
      },
      {
        id: ticket.openerDiscordId,
        type: OverwriteType.Member,
        allow: [
          PermissionFlagsBits.ViewChannel,
          PermissionFlagsBits.SendMessages,
          PermissionFlagsBits.ReadMessageHistory,
          PermissionFlagsBits.AttachFiles,
        ],
      },
    ];

    if (botId) {
      overwrites.push({
        id: botId,
        type: OverwriteType.Member,
        allow: [
          PermissionFlagsBits.ViewChannel,
          PermissionFlagsBits.SendMessages,
          PermissionFlagsBits.ManageChannels,
          PermissionFlagsBits.ManageMessages,
          PermissionFlagsBits.ReadMessageHistory,
        ],
      });
    }

    if (ticket.againstDiscordId && !founderOnly) {
      overwrites.push({
        id: ticket.againstDiscordId,
        type: OverwriteType.Member,
        allow: [
          PermissionFlagsBits.ViewChannel,
          PermissionFlagsBits.SendMessages,
          PermissionFlagsBits.ReadMessageHistory,
          PermissionFlagsBits.AttachFiles,
        ],
      });
    }

    if (founderOnly) {
      for (const fid of policy.rbacPolicy.founderIds) {
        if (!fid) continue;
        overwrites.push({
          id: fid,
          type: OverwriteType.Member,
          allow: [
            PermissionFlagsBits.ViewChannel,
            PermissionFlagsBits.SendMessages,
            PermissionFlagsBits.ReadMessageHistory,
          ],
        });
      }
    } else {
      for (const rid of policy.moderatorRoleIds) {
        overwrites.push({
          id: rid,
          type: OverwriteType.Role,
          allow: [
            PermissionFlagsBits.ViewChannel,
            PermissionFlagsBits.SendMessages,
            PermissionFlagsBits.ReadMessageHistory,
          ],
        });
      }
    }

    const privateChannel = await guild.channels.create({
      name: threadName,
      type: ChannelType.GuildText,
      parent: parentChannel?.parentId ?? undefined,
      permissionOverwrites: overwrites,
      reason: `AAL ticket ${ticket.ticketCode} (private channel fallback)`,
    });

    await privateChannel.send({
      content: pingParts.join(' '),
      embeds: [embed],
      components,
    });

    await ticketService.attachTicketThread(ticket.id, privateChannel.id);
    return privateChannel.id;
  } catch (err) {
    logger.error(
      { err, ticketCode: ticket.ticketCode, guildId: ticket.guildId },
      'Failed to create fallback private ticket text channel',
    );
    return null;
  }
}

export function createTicketPanelCommand(deps: {
  getClient: () => Client | null;
  logger: Logger;
}): HybridCommandDefinition {
  return {
    name: 'ticket-panel',
    description: 'post the Ability Arena League categorized support ticket panel',
    accessLevel: 'MODERATOR',
    sensitiveStaffOnly: true,
    options: [
      {
        name: 'channel',
        description: 'optional channel to post the ticket panel in (defaults to current)',
        type: 'channel',
        required: false,
      },
      {
        name: 'pin',
        description: 'pin the ticket panel message (default false)',
        type: 'boolean',
        required: false,
      },
    ],
    async execute(ctx) {
      const client = deps.getClient();
      if (!client || !client.isReady()) {
        await ctx.reply({
          content: 'Discord client is not ready yet.',
          ephemeral: true,
        });
        return;
      }

      const targetChannelId =
        typeof ctx.args.channel === 'string' && ctx.args.channel.trim().length > 0
          ? ctx.args.channel.trim()
          : ctx.channelId;
      const shouldPin = ctx.args.pin === true;

      const ch = await client.channels.fetch(targetChannelId).catch(() => null);
      if (!ch || !ch.isTextBased() || !('send' in ch)) {
        await ctx.reply({
          content: 'Please choose a valid text channel for the ticket panel.',
          ephemeral: true,
        });
        return;
      }

      const payload = buildTicketPanelPayload();
      const sent = await (ch as TextChannel).send(payload);
      if (shouldPin && 'pin' in sent) {
        await sent.pin().catch((err) => {
          deps.logger.warn({ err, targetChannelId }, 'Failed to pin ticket panel message');
        });
      }

      await ctx.reply({
        content: `✅ Ticket panel posted in <#${targetChannelId}>${shouldPin ? ' and pinned' : ''}.`,
        ephemeral: true,
      });
    },
  };
}

export async function handleTicketPanelSelectInteraction(params: {
  interaction: StringSelectMenuInteraction;
}): Promise<boolean> {
  const { interaction } = params;
  if (interaction.customId !== TICKET_PANEL_SELECT_ID) return false;
  if (!interaction.guildId) return true;

  const selectedRaw = interaction.values[0] ?? 'OTHER';
  const def =
    TICKET_PANEL_CATEGORIES.find((c) => c.value === selectedRaw) ??
    TICKET_PANEL_CATEGORIES[TICKET_PANEL_CATEGORIES.length - 1]!;

  // Do NOT defer before showModal!
  const modal = new ModalBuilder()
    .setCustomId(`${TICKET_PANEL_MODAL_PREFIX}${def.value}`)
    .setTitle(`${def.emoji} ${def.label}`.slice(0, 45));

  const targetInput = new TextInputBuilder()
    .setCustomId(TICKET_PANEL_TARGET_INPUT_ID)
    .setLabel('Username of the person you are reporting')
    .setPlaceholder('Roblox or Discord username (write N/A if general support)')
    .setStyle(TextInputStyle.Short)
    .setRequired(true)
    .setMaxLength(120);

  const summaryInput = new TextInputBuilder()
    .setCustomId(TICKET_PANEL_SUMMARY_INPUT_ID)
    .setLabel('Briefly summarize what happened')
    .setPlaceholder(
      'Explain what happened clearly. Include Match ID or Medal/YouTube clip link if available...',
    )
    .setStyle(TextInputStyle.Paragraph)
    .setRequired(true)
    .setMinLength(5)
    .setMaxLength(1500);

  modal.addComponents(
    new ActionRowBuilder<TextInputBuilder>().addComponents(targetInput),
    new ActionRowBuilder<TextInputBuilder>().addComponents(summaryInput),
  );

  await interaction.showModal(modal);
  return true;
}

export async function handleTicketPanelModalSubmit(params: {
  interaction: ModalSubmitInteraction;
  client: Client;
  ticketService: TicketService;
  loadGuildPolicy: (guildId: string) => Promise<TicketGuildPolicy>;
  logger: Logger;
}): Promise<boolean> {
  const { interaction, client, ticketService, loadGuildPolicy, logger } = params;
  if (!interaction.customId.startsWith(TICKET_PANEL_MODAL_PREFIX)) return false;
  if (!interaction.guildId) return true;

  await interaction.deferReply({ flags: MessageFlags.Ephemeral });

  const categoryRaw = interaction.customId.slice(TICKET_PANEL_MODAL_PREFIX.length);
  const validCat = TICKET_PANEL_CATEGORIES.find((c) => c.value === categoryRaw);
  const category: TicketCategory = validCat ? validCat.value : 'OTHER';

  const reportedUsername = interaction.fields
    .getTextInputValue(TICKET_PANEL_TARGET_INPUT_ID)
    .trim();
  const summary = interaction.fields
    .getTextInputValue(TICKET_PANEL_SUMMARY_INPUT_ID)
    .trim();

  const memberRoles = interaction.member?.roles;
  const roleIds = Array.isArray(memberRoles)
    ? memberRoles
    : memberRoles
      ? Array.from(memberRoles.cache.keys())
      : [];

  const fullDescription = `**Reported User / Subject:** ${reportedUsername}\n\n**Summary:**\n${summary}`;

  try {
    const created = await ticketService.createTicket({
      guildId: interaction.guildId,
      openerDiscordId: interaction.user.id,
      openerRoleIds: roleIds,
      category,
      description: fullDescription,
    });

    const policy = await loadGuildPolicy(interaction.guildId);
    const threadId = await provisionPrivateTicketThread({
      client,
      ticket: created.ticket,
      linkedMatch: created.linkedMatch,
      policy,
      fallbackChannelId: interaction.channelId,
      ticketService,
      logger,
      reportedUsernameLabel: reportedUsername,
    });

    await interaction.editReply({
      content: threadId
        ? `✅ Ticket \`${created.ticket.ticketCode}\` opened → <#${threadId}>`
        : `⚠️ Ticket \`${created.ticket.ticketCode}\` was created, but the bot could not create a private thread/channel in \`#tickets\`. Please ask staff to check bot permissions (\`Create Private Threads\`, \`Manage Channels\`, \`Send Messages\`).`,
    });
  } catch (err) {
    const msg =
      err instanceof DomainError
        ? err.message
        : 'Could not open your ticket right now. Please try again shortly.';
    if (!(err instanceof DomainError)) {
      logger.error({ err, category }, 'Unhandled ticket panel modal submit error');
    }
    await interaction.editReply({ content: msg });
  }

  return true;
}

export async function handleTicketButtonInteraction(params: {
  interaction: ButtonInteraction;
  client: Client;
  ticketService: TicketService;
  logger: Logger;
  onTicketClosed?: (
    closed: Ticket,
    closerDiscordId: string,
  ) => Promise<{ posted: boolean; messageId: string | null; channelId: string | null } | void>;
  onTicketReopened?: (reopened: Ticket) => void;
  onTicketDeleted?: (ticket: Ticket) => void;
  onDisputeCloseRequested?: (params: {
    interaction: ButtonInteraction;
    ticket: Ticket;
    match: Match;
  }) => Promise<void>;
  getTicketLogsChannelId?: (guildId: string) => Promise<string | null>;
  isStaffMember?: (guildId: string, discordId: string, roleIds: readonly string[]) => Promise<boolean>;
}): Promise<boolean> {
  const {
    interaction,
    client,
    ticketService,
    logger,
    onTicketClosed,
    onTicketReopened,
    onTicketDeleted,
    onDisputeCloseRequested,
    getTicketLogsChannelId,
    isStaffMember,
  } = params;
  const id = interaction.customId;

  const isTicketBtn =
    id.startsWith(TICKET_PROOF_BUTTON_PREFIX) ||
    id.startsWith(TICKET_CLAIM_BUTTON_PREFIX) ||
    id.startsWith(TICKET_CLOSE_BUTTON_PREFIX) ||
    id.startsWith(TICKET_CLOSE_CONFIRM_PREFIX) ||
    id.startsWith(TICKET_REOPEN_BUTTON_PREFIX) ||
    id.startsWith(TICKET_DELETE_BUTTON_PREFIX) ||
    id.startsWith(TICKET_DELETE_CONFIRM_PREFIX) ||
    id.startsWith(TICKET_ACTION_CANCEL_PREFIX);

  if (!isTicketBtn) return false;
  if (!interaction.guildId) return true;

  const memberRoles = interaction.member?.roles;
  const roleIds = Array.isArray(memberRoles)
    ? memberRoles
    : memberRoles
      ? Array.from(memberRoles.cache.keys())
      : [];

  try {
    if (id.startsWith(TICKET_ACTION_CANCEL_PREFIX)) {
      await interaction.deferUpdate();
      await interaction.editReply({ content: 'Action cancelled.', components: [] });
      return true;
    }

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
        content: `🙋 <@${interaction.user.id}> claimed ticket \`${ticketCode}\``,
      });
      return true;
    }

    if (id.startsWith(TICKET_CLOSE_BUTTON_PREFIX)) {
      const ticketCode = id.slice(TICKET_CLOSE_BUTTON_PREFIX.length);
      const ticket = await ticketService.findTicketByCode(
        interaction.guildId,
        ticketCode,
      );
      if (!ticket) {
        await interaction.reply({
          content: `Could not find ticket \`${ticketCode}\`.`,
          flags: MessageFlags.Ephemeral,
        });
        return true;
      }
      if (ticket.status === 'CLOSED' || ticket.status === 'RESOLVED') {
        await interaction.reply({
          content: `Ticket \`${ticketCode}\` is already closed.`,
          flags: MessageFlags.Ephemeral,
        });
        return true;
      }

      // Unified Match Dispute Close -> launch /ticket1v1close flow instead of closing blindly!
      if (ticket.matchId && onDisputeCloseRequested) {
        const linkedMatch = await ticketService.findLinkedMatchById(ticket.matchId);
        if (
          linkedMatch &&
          ['OPEN', 'IN_PROGRESS', 'PENDING_CONFIRMATION', 'DISPUTED', 'UNDER_REVIEW'].includes(
            linkedMatch.status,
          )
        ) {
          await onDisputeCloseRequested({
            interaction,
            ticket,
            match: linkedMatch,
          });
          return true;
        }
      }

      const exp = Date.now() + 10_000;
      const row = new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(
        new ButtonBuilder()
          .setCustomId(`${TICKET_CLOSE_CONFIRM_PREFIX}${ticketCode}:${exp}:${interaction.message.id}`)
          .setLabel('Confirm Close')
          .setStyle(ButtonStyle.Danger),
        new ButtonBuilder()
          .setCustomId(`${TICKET_ACTION_CANCEL_PREFIX}${ticketCode}`)
          .setLabel('Cancel')
          .setStyle(ButtonStyle.Secondary),
      );

      await interaction.reply({
        content: `Are you sure? This will close ticket \`${ticketCode}\` and archive the transcript. Confirm within **10 seconds**.`,
        components: [row],
        flags: MessageFlags.Ephemeral,
      });

      const t = setTimeout(() => {
        void interaction
          .deleteReply()
          .catch(() =>
            interaction
              .editReply({
                content: 'Confirmation expired. Click Close Ticket again.',
                components: [],
              })
              .catch(() => undefined),
          );
      }, 10_000);
      t.unref?.();
      return true;
    }

    if (id.startsWith(TICKET_CLOSE_CONFIRM_PREFIX)) {
      await interaction.deferUpdate();
      const parts = id.slice(TICKET_CLOSE_CONFIRM_PREFIX.length).split(':');
      const ticketCode = parts[0] ?? '';
      const expMs = Number(parts[1] ?? 0);
      const origMsgId = parts[2] ?? '';
      if (!ticketCode || !Number.isFinite(expMs) || Date.now() > expMs) {
        await interaction.editReply({
          content: 'Confirmation expired. Click Close Ticket again.',
          components: [],
        });
        return true;
      }

      const closed = await ticketService.closeTicket({
        guildId: interaction.guildId,
        ticketCode,
        actor: { discordId: interaction.user.id, roleIds },
        reason: 'Closed via ticket button after mod review',
      });

      const linkedMatch = closed.matchId
        ? await ticketService.findLinkedMatchById(closed.matchId)
        : null;

      // Update original ticket control embed to Status: CLOSED & disable ALL original buttons
      if (closed.threadId && origMsgId && client.isReady()) {
        const ch = await client.channels.fetch(closed.threadId).catch(() => null);
        if (ch && ch.isTextBased() && 'messages' in ch) {
          const origMsg = await ch.messages.fetch(origMsgId).catch(() => null);
          if (origMsg) {
            await origMsg
              .edit({
                embeds: [buildTicketSummaryEmbed({ ticket: closed, linkedMatch })],
                components: buildTicketButtons(ticketCode, true),
              })
              .catch(() => undefined);
          }
        }
      }

      // Generate & post HTML transcript to #ticket-logs
      let transcriptOk = closed.transcriptPosted;
      if (onTicketClosed) {
        const res = await onTicketClosed(closed, interaction.user.id).catch((err) => {
          logger.warn({ err, ticketCode }, 'Failed to post ticket transcript on close');
          return undefined;
        });
        if (res && res.posted) {
          transcriptOk = true;
          await ticketService.markTranscriptPosted(closed.id, res.messageId);
        }
      }

      // Lock thread (do NOT delete yet) & post Staff Post-Close Controls
      if (closed.threadId && client.isReady()) {
        const ch = await client.channels.fetch(closed.threadId).catch(() => null);
        if (ch && ch.isTextBased() && 'send' in ch) {
          const allowReopen = !closed.matchId;
          await (ch as TextChannel)
            .send({
              content: `🔒 Ticket \`${ticketCode}\` closed by <@${interaction.user.id}>.${transcriptOk ? ' Transcript archived in `#ticket-logs`.' : ' ⚠️ Transcript could not be posted — check `#ticket-logs` config.'}\n**Staff Post-Close Controls:**`,
              components: buildTicketPostCloseButtons(ticketCode, allowReopen),
            })
            .catch(() => undefined);
        }
        if (ch && ch.isThread()) {
          await (ch as ThreadChannel)
            .setLocked(true, 'AAL ticket closed')
            .catch(() => undefined);
        } else if (ch && ch.type === ChannelType.GuildText) {
          const textCh = ch as TextChannel;
          await textCh.permissionOverwrites
            .edit(closed.openerDiscordId, { SendMessages: false })
            .catch(() => undefined);
          if (closed.againstDiscordId) {
            await textCh.permissionOverwrites
              .edit(closed.againstDiscordId, { SendMessages: false })
              .catch(() => undefined);
          }
        }
      }

      await interaction.editReply({
        content: `🔒 Ticket \`${ticketCode}\` closed.`,
        components: [],
      });
      return true;
    }

    if (id.startsWith(TICKET_REOPEN_BUTTON_PREFIX)) {
      await interaction.deferUpdate();
      const ticketCode = id.slice(TICKET_REOPEN_BUTTON_PREFIX.length);
      const reopened = await ticketService.reopenTicket({
        guildId: interaction.guildId,
        ticketCode,
        actor: { discordId: interaction.user.id, roleIds },
      });
      if (onTicketReopened) {
        onTicketReopened(reopened);
      }

      if (reopened.threadId && client.isReady()) {
        const ch = await client.channels.fetch(reopened.threadId).catch(() => null);
        if (ch && ch.isThread()) {
          await (ch as ThreadChannel).setArchived(false, 'AAL ticket reopened').catch(() => undefined);
          await (ch as ThreadChannel).setLocked(false, 'AAL ticket reopened').catch(() => undefined);
        } else if (ch && ch.type === ChannelType.GuildText) {
          await (ch as TextChannel).permissionOverwrites
            .edit(reopened.openerDiscordId, { SendMessages: true })
            .catch(() => undefined);
        }
        if (ch && ch.isTextBased() && 'send' in ch) {
          await (ch as TextChannel)
            .send({
              content: `🔓 Ticket \`${ticketCode}\` reopened by <@${interaction.user.id}>.`,
              embeds: [buildTicketSummaryEmbed({ ticket: reopened, linkedMatch: null })],
              components: buildTicketButtons(ticketCode, false),
            })
            .catch(() => undefined);
        }
      }

      await interaction.editReply({ components: [] }).catch(() => undefined);
      return true;
    }

    if (id.startsWith(TICKET_DELETE_BUTTON_PREFIX)) {
      if (isStaffMember) {
        const ok = await isStaffMember(interaction.guildId, interaction.user.id, roleIds);
        if (!ok) {
          await interaction.reply({
            content: 'Only Moderators or Founders can delete tickets.',
            flags: MessageFlags.Ephemeral,
          });
          return true;
        }
      }

      const ticketCode = id.slice(TICKET_DELETE_BUTTON_PREFIX.length);
      const ticket = await ticketService.findTicketByCode(
        interaction.guildId,
        ticketCode,
      );
      if (!ticket) {
        await interaction.reply({
          content: `Could not find ticket \`${ticketCode}\`.`,
          flags: MessageFlags.Ephemeral,
        });
        return true;
      }

      let logsChId = getTicketLogsChannelId
        ? await getTicketLogsChannelId(interaction.guildId)
        : null;
      let posted = ticket.transcriptPosted;
      let msgId = ticket.transcriptMessageId;

      if (!posted && onTicketClosed) {
        const attempt = await onTicketClosed(ticket, interaction.user.id).catch(
          () => undefined,
        );
        if (attempt && attempt.posted) {
          posted = true;
          msgId = attempt.messageId;
          logsChId = attempt.channelId ?? logsChId;
          await ticketService.markTranscriptPosted(ticket.id, msgId);
        }
      }

      if (!posted) {
        await interaction.reply({
          content:
            'Cannot delete ticket: `#ticket-logs` channel is not configured or transcript upload failed. Configure `ticketLogsChannelId` via `/guild-config` first.',
          flags: MessageFlags.Ephemeral,
        });
        return true;
      }

      const exp = Date.now() + 10_000;
      const row = new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(
        new ButtonBuilder()
          .setCustomId(`${TICKET_DELETE_CONFIRM_PREFIX}${ticketCode}:${exp}`)
          .setLabel('Yes, Delete Permanently')
          .setStyle(ButtonStyle.Danger),
        new ButtonBuilder()
          .setCustomId(`${TICKET_ACTION_CANCEL_PREFIX}${ticketCode}`)
          .setLabel('Cancel')
          .setStyle(ButtonStyle.Secondary),
      );

      await interaction.reply({
        content: `Are you sure? Ticket \`${ticketCode}\` will be permanently deleted. Transcript is saved in ${logsChId ? `<#${logsChId}>` : '`#ticket-logs`'}. Confirm within **10 seconds**.`,
        components: [row],
        flags: MessageFlags.Ephemeral,
      });

      const t = setTimeout(() => {
        void interaction
          .deleteReply()
          .catch(() =>
            interaction
              .editReply({
                content: 'Confirmation expired. Click Delete Ticket again.',
                components: [],
              })
              .catch(() => undefined),
          );
      }, 10_000);
      t.unref?.();
      return true;
    }

    if (id.startsWith(TICKET_DELETE_CONFIRM_PREFIX)) {
      await interaction.deferUpdate();
      const parts = id.slice(TICKET_DELETE_CONFIRM_PREFIX.length).split(':');
      const ticketCode = parts[0] ?? '';
      const expMs = Number(parts[1] ?? 0);
      if (!ticketCode || !Number.isFinite(expMs) || Date.now() > expMs) {
        await interaction.editReply({
          content: 'Confirmation expired. Click Delete Ticket again.',
          components: [],
        });
        return true;
      }

      const ticket = await ticketService.findTicketByCode(
        interaction.guildId,
        ticketCode,
      );
      if (!ticket) {
        await interaction.editReply({
          content: `Ticket \`${ticketCode}\` was already deleted.`,
          components: [],
        });
        return true;
      }

      await ticketService.recordTicketDeletedAudit({
        guildId: interaction.guildId,
        ticket,
        actor: { discordId: interaction.user.id, roleIds },
        transcriptMessageId: ticket.transcriptMessageId,
      });

      if (onTicketDeleted) {
        onTicketDeleted(ticket);
      }

      if (ticket.threadId && client.isReady()) {
        const ch = await client.channels.fetch(ticket.threadId).catch(() => null);
        if (ch && 'delete' in ch && typeof ch.delete === 'function') {
          await ch.delete(`AAL ticket ${ticketCode} deleted by ${interaction.user.id}`).catch(() => undefined);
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
      content: `🎬 clip logged for \`${saved.ticket.ticketCode}\` by <@${interaction.user.id}>: ${saved.videoUrl}`,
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
