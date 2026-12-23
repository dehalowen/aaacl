import type { Match } from '@prisma/client';
import type { HybridCommandDefinition } from '../types.js';
import {
  buildMatchResultButtons,
  buildMatchResultEmbed,
  buildSearchRequestButtons,
  buildSearchRequestEmbed,
} from '../../../modules/matches/match-embeds.js';
import type {
  MatchJoinedResult,
  MatchmakingService,
} from '../../../modules/matches/matchmaking.service.js';

export interface MatchCommandHooks {
  onMatchJoined?: (
    joined: MatchJoinedResult,
    channelId: string,
  ) => Promise<string | null>;
  onOpenMatchCancelled?: (match: Match) => Promise<void>;
  onModForceCancel?: (params: {
    guildId: string;
    actorDiscordId: string;
    actorRoleIds: readonly string[];
    isGuildOwner?: boolean;
    channelId: string;
    matchCode?: string;
  }) => Promise<
    | { handled: false }
    | { handled: true; matchCode: string; threadId: string | null; ticketClosed?: boolean }
  >;
}

export function createMatchCommands(
  matchmakingService: MatchmakingService,
  hooks: MatchCommandHooks = {},
): HybridCommandDefinition[] {
  const createMatchCommand: HybridCommandDefinition = {
    name: '1vs1-create',
    aliases: ['play'],
    description: 'open a new 1v1 match',
    accessLevel: 'VERIFIED_PLAYER',
    options: [
      {
        name: 'ability',
        description: 'ability to play (F2P or P2W)',
        type: 'string',
        required: true,
        autocomplete: true,
      },
      {
        name: 'mode',
        description: 'matchup type (F2P vs F2P, P2W vs P2W, or P2W vs F2P)',
        type: 'string',
        required: false,
        choices: [
          { name: 'F2P vs F2P', value: 'F2P_VS_F2P' },
          { name: 'P2W vs P2W', value: 'P2W_VS_P2W' },
          { name: 'P2W vs F2P', value: 'P2W_VS_F2P' },
        ],
      },
      {
        name: 'opponent_ability',
        description: 'optional second ability for P2W vs F2P',
        type: 'string',
        required: false,
        autocomplete: true,
      },
    ],
    async autocomplete(ctx) {
      if (
        ctx.focusedOptionName === 'ability' ||
        ctx.focusedOptionName === 'opponent_ability'
      ) {
        return matchmakingService.autocompleteAbilities(
          ctx.guildId,
          ctx.focusedValue,
        );
      }
      return [];
    },
    async execute(ctx) {
      const abilityInput = String(ctx.args.ability ?? '');
      const matchMode =
        typeof ctx.args.mode === 'string' && ctx.args.mode.trim().length > 0
          ? ctx.args.mode.trim()
          : undefined;
      const opponentAbilityInput =
        typeof ctx.args.opponent_ability === 'string' &&
        ctx.args.opponent_ability.trim().length > 0
          ? ctx.args.opponent_ability.trim()
          : undefined;
      const created = await matchmakingService.createMatchRequest({
        guildId: ctx.guildId,
        creatorDiscordId: ctx.actorDiscordId,
        abilityInput,
        matchMode,
        opponentAbilityInput,
        channelId: ctx.channelId,
      });

      const sent = await ctx.reply({
        embeds: [
          buildSearchRequestEmbed({
            match: created.match,
            creator: created.creatorStats,
          }),
        ],
        components: buildSearchRequestButtons(created.match.matchCode, false),
      });

      if (sent?.messageId) {
        await matchmakingService.attachSearchMessage(
          created.match.id,
          ctx.channelId,
          sent.messageId,
        );
      }
    },
  };

  const joinMatchCommand: HybridCommandDefinition = {
    name: '1vs1-join',
    aliases: ['join'],
    description: 'join an open 1v1 match',
    accessLevel: 'VERIFIED_PLAYER',
    options: [
      {
        name: 'match_id',
        description: '10-digit match id',
        type: 'string',
        required: true,
      },
    ],
    async execute(ctx) {
      const matchCode = String(ctx.args.match_id ?? '').trim();
      const joined = await matchmakingService.joinMatch({
        guildId: ctx.guildId,
        matchCode,
        joinerDiscordId: ctx.actorDiscordId,
      });

      const threadId = hooks.onMatchJoined
        ? await hooks.onMatchJoined(joined, ctx.channelId)
        : null;

      await ctx.reply({
        content: threadId
          ? `joined match \`${joined.match.matchCode}\` vs <@${joined.match.playerADiscordId}>, head into <#${threadId}>`
          : `joined match \`${joined.match.matchCode}\` vs <@${joined.match.playerADiscordId}> (ability: **${joined.match.abilityName}**)`,
      });
    },
  };

  const cancelMatchCommand: HybridCommandDefinition = {
    name: '1vs1-cancel',
    aliases: ['cancel'],
    description: 'cancel your open 1v1',
    accessLevel: 'VERIFIED_PLAYER',
    options: [
      {
        name: 'match_id',
        description: 'optional 10-digit match id',
        type: 'string',
        required: false,
      },
    ],
    async execute(ctx) {
      const matchCode =
        typeof ctx.args.match_id === 'string' && ctx.args.match_id.trim().length > 0
          ? ctx.args.match_id.trim()
          : undefined;

      // Moderator+ force-cancel capability (COI-protected in hook)
      if (hooks.onModForceCancel) {
        const modRes = await hooks.onModForceCancel({
          guildId: ctx.guildId,
          actorDiscordId: ctx.actorDiscordId,
          actorRoleIds: ctx.actorRoleIds,
          isGuildOwner:
            Boolean(ctx.guildOwnerId) && ctx.actorDiscordId === ctx.guildOwnerId,
          channelId: ctx.channelId,
          matchCode,
        });
        if (modRes.handled) {
          await ctx.reply({
            content: `⚖️ Moderator force-cancelled match \`${modRes.matchCode}\` (0 ELO change)${modRes.threadId ? ` (<#${modRes.threadId}>)` : ''}${modRes.ticketClosed ? ' and closed the linked dispute ticket.' : '.'}`,
            ephemeral: true,
          });
          return;
        }
      }

      if (matchCode) {
        const existing = await matchmakingService.findMatchByCode(ctx.guildId, matchCode);
        if (existing && (existing.status === 'DISPUTED' || existing.status === 'UNDER_REVIEW')) {
          await ctx.reply({
            content: `Match \`${existing.matchCode}\` is **DISPUTED** and awaiting moderator resolution via \`/ticket1v1close\`. It does **not** block you from queuing or starting a new 1v1 match!`,
            ephemeral: true,
          });
          return;
        }
        if (
          existing &&
          existing.status === 'IN_PROGRESS' &&
          existing.threadId &&
          existing.playerADiscordId !== existing.playerBDiscordId
        ) {
          const res = await matchmakingService.requestMutualCancel({
            guildId: ctx.guildId,
            matchCode: existing.matchCode,
            actorDiscordId: ctx.actorDiscordId,
          });
          if (res.bothAgreed) {
            await ctx.reply({
              content: `Both players agreed — match \`${existing.matchCode}\` has been cancelled (0 ELO change).`,
              ephemeral: true,
            });
          } else {
            const other =
              existing.playerADiscordId === ctx.actorDiscordId
                ? existing.playerBDiscordId
                : existing.playerADiscordId;
            await ctx.reply({
              content: `Mutual cancel vote recorded for match \`${existing.matchCode}\` (${existing.threadId ? `<#${existing.threadId}>` : 'thread'}). Waiting on <@${other}> to also click **Mutual Cancel** or run \`/1vs1-cancel match_id:${existing.matchCode}\`.`,
              ephemeral: true,
            });
          }
          return;
        }
      }

      const cancelled = await matchmakingService.leaveOpenMatch({
        guildId: ctx.guildId,
        matchCode,
        actorDiscordId: ctx.actorDiscordId,
      });

      if (hooks.onOpenMatchCancelled) {
        await hooks.onOpenMatchCancelled(cancelled).catch(() => undefined);
      }

      await ctx.reply({
        content: `cancelled open match \`${cancelled.matchCode}\``,
        ephemeral: true,
      });
    },
  };

  const resultsCommand: HybridCommandDefinition = {
    name: '1vs1-results',
    aliases: ['results', 'res', 'score'],
    description: 'post your 1v1 score',
    accessLevel: 'VERIFIED_PLAYER',
    options: [
      {
        name: 'match_id',
        description: '10-digit match id',
        type: 'string',
        required: true,
        autocomplete: true,
      },
      {
        name: 'score',
        description: '3-round score (3-0 or 2-1 only, no draws)',
        type: 'string',
        required: true,
        choices: [
          { name: '3-0', value: '3-0' },
          { name: '2-1', value: '2-1' },
        ],
      },
      {
        name: 'winner',
        description: 'who won the match',
        type: 'user',
        required: true,
      },
      {
        name: 'video_url',
        description: 'optional medal.tv or youtube clip link',
        type: 'string',
        required: false,
      },
    ],
    async autocomplete(ctx) {
      if (ctx.focusedOptionName === 'match_id') {
        return matchmakingService.autocompleteActiveMatches(
          ctx.guildId,
          ctx.actorDiscordId,
          ctx.focusedValue,
        );
      }
      return [];
    },
    async execute(ctx) {
      const matchCode = String(ctx.args.match_id ?? '').trim();
      const scoreInput = String(ctx.args.score ?? '').trim();
      const winnerDiscordId =
        typeof ctx.args.winner === 'string' && ctx.args.winner.length > 0
          ? ctx.args.winner
          : null;
      const videoUrl =
        typeof ctx.args.video_url === 'string' && ctx.args.video_url.length > 0
          ? ctx.args.video_url
          : null;

      const submitted = await matchmakingService.submitResult({
        guildId: ctx.guildId,
        matchCode,
        submitterDiscordId: ctx.actorDiscordId,
        scoreInput,
        winnerDiscordId,
        videoUrl,
      });

      if (submitted.frozenUnderReview) {
        await ctx.reply({
          content: `match \`${submitted.match.matchCode}\` frozen for review, took under 90s (${submitted.speedDurationSeconds ?? 0}s). keep ur clips ready for a mod`,
          embeds: [
            buildMatchResultEmbed({
              match: submitted.match,
              playerA: submitted.playerA,
              playerB: submitted.playerB,
              deltaA: submitted.previewDeltaA,
              deltaB: submitted.previewDeltaB,
              eloAfterA: submitted.previewEloAfterA,
              eloAfterB: submitted.previewEloAfterB,
              rankAfterA: submitted.previewRankAfterA,
              rankAfterB: submitted.previewRankAfterB,
              state: 'DISPUTED',
            }),
          ],
          components: buildMatchResultButtons(submitted.match.matchCode, true),
        });
        return;
      }

      const unixDeadline = submitted.confirmDeadlineAt
        ? Math.floor(submitted.confirmDeadlineAt.getTime() / 1000)
        : Math.floor(Date.now() / 1000);

      await ctx.reply({
        content: `results posted, waiting on <@${submitted.opponentDiscordId}> to confirm (<t:${unixDeadline}:R>)`,
        embeds: [
          buildMatchResultEmbed({
            match: submitted.match,
            playerA: submitted.playerA,
            playerB: submitted.playerB,
            deltaA: submitted.previewDeltaA,
            deltaB: submitted.previewDeltaB,
            eloAfterA: submitted.previewEloAfterA,
            eloAfterB: submitted.previewEloAfterB,
            rankAfterA: submitted.previewRankAfterA,
            rankAfterB: submitted.previewRankAfterB,
            state: 'PENDING',
            confirmDeadlineAt: submitted.confirmDeadlineAt,
            opponentDiscordId: submitted.opponentDiscordId,
          }),
        ],
        components: buildMatchResultButtons(submitted.match.matchCode, false),
      });
    },
  };

  const confirmResultCommand: HybridCommandDefinition = {
    name: '1vs1-confirm',
    aliases: ['confirm'],
    description: 'confirm pending 1v1 score',
    accessLevel: 'VERIFIED_PLAYER',
    options: [
      {
        name: 'match_id',
        description: '10-digit match id',
        type: 'string',
        required: true,
        autocomplete: true,
      },
      {
        name: 'video_url',
        description: 'optional medal.tv or youtube clip (needed if video check triggered)',
        type: 'string',
        required: false,
      },
    ],
    async autocomplete(ctx) {
      if (ctx.focusedOptionName === 'match_id') {
        return matchmakingService.autocompleteActiveMatches(
          ctx.guildId,
          ctx.actorDiscordId,
          ctx.focusedValue,
        );
      }
      return [];
    },
    async execute(ctx) {
      const matchCode = String(ctx.args.match_id ?? '').trim();
      const videoUrl =
        typeof ctx.args.video_url === 'string' && ctx.args.video_url.length > 0
          ? ctx.args.video_url
          : null;

      const confirmed = await matchmakingService.confirmResult({
        guildId: ctx.guildId,
        matchCode,
        confirmerDiscordId: ctx.actorDiscordId,
        videoUrl,
      });

      await ctx.reply({
        content: `match \`${confirmed.match.matchCode}\` confirmed and elo updated`,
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
        components: buildMatchResultButtons(confirmed.match.matchCode, true),
      });
    },
  };

  const reportMatchCommand: HybridCommandDefinition = {
    name: '1vs1-report',
    description: 'dispute a 1v1 and pause timer',
    accessLevel: 'VERIFIED_PLAYER',
    options: [
      {
        name: 'match_id',
        description: '10-digit match id',
        type: 'string',
        required: true,
        autocomplete: true,
      },
      {
        name: 'reason',
        description: 'short note on what happened',
        type: 'string',
        required: false,
        rest: true,
      },
    ],
    async autocomplete(ctx) {
      if (ctx.focusedOptionName === 'match_id') {
        return matchmakingService.autocompleteReportableMatches(
          ctx.guildId,
          ctx.actorDiscordId,
          ctx.focusedValue,
          ctx.actorRoleIds,
        );
      }
      return [];
    },
    async execute(ctx) {
      const matchCode = String(ctx.args.match_id ?? '').trim();
      const reason =
        typeof ctx.args.reason === 'string' ? ctx.args.reason : undefined;

      const reported = await matchmakingService.reportMatch({
        guildId: ctx.guildId,
        matchCode,
        reporterDiscordId: ctx.actorDiscordId,
        reporterRoleIds: ctx.actorRoleIds,
        reason,
      });

      await ctx.reply({
        content: `match \`${reported.match.matchCode}\` frozen as disputed (30m timer paused, ticket \`${reported.ticket.ticketCode}\` created). keep ur medal/yt clips ready for a mod`,
        ephemeral: true,
      });
    },
  };

  const disconnectRedoCommand: HybridCommandDefinition = {
    name: 'match-disconnect',
    aliases: ['dc'],
    description: 'report a disconnect with clip',
    accessLevel: 'VERIFIED_PLAYER',
    options: [
      {
        name: 'match_id',
        description: '10-digit match id',
        type: 'string',
        required: true,
        autocomplete: true,
      },
      {
        name: 'round',
        description: 'round number that disconnected (1, 2, or 3)',
        type: 'integer',
        required: true,
      },
      {
        name: 'video_url',
        description: 'medal.tv or youtube clip showing the disconnect',
        type: 'string',
        required: true,
      },
    ],
    async autocomplete(ctx) {
      if (ctx.focusedOptionName === 'match_id') {
        return matchmakingService.autocompleteActiveMatches(
          ctx.guildId,
          ctx.actorDiscordId,
          ctx.focusedValue,
        );
      }
      return [];
    },
    async execute(ctx) {
      const matchCode = String(ctx.args.match_id ?? '').trim();
      const roundNumber = Number(ctx.args.round);
      const videoUrl = String(ctx.args.video_url ?? '').trim();

      const res = await matchmakingService.claimDisconnectRedo({
        guildId: ctx.guildId,
        matchCode,
        claimedByDiscordId: ctx.actorDiscordId,
        roundNumber,
        videoUrl,
      });

      if (res.triggeredForfeit && res.forfeit) {
        const banUnix = Math.floor(
          res.forfeit.queueBan.expiresAt.getTime() / 1000,
        );
        await ctx.reply({
          content: `2nd disconnect by <@${ctx.actorDiscordId}> in match \`${res.match.matchCode}\` -> auto forfeit (0-3) to <@${res.forfeit.winnerDiscordId}>. offender queue banned until <t:${banUnix}:R>`,
        });
        return;
      }

      await ctx.reply({
        content: `disconnect redo logged for <@${ctx.actorDiscordId}> on **round ${res.roundNumber}** of match \`${res.match.matchCode}\` (1/1 used). replay only round ${res.roundNumber}, earlier rounds stay locked\nproof: ${res.videoUrl}`,
      });
    },
  };

  return [
    createMatchCommand,
    joinMatchCommand,
    cancelMatchCommand,
    resultsCommand,
    confirmResultCommand,
    reportMatchCommand,
    disconnectRedoCommand,
  ];
}
