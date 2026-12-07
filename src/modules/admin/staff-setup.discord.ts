import {
  ChannelType,
  OverwriteType,
  PermissionsBitField,
  type Client,
  type Guild,
  type OverwriteResolvable,
} from 'discord.js';
import type { GuildProvisioningAdapter } from './admin.service.js';

async function ensureCategory(
  guild: Guild,
  categoryName: string,
  isStaffCategory: boolean,
  botId: string | undefined,
  moderatorRoleIds: readonly string[],
  founderIds: readonly string[],
): Promise<string> {
  const channels = await guild.channels.fetch();
  const target = categoryName.toLowerCase();
  for (const ch of channels.values()) {
    if (ch && ch.type === ChannelType.GuildCategory && ch.name.toLowerCase() === target) {
      return ch.id;
    }
  }

  const overwrites: OverwriteResolvable[] = [];
  if (isStaffCategory) {
    overwrites.push({
      id: guild.roles.everyone.id,
      type: OverwriteType.Role,
      deny: [PermissionsBitField.Flags.ViewChannel],
    });
    if (botId) {
      overwrites.push({
        id: botId,
        type: OverwriteType.Member,
        allow: [
          PermissionsBitField.Flags.ViewChannel,
          PermissionsBitField.Flags.SendMessages,
          PermissionsBitField.Flags.EmbedLinks,
        ],
      });
    }
    for (const modRoleId of moderatorRoleIds) {
      overwrites.push({
        id: modRoleId,
        type: OverwriteType.Role,
        allow: [
          PermissionsBitField.Flags.ViewChannel,
          PermissionsBitField.Flags.SendMessages,
          PermissionsBitField.Flags.ReadMessageHistory,
        ],
      });
    }
    for (const founderId of founderIds) {
      overwrites.push({
        id: founderId,
        type: OverwriteType.Member,
        allow: [
          PermissionsBitField.Flags.ViewChannel,
          PermissionsBitField.Flags.SendMessages,
          PermissionsBitField.Flags.ReadMessageHistory,
        ],
      });
    }
  }

  const created = await guild.channels.create({
    name: categoryName,
    type: ChannelType.GuildCategory,
    permissionOverwrites: overwrites,
    reason: 'AACL categorized server setup',
  });
  return created.id;
}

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
        if (!ch || ch.type !== ChannelType.GuildText) continue;
        const lower = ch.name.toLowerCase();
        if (lower === target || lower.endsWith(`・${target}`)) {
          return { id: ch.id, name: ch.name };
        }
      }
      return null;
    },

    async createTextChannel(params) {
      const guild = await client.guilds.fetch(params.guildId);
      const overwrites: OverwriteResolvable[] = [];
      const botId = client.user?.id;

      let parentId: string | undefined;
      if (params.category) {
        const isStaffCat =
          params.visibility === 'LOCKED_STAFF' ||
          params.visibility === 'FOUNDERS_ONLY';
        parentId = await ensureCategory(
          guild,
          params.category,
          isStaffCat,
          botId,
          params.moderatorRoleIds,
          params.founderIds,
        );
      }

      if (params.visibility === 'FOUNDERS_ONLY') {
        overwrites.push({
          id: guild.roles.everyone.id,
          type: OverwriteType.Role,
          deny: [PermissionsBitField.Flags.ViewChannel],
        });
        if (botId) {
          overwrites.push({
            id: botId,
            type: OverwriteType.Member,
            allow: [
              PermissionsBitField.Flags.ViewChannel,
              PermissionsBitField.Flags.SendMessages,
              PermissionsBitField.Flags.EmbedLinks,
              PermissionsBitField.Flags.ReadMessageHistory,
            ],
          });
        }
        for (const founderId of params.founderIds) {
          overwrites.push({
            id: founderId,
            type: OverwriteType.Member,
            allow: [
              PermissionsBitField.Flags.ViewChannel,
              PermissionsBitField.Flags.ReadMessageHistory,
            ],
            deny: [PermissionsBitField.Flags.SendMessages],
          });
        }
      } else if (params.visibility === 'LOCKED_STAFF') {
        overwrites.push({
          id: guild.roles.everyone.id,
          type: OverwriteType.Role,
          deny: [PermissionsBitField.Flags.ViewChannel],
        });
        if (botId) {
          overwrites.push({
            id: botId,
            type: OverwriteType.Member,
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
            type: OverwriteType.Role,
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
            type: OverwriteType.Member,
            allow: [
              PermissionsBitField.Flags.ViewChannel,
              PermissionsBitField.Flags.SendMessages,
              PermissionsBitField.Flags.ReadMessageHistory,
            ],
          });
        }
      } else if (params.visibility === 'HONEYPOT') {
        overwrites.push({
          id: guild.roles.everyone.id,
          type: OverwriteType.Role,
          allow: [
            PermissionsBitField.Flags.ViewChannel,
            PermissionsBitField.Flags.SendMessages,
          ],
        });
        if (params.verifiedRoleId) {
          overwrites.push({
            id: params.verifiedRoleId,
            type: OverwriteType.Role,
            deny: [PermissionsBitField.Flags.ViewChannel],
          });
        }
        if (botId) {
          overwrites.push({
            id: botId,
            type: OverwriteType.Member,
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
          type: OverwriteType.Role,
          deny: [PermissionsBitField.Flags.SendMessages],
        });
        overwrites.push({
          id: params.verifiedRoleId,
          type: OverwriteType.Role,
          allow: [
            PermissionsBitField.Flags.ViewChannel,
            PermissionsBitField.Flags.SendMessages,
            PermissionsBitField.Flags.ReadMessageHistory,
          ],
        });
        if (botId) {
          overwrites.push({
            id: botId,
            type: OverwriteType.Member,
            allow: [
              PermissionsBitField.Flags.ViewChannel,
              PermissionsBitField.Flags.SendMessages,
              PermissionsBitField.Flags.EmbedLinks,
              PermissionsBitField.Flags.ReadMessageHistory,
            ],
          });
        }
      }

      const created = await guild.channels.create({
        name: params.name,
        type: ChannelType.GuildText,
        parent: parentId,
        topic: params.topic,
        permissionOverwrites: overwrites,
        reason: 'AACL /staff-setup categorized provisioning',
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
