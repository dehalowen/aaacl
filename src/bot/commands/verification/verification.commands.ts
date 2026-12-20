import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  type Client,
  type MessageActionRowComponentBuilder,
  type TextChannel,
} from 'discord.js';
import type { HybridCommandDefinition } from '../types.js';
import type {
  BioVerificationChallenge,
  GameVerificationChallenge,
  RobloxVerificationService,
} from '../../../modules/verification/verification.service.js';

export const VERIFY_START_BUTTON_ID = 'aacl:verify:start';
export const VERIFY_BIO_OPEN_BUTTON_ID = 'aacl:verify:bio:open';
export const VERIFY_BIO_CHECK_BUTTON_ID = 'aacl:verify:bio:check';
export const VERIFY_BIO_NEW_CODE_BUTTON_ID = 'aacl:verify:bio:newcode';
export const VERIFY_GAME_NEW_CODE_BUTTON_ID = 'aacl:verify:game:newcode';
export const VERIFY_BIO_MODAL_ID = 'aacl:verify:bio:modal';
export const VERIFY_BIO_USERNAME_INPUT_ID = 'roblox_username';

export function buildGameVerifyReply(
  challenge: GameVerificationChallenge,
): {
  embeds: EmbedBuilder[];
  components: ActionRowBuilder<MessageActionRowComponentBuilder>[];
  ephemeral: true;
} {
  const unixExp = Math.floor(challenge.expiresAt.getTime() / 1000);
  const embed = new EmbedBuilder()
    .setTitle('verify ur roblox account in-game')
    .setColor(0x2ecc71)
    .setDescription(
      [
        '1. join the verification place in roblox',
        '2. enter this one-time code in-game:',
        `\`\`\`${challenge.code}\`\`\``,
        '3. once confirmed, u get the **Verified** role and unlock the server',
        '',
        `• code expires <t:${unixExp}:R> (single use)`,
        '• 1 roblox account per discord user, 30+ days old required',
      ].join('\n'),
    )
    .setFooter({ text: 'dont share ur personal code with anyone' });

  const row = new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId(VERIFY_GAME_NEW_CODE_BUTTON_ID)
      .setLabel('New Code')
      .setStyle(ButtonStyle.Primary)
      .setEmoji('🔄'),
  );

  if (challenge.gameUrl) {
    row.addComponents(
      new ButtonBuilder()
        .setLabel('Open Verify Game')
        .setStyle(ButtonStyle.Link)
        .setURL(challenge.gameUrl)
        .setEmoji('🎮'),
    );
  }

  return { embeds: [embed], components: [row], ephemeral: true };
}

export function buildBioPromptReply(ephemeral = true): {
  embeds: EmbedBuilder[];
  components: ActionRowBuilder<MessageActionRowComponentBuilder>[];
  ephemeral?: boolean;
} {
  const embed = new EmbedBuilder()
    .setTitle('verify ur roblox account')
    .setColor(0x3498db)
    .setDescription(
      [
        'click the button below and enter ur roblox username (or run `/verify username:YourName`)',
        '',
        '• takes 15 seconds right inside discord',
        '• 1 roblox account per discord user',
        '• accounts under 30 days old are blocked from ranked',
      ].join('\n'),
    );

  const row = new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId(VERIFY_BIO_OPEN_BUTTON_ID)
      .setLabel('Enter Roblox Username')
      .setStyle(ButtonStyle.Primary)
      .setEmoji('✅'),
  );

  return ephemeral ? { embeds: [embed], components: [row], ephemeral: true } : { embeds: [embed], components: [row] };
}

export function buildBioChallengeReply(
  challenge: BioVerificationChallenge,
): {
  embeds: EmbedBuilder[];
  components: ActionRowBuilder<MessageActionRowComponentBuilder>[];
  ephemeral: true;
} {
  const unixExp = Math.floor(challenge.expiresAt.getTime() / 1000);
  const embed = new EmbedBuilder()
    .setTitle('step 2: paste this code in ur roblox bio')
    .setColor(0x2ecc71)
    .setDescription(
      [
        `account: **@${challenge.robloxUsername}** ([open profile](${challenge.profileUrl}))`,
        '',
        '1. copy this code and paste it into ur roblox **About / Bio** section:',
        `\`\`\`${challenge.code}\`\`\``,
        '2. save ur roblox profile, then click **Check Bio & Verify** below',
        '',
        `code expires <t:${unixExp}:R> (u can remove it from ur bio right after)`,
      ].join('\n'),
    );

  const row = new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId(VERIFY_BIO_CHECK_BUTTON_ID)
      .setLabel('Check Bio & Verify')
      .setStyle(ButtonStyle.Success)
      .setEmoji('✅'),
    new ButtonBuilder()
      .setCustomId(VERIFY_BIO_NEW_CODE_BUTTON_ID)
      .setLabel('New Code')
      .setStyle(ButtonStyle.Primary)
      .setEmoji('🔄'),
    new ButtonBuilder()
      .setLabel('Open Roblox Profile')
      .setStyle(ButtonStyle.Link)
      .setURL(challenge.profileUrl),
    new ButtonBuilder()
      .setCustomId(VERIFY_BIO_OPEN_BUTTON_ID)
      .setLabel('Change Username')
      .setStyle(ButtonStyle.Secondary),
  );

  return { embeds: [embed], components: [row], ephemeral: true };
}

export function buildOAuthNotConfiguredReply(): {
  embeds: EmbedBuilder[];
  ephemeral: true;
} {
  const embed = new EmbedBuilder()
    .setTitle('⚙️ Roblox Verification Setup Pending')
    .setColor(0xf59e0b)
    .setDescription(
      [
        'Official Roblox OAuth 2.0 verification is currently being configured by staff.',
        '',
        '• **Status:** Missing `ROBLOX_CLIENT_ID` or `ROBLOX_CLIENT_SECRET` on the server.',
        '• Please check back shortly or notify a Founder in Discord.',
      ].join('\n'),
    )
    .setFooter({ text: 'Ability Arena League (AAL) Verification Portal' });

  return { embeds: [embed], ephemeral: true };
}

export function buildPrivateOAuthReply(
  startUrl: string,
  expiresAt: Date,
): {
  embeds: EmbedBuilder[];
  components: ActionRowBuilder<MessageActionRowComponentBuilder>[];
  ephemeral: true;
} {
  const unixExp = Math.floor(expiresAt.getTime() / 1000);
  const embed = new EmbedBuilder()
    .setTitle('🔗 Connect Your Roblox Account')
    .setColor(0x7c3aed)
    .setDescription(
      [
        'Complete 3 quick steps via official **Roblox OAuth 2.0**:',
        '',
        '**1.** Click **Connect Roblox Account** below',
        '**2.** Approve read-only profile access on Roblox',
        '**3.** Receive your **Verified** role & unlock competitive 1v1s instantly',
        '',
        '• Strict **1:1** Discord ↔ Roblox binding (30+ day account age required)',
        '• Tokens are revoked & discarded immediately after linking',
        `• Personal link expires <t:${unixExp}:R> (single use)`,
      ].join('\n'),
    )
    .setFooter({ text: 'Ability Arena League (AAL) • Never share your personal verification link' });

  const row = new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(
    new ButtonBuilder()
      .setLabel('Connect Roblox Account')
      .setStyle(ButtonStyle.Link)
      .setURL(startUrl)
      .setEmoji('🔗'),
  );

  return { embeds: [embed], components: [row], ephemeral: true };
}

export function buildPublicVerifyPromptReply(): {
  embeds: EmbedBuilder[];
  components: ActionRowBuilder<MessageActionRowComponentBuilder>[];
} {
  const embed = new EmbedBuilder()
    .setTitle('🔐 Ability Arena League (AAL) — Roblox Verification')
    .setColor(0x7c3aed)
    .setDescription(
      [
        'Link your Roblox account to unlock ranked 1v1 matchmaking, Elo tracking, and competitive channels.',
        '',
        '• **1.** Click **Connect Roblox Account** below (or run `/verify`)',
        '• **2.** Authorize through official **Roblox OAuth 2.0**',
        '• **3.** Instant **Verified** role & `1000 Elo (r4)` starting rank',
        '',
        '*Requires a Roblox account at least 30 days old. Strict 1 account per Discord user.*',
      ].join('\n'),
    )
    .setFooter({ text: 'Ability Arena League (AAL) • Competitive 1v1 & Team League for Ability Arena' });

  const row = new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId(VERIFY_START_BUTTON_ID)
      .setLabel('Connect Roblox Account')
      .setStyle(ButtonStyle.Primary)
      .setEmoji('🔗'),
  );

  return { embeds: [embed], components: [row] };
}

export function createVerificationCommands(
  verificationService: RobloxVerificationService,
  options?: {
    getClient?: () => Client | null;
    getVerificationChannelId?: (guildId: string) => Promise<string | null>;
  },
): HybridCommandDefinition[] {
  const verifyCommand: HybridCommandDefinition = {
    name: 'verify',
    description: 'link your roblox account',
    accessLevel: 'PUBLIC',
    async execute(ctx) {
      if (ctx.source === 'prefix') {
        // NEVER leak personal verification codes or OAuth session URLs into public channels via ?verify
        await ctx.reply(buildPublicVerifyPromptReply());
        return;
      }

      if (verificationService.getVerifyMode() === 'game') {
        const challenge = await verificationService.startGameVerification(
          ctx.guildId,
          ctx.actorDiscordId,
        );
        await ctx.reply(buildGameVerifyReply(challenge));
        return;
      }

      if (!verificationService.isOAuthConfigured()) {
        await ctx.reply(buildOAuthNotConfiguredReply());
        return;
      }

      const session = await verificationService.createVerificationSession(
        ctx.guildId,
        ctx.actorDiscordId,
      );
      await ctx.reply(buildPrivateOAuthReply(session.startUrl, session.expiresAt));
    },
  };

  const unlinkCommand: HybridCommandDefinition = {
    name: 'unlink',
    description: 'unlink your roblox account',
    accessLevel: 'PUBLIC',
    async execute(ctx) {
      const result = await verificationService.unlinkOwnAccount(
        ctx.guildId,
        ctx.actorDiscordId,
      );
      const unixCooldown = Math.floor(
        result.relinkCooldownUntil.getTime() / 1000,
      );

      await ctx.reply({
        content: `unlinked${result.previousRobloxUsername ? ` @${result.previousRobloxUsername}` : ''}. verified role removed, u can relink <t:${unixCooldown}:R> (${result.cooldownHours}h cooldown)`,
        ephemeral: true,
      });
    },
  };

  const verificationStatusCommand: HybridCommandDefinition = {
    name: 'verification-status',
    aliases: ['vstatus'],
    description: 'check your verify status',
    accessLevel: 'PUBLIC',
    async execute(ctx) {
      const status = await verificationService.getVerificationStatus(
        ctx.guildId,
        ctx.actorDiscordId,
      );

      const embed = new EmbedBuilder()
        .setTitle('🛡️ AACL Verification Status')
        .setColor(
          status.isVerified
            ? 0x2ecc71
            : status.underageFlagged
              ? 0xe74c3c
              : 0x95a5a6,
        );

      if (status.isVerified && status.robloxUserId && status.robloxUsername) {
        embed.addFields(
          { name: 'Status', value: '✅ Verified', inline: true },
          {
            name: 'Roblox Account',
            value: `[@${status.robloxUsername}](${status.profileUrl}) (\`${status.robloxUserId}\`)`,
            inline: true,
          },
          {
            name: 'Account Age',
            value:
              status.accountAgeDays !== null
                ? `${status.accountAgeDays} day(s)`
                : 'Unknown',
            inline: true,
          },
        );
        if (status.verifiedAt) {
          embed.addFields({
            name: 'Verified At',
            value: `<t:${Math.floor(status.verifiedAt.getTime() / 1000)}:F>`,
            inline: true,
          });
        }
        if (status.verificationOverriddenBy) {
          embed.addFields({
            name: 'Founder Override',
            value: `Approved by <@${status.verificationOverriddenBy}>`,
            inline: true,
          });
        }
      } else if (status.underageFlagged) {
        embed.setDescription(
          `⚠️ Your Roblox account${status.robloxUsername ? ` (**@${status.robloxUsername}**)` : ''} was flagged as below the minimum account age requirement (${status.accountAgeDays ?? '?'} days old) and is blocked from ranked matches. Contact a Founder if you believe this is an error.`,
        );
      } else {
        const cooldownText =
          status.relinkCooldownUntil && status.relinkCooldownUntil > new Date()
            ? `\n⏳ Relink cooldown expires <t:${Math.floor(status.relinkCooldownUntil.getTime() / 1000)}:R>.`
            : '';
        embed.setDescription(
          `❌ You are not verified yet. Run \`/verify\` to link your Roblox account.${cooldownText}`,
        );
      }

      await ctx.reply({ embeds: [embed], ephemeral: true });
    },
  };

  const robloxLookupCommand: HybridCommandDefinition = {
    name: 'roblox',
    description: 'see a players roblox profile',
    accessLevel: 'PUBLIC',
    options: [
      {
        name: 'member',
        description: 'player to look up',
        type: 'user',
        required: false,
      },
    ],
    async execute(ctx) {
      const targetDiscordId =
        typeof ctx.args.member === 'string' && ctx.args.member.length > 0
          ? ctx.args.member
          : ctx.actorDiscordId;

      const status = await verificationService.getVerificationStatus(
        ctx.guildId,
        targetDiscordId,
      );

      if (!status.isVerified || !status.robloxUserId || !status.robloxUsername) {
        await ctx.reply({
          content: `<@${targetDiscordId}> hasnt linked a roblox account yet`,
          ephemeral: true,
        });
        return;
      }

      const createdUnix = status.robloxAccountCreatedAt
        ? Math.floor(status.robloxAccountCreatedAt.getTime() / 1000)
        : null;

      const embed = new EmbedBuilder()
        .setTitle(`🎮 Verified Roblox Profile — @${status.robloxUsername}`)
        .setColor(0x2ecc71)
        .addFields(
          { name: 'Discord Member', value: `<@${targetDiscordId}>`, inline: true },
          { name: 'Roblox Username', value: `\`@${status.robloxUsername}\``, inline: true },
          {
            name: 'Display Name',
            value: status.robloxDisplayName ?? status.robloxUsername,
            inline: true,
          },
          { name: 'Roblox User ID', value: `\`${status.robloxUserId}\``, inline: true },
          {
            name: 'Account Age',
            value:
              status.accountAgeDays !== null
                ? `${status.accountAgeDays} day(s)${createdUnix ? ` (<t:${createdUnix}:D>)` : ''}`
                : 'Unknown',
            inline: true,
          },
          {
            name: 'Profile Link',
            value: `[Open on Roblox](${status.profileUrl})`,
            inline: true,
          },
        );

      const components: ActionRowBuilder<MessageActionRowComponentBuilder>[] =
        status.profileUrl
          ? [
              new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(
                new ButtonBuilder()
                  .setLabel(`View @${status.robloxUsername}`)
                  .setStyle(ButtonStyle.Link)
                  .setURL(status.profileUrl),
              ),
            ]
          : [];

      await ctx.reply({ embeds: [embed], components });
    },
  };

  const verificationOverrideCommand: HybridCommandDefinition = {
    name: 'verification-override',
    description: 'override verify age or cooldown',
    accessLevel: 'FOUNDER',
    sensitiveStaffOnly: true,
    options: [
      {
        name: 'action',
        description: 'override action',
        type: 'string',
        required: true,
        choices: [
          { name: 'Approve Underage Account', value: 'approve_underage' },
          { name: 'Force Unlink Account', value: 'force_unlink' },
          { name: 'Clear Relink Cooldown', value: 'clear_cooldown' },
        ],
      },
      {
        name: 'member',
        description: 'target player',
        type: 'user',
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
      const action = ctx.args.action as
        | 'approve_underage'
        | 'force_unlink'
        | 'clear_cooldown';
      const targetDiscordId = String(ctx.args.member ?? '');
      const reason = String(ctx.args.reason ?? '');

      const updated = await verificationService.founderOverride({
        guildId: ctx.guildId,
        actor: {
          discordId: ctx.actorDiscordId,
          roleIds: ctx.actorRoleIds,
        },
        targetDiscordId,
        action,
        reason,
      });

      await ctx.reply({
        content: [
          `✅ **Founder Verification Override Applied** (\`${action}\`)`,
          `• **Target:** <@${targetDiscordId}>`,
          `• **Verified:** \`${updated.isVerified}\` | **Roblox:** ${updated.robloxUsername ? `@${updated.robloxUsername}` : 'Unlinked'}`,
          `• **Reason:** ${reason}`,
        ].join('\n'),
        ephemeral: true,
      });
    },
  };

  const robloxBanCommand: HybridCommandDefinition = {
    name: 'roblox-ban',
    description: 'manage league-banned Roblox user IDs (anti alt-account evasion)',
    accessLevel: 'MODERATOR',
    sensitiveStaffOnly: true,
    subcommands: [
      {
        name: 'add',
        description: 'blacklist a Roblox user ID from verifying in this league',
        options: [
          {
            name: 'roblox_id',
            description: 'numeric Roblox User ID',
            type: 'string',
            required: true,
          },
          {
            name: 'reason',
            description: 'mandatory audit reason',
            type: 'string',
            required: true,
          },
          {
            name: 'days',
            description: 'optional ban duration in days (omit for permanent)',
            type: 'integer',
            required: false,
          },
        ],
        async execute(ctx) {
          const robloxUserId = String(ctx.args.roblox_id ?? '').trim();
          const reason = String(ctx.args.reason ?? '');
          const days =
            typeof ctx.args.days === 'number' ? Number(ctx.args.days) : null;

          const ban = await verificationService.banRobloxAccount({
            guildId: ctx.guildId,
            actor: {
              discordId: ctx.actorDiscordId,
              roleIds: ctx.actorRoleIds,
            },
            robloxUserId,
            reason,
            days,
          });

          const expText = ban.expiresAt
            ? `expires <t:${Math.floor(ban.expiresAt.getTime() / 1000)}:R>`
            : 'permanent';
          await ctx.reply({
            content: `🚫 blacklisted Roblox ID \`${ban.robloxUserId}\` (${expText}) | reason: ${ban.reason}`,
            ephemeral: true,
          });
        },
      },
      {
        name: 'remove',
        description: 'remove a Roblox user ID from the league blacklist',
        options: [
          {
            name: 'roblox_id',
            description: 'numeric Roblox User ID',
            type: 'string',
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
          const robloxUserId = String(ctx.args.roblox_id ?? '').trim();
          const reason = String(ctx.args.reason ?? '');
          const removed = await verificationService.unbanRobloxAccount({
            guildId: ctx.guildId,
            actor: {
              discordId: ctx.actorDiscordId,
              roleIds: ctx.actorRoleIds,
            },
            robloxUserId,
            reason,
          });
          await ctx.reply({
            content: removed
              ? `✅ removed Roblox ID \`${robloxUserId}\` from blacklist`
              : `Roblox ID \`${robloxUserId}\` was not on the blacklist`,
            ephemeral: true,
          });
        },
      },
      {
        name: 'list',
        description: 'list active league-banned Roblox user IDs',
        async execute(ctx) {
          const bans = await verificationService.listBannedRobloxAccounts({
            guildId: ctx.guildId,
            actor: {
              discordId: ctx.actorDiscordId,
              roleIds: ctx.actorRoleIds,
            },
          });
          const lines =
            bans.length === 0
              ? ['no blacklisted Roblox accounts right now']
              : bans.map((b) => {
                  const exp = b.expiresAt
                    ? `until <t:${Math.floor(b.expiresAt.getTime() / 1000)}:R>`
                    : 'permanent';
                  return `• \`${b.robloxUserId}\` (${exp}) — ${b.reason} *(by <@${b.bannedByDiscordId}>)*`;
                });
          const embed = new EmbedBuilder()
            .setTitle('🚫 Blacklisted Roblox Accounts')
            .setColor(0xef4444)
            .setDescription(lines.join('\n').slice(0, 4000))
            .setTimestamp();
          await ctx.reply({ embeds: [embed], ephemeral: true });
        },
      },
    ],
  };

  const verifyPanelCommand: HybridCommandDefinition = {
    name: 'verify-panel',
    description: 'post and pin a clean verification panel in #verification',
    accessLevel: 'FOUNDER',
    sensitiveStaffOnly: true,
    async execute(ctx) {
      const client = options?.getClient?.();
      if (!client || !client.isReady()) {
        await ctx.reply({
          content: 'discord client isnt ready yet',
          ephemeral: true,
        });
        return;
      }
      const targetChannelId =
        (await options?.getVerificationChannelId?.(ctx.guildId).catch(() => null)) ??
        ctx.channelId;
      const ch = await client.channels.fetch(targetChannelId).catch(() => null);
      if (!ch || !ch.isTextBased() || !('send' in ch)) {
        await ctx.reply({
          content: 'couldnt access the verification channel',
          ephemeral: true,
        });
        return;
      }
      const payload = buildPublicVerifyPromptReply();
      const sent = await (ch as TextChannel).send(payload);
      await sent.pin().catch(() => undefined);
      await ctx.reply({
        content: `✅ verification panel posted & pinned in <#${targetChannelId}>`,
        ephemeral: true,
      });
    },
  };

  return [
    verifyCommand,
    unlinkCommand,
    verificationStatusCommand,
    robloxLookupCommand,
    verificationOverrideCommand,
    robloxBanCommand,
    verifyPanelCommand,
  ];
}
