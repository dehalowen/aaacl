import {
  ChannelType,
  PermissionsBitField,
  type Client,
  type TextBasedChannel,
  type TextChannel,
} from 'discord.js';
import type { SecurityAlertEvent } from '@prisma/client';
import type { Logger } from 'pino';
import type { SecurityAlertStore } from './anti-nuke.service.js';
import type { StaffAuditService } from './audit.service.js';
import type {
  ActorIdentity,
  RbacGuildPolicy,
  RbacService,
} from './rbac.service.js';

export const HONEYPOT_TIMEOUT_MS = 28 * 24 * 60 * 60 * 1000; // 28 days (Discord max timeout)
export const SPAM_BURST_WINDOW_MS = 10_000; // 10 seconds
export const SPAM_BURST_DISTINCT_USERS_THRESHOLD = 3;

export interface AntiRaidGuildPolicy {
  guildId: string;
  founderIds: readonly string[];
  moderatorRoleIds: readonly string[];
  verifiedRoleId: string | null;
  quarantineRoleId: string | null;
  honeypotChannelId: string | null;
  staffSecurityAlertsChannelId: string | null;
  publicChannelIds: readonly string[];
  minDiscordAccountAgeDays: number;
  raidJoinThreshold: number;
  raidJoinWindowSeconds: number;
  lockdownActive: boolean;
  rbacPolicy: RbacGuildPolicy;
}

export interface AntiRaidDiscordActions {
  deleteMessage(channelId: string, messageId: string): Promise<void>;
  quarantineMember(params: {
    guildId: string;
    discordId: string;
    quarantineRoleId: string | null;
    timeoutMs?: number;
    reason: string;
  }): Promise<{ roleApplied: boolean; timeoutApplied: boolean }>;
  setPublicChannelsLockdown(params: {
    guildId: string;
    channelIds: readonly string[];
    verifiedRoleId: string | null;
    locked: boolean;
    reason: string;
  }): Promise<number>;
  notifySecurityChannel(
    guildId: string,
    channelId: string | null,
    message: string,
  ): Promise<void>;
  dmFounders(founderIds: readonly string[], message: string): Promise<void>;
  persistLockdownState?(guildId: string, locked: boolean): Promise<void>;
}

export interface ObservedMessageInput {
  guildId: string;
  channelId: string;
  messageId: string;
  author: ActorIdentity;
  isBot?: boolean;
  content: string;
  occurredAt?: Date;
}

export interface ObservedMemberJoinInput {
  guildId: string;
  discordId: string;
  accountCreatedAt: Date;
  isBot?: boolean;
  occurredAt?: Date;
}

export interface MessageGuardResult {
  action: 'NONE' | 'HONEYPOT_TRIGGERED' | 'SPAM_BURST';
  quarantinedUserIds: string[];
  deletedMessageIds: string[];
  alertEvent?: SecurityAlertEvent;
}

export interface MemberJoinGuardResult {
  freshAccountQuarantined: boolean;
  accountAgeDays: number;
  raidTriggered: boolean;
  joinsInWindow: number;
  quarantinedWaveUserIds: string[];
}

interface SpamEntry {
  discordId: string;
  channelId: string;
  messageId: string;
  timestampMs: number;
}

interface JoinEntry {
  discordId: string;
  timestampMs: number;
}

export class AntiRaidService {
  private readonly joinWindows = new Map<string, JoinEntry[]>();
  private readonly spamWindows = new Map<string, SpamEntry[]>();
  private readonly quarantinedInWave = new Set<string>();

  constructor(
    private readonly alertStore: SecurityAlertStore,
    private readonly rbacService: RbacService,
    private readonly auditService: StaffAuditService,
    private readonly actions: AntiRaidDiscordActions,
    private readonly logger: Logger,
  ) {}

  async handleMessage(
    policy: AntiRaidGuildPolicy,
    msg: ObservedMessageInput,
  ): Promise<MessageGuardResult> {
    if (msg.isBot) {
      return { action: 'NONE', quarantinedUserIds: [], deletedMessageIds: [] };
    }

    const level = this.rbacService.resolveRoleLevel(policy.rbacPolicy, msg.author);
    if (level === 'FOUNDER' || level === 'MODERATOR') {
      return { action: 'NONE', quarantinedUserIds: [], deletedMessageIds: [] };
    }

    // 1. Honeypot channel trap (#do-not-type)
    if (policy.honeypotChannelId && msg.channelId === policy.honeypotChannelId) {
      await this.actions
        .deleteMessage(msg.channelId, msg.messageId)
        .catch(() => undefined);

      const qRes = await this.actions.quarantineMember({
        guildId: policy.guildId,
        discordId: msg.author.discordId,
        quarantineRoleId: policy.quarantineRoleId,
        timeoutMs: HONEYPOT_TIMEOUT_MS,
        reason: 'triggered honeypot trap channel (#do-not-type)',
      });

      const saved = await this.alertStore.create({
        guildId: policy.guildId,
        eventType: 'HONEYPOT_TRIGGERED',
        executorDiscordId: msg.author.discordId,
        targetId: msg.channelId,
        details: `non-staff user typed in honeypot <#${msg.channelId}> (role=${qRes.roleApplied}, timeout=${qRes.timeoutApplied})`,
        countInWindow: 1,
        lockdownTriggered: false,
      });

      await this.actions
        .notifySecurityChannel(
          policy.guildId,
          policy.staffSecurityAlertsChannelId,
          `honeypot triggered: <@${msg.author.discordId}> (\`${msg.author.discordId}\`) typed in <#${msg.channelId}> -> msg deleted and user quarantined (alert \`${saved.id}\`)`,
        )
        .catch((err) =>
          this.logger.warn({ err }, 'Failed to notify honeypot alert'),
        );

      return {
        action: 'HONEYPOT_TRIGGERED',
        quarantinedUserIds: [msg.author.discordId],
        deletedMessageIds: [msg.messageId],
        alertEvent: saved,
      };
    }

    // 2. Duplicate spam burst guard (>=3 distinct non-staff users send identical message/link within 10s)
    const normalized = msg.content.trim().toLowerCase().replace(/\s+/g, ' ');
    if (normalized.length < 4) {
      return { action: 'NONE', quarantinedUserIds: [], deletedMessageIds: [] };
    }

    const nowMs = (msg.occurredAt ?? new Date()).getTime();
    const bucketKey = `${policy.guildId}:${normalized}`;
    const existing = this.spamWindows.get(bucketKey) ?? [];
    const recent = existing.filter(
      (entry) => nowMs - entry.timestampMs <= SPAM_BURST_WINDOW_MS,
    );
    recent.push({
      discordId: msg.author.discordId,
      channelId: msg.channelId,
      messageId: msg.messageId,
      timestampMs: nowMs,
    });
    this.spamWindows.set(bucketKey, recent);

    const distinctUsers = new Set(recent.map((e) => e.discordId));
    if (distinctUsers.size < SPAM_BURST_DISTINCT_USERS_THRESHOLD) {
      return { action: 'NONE', quarantinedUserIds: [], deletedMessageIds: [] };
    }

    // Clear bucket after actioning burst
    this.spamWindows.delete(bucketKey);

    const userIds = Array.from(distinctUsers);
    const deletedMessageIds: string[] = [];

    for (const entry of recent) {
      await this.actions
        .deleteMessage(entry.channelId, entry.messageId)
        .catch(() => undefined);
      deletedMessageIds.push(entry.messageId);
    }

    for (const userId of userIds) {
      await this.actions
        .quarantineMember({
          guildId: policy.guildId,
          discordId: userId,
          quarantineRoleId: policy.quarantineRoleId,
          timeoutMs: HONEYPOT_TIMEOUT_MS,
          reason: 'duplicate spam burst detected (3+ accounts same message in 10s)',
        })
        .catch(() => undefined);
    }

    const snippet = normalized.slice(0, 120);
    const saved = await this.alertStore.create({
      guildId: policy.guildId,
      eventType: 'SPAM_BURST',
      executorDiscordId: userIds[0] ?? null,
      targetId: msg.channelId,
      details: `${userIds.length} distinct users sent identical message within 10s: "${snippet}"`,
      countInWindow: userIds.length,
      lockdownTriggered: false,
    });

    await this.actions
      .notifySecurityChannel(
        policy.guildId,
        policy.staffSecurityAlertsChannelId,
        `spam burst blocked: ${userIds.map((u) => `<@${u}>`).join(', ')} sent the same message in 10s -> deleted & quarantined (alert \`${saved.id}\`)`,
      )
      .catch((err) =>
        this.logger.warn({ err }, 'Failed to notify spam burst alert'),
      );

    return {
      action: 'SPAM_BURST',
      quarantinedUserIds: userIds,
      deletedMessageIds,
      alertEvent: saved,
    };
  }

  async handleMemberJoin(
    policy: AntiRaidGuildPolicy,
    join: ObservedMemberJoinInput,
  ): Promise<MemberJoinGuardResult> {
    if (join.isBot) {
      return {
        freshAccountQuarantined: false,
        accountAgeDays: 9999,
        raidTriggered: false,
        joinsInWindow: 0,
        quarantinedWaveUserIds: [],
      };
    }

    const now = join.occurredAt ?? new Date();
    const nowMs = now.getTime();
    const accountAgeDays = Math.max(
      0,
      Math.floor((nowMs - join.accountCreatedAt.getTime()) / 86_400_000),
    );

    let freshAccountQuarantined = false;

    // 1. Fresh Discord account gate (< minDiscordAccountAgeDays, default 7d)
    if (accountAgeDays < policy.minDiscordAccountAgeDays) {
      await this.actions
        .quarantineMember({
          guildId: policy.guildId,
          discordId: join.discordId,
          quarantineRoleId: policy.quarantineRoleId,
          reason: `discord account too new (${accountAgeDays}d < ${policy.minDiscordAccountAgeDays}d)`,
        })
        .catch(() => undefined);

      freshAccountQuarantined = true;

      const saved = await this.alertStore.create({
        guildId: policy.guildId,
        eventType: 'FRESH_DISCORD_ACCOUNT',
        executorDiscordId: join.discordId,
        targetId: join.discordId,
        details: `fresh discord account joined (${accountAgeDays}d old, min ${policy.minDiscordAccountAgeDays}d) -> quarantined`,
        countInWindow: 1,
        lockdownTriggered: false,
      });

      await this.actions
        .notifySecurityChannel(
          policy.guildId,
          policy.staffSecurityAlertsChannelId,
          `fresh discord account quarantined: <@${join.discordId}> is only **${accountAgeDays}d** old (min ${policy.minDiscordAccountAgeDays}d, alert \`${saved.id}\`)`,
        )
        .catch(() => undefined);
    }

    // 2. Join-velocity raid detector (>= raidJoinThreshold joins in raidJoinWindowSeconds)
    const windowMs = Math.max(1, policy.raidJoinWindowSeconds) * 1000;
    const prevJoins = this.joinWindows.get(policy.guildId) ?? [];
    const recentJoins = prevJoins.filter((j) => nowMs - j.timestampMs <= windowMs);
    recentJoins.push({ discordId: join.discordId, timestampMs: nowMs });
    this.joinWindows.set(policy.guildId, recentJoins);

    const joinsInWindow = recentJoins.length;
    const threshold = Math.max(2, policy.raidJoinThreshold);

    if (joinsInWindow < threshold) {
      return {
        freshAccountQuarantined,
        accountAgeDays,
        raidTriggered: false,
        joinsInWindow,
        quarantinedWaveUserIds: [],
      };
    }

    // Trigger Raid Lockdown & quarantine incoming wave
    const quarantinedWaveUserIds: string[] = [];
    for (const entry of recentJoins) {
      const waveKey = `${policy.guildId}:${entry.discordId}`;
      if (this.quarantinedInWave.has(waveKey)) continue;
      this.quarantinedInWave.add(waveKey);

      await this.actions
        .quarantineMember({
          guildId: policy.guildId,
          discordId: entry.discordId,
          quarantineRoleId: policy.quarantineRoleId,
          timeoutMs: HONEYPOT_TIMEOUT_MS,
          reason: `join-raid burst detected (${joinsInWindow} joins in ${policy.raidJoinWindowSeconds}s)`,
        })
        .catch(() => undefined);

      quarantinedWaveUserIds.push(entry.discordId);
    }

    if (this.actions.persistLockdownState) {
      await this.actions
        .persistLockdownState(policy.guildId, true)
        .catch(() => undefined);
    }

    await this.actions
      .setPublicChannelsLockdown({
        guildId: policy.guildId,
        channelIds: policy.publicChannelIds,
        verifiedRoleId: policy.verifiedRoleId,
        locked: true,
        reason: `auto raid lockdown (${joinsInWindow} joins in ${policy.raidJoinWindowSeconds}s)`,
      })
      .catch(() => undefined);

    const saved = await this.alertStore.create({
      guildId: policy.guildId,
      eventType: 'JOIN_RAID_BURST',
      executorDiscordId: join.discordId,
      targetId: policy.guildId,
      details: `${joinsInWindow} joins within ${policy.raidJoinWindowSeconds}s -> raid lockdown enabled, quarantined ${quarantinedWaveUserIds.length} member(s)`,
      countInWindow: joinsInWindow,
      lockdownTriggered: true,
    });

    const raidMsg = `RAID LOCKDOWN TRIGGERED: **${joinsInWindow}** accounts joined in **${policy.raidJoinWindowSeconds}s**. incoming wave quarantined and public channels locked. run \`/lockdown off\` when safe (alert \`${saved.id}\`)`;

    await Promise.allSettled([
      this.actions.notifySecurityChannel(
        policy.guildId,
        policy.staffSecurityAlertsChannelId,
        raidMsg,
      ),
      this.actions.dmFounders(policy.founderIds, raidMsg),
    ]);

    return {
      freshAccountQuarantined,
      accountAgeDays,
      raidTriggered: true,
      joinsInWindow,
      quarantinedWaveUserIds,
    };
  }

  async toggleLockdown(params: {
    policy: AntiRaidGuildPolicy;
    actor: ActorIdentity;
    locked: boolean;
    reason: string;
  }): Promise<{ locked: boolean; channelsUpdated: number }> {
    await this.rbacService.assertAccessLevel(
      params.policy.rbacPolicy,
      params.actor,
      'FOUNDER',
      `lockdown:${params.locked ? 'on' : 'off'}`,
    );
    const sanitizedReason = this.rbacService.assertMandatoryReason(params.reason);

    const channelsUpdated = await this.actions.setPublicChannelsLockdown({
      guildId: params.policy.guildId,
      channelIds: params.policy.publicChannelIds,
      verifiedRoleId: params.policy.verifiedRoleId,
      locked: params.locked,
      reason: sanitizedReason,
    });

    if (this.actions.persistLockdownState) {
      await this.actions.persistLockdownState(
        params.policy.guildId,
        params.locked,
      );
    }

    if (!params.locked) {
      this.quarantinedInWave.clear();
    }

    await this.alertStore.create({
      guildId: params.policy.guildId,
      eventType: 'LOCKDOWN_TOGGLED',
      executorDiscordId: params.actor.discordId,
      targetId: params.policy.guildId,
      details: `lockdown turned ${params.locked ? 'ON' : 'OFF'} by <@${params.actor.discordId}> (${channelsUpdated} channels): ${sanitizedReason}`,
      countInWindow: channelsUpdated,
      lockdownTriggered: params.locked,
    });

    await this.auditService.record({
      guildId: params.policy.guildId,
      actorDiscordId: params.actor.discordId,
      actorRoleLevel: 'FOUNDER',
      action: `lockdown:${params.locked ? 'on' : 'off'}`,
      reason: sanitizedReason,
      allowed: true,
      metadata: { locked: params.locked, channelsUpdated },
    });

    await this.actions
      .notifySecurityChannel(
        params.policy.guildId,
        params.policy.staffSecurityAlertsChannelId,
        `server lockdown **${params.locked ? 'ENABLED' : 'DISABLED'}** by <@${params.actor.discordId}> (${channelsUpdated} channel(s)) | reason: ${sanitizedReason}`,
      )
      .catch(() => undefined);

    return { locked: params.locked, channelsUpdated };
  }

  clearWindows(): void {
    this.joinWindows.clear();
    this.spamWindows.clear();
    this.quarantinedInWave.clear();
  }
}

export function createDiscordAntiRaidActions(
  client: Client,
  persistLockdownState: (guildId: string, locked: boolean) => Promise<void>,
  logger: Logger,
): AntiRaidDiscordActions {
  return {
    async deleteMessage(channelId, messageId) {
      if (!client.isReady()) return;
      const ch = await client.channels.fetch(channelId).catch(() => null);
      if (ch && ch.isTextBased() && 'messages' in ch) {
        await ch.messages.delete(messageId).catch(() => undefined);
      }
    },

    async quarantineMember({
      guildId,
      discordId,
      quarantineRoleId,
      timeoutMs,
      reason,
    }) {
      let roleApplied = false;
      let timeoutApplied = false;
      if (!client.isReady()) return { roleApplied, timeoutApplied };

      try {
        const guild = await client.guilds.fetch(guildId);
        const member = await guild.members.fetch(discordId);

        if (quarantineRoleId && !member.roles.cache.has(quarantineRoleId)) {
          await member.roles
            .add(quarantineRoleId, reason)
            .then(() => {
              roleApplied = true;
            })
            .catch((err) => {
              logger.warn({ err, guildId, discordId }, 'Could not add Quarantined role');
            });
        }

        if (timeoutMs && timeoutMs > 0) {
          await member
            .timeout(Math.min(timeoutMs, HONEYPOT_TIMEOUT_MS), reason)
            .then(() => {
              timeoutApplied = true;
            })
            .catch((err) => {
              logger.warn(
                { err, guildId, discordId },
                'Graceful fallback: could not apply Discord timeout (missing ModerateMembers or role hierarchy)',
              );
            });
        }
      } catch (err) {
        logger.warn({ err, guildId, discordId }, 'Failed to quarantine member');
      }

      return { roleApplied, timeoutApplied };
    },

    async setPublicChannelsLockdown({
      guildId,
      channelIds,
      verifiedRoleId,
      locked,
      reason,
    }) {
      if (!client.isReady()) return 0;
      const guild = await client.guilds.fetch(guildId);
      let updated = 0;

      for (const chId of channelIds) {
        try {
          const ch = await client.channels.fetch(chId);
          if (!ch || ch.type !== ChannelType.GuildText) continue;
          const textCh = ch as TextChannel;

          await textCh.permissionOverwrites.edit(
            guild.roles.everyone.id,
            { SendMessages: locked ? false : null },
            { reason },
          );
          if (verifiedRoleId) {
            await textCh.permissionOverwrites.edit(
              verifiedRoleId,
              { SendMessages: locked ? false : true },
              { reason },
            );
          }
          updated += 1;
        } catch (err) {
          logger.warn({ err, chId }, 'Failed to update channel lockdown permissions');
        }
      }

      return updated;
    },

    async notifySecurityChannel(_guildId, channelId, message) {
      if (!channelId || !client.isReady()) return;
      const ch = await client.channels.fetch(channelId).catch(() => null);
      if (ch && ch.isTextBased() && 'send' in ch) {
        await (
          ch as TextBasedChannel & { send: (m: string) => Promise<unknown> }
        ).send(message);
      }
    },

    async dmFounders(founderIds, message) {
      if (!client.isReady()) return;
      for (const founderId of founderIds) {
        try {
          const user = await client.users.fetch(founderId);
          await user.send(message);
        } catch (err) {
          logger.warn({ err, founderId }, 'Failed to DM Founder for raid alert');
        }
      }
    },

    persistLockdownState,
  };
}

export function bindAntiRaidListeners(
  client: Client,
  antiRaid: AntiRaidService,
  loadPolicy: (guildId: string) => Promise<AntiRaidGuildPolicy | null>,
  logger: Logger,
): void {
  client.on('messageCreate', async (message) => {
    if (message.author.bot || !message.guildId) return;
    try {
      const policy = await loadPolicy(message.guildId);
      if (!policy) return;
      const roleIds = message.member
        ? Array.from(message.member.roles.cache.keys())
        : [];
      await antiRaid.handleMessage(policy, {
        guildId: message.guildId,
        channelId: message.channelId,
        messageId: message.id,
        author: { discordId: message.author.id, roleIds },
        isBot: message.author.bot,
        content: message.content,
      });
    } catch (err) {
      logger.error({ err, guildId: message.guildId }, 'Anti-raid messageCreate error');
    }
  });

  client.on('guildMemberAdd', async (member) => {
    if (member.user.bot) return;
    try {
      const policy = await loadPolicy(member.guild.id);
      if (!policy) return;
      await antiRaid.handleMemberJoin(policy, {
        guildId: member.guild.id,
        discordId: member.id,
        accountCreatedAt: member.user.createdAt,
        isBot: member.user.bot,
      });
    } catch (err) {
      logger.error({ err, guildId: member.guild.id }, 'Anti-raid guildMemberAdd error');
    }
  });
}
