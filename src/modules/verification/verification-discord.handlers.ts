import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  MessageFlags,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
  type ButtonInteraction,
  type Client,
  type MessageActionRowComponentBuilder,
  type ModalSubmitInteraction,
  type TextBasedChannel,
} from 'discord.js';
import type { Logger } from 'pino';
import { DomainError } from '../../shared/errors.js';
import {
  VERIFY_BIO_CHECK_BUTTON_ID,
  VERIFY_BIO_MODAL_ID,
  VERIFY_BIO_NEW_CODE_BUTTON_ID,
  VERIFY_BIO_OPEN_BUTTON_ID,
  VERIFY_BIO_USERNAME_INPUT_ID,
  VERIFY_GAME_NEW_CODE_BUTTON_ID,
  VERIFY_START_BUTTON_ID,
  buildBioChallengeReply,
  buildGameVerifyReply,
  buildPrivateOAuthReply,
} from '../../bot/commands/verification/verification.commands.js';
import type {
  RobloxVerificationService,
  VerificationRoleSync,
} from './verification.service.js';

async function findLockedRoleId(
  guild: {
    roles: {
      cache: Map<string, { id: string; name: string }>;
      fetch: () => Promise<Map<string, { id: string; name: string }>>;
    };
  },
): Promise<string | null> {
  for (const role of guild.roles.cache.values()) {
    if (role.name.toLowerCase() === 'locked') return role.id;
  }
  const fetched = await guild.roles.fetch().catch(() => null);
  if (!fetched) return null;
  for (const role of fetched.values()) {
    if (role.name.toLowerCase() === 'locked') return role.id;
  }
  return null;
}

export function createDiscordVerificationRoleSync(
  client: Client,
  logger: Logger,
  options?: {
    getRankRoleIds?: (guildId: string) => Promise<string[]>;
  },
): VerificationRoleSync {
  return {
    async grantVerifiedRole(guildId, discordId, verifiedRoleId, configuredLockedRoleId) {
      if (!client.isReady()) {
        return {
          verifiedRoleApplied: false,
          lockedRoleUpdated: false,
          warning: 'Discord client is currently reconnecting; your role will sync once reconnected.',
        };
      }
      const guild = await client.guilds.fetch(guildId);
      const member = await guild.members.fetch(discordId);
      let verifiedRoleApplied = true;
      let lockedRoleUpdated = true;
      const warnings: string[] = [];

      if (verifiedRoleId && !member.roles.cache.has(verifiedRoleId)) {
        try {
          await member.roles.add(
            verifiedRoleId,
            'AACL Roblox verification completed',
          );
        } catch (err) {
          verifiedRoleApplied = false;
          logger.error(
            { err, guildId, discordId, verifiedRoleId },
            'Failed to assign Verified role (check bot role hierarchy/ManageRoles)',
          );
          warnings.push(
            'Could not assign the Verified role automatically (check bot role hierarchy). Contact staff to sync.',
          );
        }
      }

      // Automatically remove Locked role once verified so all server channels unlock
      const lockedRoleId = configuredLockedRoleId ?? (await findLockedRoleId(guild));
      if (lockedRoleId && member.roles.cache.has(lockedRoleId)) {
        try {
          await member.roles.remove(
            lockedRoleId,
            'AACL Roblox verification completed (unlock server)',
          );
        } catch (err) {
          lockedRoleUpdated = false;
          logger.warn(
            { err, guildId, discordId, lockedRoleId },
            'Failed to remove Locked role after verification',
          );
          warnings.push('Could not remove the Locked role automatically. Contact staff.');
        }
      }

      return {
        verifiedRoleApplied,
        lockedRoleUpdated,
        ...(warnings.length > 0 ? { warning: warnings.join(' ') } : {}),
      };
    },

    async revokeVerifiedRole(guildId, discordId, verifiedRoleId, configuredLockedRoleId) {
      if (!client.isReady()) return;
      const guild = await client.guilds.fetch(guildId);
      const member = await guild.members.fetch(discordId);
      if (verifiedRoleId && member.roles.cache.has(verifiedRoleId)) {
        await member.roles
          .remove(verifiedRoleId, 'AACL Roblox verification unlinked or revoked')
          .catch((err) =>
            logger.warn(
              { err, guildId, discordId, verifiedRoleId },
              'Failed to remove Verified role after unlink/revoke',
            ),
          );
      }
      // Re-apply Locked role when unverified so they only see #verification
      const lockedRoleId = configuredLockedRoleId ?? (await findLockedRoleId(guild));
      if (lockedRoleId && !member.roles.cache.has(lockedRoleId)) {
        await member.roles
          .add(lockedRoleId, 'AACL Roblox verification unlinked or revoked')
          .catch((err) =>
            logger.warn(
              { err, guildId, discordId, lockedRoleId },
              'Failed to re-add Locked role after unlink/revoke',
            ),
          );
      }
    },

    async revokeRankRoles(guildId, discordId) {
      if (!client.isReady() || !options?.getRankRoleIds) return;
      const rankRoleIds = await options.getRankRoleIds(guildId);
      if (rankRoleIds.length === 0) return;
      const guild = await client.guilds.fetch(guildId);
      const member = await guild.members.fetch(discordId);
      for (const roleId of rankRoleIds) {
        if (member.roles.cache.has(roleId)) {
          await member.roles
            .remove(roleId, 'AACL Roblox account unlinked — cleared competitive rank role')
            .catch((err) =>
              logger.warn(
                { err, guildId, discordId, roleId },
                'Failed to remove rank role during unlink',
              ),
            );
        }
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

function buildRobloxUsernameModal(): ModalBuilder {
  const modal = new ModalBuilder()
    .setCustomId(VERIFY_BIO_MODAL_ID)
    .setTitle('Verify Roblox Account');

  const input = new TextInputBuilder()
    .setCustomId(VERIFY_BIO_USERNAME_INPUT_ID)
    .setLabel('Roblox Username')
    .setPlaceholder('e.g. Builderman (not display name)')
    .setStyle(TextInputStyle.Short)
    .setMinLength(3)
    .setMaxLength(20)
    .setRequired(true);

  modal.addComponents(
    new ActionRowBuilder<TextInputBuilder>().addComponents(input),
  );
  return modal;
}

export async function handleVerificationButtonInteraction(
  interaction: ButtonInteraction,
  verificationService: RobloxVerificationService,
  logger: Logger,
): Promise<boolean> {
  if (
    interaction.customId !== VERIFY_START_BUTTON_ID &&
    interaction.customId !== VERIFY_BIO_OPEN_BUTTON_ID &&
    interaction.customId !== VERIFY_BIO_CHECK_BUTTON_ID &&
    interaction.customId !== VERIFY_BIO_NEW_CODE_BUTTON_ID &&
    interaction.customId !== VERIFY_GAME_NEW_CODE_BUTTON_ID
  ) {
    return false;
  }

  if (!interaction.guildId) {
    await interaction.reply({
      content: 'verification only works inside the AACL server',
      ephemeral: true,
    });
    return true;
  }

  // Primary In-Game Verification flow when OAuth web flow is not enabled
  if (
    (interaction.customId === VERIFY_START_BUTTON_ID ||
      interaction.customId === VERIFY_BIO_OPEN_BUTTON_ID) &&
    !verificationService.isOAuthWebEnabled()
  ) {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    try {
      const challenge = await verificationService.startGameVerification(
        interaction.guildId,
        interaction.user.id,
      );
      const reply = buildGameVerifyReply(challenge);
      await interaction.editReply({
        embeds: reply.embeds,
        components: reply.components,
      });
    } catch (err) {
      const message =
        err instanceof DomainError
          ? err.message
          : 'couldnt start verification right now, try again';
      if (!(err instanceof DomainError)) {
        logger.error({ err }, 'Unhandled error in game verify start handler');
      }
      await interaction.editReply({ content: message });
    }
    return true;
  }

  // Regenerate a brand-new 6-char in-game code and edit the ephemeral card in place
  if (interaction.customId === VERIFY_GAME_NEW_CODE_BUTTON_ID) {
    await interaction.deferUpdate();
    try {
      const refreshed = await verificationService.regenerateGameVerification(
        interaction.guildId,
        interaction.user.id,
      );
      const reply = buildGameVerifyReply(refreshed);
      await interaction.editReply({
        embeds: reply.embeds,
        components: reply.components,
      });
    } catch (err) {
      const message =
        err instanceof DomainError
          ? err.message
          : 'couldnt generate a new code right now, try again in a sec';
      if (!(err instanceof DomainError)) {
        logger.error({ err }, 'Unhandled error in game new-code handler');
      }
      await interaction.followUp({
        content: message,
        flags: MessageFlags.Ephemeral,
      });
    }
    return true;
  }

  // Legacy bio username modal when OAuth is enabled
  if (interaction.customId === VERIFY_BIO_OPEN_BUTTON_ID) {
    await interaction.showModal(buildRobloxUsernameModal());
    return true;
  }

  // Regenerate a brand-new bio code and edit the Step 2 embed in place
  if (interaction.customId === VERIFY_BIO_NEW_CODE_BUTTON_ID) {
    await interaction.deferUpdate();
    try {
      const refreshed = await verificationService.regenerateBioVerification(
        interaction.guildId,
        interaction.user.id,
      );
      const reply = buildBioChallengeReply(refreshed);
      await interaction.editReply({
        embeds: reply.embeds,
        components: reply.components,
      });
    } catch (err) {
      const message =
        err instanceof DomainError
          ? err.message
          : 'couldnt generate a new code right now, try again in a sec';
      if (!(err instanceof DomainError)) {
        logger.error({ err }, 'Unhandled error in bio new-code handler');
      }
      await interaction.followUp({
        content: message,
        flags: MessageFlags.Ephemeral,
      });
    }
    return true;
  }

  // Check bio & complete verification
  if (interaction.customId === VERIFY_BIO_CHECK_BUTTON_ID) {
    await interaction.deferReply({ ephemeral: true });
    try {
      const done = await verificationService.completeBioVerification(
        interaction.guildId,
        interaction.user.id,
      );
      await interaction.editReply({
        content: `verified as **@${done.robloxUsername}** (${done.accountAgeDays}d old). u got the **Verified** role, u can remove the code from ur bio now and play 1v1s!`,
      });
    } catch (err) {
      const message =
        err instanceof DomainError
          ? err.message
          : 'couldnt verify ur bio right now, try again in a sec';
      if (!(err instanceof DomainError)) {
        logger.error({ err }, 'Unhandled error in bio verify check handler');
      }
      await interaction.editReply({ content: message });
    }
    return true;
  }

  // OAuth web flow when configured with public HTTPS URL — defer FIRST before DB writes
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  try {
    const session = await verificationService.createVerificationSession(
      interaction.guildId,
      interaction.user.id,
    );
    const oauthReply = buildPrivateOAuthReply(session.startUrl, session.expiresAt);
    await interaction.editReply({
      embeds: oauthReply.embeds,
      components: oauthReply.components,
    });
  } catch (err) {
    const message =
      err instanceof DomainError
        ? err.message
        : 'couldnt start verification right now, try again';
    if (!(err instanceof DomainError)) {
      logger.error({ err }, 'Unhandled error in verify start button handler');
    }
    await interaction.editReply({ content: message });
  }

  return true;
}

export async function handleVerificationModalSubmit(
  interaction: ModalSubmitInteraction,
  verificationService: RobloxVerificationService,
  logger: Logger,
): Promise<boolean> {
  if (interaction.customId !== VERIFY_BIO_MODAL_ID) {
    return false;
  }

  if (!interaction.guildId) {
    await interaction.reply({
      content: 'verification only works inside the AACL server',
      ephemeral: true,
    });
    return true;
  }

  await interaction.deferReply({ ephemeral: true });
  const username = interaction.fields.getTextInputValue(
    VERIFY_BIO_USERNAME_INPUT_ID,
  );

  try {
    const challenge = await verificationService.startBioVerification(
      interaction.guildId,
      interaction.user.id,
      username,
    );
    const reply = buildBioChallengeReply(challenge);
    await interaction.editReply({
      embeds: reply.embeds,
      components: reply.components,
    });
  } catch (err) {
    const message =
      err instanceof DomainError
        ? err.message
        : 'couldnt look up that roblox user right now, try again';
    if (!(err instanceof DomainError)) {
      logger.error({ err }, 'Unhandled error in verify modal submit handler');
    }
    await interaction.editReply({ content: message });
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
        '3. u start at 1000 elo (r4), good luck',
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
    lockedRoleId?: string | null;
  } | null>,
  logger: Logger,
): void {
  client.on('guildMemberAdd', async (member) => {
    const channels = await loadWelcomeChannels(member.guild.id).catch(() => null);

    // 1. Auto-assign Locked role to every new human member so they ONLY see #verification
    if (!member.user.bot) {
      try {
        const lockedRoleId =
          channels?.lockedRoleId ?? (await findLockedRoleId(member.guild));
        if (lockedRoleId && !member.roles.cache.has(lockedRoleId)) {
          await member.roles.add(
            lockedRoleId,
            'AACL new member gate: verify in #verification to unlock server',
          );
        }
      } catch (err) {
        logger.warn(
          { err, guildId: member.guild.id, memberId: member.id },
          'Failed to assign Locked role on guildMemberAdd',
        );
      }
    }

    // 2. Post welcome card in #welcome
    try {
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
