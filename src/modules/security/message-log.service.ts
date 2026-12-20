import {
  EmbedBuilder,
  type Client,
  type Message,
  type PartialMessage,
  type TextBasedChannel,
} from 'discord.js';
import type { Logger } from 'pino';

interface CachedMessageRecord {
  id: string;
  guildId: string;
  channelId: string;
  channelName: string;
  authorId: string;
  authorTag: string;
  content: string;
  attachments: string[];
  createdAt: Date;
}

const MAX_CACHE_SIZE = 5000;
const MAX_SUPPRESSED_DELETE_IDS = 5000;
const suppressedDeletedMessageIds = new Map<string, number>();

/**
 * Registers message IDs about to be bulk-deleted by `/clear` so individual
 * `messageDelete` / `messageDeleteBulk` events do not spam `#message-logs`.
 */
export function suppressBulkDeletedMessageIds(
  ids: readonly string[],
  ttlMs = 30_000,
): void {
  const now = Date.now();
  const expiresAt = now + ttlMs;
  if (suppressedDeletedMessageIds.size >= MAX_SUPPRESSED_DELETE_IDS) {
    for (const [k, exp] of suppressedDeletedMessageIds.entries()) {
      if (exp <= now) suppressedDeletedMessageIds.delete(k);
    }
    while (suppressedDeletedMessageIds.size + ids.length > MAX_SUPPRESSED_DELETE_IDS) {
      const oldest = suppressedDeletedMessageIds.keys().next().value;
      if (!oldest) break;
      suppressedDeletedMessageIds.delete(oldest);
    }
  }
  for (const id of ids) {
    suppressedDeletedMessageIds.set(id, expiresAt);
  }
}

export function isSuppressedDeletedMessage(
  id: string,
  nowMs = Date.now(),
): boolean {
  const exp = suppressedDeletedMessageIds.get(id);
  if (exp === undefined) return false;
  if (exp <= nowMs) {
    suppressedDeletedMessageIds.delete(id);
    return false;
  }
  return true;
}

export async function sendClearSummaryToMessageLog(params: {
  client: Client;
  logChannelId: string | null;
  guildId: string;
  actorDiscordId: string;
  channelId: string;
  channelName: string;
  deletedCount: number;
  skippedPinnedCount: number;
  stoppedByAgeLimit: boolean;
  filtersSummary: string;
  logger: Logger;
}): Promise<void> {
  if (!params.logChannelId || !params.client.isReady()) return;
  try {
    const ch = await params.client.channels.fetch(params.logChannelId);
    if (!ch || !ch.isTextBased() || !('send' in ch)) return;

    const now = new Date();
    const embed = new EmbedBuilder()
      .setTitle(`🧹 Bulk Clear Executed (${params.deletedCount} messages)`)
      .setColor(0x7c3aed)
      .addFields(
        { name: 'Executor', value: `<@${params.actorDiscordId}> (\`${params.actorDiscordId}\`)`, inline: true },
        { name: 'Channel', value: `<#${params.channelId}> (\`${params.channelName}\`)`, inline: true },
        { name: 'Deleted', value: `**${params.deletedCount}**`, inline: true },
        { name: 'Skipped Pinned', value: `\`${params.skippedPinnedCount}\``, inline: true },
        { name: '14-Day Limit Hit', value: params.stoppedByAgeLimit ? '`Yes`' : '`No`', inline: true },
        { name: 'Filters', value: params.filtersSummary, inline: false },
      )
      .setFooter({ text: `Ability Arena League (AAL) • Bulk Clear Summary` })
      .setTimestamp(now);

    await (
      ch as TextBasedChannel & {
        send: (opts: {
          embeds: EmbedBuilder[];
          allowedMentions: { parse: never[]; users: never[]; roles: never[] };
        }) => Promise<unknown>;
      }
    ).send({
      embeds: [embed],
      allowedMentions: { parse: [], users: [], roles: [] },
    });
  } catch (err) {
    params.logger.warn(
      { err, guildId: params.guildId, logChannelId: params.logChannelId },
      'Failed to send /clear summary to #message-logs',
    );
  }
}

function sanitizeNoPing(text: string): string {
  return text
    .replaceAll('@everyone', '@\u200beveryone')
    .replaceAll('@here', '@\u200bhere')
    .replace(/<@!?(\d+)>/g, '[@$1]')
    .replace(/<@&(\d+)>/g, '[@role:$1]');
}

function formatReadableTime(date: Date): string {
  const trMs = date.getTime() + 3 * 60 * 60 * 1000;
  const d = new Date(trMs);
  const yyyy = d.getUTCFullYear();
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(d.getUTCDate()).padStart(2, '0');
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mi = String(d.getUTCMinutes()).padStart(2, '0');
  const ss = String(d.getUTCSeconds()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd} ${hh}:${mi}:${ss} UTC+3`;
}

function getChannelLabel(msg: Message | PartialMessage): string {
  const ch = msg.channel;
  if ('name' in ch && typeof ch.name === 'string' && ch.name.length > 0) {
    return `#${ch.name}`;
  }
  return `#${msg.channelId}`;
}

/**
 * Silent, zero-ping audit logger for all guild messages, edits, and deletions.
 * Intentionally has NO Discord commands exposed.
 */
export function bindSilentMessageLogger(
  client: Client,
  resolveLogChannelId: (guildId: string) => Promise<string | null>,
  logger: Logger,
): void {
  const cache = new Map<string, CachedMessageRecord>();
  // Batch/throttle embeds per guild so active chat bursts never hit Discord's 5 req/5s channel rate limit
  const pendingEmbeds = new Map<string, EmbedBuilder[]>();
  const flushTimers = new Map<string, NodeJS.Timeout>();
  const MAX_PENDING_PER_GUILD = 50;

  const remember = (record: CachedMessageRecord): void => {
    if (cache.size >= MAX_CACHE_SIZE) {
      const oldestKey = cache.keys().next().value;
      if (oldestKey) cache.delete(oldestKey);
    }
    cache.set(record.id, record);
  };

  const flushGuildEmbeds = async (guildId: string): Promise<void> => {
    flushTimers.delete(guildId);
    const queue = pendingEmbeds.get(guildId);
    if (!queue || queue.length === 0) return;

    const batch = queue.splice(0, 10); // Discord allows up to 10 embeds per message
    if (queue.length === 0) {
      pendingEmbeds.delete(guildId);
    } else if (!flushTimers.has(guildId)) {
      const nextTimer = setTimeout(() => void flushGuildEmbeds(guildId), 2_000);
      nextTimer.unref();
      flushTimers.set(guildId, nextTimer);
    }

    const logChannelId = await resolveLogChannelId(guildId).catch(() => null);
    if (!logChannelId || !client.isReady()) return;

    try {
      const ch = await client.channels.fetch(logChannelId);
      if (!ch || !ch.isTextBased() || !('send' in ch)) return;

      await (
        ch as TextBasedChannel & {
          send: (opts: {
            embeds: EmbedBuilder[];
            allowedMentions: { parse: never[]; users: never[]; roles: never[] };
          }) => Promise<unknown>;
        }
      ).send({
        embeds: batch,
        allowedMentions: { parse: [], users: [], roles: [] },
      });
    } catch (err) {
      logger.warn({ err, guildId, logChannelId }, 'Silent message log send failed');
    }
  };

  const sendSilentEmbed = async (
    guildId: string,
    embed: EmbedBuilder,
  ): Promise<void> => {
    const queue = pendingEmbeds.get(guildId) ?? [];
    if (queue.length >= MAX_PENDING_PER_GUILD) {
      queue.shift();
    }
    queue.push(embed);
    pendingEmbeds.set(guildId, queue);

    if (queue.length >= 10) {
      const existing = flushTimers.get(guildId);
      if (existing) clearTimeout(existing);
      await flushGuildEmbeds(guildId);
      return;
    }

    if (!flushTimers.has(guildId)) {
      const timer = setTimeout(() => void flushGuildEmbeds(guildId), 1_500);
      timer.unref();
      flushTimers.set(guildId, timer);
    }
  };

  // 1. Every message sent in any channel
  client.on('messageCreate', async (message) => {
    if (!message.guildId) return;
    if (message.author.id === client.user?.id) return;

    const logChannelId = await resolveLogChannelId(message.guildId).catch(() => null);
    if (!logChannelId || message.channelId === logChannelId) return;

    const attachments = Array.from(message.attachments.values()).map((a) => a.url);
    const channelName = getChannelLabel(message);
    const authorTag = message.author.bot
      ? `${message.author.tag} [BOT]`
      : message.author.tag;

    remember({
      id: message.id,
      guildId: message.guildId,
      channelId: message.channelId,
      channelName,
      authorId: message.author.id,
      authorTag,
      content: message.content || '',
      attachments,
      createdAt: message.createdAt,
    });

    const bodyText = message.content
      ? sanitizeNoPing(message.content).slice(0, 1500)
      : '(no text / attachment or embed only)';
    const attachText =
      attachments.length > 0
        ? `\n\n**Attachments (Discord CDN links expire in ~24h):**\n${attachments.slice(0, 5).join('\n')}`
        : '';

    const embed = new EmbedBuilder()
      .setTitle('💬 Message Sent')
      .setColor(0x2b2d31)
      .setDescription(`${bodyText}${attachText}`.slice(0, 4000))
      .addFields(
        { name: 'Author', value: `\`${authorTag}\` (\`${message.author.id}\`)`, inline: true },
        { name: 'Channel', value: `\`${channelName}\` (\`${message.channelId}\`)`, inline: true },
        { name: 'Time', value: `\`${formatReadableTime(message.createdAt)}\``, inline: true },
      )
      .setFooter({ text: `msg: ${message.id}` })
      .setTimestamp(message.createdAt);

    await sendSilentEmbed(message.guildId, embed);
  });

  // 2. Deleted message (uses local cache fallback so content/author is never lost)
  client.on('messageDelete', async (message) => {
    if (isSuppressedDeletedMessage(message.id)) {
      cache.delete(message.id);
      return;
    }
    const cached = cache.get(message.id);
    const guildId = message.guildId ?? cached?.guildId;
    if (!guildId) return;

    const logChannelId = await resolveLogChannelId(guildId).catch(() => null);
    if (!logChannelId || message.channelId === logChannelId) return;

    const authorId = message.author?.id ?? cached?.authorId ?? 'unknown';
    if (authorId === client.user?.id) return;

    const authorTag = message.author?.tag ?? cached?.authorTag ?? 'Unknown User';
    const channelName = cached?.channelName ?? getChannelLabel(message);
    const content = message.content ?? cached?.content ?? '(not cached)';
    const attachments =
      message.attachments.size > 0
        ? Array.from(message.attachments.values()).map((a) => a.url)
        : (cached?.attachments ?? []);
    const now = new Date();

    const bodyText = content
      ? sanitizeNoPing(content).slice(0, 1500)
      : '(no text)';
    const attachText =
      attachments.length > 0
        ? `\n\n**Deleted Attachments (Discord CDN links expire in ~24h):**\n${attachments.slice(0, 5).join('\n')}`
        : '';

    const embed = new EmbedBuilder()
      .setTitle('🗑️ Message Deleted')
      .setColor(0xe74c3c)
      .setDescription(`${bodyText}${attachText}`.slice(0, 4000))
      .addFields(
        { name: 'Author', value: `\`${authorTag}\` (\`${authorId}\`)`, inline: true },
        { name: 'Channel', value: `\`${channelName}\` (\`${message.channelId}\`)`, inline: true },
        { name: 'Deleted At', value: `\`${formatReadableTime(now)}\``, inline: true },
      )
      .setFooter({ text: `deleted msg: ${message.id}` })
      .setTimestamp(now);

    cache.delete(message.id);
    await sendSilentEmbed(guildId, embed);
  });

  // 3. Bulk deleted messages
  client.on('messageDeleteBulk', async (messages, channel) => {
    if (!('guildId' in channel) || !channel.guildId) return;
    const guildId = channel.guildId;
    const logChannelId = await resolveLogChannelId(guildId).catch(() => null);
    if (!logChannelId || channel.id === logChannelId) return;

    const unsuppressed = Array.from(messages.values()).filter((m) => {
      if (isSuppressedDeletedMessage(m.id)) {
        cache.delete(m.id);
        return false;
      }
      return true;
    });
    if (unsuppressed.length === 0) return;

    const now = new Date();
    const lines: string[] = [];
    for (const msg of unsuppressed) {
      const cached = cache.get(msg.id);
      const authorTag = msg.author?.tag ?? cached?.authorTag ?? 'unknown';
      const authorId = msg.author?.id ?? cached?.authorId ?? '?';
      const text = sanitizeNoPing(msg.content ?? cached?.content ?? '(no text)').slice(0, 120);
      lines.push(`• \`${authorTag}\` (\`${authorId}\`): ${text}`);
      cache.delete(msg.id);
    }

    const embed = new EmbedBuilder()
      .setTitle(`🗑️ Bulk Messages Deleted (${unsuppressed.length})`)
      .setColor(0xc0392b)
      .setDescription(lines.join('\n').slice(0, 4000) || '(no text)')
      .addFields(
        { name: 'Channel', value: `\`#${channel.name}\` (\`${channel.id}\`)`, inline: true },
        { name: 'Time', value: `\`${formatReadableTime(now)}\``, inline: true },
      )
      .setTimestamp(now);

    await sendSilentEmbed(guildId, embed);
  });

  // 4. Edited messages
  client.on('messageUpdate', async (oldMsg, newMsg) => {
    const guildId = newMsg.guildId ?? oldMsg.guildId;
    if (!guildId) return;

    const authorId = newMsg.author?.id ?? oldMsg.author?.id;
    if (authorId === client.user?.id) return;

    const logChannelId = await resolveLogChannelId(guildId).catch(() => null);
    if (!logChannelId || newMsg.channelId === logChannelId) return;

    const cached = cache.get(newMsg.id);
    const before = oldMsg.content ?? cached?.content ?? '';
    const after = newMsg.content ?? '';
    if (before === after) return;

    const authorTag = newMsg.author?.tag ?? cached?.authorTag ?? 'unknown';
    const channelName = cached?.channelName ?? getChannelLabel(newMsg);
    const now = new Date();

    if (cached) {
      cached.content = after;
    }

    const embed = new EmbedBuilder()
      .setTitle('✏️ Message Edited')
      .setColor(0xf39c12)
      .addFields(
        { name: 'Author', value: `\`${authorTag}\` (\`${authorId ?? 'unknown'}\`)`, inline: true },
        { name: 'Channel', value: `\`${channelName}\` (\`${newMsg.channelId}\`)`, inline: true },
        { name: 'Time', value: `\`${formatReadableTime(now)}\``, inline: true },
        { name: 'Before', value: sanitizeNoPing(before || '(empty)').slice(0, 1000), inline: false },
        { name: 'After', value: sanitizeNoPing(after || '(empty)').slice(0, 1000), inline: false },
      )
      .setFooter({ text: `edited msg: ${newMsg.id}` })
      .setTimestamp(now);

    await sendSilentEmbed(guildId, embed);
  });
}
