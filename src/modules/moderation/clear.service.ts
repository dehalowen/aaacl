import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  PermissionsBitField,
  type Client,
  type MessageActionRowComponentBuilder,
  type TextChannel,
  type ThreadChannel,
} from 'discord.js';
import type { Logger } from 'pino';
import {
  AuthorizationError,
  ValidationError,
} from '../../shared/errors.js';
import type { HybridCommandDefinition } from '../../bot/commands/types.js';
import type { StaffAuditService } from '../security/audit.service.js';
import type {
  ActorIdentity,
  RbacGuildPolicy,
  RbacService,
} from '../security/rbac.service.js';
import {
  sendClearSummaryToMessageLog,
  suppressBulkDeletedMessageIds,
} from '../security/message-log.service.js';

export const MAX_CLEAR_AMOUNT = 1000;
export const MAX_CLEAR_SCAN_MESSAGES = 2500;
export const BULK_DELETE_MAX_AGE_MS = 14 * 24 * 60 * 60 * 1000 - 60_000; // 14d minus 60s safety margin
export const DEFAULT_CLEAR_BATCH_PAUSE_MS = 1_000;

export interface ClearableMessageSnapshot {
  id: string;
  createdTimestamp: number;
  pinned: boolean;
  authorId: string;
  authorIsBot: boolean;
}

export const CLEAR_STOP_BUTTON_PREFIX = 'clear:stop:';
export const WEBHOOK_SAFE_WINDOW_MS = 12 * 60 * 1000;

export function buildClearStopButton(
  channelId: string,
): ActionRowBuilder<MessageActionRowComponentBuilder> {
  return new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId(`${CLEAR_STOP_BUTTON_PREFIX}${channelId}`)
      .setLabel('🛑 Stop Clear')
      .setStyle(ButtonStyle.Danger),
  );
}

export interface ActiveClearJob {
  cancelled: boolean;
  startedAt: number;
  actorId: string;
}

export interface ClearableChannelAdapter {
  channelId: string;
  channelName: string;
  checkBotPermissions(): Promise<{
    hasManageMessages: boolean;
    hasReadHistory: boolean;
  }>;
  checkActorManageMessages?(): Promise<boolean>;
  fetchMessages(options: {
    limit: number;
    before?: string;
  }): Promise<ClearableMessageSnapshot[]>;
  bulkDeleteIds(ids: readonly string[]): Promise<number>;
  deleteSingleId?(id: string): Promise<boolean>;
}

export interface ClearMessagesInput {
  guildId: string;
  channelId: string;
  actor: ActorIdentity;
  amount: number;
  targetUserId?: string | null;
  botsOnly?: boolean;
  includePinned?: boolean;
  now?: Date;
  onDeepPurgeStart?: (pendingCount: number) => Promise<void>;
}

export interface ClearMessagesResult {
  deletedCount: number;
  bulkDeletedCount?: number;
  deepDeletedCount?: number;
  scannedCount: number;
  skippedPinnedCount: number;
  stoppedByAgeLimit: boolean;
  stoppedByScanCap: boolean;
  stoppedByUser?: boolean;
  webhookExpired?: boolean;
  batchesExecuted: number;
  filtersSummary: string;
}

export function createDiscordClearChannelAdapter(params: {
  client: Client;
  guildId: string;
  channelId: string;
  actorDiscordId: string;
}): ClearableChannelAdapter {
  const resolveChannel = async (): Promise<TextChannel | ThreadChannel> => {
    if (!params.client.isReady()) {
      throw new ValidationError('Discord client is not ready yet.');
    }
    const ch = await params.client.channels.fetch(params.channelId).catch(() => null);
    if (!ch || !ch.isTextBased() || !('bulkDelete' in ch) || !('messages' in ch)) {
      throw new ValidationError('`/clear` can only be used in a server text or thread channel.');
    }
    return ch as TextChannel | ThreadChannel;
  };

  return {
    channelId: params.channelId,
    channelName: `#${params.channelId}`,
    async checkBotPermissions() {
      const ch = await resolveChannel();
      const guild = await params.client.guilds.fetch(params.guildId);
      const me = guild.members.me ?? (await guild.members.fetchMe().catch(() => null));
      if (!me) {
        return { hasManageMessages: false, hasReadHistory: false };
      }
      const perms = ch.permissionsFor(me);
      return {
        hasManageMessages: Boolean(perms?.has(PermissionsBitField.Flags.ManageMessages)),
        hasReadHistory: Boolean(perms?.has(PermissionsBitField.Flags.ReadMessageHistory)),
      };
    },
    async checkActorManageMessages() {
      const ch = await resolveChannel();
      const guild = await params.client.guilds.fetch(params.guildId);
      const member = await guild.members.fetch(params.actorDiscordId).catch(() => null);
      if (!member) return false;
      const perms = ch.permissionsFor(member);
      return Boolean(perms?.has(PermissionsBitField.Flags.ManageMessages));
    },
    async fetchMessages({ limit, before }) {
      const ch = await resolveChannel();
      if ('name' in ch && typeof ch.name === 'string' && ch.name) {
        this.channelName = `#${ch.name}`;
      }
      const fetched = await ch.messages.fetch({
        limit: Math.min(100, Math.max(1, limit)),
        ...(before ? { before } : {}),
      });
      return Array.from(fetched.values()).map((m) => ({
        id: m.id,
        createdTimestamp: m.createdTimestamp,
        pinned: m.pinned,
        authorId: m.author.id,
        authorIsBot: m.author.bot,
      }));
    },
    async bulkDeleteIds(ids) {
      if (ids.length === 0) return 0;
      const ch = await resolveChannel();
      const deleted = await ch.bulkDelete([...ids], true);
      return deleted.size;
    },
    async deleteSingleId(id) {
      try {
        const ch = await resolveChannel();
        const msg = await ch.messages.fetch(id).catch((err: { code?: number }) => {
          if (err?.code === 10008) return null;
          throw err;
        });
        if (!msg) return false;
        await msg.delete();
        return true;
      } catch (err) {
        if ((err as { code?: number })?.code === 10008) {
          return false; // Already deleted
        }
        throw err;
      }
    },
  };
}

export class ClearMessagesService {
  private readonly batchPauseMs: number;
  private readonly maxScanMessages: number;
  private readonly activeClearJobs = new Map<string, ActiveClearJob>();

  stopClearJob(channelId: string, actorDiscordId: string, isModOrFounder: boolean): boolean {
    const job = this.activeClearJobs.get(channelId);
    if (!job) return false;
    if (!isModOrFounder && job.actorId !== actorDiscordId) return false;
    job.cancelled = true;
    return true;
  }

  isChannelClearActive(channelId: string): boolean {
    return this.activeClearJobs.has(channelId);
  }

  constructor(
    private readonly rbacService: RbacService,
    private readonly auditService: StaffAuditService,
    private readonly loadRbacPolicy: (guildId: string) => Promise<RbacGuildPolicy>,
    private readonly logger: Logger,
    options?: {
      batchPauseMs?: number;
      maxScanMessages?: number;
      onBulkClearComplete?: (summary: {
        guildId: string;
        actorDiscordId: string;
        channelId: string;
        channelName: string;
        result: ClearMessagesResult;
      }) => Promise<void>;
    },
  ) {
    this.batchPauseMs = options?.batchPauseMs ?? DEFAULT_CLEAR_BATCH_PAUSE_MS;
    this.maxScanMessages = options?.maxScanMessages ?? MAX_CLEAR_SCAN_MESSAGES;
    this.onBulkClearComplete = options?.onBulkClearComplete;
  }

  private readonly onBulkClearComplete?: (summary: {
    guildId: string;
    actorDiscordId: string;
    channelId: string;
    channelName: string;
    result: ClearMessagesResult;
  }) => Promise<void>;

  async executeBulkClear(
    input: ClearMessagesInput,
    channel: ClearableChannelAdapter,
  ): Promise<ClearMessagesResult> {
    const now = input.now ?? new Date();
    const policy = await this.loadRbacPolicy(input.guildId);
    const actorLevel = await this.rbacService.assertAccessLevel(
      policy,
      input.actor,
      'MODERATOR',
      'clear',
    );

    if (
      !Number.isInteger(input.amount) ||
      input.amount < 1 ||
      input.amount > MAX_CLEAR_AMOUNT
    ) {
      throw new ValidationError(
        `amount must be a whole number between 1 and ${MAX_CLEAR_AMOUNT}.`,
      );
    }

    // Verify actor has ManageMessages in the channel (Founders bypass Discord channel perm check if bot has perms)
    if (actorLevel !== 'FOUNDER' && channel.checkActorManageMessages) {
      const actorHasPerm = await channel.checkActorManageMessages();
      if (!actorHasPerm) {
        throw new AuthorizationError(
          'You need the Manage Messages permission in this channel to use `/clear`.',
          'MISSING_MANAGE_MESSAGES',
        );
      }
    }

    // Verify bot has ManageMessages + ReadMessageHistory before starting
    const botPerms = await channel.checkBotPermissions();
    if (!botPerms.hasManageMessages || !botPerms.hasReadHistory) {
      throw new AuthorizationError(
        'Bot is missing `Manage Messages` or `Read Message History` permission in this channel.',
        'BOT_MISSING_PERMISSIONS',
      );
    }

    const includePinned = input.includePinned ?? false;
    const botsOnly = input.botsOnly ?? false;
    const targetUserId = input.targetUserId?.trim() || null;
    const cutoffTimestamp = now.getTime() - BULK_DELETE_MAX_AGE_MS;

    // Per-channel concurrency lock (always released in finally)
    if (this.activeClearJobs.has(input.channelId)) {
      throw new ValidationError('A `/clear` job is already running in this channel. Please wait or click Stop Clear.');
    }
    const job: ActiveClearJob = {
      cancelled: false,
      startedAt: Date.now(),
      actorId: input.actor.discordId,
    };
    this.activeClearJobs.set(input.channelId, job);

    let deletedCount = 0;
    let bulkDeletedCount = 0;
    let deepDeletedCount = 0;
    let scannedCount = 0;
    let skippedPinnedCount = 0;
    let stoppedByAgeLimit = false;
    let stoppedByScanCap = false;
    let stoppedByUser = false;
    let batchesExecuted = 0;
    let beforeCursor: string | undefined;
    const deepQueueIds: string[] = [];

    try {
      while (
        deletedCount + deepQueueIds.length < input.amount &&
        scannedCount < this.maxScanMessages &&
        !job.cancelled
      ) {
        const remainingToScan = this.maxScanMessages - scannedCount;
        const fetchLimit = Math.min(100, remainingToScan);
        const batch = await channel.fetchMessages({
          limit: fetchLimit,
          before: beforeCursor,
        });

        if (batch.length === 0) {
          break;
        }

        // Advance cursor to the oldest message in this fetched page so we never infinite-loop
        const oldestInBatch = batch[batch.length - 1]!;
        if (beforeCursor === oldestInBatch.id) {
          break;
        }
        beforeCursor = oldestInBatch.id;

        const eligibleBulkIds: string[] = [];
        let sawOlderThan14Days = false;

        for (const msg of batch) {
          scannedCount += 1;

          if (msg.createdTimestamp < cutoffTimestamp && !channel.deleteSingleId) {
            sawOlderThan14Days = true;
            continue;
          }

          if (msg.pinned && !includePinned) {
            skippedPinnedCount += 1;
            continue;
          }

          if (targetUserId && msg.authorId !== targetUserId) {
            continue;
          }

          if (botsOnly && !msg.authorIsBot) {
            continue;
          }

          if (msg.createdTimestamp < cutoffTimestamp) {
            sawOlderThan14Days = true;
            deepQueueIds.push(msg.id);
            if (deletedCount + eligibleBulkIds.length + deepQueueIds.length >= input.amount) {
              break;
            }
            continue;
          }

          eligibleBulkIds.push(msg.id);
          if (deletedCount + eligibleBulkIds.length + deepQueueIds.length >= input.amount) {
            break;
          }
        }

        // Phase A (Fast < 14 days)
        if (eligibleBulkIds.length > 0) {
          suppressBulkDeletedMessageIds(eligibleBulkIds);
          const removed = await channel.bulkDeleteIds(eligibleBulkIds);
          deletedCount += removed;
          bulkDeletedCount += removed;
          batchesExecuted += 1;
        }

        if (sawOlderThan14Days && !channel.deleteSingleId) {
          stoppedByAgeLimit = true;
          break;
        }

        if (deletedCount + deepQueueIds.length >= input.amount) {
          break;
        }

        if (scannedCount >= this.maxScanMessages) {
          stoppedByScanCap = true;
          break;
        }

        if (batch.length < fetchLimit) {
          break;
        }

        if (this.batchPauseMs > 0) {
          await new Promise((resolve) => setTimeout(resolve, this.batchPauseMs));
        }
      }

      // Phase B (Deep Purge >= 14 days) — sequential delete with 10008 resilience & Stop support
      if (channel.deleteSingleId && deepQueueIds.length > 0 && !job.cancelled) {
        if (deepQueueIds.length > 10 && input.onDeepPurgeStart) {
          await input.onDeepPurgeStart(deepQueueIds.length).catch(() => undefined);
        }
        for (const oldId of deepQueueIds) {
          if (job.cancelled) {
            stoppedByUser = true;
            break;
          }
          if (deletedCount >= input.amount) break;
          suppressBulkDeletedMessageIds([oldId]);
          try {
            const ok = await channel.deleteSingleId(oldId);
            if (ok) {
              deletedCount += 1;
              deepDeletedCount += 1;
            }
          } catch (err) {
            if ((err as { code?: number })?.code === 10008) {
              continue; // Already deleted — skip gracefully
            }
            throw err;
          }
        }
      } else if (job.cancelled) {
        stoppedByUser = true;
      }
    } finally {
      this.activeClearJobs.delete(input.channelId);
    }

    const webhookExpired = Date.now() - job.startedAt >= WEBHOOK_SAFE_WINDOW_MS;

    const filterParts: string[] = [`amount=${input.amount}`];
    if (targetUserId) filterParts.push(`user=<@${targetUserId}>`);
    if (botsOnly) filterParts.push('bots_only=true');
    filterParts.push(`include_pinned=${includePinned}`);
    const filtersSummary = filterParts.join(' | ');

    const result: ClearMessagesResult = {
      deletedCount,
      bulkDeletedCount,
      deepDeletedCount,
      scannedCount,
      skippedPinnedCount,
      stoppedByAgeLimit,
      stoppedByScanCap,
      stoppedByUser,
      webhookExpired,
      batchesExecuted,
      filtersSummary,
    };

    await this.auditService.record({
      guildId: input.guildId,
      actorDiscordId: input.actor.discordId,
      actorRoleLevel: this.rbacService.toStaffRoleLevel(actorLevel),
      action: 'clear',
      targetEntityId: input.channelId,
      reason: `Cleared ${deletedCount} message(s) in ${channel.channelName} (${filtersSummary})`,
      allowed: true,
      metadata: {
        channelId: input.channelId,
        deletedCount,
        scannedCount,
        skippedPinnedCount,
        stoppedByAgeLimit,
        stoppedByScanCap,
        targetUserId,
        botsOnly,
        includePinned,
      },
    });

    if (this.onBulkClearComplete) {
      await this.onBulkClearComplete({
        guildId: input.guildId,
        actorDiscordId: input.actor.discordId,
        channelId: input.channelId,
        channelName: channel.channelName,
        result,
      }).catch((err) => {
        this.logger.warn({ err }, 'onBulkClearComplete hook failed');
      });
    }

    return result;
  }
}

export function createClearCommand(deps: {
  clearService: ClearMessagesService;
  getClient: () => Client | null;
}): HybridCommandDefinition {
  return {
    name: 'clear',
    aliases: ['purge'],
    description: 'delete up to 1000 messages of any age (bulk <14d + deep >=14d; skips pinned)',
    accessLevel: 'MODERATOR',
    sensitiveStaffOnly: true,
    options: [
      {
        name: 'amount',
        description: 'number of messages to delete (1 to 1000)',
        type: 'integer',
        required: true,
        minValue: 1,
        maxValue: MAX_CLEAR_AMOUNT,
      },
      {
        name: 'user',
        description: 'optional: only delete messages from this user',
        type: 'user',
        required: false,
      },
      {
        name: 'bots_only',
        description: 'optional: only delete bot messages',
        type: 'boolean',
        required: false,
      },
      {
        name: 'include_pinned',
        description: 'optional: also delete pinned messages (default false)',
        type: 'boolean',
        required: false,
      },
    ],
    async execute(ctx) {
      const client = deps.getClient();
      if (!client || !client.isReady()) {
        await ctx.reply({
          content: 'Discord client is not ready yet.',
          ephemeral: true,
        });
        return;
      }

      const amount = Number(ctx.args.amount);
      const targetUserId =
        typeof ctx.args.user === 'string' && ctx.args.user.trim().length > 0
          ? ctx.args.user.trim()
          : null;
      const botsOnly =
        typeof ctx.args.bots_only === 'boolean' ? ctx.args.bots_only : false;
      const includePinned =
        typeof ctx.args.include_pinned === 'boolean' ? ctx.args.include_pinned : false;

      const adapter = createDiscordClearChannelAdapter({
        client,
        guildId: ctx.guildId,
        channelId: ctx.channelId,
        actorDiscordId: ctx.actorDiscordId,
      });

      const res = await deps.clearService.executeBulkClear(
        {
          guildId: ctx.guildId,
          channelId: ctx.channelId,
          actor: {
            discordId: ctx.actorDiscordId,
            roleIds: ctx.actorRoleIds,
          },
          amount,
          targetUserId,
          botsOnly,
          includePinned,
          onDeepPurgeStart: async (pendingCount) => {
            await ctx.reply({
              content: `⏳ Deep-purging **${pendingCount}** message(s) older than 14 days in <#${ctx.channelId}>...`,
              components: [buildClearStopButton(ctx.channelId)],
              ephemeral: true,
            });
          },
        },
        adapter,
      );

      if (res.webhookExpired) {
        return; // Avoid Discord 50027 Invalid Webhook Token; StaffAuditLog already recorded
      }

      const lines = [
        `🧹 **Cleared ${res.deletedCount} message(s)** in <#${ctx.channelId}> (bulk \`<14d\`: \`${res.bulkDeletedCount ?? 0}\` • deep \`>=14d\`: \`${res.deepDeletedCount ?? 0}\`)`,
        `• **Skipped Pinned:** \`${res.skippedPinnedCount}\``,
        `• **Scanned:** \`${res.scannedCount}\` message(s) across \`${res.batchesExecuted}\` batch(es)`,
      ];
      if (res.stoppedByUser) {
        lines.push('• 🛑 **Stopped early by moderator.**');
      }
      if (res.stoppedByAgeLimit) {
        lines.push(
          '• ⏳ **Stopped at Discord\'s 14-day bulk-delete limit** (messages older than 14 days cannot be bulk deleted).',
        );
      }
      if (res.stoppedByScanCap) {
        lines.push(
          `• 🛡️ **Reached scan cap (${MAX_CLEAR_SCAN_MESSAGES} messages)** while applying filters.`,
        );
      }

      await ctx.reply({
        content: lines.join('\n'),
        ephemeral: true,
      });
    },
  };
}

export { sendClearSummaryToMessageLog };
