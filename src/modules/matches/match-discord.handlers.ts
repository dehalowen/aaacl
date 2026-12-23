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
import {
  MATCH_CLIP_MODAL_OPEN_PREFIX,
  MATCH_CLIP_MODAL_SUBMIT_PREFIX,
  MATCH_CLIP_REJECT_ABORT_PREFIX,
  MATCH_CLIP_REJECT_CONFIRM_PREFIX,
  MATCH_CLIP_REJECT_PREFIX,
  MATCH_CLIP_URL_INPUT_ID,
  MATCH_CLIP_VERIFY_PREFIX,
  MATCH_CONFIRM_BUTTON_PREFIX,
  MATCH_DC_BUTTON_PREFIX,
  MATCH_DC_MODAL_SUBMIT_PREFIX,
  MATCH_DC_ROUND_INPUT_ID,
  MATCH_DC_VIDEO_URL_INPUT_ID,
  MATCH_JOIN_BUTTON_PREFIX,
  MATCH_LEAVE_BUTTON_PREFIX,
  MATCH_LEAVE_CONFIRM_PREFIX,
  MATCH_MOD_CANCEL_ABORT_PREFIX,
  MATCH_MOD_CANCEL_CONFIRM_PREFIX,
  MATCH_MOD_CLOSE_PREFIX,
  MATCH_MUTUAL_CANCEL_BUTTON_PREFIX,
  MATCH_REPORT_BUTTON_PREFIX,
  MATCH_ROUND_CANCEL_PREFIX,
  MATCH_ROUND_CONFIRM_PREFIX,
  MATCH_ROUND_DRAW_PREFIX,
  MATCH_ROUND_WIN_A_PREFIX,
  MATCH_ROUND_WIN_B_PREFIX,
  MATCH_THREAD_DELETE_CANCEL_PREFIX,
  MATCH_THREAD_DELETE_CONFIRM_PREFIX,
  MATCH_THREAD_DELETE_PREFIX,
  buildClipArchiveButtons,
  buildClipArchiveEmbed,
  buildMatchBriefingEmbed,
  buildMatchDeleteThreadRow,
  buildMatchResultButtons,
  buildMatchResultEmbed,
  buildMatchThreadButtons,
  buildRoundTrackerButtons,
  buildRoundTrackerEmbed,
  buildSearchRequestButtons,
  buildSearchRequestEmbed,
} from './match-embeds.js';
import type {
  MatchGuildPolicy,
  MatchJoinedResult,
  MatchmakingService,
} from './matchmaking.service.js';

const roundAttributionCache = new Map<string, Partial<Record<1 | 2 | 3, string>>>();

/**
 * Builds deduplicated match thread mention string, skipping deleted role IDs
 * (`@bilinmeyen rol`) and bot-managed roles (`@AAL Bot`).
 */
export function buildSafeThreadMentions(params: {
  playerADiscordId: string;
  playerBDiscordId?: string | null;
  moderatorRoleIds: readonly string[];
  rolesCache?: ReadonlyMap<string, { id: string; managed?: boolean }> | null;
}): string {
  const mentions = new Set<string>();
  mentions.add(`<@${params.playerADiscordId}>`);
  if (params.playerBDiscordId) {
    mentions.add(`<@${params.playerBDiscordId}>`);
  }
  if (params.rolesCache) {
    for (const roleId of params.moderatorRoleIds) {
      const role = params.rolesCache.get(roleId);
      if (!role || role.managed) continue;
      mentions.add(`<@&${roleId}>`);
    }
  }
  return Array.from(mentions).join(' ');
}

export async function provisionPrivateMatchThread(params: {
  client: Client;
  joined: MatchJoinedResult;
  policy: MatchGuildPolicy;
  fallbackChannelId: string;
  matchmakingService: MatchmakingService;
  logger: Logger;
}): Promise<string | null> {
  const { client, joined, policy, fallbackChannelId, matchmakingService, logger } =
    params;

  if (!client.isReady()) return null;

  const parentChannelId = policy.searchChannelId ?? fallbackChannelId;
  try {
    const channel = await client.channels.fetch(parentChannelId);
    if (!channel || channel.type !== ChannelType.GuildText) {
      return null;
    }

    const textChannel = channel as TextChannel;
    const thread = await textChannel.threads.create({
      name: `1v1-${joined.match.matchCode}`,
      type: ChannelType.PrivateThread,
      invitable: false,
      autoArchiveDuration: 1440,
      reason: `AACL 1v1 match ${joined.match.matchCode}`,
    });

    await Promise.allSettled([
      thread.members.add(joined.match.playerADiscordId),
      ...(joined.match.playerBDiscordId
        ? [thread.members.add(joined.match.playerBDiscordId)]
        : []),
    ]);

    const mentionLine = buildSafeThreadMentions({
      playerADiscordId: joined.match.playerADiscordId,
      playerBDiscordId: joined.match.playerBDiscordId,
      moderatorRoleIds: policy.moderatorRoleIds,
      rolesCache: textChannel.guild?.roles?.cache ?? null,
    });

    await thread.send({
      content: mentionLine,
      embeds: [
        buildMatchBriefingEmbed({
          match: joined.match,
          playerA: joined.playerA,
          playerB: joined.playerB,
          stakes: joined.stakes,
        }),
      ],
      components: buildMatchThreadButtons(joined.match.matchCode, false),
    });

    await matchmakingService.attachThreadId(joined.match.id, thread.id);

    // Post Live Round-by-Round Tracker right inside the match thread
    const playerALabel = joined.playerA.profile.robloxUsername ?? 'Player 1';
    const playerBLabel = joined.playerB.profile.robloxUsername ?? 'Player 2';
    const trackerMsg = await thread.send({
      embeds: [
        buildRoundTrackerEmbed({
          match: joined.match,
          playerALabel,
          playerBLabel,
        }),
      ],
      components: buildRoundTrackerButtons({
        match: joined.match,
        playerALabel,
        playerBLabel,
      }),
    });
    await matchmakingService.attachRoundTrackerMessage(
      joined.match.id,
      trackerMsg.id,
    );

    return thread.id;
  } catch (err) {
    logger.warn(
      { err, matchCode: joined.match.matchCode, parentChannelId },
      'Failed to create private match thread',
    );
    return null;
  }
}

export async function archiveMatchThreadSafe(
  client: Client,
  threadId: string,
  logger: Logger,
): Promise<void> {
  if (!client.isReady()) return;
  try {
    const ch = await client.channels.fetch(threadId);
    if (ch && ch.isThread()) {
      const thread = ch as ThreadChannel;
      if (!thread.locked) {
        await thread.setLocked(true, 'AACL match finished');
      }
      if (!thread.archived) {
        await thread.setArchived(true, 'AACL match finished');
      }
    }
  } catch (err) {
    logger.warn({ err, threadId }, 'Failed to archive/lock match thread');
  }
}

export async function disableRoundTrackerMessageSafe(params: {
  client: Client;
  threadId: string | null;
  roundTrackerMessageId: string | null;
  statusNote: string;
  embedTitle?: string;
  embedColor?: number;
}): Promise<void> {
  if (!params.client.isReady() || !params.threadId || !params.roundTrackerMessageId) {
    return;
  }
  try {
    const ch = await params.client.channels.fetch(params.threadId).catch(() => null);
    if (!ch || !ch.isTextBased() || !('messages' in ch)) return;
    const msg = await ch.messages
      .fetch(params.roundTrackerMessageId)
      .catch(() => null);
    if (!msg) return;
    const updatedEmbed = new EmbedBuilder()
      .setTitle(params.embedTitle ?? '1v1 match tracker (closed)')
      .setColor(params.embedColor ?? 0x64748b)
      .setDescription(params.statusNote)
      .setTimestamp();
    await msg
      .edit({ content: params.statusNote, embeds: [updatedEmbed], components: [] })
      .catch(() => undefined);
  } catch {
    // non-fatal UI cleanup
  }
}

async function resolveClipsChannel(
  client: Client,
  guildId: string,
  configuredChannelId?: string | null,
): Promise<TextChannel | null> {
  if (!client.isReady()) return null;
  if (configuredChannelId) {
    const ch = await client.channels.fetch(configuredChannelId).catch(() => null);
    if (ch && ch.isTextBased() && 'send' in ch) return ch as TextChannel;
  }
  const guild = await client.guilds.fetch(guildId).catch(() => null);
  if (!guild) return null;
  const channels = await guild.channels.fetch().catch(() => null);
  if (!channels) return null;
  const found = Array.from(channels.values()).find(
    (c) =>
      c !== null &&
      c.type === ChannelType.GuildText &&
      c.name.toLowerCase().includes('clips'),
  );
  return (found as TextChannel | undefined) ?? null;
}

export async function postClipArchiveCardSafe(params: {
  client: Client;
  guildId: string;
  configuredClipsChannelId?: string | null;
  match: Match;
  playerALabel: string;
  playerBLabel: string;
  deltaA?: number | null;
  deltaB?: number | null;
  publicBaseUrl?: string;
  logger: Logger;
  reviewStatus?: 'PENDING_MOD' | 'PENDING_MOD_APPROVAL' | 'VERIFIED' | 'REJECTED';
}): Promise<string | null> {
  try {
    if (!params.match.playerAVideoUrl && !params.match.playerBVideoUrl) {
      return null;
    }
    const ch = await resolveClipsChannel(
      params.client,
      params.guildId,
      params.configuredClipsChannelId,
    );
    if (!ch) return null;
    const sent = await ch.send({
      embeds: [
        buildClipArchiveEmbed({
          match: params.match,
          playerALabel: params.playerALabel,
          playerBLabel: params.playerBLabel,
          deltaA: params.deltaA,
          deltaB: params.deltaB,
          publicBaseUrl: params.publicBaseUrl,
          reviewStatus: params.reviewStatus ?? 'PENDING_MOD',
        }),
      ],
      components: buildClipArchiveButtons(
        params.match.matchCode,
        params.reviewStatus === 'VERIFIED' || params.reviewStatus === 'REJECTED',
      ),
    });
    return sent.id;
  } catch (err) {
    params.logger.warn(
      { err, matchCode: params.match.matchCode, guildId: params.guildId },
      'Failed to post clip archive card to #1v1-clips',
    );
    return null;
  }
}

export async function handleMatchButtonInteraction(params: {
  interaction: ButtonInteraction;
  client: Client;
  matchmakingService: MatchmakingService;
  loadGuildPolicy: (guildId: string) => Promise<MatchGuildPolicy>;
  logger: Logger;
  publicBaseUrl?: string;
  onMatchReported?: (reported: {
    match: Match;
    ticket: Ticket;
    fallbackChannelId: string;
  }) => Promise<string | null>;
  onModCloseRequested?: (params: {
    interaction: ButtonInteraction;
    match: Match;
  }) => Promise<void>;
  onModCancelRequested?: (params: {
    interaction: ButtonInteraction;
    match: Match;
  }) => Promise<boolean>;
  onModCancelConfirmed?: (params: {
    interaction: ButtonInteraction;
    match: Match;
  }) => Promise<void>;
  onModVerifyClip?: (params: {
    interaction: ButtonInteraction;
    match: Match;
  }) => Promise<{
    allowed: boolean;
    reason?: string;
    statusText?: string;
    playerALabel?: string;
    playerBLabel?: string;
  }>;
  onModRejectClipCheck?: (params: {
    interaction: ButtonInteraction;
    match: Match;
  }) => Promise<{ allowed: boolean; reason?: string }>;
  onModRejectClipConfirmed?: (params: {
    interaction: ButtonInteraction;
    match: Match;
  }) => Promise<{ ok: boolean; message: string }>;
  onDeleteThreadRequested?: (params: {
    interaction: ButtonInteraction;
    match: Match;
  }) => Promise<{ allowed: boolean; reason?: string }>;
  onDeleteThreadConfirmed?: (params: {
    interaction: ButtonInteraction;
    match: Match;
  }) => Promise<void>;
}): Promise<boolean> {
  const {
    interaction,
    client,
    matchmakingService,
    loadGuildPolicy,
    logger,
    publicBaseUrl,
    onMatchReported,
    onModCloseRequested,
    onModCancelRequested,
    onModCancelConfirmed,
    onModVerifyClip,
    onModRejectClipCheck,
    onModRejectClipConfirmed,
    onDeleteThreadRequested,
    onDeleteThreadConfirmed,
  } = params;
  const customId = interaction.customId;

  const isMatchButton =
    customId.startsWith(MATCH_JOIN_BUTTON_PREFIX) ||
    customId.startsWith(MATCH_LEAVE_BUTTON_PREFIX) ||
    customId.startsWith(MATCH_LEAVE_CONFIRM_PREFIX) ||
    customId.startsWith(MATCH_CONFIRM_BUTTON_PREFIX) ||
    customId.startsWith(MATCH_REPORT_BUTTON_PREFIX) ||
    customId.startsWith(MATCH_DC_BUTTON_PREFIX) ||
    customId.startsWith(MATCH_MUTUAL_CANCEL_BUTTON_PREFIX) ||
    customId.startsWith(MATCH_MOD_CANCEL_CONFIRM_PREFIX) ||
    customId.startsWith(MATCH_MOD_CANCEL_ABORT_PREFIX) ||
    customId.startsWith(MATCH_MOD_CLOSE_PREFIX) ||
    customId.startsWith(MATCH_THREAD_DELETE_PREFIX) ||
    customId.startsWith(MATCH_THREAD_DELETE_CONFIRM_PREFIX) ||
    customId.startsWith(MATCH_THREAD_DELETE_CANCEL_PREFIX) ||
    customId.startsWith(MATCH_CLIP_VERIFY_PREFIX) ||
    customId.startsWith(MATCH_CLIP_REJECT_PREFIX) ||
    customId.startsWith(MATCH_CLIP_REJECT_CONFIRM_PREFIX) ||
    customId.startsWith(MATCH_CLIP_REJECT_ABORT_PREFIX) ||
    customId.startsWith(MATCH_ROUND_WIN_A_PREFIX) ||
    customId.startsWith(MATCH_ROUND_WIN_B_PREFIX) ||
    customId.startsWith(MATCH_ROUND_DRAW_PREFIX) ||
    customId.startsWith(MATCH_ROUND_CONFIRM_PREFIX) ||
    customId.startsWith(MATCH_ROUND_CANCEL_PREFIX) ||
    customId.startsWith(MATCH_CLIP_MODAL_OPEN_PREFIX);

  if (!isMatchButton) return false;
  if (!interaction.guildId) return true;

  try {
    if (customId.startsWith(MATCH_JOIN_BUTTON_PREFIX)) {
      await interaction.deferUpdate();
      const matchCode = customId.slice(MATCH_JOIN_BUTTON_PREFIX.length);
      const joined = await matchmakingService.joinMatch({
        guildId: interaction.guildId,
        matchCode,
        joinerDiscordId: interaction.user.id,
      });

      const policy = await loadGuildPolicy(interaction.guildId);
      const threadId = await provisionPrivateMatchThread({
        client,
        joined,
        policy,
        fallbackChannelId: interaction.channelId,
        matchmakingService,
        logger,
      });

      // Atomic rollback if Discord thread creation fails -> prevents zombie matches!
      if (!threadId) {
        await matchmakingService.rollbackJoinedMatch(joined.match.id).catch((rbErr) => {
          logger.error({ rbErr, matchCode }, 'Failed to roll back match after thread creation failure');
        });
        await interaction.followUp({
          content: `Could not create the private 1v1 match thread for \`${matchCode}\` (check bot permissions: Create Private Threads / Send Messages). The match was rolled back to OPEN.`,
          flags: MessageFlags.Ephemeral,
        });
        return true;
      }

      const updatedMatch = { ...joined.match, threadId };

      // Immediately disable [Join Match] / [Leave Match] on #1vs1-search card
      await interaction.editReply({
        embeds: [
          buildSearchRequestEmbed({
            match: updatedMatch,
            creator: joined.playerA,
            statusLabel: 'active',
          }),
        ],
        components: buildSearchRequestButtons(matchCode, true),
      });

      await interaction.followUp({
        content: threadId
          ? `joined match \`${matchCode}\`, head into <#${threadId}>`
          : `joined match \`${matchCode}\` vs <@${joined.match.playerADiscordId}>`,
        flags: MessageFlags.Ephemeral,
      });
      return true;
    }

    if (customId.startsWith(MATCH_LEAVE_BUTTON_PREFIX)) {
      const matchCode = customId.slice(MATCH_LEAVE_BUTTON_PREFIX.length);
      const match = await matchmakingService.findMatchByCode(
        interaction.guildId,
        matchCode,
      );
      if (!match) {
        await interaction.reply({
          content: `No open match \`${matchCode}\` found.`,
          flags: MessageFlags.Ephemeral,
        });
        return true;
      }
      if (match.creatorDiscordId !== interaction.user.id) {
        await interaction.reply({
          content: 'Only the match creator can leave this open match.',
          flags: MessageFlags.Ephemeral,
        });
        return true;
      }

      const isSelfZombie =
        match.status === 'IN_PROGRESS' &&
        match.playerADiscordId === match.playerBDiscordId;
      const isThreadlessZombie =
        match.status === 'IN_PROGRESS' && !match.threadId;

      if (match.status !== 'OPEN' && !isSelfZombie && !isThreadlessZombie) {
        await interaction.reply({
          content: 'This match is already active. Use Mutual Cancel or Report inside the match thread.',
          flags: MessageFlags.Ephemeral,
        });
        return true;
      }

      const expiresAtMs = Date.now() + 5_000;
      const confirmRow = new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(
        new ButtonBuilder()
          .setCustomId(`${MATCH_LEAVE_CONFIRM_PREFIX}${matchCode}:${expiresAtMs}`)
          .setLabel('Yes, I want to leave')
          .setStyle(ButtonStyle.Danger),
      );

      await interaction.reply({
        content: '⚠️ **Are you sure?** You are about to leave this match. Click confirm within **5 seconds**.',
        components: [confirmRow],
        flags: MessageFlags.Ephemeral,
      });

      const timeout = setTimeout(() => {
        void interaction
          .deleteReply()
          .catch(() =>
            interaction
              .editReply({
                content: 'Confirmation timed out. Press Leave Match again.',
                components: [],
              })
              .catch(() => undefined),
          );
      }, 5_000);
      timeout.unref?.();
      return true;
    }

    if (customId.startsWith(MATCH_LEAVE_CONFIRM_PREFIX)) {
      await interaction.deferUpdate();
      const raw = customId.slice(MATCH_LEAVE_CONFIRM_PREFIX.length);
      const [matchCode, expRaw] = raw.split(':');
      const expiresAtMs = Number(expRaw);
      if (!matchCode || !Number.isFinite(expiresAtMs) || Date.now() > expiresAtMs) {
        await interaction.editReply({
          content: 'Confirmation expired. Press Leave Match again.',
          components: [],
        });
        return true;
      }

      const cancelled = await matchmakingService.leaveOpenMatch({
        guildId: interaction.guildId,
        matchCode,
        actorDiscordId: interaction.user.id,
      });

      // Disable Join / Leave buttons on the original open match card in Discord
      if (cancelled.searchChannelId && cancelled.searchMessageId && client.isReady()) {
        const ch = await client.channels
          .fetch(cancelled.searchChannelId)
          .catch(() => null);
        if (ch && ch.isTextBased() && 'messages' in ch) {
          const origMsg = await ch.messages
            .fetch(cancelled.searchMessageId)
            .catch(() => null);
          if (origMsg) {
            const creatorStats = await matchmakingService
              .getMatchPlayerCardStats(cancelled.guildId, cancelled.creatorDiscordId)
              .catch(() => null);
            await origMsg
              .edit({
                content: `match \`${matchCode}\` was cancelled by the creator`,
                ...(creatorStats
                  ? {
                      embeds: [
                        buildSearchRequestEmbed({
                          match: cancelled,
                          creator: creatorStats,
                          statusLabel: 'cancelled',
                        }),
                      ],
                    }
                  : {}),
                components: buildSearchRequestButtons(matchCode, true),
              })
              .catch(() => undefined);
          }
        }
      }

      await interaction.editReply({
        content: 'You left the match.',
        components: [],
      });
      return true;
    }

    if (customId.startsWith(MATCH_CONFIRM_BUTTON_PREFIX)) {
      await interaction.deferUpdate();
      const matchCode = customId.slice(MATCH_CONFIRM_BUTTON_PREFIX.length);
      const confirmed = await matchmakingService.confirmResult({
        guildId: interaction.guildId,
        matchCode,
        confirmerDiscordId: interaction.user.id,
      });

      await interaction.editReply({
        embeds: [
          buildMatchResultEmbed({
            match: confirmed.match,
            playerA: confirmed.playerA,
            playerB: confirmed.playerB,
            deltaA: confirmed.eloOutcome.deltaA,
            deltaB: confirmed.eloOutcome.deltaB,
            eloAfterA: confirmed.eloOutcome.eloAfterA,
            eloAfterB: confirmed.eloOutcome.eloAfterB,
            rankAfterA: confirmed.playerA.rank,
            rankAfterB: confirmed.playerB.rank,
            state: 'CONFIRMED',
            kingslayer: confirmed.eloOutcome.kingslayerAwarded,
          }),
        ],
        components: buildMatchResultButtons(matchCode, true, publicBaseUrl),
      });

      await disableRoundTrackerMessageSafe({
        client,
        threadId: confirmed.match.threadId,
        roundTrackerMessageId: confirmed.match.roundTrackerMessageId,
        statusNote: `✅ match \`${matchCode}\` confirmed & finalized`,
      });
      const policy = await loadGuildPolicy(interaction.guildId);
      const heldForApproval = Boolean(policy.requireModClipApproval);
      await postClipArchiveCardSafe({
        client,
        guildId: interaction.guildId,
        configuredClipsChannelId: policy.clipsChannelId,
        match: confirmed.match,
        playerALabel: `<@${confirmed.match.playerADiscordId}> (@${confirmed.playerA.profile.robloxUsername ?? 'unlinked'})`,
        playerBLabel: confirmed.match.playerBDiscordId
          ? `<@${confirmed.match.playerBDiscordId}> (@${confirmed.playerB.profile.robloxUsername ?? 'unlinked'})`
          : 'TBD',
        deltaA: confirmed.eloOutcome.deltaA,
        deltaB: confirmed.eloOutcome.deltaB,
        publicBaseUrl,
        logger,
        reviewStatus: heldForApproval ? 'PENDING_MOD_APPROVAL' : 'PENDING_MOD',
      });

      if (confirmed.match.threadId) {
        await archiveMatchThreadSafe(client, confirmed.match.threadId, logger);
      }
      return true;
    }

    if (customId.startsWith(MATCH_REPORT_BUTTON_PREFIX)) {
      await interaction.deferUpdate();
      const matchCode = customId.slice(MATCH_REPORT_BUTTON_PREFIX.length);
      const reported = await matchmakingService.reportMatch({
        guildId: interaction.guildId,
        matchCode,
        reporterDiscordId: interaction.user.id,
      });

      const ticketThreadId = onMatchReported
        ? await onMatchReported({
            match: reported.match,
            ticket: reported.ticket,
            fallbackChannelId: interaction.channelId,
          }).catch((err) => {
            logger.warn(
              { err, matchCode, ticketCode: reported.ticket.ticketCode },
              'onMatchReported hook failed to create ticket thread',
            );
            return null;
          })
        : null;

      const ticketLinkSuffix = ticketThreadId
        ? ` → <#${ticketThreadId}>`
        : '';

      await interaction.editReply({
        components: buildMatchResultButtons(matchCode, true, publicBaseUrl),
      });
      await disableRoundTrackerMessageSafe({
        client,
        threadId: reported.match.threadId,
        roundTrackerMessageId: reported.match.roundTrackerMessageId,
        statusNote: `🚩 match \`${matchCode}\` disputed (ticket \`${reported.ticket.ticketCode}\`${ticketLinkSuffix})`,
      });
      await interaction.followUp({
        content: ticketThreadId
          ? `match \`${matchCode}\` is now frozen as disputed (buttons locked, 30m timer paused). ticket \`${reported.ticket.ticketCode}\` opened → <#${ticketThreadId}>\nlocking this match thread now — only a moderator can resolve this match via \`/ticket1v1close\` or \`Close Ticket\` inside the ticket. you are free to play new matches while staff review this.`
          : `match \`${matchCode}\` is now frozen as disputed (buttons locked, 30m timer paused, ticket \`${reported.ticket.ticketCode}\` opened). only a moderator can resolve this match via \`/ticket1v1close\`. you are free to play new matches while staff review this.`,
      });
      if (reported.match.threadId) {
        await archiveMatchThreadSafe(client, reported.match.threadId, logger);
      }
      return true;
    }

    if (customId.startsWith(MATCH_DC_BUTTON_PREFIX)) {
      const matchCode = customId.slice(MATCH_DC_BUTTON_PREFIX.length);
      const match = await matchmakingService.findMatchByCode(
        interaction.guildId,
        matchCode,
      );
      if (!match || match.status !== 'IN_PROGRESS') {
        await interaction.reply({
          content: match
            ? `cant claim a disconnect redo when match is ${match.status.toLowerCase().replaceAll('_', ' ')}`
            : `couldnt find match \`${matchCode}\``,
          flags: MessageFlags.Ephemeral,
        });
        return true;
      }
      const modal = new ModalBuilder()
        .setCustomId(`${MATCH_DC_MODAL_SUBMIT_PREFIX}${matchCode}`)
        .setTitle(`Disconnect Redo - Match #${matchCode}`);
      const roundInput = new TextInputBuilder()
        .setCustomId(MATCH_DC_ROUND_INPUT_ID)
        .setLabel('Round Number (1, 2, or 3)')
        .setPlaceholder('1')
        .setStyle(TextInputStyle.Short)
        .setMinLength(1)
        .setMaxLength(1)
        .setRequired(true);
      const urlInput = new TextInputBuilder()
        .setCustomId(MATCH_DC_VIDEO_URL_INPUT_ID)
        .setLabel('Proof Clip URL (Medal.tv or YouTube)')
        .setPlaceholder('https://medal.tv/games/... or https://youtu.be/...')
        .setStyle(TextInputStyle.Short)
        .setRequired(true);
      modal.addComponents(
        new ActionRowBuilder<TextInputBuilder>().addComponents(roundInput),
        new ActionRowBuilder<TextInputBuilder>().addComponents(urlInput),
      );
      await interaction.showModal(modal);
      return true;
    }

    // Open Video Clip modal after all 3 rounds are locked (must NOT defer before showModal)
    if (customId.startsWith(MATCH_CLIP_MODAL_OPEN_PREFIX)) {
      const matchCode = customId.slice(MATCH_CLIP_MODAL_OPEN_PREFIX.length);
      const modal = new ModalBuilder()
        .setCustomId(`${MATCH_CLIP_MODAL_SUBMIT_PREFIX}${matchCode}`)
        .setTitle(`Submit Match Clip (${matchCode})`);
      const input = new TextInputBuilder()
        .setCustomId(MATCH_CLIP_URL_INPUT_ID)
        .setLabel('YouTube or Medal.tv clip link')
        .setPlaceholder('https://medal.tv/games/... or https://youtu.be/...')
        .setStyle(TextInputStyle.Short)
        .setRequired(true);
      modal.addComponents(
        new ActionRowBuilder<TextInputBuilder>().addComponents(input),
      );
      await interaction.showModal(modal);
      return true;
    }

    // Legacy stale Draw button handler — cleanly reject ephemerally
    if (customId.startsWith(MATCH_ROUND_DRAW_PREFIX)) {
      await interaction.reply({
        content: 'Draws are disabled in AAL. Replay double-KO rounds until a player wins.',
        flags: MessageFlags.Ephemeral,
      });
      return true;
    }

    // Live Round-by-Round claim, confirm, or cancel/disagree buttons
    if (
      customId.startsWith(MATCH_ROUND_WIN_A_PREFIX) ||
      customId.startsWith(MATCH_ROUND_WIN_B_PREFIX) ||
      customId.startsWith(MATCH_ROUND_CONFIRM_PREFIX) ||
      customId.startsWith(MATCH_ROUND_CANCEL_PREFIX)
    ) {
      await interaction.deferUpdate();
      const isConfirm = customId.startsWith(MATCH_ROUND_CONFIRM_PREFIX);
      const isCancel = customId.startsWith(MATCH_ROUND_CANCEL_PREFIX);
      const prefix = isConfirm
        ? MATCH_ROUND_CONFIRM_PREFIX
        : isCancel
          ? MATCH_ROUND_CANCEL_PREFIX
          : customId.startsWith(MATCH_ROUND_WIN_A_PREFIX)
            ? MATCH_ROUND_WIN_A_PREFIX
            : customId.startsWith(MATCH_ROUND_WIN_B_PREFIX)
              ? MATCH_ROUND_WIN_B_PREFIX
              : MATCH_ROUND_DRAW_PREFIX;

      const [matchCode, roundRaw] = customId.slice(prefix.length).split(':');
      const roundNumber = Number(roundRaw) as 1 | 2 | 3;
      if (!matchCode || ![1, 2, 3].includes(roundNumber)) {
        return true;
      }

      try {
        const res = isConfirm
          ? await matchmakingService.confirmPendingRound({
              guildId: interaction.guildId,
              matchCode,
              actorDiscordId: interaction.user.id,
              roundNumber,
            })
          : isCancel
            ? await matchmakingService.cancelPendingRound({
                guildId: interaction.guildId,
                matchCode,
                actorDiscordId: interaction.user.id,
                roundNumber,
              })
            : await matchmakingService.recordRoundClaim({
                guildId: interaction.guildId,
                matchCode,
                actorDiscordId: interaction.user.id,
                roundNumber,
                claimedOutcome:
                  prefix === MATCH_ROUND_WIN_A_PREFIX
                    ? 'A'
                    : prefix === MATCH_ROUND_WIN_B_PREFIX
                      ? 'B'
                      : 'DRAW',
              });

        if (res.lockedImmediately) {
          const attr = roundAttributionCache.get(res.match.id) ?? {};
          attr[roundNumber] = `(confirmed by <@${interaction.user.id}>)`;
          roundAttributionCache.set(res.match.id, attr);
        }

        const [userA, userB] = await Promise.all([
          client.users.fetch(res.match.playerADiscordId).catch(() => null),
          res.match.playerBDiscordId
            ? client.users.fetch(res.match.playerBDiscordId).catch(() => null)
            : Promise.resolve(null),
        ]);
        const playerALabel = userA?.username ?? 'Player 1';
        const playerBLabel = userB?.username ?? 'Player 2';

        await interaction.editReply({
          embeds: [
            buildRoundTrackerEmbed({
              match: res.match,
              playerALabel,
              playerBLabel,
              roundAttribution: roundAttributionCache.get(res.match.id),
            }),
          ],
          components: buildRoundTrackerButtons({
            match: res.match,
            playerALabel,
            playerBLabel,
          }),
        });
      } catch (err) {
        // Self-healing stale tracker guard: re-sync tracker UI with real DB state
        if (err instanceof DomainError) {
          const latest = await matchmakingService
            .findMatchByCode(interaction.guildId, matchCode)
            .catch(() => null);
          if (latest) {
            const [userA, userB] = await Promise.all([
              client.users.fetch(latest.playerADiscordId).catch(() => null),
              latest.playerBDiscordId
                ? client.users.fetch(latest.playerBDiscordId).catch(() => null)
                : Promise.resolve(null),
            ]);
            const playerALabel = userA?.username ?? 'Player 1';
            const playerBLabel = userB?.username ?? 'Player 2';
            await interaction
              .editReply({
                embeds: [
                  buildRoundTrackerEmbed({
                    match: latest,
                    playerALabel,
                    playerBLabel,
                    roundAttribution: roundAttributionCache.get(latest.id),
                  }),
                ],
                components: buildRoundTrackerButtons({
                  match: latest,
                  playerALabel,
                  playerBLabel,
                }),
              })
              .catch(() => undefined);
          }
          await interaction
            .followUp({
              content: err.message,
              flags: MessageFlags.Ephemeral,
            })
            .catch(() => undefined);
          return true;
        }
        throw err;
      }
      return true;
    }

    if (customId.startsWith(MATCH_THREAD_DELETE_CANCEL_PREFIX)) {
      await interaction.deferUpdate();
      await interaction.editReply({ content: 'Delete cancelled.', components: [] });
      return true;
    }

    if (customId.startsWith(MATCH_MOD_CLOSE_PREFIX)) {
      const matchCode = customId.slice(MATCH_MOD_CLOSE_PREFIX.length);
      const match = await matchmakingService.findMatchByCode(
        interaction.guildId,
        matchCode,
      );
      if (!match) {
        await interaction.reply({
          content: `Could not find match \`${matchCode}\`.`,
          flags: MessageFlags.Ephemeral,
        });
        return true;
      }
      if (!onModCloseRequested) {
        await interaction.reply({
          content: 'Use `/ticket1v1close` to resolve this match.',
          flags: MessageFlags.Ephemeral,
        });
        return true;
      }
      await onModCloseRequested({ interaction, match });
      return true;
    }

    if (customId.startsWith(MATCH_THREAD_DELETE_PREFIX)) {
      const matchCode = customId.slice(MATCH_THREAD_DELETE_PREFIX.length);
      const match = await matchmakingService.findMatchByCode(
        interaction.guildId,
        matchCode,
      );
      if (!match) {
        await interaction.reply({
          content: `Could not find match \`${matchCode}\`.`,
          flags: MessageFlags.Ephemeral,
        });
        return true;
      }
      if (onDeleteThreadRequested) {
        const check = await onDeleteThreadRequested({ interaction, match });
        if (!check.allowed) {
          await interaction.reply({
            content: check.reason ?? 'Only Moderators can delete this match thread.',
            flags: MessageFlags.Ephemeral,
          });
          return true;
        }
      }

      const exp = Date.now() + 10_000;
      const row = new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(
        new ButtonBuilder()
          .setCustomId(`${MATCH_THREAD_DELETE_CONFIRM_PREFIX}${matchCode}:${exp}`)
          .setLabel('Yes, Delete Permanently')
          .setStyle(ButtonStyle.Danger),
        new ButtonBuilder()
          .setCustomId(`${MATCH_THREAD_DELETE_CANCEL_PREFIX}${matchCode}`)
          .setLabel('Cancel')
          .setStyle(ButtonStyle.Secondary),
      );
      await interaction.reply({
        content: `Are you sure? This 1v1 thread (\`${matchCode}\`) will be permanently deleted. Confirm within **10 seconds**.`,
        components: [row],
        flags: MessageFlags.Ephemeral,
      });
      const t = setTimeout(() => {
        void interaction
          .deleteReply()
          .catch(() =>
            interaction
              .editReply({
                content: 'Confirmation expired. Click Delete Thread again.',
                components: [],
              })
              .catch(() => undefined),
          );
      }, 10_000);
      t.unref?.();
      return true;
    }

    if (customId.startsWith(MATCH_THREAD_DELETE_CONFIRM_PREFIX)) {
      await interaction.deferUpdate();
      const [matchCode, expRaw] = customId
        .slice(MATCH_THREAD_DELETE_CONFIRM_PREFIX.length)
        .split(':');
      const exp = Number(expRaw);
      if (!matchCode || !Number.isFinite(exp) || Date.now() > exp) {
        await interaction.editReply({
          content: 'Confirmation expired. Click Delete Thread again.',
          components: [],
        });
        return true;
      }
      const match = await matchmakingService.findMatchByCode(
        interaction.guildId,
        matchCode,
      );
      if (!match) {
        await interaction.editReply({
          content: `Match \`${matchCode}\` not found.`,
          components: [],
        });
        return true;
      }
      if (onDeleteThreadConfirmed) {
        await onDeleteThreadConfirmed({ interaction, match });
      }
      if (match.threadId && client.isReady()) {
        const ch = await client.channels.fetch(match.threadId).catch(() => null);
        if (ch && 'delete' in ch && typeof ch.delete === 'function') {
          await ch
            .delete(`AAL 1v1 thread ${matchCode} deleted by ${interaction.user.id}`)
            .catch(() => undefined);
        }
      }
      return true;
    }

    if (customId.startsWith(MATCH_MOD_CANCEL_ABORT_PREFIX)) {
      await interaction.update({ content: 'Moderator force-cancel aborted.', components: [] });
      return true;
    }

    if (customId.startsWith(MATCH_MOD_CANCEL_CONFIRM_PREFIX)) {
      await interaction.deferUpdate();
      const raw = customId.slice(MATCH_MOD_CANCEL_CONFIRM_PREFIX.length);
      const [matchCode = '', expRaw = '0'] = raw.split(':');
      const exp = Number(expRaw);
      if (!matchCode || !Number.isFinite(exp) || Date.now() > exp) {
        await interaction.editReply({
          content: 'Confirmation expired. Click **Cancel Match** again.',
          components: [],
        });
        return true;
      }
      const match = await matchmakingService.findMatchByCode(interaction.guildId, matchCode);
      if (!match) {
        await interaction.editReply({ content: `Match \`${matchCode}\` not found.`, components: [] });
        return true;
      }
      if (onModCancelConfirmed) {
        await onModCancelConfirmed({ interaction, match });
      }
      await disableRoundTrackerMessageSafe({
        client,
        threadId: match.threadId,
        roundTrackerMessageId: match.roundTrackerMessageId,
        statusNote: `Match cancelled by moderator <@${interaction.user.id}> (0 ELO change).`,
        embedTitle: `1v1 match cancelled by mod (${matchCode})`,
        embedColor: 0x64748b,
      });
      await interaction.editReply({
        content: `⚖️ Match \`${matchCode}\` force-cancelled by moderator (0 ELO change).`,
        components: [],
      });
      return true;
    }

    if (customId.startsWith(MATCH_CLIP_VERIFY_PREFIX)) {
      await interaction.deferUpdate();
      const matchCode = customId.slice(MATCH_CLIP_VERIFY_PREFIX.length);
      const match = await matchmakingService.findMatchByCode(interaction.guildId, matchCode);
      if (!match) {
        await interaction.followUp({ content: `Match \`${matchCode}\` not found.`, flags: MessageFlags.Ephemeral });
        return true;
      }
      let resolvedLabelA = `<@${match.playerADiscordId}>`;
      let resolvedLabelB = match.playerBDiscordId ? `<@${match.playerBDiscordId}>` : 'TBD';
      if (onModVerifyClip) {
        const res = await onModVerifyClip({ interaction, match });
        if (!res.allowed) {
          await interaction.followUp({
            content: res.reason ?? 'Only Moderators can verify clips.',
            flags: MessageFlags.Ephemeral,
          });
          return true;
        }
        if ('playerALabel' in res && typeof res.playerALabel === 'string') {
          resolvedLabelA = res.playerALabel;
        }
        if ('playerBLabel' in res && typeof res.playerBLabel === 'string') {
          resolvedLabelB = res.playerBLabel;
        }
      }
      await interaction.editReply({
        embeds: [
          buildClipArchiveEmbed({
            match,
            playerALabel: resolvedLabelA,
            playerBLabel: resolvedLabelB,
            publicBaseUrl,
            reviewStatus: 'VERIFIED',
            reviewedByDiscordId: interaction.user.id,
          }),
        ],
        components: buildClipArchiveButtons(matchCode, true),
      });
      return true;
    }

    if (customId.startsWith(MATCH_CLIP_REJECT_ABORT_PREFIX)) {
      await interaction.update({ content: 'Clip rejection aborted.', components: [] });
      return true;
    }

    if (customId.startsWith(MATCH_CLIP_REJECT_PREFIX)) {
      const matchCode = customId.slice(MATCH_CLIP_REJECT_PREFIX.length);
      const match = await matchmakingService.findMatchByCode(interaction.guildId, matchCode);
      if (!match) {
        await interaction.reply({ content: `Match \`${matchCode}\` not found.`, flags: MessageFlags.Ephemeral });
        return true;
      }
      if (onModRejectClipCheck) {
        const check = await onModRejectClipCheck({ interaction, match });
        if (!check.allowed) {
          await interaction.reply({
            content: check.reason ?? 'Only neutral Moderators can reject clips.',
            flags: MessageFlags.Ephemeral,
          });
          return true;
        }
      }
      const exp = Date.now() + 10_000;
      const row = new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(
        new ButtonBuilder()
          .setCustomId(`${MATCH_CLIP_REJECT_CONFIRM_PREFIX}${matchCode}:${exp}`)
          .setLabel('Confirm Reject & Void ELO')
          .setStyle(ButtonStyle.Danger),
        new ButtonBuilder()
          .setCustomId(`${MATCH_CLIP_REJECT_ABORT_PREFIX}${matchCode}`)
          .setLabel('Cancel')
          .setStyle(ButtonStyle.Secondary),
      );
      await interaction.reply({
        content: `⚠️ Reject clip for match \`${matchCode}\` and reverse/void all ELO? Confirm within **10 seconds**.`,
        components: [row],
        flags: MessageFlags.Ephemeral,
      });
      const t = setTimeout(() => {
        void interaction.deleteReply().catch(() =>
          interaction.editReply({ content: 'Confirmation expired.', components: [] }).catch(() => undefined),
        );
      }, 10_000);
      t.unref?.();
      return true;
    }

    if (customId.startsWith(MATCH_CLIP_REJECT_CONFIRM_PREFIX)) {
      await interaction.deferUpdate();
      const raw = customId.slice(MATCH_CLIP_REJECT_CONFIRM_PREFIX.length);
      const [matchCode = '', expRaw = '0'] = raw.split(':');
      const exp = Number(expRaw);
      if (!matchCode || !Number.isFinite(exp) || Date.now() > exp) {
        await interaction.editReply({ content: 'Confirmation expired. Click **Reject Clip** again.', components: [] });
        return true;
      }
      const match = await matchmakingService.findMatchByCode(interaction.guildId, matchCode);
      if (!match) {
        await interaction.editReply({ content: `Match \`${matchCode}\` not found.`, components: [] });
        return true;
      }
      const outcome = onModRejectClipConfirmed
        ? await onModRejectClipConfirmed({ interaction, match })
        : { ok: false, message: 'Clip rejection handler not configured.' };
      if (!outcome.ok) {
        await interaction.editReply({ content: `❌ ${outcome.message}`, components: [] });
        return true;
      }
      await interaction.editReply({ content: `🚫 ${outcome.message}`, components: [] });
      return true;
    }

    if (customId.startsWith(MATCH_MUTUAL_CANCEL_BUTTON_PREFIX)) {
      const matchCode = customId.slice(MATCH_MUTUAL_CANCEL_BUTTON_PREFIX.length);
      if (onModCancelRequested) {
        const existing = await matchmakingService.findMatchByCode(interaction.guildId, matchCode);
        if (existing) {
          const isModOverride = await onModCancelRequested({ interaction, match: existing });
          if (isModOverride) {
            const exp = Date.now() + 10_000;
            const row = new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(
              new ButtonBuilder()
                .setCustomId(`${MATCH_MOD_CANCEL_CONFIRM_PREFIX}${matchCode}:${exp}`)
                .setLabel('Confirm Force Cancel')
                .setStyle(ButtonStyle.Danger),
              new ButtonBuilder()
                .setCustomId(`${MATCH_MOD_CANCEL_ABORT_PREFIX}${matchCode}`)
                .setLabel('Cancel')
                .setStyle(ButtonStyle.Secondary),
            );
            await interaction.reply({
              content: `⚖️ Force-cancel match \`${matchCode}\` as Moderator (0 ELO)? Confirm within **10 seconds**.`,
              components: [row],
              flags: MessageFlags.Ephemeral,
            });
            const t = setTimeout(() => {
              void interaction.deleteReply().catch(() =>
                interaction.editReply({ content: 'Confirmation expired.', components: [] }).catch(() => undefined),
              );
            }, 10_000);
            t.unref?.();
            return true;
          }
        }
      }

      await interaction.deferUpdate();
      const res = await matchmakingService.requestMutualCancel({
        guildId: interaction.guildId,
        matchCode,
        actorDiscordId: interaction.user.id,
      });

      if (res.bothAgreed) {
        await interaction.editReply({
          components: buildMatchThreadButtons(matchCode, true),
        });
        await disableRoundTrackerMessageSafe({
          client,
          threadId: res.match.threadId,
          roundTrackerMessageId: res.match.roundTrackerMessageId,
          statusNote: 'Match cancelled (0 ELO change).',
          embedTitle: `1v1 match cancelled (${matchCode})`,
          embedColor: 0x64748b,
        });
        await interaction.followUp({
          content: `Both players agreed — match \`${matchCode}\` is cancelled (0 ELO change).`,
          components: buildMatchDeleteThreadRow(matchCode),
        });
      } else {
        const other =
          res.match.playerADiscordId === interaction.user.id
            ? res.match.playerBDiscordId
            : res.match.playerADiscordId;
        await interaction.followUp({
          content: `<@${interaction.user.id}> wants to cancel match \`${matchCode}\`. <@${other}> click **Cancel Match** too if u agree`,
        });
      }
      return true;
    }

    return true;
  } catch (err) {
    const msg =
      err instanceof DomainError
        ? err.message
        : 'something went wrong with that match action';
    if (!(err instanceof DomainError)) {
      logger.error({ err, customId }, 'Unhandled match button interaction error');
    }

    if (interaction.replied || interaction.deferred) {
      await interaction.followUp({ content: msg, flags: MessageFlags.Ephemeral });
    } else {
      await interaction.reply({ content: msg, flags: MessageFlags.Ephemeral });
    }
    return true;
  }
}

export async function handleMatchClipModalSubmit(params: {
  interaction: ModalSubmitInteraction;
  client: Client;
  matchmakingService: MatchmakingService;
  loadGuildPolicy: (guildId: string) => Promise<MatchGuildPolicy>;
  logger: Logger;
  publicBaseUrl?: string;
}): Promise<boolean> {
  const {
    interaction,
    client,
    matchmakingService,
    loadGuildPolicy,
    logger,
    publicBaseUrl,
  } = params;
  if (!interaction.customId.startsWith(MATCH_CLIP_MODAL_SUBMIT_PREFIX)) {
    return false;
  }
  if (!interaction.guildId) return true;

  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const matchCode = interaction.customId.slice(
    MATCH_CLIP_MODAL_SUBMIT_PREFIX.length,
  );
  const videoUrl = interaction.fields.getTextInputValue(MATCH_CLIP_URL_INPUT_ID);

  try {
    const res = await matchmakingService.submitClipAndFinalizeRoundMatch({
      guildId: interaction.guildId,
      matchCode,
      submitterDiscordId: interaction.user.id,
      videoUrl,
    });

    const policy = await loadGuildPolicy(interaction.guildId);

    if (res.frozenUnderReview) {
      await disableRoundTrackerMessageSafe({
        client,
        threadId: res.match.threadId,
        roundTrackerMessageId: res.match.roundTrackerMessageId,
        statusNote: `🛡️ match \`${matchCode}\` held for mod review (<90s speed check)`,
      });
      await interaction.editReply({
        content: `match \`${matchCode}\` finished very fast (${res.speedDurationSeconds ?? '?'}s) and was flagged for quick mod review (0 elo issued yet)`,
      });
      return true;
    }

    if (res.pendingConfirmation) {
      const pending = res.pendingConfirmation;
      const pendingEmbed = buildMatchResultEmbed({
        match: pending.match,
        playerA: pending.playerA,
        playerB: pending.playerB,
        deltaA: pending.previewDeltaA,
        deltaB: pending.previewDeltaB,
        eloAfterA: pending.previewEloAfterA,
        eloAfterB: pending.previewEloAfterB,
        rankAfterA: pending.previewRankAfterA,
        rankAfterB: pending.previewRankAfterB,
        state: 'PENDING',
        confirmDeadlineAt: pending.confirmDeadlineAt,
        opponentDiscordId: pending.opponentDiscordId,
      });
      const pendingButtons = buildMatchResultButtons(matchCode, false, publicBaseUrl);

      const targetChannelId = policy.resultsChannelId ?? res.match.threadId;
      if (targetChannelId && client.isReady()) {
        const resCh = await client.channels.fetch(targetChannelId).catch(() => null);
        if (resCh && resCh.isTextBased() && 'send' in resCh) {
          await (resCh as TextChannel).send({
            content: `<@${pending.opponentDiscordId}> please review the clip & confirm or report match \`${matchCode}\``,
            embeds: [pendingEmbed],
            components: pendingButtons,
          });
        }
      }

      await disableRoundTrackerMessageSafe({
        client,
        threadId: res.match.threadId,
        roundTrackerMessageId: res.match.roundTrackerMessageId,
        statusNote: `⏳ clip submitted for \`${matchCode}\` — waiting on <@${pending.opponentDiscordId}> to confirm`,
      });

      await interaction.editReply({
        content: `clip verified! waiting on <@${pending.opponentDiscordId}> to confirm in ${policy.resultsChannelId ? `<#${policy.resultsChannelId}>` : 'the match thread'} before ELO is awarded`,
      });
      return true;
    }

    if (res.confirmed) {
      const resultEmbed = buildMatchResultEmbed({
        match: res.confirmed.match,
        playerA: res.confirmed.playerA,
        playerB: res.confirmed.playerB,
        deltaA: res.confirmed.eloOutcome.deltaA,
        deltaB: res.confirmed.eloOutcome.deltaB,
        eloAfterA: res.confirmed.eloOutcome.eloAfterA,
        eloAfterB: res.confirmed.eloOutcome.eloAfterB,
        rankAfterA: res.confirmed.playerA.rank,
        rankAfterB: res.confirmed.playerB.rank,
        state: 'CONFIRMED',
        kingslayer: res.confirmed.eloOutcome.kingslayerAwarded,
      });

      // Post 2-column Win / Lost card straight into #1v1-results with Match Card button
      const finalButtons = buildMatchResultButtons(matchCode, true, publicBaseUrl);
      if (policy.resultsChannelId && client.isReady()) {
        const resCh = await client.channels
          .fetch(policy.resultsChannelId)
          .catch(() => null);
        if (resCh && resCh.isTextBased() && 'send' in resCh) {
          await (resCh as TextChannel).send({
            embeds: [resultEmbed],
            components: finalButtons,
          });
        }
      }

      await disableRoundTrackerMessageSafe({
        client,
        threadId: res.match.threadId,
        roundTrackerMessageId: res.match.roundTrackerMessageId,
        statusNote: `✅ match \`${matchCode}\` finalized`,
      });

      // Update live round tracker message inside match thread and lock/archive thread
      if (interaction.channel && interaction.channel.isTextBased() && 'send' in interaction.channel) {
        await (interaction.channel as TextChannel).send({
          content: `match \`${matchCode}\` finalized and posted to ${policy.resultsChannelId ? `<#${policy.resultsChannelId}>` : '#1v1-results'}. locking thread now`,
          embeds: [resultEmbed],
        });
      }

      if (res.match.threadId) {
        await archiveMatchThreadSafe(client, res.match.threadId, logger);
      }

      const policy2 = await loadGuildPolicy(interaction.guildId);
      await postClipArchiveCardSafe({
        client,
        guildId: interaction.guildId,
        configuredClipsChannelId: policy2.clipsChannelId,
        match: res.confirmed.match,
        playerALabel: `<@${res.confirmed.match.playerADiscordId}> (@${res.confirmed.playerA.profile.robloxUsername ?? 'unlinked'})`,
        playerBLabel: res.confirmed.match.playerBDiscordId
          ? `<@${res.confirmed.match.playerBDiscordId}> (@${res.confirmed.playerB.profile.robloxUsername ?? 'unlinked'})`
          : 'TBD',
        deltaA: res.confirmed.eloOutcome.deltaA,
        deltaB: res.confirmed.eloOutcome.deltaB,
        publicBaseUrl,
        logger,
        reviewStatus: policy2.requireModClipApproval ? 'PENDING_MOD_APPROVAL' : 'PENDING_MOD',
      });

      await interaction.editReply({
        content: `clip verified! elo updated and result posted to ${policy.resultsChannelId ? `<#${policy.resultsChannelId}>` : '#1v1-results'}`,
      });
    }
    return true;
  } catch (err) {
    const msg =
      err instanceof DomainError
        ? err.message
        : 'couldnt finalize match with that clip, try again';
    if (!(err instanceof DomainError)) {
      logger.error({ err, matchCode }, 'Unhandled error in match clip modal submit');
    }
    await interaction.editReply({ content: msg });
    return true;
  }
}

export async function refreshRoundTrackerMessageSafe(params: {
  client?: Client | null;
  match: Match;
  logger: Logger;
}): Promise<boolean> {
  const { client, match, logger } = params;
  if (!client || !client.isReady() || !match.threadId || !match.roundTrackerMessageId) {
    return false;
  }
  try {
    const ch = await client.channels.fetch(match.threadId).catch(() => null);
    if (!ch || !ch.isTextBased() || !('messages' in ch)) return false;
    const msg = await (ch as TextChannel).messages
      .fetch(match.roundTrackerMessageId)
      .catch(() => null);
    if (!msg) return false;
    const [userA, userB] = await Promise.all([
      client.users.fetch(match.playerADiscordId).catch(() => null),
      match.playerBDiscordId
        ? client.users.fetch(match.playerBDiscordId).catch(() => null)
        : Promise.resolve(null),
    ]);
    const playerALabel = userA?.username ?? 'Player 1';
    const playerBLabel = userB?.username ?? 'Player 2';
    await msg.edit({
      embeds: [
        buildRoundTrackerEmbed({
          match,
          playerALabel,
          playerBLabel,
          roundAttribution: roundAttributionCache.get(match.id),
        }),
      ],
      components: buildRoundTrackerButtons({
        match,
        playerALabel,
        playerBLabel,
      }),
    });
    return true;
  } catch (err) {
    logger.warn({ err, matchCode: match.matchCode }, 'Failed to refresh round tracker message');
    return false;
  }
}

export async function handleMatchDisconnectModalSubmit(params: {
  interaction: ModalSubmitInteraction;
  client?: Client | null;
  matchmakingService: MatchmakingService;
  logger: Logger;
}): Promise<boolean> {
  const { interaction, client, matchmakingService, logger } = params;
  if (!interaction.customId.startsWith(MATCH_DC_MODAL_SUBMIT_PREFIX)) {
    return false;
  }
  if (!interaction.guildId) {
    return true;
  }

  const matchCode = interaction.customId.slice(MATCH_DC_MODAL_SUBMIT_PREFIX.length);
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });

  const roundRaw = interaction.fields.getTextInputValue(MATCH_DC_ROUND_INPUT_ID).trim();
  const roundNumber = Number(roundRaw);
  const videoUrl = interaction.fields.getTextInputValue(MATCH_DC_VIDEO_URL_INPUT_ID).trim();

  if (!Number.isInteger(roundNumber) || roundNumber < 1 || roundNumber > 3) {
    await interaction.editReply({
      content: 'round number must be 1, 2, or 3',
    });
    return true;
  }

  try {
    const res = await matchmakingService.claimDisconnectRedo({
      guildId: interaction.guildId,
      matchCode,
      claimedByDiscordId: interaction.user.id,
      roundNumber,
      videoUrl,
    });

    const publicMessage =
      res.triggeredForfeit && res.forfeit
        ? (() => {
            const banUnix = Math.floor(res.forfeit.queueBan.expiresAt.getTime() / 1000);
            return `⚠️ 2nd disconnect logged for <@${interaction.user.id}> in \`${res.match.matchCode}\` -> auto forfeit (0-3) to <@${res.forfeit.winnerDiscordId}>. offender queue banned until <t:${banUnix}:R>\nproof: ${res.videoUrl}`;
          })()
        : `🔄 disconnect redo logged by <@${interaction.user.id}> for **round ${res.roundNumber}** of match \`${res.match.matchCode}\` (1/1 used). replay only round ${res.roundNumber}, earlier rounds stay locked\nproof: ${res.videoUrl}`;

    // Post publicly in the match thread so BOTH players and staff see the proof link
    if (interaction.channel && interaction.channel.isTextBased() && 'send' in interaction.channel) {
      await (interaction.channel as TextChannel).send({ content: publicMessage });
    } else if (client?.isReady() && res.match.threadId) {
      const ch = await client.channels.fetch(res.match.threadId).catch(() => null);
      if (ch && ch.isTextBased() && 'send' in ch) {
        await (ch as TextChannel).send({ content: publicMessage });
      }
    }

    // Immediately refresh the Live Round Tracker message to clear stale Confirm/Cancel buttons
    await refreshRoundTrackerMessageSafe({
      client,
      match: res.match,
      logger,
    });

    await interaction.editReply({
      content: res.triggeredForfeit
        ? `2nd disconnect logged in <#${res.match.threadId ?? interaction.channelId}> (auto forfeit applied).`
        : `disconnect redo posted in thread and round ${res.roundNumber} tracker refreshed.`,
    });
    return true;
  } catch (err) {
    const msg =
      err instanceof DomainError
        ? err.message
        : 'couldnt log that disconnect redo, try again';
    if (!(err instanceof DomainError)) {
      logger.error({ err, matchCode }, 'Unhandled error in disconnect modal submit');
    }
    await interaction.editReply({ content: msg });
    return true;
  }
}
