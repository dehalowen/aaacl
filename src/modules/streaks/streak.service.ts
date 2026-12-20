import {
  EmbedBuilder,
  type Client,
  type TextBasedChannel,
} from 'discord.js';
import type { Logger } from 'pino';

export interface StreakConfig {
  streaksChannelId: string | null;
  streakMilestones: readonly number[];
  streakBreakerThreshold: number;
  drawResetsStreak: boolean;
}

export interface StreakPlayerState {
  discordId: string;
  robloxUsername: string | null;
  currentWinStreak: number;
  bestWinStreak: number;
  streakStartedAt: Date | null;
  eloAfter: number;
  rankDisplay: string;
}

export interface StreakUpdateResult {
  newCurrentWinStreak: number;
  newBestWinStreak: number;
  newStreakStartedAt: Date | null;
  lastStreakBrokenByDiscordId: string | null;
  milestoneHit: number | null;
  brokenStreakCount: number | null;
  /** Non-null whenever a >= 3 win streak was ended (awards KINGSLAYER accolade). */
  kingslayerBrokenStreak: number | null;
}

export interface StreakChannelPublisher {
  sendEmbed(
    guildId: string,
    channelId: string,
    embed: EmbedBuilder,
  ): Promise<void>;
}

export function isStreakMilestone(
  streak: number,
  configuredMilestones: readonly number[],
): boolean {
  if (streak < 2) return false;
  if (configuredMilestones.includes(streak)) {
    return true;
  }
  const maxConfigured =
    configuredMilestones.length > 0 ? Math.max(...configuredMilestones) : 25;
  return streak > maxConfigured && streak % 5 === 0;
}

export function evaluateStreakTransition(params: {
  result: 'WIN' | 'LOSS' | 'DRAW';
  previousCurrentStreak: number;
  previousBestStreak: number;
  previousStreakStartedAt: Date | null;
  opponentDiscordId: string;
  config: Pick<
    StreakConfig,
    'streakMilestones' | 'streakBreakerThreshold' | 'drawResetsStreak'
  >;
  now: Date;
}): StreakUpdateResult {
  const {
    result,
    previousCurrentStreak,
    previousBestStreak,
    previousStreakStartedAt,
    opponentDiscordId,
    config,
    now,
  } = params;

  if (result === 'WIN') {
    const newCurrentWinStreak = previousCurrentStreak + 1;
    const newBestWinStreak = Math.max(previousBestStreak, newCurrentWinStreak);
    const newStreakStartedAt =
      previousCurrentStreak === 0 ? now : previousStreakStartedAt ?? now;
    const milestoneHit = isStreakMilestone(
      newCurrentWinStreak,
      config.streakMilestones,
    )
      ? newCurrentWinStreak
      : null;

    return {
      newCurrentWinStreak,
      newBestWinStreak,
      newStreakStartedAt,
      lastStreakBrokenByDiscordId: null,
      milestoneHit,
      brokenStreakCount: null,
      kingslayerBrokenStreak: null,
    };
  }

  if (result === 'DRAW') {
    if (config.drawResetsStreak) {
      return {
        newCurrentWinStreak: 0,
        newBestWinStreak: previousBestStreak,
        newStreakStartedAt: null,
        lastStreakBrokenByDiscordId: null,
        milestoneHit: null,
        brokenStreakCount: null,
        kingslayerBrokenStreak: null,
      };
    }

    return {
      newCurrentWinStreak: previousCurrentStreak,
      newBestWinStreak: previousBestStreak,
      newStreakStartedAt: previousStreakStartedAt,
      lastStreakBrokenByDiscordId: null,
      milestoneHit: null,
      brokenStreakCount: null,
      kingslayerBrokenStreak: null,
    };
  }

  // LOSS resets current win streak to 0; check if opponent broke a notable streak
  const brokenStreakCount =
    previousCurrentStreak >= config.streakBreakerThreshold
      ? previousCurrentStreak
      : null;
  const kingslayerBrokenStreak =
    previousCurrentStreak >= 3 ? previousCurrentStreak : null;

  return {
    newCurrentWinStreak: 0,
    newBestWinStreak: previousBestStreak,
    newStreakStartedAt: null,
    lastStreakBrokenByDiscordId:
      previousCurrentStreak > 0 ? opponentDiscordId : null,
    milestoneHit: null,
    brokenStreakCount,
    kingslayerBrokenStreak,
  };
}

export function buildStreakMilestoneEmbed(params: {
  player: StreakPlayerState;
  streakCount: number;
  matchCode: string;
  defeatedDiscordId: string;
  defeatedRobloxUsername: string | null;
}): EmbedBuilder {
  const playerLabel = params.player.robloxUsername
    ? `<@${params.player.discordId}> (\`@${params.player.robloxUsername}\`)`
    : `<@${params.player.discordId}>`;
  const defeatedLabel = params.defeatedRobloxUsername
    ? `<@${params.defeatedDiscordId}> (\`@${params.defeatedRobloxUsername}\`)`
    : `<@${params.defeatedDiscordId}>`;

  return new EmbedBuilder()
    .setTitle(`🔥 BOUNTY ACTIVE • ${params.streakCount} WIN STREAK!`)
    .setColor(0xf97316)
    .setDescription(
      `${playerLabel} is on fire with **${params.streakCount} consecutive ranked 1v1 wins**! Beat them to claim the **👑 KINGSLAYER** accolade.`,
    )
    .addFields(
      { name: 'Rank', value: params.player.rankDisplay, inline: true },
      { name: 'Current Elo', value: `**${params.player.eloAfter}**`, inline: true },
      { name: 'Match ID', value: `\`${params.matchCode}\``, inline: true },
      { name: 'Latest Opponent Beaten', value: defeatedLabel, inline: false },
    )
    .setFooter({ text: 'Ability Arena League (AAL) • Competitive Bounty Engine' })
    .setTimestamp();
}

export function buildStreakBreakerEmbed(params: {
  breaker: StreakPlayerState;
  victimDiscordId: string;
  victimRobloxUsername: string | null;
  brokenStreakCount: number;
  matchCode: string;
}): EmbedBuilder {
  const breakerLabel = params.breaker.robloxUsername
    ? `<@${params.breaker.discordId}> (\`@${params.breaker.robloxUsername}\`)`
    : `<@${params.breaker.discordId}>`;
  const victimLabel = params.victimRobloxUsername
    ? `<@${params.victimDiscordId}> (\`@${params.victimRobloxUsername}\`)`
    : `<@${params.victimDiscordId}>`;

  return new EmbedBuilder()
    .setTitle(`👑 KINGSLAYER • STREAK BROKEN! (${params.brokenStreakCount}-Win Run Ended)`)
    .setColor(0xef4444)
    .setDescription(
      `👑 **KINGSLAYER** — ${breakerLabel} ended ${victimLabel}'s **${params.brokenStreakCount}-win streak**!`,
    )
    .addFields(
      { name: 'Kingslayer', value: breakerLabel, inline: true },
      { name: 'Rank & Elo', value: `${params.breaker.rankDisplay} (**${params.breaker.eloAfter}**)`, inline: true },
      { name: 'Match ID', value: `\`${params.matchCode}\``, inline: true },
    )
    .setFooter({ text: 'Ability Arena League (AAL) • Bounty Claimed' })
    .setTimestamp();
}

export class StreakService {
  constructor(
    private readonly publisher: StreakChannelPublisher,
    private readonly logger: Logger,
  ) {}

  async publishMatchStreakEvents(params: {
    guildId: string;
    config: StreakConfig;
    matchCode: string;
    winner: StreakPlayerState;
    loser: {
      discordId: string;
      robloxUsername: string | null;
      brokenStreakCount: number | null;
    };
    winnerMilestoneHit: number | null;
  }): Promise<{ milestonePosted: boolean; breakerPosted: boolean }> {
    const channelId = params.config.streaksChannelId;
    if (!channelId) {
      return { milestonePosted: false, breakerPosted: false };
    }

    let milestonePosted = false;
    let breakerPosted = false;

    if (params.winnerMilestoneHit !== null) {
      const embed = buildStreakMilestoneEmbed({
        player: params.winner,
        streakCount: params.winnerMilestoneHit,
        matchCode: params.matchCode,
        defeatedDiscordId: params.loser.discordId,
        defeatedRobloxUsername: params.loser.robloxUsername,
      });
      try {
        await this.publisher.sendEmbed(params.guildId, channelId, embed);
        milestonePosted = true;
      } catch (err) {
        this.logger.warn(
          { err, guildId: params.guildId, channelId },
          'Failed to publish win streak milestone embed to #streaks',
        );
      }
    }

    if (params.loser.brokenStreakCount !== null) {
      const embed = buildStreakBreakerEmbed({
        breaker: params.winner,
        victimDiscordId: params.loser.discordId,
        victimRobloxUsername: params.loser.robloxUsername,
        brokenStreakCount: params.loser.brokenStreakCount,
        matchCode: params.matchCode,
      });
      try {
        await this.publisher.sendEmbed(params.guildId, channelId, embed);
        breakerPosted = true;
      } catch (err) {
        this.logger.warn(
          { err, guildId: params.guildId, channelId },
          'Failed to publish streak breaker embed to #streaks',
        );
      }
    }

    return { milestonePosted, breakerPosted };
  }
}

export function createDiscordStreakPublisher(
  client: Client,
): StreakChannelPublisher {
  return {
    async sendEmbed(_guildId, channelId, embed) {
      if (!client.isReady()) return;
      const channel = await client.channels.fetch(channelId);
      if (!channel || !channel.isTextBased() || !('send' in channel)) return;
      await (
        channel as TextBasedChannel & {
          send: (opts: {
            embeds: EmbedBuilder[];
            allowedMentions: { parse: never[] };
          }) => Promise<unknown>;
        }
      ).send({
        embeds: [embed],
        allowedMentions: { parse: [] },
      });
    },
  };
}
