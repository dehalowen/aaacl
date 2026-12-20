import {
  PermissionsBitField,
  type Client,
  type GuildBasedChannel,
} from 'discord.js';
import type { Logger } from 'pino';
import { AuthorizationError, ValidationError } from '../../shared/errors.js';
import type { HybridCommandDefinition } from '../../bot/commands/types.js';
import type { StaffAuditService } from './audit.service.js';
import type {
  ActorIdentity,
  RbacGuildPolicy,
  RbacService,
} from './rbac.service.js';

export interface QuarantineIsolationConfig {
  quarantinedRoleId: string | null;
  quarantineRoleId?: string | null;
  rulesChannelId: string | null;
  doNotTypeChannelId: string | null;
}

export interface QuarantineChannelTarget {
  id: string;
  name: string;
  applyOverwrite(
    roleId: string,
    perms: {
      ViewChannel: boolean;
      SendMessages?: boolean;
      AddReactions?: boolean;
    },
    reason: string,
  ): Promise<void>;
}

export interface QuarantineSyncSummary {
  updatedCount: number;
  allowedChannelIds: string[];
  skippedChannelNames: string[];
}

export async function runQuarantineChannelSync(params: {
  roleId: string;
  rulesChannelId: string | null;
  doNotTypeChannelId: string | null;
  channels: readonly QuarantineChannelTarget[];
  delayMs?: number;
  reason?: string;
}): Promise<QuarantineSyncSummary> {
  const {
    roleId,
    rulesChannelId,
    doNotTypeChannelId,
    channels,
    delayMs = 200,
    reason = 'AAL Quarantine strict channel isolation',
  } = params;

  let updatedCount = 0;
  const allowedChannelIds: string[] = [];
  const skippedChannelNames: string[] = [];

  for (const ch of channels) {
    try {
      if (rulesChannelId && ch.id === rulesChannelId) {
        await ch.applyOverwrite(
          roleId,
          { ViewChannel: true, SendMessages: false, AddReactions: false },
          reason,
        );
        allowedChannelIds.push(ch.id);
      } else if (doNotTypeChannelId && ch.id === doNotTypeChannelId) {
        // Do NOT overwrite SendMessages here so honeypot/trap behavior remains intact
        await ch.applyOverwrite(roleId, { ViewChannel: true }, reason);
        allowedChannelIds.push(ch.id);
      } else {
        await ch.applyOverwrite(roleId, { ViewChannel: false }, reason);
      }
      updatedCount += 1;
    } catch {
      skippedChannelNames.push(ch.name || ch.id);
    }
    if (delayMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }

  return { updatedCount, allowedChannelIds, skippedChannelNames };
}

export function createQuarantineSyncCommand(deps: {
  getClient: () => Client | null;
  rbacService: RbacService;
  auditService: StaffAuditService;
  loadPolicy: (guildId: string) => Promise<{
    rbacPolicy: RbacGuildPolicy;
    config: QuarantineIsolationConfig;
  }>;
  saveConfig: (
    guildId: string,
    patch: Partial<QuarantineIsolationConfig>,
  ) => Promise<void>;
  logger: Logger;
}): HybridCommandDefinition {
  return {
    name: 'quarantine-sync',
    description:
      'strictly hide all channels/categories from the Quarantined role except #rules and #do-not-type',
    accessLevel: 'MODERATOR',
    sensitiveStaffOnly: true,
    options: [
      {
        name: 'quarantined_role',
        description: 'role to isolate (saved to GuildConfig if provided)',
        type: 'role',
        required: false,
      },
      {
        name: 'rules_channel',
        description: 'read-only #rules channel allowed for Quarantined',
        type: 'channel',
        required: false,
      },
      {
        name: 'do_not_type_channel',
        description: 'visible #do-not-type trap channel allowed for Quarantined',
        type: 'channel',
        required: false,
      },
    ],
    async execute(ctx) {
      const client = deps.getClient();
      if (!client || !client.isReady()) {
        await ctx.reply({ content: 'Discord client is not ready yet.', ephemeral: true });
        return;
      }

      const { rbacPolicy, config } = await deps.loadPolicy(ctx.guildId);
      const actor: ActorIdentity = {
        discordId: ctx.actorDiscordId,
        roleIds: ctx.actorRoleIds,
      };
      const level = await deps.rbacService.assertAccessLevel(
        rbacPolicy,
        actor,
        'MODERATOR',
        'quarantine-sync',
      );

      const guild = await client.guilds.fetch(ctx.guildId);
      if (level !== 'FOUNDER') {
        const member = await guild.members.fetch(ctx.actorDiscordId).catch(() => null);
        if (!member?.permissions.has(PermissionsBitField.Flags.ManageChannels)) {
          throw new AuthorizationError(
            'You need `Manage Channels` permission to run `/quarantine-sync`.',
            'MISSING_MANAGE_CHANNELS',
          );
        }
      }

      const patch: Partial<QuarantineIsolationConfig> = {};
      if (typeof ctx.args.quarantined_role === 'string' && ctx.args.quarantined_role) {
        patch.quarantinedRoleId = ctx.args.quarantined_role;
        patch.quarantineRoleId = ctx.args.quarantined_role;
      }
      if (typeof ctx.args.rules_channel === 'string' && ctx.args.rules_channel) {
        patch.rulesChannelId = ctx.args.rules_channel;
      }
      if (typeof ctx.args.do_not_type_channel === 'string' && ctx.args.do_not_type_channel) {
        patch.doNotTypeChannelId = ctx.args.do_not_type_channel;
      }
      if (Object.keys(patch).length > 0) {
        await deps.saveConfig(ctx.guildId, patch);
      }

      const roleId = patch.quarantinedRoleId ?? config.quarantinedRoleId;
      const rulesChannelId = patch.rulesChannelId ?? config.rulesChannelId;
      const doNotTypeChannelId = patch.doNotTypeChannelId ?? config.doNotTypeChannelId;

      if (!roleId) {
        throw new ValidationError(
          'No Quarantined role configured. Pass `quarantined_role:` once to save and apply isolation.',
        );
      }

      const fetched = await guild.channels.fetch();
      const targets: QuarantineChannelTarget[] = [];
      for (const ch of fetched.values()) {
        if (!ch || !('permissionOverwrites' in ch)) continue;
        const gc = ch as GuildBasedChannel & {
          permissionOverwrites: {
            edit: (
              id: string,
              perms: Record<string, boolean>,
              opts?: { reason?: string },
            ) => Promise<unknown>;
          };
        };
        targets.push({
          id: gc.id,
          name: gc.name,
          async applyOverwrite(targetRoleId, perms, reason) {
            await gc.permissionOverwrites.edit(targetRoleId, perms, { reason });
          },
        });
      }

      const summary = await runQuarantineChannelSync({
        roleId,
        rulesChannelId,
        doNotTypeChannelId,
        channels: targets,
        delayMs: 180,
      });

      await deps.auditService.record({
        guildId: ctx.guildId,
        actorDiscordId: ctx.actorDiscordId,
        actorRoleLevel: deps.rbacService.toStaffRoleLevel(level),
        action: 'quarantine-sync',
        targetEntityId: roleId,
        reason: `Synced quarantine isolation across ${summary.updatedCount} channel(s) (skipped ${summary.skippedChannelNames.length})`,
        allowed: true,
        metadata: {
          roleId,
          rulesChannelId,
          doNotTypeChannelId,
          updatedCount: summary.updatedCount,
          skipped: summary.skippedChannelNames,
        },
      });

      const lines = [
        `🛡️ **Quarantine Isolation Synced** for <@&${roleId}>`,
        `• **Updated Channels/Categories:** \`${summary.updatedCount}\``,
        `• **Allowed Visible:** ${summary.allowedChannelIds.length > 0 ? summary.allowedChannelIds.map((id) => `<#${id}>`).join(', ') : '*None configured*'}`,
      ];
      if (summary.skippedChannelNames.length > 0) {
        lines.push(
          `• **Skipped (missing perms):** \`${summary.skippedChannelNames.slice(0, 15).join(', ')}\``,
        );
      }

      await ctx.reply({ content: lines.join('\n'), ephemeral: true });
    },
  };
}

export function bindQuarantineChannelCreateListener(params: {
  client: Client;
  loadConfig: (guildId: string) => Promise<QuarantineIsolationConfig | null>;
  logger: Logger;
}): void {
  const { client, loadConfig, logger } = params;
  client.on('channelCreate', async (channel) => {
    try {
      if (!('guildId' in channel) || !channel.guildId || !('permissionOverwrites' in channel)) {
        return;
      }
      const cfg = await loadConfig(channel.guildId);
      if (!cfg?.quarantinedRoleId) return;
      if (channel.id === cfg.rulesChannelId || channel.id === cfg.doNotTypeChannelId) {
        return;
      }
      await channel.permissionOverwrites.edit(
        cfg.quarantinedRoleId,
        { ViewChannel: false },
        { reason: 'AAL auto-lock new channel from Quarantined role' },
      );
    } catch (err) {
      logger.warn(
        { err, channelId: channel.id },
        'Failed to auto-apply Quarantined ViewChannel:false on new channel',
      );
    }
  });
}
