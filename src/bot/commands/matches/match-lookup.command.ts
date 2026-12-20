import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  type MessageActionRowComponentBuilder,
} from 'discord.js';
import type { Match, RoundOutcome } from '@prisma/client';
import type { HybridCommandDefinition } from '../types.js';

export interface MatchDossierData {
  match: Match;
  playerARobloxUsername: string | null;
  playerBRobloxUsername: string | null;
  eloBeforeA: number | null;
  eloAfterA: number | null;
  deltaA: number | null;
  eloBeforeB: number | null;
  eloAfterB: number | null;
  deltaB: number | null;
  resolvingModDiscordId: string | null;
  resolutionReason: string | null;
  disputeTicketThreadId: string | null;
  isKingslayer?: boolean;
  isUpset?: boolean;
}

function clampText(text: string, maxLen: number): string {
  return text.length > maxLen ? `${text.slice(0, maxLen - 3)}...` : text;
}

function fmtSigned(delta: number): string {
  return delta > 0 ? `+${delta}` : String(delta);
}

function fmtRound(round: RoundOutcome | null, p1Id: string, p2Id: string | null): string {
  if (!round) return '—';
  if (round === 'DRAW') return '🤝 Draw';
  if (round === 'A') return `<@${p1Id}>`;
  return p2Id ? `<@${p2Id}>` : 'Player 2';
}

function statusMeta(status: Match['status']): { label: string; color: number } {
  switch (status) {
    case 'COMPLETED':
      return { label: '✅ COMPLETED', color: 0x22c55e };
    case 'IN_PROGRESS':
      return { label: '🔥 IN PROGRESS', color: 0x7c3aed };
    case 'PENDING_CONFIRMATION':
      return { label: '⏳ PENDING CONFIRMATION', color: 0xf59e0b };
    case 'UNDER_REVIEW':
      return { label: '⏳ UNDER REVIEW', color: 0xf59e0b };
    case 'DISPUTED':
      return { label: '⚠️ DISPUTED', color: 0xef4444 };
    case 'FORFEITED':
      return { label: '🏳️ FORFEITED', color: 0xe67e22 };
    case 'CANCELLED':
      return { label: '🚫 VOID / CANCELLED', color: 0x64748b };
    case 'OPEN':
    default:
      return { label: '🟢 OPEN', color: 0x3b82f6 };
  }
}

export function buildMatchDossierEmbed(data: MatchDossierData): {
  embed: EmbedBuilder;
  components: ActionRowBuilder<MessageActionRowComponentBuilder>[];
} {
  const { match } = data;
  const meta = statusMeta(match.status);
  const p1Handle = data.playerARobloxUsername ? ` (@${data.playerARobloxUsername})` : '';
  const p2Handle = data.playerBRobloxUsername ? ` (@${data.playerBRobloxUsername})` : '';

  const isSettledVoid = match.status === 'CANCELLED' || match.status === 'OPEN';
  const eloLineA = isSettledVoid
    ? '`0 ELO`'
    : data.eloBeforeA !== null && data.eloAfterA !== null && data.deltaA !== null
      ? `\`${data.eloBeforeA} → ${data.eloAfterA} (${fmtSigned(data.deltaA)})\``
      : data.deltaA !== null
        ? `\`${fmtSigned(data.deltaA)} ELO\``
        : '`Pending`';
  const eloLineB = !match.playerBDiscordId
    ? '`—`'
    : isSettledVoid
      ? '`0 ELO`'
      : data.eloBeforeB !== null && data.eloAfterB !== null && data.deltaB !== null
        ? `\`${data.eloBeforeB} → ${data.eloAfterB} (${fmtSigned(data.deltaB)})\``
        : data.deltaB !== null
          ? `\`${fmtSigned(data.deltaB)} ELO\``
          : '`Pending`';

  const playersValue = clampText(
    [
      `**P1:** <@${match.playerADiscordId}>${p1Handle} — ${eloLineA}`,
      match.playerBDiscordId
        ? `**P2:** <@${match.playerBDiscordId}>${p2Handle} — ${eloLineB}`
        : `**P2:** Waiting for opponent`,
    ].join('\n'),
    1024,
  );

  const modeLabel =
    match.matchMode === 'P2W_VS_P2W'
      ? 'P2W vs P2W'
      : match.matchMode === 'P2W_VS_F2P'
        ? 'P2W vs F2P'
        : 'F2P vs F2P';
  const abilityLine =
    match.opponentAbilityName && match.opponentAbilityName !== match.abilityName
      ? `P1: **${match.abilityName}** vs P2: **${match.opponentAbilityName}**`
      : `Mirror Ability: **${match.abilityName}**`;

  const scoreStr =
    match.pointsA !== null && match.pointsB !== null
      ? `\`${match.pointsA} - ${match.pointsB}\``
      : '`Pending`';

  let winnerLine: string;
  if (match.status === 'CANCELLED') {
    winnerLine = '🚫 **No Winner (Void / Cancelled)**';
  } else if (match.status === 'COMPLETED' || match.status === 'FORFEITED') {
    if (match.winnerDiscordId) {
      winnerLine = `🏆 <@${match.winnerDiscordId}>`;
    } else if (match.pointsA !== null && match.pointsB !== null && match.pointsA === match.pointsB) {
      winnerLine = '🤝 **Draw (1.5 - 1.5)**';
    } else {
      winnerLine = '—';
    }
  } else {
    winnerLine = '⏳ **Not finished yet**';
  }

  // How It Was Won / Resolved ("Nasıl Kazanıldı")
  const resolutionParts: string[] = [];
  if (match.clipReviewStatus === 'REJECTED') {
    resolutionParts.push(
      `🚫 **Clip Rejected & ELO Reversed**${match.clipVerifiedByDiscordId ? ` by <@${match.clipVerifiedByDiscordId}>` : ''}`,
    );
  } else if (match.clipReviewStatus === 'PENDING_MOD_APPROVAL') {
    resolutionParts.push('⏳ **Pending Mod Clip Approval** (ELO held until verified)');
  } else if (match.status === 'CANCELLED') {
    if (data.resolvingModDiscordId) {
      resolutionParts.push(`⚖️ **Moderator Force-Cancel** by <@${data.resolvingModDiscordId}>`);
    } else {
      resolutionParts.push('🤝 **Mutual Cancel** (0 ELO change)');
    }
  } else if (match.status === 'FORFEITED' || match.resultSource === 'CONFIRM_TIMEOUT_FORFEIT' || match.resultSource === 'DISCONNECT_FORFEIT') {
    const loser =
      match.winnerDiscordId === match.playerADiscordId
        ? match.playerBDiscordId
        : match.playerADiscordId;
    resolutionParts.push(
      `🏳️ **Forfeit**${loser ? ` — <@${loser}> forfeited` : ''}`,
    );
  } else if (match.resultSource === 'REFEREE_RESOLVED') {
    resolutionParts.push(
      `⚖️ **Moderator Decision**${data.resolvingModDiscordId ? ` by <@${data.resolvingModDiscordId}>` : ''}`,
    );
  } else if (match.status === 'COMPLETED') {
    resolutionParts.push('✅ **Standard Ranked 1v1 (Clip Verified)**');
  } else {
    resolutionParts.push(`Status: **${meta.label}**`);
  }

  if (data.resolutionReason) {
    resolutionParts.push(`Reason: *${clampText(data.resolutionReason, 300)}*`);
  }

  const tags: string[] = [];
  if (data.isKingslayer) tags.push('👑 Kingslayer');
  if (data.isUpset) tags.push('🔥 Upset');
  if (tags.length > 0) {
    resolutionParts.push(`Tags: ${tags.join(' • ')}`);
  }

  const hasRounds = Boolean(match.round1Result || match.round2Result || match.round3Result);
  if (hasRounds) {
    resolutionParts.push(
      [
        `**Rounds:**`,
        `R1: ${fmtRound(match.round1Result, match.playerADiscordId, match.playerBDiscordId)}`,
        `R2: ${fmtRound(match.round2Result, match.playerADiscordId, match.playerBDiscordId)}`,
        `R3: ${fmtRound(match.round3Result, match.playerADiscordId, match.playerBDiscordId)}`,
      ].join(' • '),
    );
  }

  // Proof clip & links
  const clipLines: string[] = [];
  if (match.playerAVideoUrl) {
    clipLines.push(`• P1 Clip: ${match.playerAVideoUrl}`);
  }
  if (match.playerBVideoUrl) {
    clipLines.push(`• P2 Clip: ${match.playerBVideoUrl}`);
  }
  if (clipLines.length === 0) {
    clipLines.push('No clip submitted yet');
  }
  const clipReviewLabel =
    match.clipReviewStatus === 'VERIFIED'
      ? `✅ Verified${match.clipVerifiedByDiscordId ? ` by <@${match.clipVerifiedByDiscordId}>` : ''}`
      : match.clipReviewStatus === 'REJECTED'
        ? `🚫 Rejected${match.clipVerifiedByDiscordId ? ` by <@${match.clipVerifiedByDiscordId}>` : ''}`
        : match.clipReviewStatus === 'PENDING_MOD_APPROVAL'
          ? '⏳ Pending Mod Approval'
          : '⏳ Pending';
  clipLines.push(`Review: **${clipReviewLabel}**`);
  if (data.disputeTicketThreadId) {
    clipLines.push(`Dispute Ticket: <#${data.disputeTicketThreadId}>`);
  }

  const createdSec = Math.floor(match.createdAt.getTime() / 1000);
  const timeLines = [`Created: <t:${createdSec}:f>`];
  if (match.completedAt) {
    timeLines.push(`Finished: <t:${Math.floor(match.completedAt.getTime() / 1000)}:f>`);
  }

  const embed = new EmbedBuilder()
    .setTitle(`⚔️ AAL Match #${match.matchCode}`)
    .setDescription(`**Status:** ${meta.label} • **Season ${match.seasonNumber}**`)
    .setColor(meta.color)
    .addFields(
      { name: 'Players & ELO', value: playersValue, inline: false },
      { name: 'Mode & Abilities', value: clampText(`${modeLabel}\n${abilityLine}`, 1024), inline: true },
      { name: 'Winner & Score', value: clampText(`${winnerLine}\nScore: ${scoreStr}`, 1024), inline: true },
      { name: 'How It Was Won / Resolved', value: clampText(resolutionParts.join('\n'), 1024), inline: false },
      { name: 'Proof Clip & Links', value: clampText(clipLines.join('\n'), 1024), inline: false },
      { name: 'Timeline', value: timeLines.join(' • '), inline: false },
    )
    .setTimestamp();

  const components: ActionRowBuilder<MessageActionRowComponentBuilder>[] = [];
  const baseUrl = (process.env.PUBLIC_BASE_URL || 'https://aacl-bot.onrender.com').trim().replace(/\/+$/, '');
  if (/^https?:\/\//i.test(baseUrl)) {
    components.push(
      new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(
        new ButtonBuilder()
          .setStyle(ButtonStyle.Link)
          .setLabel('📊 View Web Match Card')
          .setURL(`${baseUrl}/match/${encodeURIComponent(match.matchCode)}`),
      ),
    );
  }

  return { embed, components };
}

export interface MatchLookupCommandDeps {
  loadMatchDossier: (
    guildId: string,
    rawQuery: string,
  ) => Promise<MatchDossierData | null>;
  autocompleteMatches: (
    guildId: string,
    query: string,
  ) => Promise<Array<{ name: string; value: string }>>;
}

export function createMatchLookupCommand(
  deps: MatchLookupCommandDeps,
): HybridCommandDefinition {
  return {
    name: 'match',
    description: 'Inspect full details of any 1v1 match (players, winner, rounds, ELO, clip, and resolution)',
    accessLevel: 'PUBLIC',
    options: [
      {
        name: 'match_id',
        description: 'Match code (e.g. 8684459839 or #8684459839) or internal match ID',
        type: 'string',
        required: true,
        autocomplete: true,
      },
      {
        name: 'private',
        description: 'Reply privately (ephemeral) instead of publicly in the channel',
        type: 'boolean',
        required: false,
      },
    ],
    async autocomplete(ctx) {
      return deps.autocompleteMatches(ctx.guildId, ctx.focusedValue);
    },
    async execute(ctx) {
      const raw = String(ctx.args.match_id ?? '').trim().replace(/^#/, '');
      const isPrivate = Boolean(ctx.args.private);
      if (!raw) {
        await ctx.reply({
          content: '❌ Match not found in this server.',
          ephemeral: true,
        });
        return;
      }
      const dossier = await deps.loadMatchDossier(ctx.guildId, raw);
      if (!dossier) {
        await ctx.reply({
          content: '❌ Match not found in this server.',
          ephemeral: true,
        });
        return;
      }
      const { embed, components } = buildMatchDossierEmbed(dossier);
      await ctx.reply({
        embeds: [embed],
        components,
        ephemeral: isPrivate,
      });
    },
  };
}
