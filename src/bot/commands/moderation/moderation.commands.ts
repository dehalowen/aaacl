import { EmbedBuilder } from 'discord.js';
import type { IntegrityFlagStatus, TicketCategory } from '@prisma/client';
import type { HybridCommandDefinition } from '../types.js';
import { formatSignedElo } from '../../../modules/elo/aacl-elo-calculator.js';
import { formatCasualRank } from '../../../modules/matches/match-embeds.js';
import {
  buildRobloxProfileUrl,
  calculateAccountAgeDays,
} from '../../../modules/verification/verification.service.js';
import type {
  TicketCreatedResult,
  TicketService,
} from '../../../modules/tickets/ticket.service.js';
import type {
  MatchResolveAction,
  ModerationService,
} from '../../../modules/moderation/moderation.service.js';

export interface TicketCommandHooks {
  onTicketCreated?: (
    created: TicketCreatedResult,
    channelId: string,
  ) => Promise<string | null>;
  onTicketClosed?: (threadId: string) => Promise<void>;
}

export function createPhase5Commands(params: {
  ticketService: TicketService;
  moderationService: ModerationService;
  ticketHooks?: TicketCommandHooks;
}): HybridCommandDefinition[] {
  const { ticketService, moderationService, ticketHooks = {} } = params;

  const ticketCreateCommand: HybridCommandDefinition = {
    name: 'ticket-create',
    aliases: ['ticket', 'report'],
    description: 'open a mod ticket',
    accessLevel: 'PUBLIC',
    options: [
      {
        name: 'category',
        description: 'type of issue',
        type: 'string',
        required: true,
        choices: [
          { name: 'Match Dispute', value: 'MATCH_DISPUTE' },
          { name: 'Leaver Report', value: 'LEAVER_REPORT' },
          { name: 'Wrong Ability', value: 'WRONG_ABILITY' },
          { name: 'Disconnect Proof', value: 'DISCONNECT_PROOF' },
          { name: 'Exploit / Cheat', value: 'EXPLOIT_REPORT' },
          { name: 'Win Trading', value: 'WIN_TRADING' },
          { name: 'Clan Jumping / Harassment', value: 'CLAN_JUMPING' },
          { name: 'Extreme Passivity / Stalling', value: 'OTHER' },
        ],
      },
      {
        name: 'description',
        description: 'short note on what happened',
        type: 'string',
        required: true,
      },
      {
        name: 'match_id',
        description: 'optional 10-digit match id',
        type: 'string',
        required: false,
      },
      {
        name: 'member',
        description: 'optional player ur reporting',
        type: 'user',
        required: false,
      },
    ],
    async execute(ctx) {
      const category = String(ctx.args.category ?? 'MATCH_DISPUTE') as TicketCategory;
      const description = String(ctx.args.description ?? '');
      const matchCode =
        typeof ctx.args.match_id === 'string' && ctx.args.match_id.trim()
          ? ctx.args.match_id.trim()
          : null;
      const againstDiscordId =
        typeof ctx.args.member === 'string' && ctx.args.member.trim()
          ? ctx.args.member.trim()
          : null;

      const created = await ticketService.createTicket({
        guildId: ctx.guildId,
        openerDiscordId: ctx.actorDiscordId,
        category,
        description,
        matchCode,
        againstDiscordId,
      });

      const threadId = ticketHooks.onTicketCreated
        ? await ticketHooks.onTicketCreated(created, ctx.channelId)
        : null;

      const freezeNote = created.matchFrozen
        ? ` match \`${created.linkedMatch?.matchCode}\` is frozen and the 30m timer is paused.`
        : '';

      await ctx.reply({
        content: `ticket \`${created.ticket.ticketCode}\` opened${threadId ? ` in <#${threadId}>` : ''}, mods will check it soon.${freezeNote}`,
        ephemeral: true,
      });
    },
  };

  const ticketProofCommand: HybridCommandDefinition = {
    name: 'ticket-proof',
    description: 'attach a medal.tv or youtube recording link to an open ticket',
    accessLevel: 'PUBLIC',
    options: [
      {
        name: 'ticket_id',
        description: 'ticket code (e.g. TKT-123456)',
        type: 'string',
        required: true,
      },
      {
        name: 'video_url',
        description: 'medal.tv or youtube clip url',
        type: 'string',
        required: true,
      },
    ],
    async execute(ctx) {
      const ticketCode = String(ctx.args.ticket_id ?? '');
      const videoUrl = String(ctx.args.video_url ?? '');

      const saved = await ticketService.submitTicketProof({
        guildId: ctx.guildId,
        ticketCode,
        submitterDiscordId: ctx.actorDiscordId,
        submitterRoleIds: ctx.actorRoleIds,
        videoUrl,
      });

      await ctx.reply({
        content: `clip added to ticket \`${saved.ticket.ticketCode}\`: ${saved.videoUrl}`,
      });
    },
  };

  const ticketClaimCommand: HybridCommandDefinition = {
    name: 'ticket-claim',
    description: 'claim an open mod ticket',
    accessLevel: 'MODERATOR',
    sensitiveStaffOnly: true,
    options: [
      {
        name: 'ticket_id',
        description: 'ticket code (e.g. TKT-123456)',
        type: 'string',
        required: true,
      },
    ],
    async execute(ctx) {
      const ticketCode = String(ctx.args.ticket_id ?? '');
      const claimed = await ticketService.claimTicket({
        guildId: ctx.guildId,
        ticketCode,
        actor: {
          discordId: ctx.actorDiscordId,
          roleIds: ctx.actorRoleIds,
        },
      });
      await ctx.reply({
        content: `claimed ticket \`${claimed.ticketCode}\``,
        ephemeral: true,
      });
    },
  };

  const ticketCloseCommand: HybridCommandDefinition = {
    name: 'ticket-close',
    description: 'close a mod ticket with a summary reason',
    accessLevel: 'MODERATOR',
    sensitiveStaffOnly: true,
    options: [
      {
        name: 'ticket_id',
        description: 'ticket code (e.g. TKT-123456)',
        type: 'string',
        required: true,
      },
      {
        name: 'reason',
        description: 'mandatory close summary',
        type: 'string',
        required: true,
        rest: true,
      },
    ],
    async execute(ctx) {
      const ticketCode = String(ctx.args.ticket_id ?? '');
      const reason = String(ctx.args.reason ?? '');
      const closed = await ticketService.closeTicket({
        guildId: ctx.guildId,
        ticketCode,
        actor: {
          discordId: ctx.actorDiscordId,
          roleIds: ctx.actorRoleIds,
        },
        reason,
      });

      if (closed.threadId && ticketHooks.onTicketClosed) {
        await ticketHooks.onTicketClosed(closed.threadId).catch(() => undefined);
      }

      await ctx.reply({
        content: `closed ticket \`${closed.ticketCode}\` (${reason})`,
        ephemeral: true,
      });
    },
  };

  const matchResolveCommand: HybridCommandDefinition = {
    name: 'match-resolve',
    description: 'resolve a disputed or under-review match (enforce score, void, or forfeit)',
    accessLevel: 'MODERATOR',
    sensitiveStaffOnly: true,
    options: [
      {
        name: 'match_id',
        description: '10-digit disputed or under-review match id',
        type: 'string',
        required: true,
        autocomplete: true,
      },
      {
        name: 'action',
        description: 'resolution action',
        type: 'string',
        required: true,
        choices: [
          { name: 'Enforce Score', value: 'enforce_score' },
          { name: 'Void Match (0 Elo)', value: 'void' },
          { name: 'Void Completed Match (Reverse Elo)', value: 'void_completed' },
          { name: 'Forfeit Player A', value: 'forfeit_a' },
          { name: 'Forfeit Player B', value: 'forfeit_b' },
        ],
      },
      {
        name: 'reason',
        description: 'mandatory audit reason',
        type: 'string',
        required: true,
      },
      {
        name: 'score',
        description: '3-round score (required for enforce_score)',
        type: 'string',
        required: false,
        choices: [
          { name: '3-0', value: '3-0' },
          { name: '2.5-0.5', value: '2.5-0.5' },
          { name: '2-1', value: '2-1' },
          { name: '1.5-1.5', value: '1.5-1.5' },
        ],
      },
      {
        name: 'winner',
        description: 'winner (for enforce_score non-draw)',
        type: 'user',
        required: false,
      },
      {
        name: 'queue_ban_hours',
        description: 'optional queue ban hours for forfeit (default 2h)',
        type: 'integer',
        required: false,
      },
    ],
    async autocomplete(ctx) {
      if (ctx.focusedOptionName === 'match_id') {
        return moderationService.autocompleteReviewableMatches(
          ctx.guildId,
          ctx.focusedValue,
        );
      }
      return [];
    },
    async execute(ctx) {
      const matchCode = String(ctx.args.match_id ?? '').trim();
      const action = String(ctx.args.action ?? '') as MatchResolveAction;
      const reason = String(ctx.args.reason ?? '');
      const scoreInput =
        typeof ctx.args.score === 'string' ? ctx.args.score : null;
      const winnerDiscordId =
        typeof ctx.args.winner === 'string' ? ctx.args.winner : null;
      const queueBanHours =
        typeof ctx.args.queue_ban_hours === 'number'
          ? ctx.args.queue_ban_hours
          : null;

      const res = await moderationService.resolveMatch({
        guildId: ctx.guildId,
        actor: {
          discordId: ctx.actorDiscordId,
          roleIds: ctx.actorRoleIds,
        },
        matchCode,
        action,
        reason,
        scoreInput,
        winnerDiscordId,
        queueBanHours,
      });

      const details =
        res.action === 'void'
          ? 'voided (0 elo)'
          : res.action === 'void_completed' && res.reversal
            ? `voided & reversed (p1 ${formatSignedElo(res.reversal.revertedDeltaA)} -> ${res.reversal.eloAfterA} / p2 ${formatSignedElo(res.reversal.revertedDeltaB)} -> ${res.reversal.eloAfterB})`
            : res.eloOutcome
              ? `p1 ${formatSignedElo(res.eloOutcome.deltaA)} / p2 ${formatSignedElo(res.eloOutcome.deltaB)}`
              : 'resolved';

      const banNote = res.queueBan
        ? ` | offender queue banned until <t:${Math.floor(res.queueBan.expiresAt.getTime() / 1000)}:R>`
        : '';

      await ctx.reply({
        content: `resolved match \`${res.match.matchCode}\` (${res.action}): ${details}${banNote}`,
        ephemeral: true,
      });
    },
  };

  const queueBanCommand: HybridCommandDefinition = {
    name: 'queue-ban',
    description: 'queue ban a player from 1v1 matchmaking (bot-only rbac)',
    accessLevel: 'MODERATOR',
    sensitiveStaffOnly: true,
    options: [
      { name: 'member', description: 'target player', type: 'user', required: true },
      {
        name: 'duration_hours',
        description: 'ban length in hours',
        type: 'integer',
        required: true,
      },
      {
        name: 'reason',
        description: 'mandatory audit reason',
        type: 'string',
        required: true,
        rest: true,
      },
    ],
    async execute(ctx) {
      const targetDiscordId = String(ctx.args.member ?? '');
      const durationHours = Number(ctx.args.duration_hours);
      const reason = String(ctx.args.reason ?? '');

      const ban = await moderationService.issueQueueBan({
        guildId: ctx.guildId,
        actor: {
          discordId: ctx.actorDiscordId,
          roleIds: ctx.actorRoleIds,
        },
        targetDiscordId,
        durationHours,
        reason,
      });

      const unix = Math.floor(ban.expiresAt.getTime() / 1000);
      await ctx.reply({
        content: `queue banned <@${targetDiscordId}> for ${durationHours}h (expires <t:${unix}:R>) | reason: ${ban.reason}`,
        ephemeral: true,
      });
    },
  };

  const queueUnbanCommand: HybridCommandDefinition = {
    name: 'queue-unban',
    description: 'remove active 1v1 queue bans from a player',
    accessLevel: 'MODERATOR',
    sensitiveStaffOnly: true,
    options: [
      { name: 'member', description: 'target player', type: 'user', required: true },
      {
        name: 'reason',
        description: 'mandatory audit reason',
        type: 'string',
        required: true,
        rest: true,
      },
    ],
    async execute(ctx) {
      const targetDiscordId = String(ctx.args.member ?? '');
      const reason = String(ctx.args.reason ?? '');

      const count = await moderationService.revokeQueueBan({
        guildId: ctx.guildId,
        actor: {
          discordId: ctx.actorDiscordId,
          roleIds: ctx.actorRoleIds,
        },
        targetDiscordId,
        reason,
      });

      await ctx.reply({
        content:
          count > 0
            ? `removed ${count} active queue ban(s) for <@${targetDiscordId}>`
            : `<@${targetDiscordId}> had no active queue ban`,
        ephemeral: true,
      });
    },
  };

  const pairLockCommand: HybridCommandDefinition = {
    name: 'pair-lock',
    description: 'block two specific players from matching each other for N days',
    accessLevel: 'MODERATOR',
    sensitiveStaffOnly: true,
    options: [
      { name: 'player_a', description: 'first player', type: 'user', required: true },
      { name: 'player_b', description: 'second player', type: 'user', required: true },
      { name: 'days', description: 'lock duration in days (1-90)', type: 'integer', required: true },
      {
        name: 'reason',
        description: 'mandatory audit reason',
        type: 'string',
        required: true,
        rest: true,
      },
    ],
    async execute(ctx) {
      const playerADiscordId = String(ctx.args.player_a ?? '');
      const playerBDiscordId = String(ctx.args.player_b ?? '');
      const days = Number(ctx.args.days);
      const reason = String(ctx.args.reason ?? '');

      const lock = await moderationService.createPairLock({
        guildId: ctx.guildId,
        actor: {
          discordId: ctx.actorDiscordId,
          roleIds: ctx.actorRoleIds,
        },
        playerADiscordId,
        playerBDiscordId,
        days,
        reason,
      });

      const unix = Math.floor(lock.expiresAt.getTime() / 1000);
      await ctx.reply({
        content: `pair locked <@${playerADiscordId}> & <@${playerBDiscordId}> for ${days}d (expires <t:${unix}:R>)`,
        ephemeral: true,
      });
    },
  };

  const pairUnlockCommand: HybridCommandDefinition = {
    name: 'pair-unlock',
    description: 'remove an active pair lock between two players',
    accessLevel: 'MODERATOR',
    sensitiveStaffOnly: true,
    options: [
      { name: 'player_a', description: 'first player', type: 'user', required: true },
      { name: 'player_b', description: 'second player', type: 'user', required: true },
      {
        name: 'reason',
        description: 'mandatory audit reason',
        type: 'string',
        required: true,
        rest: true,
      },
    ],
    async execute(ctx) {
      const playerADiscordId = String(ctx.args.player_a ?? '');
      const playerBDiscordId = String(ctx.args.player_b ?? '');
      const reason = String(ctx.args.reason ?? '');

      const count = await moderationService.revokePairLock({
        guildId: ctx.guildId,
        actor: {
          discordId: ctx.actorDiscordId,
          roleIds: ctx.actorRoleIds,
        },
        playerADiscordId,
        playerBDiscordId,
        reason,
      });

      await ctx.reply({
        content:
          count > 0
            ? `removed ${count} active pair lock(s) between <@${playerADiscordId}> & <@${playerBDiscordId}>`
            : `no active pair lock between <@${playerADiscordId}> & <@${playerBDiscordId}>`,
        ephemeral: true,
      });
    },
  };

  const alertsCommand: HybridCommandDefinition = {
    name: 'alerts',
    description: 'list anti-abuse integrity alerts for mod review',
    accessLevel: 'MODERATOR',
    sensitiveStaffOnly: true,
    options: [
      {
        name: 'status',
        description: 'filter by status (default OPEN)',
        type: 'string',
        required: false,
        choices: [
          { name: 'Open', value: 'OPEN' },
          { name: 'Reviewed', value: 'REVIEWED' },
          { name: 'Dismissed', value: 'DISMISSED' },
          { name: 'Actioned', value: 'ACTIONED' },
        ],
      },
    ],
    async execute(ctx) {
      const status =
        typeof ctx.args.status === 'string'
          ? (ctx.args.status as IntegrityFlagStatus)
          : 'OPEN';

      const flags = await moderationService.listAlerts({
        guildId: ctx.guildId,
        actor: {
          discordId: ctx.actorDiscordId,
          roleIds: ctx.actorRoleIds,
        },
        status,
      });

      const lines =
        flags.length === 0
          ? [`no ${status.toLowerCase()} integrity alerts right now`]
          : flags.map(
              (f) =>
                `• \`${f.id}\` | **${f.flagType}** (${f.severity}) | <@${f.primaryDiscordId}>${f.secondaryDiscordId ? ` & <@${f.secondaryDiscordId}>` : ''} — ${f.summary}`,
            );

      const embed = new EmbedBuilder()
        .setTitle(`integrity alerts (${status.toLowerCase()})`)
        .setColor(0xf39c12)
        .setDescription(lines.join('\n').slice(0, 4000))
        .setTimestamp();

      await ctx.reply({ embeds: [embed], ephemeral: true });
    },
  };

  const alertResolveCommand: HybridCommandDefinition = {
    name: 'alert-resolve',
    description: 'mark an integrity alert reviewed, dismissed, or actioned',
    accessLevel: 'MODERATOR',
    sensitiveStaffOnly: true,
    options: [
      { name: 'alert_id', description: 'alert id from /alerts', type: 'string', required: true },
      {
        name: 'status',
        description: 'new status',
        type: 'string',
        required: true,
        choices: [
          { name: 'Reviewed', value: 'REVIEWED' },
          { name: 'Dismissed', value: 'DISMISSED' },
          { name: 'Actioned', value: 'ACTIONED' },
        ],
      },
      {
        name: 'note',
        description: 'mandatory review note',
        type: 'string',
        required: true,
        rest: true,
      },
    ],
    async execute(ctx) {
      const alertId = String(ctx.args.alert_id ?? '').trim();
      const status = String(ctx.args.status ?? 'REVIEWED') as
        | 'REVIEWED'
        | 'DISMISSED'
        | 'ACTIONED';
      const note = String(ctx.args.note ?? '');

      const updated = await moderationService.resolveAlert({
        guildId: ctx.guildId,
        actor: {
          discordId: ctx.actorDiscordId,
          roleIds: ctx.actorRoleIds,
        },
        alertId,
        status,
        note,
      });

      await ctx.reply({
        content: `alert \`${updated.id}\` marked \`${updated.status}\``,
        ephemeral: true,
      });
    },
  };

  const playerInvestigateCommand: HybridCommandDefinition = {
    name: 'player-investigate',
    aliases: ['investigate', 'inv'],
    description: 'view private staff player dossier',
    accessLevel: 'MODERATOR',
    sensitiveStaffOnly: true,
    options: [
      { name: 'member', description: 'player to investigate', type: 'user', required: true },
    ],
    async execute(ctx) {
      const targetDiscordId = String(ctx.args.member ?? '');
      const dossier = await moderationService.investigatePlayer({
        guildId: ctx.guildId,
        actor: {
          discordId: ctx.actorDiscordId,
          roleIds: ctx.actorRoleIds,
        },
        targetDiscordId,
      });

      const p = dossier.summary.profile;
      const rbxLine =
        p.isVerified && p.robloxUserId && p.robloxUsername
          ? `[@${p.robloxUsername}](${buildRobloxProfileUrl(p.robloxUserId)}) (\`${p.robloxUserId}\`) | age: ${
              p.robloxAccountCreatedAt
                ? `${calculateAccountAgeDays(p.robloxAccountCreatedAt, new Date())}d`
                : 'unknown'
            }`
          : 'unverified';

      const oppLines =
        dossier.frequentOpponents.length === 0
          ? 'none in last 7d'
          : dossier.frequentOpponents
              .map(
                (o) =>
                  `<@${o.opponentDiscordId}>: ${o.matches24h} (24h) / ${o.matches7d} (7d)`,
              )
              .join('\n');

      const banLines =
        dossier.queueBans.length === 0
          ? 'none'
          : dossier.queueBans
              .map((b) => {
                const active = !b.revokedAt && b.expiresAt > new Date();
                return `${active ? 'ACTIVE' : 'past'} (${b.reason})`;
              })
              .join('\n');

      const lockLines =
        dossier.activePairLocks.length === 0
          ? 'none'
          : dossier.activePairLocks
              .map((l) => {
                const other =
                  l.playerLowDiscordId === targetDiscordId
                    ? l.playerHighDiscordId
                    : l.playerLowDiscordId;
                return `<@${other}> until <t:${Math.floor(l.expiresAt.getTime() / 1000)}:R>`;
              })
              .join('\n');

      const flagLines =
        dossier.integrityFlags.length === 0
          ? 'none'
          : dossier.integrityFlags
              .slice(0, 5)
              .map((f) => `\`${f.flagType}\` (${f.status})`)
              .join(', ');

      const ticketLines =
        dossier.tickets.length === 0
          ? 'none'
          : dossier.tickets
              .map((t) => `\`${t.ticketCode}\` (${t.category}, ${t.status})`)
              .join(', ');

      const embed = new EmbedBuilder()
        .setTitle('staff player dossier')
        .setColor(0xe67e22)
        .setDescription(`<@${targetDiscordId}>`)
        .addFields(
          { name: 'Roblox', value: rbxLine, inline: false },
          {
            name: 'Elo & Rank',
            value: `${p.elo} (${formatCasualRank(dossier.summary.currentRank)}) | peak ${p.peakElo} | today ${formatSignedElo(dossier.summary.eloEarnedToday)}`,
            inline: false,
          },
          {
            name: 'Record',
            value: `${p.wins}W-${p.losses}L-${p.draws}D (ratio ${dossier.summary.winLossRatio})`,
            inline: true,
          },
          { name: 'Top Opponents', value: oppLines, inline: false },
          { name: 'Queue Bans', value: banLines, inline: true },
          { name: 'Active Pair Locks', value: lockLines, inline: true },
          { name: 'Integrity Flags', value: flagLines, inline: false },
          { name: 'Recent Tickets', value: ticketLines, inline: false },
        )
        .setTimestamp();

      await ctx.reply({ embeds: [embed], ephemeral: true });
    },
  };

  const jumpingPenaltyCommand: HybridCommandDefinition = {
    name: 'jumping-penalty',
    description: 'penalize clan jumping (-50 elo + 7d or perm ban)',
    accessLevel: 'MODERATOR',
    sensitiveStaffOnly: true,
    options: [
      { name: 'member', description: 'player who called clans/friends to jump', type: 'user', required: true },
      { name: 'reason', description: 'proof and reason for audit log', type: 'string', required: true },
      {
        name: 'permanent',
        description: 'true for permanent league ban (default false = 7d ban)',
        type: 'boolean',
        required: false,
      },
    ],
    async execute(ctx) {
      const targetDiscordId = String(ctx.args.member ?? '');
      const reason = String(ctx.args.reason ?? '');
      const permanent =
        typeof ctx.args.permanent === 'boolean' ? ctx.args.permanent : false;

      const res = await moderationService.applyClanJumpingPenalty({
        guildId: ctx.guildId,
        actor: {
          discordId: ctx.actorDiscordId,
          roleIds: ctx.actorRoleIds,
        },
        targetDiscordId,
        reason,
        permanent,
      });

      const banText = res.permanent
        ? 'permanent league queue ban'
        : `7d queue ban (until <t:${Math.floor(res.queueBan.expiresAt.getTime() / 1000)}:R>)`;

      await ctx.reply({
        content: `clan jumping penalty applied to <@${targetDiscordId}>: \`${res.eloBefore} -> ${res.eloAfter}\` (${res.eloDelta} elo) + ${banText}`,
        ephemeral: true,
      });
    },
  };

  return [
    ticketCreateCommand,
    ticketProofCommand,
    ticketClaimCommand,
    ticketCloseCommand,
    matchResolveCommand,
    queueBanCommand,
    queueUnbanCommand,
    jumpingPenaltyCommand,
    pairLockCommand,
    pairUnlockCommand,
    alertsCommand,
    alertResolveCommand,
    playerInvestigateCommand,
  ];
}
