import {
  ChannelType,
  type ButtonInteraction,
  type Client,
  type TextChannel,
  type ThreadChannel,
} from 'discord.js';
import type { Logger } from 'pino';
import { DomainError } from '../../shared/errors.js';
import {
  MATCH_CONFIRM_BUTTON_PREFIX,
  MATCH_DC_BUTTON_PREFIX,
  MATCH_JOIN_BUTTON_PREFIX,
  MATCH_LEAVE_BUTTON_PREFIX,
  MATCH_MUTUAL_CANCEL_BUTTON_PREFIX,
  MATCH_REPORT_BUTTON_PREFIX,
  buildMatchBriefingEmbed,
  buildMatchResultButtons,
  buildMatchResultEmbed,
  buildMatchThreadButtons,
  buildSearchRequestButtons,
  buildSearchRequestEmbed,
} from './match-embeds.js';
import type {
  MatchGuildPolicy,
  MatchJoinedResult,
  MatchmakingService,
} from './matchmaking.service.js';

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

    const modRoleMentions = policy.moderatorRoleIds
      .map((id) => `<@&${id}>`)
      .join(' ');

    await thread.send({
      content: `<@${joined.match.playerADiscordId}> <@${joined.match.playerBDiscordId}>${modRoleMentions ? ` ${modRoleMentions}` : ''}`,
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

export async function handleMatchButtonInteraction(params: {
  interaction: ButtonInteraction;
  client: Client;
  matchmakingService: MatchmakingService;
  loadGuildPolicy: (guildId: string) => Promise<MatchGuildPolicy>;
  logger: Logger;
}): Promise<boolean> {
  const { interaction, client, matchmakingService, loadGuildPolicy, logger } =
    params;
  const customId = interaction.customId;

  const isMatchButton =
    customId.startsWith(MATCH_JOIN_BUTTON_PREFIX) ||
    customId.startsWith(MATCH_LEAVE_BUTTON_PREFIX) ||
    customId.startsWith(MATCH_CONFIRM_BUTTON_PREFIX) ||
    customId.startsWith(MATCH_REPORT_BUTTON_PREFIX) ||
    customId.startsWith(MATCH_DC_BUTTON_PREFIX) ||
    customId.startsWith(MATCH_MUTUAL_CANCEL_BUTTON_PREFIX);

  if (!isMatchButton) return false;
  if (!interaction.guildId) return true;

  try {
    if (customId.startsWith(MATCH_JOIN_BUTTON_PREFIX)) {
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

      const updatedMatch = threadId
        ? { ...joined.match, threadId }
        : joined.match;

      // Immediately disable [Join Match] / [Leave Match] on #1vs1-search card
      await interaction.update({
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
        ephemeral: true,
      });
      return true;
    }

    if (customId.startsWith(MATCH_LEAVE_BUTTON_PREFIX)) {
      const matchCode = customId.slice(MATCH_LEAVE_BUTTON_PREFIX.length);
      await matchmakingService.leaveOpenMatch({
        guildId: interaction.guildId,
        matchCode,
        actorDiscordId: interaction.user.id,
      });

      await interaction.update({
        content: `match \`${matchCode}\` was cancelled by the creator`,
        components: buildSearchRequestButtons(matchCode, true),
      });
      return true;
    }

    if (customId.startsWith(MATCH_CONFIRM_BUTTON_PREFIX)) {
      const matchCode = customId.slice(MATCH_CONFIRM_BUTTON_PREFIX.length);
      const confirmed = await matchmakingService.confirmResult({
        guildId: interaction.guildId,
        matchCode,
        confirmerDiscordId: interaction.user.id,
      });

      await interaction.update({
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
          }),
        ],
        components: buildMatchResultButtons(matchCode, true),
      });
      return true;
    }

    if (customId.startsWith(MATCH_REPORT_BUTTON_PREFIX)) {
      const matchCode = customId.slice(MATCH_REPORT_BUTTON_PREFIX.length);
      const reported = await matchmakingService.reportMatch({
        guildId: interaction.guildId,
        matchCode,
        reporterDiscordId: interaction.user.id,
      });

      await interaction.update({
        components: buildMatchResultButtons(matchCode, true),
      });
      await interaction.followUp({
        content: `match \`${matchCode}\` is now frozen as disputed (30m timer paused, ticket \`${reported.ticket.ticketCode}\` opened). both players keep ur medal/yt clips ready for a mod`,
      });
      return true;
    }

    if (customId.startsWith(MATCH_DC_BUTTON_PREFIX)) {
      const matchCode = customId.slice(MATCH_DC_BUTTON_PREFIX.length);
      await interaction.reply({
        content: `if u lagged out, run \`/match-disconnect match_id:${matchCode} round:<1|2|3> video_url:<medal or yt link>\` (1 redo max per player, 2nd dc counts as forfeit)`,
        ephemeral: true,
      });
      return true;
    }

    if (customId.startsWith(MATCH_MUTUAL_CANCEL_BUTTON_PREFIX)) {
      const matchCode = customId.slice(MATCH_MUTUAL_CANCEL_BUTTON_PREFIX.length);
      const res = await matchmakingService.requestMutualCancel({
        guildId: interaction.guildId,
        matchCode,
        actorDiscordId: interaction.user.id,
      });

      if (res.bothAgreed) {
        await interaction.update({
          components: buildMatchThreadButtons(matchCode, true),
        });
        await interaction.followUp({
          content: `both players agreed, match \`${matchCode}\` is cancelled (0 elo change)`,
        });
      } else {
        const other =
          res.match.playerADiscordId === interaction.user.id
            ? res.match.playerBDiscordId
            : res.match.playerADiscordId;
        await interaction.reply({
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
      await interaction.followUp({ content: msg, ephemeral: true });
    } else {
      await interaction.reply({ content: msg, ephemeral: true });
    }
    return true;
  }
}
