import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  type MessageActionRowComponentBuilder,
} from 'discord.js';
import type { Match } from '@prisma/client';
import {
  formatSignedElo,
  type MatchStakesPreview,
} from '../elo/aacl-elo-calculator.js';
import type { RankTierDefinition } from '../elo/rank-sync.service.js';
import { buildRobloxProfileUrl } from '../verification/verification.service.js';
import type { PlayerMatchCardStats } from './matchmaking.service.js';

export const MATCH_JOIN_BUTTON_PREFIX = 'aacl:match:join:';
export const MATCH_LEAVE_BUTTON_PREFIX = 'aacl:match:leave:';
export const MATCH_CONFIRM_BUTTON_PREFIX = 'aacl:match:confirm:';
export const MATCH_REPORT_BUTTON_PREFIX = 'aacl:match:report:';
export const MATCH_DC_BUTTON_PREFIX = 'aacl:match:dc:';
export const MATCH_MUTUAL_CANCEL_BUTTON_PREFIX = 'aacl:match:cancel:';

export function formatCasualRank(
  rank: Pick<RankTierDefinition, 'rankNumber' | 'name'>,
): string {
  return rank.name.toLowerCase() === `r${rank.rankNumber}`
    ? rank.name
    : `r${rank.rankNumber} (${rank.name})`;
}

export function formatPlayerNameLine(stats: PlayerMatchCardStats): string {
  const roblox = stats.profile.robloxUsername
    ? ` (\`@${stats.profile.robloxUsername}\`)`
    : '';
  return `<@${stats.profile.discordId}>${roblox}`;
}

export function formatMatchModeLabel(mode: Match['matchMode'] | undefined): string {
  switch (mode) {
    case 'P2W_VS_P2W':
      return 'P2W vs P2W';
    case 'P2W_VS_F2P':
      return 'P2W vs F2P';
    case 'F2P_VS_F2P':
    default:
      return 'F2P vs F2P';
  }
}

export function formatMatchAbilityDisplay(match: Match): string {
  if (match.matchMode === 'P2W_VS_F2P' && match.opponentAbilityName) {
    return `${match.abilityName} vs ${match.opponentAbilityName}`;
  }
  return match.abilityName;
}

export function buildSearchRequestEmbed(params: {
  match: Match;
  creator: PlayerMatchCardStats;
  statusLabel?: string;
}): EmbedBuilder {
  const { match, creator, statusLabel } = params;
  const isOpen = match.status === 'OPEN';
  const color = isOpen
    ? 0x2ecc71
    : match.status === 'CANCELLED'
      ? 0x95a5a6
      : 0x3498db;

  const modeLabel = formatMatchModeLabel(match.matchMode);
  const title = statusLabel
    ? `1v1 match • ${modeLabel} (${statusLabel})`
    : isOpen
      ? `1v1 match open • ${modeLabel}`
      : `1v1 match • ${modeLabel} (${match.status.toLowerCase().replaceAll('_', ' ')})`;

  const embed = new EmbedBuilder()
    .setTitle(title)
    .setColor(color)
    .addFields(
      { name: 'Match ID', value: `\`${match.matchCode}\``, inline: true },
      { name: 'Mode', value: modeLabel, inline: true },
      { name: 'Ability', value: formatMatchAbilityDisplay(match), inline: true },
      { name: 'Username', value: formatPlayerNameLine(creator), inline: true },
      { name: 'Rank', value: formatCasualRank(creator.rank), inline: true },
      { name: 'Elo', value: `${creator.profile.elo}`, inline: true },
      { name: 'W/L ratio', value: creator.winLossRatio, inline: true },
      { name: 'Wins', value: `${creator.profile.wins}`, inline: true },
      { name: 'Losses', value: `${creator.profile.losses}`, inline: true },
      {
        name: 'Elo earned today',
        value: formatSignedElo(creator.eloEarnedToday),
        inline: true,
      },
    )
    .setTimestamp();

  if (match.playerBDiscordId) {
    embed.setDescription(
      `matched: <@${match.playerADiscordId}> vs <@${match.playerBDiscordId}>${match.threadId ? ` • <#${match.threadId}>` : ''}`,
    );
  }

  return embed;
}

export function buildSearchRequestButtons(
  matchCode: string,
  disabled = false,
): ActionRowBuilder<MessageActionRowComponentBuilder>[] {
  return [
    new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(
      new ButtonBuilder()
        .setCustomId(`${MATCH_JOIN_BUTTON_PREFIX}${matchCode}`)
        .setLabel('Join Match')
        .setStyle(ButtonStyle.Success)
        .setDisabled(disabled),
      new ButtonBuilder()
        .setCustomId(`${MATCH_LEAVE_BUTTON_PREFIX}${matchCode}`)
        .setLabel('Leave Match')
        .setStyle(ButtonStyle.Danger)
        .setDisabled(disabled),
    ),
  ];
}

export function buildMatchBriefingEmbed(params: {
  match: Match;
  playerA: PlayerMatchCardStats;
  playerB: PlayerMatchCardStats;
  stakes: MatchStakesPreview;
}): EmbedBuilder {
  const { match, playerA, playerB, stakes } = params;
  const o = stakes.outcomes;

  const formatRobloxLink = (stats: PlayerMatchCardStats): string => {
    if (stats.profile.robloxUserId && stats.profile.robloxUsername) {
      return `<@${stats.profile.discordId}> • [@${stats.profile.robloxUsername}](${buildRobloxProfileUrl(stats.profile.robloxUserId)}) (${stats.profile.elo} elo)`;
    }
    return `<@${stats.profile.discordId}> (${stats.profile.elo} elo)`;
  };

  const multiplierNote =
    stakes.multiplierPercent < 100
      ? `\nheads up: this is match #${stakes.priorMatches24h + 1} vs each other today, elo is scaled to **${stakes.multiplierPercent}%**`
      : '';

  const modeLabel = formatMatchModeLabel(match.matchMode);
  const abilityRuleLine =
    match.matchMode === 'P2W_VS_F2P'
      ? `**Mode:** **${modeLabel}** | **Ability:** **${formatMatchAbilityDisplay(match)}** (play all 3 rounds, even at 2-0)`
      : `**Mode:** **${modeLabel}** | **Mirror Ability:** **${match.abilityName}** (both players use this for all 3 rounds, even at 2-0)`;

  return new EmbedBuilder()
    .setTitle(`match ${match.matchCode} (${modeLabel})`)
    .setColor(0x3498db)
    .setDescription(
      [
        `**Match ID:** \`${match.matchCode}\``,
        abilityRuleLine,
        '',
        `**Player 1:** ${formatRobloxLink(playerA)}`,
        `**Player 2:** ${formatRobloxLink(playerB)}`,
        multiplierNote,
      ]
        .filter((line) => line !== undefined)
        .join('\n'),
    )
    .addFields(
      {
        name: 'Elo preview (P1 / P2)',
        value: [
          `3-0: \`${formatSignedElo(o.win3_0.deltaA)}\` / \`${formatSignedElo(o.win3_0.deltaB)}\``,
          `2-1: \`${formatSignedElo(o.win2_1.deltaA)}\` / \`${formatSignedElo(o.win2_1.deltaB)}\``,
          `1.5-1.5: \`${formatSignedElo(o.draw1_5.deltaA)}\` / \`${formatSignedElo(o.draw1_5.deltaB)}\``,
          `1-2: \`${formatSignedElo(o.loss1_2.deltaA)}\` / \`${formatSignedElo(o.loss1_2.deltaB)}\``,
          `0-3: \`${formatSignedElo(o.loss0_3.deltaA)}\` / \`${formatSignedElo(o.loss0_3.deltaB)}\``,
        ].join('\n'),
        inline: false,
      },
      {
        name: 'Recording reminder',
        value:
          'both players record all 3 rounds and keep the clip for 24h (medal/yt link needed if disputed, disconnect redo, or mod check). when done, post results with `/1vs1-results`',
        inline: false,
      },
    )
    .setTimestamp();
}

export function buildMatchThreadButtons(
  matchCode: string,
  disabled = false,
): ActionRowBuilder<MessageActionRowComponentBuilder>[] {
  return [
    new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(
      new ButtonBuilder()
        .setCustomId(`${MATCH_DC_BUTTON_PREFIX}${matchCode}`)
        .setLabel('Disconnect Redo')
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(disabled),
      new ButtonBuilder()
        .setCustomId(`${MATCH_REPORT_BUTTON_PREFIX}${matchCode}`)
        .setLabel('Report')
        .setStyle(ButtonStyle.Danger)
        .setDisabled(disabled),
      new ButtonBuilder()
        .setCustomId(`${MATCH_MUTUAL_CANCEL_BUTTON_PREFIX}${matchCode}`)
        .setLabel('Cancel Match')
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(disabled),
    ),
  ];
}

export function buildMatchResultEmbed(params: {
  match: Match;
  playerA: PlayerMatchCardStats;
  playerB: PlayerMatchCardStats;
  deltaA: number;
  deltaB: number;
  eloAfterA: number;
  eloAfterB: number;
  rankAfterA: RankTierDefinition;
  rankAfterB: RankTierDefinition;
  state: 'PENDING' | 'CONFIRMED' | 'DISPUTED' | 'FORFEITED';
  confirmDeadlineAt?: Date | null;
  opponentDiscordId?: string;
}): EmbedBuilder {
  const {
    match,
    playerA,
    playerB,
    deltaA,
    deltaB,
    eloAfterA,
    eloAfterB,
    rankAfterA,
    rankAfterB,
    state,
    confirmDeadlineAt,
    opponentDiscordId,
  } = params;

  const pointsA = match.pointsA ?? 0;
  const pointsB = match.pointsB ?? 0;
  const isDraw = pointsA === pointsB;

  const scoreText = isDraw
    ? '1.5-1.5'
    : `${Math.max(pointsA, pointsB)}-${Math.min(pointsA, pointsB)}`;

  const color =
    state === 'CONFIRMED'
      ? 0x2ecc71
      : state === 'DISPUTED' || state === 'FORFEITED'
        ? 0xe74c3c
        : 0xf1c40f;

  const statusLine =
    state === 'PENDING'
      ? `waiting on ${opponentDiscordId ? `<@${opponentDiscordId}>` : 'opponent'} to confirm${
          confirmDeadlineAt
            ? ` (<t:${Math.floor(confirmDeadlineAt.getTime() / 1000)}:R>)`
            : ''
        }${match.requiresVideoAudit ? '\nvideo check triggered: both players need a medal/yt clip before confirming' : ''}`
      : state === 'CONFIRMED'
        ? `confirmed by ${match.confirmedByDiscordId ? `<@${match.confirmedByDiscordId}>` : 'opponent'}`
        : state === 'DISPUTED'
          ? 'disputed, 30m timer paused and waiting on a mod'
          : 'forfeited (auto penalty applied)';

  const headerLines = [
    `**Match ID:** \`${match.matchCode}\` | **Ability:** ${match.abilityName} | **Score:** \`${scoreText}\``,
    match.submittedByDiscordId
      ? `submitted by <@${match.submittedByDiscordId}>`
      : null,
    statusLine,
  ].filter((line): line is string => line !== null);

  const embed = new EmbedBuilder()
    .setTitle(
      state === 'CONFIRMED'
        ? '1v1 results (final)'
        : state === 'DISPUTED'
          ? '1v1 results (disputed)'
          : state === 'FORFEITED'
            ? '1v1 results (forfeit)'
            : '1v1 results (pending)',
    )
    .setColor(color)
    .setDescription(headerLines.join('\n'))
    .setTimestamp();

  if (isDraw) {
    embed.addFields(
      {
        name: 'Draw',
        value: [
          `**${formatSignedElo(deltaA)} elo**`,
          `Username: ${formatPlayerNameLine(playerA)}`,
          `Rank: ${formatCasualRank(rankAfterA)}`,
          `Current elo: ${eloAfterA}`,
        ].join('\n'),
        inline: true,
      },
      {
        name: 'Draw',
        value: [
          `**${formatSignedElo(deltaB)} elo**`,
          `Username: ${formatPlayerNameLine(playerB)}`,
          `Rank: ${formatCasualRank(rankAfterB)}`,
          `Current elo: ${eloAfterB}`,
        ].join('\n'),
        inline: true,
      },
    );
  } else {
    const aWon = pointsA > pointsB;
    const winner = aWon
      ? {
          stats: playerA,
          delta: deltaA,
          eloAfter: eloAfterA,
          rankAfter: rankAfterA,
        }
      : {
          stats: playerB,
          delta: deltaB,
          eloAfter: eloAfterB,
          rankAfter: rankAfterB,
        };
    const loser = aWon
      ? {
          stats: playerB,
          delta: deltaB,
          eloAfter: eloAfterB,
          rankAfter: rankAfterB,
        }
      : {
          stats: playerA,
          delta: deltaA,
          eloAfter: eloAfterA,
          rankAfter: rankAfterA,
        };

    embed.addFields(
      {
        name: 'Win',
        value: [
          `**${formatSignedElo(winner.delta)} elo**`,
          `Username: ${formatPlayerNameLine(winner.stats)}`,
          `Rank: ${formatCasualRank(winner.rankAfter)}`,
          `Current elo: ${winner.eloAfter}`,
        ].join('\n'),
        inline: true,
      },
      {
        name: 'Lost',
        value: [
          `**${formatSignedElo(loser.delta)} elo**`,
          `Username: ${formatPlayerNameLine(loser.stats)}`,
          `Rank: ${formatCasualRank(loser.rankAfter)}`,
          `Current elo: ${loser.eloAfter}`,
        ].join('\n'),
        inline: true,
      },
    );
  }

  return embed;
}

export function buildMatchResultButtons(
  matchCode: string,
  disabled = false,
): ActionRowBuilder<MessageActionRowComponentBuilder>[] {
  return [
    new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(
      new ButtonBuilder()
        .setCustomId(`${MATCH_CONFIRM_BUTTON_PREFIX}${matchCode}`)
        .setLabel('Confirm Results')
        .setStyle(ButtonStyle.Success)
        .setDisabled(disabled),
      new ButtonBuilder()
        .setCustomId(`${MATCH_REPORT_BUTTON_PREFIX}${matchCode}`)
        .setLabel('Report')
        .setStyle(ButtonStyle.Danger)
        .setDisabled(disabled),
    ),
  ];
}
