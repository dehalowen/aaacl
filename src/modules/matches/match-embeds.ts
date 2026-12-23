import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  type MessageActionRowComponentBuilder,
} from 'discord.js';
import type { Match } from '@prisma/client';
import {
  ANTI_STALLING_RULE_SHORT,
  CROSS_REGION_HOST_RULE,
  LARGE_ELO_GAP_THRESHOLD,
  formatRegionBadge,
  getPingTierBadge,
} from './region.utils.js';
import {
  formatSignedElo,
  type MatchStakesPreview,
} from '../elo/aacl-elo-calculator.js';
import type { RankTierDefinition } from '../elo/rank-sync.service.js';
import { buildRobloxProfileUrl } from '../verification/verification.service.js';
import type { PlayerMatchCardStats } from './matchmaking.service.js';

export const MATCH_JOIN_BUTTON_PREFIX = 'aacl:match:join:';
export const MATCH_LEAVE_BUTTON_PREFIX = 'aacl:match:leave:';
export const MATCH_LEAVE_CONFIRM_PREFIX = 'aacl:match:lconf:';
export const MATCH_CONFIRM_BUTTON_PREFIX = 'aacl:match:confirm:';
export const MATCH_REPORT_BUTTON_PREFIX = 'aacl:match:report:';
export const MATCH_DC_BUTTON_PREFIX = 'aacl:match:dc:';
export const MATCH_MUTUAL_CANCEL_BUTTON_PREFIX = 'aacl:match:cancel:';
export const MATCH_MOD_CANCEL_CONFIRM_PREFIX = 'aal:match:mcanconf:';
export const MATCH_MOD_CANCEL_ABORT_PREFIX = 'aal:match:mcanab:';
export const MATCH_MOD_CLOSE_PREFIX = 'aal:match:modclose:';
export const MATCH_THREAD_DELETE_PREFIX = 'aal:match:thdel:';
export const MATCH_THREAD_DELETE_CONFIRM_PREFIX = 'aal:match:thdelconf:';
export const MATCH_THREAD_DELETE_CANCEL_PREFIX = 'aal:match:thdelcan:';
export const MATCH_CLIP_VERIFY_PREFIX = 'aal:clip:ok:';
export const MATCH_CLIP_REJECT_PREFIX = 'aal:clip:rej:';
export const MATCH_CLIP_REJECT_CONFIRM_PREFIX = 'aal:clip:rejc:';
export const MATCH_CLIP_REJECT_ABORT_PREFIX = 'aal:clip:reja:';
export const MATCH_ROUND_WIN_A_PREFIX = 'aacl:match:rwa:';
export const MATCH_ROUND_WIN_B_PREFIX = 'aacl:match:rwb:';
export const MATCH_ROUND_DRAW_PREFIX = 'aacl:match:rdraw:';
export const MATCH_ROUND_CONFIRM_PREFIX = 'aacl:match:rconf:';
export const MATCH_ROUND_CANCEL_PREFIX = 'aacl:match:rcan:';
export const MATCH_CLIP_MODAL_OPEN_PREFIX = 'aacl:match:clipopen:';
export const MATCH_CLIP_MODAL_SUBMIT_PREFIX = 'aacl:match:clipsub:';
export const MATCH_CLIP_URL_INPUT_ID = 'clip_url';
export const MATCH_DC_MODAL_SUBMIT_PREFIX = 'aacl:match:dcsub:';
export const MATCH_DC_ROUND_INPUT_ID = 'dc_round';
export const MATCH_DC_VIDEO_URL_INPUT_ID = 'dc_video_url';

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
    ? 0x7c3aed
    : match.status === 'CANCELLED'
      ? 0x64748b
      : 0x9333ea;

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
  const queueTag = match.matchmakingNote ? ` (${match.matchmakingNote})` : '';
  const regionA = (playerA.profile as { region?: string | null }).region ?? null;
  const regionB = (playerB.profile as { region?: string | null }).region ?? null;
  const pingTier = getPingTierBadge(regionA, regionB);
  const eloGap = Math.abs(playerA.profile.elo - playerB.profile.elo);
  const eloGapWarn =
    eloGap > LARGE_ELO_GAP_THRESHOLD
      ? ` • ⚠️ **Large ELO Gap (${eloGap})**`
      : '';
  const regionLine =
    regionA || regionB
      ? `**Regions:** ${formatRegionBadge(regionA)} vs ${formatRegionBadge(regionB)} • ${pingTier.label}${eloGapWarn}`
      : eloGapWarn
        ? `⚠️ **Large ELO Gap (${eloGap})**`
        : '';
  const abilityRuleLine = match.opponentAbilityName && match.opponentAbilityName !== match.abilityName
    ? `**Mode:** **${modeLabel}**${queueTag} | **Abilities:** P1 **${match.abilityName}** vs P2 **${match.opponentAbilityName}** (3-Round Series: 3-0 or 2-1 only — no draws; replay double-KO rounds)`
    : `**Mode:** **${modeLabel}**${queueTag} | **Mirror Ability:** **${match.abilityName}** (3-Round Series: 3-0 or 2-1 only — no draws; replay double-KO rounds)`;

  return new EmbedBuilder()
    .setTitle(`⚔️ Ability Arena League Match ${match.matchCode} (${modeLabel})`)
    .setColor(0x7c3aed)
    .setDescription(
      [
        `**Match ID:** \`${match.matchCode}\``,
        abilityRuleLine,
        regionLine,
        pingTier.isCrossRegion ? `*${CROSS_REGION_HOST_RULE}*` : '',
        '',
        `**Player 1:** ${formatRobloxLink(playerA)}`,
        `**Player 2:** ${formatRobloxLink(playerB)}`,
        multiplierNote,
      ]
        .filter((line) => line !== undefined && line.length > 0)
        .join('\n'),
    )
    .addFields(
      {
        name: 'Elo preview (P1 / P2)',
        value: [
          `3-0: \`${formatSignedElo(o.win3_0.deltaA)}\` / \`${formatSignedElo(o.win3_0.deltaB)}\``,
          `2-1: \`${formatSignedElo(o.win2_1.deltaA)}\` / \`${formatSignedElo(o.win2_1.deltaB)}\``,
          `1-2: \`${formatSignedElo(o.loss1_2.deltaA)}\` / \`${formatSignedElo(o.loss1_2.deltaB)}\``,
          `0-3: \`${formatSignedElo(o.loss0_3.deltaA)}\` / \`${formatSignedElo(o.loss0_3.deltaB)}\``,
        ].join('\n'),
        inline: false,
      },
      {
        name: 'Recording & Anti-Stalling Reminder',
        value: [
          'recording is mandatory on every ranked 1v1 (youtube or medal.tv clip required before Elo is awarded). track each round below and hit Submit Video Clip after round 3',
          `🚫 **Rule:** ${ANTI_STALLING_RULE_SHORT}`,
        ].join('\n'),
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
      new ButtonBuilder()
        .setCustomId(`${MATCH_MOD_CLOSE_PREFIX}${matchCode}`)
        .setLabel('Close 1v1 (Mod)')
        .setEmoji('⚖️')
        .setStyle(ButtonStyle.Primary)
        .setDisabled(disabled),
    ),
  ];
}

export function buildMatchDeleteThreadRow(
  matchCode: string,
): ActionRowBuilder<MessageActionRowComponentBuilder>[] {
  return [
    new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(
      new ButtonBuilder()
        .setCustomId(`${MATCH_THREAD_DELETE_PREFIX}${matchCode}`)
        .setLabel('Delete Thread')
        .setEmoji('🗑️')
        .setStyle(ButtonStyle.Danger),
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
  kingslayer?: {
    winnerDiscordId: string;
    loserDiscordId: string;
    brokenStreakCount: number;
  } | null;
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
    kingslayer,
  } = params;

  const pointsA = match.pointsA ?? 0;
  const pointsB = match.pointsB ?? 0;
  const isDraw = pointsA === pointsB;

  const scoreText = isDraw
    ? '1.5-1.5'
    : `${Math.max(pointsA, pointsB)}-${Math.min(pointsA, pointsB)}`;

  const color =
    state === 'CONFIRMED'
      ? 0x22c55e
      : state === 'DISPUTED' || state === 'FORFEITED'
        ? 0xef4444
        : 0x7c3aed;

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

  if (state === 'CONFIRMED' && kingslayer) {
    embed.addFields({
      name: '👑 KINGSLAYER • BOUNTY CLAIMED',
      value: `👑 **KINGSLAYER** — <@${kingslayer.winnerDiscordId}> ended <@${kingslayer.loserDiscordId}>'s **${kingslayer.brokenStreakCount}-win streak**!`,
      inline: false,
    });
  }

  return embed;
}

export function buildMatchResultButtons(
  matchCode: string,
  disabled = false,
  publicBaseUrl?: string,
): ActionRowBuilder<MessageActionRowComponentBuilder>[] {
  const row1 = new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(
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
    new ButtonBuilder()
      .setCustomId(`${MATCH_MUTUAL_CANCEL_BUTTON_PREFIX}${matchCode}`)
      .setLabel('Mutual Cancel')
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(disabled),
    new ButtonBuilder()
      .setCustomId(`${MATCH_MOD_CLOSE_PREFIX}${matchCode}`)
      .setLabel('Close 1v1 (Mod)')
      .setEmoji('⚖️')
      .setStyle(ButtonStyle.Primary)
      .setDisabled(disabled),
  );

  const cleanBase = publicBaseUrl?.trim().replace(/\/+$/, '');
  if (
    cleanBase &&
    /^https?:\/\/.+/i.test(cleanBase) &&
    !/^https?:\/\/(localhost|127\.0\.0\.1)(:|\/|$)/i.test(cleanBase)
  ) {
    row1.addComponents(
      new ButtonBuilder()
        .setLabel('Match Card')
        .setStyle(ButtonStyle.Link)
        .setURL(`${cleanBase}/match/${encodeURIComponent(matchCode)}`)
        .setEmoji('📊'),
    );
  }

  return [row1];
}

function formatRoundOutcomeLabel(
  outcome: Match['round1Result'],
  playerALabel: string,
  playerBLabel: string,
): string {
  if (outcome === 'A') return `✅ ${playerALabel} won`;
  if (outcome === 'B') return `✅ ${playerBLabel} won`;
  if (outcome === 'DRAW') return '🤝 Draw (0.5 - 0.5)';
  return '⏳ not played yet';
}

export function buildRoundTrackerEmbed(params: {
  match: Match;
  playerALabel: string;
  playerBLabel: string;
  roundAttribution?: Partial<Record<1 | 2 | 3, string>>;
}): EmbedBuilder {
  const { match, playerALabel, playerBLabel, roundAttribution } = params;
  const fmtRound = (n: 1 | 2 | 3, res: Match['round1Result']): string => {
    const base = formatRoundOutcomeLabel(res, playerALabel, playerBLabel);
    const note = res && roundAttribution?.[n] ? ` ${roundAttribution[n]}` : '';
    return `${base}${note}`;
  };

  let scoreA = 0;
  let scoreB = 0;
  for (const r of [match.round1Result, match.round2Result, match.round3Result]) {
    if (r === 'A') scoreA += 1;
    else if (r === 'B') scoreB += 1;
    else if (r === 'DRAW') {
      scoreA += 0.5;
      scoreB += 0.5;
    }
  }

  const allLocked =
    match.round1Result !== null &&
    match.round2Result !== null &&
    match.round3Result !== null;

  const lines = [
    `**Round 1:** ${fmtRound(1, match.round1Result)}`,
    `**Round 2:** ${fmtRound(2, match.round2Result)}`,
    `**Round 3:** ${fmtRound(3, match.round3Result)}`,
    '',
    `**Score:** ${playerALabel} \`${scoreA}\` - \`${scoreB}\` ${playerBLabel}`,
  ];

  if (match.status === 'CANCELLED') {
    lines.push('', '🚫 **Match cancelled (0 ELO change).**');
  } else if (match.status === 'COMPLETED') {
    lines.push('', '✅ **Match finalized & posted to #1v1-results**');
  } else if (match.status === 'UNDER_REVIEW') {
    lines.push('', '🛡️ **Held for mod review**');
  } else if (match.status === 'DISPUTED') {
    lines.push('', '🚩 **Frozen as disputed**');
  } else if (allLocked) {
    lines.push(
      '',
      '📎 all 3 rounds locked! click **Submit Video Clip** with a youtube or medal.tv link to finalize elo',
    );
  } else if (match.pendingRoundNumber && match.pendingRoundClaim && match.pendingRoundClaimedBy) {
    const claimText =
      match.pendingRoundClaim === 'A'
        ? `${playerALabel} won`
        : match.pendingRoundClaim === 'B'
          ? `${playerBLabel} won`
          : 'draw';
    const waitingOn =
      match.pendingRoundClaimedBy === match.playerADiscordId
        ? `<@${match.playerBDiscordId}>`
        : `<@${match.playerADiscordId}>`;
    lines.push(
      '',
      `⏳ Round ${match.pendingRoundNumber} claimed (**${claimText}**) by <@${match.pendingRoundClaimedBy}>, waiting for ${waitingOn} to confirm`,
    );
  } else {
    const nextRound =
      match.round1Result === null ? 1 : match.round2Result === null ? 2 : 3;
    lines.push(
      '',
      `play all 3 rounds even at 2-0. tap who won **Round ${nextRound}** (opponent must confirm, either player can cancel before confirm)`,
    );
  }

  return new EmbedBuilder()
    .setTitle(`live round tracker (${match.matchCode})`)
    .setColor(
      match.status === 'COMPLETED'
        ? 0x2ecc71
        : allLocked
          ? 0xf1c40f
          : 0x3498db,
    )
    .setDescription(lines.join('\n'))
    .setTimestamp();
}

export function buildRoundTrackerButtons(params: {
  match: Match;
  playerALabel: string;
  playerBLabel: string;
}): ActionRowBuilder<MessageActionRowComponentBuilder>[] {
  const { match, playerALabel, playerBLabel } = params;
  if (match.status !== 'IN_PROGRESS') {
    return [];
  }

  const allLocked =
    match.round1Result !== null &&
    match.round2Result !== null &&
    match.round3Result !== null;

  if (allLocked) {
    return [
      new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(
        new ButtonBuilder()
          .setCustomId(`${MATCH_CLIP_MODAL_OPEN_PREFIX}${match.matchCode}`)
          .setLabel('Submit Video Clip')
          .setStyle(ButtonStyle.Success)
          .setEmoji('📎'),
        new ButtonBuilder()
          .setCustomId(`${MATCH_REPORT_BUTTON_PREFIX}${match.matchCode}`)
          .setLabel('Report')
          .setStyle(ButtonStyle.Danger)
          .setEmoji('🚩'),
      ),
    ];
  }

  const activeRound: 1 | 2 | 3 =
    match.round1Result === null ? 1 : match.round2Result === null ? 2 : 3;

  if (match.pendingRoundNumber === activeRound && match.pendingRoundClaim) {
    return [
      new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(
        new ButtonBuilder()
          .setCustomId(`${MATCH_ROUND_CONFIRM_PREFIX}${match.matchCode}:${activeRound}`)
          .setLabel(`Confirm R${activeRound}`)
          .setStyle(ButtonStyle.Success)
          .setEmoji('✅'),
        new ButtonBuilder()
          .setCustomId(`${MATCH_ROUND_CANCEL_PREFIX}${match.matchCode}:${activeRound}`)
          .setLabel('Cancel / Disagree')
          .setStyle(ButtonStyle.Secondary)
          .setEmoji('❌'),
        new ButtonBuilder()
          .setCustomId(`${MATCH_REPORT_BUTTON_PREFIX}${match.matchCode}`)
          .setLabel('Report')
          .setStyle(ButtonStyle.Danger)
          .setEmoji('🚩'),
      ),
    ];
  }

  const shortA = playerALabel.slice(0, 20);
  const shortB = playerBLabel.slice(0, 20);

  return [
    new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(
      new ButtonBuilder()
        .setCustomId(`${MATCH_ROUND_WIN_A_PREFIX}${match.matchCode}:${activeRound}`)
        .setLabel(`${shortA} Won R${activeRound}`)
        .setEmoji('🏆')
        .setStyle(ButtonStyle.Primary),
      new ButtonBuilder()
        .setCustomId(`${MATCH_ROUND_WIN_B_PREFIX}${match.matchCode}:${activeRound}`)
        .setLabel(`${shortB} Won R${activeRound}`)
        .setEmoji('🏆')
        .setStyle(ButtonStyle.Primary),
    ),
  ];
}

export function buildClipArchiveButtons(
  matchCode: string,
  disabled = false,
): ActionRowBuilder<MessageActionRowComponentBuilder>[] {
  return [
    new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(
      new ButtonBuilder()
        .setCustomId(`${MATCH_CLIP_VERIFY_PREFIX}${matchCode}`)
        .setLabel('Verify Clip (Mod)')
        .setStyle(ButtonStyle.Success)
        .setEmoji('✅')
        .setDisabled(disabled),
      new ButtonBuilder()
        .setCustomId(`${MATCH_CLIP_REJECT_PREFIX}${matchCode}`)
        .setLabel('Reject Clip & Void ELO (Mod)')
        .setStyle(ButtonStyle.Danger)
        .setEmoji('🚫')
        .setDisabled(disabled),
    ),
  ];
}

export function buildClipArchiveEmbed(params: {
  match: Match;
  playerALabel: string;
  playerBLabel: string;
  deltaA?: number | null;
  deltaB?: number | null;
  publicBaseUrl?: string;
  reviewStatus?: 'PENDING_MOD' | 'PENDING_MOD_APPROVAL' | 'VERIFIED' | 'REJECTED';
  reviewedByDiscordId?: string | null;
}): EmbedBuilder {
  const { match, reviewStatus = 'PENDING_MOD' } = params;
  const abilities =
    match.opponentAbilityName && match.opponentAbilityName !== match.abilityName
      ? `${match.abilityName} vs ${match.opponentAbilityName}`
      : match.abilityName;
  const modeLabel =
    match.matchMode === 'P2W_VS_P2W'
      ? 'P2W vs P2W'
      : match.matchMode === 'P2W_VS_F2P'
        ? 'P2W vs F2P'
        : 'F2P vs F2P';
  const score =
    match.pointsA !== null && match.pointsB !== null
      ? `${match.pointsA} - ${match.pointsB}`
      : 'Pending';
  const clipLines: string[] = [];
  if (match.playerAVideoUrl) {
    clipLines.push(`• P1 (<@${match.playerADiscordId}>): ${match.playerAVideoUrl}`);
  }
  if (match.playerBVideoUrl && match.playerBDiscordId) {
    clipLines.push(`• P2 (<@${match.playerBDiscordId}>): ${match.playerBVideoUrl}`);
  }
  const safeBase = params.publicBaseUrl?.trim().replace(/\/+$/, '');
  const cardLine =
    safeBase && /^https?:\/\//i.test(safeBase)
      ? `[📊 Match Card](${safeBase}/match/${encodeURIComponent(match.matchCode)})`
      : null;

  const statusText =
    reviewStatus === 'VERIFIED'
      ? `✅ Mod Verified${params.reviewedByDiscordId ? ` by <@${params.reviewedByDiscordId}>` : ''}`
      : reviewStatus === 'REJECTED'
        ? `🚫 Rejected & Voided${params.reviewedByDiscordId ? ` by <@${params.reviewedByDiscordId}>` : ''}`
        : reviewStatus === 'PENDING_MOD_APPROVAL'
          ? '⏳ Pending Mod Approval (ELO Held until Verified)'
          : '⏳ Pending Mod Check';

  const color =
    reviewStatus === 'VERIFIED'
      ? 0x22c55e
      : reviewStatus === 'REJECTED'
        ? 0xef4444
        : reviewStatus === 'PENDING_MOD_APPROVAL'
          ? 0xf59e0b
          : 0x7c3aed;

  const deltaText =
    params.deltaA !== null && params.deltaA !== undefined &&
    params.deltaB !== null && params.deltaB !== undefined
      ? `P1: **${formatSignedElo(params.deltaA)}** | P2: **${formatSignedElo(params.deltaB)}**`
      : 'Pending / 0';

  return new EmbedBuilder()
    .setTitle(`🎬 AAL Verified Match Clip • ${match.matchCode}`)
    .setColor(color)
    .setDescription(
      [
        `**Players:** <@${match.playerADiscordId}> (\`${params.playerALabel}\`) vs ${match.playerBDiscordId ? `<@${match.playerBDiscordId}> (\`${params.playerBLabel}\`)` : 'TBD'}`,
        `**Score:** \`${score}\` • **Mode:** \`${modeLabel}\` • **Abilities:** \`${abilities}\``,
        `**ELO Delta:** ${deltaText}`,
        `**Status:** ${statusText}`,
        '',
        '**Proof Clips:**',
        clipLines.length > 0 ? clipLines.join('\n') : '*(none submitted)*',
        cardLine ? `\n${cardLine}` : '',
      ]
        .filter((l) => l !== '')
        .join('\n'),
    )
    .setFooter({ text: 'Ability Arena League (AAL) • No Clip = No ELO' })
    .setTimestamp();
}
