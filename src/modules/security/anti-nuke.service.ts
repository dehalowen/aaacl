import type { AntiNukeEventType, PrismaClient, SecurityAlertEvent } from '@prisma/client';
import { AuditLogEvent, type Client, type Guild } from 'discord.js';
import type { Logger } from 'pino';

export interface AntiNukeGuildPolicy {
  guildId: string;
  founderIds: readonly string[];
  staffSecurityAlertsChannelId: string | null;
  antiNukeEnabled: boolean;
  antiNukeLockdownEnabled: boolean;
  antiNukeWindowSeconds: number;
  antiNukeDeleteThreshold: number;
  antiNukeBanKickThreshold: number;
  antiNukeWebhookThreshold: number;
}

export interface AntiNukeObservedEvent {
  guildId: string;
  eventType: AntiNukeEventType;
  executorDiscordId: string | null;
  targetId: string | null;
  details: string;
  occurredAt?: Date;
}

export interface AntiNukeEvaluationResult {
  triggered: boolean;
  countInWindow: number;
  threshold: number;
  lockdownTriggered: boolean;
  savedEvent?: SecurityAlertEvent;
}

export interface SecurityAlertStore {
  create(input: {
    guildId: string;
    eventType: AntiNukeEventType;
    executorDiscordId: string | null;
    targetId: string | null;
    details: string;
    countInWindow: number;
    lockdownTriggered: boolean;
  }): Promise<SecurityAlertEvent>;
}

export class PrismaSecurityAlertStore implements SecurityAlertStore {
  constructor(private readonly prisma: PrismaClient) {}

  async create(input: {
    guildId: string;
    eventType: AntiNukeEventType;
    executorDiscordId: string | null;
    targetId: string | null;
    details: string;
    countInWindow: number;
    lockdownTriggered: boolean;
  }): Promise<SecurityAlertEvent> {
    return this.prisma.securityAlertEvent.create({ data: input });
  }
}

export interface AntiNukeNotifier {
  notifySecurityChannel(
    guildId: string,
    channelId: string | null,
    message: string,
  ): Promise<void>;
  dmFounders(founderIds: readonly string[], message: string): Promise<void>;
  triggerLockdown?(guildId: string, reason: string): Promise<void>;
}

type EventBucketCategory = 'DELETE' | 'BAN_KICK' | 'WEBHOOK';

function getEventCategory(eventType: AntiNukeEventType): EventBucketCategory {
  switch (eventType) {
    case 'CHANNEL_DELETE':
    case 'ROLE_DELETE':
      return 'DELETE';
    case 'MEMBER_BAN':
    case 'MEMBER_KICK':
      return 'BAN_KICK';
    case 'WEBHOOK_CREATE':
      return 'WEBHOOK';
    case 'MASS_ACTION_THRESHOLD':
    default:
      return 'DELETE';
  }
}

function getCategoryThreshold(
  policy: AntiNukeGuildPolicy,
  category: EventBucketCategory,
): number {
  switch (category) {
    case 'DELETE':
      return policy.antiNukeDeleteThreshold;
    case 'BAN_KICK':
      return policy.antiNukeBanKickThreshold;
    case 'WEBHOOK':
      return policy.antiNukeWebhookThreshold;
  }
}

const MAX_ANTI_NUKE_WINDOW_KEYS = 1_000;

export class AntiNukeWatchdogService {
  private readonly windows = new Map<string, number[]>();
  private lastPruneAtMs = 0;

  constructor(
    private readonly store: SecurityAlertStore,
    private readonly notifier: AntiNukeNotifier,
    private readonly logger: Logger,
    private readonly botUserId?: string,
  ) {}

  pruneWindows(nowMs = Date.now(), maxWindowMs = 300_000): void {
    for (const [key, timestamps] of this.windows.entries()) {
      const fresh = timestamps.filter((ts) => nowMs - ts <= maxWindowMs);
      if (fresh.length === 0) {
        this.windows.delete(key);
      } else {
        this.windows.set(key, fresh);
      }
    }
    while (this.windows.size > MAX_ANTI_NUKE_WINDOW_KEYS) {
      const oldest = this.windows.keys().next().value;
      if (!oldest) break;
      this.windows.delete(oldest);
    }
    this.lastPruneAtMs = nowMs;
  }

  async observeEvent(
    policy: AntiNukeGuildPolicy,
    event: AntiNukeObservedEvent,
  ): Promise<AntiNukeEvaluationResult> {
    if (!policy.antiNukeEnabled) {
      return {
        triggered: false,
        countInWindow: 0,
        threshold: 0,
        lockdownTriggered: false,
      };
    }

    if (this.botUserId && event.executorDiscordId === this.botUserId) {
      return {
        triggered: false,
        countInWindow: 0,
        threshold: 0,
        lockdownTriggered: false,
      };
    }

    const nowMs = (event.occurredAt ?? new Date()).getTime();
    const windowMs = policy.antiNukeWindowSeconds * 1000;
    if (
      nowMs - this.lastPruneAtMs >= windowMs ||
      this.windows.size >= MAX_ANTI_NUKE_WINDOW_KEYS
    ) {
      this.pruneWindows(nowMs, Math.max(windowMs, 60_000));
    }

    const category = getEventCategory(event.eventType);
    const threshold = Math.max(1, getCategoryThreshold(policy, category));
    const actorKey = event.executorDiscordId ?? 'UNKNOWN_EXECUTOR';
    const bucketKey = `${policy.guildId}:${actorKey}:${category}`;

    const existing = this.windows.get(bucketKey) ?? [];
    const pruned = existing.filter((ts) => nowMs - ts <= windowMs);
    pruned.push(nowMs);
    this.windows.delete(bucketKey);
    this.windows.set(bucketKey, pruned);

    const countInWindow = pruned.length;
    const triggered = countInWindow >= threshold;

    if (!triggered) {
      return {
        triggered: false,
        countInWindow,
        threshold,
        lockdownTriggered: false,
      };
    }

    const lockdownTriggered = policy.antiNukeLockdownEnabled;

    const savedEvent = await this.store.create({
      guildId: policy.guildId,
      eventType: event.eventType,
      executorDiscordId: event.executorDiscordId,
      targetId: event.targetId,
      details: event.details,
      countInWindow,
      lockdownTriggered,
    });

    const actorDisplay = event.executorDiscordId
      ? `<@${event.executorDiscordId}> (\`${event.executorDiscordId}\`)`
      : 'Unknown Executor';

    const alertMessage = [
      '🚨 **AACL ANTI-NUKE SECURITY ALERT** 🚨',
      `**Event:** \`${event.eventType}\` (${countInWindow}/${threshold} within ${policy.antiNukeWindowSeconds}s)`,
      `**Executor:** ${actorDisplay}`,
      event.targetId ? `**Target ID:** \`${event.targetId}\`` : null,
      `**Details:** ${event.details}`,
      `**Lockdown Mode:** ${lockdownTriggered ? 'ACTIVE (triggered)' : 'Alert-only'}`,
      `**Alert ID:** \`${savedEvent.id}\``,
    ]
      .filter((line): line is string => line !== null)
      .join('\n');

    this.logger.warn(
      {
        guildId: policy.guildId,
        eventType: event.eventType,
        executorDiscordId: event.executorDiscordId,
        countInWindow,
        threshold,
        lockdownTriggered,
      },
      'Anti-nuke threshold triggered',
    );

    await Promise.allSettled([
      this.notifier.notifySecurityChannel(
        policy.guildId,
        policy.staffSecurityAlertsChannelId,
        alertMessage,
      ),
      this.notifier.dmFounders(policy.founderIds, alertMessage),
      ...(lockdownTriggered && this.notifier.triggerLockdown
        ? [
            this.notifier.triggerLockdown(
              policy.guildId,
              `Anti-nuke threshold exceeded: ${event.eventType} by ${actorKey}`,
            ),
          ]
        : []),
    ]);

    return {
      triggered: true,
      countInWindow,
      threshold,
      lockdownTriggered,
      savedEvent,
    };
  }

  clearWindows(): void {
    this.windows.clear();
  }
}

async function resolveAuditExecutor(
  guild: Guild,
  auditType: AuditLogEvent,
  targetId: string | null,
): Promise<string | null> {
  try {
    const logs = await guild.fetchAuditLogs({ type: auditType, limit: 5 });
    const now = Date.now();
    for (const entry of logs.entries.values()) {
      const ageMs = now - entry.createdTimestamp;
      if (ageMs > 15_000) continue;
      if (targetId && entry.targetId && entry.targetId !== targetId) continue;
      if (entry.executorId) return entry.executorId;
    }
    return null;
  } catch {
    return null;
  }
}

export function bindAntiNukeListeners(
  client: Client,
  watchdog: AntiNukeWatchdogService,
  loadPolicy: (guildId: string) => Promise<AntiNukeGuildPolicy | null>,
  logger: Logger,
): void {
  client.on('channelDelete', async (channel) => {
    if (!('guild' in channel) || !channel.guild) return;
    try {
      const policy = await loadPolicy(channel.guild.id);
      if (!policy) return;
      const executorId = await resolveAuditExecutor(
        channel.guild,
        AuditLogEvent.ChannelDelete,
        channel.id,
      );
      await watchdog.observeEvent(policy, {
        guildId: channel.guild.id,
        eventType: 'CHANNEL_DELETE',
        executorDiscordId: executorId,
        targetId: channel.id,
        details: `Channel deleted: #${channel.name}`,
      });
    } catch (err) {
      logger.error({ err, guildId: channel.guild.id }, 'Anti-nuke channelDelete error');
    }
  });

  client.on('roleDelete', async (role) => {
    try {
      const policy = await loadPolicy(role.guild.id);
      if (!policy) return;
      const executorId = await resolveAuditExecutor(
        role.guild,
        AuditLogEvent.RoleDelete,
        role.id,
      );
      await watchdog.observeEvent(policy, {
        guildId: role.guild.id,
        eventType: 'ROLE_DELETE',
        executorDiscordId: executorId,
        targetId: role.id,
        details: `Role deleted: @${role.name}`,
      });
    } catch (err) {
      logger.error({ err, guildId: role.guild.id }, 'Anti-nuke roleDelete error');
    }
  });

  client.on('webhooksUpdate', async (channel) => {
    try {
      const policy = await loadPolicy(channel.guild.id);
      if (!policy) return;
      // Inspect audit log entries strictly matching this channelId to avoid false executor blame
      let executorId: string | null = null;
      try {
        const logs = await channel.guild.fetchAuditLogs({
          type: AuditLogEvent.WebhookCreate,
          limit: 5,
        });
        const now = Date.now();
        for (const entry of logs.entries.values()) {
          if (now - entry.createdTimestamp > 15_000) continue;
          const targetChannelId =
            entry.target && 'channelId' in entry.target
              ? String((entry.target as { channelId?: string }).channelId ?? '')
              : null;
          if (targetChannelId && targetChannelId !== channel.id) continue;
          if (entry.executorId) {
            executorId = entry.executorId;
            break;
          }
        }
      } catch {
        executorId = null;
      }
      if (!executorId) return;
      await watchdog.observeEvent(policy, {
        guildId: channel.guild.id,
        eventType: 'WEBHOOK_CREATE',
        executorDiscordId: executorId,
        targetId: channel.id,
        details: `Unexpected webhook created/updated in channel #${channel.name} (channel-matched audit log)`,
      });
    } catch (err) {
      logger.error({ err, guildId: channel.guild.id }, 'Anti-nuke webhooksUpdate error');
    }
  });

  client.on('guildBanAdd', async (ban) => {
    try {
      const policy = await loadPolicy(ban.guild.id);
      if (!policy) return;
      const executorId = await resolveAuditExecutor(
        ban.guild,
        AuditLogEvent.MemberBanAdd,
        ban.user.id,
      );
      await watchdog.observeEvent(policy, {
        guildId: ban.guild.id,
        eventType: 'MEMBER_BAN',
        executorDiscordId: executorId,
        targetId: ban.user.id,
        details: `Member banned: ${ban.user.tag} (${ban.user.id})`,
      });
    } catch (err) {
      logger.error({ err, guildId: ban.guild.id }, 'Anti-nuke guildBanAdd error');
    }
  });

  client.on('guildMemberRemove', async (member) => {
    try {
      const policy = await loadPolicy(member.guild.id);
      if (!policy) return;
      const executorId = await resolveAuditExecutor(
        member.guild,
        AuditLogEvent.MemberKick,
        member.id,
      );
      if (!executorId) return;
      await watchdog.observeEvent(policy, {
        guildId: member.guild.id,
        eventType: 'MEMBER_KICK',
        executorDiscordId: executorId,
        targetId: member.id,
        details: `Member kicked: ${member.user.tag} (${member.id})`,
      });
    } catch (err) {
      logger.error({ err, guildId: member.guild.id }, 'Anti-nuke guildMemberRemove error');
    }
  });
}
