import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  MessageFlags,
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
  VERIFY_GAME_NEW_CODE_BUTTON_ID,
  VERIFY_START_BUTTON_ID,
  buildGameVerifyReply,
  buildOAuthNotConfiguredReply,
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
      content: 'Verification only works inside the Ability Arena League (AAL) server.',
      flags: MessageFlags.Ephemeral,
    });
    return true;
  }

  // Retired legacy Bio Verify buttons on old messages -> direct users to /verify
  if (
    interaction.customId === VERIFY_BIO_CHECK_BUTTON_ID ||
    interaction.customId === VERIFY_BIO_NEW_CODE_BUTTON_ID
  ) {
    await interaction.reply({
      content:
        '⚠️ Bio verification was retired after Roblox removed public bio access. Run `/verify` to link your account using the new official verification portal.',
      flags: MessageFlags.Ephemeral,
    });
    return true;
  }

  // Regenerate a brand-new 6-char in-game code and edit the ephemeral card in place (when VERIFY_MODE=game)
  if (interaction.customId === VERIFY_GAME_NEW_CODE_BUTTON_ID) {
    await interaction.deferUpdate();
    if (verificationService.getVerifyMode() !== 'game') {
      await interaction.followUp({
        content: 'In-game verification is currently disabled. Run `/verify` to use the official Roblox OAuth portal.',
        flags: MessageFlags.Ephemeral,
      });
      return true;
    }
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
          : 'Could not generate a new code right now, try again in a sec.';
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

  // Both VERIFY_START_BUTTON_ID and legacy VERIFY_BIO_OPEN_BUTTON_ID route to the active VERIFY_MODE!
  // Always defer ephemerally FIRST before any DB writes.
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });

  if (verificationService.getVerifyMode() === 'game') {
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
          : 'Could not start verification right now, try again.';
      if (!(err instanceof DomainError)) {
        logger.error({ err }, 'Unhandled error in game verify start handler');
      }
      await interaction.editReply({ content: message });
    }
    return true;
  }

  // Active mode: VERIFY_MODE=oauth (never silently flip to game mode)
  if (!verificationService.isOAuthConfigured()) {
    const setupReply = buildOAuthNotConfiguredReply();
    await interaction.editReply({ embeds: setupReply.embeds });
    return true;
  }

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
        : 'Could not start verification right now, try again.';
    if (!(err instanceof DomainError)) {
      logger.error({ err }, 'Unhandled error in verify start button handler');
    }
    await interaction.editReply({ content: message });
  }

  return true;
}

export async function handleVerificationModalSubmit(
  interaction: ModalSubmitInteraction,
  _verificationService: RobloxVerificationService,
  _logger: Logger,
): Promise<boolean> {
  if (interaction.customId !== VERIFY_BIO_MODAL_ID) {
    return false;
  }

  await interaction.reply({
    content:
      '⚠️ Bio verification was retired. Please run `/verify` to connect your Roblox account via the new verification portal.',
    flags: MessageFlags.Ephemeral,
  });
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
    .setTitle('🌌 Welcome to Ability Arena League (AAL)')
    .setColor(0x7c3aed)
    .setDescription(
      [
        `Welcome <@${params.memberId}> — **Competitive 1v1 & Team League for Ability Arena**.`,
        '',
        `1. Check ${rulesChannelMention}`,
        `2. Run \`/verify\` in ${verifyChannelMention} or click **Connect Roblox Account** below`,
        '3. Start at **1000 Elo (r4)** and climb to **r10**',
      ].join('\n'),
    )
    .setFooter({ text: 'Ability Arena League (AAL) • Official Competitive League' })
    .setTimestamp();

  const row = new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId(VERIFY_START_BUTTON_ID)
      .setLabel('Connect Roblox Account')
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
