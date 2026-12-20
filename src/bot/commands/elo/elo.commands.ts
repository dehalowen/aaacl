import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  MessageFlags,
  type ButtonInteraction,
  type MessageActionRowComponentBuilder,
} from 'discord.js';
import type { HybridCommandDefinition } from '../types.js';
import {
  PLACEMENT_MATCH_THRESHOLD,
  formatSignedElo,
} from '../../../modules/elo/aacl-elo-calculator.js';
import {
  formatRankDisplay,
  formatRankLabelForElo,
  renderProgressBar,
  resolveRankForElo,
} from '../../../modules/elo/rank-sync.service.js';
import {
  formatPromotionTension,
  isBountyActive,
} from '../../../modules/elo/hype.utils.js';
import type { EloService } from '../../../modules/elo/elo.service.js';
import {
  buildRobloxProfileUrl,
  calculateAccountAgeDays,
} from '../../../modules/verification/verification.service.js';

export const LEADERBOARD_PAGE_BUTTON_PREFIX = 'aacl:lb:page:';

const SNG_COLOR_VIOLET = 0x7c3aed;

function normalizePublicBaseUrl(raw?: string): string | null {
  if (!raw) return null;
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!trimmed || trimmed.length > 480) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    const host = parsed.hostname.toLowerCase();
    if (host === 'localhost' || host === '127.0.0.1' || host === '0.0.0.0') {
      return null;
    }
    return trimmed;
  } catch {
    return null;
  }
}

export async function buildLeaderboardMessagePayload(
  eloService: EloService,
  guildId: string,
  page: number,
  pageSize = 10,
  publicBaseUrl?: string,
): Promise<{
  embeds: EmbedBuilder[];
  components: ActionRowBuilder<MessageActionRowComponentBuilder>[];
}> {
  const safePageInput =
    Number.isFinite(page) && page >= 1 ? Math.floor(page) : 1;
  const safePageSize =
    Number.isFinite(pageSize) && pageSize >= 1 ? Math.min(25, Math.floor(pageSize)) : 10;

  const data = await eloService.getLeaderboardPage(
    guildId,
    safePageInput,
    safePageSize,
  );
  const items = Array.isArray(data.items) ? data.items : [];
  const ranks = Array.isArray(data.ranks) ? data.ranks : [];
  const totalPages = Math.max(1, Number(data.totalPages) || 1);
  const currentPage = Math.min(totalPages, Math.max(1, Number(data.page) || 1));
  const total = Math.max(0, Number(data.total) || items.length);
  const startRank = (currentPage - 1) * safePageSize + 1;

  const lines =
    items.length === 0
      ? ['No verified ranked players yet. Complete `/verify` and play your first 1v1!']
      : items.map((p, idx) => {
          const position = startRank + idx;
          const medal =
            position === 1
              ? '🥇'
              : position === 2
                ? '🥈'
                : position === 3
                  ? '🥉'
                  : `\`#${position}\``;
          const elo = Number.isFinite(p.elo) ? p.elo : 1000;
          const wins = Number(p.wins) || 0;
          const losses = Number(p.losses) || 0;
          const draws = Number(p.draws) || 0;
          const streak = Number(p.currentWinStreak) || 0;
          const ks = Number(p.kingslayerCount) || 0;
          const tier = ranks.length > 0 ? resolveRankForElo(elo, ranks) : null;
          const rankLabel = formatRankLabelForElo(p.elo, tier ?? undefined);
          const robloxTag = p.robloxUsername ? `(\`@${p.robloxUsername}\`)` : '';
          const streakBadge = isBountyActive(streak)
            ? ` • 🔥 **BOUNTY (${streak}W)**`
            : streak >= 2
              ? ` • 🔥${streak}`
              : '';
          const kingslayerBadge =
            ks > 0 ? ` • 👑${ks > 1 ? `×${ks}` : ''}` : '';
          return `${medal} <@${p.discordId}> ${robloxTag} | **${elo} elo** | ${rankLabel} | ${wins}W-${losses}L${draws > 0 ? `-${draws}D` : ''}${streakBadge}${kingslayerBadge}`;
        });

  let description = lines.join('\n');
  if (description.length > 4000) {
    description = `${description.slice(0, 3990)}\n...`;
  }

  const embed = new EmbedBuilder()
    .setTitle('🏆 Ability Arena League (AAL) • Competitive 1v1 Leaderboard')
    .setColor(SNG_COLOR_VIOLET)
    .setDescription(description)
    .setFooter({
      text: `Ability Arena League (AAL) • Page ${currentPage} of ${totalPages} • ${total} verified operator(s)`,
    })
    .setTimestamp();

  const row = new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId(`${LEADERBOARD_PAGE_BUTTON_PREFIX}${Math.max(1, currentPage - 1)}`)
      .setLabel('Previous')
      .setStyle(ButtonStyle.Secondary)
      .setEmoji('◀️')
      .setDisabled(currentPage <= 1),
    new ButtonBuilder()
      .setCustomId(`${LEADERBOARD_PAGE_BUTTON_PREFIX}${Math.min(totalPages, currentPage + 1)}`)
      .setLabel('Next')
      .setStyle(ButtonStyle.Secondary)
      .setEmoji('▶️')
      .setDisabled(currentPage >= totalPages),
  );

  const safeBase = normalizePublicBaseUrl(publicBaseUrl);
  if (safeBase) {
    row.addComponents(
      new ButtonBuilder()
        .setLabel('Live Leaderboard')
        .setStyle(ButtonStyle.Link)
        .setURL(`${safeBase}/leaderboard`)
        .setEmoji('🏆'),
    );
  }

  return { embeds: [embed], components: [row] };
}

export async function handleLeaderboardButtonInteraction(
  interaction: ButtonInteraction,
  eloService: EloService,
  publicBaseUrl?: string,
  logger?: { error: (obj: Record<string, unknown>, msg: string) => void },
): Promise<boolean> {
  if (!interaction.customId.startsWith(LEADERBOARD_PAGE_BUTTON_PREFIX)) {
    return false;
  }
  if (!interaction.guildId) return true;

  await interaction.deferUpdate();

  try {
    const rawPage = interaction.customId.slice(
      LEADERBOARD_PAGE_BUTTON_PREFIX.length,
    );
    const parsedPage = Number.parseInt(rawPage, 10);
    const targetPage =
      Number.isFinite(parsedPage) && parsedPage >= 1 ? parsedPage : 1;
    const payload = await buildLeaderboardMessagePayload(
      eloService,
      interaction.guildId,
      targetPage,
      10,
      publicBaseUrl,
    );
    await interaction.editReply(payload);
  } catch (err) {
    logger?.error(
      { command: 'leaderboard', guildId: interaction.guildId, customId: interaction.customId, err },
      'Failed to paginate leaderboard button interaction',
    );
    await interaction.followUp({
      content: 'Could not load that leaderboard page right now. Try running `/leaderboard` again.',
      flags: MessageFlags.Ephemeral,
    }).catch(() => undefined);
  }
  return true;
}

export function createEloCommands(
  eloService: EloService,
  options?: { publicBaseUrl?: string },
): HybridCommandDefinition[] {
  const safeBaseUrl = normalizePublicBaseUrl(options?.publicBaseUrl);
  const eloCommand: HybridCommandDefinition = {
    name: 'elo',
    aliases: ['rank'],
    description: 'check elo and rank',
    accessLevel: 'PUBLIC',
    options: [
      {
        name: 'member',
        description: 'player to check',
        type: 'user',
        required: false,
      },
    ],
    async execute(ctx) {
      const targetId =
        typeof ctx.args.member === 'string' && ctx.args.member.length > 0
          ? ctx.args.member
          : ctx.actorDiscordId;
      const summary = await eloService.getPlayerEloSummary(ctx.guildId, targetId);
      const p = summary.profile;

      const nextRankText = summary.nextRank
        ? `${summary.eloToNextRank} elo to **${summary.nextRank.name}**\n${renderProgressBar(summary.progressPercent)}`
        : `👑 **${formatRankLabelForElo(p.elo, summary.currentRank)}**`;

      const kFactorText = summary.isPlacement
        ? `Placement (\`K = ${summary.kFactor}\`, ${p.rankedMatchesPlayed}/${PLACEMENT_MATCH_THRESHOLD} matches)`
        : `Standard (\`K = ${summary.kFactor}\`)`;

      const recentLines =
        summary.recentLedger.length === 0
          ? 'No Elo history yet.'
          : summary.recentLedger
              .map((entry) => {
                const unix = Math.floor(entry.createdAt.getTime() / 1000);
                return `• **${formatSignedElo(entry.delta)}** (${entry.eloBefore} → ${entry.eloAfter}) • \`${entry.reason}\` <t:${unix}:R>`;
              })
              .join('\n');

      const embed = new EmbedBuilder()
        .setTitle('📊 Ability Arena League (AAL) • Competitive Elo')
        .setColor(SNG_COLOR_VIOLET)
        .setDescription(
          `<@${targetId}>${p.robloxUsername ? ` • Roblox: **\`@${p.robloxUsername}\`**` : ''}`,
        )
        .addFields(
          { name: 'Current Elo', value: `**${p.elo}**`, inline: true },
          { name: 'Current Rank', value: formatRankLabelForElo(p.elo, summary.currentRank), inline: true },
          {
            name: 'Elo Earned Today',
            value: `**${formatSignedElo(summary.eloEarnedToday)}**`,
            inline: true,
          },
          {
            name: 'Peak Elo & Rank',
            value: `**${p.peakElo}** (${formatRankLabelForElo(p.peakElo, summary.peakRank)})`,
            inline: true,
          },
          {
            name: 'Record & W/L Ratio',
            value: `${p.wins}W - ${p.losses}L - ${p.draws}D (Ratio: **${summary.winLossRatio}**)`,
            inline: true,
          },
          {
            name: 'Win Streaks',
            value: `Current: **${p.currentWinStreak}** | Best: **${p.bestWinStreak}**`,
            inline: true,
          },
          { name: 'K-Factor Status', value: kFactorText, inline: true },
          { name: 'Next Rank Progress', value: nextRankText, inline: false },
          { name: 'Last 5 Elo Changes', value: recentLines, inline: false },
        )
        .setTimestamp();

      await ctx.reply({ embeds: [embed] });
    },
  };

  const eloHistoryCommand: HybridCommandDefinition = {
    name: 'elo-history',
    aliases: ['ehistory', 'history'],
    description: 'see recent elo changes',
    accessLevel: 'PUBLIC',
    options: [
      {
        name: 'member',
        description: 'player to check',
        type: 'user',
        required: false,
      },
      {
        name: 'page',
        description: 'page number',
        type: 'integer',
        required: false,
      },
    ],
    async execute(ctx) {
      const targetId =
        typeof ctx.args.member === 'string' && ctx.args.member.length > 0
          ? ctx.args.member
          : ctx.actorDiscordId;
      const page = typeof ctx.args.page === 'number' ? ctx.args.page : 1;

      const history = await eloService.getEloHistoryPage(
        ctx.guildId,
        targetId,
        page,
        10,
      );

      const lines =
        history.items.length === 0
          ? ['No immutable Elo ledger entries found for this player yet.']
          : history.items.map((entry) => {
              const unix = Math.floor(entry.createdAt.getTime() / 1000);
              const burnNote =
                entry.burnedPenaltyDelta > 0
                  ? ` *(incl. -${entry.burnedPenaltyDelta} burned penalty)*`
                  : '';
              return `• **${formatSignedElo(entry.delta)}** (\`${entry.eloBefore} → ${entry.eloAfter}\`) | \`${entry.reason}\`${burnNote} — ${entry.note ?? 'Ranked update'} • <t:${unix}:R>`;
            });

      const embed = new EmbedBuilder()
        .setTitle('📜 Immutable Elo Ledger History')
        .setColor(0x9b59b6)
        .setDescription(`<@${targetId}>\n\n${lines.join('\n')}`)
        .setFooter({
          text: `Page ${history.page} of ${history.totalPages} • ${history.total} total entries`,
        })
        .setTimestamp();

      await ctx.reply({ embeds: [embed] });
    },
  };

  const eloPreviewCommand: HybridCommandDefinition = {
    name: 'elo-preview',
    aliases: ['epreview', 'stakes'],
    description: 'preview elo stakes vs someone',
    accessLevel: 'PUBLIC',
    options: [
      {
        name: 'opponent',
        description: 'opponent to preview against',
        type: 'user',
        required: true,
      },
    ],
    async execute(ctx) {
      const opponentId = String(ctx.args.opponent ?? '');
      const preview = await eloService.previewMatchForPlayers(
        ctx.guildId,
        ctx.actorDiscordId,
        opponentId,
      );

      const s = preview.stakes;
      const o = s.outcomes;
      const multiplierNotice = s.isBlockedByDailyLimit
        ? '⛔ **DAILY LIMIT REACHED (4/4 matches in 24h)** — Queue join blocked until 24h window clears (`0%` Elo).'
        : `**${s.multiplierPercent}%** (Prior 24h matches together: \`${s.priorMatches24h}/4\`)`;

      const embed = new EmbedBuilder()
        .setTitle('⚔️ Pre-Match 3-Round Elo Stakes Preview')
        .setColor(s.isBlockedByDailyLimit ? 0xe74c3c : 0x2ecc71)
        .setDescription(
          [
            `**You:** <@${preview.playerA.discordId}> — **${preview.playerA.elo} Elo** (${formatRankLabelForElo(preview.playerA.elo, preview.rankA)}, \`K=${s.kFactorA}\`)`,
            `**Opponent:** <@${preview.playerB.discordId}> — **${preview.playerB.elo} Elo** (${formatRankLabelForElo(preview.playerB.elo, preview.rankB)}, \`K=${s.kFactorB}\`)`,
            `**Elo Gap:** \`${s.eloGap}\` *(>300 gap matches are allowed)*`,
            `**24h Same-Opponent Multiplier:** ${multiplierNotice}`,
          ].join('\n'),
        )
        .addFields(
          {
            name: 'Outcome Stakes (You / Opponent)',
            value: [
              `• **3 - 0 Win:** \`${formatSignedElo(o.win3_0.deltaA)}\` / \`${formatSignedElo(o.win3_0.deltaB)}\``,
              `• **2 - 1 Win:** \`${formatSignedElo(o.win2_1.deltaA)}\` / \`${formatSignedElo(o.win2_1.deltaB)}\``,
              `• **1.5 - 1.5 Draw:** \`${formatSignedElo(o.draw1_5.deltaA)}\` / \`${formatSignedElo(o.draw1_5.deltaB)}\``,
              `• **1 - 2 Loss:** \`${formatSignedElo(o.loss1_2.deltaA)}\` / \`${formatSignedElo(o.loss1_2.deltaB)}\``,
              `• **0 - 3 Loss:** \`${formatSignedElo(o.loss0_3.deltaA)}\` / \`${formatSignedElo(o.loss0_3.deltaB)}\``,
            ].join('\n'),
            inline: false,
          },
        )
        .setFooter({ text: 'AAL Pure Multiplicative 3-Round Elo Engine' })
        .setTimestamp();

      await ctx.reply({ embeds: [embed] });
    },
  };

  const ranksCommand: HybridCommandDefinition = {
    name: 'ranks',
    description: 'see all 10 competitive ranks',
    accessLevel: 'PUBLIC',
    async execute(ctx) {
      const [ranks, summary] = await Promise.all([
        eloService.getRankDefinitions(ctx.guildId),
        eloService.getPlayerEloSummary(ctx.guildId, ctx.actorDiscordId),
      ]);

      const tableLines = ranks.map((r) => {
        const range = r.maxElo === null ? `${r.minElo}+` : `${r.minElo}-${r.maxElo}`;
        const roleTag = r.discordRoleId ? ` • <@&${r.discordRoleId}>` : '';
        const marker = r.code === summary.currentRank.code ? ' ⬅️ **you**' : '';
        return `**${formatRankDisplay(r)}:** \`${range} elo\`${roleTag}${marker}`;
      });

      const rankLabelNow = formatRankLabelForElo(summary.profile.elo, summary.currentRank);
      const progressLine = summary.nextRank
        ? `${renderProgressBar(summary.progressPercent)} | **${summary.eloToNextRank} elo** to **${summary.nextRank.name}**`
        : `👑 **${rankLabelNow}** (uncapped prestige)`;

      tableLines.push('**👑 MAX Lv.1+:** `2200+ elo` • uncapped (+1 Lv every 100 ELO)');

      const embed = new EmbedBuilder()
        .setTitle('🏅 AAL Ranks (r1 to r10 → MAX Lv.N)')
        .setColor(0xfacc15)
        .setDescription(tableLines.join('\n'))
        .addFields({
          name: `ur progress (${summary.profile.elo} elo • ${rankLabelNow})`,
          value: progressLine,
        })
        .setTimestamp();

      await ctx.reply({ embeds: [embed] });
    },
  };

  const streaksCommand: HybridCommandDefinition = {
    name: 'streaks',
    aliases: ['streak'],
    description: 'see active win streaks',
    accessLevel: 'PUBLIC',
    async execute(ctx) {
      const overview = await eloService.getStreaksOverview(ctx.guildId, 10);

      const hotLines =
        overview.activeHotStreaks.length === 0
          ? 'No active hot streaks (2+ wins) right now.'
          : overview.activeHotStreaks
              .map((p, i) => {
                const tier = resolveRankForElo(p.elo, overview.ranks);
                const rTag = p.robloxUsername ? ` (\`@${p.robloxUsername}\`)` : '';
                return `${i + 1}. 🔥 **${p.currentWinStreak}W** | <@${p.discordId}>${rTag} • **${p.elo} elo** (${formatRankLabelForElo(p.elo, tier)})`;
              })
              .join('\n');

      const bestLines =
        overview.allTimeBestStreaks.length === 0
          ? 'No recorded win streaks yet.'
          : overview.allTimeBestStreaks
              .map((p, i) => {
                const rTag = p.robloxUsername ? ` (\`@${p.robloxUsername}\`)` : '';
                return `${i + 1}. 🏆 **${p.bestWinStreak}W** | <@${p.discordId}>${rTag} • **${p.elo} elo**`;
              })
              .join('\n');

      const embed = new EmbedBuilder()
        .setTitle('🔥 AAL Win Streaks Leaderboard')
        .setColor(0xff6b35)
        .addFields(
          { name: '🔥 Active Hot Streaks', value: hotLines, inline: false },
          { name: '🏆 All-Time Best Streaks', value: bestLines, inline: false },
        )
        .setTimestamp();

      await ctx.reply({ embeds: [embed] });
    },
  };

  const leaderboardCommand: HybridCommandDefinition = {
    name: 'leaderboard',
    aliases: ['lb', 'top'],
    description: 'see top players',
    accessLevel: 'PUBLIC',
    options: [
      {
        name: 'page',
        description: 'page number',
        type: 'integer',
        required: false,
      },
    ],
    async execute(ctx) {
      const page =
        typeof ctx.args.page === 'number' && Number.isFinite(ctx.args.page)
          ? ctx.args.page
          : 1;
      try {
        const payload = await buildLeaderboardMessagePayload(
          eloService,
          ctx.guildId,
          page,
          10,
          safeBaseUrl ?? undefined,
        );
        await ctx.reply(payload);
      } catch (err) {
        console.error(
          JSON.stringify({
            command: 'leaderboard',
            guildId: ctx.guildId,
            page,
            error: err instanceof Error ? err.message : String(err),
            stack: err instanceof Error ? err.stack : undefined,
          }),
        );
        throw err;
      }
    },
  };

  const profileCommand: HybridCommandDefinition = {
    name: 'profile',
    aliases: ['p'],
    description: 'view full player profile',
    accessLevel: 'PUBLIC',
    options: [
      {
        name: 'member',
        description: 'player to check',
        type: 'user',
        required: false,
      },
    ],
    async execute(ctx) {
      const targetId =
        typeof ctx.args.member === 'string' && ctx.args.member.length > 0
          ? ctx.args.member
          : ctx.actorDiscordId;
      const summary = await eloService.getPlayerEloSummary(ctx.guildId, targetId);
      const p = summary.profile;

      const robloxSection =
        p.isVerified && p.robloxUserId && p.robloxUsername
          ? `[@${p.robloxUsername}](${buildRobloxProfileUrl(p.robloxUserId)}) (\`${p.robloxUserId}\`)${
              p.robloxAccountCreatedAt
                ? ` • Age: ${calculateAccountAgeDays(p.robloxAccountCreatedAt, new Date())}d`
                : ''
            }`
          : '❌ Unverified';

      const recentLines =
        summary.recentLedger.length === 0
          ? 'No recent ranked activity.'
          : summary.recentLedger
              .slice(0, 3)
              .map(
                (e) =>
                  `• **${formatSignedElo(e.delta)}** (${e.eloBefore}→${e.eloAfter}) | ${e.note ?? e.reason}`,
              )
              .join('\n');

      const hype = summary.hype;
      const badgeLine =
        hype && hype.badges.length > 0
          ? hype.badges.map((b) => `\`${b.emoji} ${b.label}\``).join(' ')
          : null;
      const rankPosTag =
        hype?.rankPosition !== null && hype?.rankPosition !== undefined
          ? ` • **Rank #${hype.rankPosition}**`
          : '';
      const descriptionLines = [
        `<@${targetId}>${rankPosTag}`,
        badgeLine,
      ].filter((line): line is string => Boolean(line));

      const tensionLine = formatPromotionTension({
        nextRank: summary.nextRank,
        eloToNextRank: summary.eloToNextRank ?? 0,
      });
      const promoFieldValue = summary.nextRank
        ? `${renderProgressBar(summary.progressPercent)}\n⚡ **${tensionLine}**`
        : `👑 **${tensionLine}**`;

      const nextTargetValue = hype?.nextTarget
        ? `Target **#${hype.nextTarget.rankPosition}**: \`@${hype.nextTarget.robloxUsername}\` (**+${hype.nextTarget.eloAhead} ELO** ahead)`
        : hype?.rankPosition === 1
          ? '👑 **#1 APEX** — Holding the Throne'
          : 'Climb the ladder to unlock targets';

      const rivalryLines: string[] = [];
      if (hype?.nemesis) {
        rivalryLines.push(
          `💀 **Biggest Nemesis:** \`@${hype.nemesis.opponentName}\` (${hype.nemesis.wins}W-${hype.nemesis.losses}L)`,
        );
      }
      if (hype?.favoriteTarget) {
        rivalryLines.push(
          `⚔️ **Favorite Target:** \`@${hype.favoriteTarget.opponentName}\` (${hype.favoriteTarget.wins}W-${hype.favoriteTarget.losses}L)`,
        );
      }
      if (p.kingslayerCount > 0) {
        rivalryLines.push(
          `👑 **Kingslayer Takedowns:** **${p.kingslayerCount}**`,
        );
      }

      const embed = new EmbedBuilder()
        .setTitle('⚔️ Ability Arena League (AAL) • Operator Profile')
        .setColor(isBountyActive(p.currentWinStreak) ? 0xf59e0b : SNG_COLOR_VIOLET)
        .setDescription(descriptionLines.join('\n'))
        .addFields(
          { name: 'Verified Roblox', value: robloxSection, inline: false },
          { name: 'Elo', value: `**${p.elo}**`, inline: true },
          { name: 'Rank', value: formatRankLabelForElo(p.elo, summary.currentRank), inline: true },
          {
            name: 'Elo Earned Today',
            value: `**${formatSignedElo(summary.eloEarnedToday)}**`,
            inline: true,
          },
          {
            name: 'Peak Rank',
            value: `${formatRankLabelForElo(p.peakElo, summary.peakRank)} (${p.peakElo})`,
            inline: true,
          },
          {
            name: 'Wins / Losses / Draws',
            value: `${p.wins}W / ${p.losses}L / ${p.draws}D`,
            inline: true,
          },
          { name: 'W/L Ratio', value: `**${summary.winLossRatio}**`, inline: true },
          {
            name: 'Win Streak',
            value: isBountyActive(p.currentWinStreak)
              ? `🔥 **${p.currentWinStreak} (BOUNTY)** • Best: **${p.bestWinStreak}**`
              : `🔥 **${p.currentWinStreak}** (Best: **${p.bestWinStreak}**)`,
            inline: true,
          },
          {
            name: 'K-Factor',
            value: summary.isPlacement
              ? `Placement (\`K=${summary.kFactor}\`)`
              : `Standard (\`K=${summary.kFactor}\`)`,
            inline: true,
          },
          { name: '⚡ Next Rank Promotion', value: promoFieldValue, inline: false },
          { name: '🎯 Next Target', value: nextTargetValue, inline: false },
          ...(rivalryLines.length > 0
            ? [
                {
                  name: '⚔️ Head-to-Head Rivalries',
                  value: rivalryLines.join('\n'),
                  inline: false,
                },
              ]
            : []),
          { name: 'Recent Elo Activity', value: recentLines, inline: false },
        )
        .setFooter({ text: 'Ability Arena League (AAL) • Competitive 1v1 & Team League for Ability Arena' })
        .setTimestamp();

      if (p.robloxAvatarUrl && p.robloxAvatarUrl.startsWith('https://')) {
        embed.setThumbnail(p.robloxAvatarUrl);
      }

      const components: ActionRowBuilder<MessageActionRowComponentBuilder>[] = [];
      if (safeBaseUrl) {
        components.push(
          new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(
            new ButtonBuilder()
              .setLabel('View Live Profile')
              .setStyle(ButtonStyle.Link)
              .setURL(`${safeBaseUrl}/player/${encodeURIComponent(p.robloxUserId ?? targetId)}`)
              .setEmoji('🌐'),
            new ButtonBuilder()
              .setLabel('Live Leaderboard')
              .setStyle(ButtonStyle.Link)
              .setURL(`${safeBaseUrl}/leaderboard`)
              .setEmoji('🏆'),
          ),
        );
      }

      await ctx.reply({
        embeds: [embed],
        ...(components.length > 0 ? { components } : {}),
      });
    },
  };

  const eloAdjustCommand: HybridCommandDefinition = {
    name: 'elo-adjust',
    description: 'manually adjust a players elo (mods capped ±100 cumulative per player)',
    accessLevel: 'MODERATOR',
    sensitiveStaffOnly: true,
    options: [
      {
        name: 'member',
        description: 'target player',
        type: 'user',
        required: true,
      },
      {
        name: 'delta',
        description: 'signed elo change (e.g. 25 or -25)',
        type: 'integer',
        required: true,
      },
      {
        name: 'reason',
        description: 'reason for audit log',
        type: 'string',
        required: true,
        rest: true,
      },
    ],
    async execute(ctx) {
      const targetDiscordId = String(ctx.args.member ?? '');
      const delta = Number(ctx.args.delta);
      const reason = String(ctx.args.reason ?? '');

      const res = await eloService.adjustPlayerElo({
        guildId: ctx.guildId,
        actor: {
          discordId: ctx.actorDiscordId,
          roleIds: ctx.actorRoleIds,
        },
        isGuildOwner:
          Boolean(ctx.guildOwnerId) && ctx.actorDiscordId === ctx.guildOwnerId,
        targetDiscordId,
        delta,
        reason,
      });

      await ctx.reply({
        content: [
          `✅ **${res.actorRole} Elo Adjustment Recorded**`,
          `• **Target:** <@${targetDiscordId}>`,
          `• **Elo Change:** \`${res.ledger.eloBefore} → ${res.ledger.eloAfter}\` (**${formatSignedElo(res.ledger.delta)}**)`,
          `• **Rank:** ${formatRankLabelForElo(res.ledger.eloAfter, res.rankSync.newRank)} (${res.rankSync.direction})`,
          `• **Ledger ID:** \`${res.ledger.id}\``,
          `• **Reason:** ${reason}`,
        ].join('\n'),
        ephemeral: true,
      });
    },
  };

  return [
    eloCommand,
    eloHistoryCommand,
    eloPreviewCommand,
    ranksCommand,
    streaksCommand,
    leaderboardCommand,
    profileCommand,
    eloAdjustCommand,
  ];
}
