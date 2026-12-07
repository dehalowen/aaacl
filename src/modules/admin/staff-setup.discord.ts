import {
  ChannelType,
  PermissionsBitField,
  type Client,
  type OverwriteResolvable,
} from 'discord.js';
import type { GuildProvisioningAdapter } from './admin.service.js';

export function createDiscordGuildProvisioningAdapter(
  client: Client,
): GuildProvisioningAdapter {
  return {
    async findChannelByName(guildId, name) {
      if (!client.isReady()) return null;
      const guild = await client.guilds.fetch(guildId);
      const channels = await guild.channels.fetch();
      const target = name.toLowerCase();
      for (const ch of channels.values()) {
        if (ch && ch.type === ChannelType.GuildText && ch.name.toLowerCase() === target) {
          return { id: ch.id, name: ch.name };
        }
      }
      return null;
    },

    async createTextChannel(params) {
      const guild = await client.guilds.fetch(params.guildId);
      const overwrites: OverwriteResolvable[] = [];
      const botId = client.user?.id;

      if (params.visibility === 'LOCKED_STAFF') {
        overwrites.push({
          id: guild.roles.everyone.id,
          deny: [PermissionsBitField.Flags.ViewChannel],
        });
        if (botId) {
          overwrites.push({
            id: botId,
            allow: [
              PermissionsBitField.Flags.ViewChannel,
              PermissionsBitField.Flags.SendMessages,
              PermissionsBitField.Flags.EmbedLinks,
            ],
          });
        }
        for (const modRoleId of params.moderatorRoleIds) {
          overwrites.push({
            id: modRoleId,
            allow: [
              PermissionsBitField.Flags.ViewChannel,
              PermissionsBitField.Flags.SendMessages,
              PermissionsBitField.Flags.ReadMessageHistory,
            ],
          });
        }
        for (const founderId of params.founderIds) {
          overwrites.push({
            id: founderId,
            allow: [
              PermissionsBitField.Flags.ViewChannel,
              PermissionsBitField.Flags.SendMessages,
              PermissionsBitField.Flags.ReadMessageHistory,
            ],
          });
        }
      } else if (params.visibility === 'HONEYPOT') {
        // Honeypot #do-not-type: visible to @everyone, hidden from Verified role so real players never type in it
        overwrites.push({
          id: guild.roles.everyone.id,
          allow: [
            PermissionsBitField.Flags.ViewChannel,
            PermissionsBitField.Flags.SendMessages,
          ],
        });
        if (params.verifiedRoleId) {
          overwrites.push({
            id: params.verifiedRoleId,
            deny: [PermissionsBitField.Flags.ViewChannel],
          });
        }
        if (botId) {
          overwrites.push({
            id: botId,
            allow: [
              PermissionsBitField.Flags.ViewChannel,
              PermissionsBitField.Flags.SendMessages,
              PermissionsBitField.Flags.ManageMessages,
            ],
          });
        }
      } else if (params.visibility === 'VERIFIED_ONLY' && params.verifiedRoleId) {
        overwrites.push({
          id: guild.roles.everyone.id,
          deny: [PermissionsBitField.Flags.SendMessages],
        });
        overwrites.push({
          id: params.verifiedRoleId,
          allow: [
            PermissionsBitField.Flags.ViewChannel,
            PermissionsBitField.Flags.SendMessages,
            PermissionsBitField.Flags.ReadMessageHistory,
          ],
        });
        if (botId) {
          overwrites.push({
            id: botId,
            allow: [
              PermissionsBitField.Flags.ViewChannel,
              PermissionsBitField.Flags.SendMessages,
              PermissionsBitField.Flags.CreatePrivateThreads,
              PermissionsBitField.Flags.ManageThreads,
            ],
          });
        }
      }

      const created = await guild.channels.create({
        name: params.name,
        type: ChannelType.GuildText,
        topic: params.topic,
        permissionOverwrites: overwrites,
        reason: 'AACL /staff-setup provisioning',
      });

      return { id: created.id, name: created.name };
    },

    async findRoleByName(guildId, name) {
      if (!client.isReady()) return null;
      const guild = await client.guilds.fetch(guildId);
      const roles = await guild.roles.fetch();
      const target = name.toLowerCase();
      for (const role of roles.values()) {
        if (role.name.toLowerCase() === target) {
          return { id: role.id, name: role.name };
        }
      }
      return null;
    },

    async createRankRole(params) {
      const guild = await client.guilds.fetch(params.guildId);
      const colorNumber = params.colorHex
        ? Number.parseInt(params.colorHex.replace('#', ''), 16)
        : undefined;

      // Zero moderation/admin permissions on all competitive rank roles
      const role = await guild.roles.create({
        name: params.name,
        color: Number.isFinite(colorNumber) ? colorNumber : undefined,
        permissions: [],
        mentionable: false,
        reason: 'AACL /staff-setup rank role provisioning',
      });

      return { id: role.id, name: role.name };
    },
  };
}
