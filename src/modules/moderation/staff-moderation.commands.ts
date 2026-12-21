import {
  EmbedBuilder,
  PermissionFlagsBits,
  type Client,
  type Guild,
  type Message,
} from 'discord.js';
import type { Logger } from 'pino';
import {
  AuthorizationError,
  ValidationError,
} from '../../shared/errors.js';
import type { HybridCommandDefinition } from '../../bot/commands/types.js';
import type { StaffAuditService } from '../security/audit.service.js';
import {
  GLOBAL_LOCKDOWN_TARGET,
  type SecurityShieldService,
} from '../security/security-shield.service.js';
import {
  WARNING_CATEGORIES,
  buildWarningsEmbed,
  type WarningService,
} from './warning.service.js';

const SNOWFLAKE_RE = /^(?:<@!?(\d{17,20})>|(\d{17,20}))$/;

export function parseSnowflakeToken(raw: string | undefined): string | null {
  if (!raw) return null;
  const m = raw.trim().match(SNOWFLAKE_RE);
  return m ? (m[1] ?? m[2] ?? null) : null;
}

export interface StaffModerationDeps {
  getClient: () => Client | null;
  warningService: WarningService;
  securityShield: SecurityShieldService;
  auditService: StaffAuditService;
  loadStaffPolicy: (guildId: string) => Promise<{
    founderIds: string[];
    moderatorRoleIds: string[];
    quarantineRoleId: string | null;
    prefix: string;
  }>;
  getFastPrefix?: (guildId: string) => string | undefined;
  logger: Logger;
}

function isActorOwnerOrFounder(params: {
  guildOwnerId: string | undefined;
  actorDiscordId: string;
  founderIds: readonly string[];
}): boolean {
  return (
    (Boolean(params.guildOwnerId) && params.actorDiscordId === params.guildOwnerId) ||
    params.founderIds.includes(params.actorDiscordId)
  );
}

function isActorModeratorOrAbove(params: {
  guildOwnerId: string | undefined;
  actorDiscordId: string;
  actorRoleIds: readonly string[];
  founderIds: readonly string[];
  moderatorRoleIds: readonly string[];
}): boolean {
  if (isActorOwnerOrFounder(params)) return true;
  return params.actorRoleIds.some((id) => params.moderatorRoleIds.includes(id));
}

async function assertPunishHierarchy(params: {
  guild: Guild;
  actorDiscordId: string;
  actorRoleIds: readonly string[];
  targetDiscordId: string;
  founderIds: readonly string[];
  action: 'ban' | 'kick';
  botId: string;
}): Promise<{ targetIsMember: boolean; targetRolePos?: number }> {
  const { guild, actorDiscordId, targetDiscordId, founderIds, action, botId } = params;
  if (targetDiscordId === actorDiscordId) {
    throw new ValidationError(`You cannot ${action} yourself.`);
  }
  if (targetDiscordId === botId) {
    throw new ValidationError(`You cannot ${action} the bot itself.`);
  }
  if (targetDiscordId === guild.ownerId) {
    throw new AuthorizationError(`You cannot ${action} the Server Owner.`, 'IMMUNE_TARGET');
  }
  const actorIsOwner = actorDiscordId === guild.ownerId;
  if (founderIds.includes(targetDiscordId) && !actorIsOwner) {
    throw new AuthorizationError(`You cannot ${action} a Founder.`, 'IMMUNE_TARGET');
  }

  const me = guild.members.me ?? (await guild.members.fetchMe());
  const neededPerm =
    action === 'ban' ? PermissionFlagsBits.BanMembers : PermissionFlagsBits.KickMembers;
  if (!me.permissions.has(neededPerm)) {
    throw new AuthorizationError(
      `Bot is missing \`${action === 'ban' ? 'Ban Members' : 'Kick Members'}\` permission.`,
      'BOT_MISSING_PERMISSIONS',
    );
  }

  const targetMember = await guild.members.fetch(targetDiscordId).catch(() => null);
  if (!targetMember) {
    if (action === 'kick') {
      throw new ValidationError('That user is not currently in this server.');
    }
    return { targetIsMember: false };
  }

  if (targetMember.roles.highest.position >= me.roles.highest.position) {
    throw new AuthorizationError(
      `Bot role hierarchy error: cannot ${action} a member with an equal or higher role than the bot.`,
      'BOT_ROLE_HIERARCHY_BLOCKED',
    );
  }

  if (!actorIsOwner) {
    const actorMember = await guild.members.fetch(actorDiscordId).catch(() => null);
    if (!actorMember || targetMember.roles.highest.position >= actorMember.roles.highest.position) {
      throw new AuthorizationError(
        `Role hierarchy error: cannot ${action} a member with an equal or higher role than yours.`,
        'ACTOR_ROLE_HIERARCHY_BLOCKED',
      );
    }
  }

  return { targetIsMember: true, targetRolePos: targetMember.roles.highest.position };
}

export function createPhase20Commands(deps: StaffModerationDeps): HybridCommandDefinition[] {
  const warnCmd: HybridCommandDefinition = {
    name: 'warn',
    description: 'Issue a persistent warning to a player (Moderator+)',
    accessLevel: 'MODERATOR',
    options: [
      { name: 'player', description: 'Player to warn', type: 'user', required: true },
      { name: 'reason', description: 'Reason for the warning (1-500 chars)', type: 'string', required: true },
      {
        name: 'category',
        description: 'Warning category',
        type: 'string',
        required: false,
        choices: WARNING_CATEGORIES.map((c) => ({ name: c, value: c })),
      },
    ],
    async execute(ctx) {
      const client = deps.getClient();
      const policy = await deps.loadStaffPolicy(ctx.guildId);
      const isOwner = Boolean(ctx.guildOwnerId && ctx.actorDiscordId === ctx.guildOwnerId);
      const isFounder = isActorOwnerOrFounder({
        guildOwnerId: ctx.guildOwnerId,
        actorDiscordId: ctx.actorDiscordId,
        founderIds: policy.founderIds,
      });

      if (!isFounder && (await deps.securityShield.isGlobalLockdownActive(ctx.guildId))) {
        await ctx.reply({ content: '🔒 Bot moderation is under emergency GLOBAL LOCKDOWN.', ephemeral: true });
        return;
      }
      const burst = await deps.securityShield.checkAndRecordStaffAction({
        guildId: ctx.guildId,
        staffDiscordId: ctx.actorDiscordId,
        isGuildOwner: isOwner,
        action: 'WARN',
      });
      if (!burst.allowed) {
        await ctx.reply({ content: `🚨 ${burst.reason}`, ephemeral: true });
        return;
      }

      const targetId = String(ctx.args.player ?? '').trim();
      const reason = String(ctx.args.reason ?? '').trim();
      const category = typeof ctx.args.category === 'string' ? ctx.args.category : 'OTHER';

      let targetIsBot = false;
      let targetRolePos: number | undefined;
      let actorRolePos: number | undefined;
      let targetIsOwner = Boolean(ctx.guildOwnerId && targetId === ctx.guildOwnerId);
      if (client?.isReady()) {
        const guild = await client.guilds.fetch(ctx.guildId).catch(() => null);
        if (guild) {
          targetIsOwner = targetId === guild.ownerId;
          const [tMem, aMem] = await Promise.all([
            guild.members.fetch(targetId).catch(() => null),
            guild.members.fetch(ctx.actorDiscordId).catch(() => null),
          ]);
          targetIsBot = Boolean(tMem?.user.bot);
          targetRolePos = tMem?.roles.highest.position;
          actorRolePos = aMem?.roles.highest.position;
        }
      }

      const res = await deps.warningService.issueWarning({
        guildId: ctx.guildId,
        targetDiscordId: targetId,
        targetIsBot,
        targetIsOwner,
        targetIsFounder: policy.founderIds.includes(targetId),
        targetHighestRolePos: targetRolePos,
        moderatorDiscordId: ctx.actorDiscordId,
        moderatorIsOwner: isOwner,
        moderatorIsFounder: isFounder,
        moderatorHighestRolePos: actorRolePos,
        reason,
        category,
      });

      // Best-effort DM target (ignore 50007 DM closed)
      if (client?.isReady()) {
        const u = await client.users.fetch(targetId).catch(() => null);
        if (u) {
          await u
            .send(
              `⚠️ You received a warning in **Ability Arena League (AAL)**\n• **Category:** \`${res.warning.category}\`\n• **Reason:** ${res.warning.reason}\n• **Active Warnings:** \`${res.activeCount}\` (${res.guidance})`,
            )
            .catch(() => undefined);
        }
      }

      await ctx.reply({
        content: `⚠️ Warned <@${targetId}> (\`${res.warning.id.slice(-8)}\` • \`${res.warning.category}\`).\n• **Reason:** ${res.warning.reason}\n• **Total Active Warnings:** \`${res.activeCount}\` — **${res.guidance}**`,
        ephemeral: false,
      });
    },
  };

  const warncheckCmd: HybridCommandDefinition = {
    name: 'warncheck',
    description: 'Check active warnings (members: self only; mods: any player)',
    accessLevel: 'PUBLIC',
    options: [
      { name: 'player', description: 'Player to inspect (mods+ only for others)', type: 'user', required: false },
    ],
    async execute(ctx) {
      const policy = await deps.loadStaffPolicy(ctx.guildId);
      const isMod = isActorModeratorOrAbove({
        guildOwnerId: ctx.guildOwnerId,
        actorDiscordId: ctx.actorDiscordId,
        actorRoleIds: ctx.actorRoleIds,
        founderIds: policy.founderIds,
        moderatorRoleIds: policy.moderatorRoleIds,
      });
      const requested = typeof ctx.args.player === 'string' && ctx.args.player.trim()
        ? ctx.args.player.trim()
        : ctx.actorDiscordId;
      if (requested !== ctx.actorDiscordId && !isMod) {
        await ctx.reply({
          content: 'You can only check your own warnings. Moderators can check other players.',
          ephemeral: true,
        });
        return;
      }
      const data = await deps.warningService.getWarnings({
        guildId: ctx.guildId,
        targetDiscordId: requested,
      });
      const embed = buildWarningsEmbed({
        targetDiscordId: requested,
        ...data,
      });
      await ctx.reply({ embeds: [embed], ephemeral: !isMod });
    },
  };

  const warnRemoveCmd: HybridCommandDefinition = {
    name: 'warn-remove',
    description: 'Revoke a warning by ID (Owner / Founder only)',
    accessLevel: 'FOUNDER',
    sensitiveStaffOnly: true,
    options: [
      { name: 'warning_id', description: 'Full warning ID to revoke', type: 'string', required: true },
      { name: 'reason', description: 'Reason for revoking this warning', type: 'string', required: true },
    ],
    async execute(ctx) {
      const policy = await deps.loadStaffPolicy(ctx.guildId);
      const isOwnerOrFounder = isActorOwnerOrFounder({
        guildOwnerId: ctx.guildOwnerId,
        actorDiscordId: ctx.actorDiscordId,
        founderIds: policy.founderIds,
      });
      const updated = await deps.warningService.revokeWarning({
        guildId: ctx.guildId,
        warningId: String(ctx.args.warning_id ?? ''),
        actorDiscordId: ctx.actorDiscordId,
        actorIsOwnerOrFounder: isOwnerOrFounder,
        reason: String(ctx.args.reason ?? ''),
      });
      await ctx.reply({
        content: `✅ Revoked warning \`${updated.id.slice(-8)}\` for <@${updated.targetDiscordId}>.`,
        ephemeral: true,
      });
    },
  };

  const banCmd: HybridCommandDefinition = {
    name: 'ban',
    description: 'Ban a player or User ID from the server (Moderator+)',
    accessLevel: 'MODERATOR',
    options: [
      { name: 'player', description: 'Player to ban (or pass user_id)', type: 'user', required: false },
      { name: 'user_id', description: 'Raw Discord User ID for hackban', type: 'string', required: false },
      { name: 'reason', description: 'Reason for the ban', type: 'string', required: true },
      { name: 'delete_days', description: 'Delete message history (0-7 days)', type: 'integer', required: false, minValue: 0, maxValue: 7 },
    ],
    async execute(ctx) {
      const client = deps.getClient();
      if (!client?.isReady()) {
        await ctx.reply({ content: 'Discord client is not ready.', ephemeral: true });
        return;
      }
      const policy = await deps.loadStaffPolicy(ctx.guildId);
      const isOwner = Boolean(ctx.guildOwnerId && ctx.actorDiscordId === ctx.guildOwnerId);
      const isFounder = isActorOwnerOrFounder({
        guildOwnerId: ctx.guildOwnerId,
        actorDiscordId: ctx.actorDiscordId,
        founderIds: policy.founderIds,
      });
      if (!isFounder && (await deps.securityShield.isGlobalLockdownActive(ctx.guildId))) {
        await ctx.reply({ content: '🔒 Bot moderation is under emergency GLOBAL LOCKDOWN.', ephemeral: true });
        return;
      }
      const burst = await deps.securityShield.checkAndRecordStaffAction({
        guildId: ctx.guildId,
        staffDiscordId: ctx.actorDiscordId,
        isGuildOwner: isOwner,
        action: 'BAN',
      });
      if (!burst.allowed) {
        await ctx.reply({ content: `🚨 ${burst.reason}`, ephemeral: true });
        return;
      }

      const rawTarget =
        (typeof ctx.args.player === 'string' && ctx.args.player) ||
        (typeof ctx.args.user_id === 'string' && ctx.args.user_id) ||
        '';
      const targetId = parseSnowflakeToken(rawTarget);
      if (!targetId) {
        await ctx.reply({ content: 'Provide a valid `@player` or 17-20 digit `user_id`.', ephemeral: true });
        return;
      }
      const reason = String(ctx.args.reason ?? 'No reason provided').trim().slice(0, 400);
      const deleteDays = Math.min(7, Math.max(0, Number(ctx.args.delete_days ?? 0) || 0));

      const guild = await client.guilds.fetch(ctx.guildId);
      await assertPunishHierarchy({
        guild,
        actorDiscordId: ctx.actorDiscordId,
        actorRoleIds: ctx.actorRoleIds,
        targetDiscordId: targetId,
        founderIds: policy.founderIds,
        action: 'ban',
        botId: client.user.id,
      });

      const targetUser = await client.users.fetch(targetId).catch(() => null);
      if (targetUser) {
        await targetUser
          .send(`🔨 You have been banned from **Ability Arena League (AAL)**.\n• **Reason:** ${reason}`)
          .catch(() => undefined);
      }

      await guild.members.ban(targetId, {
        reason: `[AAL by ${ctx.actorDiscordId}] ${reason}`,
        deleteMessageSeconds: deleteDays * 86_400,
      });

      await deps.auditService.record({
        guildId: ctx.guildId,
        actorDiscordId: ctx.actorDiscordId,
        actorRoleLevel: isFounder ? 'FOUNDER' : 'MODERATOR',
        action: 'ban',
        targetDiscordId: targetId,
        reason,
        allowed: true,
        metadata: { deleteDays },
      });

      await ctx.reply({
        content: `🔨 Banned <@${targetId}> (\`${targetId}\`).\n• **Reason:** ${reason}`,
        ephemeral: false,
      });
    },
  };

  const kickCmd: HybridCommandDefinition = {
    name: 'kick',
    description: 'Kick a player from the server (Moderator+)',
    accessLevel: 'MODERATOR',
    options: [
      { name: 'player', description: 'Player to kick', type: 'user', required: true },
      { name: 'reason', description: 'Reason for the kick', type: 'string', required: true },
    ],
    async execute(ctx) {
      const client = deps.getClient();
      if (!client?.isReady()) {
        await ctx.reply({ content: 'Discord client is not ready.', ephemeral: true });
        return;
      }
      const policy = await deps.loadStaffPolicy(ctx.guildId);
      const isOwner = Boolean(ctx.guildOwnerId && ctx.actorDiscordId === ctx.guildOwnerId);
      const isFounder = isActorOwnerOrFounder({
        guildOwnerId: ctx.guildOwnerId,
        actorDiscordId: ctx.actorDiscordId,
        founderIds: policy.founderIds,
      });
      if (!isFounder && (await deps.securityShield.isGlobalLockdownActive(ctx.guildId))) {
        await ctx.reply({ content: '🔒 Bot moderation is under emergency GLOBAL LOCKDOWN.', ephemeral: true });
        return;
      }
      const burst = await deps.securityShield.checkAndRecordStaffAction({
        guildId: ctx.guildId,
        staffDiscordId: ctx.actorDiscordId,
        isGuildOwner: isOwner,
        action: 'KICK',
      });
      if (!burst.allowed) {
        await ctx.reply({ content: `🚨 ${burst.reason}`, ephemeral: true });
        return;
      }

      const targetId = parseSnowflakeToken(String(ctx.args.player ?? ''));
      if (!targetId) {
        await ctx.reply({ content: 'Provide a valid `@player`.', ephemeral: true });
        return;
      }
      const reason = String(ctx.args.reason ?? 'No reason provided').trim().slice(0, 400);

      const guild = await client.guilds.fetch(ctx.guildId);
      await assertPunishHierarchy({
        guild,
        actorDiscordId: ctx.actorDiscordId,
        actorRoleIds: ctx.actorRoleIds,
        targetDiscordId: targetId,
        founderIds: policy.founderIds,
        action: 'kick',
        botId: client.user.id,
      });

      const targetMember = await guild.members.fetch(targetId);
      await targetMember.user
        .send(`👢 You have been kicked from **Ability Arena League (AAL)**.\n• **Reason:** ${reason}`)
        .catch(() => undefined);
      await targetMember.kick(`[AAL by ${ctx.actorDiscordId}] ${reason}`);

      await deps.auditService.record({
        guildId: ctx.guildId,
        actorDiscordId: ctx.actorDiscordId,
        actorRoleLevel: isFounder ? 'FOUNDER' : 'MODERATOR',
        action: 'kick',
        targetDiscordId: targetId,
        reason,
        allowed: true,
      });

      await ctx.reply({
        content: `👢 Kicked <@${targetId}>.\n• **Reason:** ${reason}`,
        ephemeral: false,
      });
    },
  };

  const securityCmd: HybridCommandDefinition = {
    name: 'security',
    description: 'Anti-Hack fortress status, emergency lockdown, and staff unfreeze (Owner/Founder)',
    accessLevel: 'FOUNDER',
    sensitiveStaffOnly: true,
    subcommands: [
      {
        name: 'status',
        description: 'Inspect active Anti-Hack locks and global lockdown state',
        async execute(ctx) {
          const locks = await deps.securityShield.getActiveLocks(ctx.guildId);
          const globalOn = locks.some((l) => l.targetDiscordId === GLOBAL_LOCKDOWN_TARGET);
          const staffLocks = locks.filter((l) => l.targetDiscordId !== GLOBAL_LOCKDOWN_TARGET);
          const embed = new EmbedBuilder()
            .setTitle('🛡️ AAL Anti-Hack Fortress Status')
            .setColor(globalOn || staffLocks.length > 0 ? 0xef4444 : 0x22c55e)
            .addFields(
              { name: 'Global Lockdown', value: globalOn ? '🔒 **ACTIVE**' : '🟢 Off', inline: true },
              { name: 'Frozen Staff', value: `\`${staffLocks.length}\``, inline: true },
              {
                name: 'Active Locks',
                value:
                  staffLocks.length === 0
                    ? 'None — all staff clear.'
                    : staffLocks
                        .slice(0, 10)
                        .map((l) => `• <@${l.targetDiscordId}> — ${l.reason} (\`${l.triggeredBy}\`)`)
                        .join('\n')
                        .slice(0, 1024),
                inline: false,
              },
            )
            .setTimestamp();
          await ctx.reply({ embeds: [embed], ephemeral: true });
        },
      },
      {
        name: 'lockdown',
        description: 'Activate emergency global bot lockdown',
        options: [{ name: 'reason', description: 'Optional reason', type: 'string', required: false }],
        async execute(ctx) {
          const reason = typeof ctx.args.reason === 'string' ? ctx.args.reason : undefined;
          await deps.securityShield.setGlobalLockdown({
            guildId: ctx.guildId,
            actorDiscordId: ctx.actorDiscordId,
            active: true,
            reason,
          });
          await ctx.reply({
            content: '🔒 **EMERGENCY GLOBAL LOCKDOWN ACTIVATED.** All mod/admin actions are frozen except Owner/Founders.',
            ephemeral: true,
          });
        },
      },
      {
        name: 'unlock',
        description: 'Lift emergency global bot lockdown',
        async execute(ctx) {
          await deps.securityShield.setGlobalLockdown({
            guildId: ctx.guildId,
            actorDiscordId: ctx.actorDiscordId,
            active: false,
          });
          await ctx.reply({
            content: '🟢 **Global lockdown lifted.** Normal staff moderation restored.',
            ephemeral: true,
          });
        },
      },
      {
        name: 'unfreeze',
        description: 'Unfreeze an auto-locked moderator account',
        options: [{ name: 'staff', description: 'Staff member to unfreeze', type: 'user', required: true }],
        async execute(ctx) {
          const targetId = String(ctx.args.staff ?? '').trim();
          const count = await deps.securityShield.unfreezeStaff({
            guildId: ctx.guildId,
            targetDiscordId: targetId,
            actorDiscordId: ctx.actorDiscordId,
          });
          await ctx.reply({
            content: count > 0
              ? `🟢 Unfroze <@${targetId}> (${count} lock(s) cleared).`
              : `<@${targetId}> had no active security locks.`,
            ephemeral: true,
          });
        },
      },
    ],
  };

  return [warnCmd, warncheckCmd, warnRemoveCmd, banCmd, kickCmd, securityCmd];
}

/**
 * Hardened Prefix Command Handler for `?warn`, `?warncheck`, `?ban`, `?kick`.
 * Strict rules: ignores bots/webhooks/system/DMs/quarantined, rate-limits 5/10s,
 * sets allowedMentions: { parse: [], repliedUser: false } on ALL replies.
 */
export async function handlePrefixModerationMessage(
  message: Message,
  deps: StaffModerationDeps,
): Promise<boolean> {
  if (message.author.bot || message.webhookId || message.system || !message.guild || !message.guildId) {
    return false;
  }

  // Fast-path prefix check before hitting DB so ordinary chat triggers zero queries
  const fastPrefix = deps.getFastPrefix?.(message.guildId);
  if (fastPrefix && !message.content.startsWith(fastPrefix)) return false;

  const policy = await deps.loadStaffPolicy(message.guildId);
  const prefix = policy.prefix || '?';
  if (!message.content.startsWith(prefix)) return false;

  const rawBody = message.content.slice(prefix.length).trim();
  if (!rawBody) return false;

  const parts = rawBody.split(/\s+/);
  const cmdName = (parts[0] ?? '').toLowerCase();
  if (!['warn', 'warncheck', 'ban', 'kick'].includes(cmdName)) return false;

  const safeReply = async (payload: { content?: string; embeds?: EmbedBuilder[] }) => {
    await message.reply({
      ...payload,
      allowedMentions: { parse: [], repliedUser: false },
    });
  };

  // Quarantine hard block
  const memberRoles = message.member ? Array.from(message.member.roles.cache.keys()) : [];
  const isOwner = message.author.id === message.guild.ownerId;
  const isFounder = isActorOwnerOrFounder({
    guildOwnerId: message.guild.ownerId,
    actorDiscordId: message.author.id,
    founderIds: policy.founderIds,
  });
  if (policy.quarantineRoleId && memberRoles.includes(policy.quarantineRoleId) && !isFounder) {
    return true; // Silently ignore quarantined users
  }

  // Per-user prefix rate limit (5 cmds / 10s)
  if (!deps.securityShield.checkPrefixRateLimit(message.author.id)) {
    await safeReply({ content: '⏳ Rate limit exceeded. Wait a few seconds before running another prefix command.' });
    return true;
  }

  const isMod = isActorModeratorOrAbove({
    guildOwnerId: message.guild.ownerId,
    actorDiscordId: message.author.id,
    actorRoleIds: memberRoles,
    founderIds: policy.founderIds,
    moderatorRoleIds: policy.moderatorRoleIds,
  });

  try {
    if (cmdName === 'warncheck') {
      const targetId = parts[1] ? parseSnowflakeToken(parts[1]) : message.author.id;
      if (!targetId) {
        await safeReply({ content: 'Usage: `?warncheck [@player or user_id]`' });
        return true;
      }
      if (targetId !== message.author.id && !isMod) {
        await safeReply({ content: 'You can only check your own warnings.' });
        return true;
      }
      const data = await deps.warningService.getWarnings({
        guildId: message.guildId,
        targetDiscordId: targetId,
      });
      await safeReply({ embeds: [buildWarningsEmbed({ targetDiscordId: targetId, ...data })] });
      return true;
    }

    // Mutating commands strictly require MODERATOR+
    if (!isMod) {
      await safeReply({ content: 'You need Moderator permissions to use this command.' });
      return true;
    }

    if (!isFounder && (await deps.securityShield.isGlobalLockdownActive(message.guildId))) {
      await safeReply({ content: '🔒 Bot moderation is under emergency GLOBAL LOCKDOWN.' });
      return true;
    }

    const targetId = parseSnowflakeToken(parts[1]);
    if (!targetId) {
      await safeReply({ content: `Usage: \`${prefix}${cmdName} @player [reason]\`` });
      return true;
    }
    const reason = parts.slice(2).join(' ').trim().slice(0, 400) || 'No reason provided';

    if (cmdName === 'warn') {
      if (parts.slice(2).join(' ').trim().length === 0) {
        await safeReply({ content: `Usage: \`${prefix}warn @player <reason>\`` });
        return true;
      }
      const burst = await deps.securityShield.checkAndRecordStaffAction({
        guildId: message.guildId,
        staffDiscordId: message.author.id,
        isGuildOwner: isOwner,
        action: 'WARN',
      });
      if (!burst.allowed) {
        await safeReply({ content: `🚨 ${burst.reason}` });
        return true;
      }
      const tMem = await message.guild.members.fetch(targetId).catch(() => null);
      const res = await deps.warningService.issueWarning({
        guildId: message.guildId,
        targetDiscordId: targetId,
        targetIsBot: Boolean(tMem?.user.bot),
        targetIsOwner: targetId === message.guild.ownerId,
        targetIsFounder: policy.founderIds.includes(targetId),
        targetHighestRolePos: tMem?.roles.highest.position,
        moderatorDiscordId: message.author.id,
        moderatorIsOwner: isOwner,
        moderatorIsFounder: isFounder,
        moderatorHighestRolePos: message.member?.roles.highest.position,
        reason,
      });
      await safeReply({
        content: `⚠️ Warned <@${targetId}> (\`${res.warning.id.slice(-8)}\`). Reason: ${res.warning.reason}\nActive: \`${res.activeCount}\` — **${res.guidance}**`,
      });
      return true;
    }

    if (cmdName === 'ban' || cmdName === 'kick') {
      const burst = await deps.securityShield.checkAndRecordStaffAction({
        guildId: message.guildId,
        staffDiscordId: message.author.id,
        isGuildOwner: isOwner,
        action: cmdName === 'ban' ? 'BAN' : 'KICK',
      });
      if (!burst.allowed) {
        await safeReply({ content: `🚨 ${burst.reason}` });
        return true;
      }
      await assertPunishHierarchy({
        guild: message.guild,
        actorDiscordId: message.author.id,
        actorRoleIds: memberRoles,
        targetDiscordId: targetId,
        founderIds: policy.founderIds,
        action: cmdName,
        botId: message.client.user.id,
      });
      if (cmdName === 'ban') {
        await message.guild.members.ban(targetId, { reason: `[AAL by ${message.author.id}] ${reason}` });
      } else {
        const mem = await message.guild.members.fetch(targetId);
        await mem.kick(`[AAL by ${message.author.id}] ${reason}`);
      }
      await deps.auditService.record({
        guildId: message.guildId,
        actorDiscordId: message.author.id,
        actorRoleLevel: isFounder ? 'FOUNDER' : 'MODERATOR',
        action: cmdName,
        targetDiscordId: targetId,
        reason,
        allowed: true,
      });
      await safeReply({
        content: `${cmdName === 'ban' ? '🔨 Banned' : '👢 Kicked'} <@${targetId}> (\`${targetId}\`). Reason: ${reason}`,
      });
      return true;
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Moderation command failed.';
    deps.logger.warn({ err, cmdName, guildId: message.guildId }, 'Prefix moderation error');
    await safeReply({ content: `❌ ${msg}` });
  }

  return true;
}
