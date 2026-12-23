import { EmbedBuilder } from 'discord.js';
import type { HybridCommandDefinition } from '../types.js';
import { ANTI_STALLING_RULE_SHORT } from '../../../modules/matches/region.utils.js';

export function createHelpCommand(): HybridCommandDefinition {
  return {
    name: 'help',
    description: 'see all commands in plain english',
    accessLevel: 'PUBLIC',
    async execute(ctx) {
      const embed = new EmbedBuilder()
        .setTitle('Ability Arena League (AAL) Commands')
        .setColor(0x3498db)
        .setDescription('every command works with `/` or `?`')
        .addFields(
          {
            name: '1v1',
            value: [
              '`/verify` (`?verify`) - link ur roblox account first',
              '`#1v1-search` queue or `/1v1 @player` - start a new 1v1 match',
              '`/1vs1-join` (`?join`) - join an open 1v1 by match id',
              '`/1vs1-results` (`?res`, `?score`) - post ur 3-round score',
              '`/1vs1-confirm` (`?confirm`) - confirm ur opponents score',
              '`/match-disconnect` (`?dc`) - claim 1-round redo with clip',
            ].join('\n'),
            inline: false,
          },
          {
            name: 'stats',
            value: [
              '`/elo` (`?elo`, `?rank`) - check ur elo, rank, and elo today',
              '`/elo-preview` (`?stakes`) - see elo stakes before playing',
              '`/leaderboard` (`?lb`, `?top`) - top ranked players',
              '`/streaks` (`?streak`) - active win streaks',
              '`/ranks` (`?ranks`) - all 10 ranks from Starter to Elite',
              '`/profile` (`?p`) & `/roblox` - full player card & roblox link',
            ].join('\n'),
            inline: false,
          },
          {
            name: 'help & reports',
            value: [
              '`/region` - set your matchmaking region (EU/NA-E/NA-W/SA/ASIA/OCE)',
              '`/match <match_id>` - inspect full details of any 1v1 match',
              '`/rules-info` (`?rules`) - 1v1 rules, neutrality, and penalties',
              `🚫 ${ANTI_STALLING_RULE_SHORT}`,
              '`/ticket-create` (`?ticket`, `?report`) - dispute a match or report clan jumping',
              '`/ticket-proof` - drop ur medal.tv or youtube clip into a ticket',
              '`/unlink` & `/verification-status` - manage ur roblox link',
            ].join('\n'),
            inline: false,
          },
        )
        .setFooter({ text: 'Ability Arena League (AAL) • Neutral 1v1 League' });

      await ctx.reply({ embeds: [embed] });
    },
  };
}
