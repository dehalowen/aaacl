import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  type ButtonInteraction,
  type Client,
  type MessageActionRowComponentBuilder,
  type TextBasedChannel,
} from 'discord.js';
import type { Logger } from 'pino';
import { DomainError } from '../../shared/errors.js';
import {
  VERIFY_START_BUTTON_ID,
  buildPrivateOAuthReply,
} from '../../bot/commands/verification/verification.commands.js';
import type {
  RobloxVerificationService,
  VerificationRoleSync,
} from './verification.service.js';

export function createDiscordVerificationRoleSync(
  client: Client,
  logger: Logger,
): VerificationRoleSync {
  return {
    async grantVerifiedRole(guildId, discordId, verifiedRoleId) {
      if (!verifiedRoleId || !client.isReady()) return;
      const guild = await client.guilds.fetch(guildId);
      const member = await guild.members.fetch(discordId);
      if (!member.roles.cache.has(verifiedRoleId)) {
        await member.roles.add(
          verifiedRoleId,
          'AACL Roblox OAuth verification completed',
        );
      }
    },

    async revokeVerifiedRole(guildId, discordId, verifiedRoleId) {
      if (!verifiedRoleId || !client.isReady()) return;
      const guild = await client.guilds.fetch(guildId);
      const member = await guild.members.fetch(discordId);
      if (member.roles.cache.has(verifiedRoleId)) {
        await member.roles.remove(
          verifiedRoleId,
          'AACL Roblox verification unlinked or revoked',
        );
      }
    },

    async notifySecurityAlert(_guildId, channelId, message) {
      if (!channelId || !client.isReady()) return;
      try {
        const channel = await client.channels.fetch(channelId);
        if (channel && channel.isTextBased() && 'send' in channel) {
          await (
            channel as TextBasedChannel & { send: (m: string) => Promise<unknown> }
          ).send(message);
        }
      } catch (err) {
        logger.warn(
          { err, channelId },
          'Failed to dispatch verification security alert to Discord',
        );
      }
    },
  };
}

export async function handleVerificationButtonInteraction(
  interaction: ButtonInteraction,
  verificationService: RobloxVerificationService,
  logger: Logger,
): Promise<boolean> {
  if (interaction.customId !== VERIFY_START_BUTTON_ID) {
    return false;
  }

  if (!interaction.guildId) {
    await interaction.reply({
      content: '❌ Verification can only be initiated inside an AACL Discord server.',
      ephemeral: true,
    });
    return true;
  }

  try {
    const session = await verificationService.createVerificationSession(
      interaction.guildId,
      interaction.user.id,
    );
    await interaction.reply(
      buildPrivateOAuthReply(session.startUrl, session.expiresAt),
    );
  } catch (err) {
    const message =
      err instanceof DomainError
        ? err.message
        : 'Unable to create verification session. Please try again.';
    if (!(err instanceof DomainError)) {
      logger.error({ err }, 'Unhandled error in verify start button handler');
    }
    await interaction.reply({ content: `❌ ${message}`, ephemeral: true });
  }

  return true;
}

export function buildWelcomeEmbed(params: {
  memberId: string;
  verificationChannelId: string | null;
  rulesChannelId: string | null;
}): {
  embeds: EmbedBuilder[];
  components: ActionRowBuilder<MessageActionRowComponentBuilder>[];
} {
  const verifyChannelMention = params.verificationChannelId
    ? `<#${params.verificationChannelId}>`
    : '`#verification`';
  const rulesChannelMention = params.rulesChannelId
    ? `<#${params.rulesChannelId}>`
    : '`#rules`';

  const embed = new EmbedBuilder()
    .setTitle('welcome to aacl')
    .setColor(0x3498db)
    .setDescription(
      [
        `yo <@${params.memberId}>, to play ranked 1v1s:`,
        `1. check ${rulesChannelMention}`,
        `2. run \`/verify\` in ${verifyChannelMention} or hit the button below`,
        '3. u start at 1000 elo (Rank 4 Improving), good luck',
      ].join('\n'),
    )
    .setTimestamp();

  const row = new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId(VERIFY_START_BUTTON_ID)
      .setLabel('Verify Roblox Account')
      .setStyle(ButtonStyle.Primary)
      .setEmoji('🔗'),
  );

  return { embeds: [embed], components: [row] };
}

export function bindWelcomeMemberListener(
  client: Client,
  loadWelcomeChannels: (guildId: string) => Promise<{
    welcomeChannelId: string | null;
    verificationChannelId: string | null;
    rulesChannelId: string | null;
  } | null>,
  logger: Logger,
): void {
  client.on('guildMemberAdd', async (member) => {
    try {
      const channels = await loadWelcomeChannels(member.guild.id);
      if (!channels?.welcomeChannelId) return;

      const channel = await client.channels.fetch(channels.welcomeChannelId);
      if (!channel || !channel.isTextBased() || !('send' in channel)) return;

      const welcomePayload = buildWelcomeEmbed({
        memberId: member.id,
        verificationChannelId: channels.verificationChannelId,
        rulesChannelId: channels.rulesChannelId,
      });

      await (
        channel as TextBasedChannel & {
          send: (opts: {
            content: string;
            embeds: EmbedBuilder[];
            components: ActionRowBuilder<MessageActionRowComponentBuilder>[];
          }) => Promise<unknown>;
        }
      ).send({
        content: `Welcome <@${member.id}>!`,
        ...welcomePayload,
      });
    } catch (err) {
      logger.warn(
        { err, guildId: member.guild.id, memberId: member.id },
        'Failed to post welcome embed on guildMemberAdd',
      );
    }
  });
}
