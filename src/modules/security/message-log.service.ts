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
  return `${yyyy}-${mm}-${dd} ${hh}:${mi}:${ss} (TR)`;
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

  const remember = (record: CachedMessageRecord): void => {
    if (cache.size >= MAX_CACHE_SIZE) {
      const oldestKey = cache.keys().next().value;
      if (oldestKey) cache.delete(oldestKey);
    }
    cache.set(record.id, record);
  };

  const sendSilentEmbed = async (
    guildId: string,
    embed: EmbedBuilder,
  ): Promise<void> => {
    const logChannelId = await resolveLogChannelId(guildId);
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
        embeds: [embed],
        allowedMentions: { parse: [], users: [], roles: [] },
      });
    } catch (err) {
      logger.warn({ err, guildId, logChannelId }, 'Silent message log send failed');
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
      : '(metin yok / sadece dosya veya embed)';
    const attachText =
      attachments.length > 0
        ? `\n\n**Ekler:**\n${attachments.slice(0, 5).join('\n')}`
        : '';

    const embed = new EmbedBuilder()
      .setTitle('💬 Mesaj Gönderildi')
      .setColor(0x2b2d31)
      .setDescription(`${bodyText}${attachText}`.slice(0, 4000))
      .addFields(
        { name: 'Gönderen', value: `\`${authorTag}\` (\`${message.author.id}\`)`, inline: true },
        { name: 'Kanal', value: `\`${channelName}\` (\`${message.channelId}\`)`, inline: true },
        { name: 'Saat', value: `\`${formatReadableTime(message.createdAt)}\``, inline: true },
      )
      .setFooter({ text: `msg: ${message.id}` })
      .setTimestamp(message.createdAt);

    await sendSilentEmbed(message.guildId, embed);
  });

  // 2. Deleted message (uses local cache fallback so content/author is never lost)
  client.on('messageDelete', async (message) => {
    const cached = cache.get(message.id);
    const guildId = message.guildId ?? cached?.guildId;
    if (!guildId) return;

    const logChannelId = await resolveLogChannelId(guildId).catch(() => null);
    if (!logChannelId || message.channelId === logChannelId) return;

    const authorId = message.author?.id ?? cached?.authorId ?? 'unknown';
    if (authorId === client.user?.id) return;

    const authorTag = message.author?.tag ?? cached?.authorTag ?? 'Bilinmeyen Kullanıcı';
    const channelName = cached?.channelName ?? getChannelLabel(message);
    const content = message.content ?? cached?.content ?? '(önbellekte yoktu)';
    const attachments =
      message.attachments.size > 0
        ? Array.from(message.attachments.values()).map((a) => a.url)
        : (cached?.attachments ?? []);
    const now = new Date();

    const bodyText = content
      ? sanitizeNoPing(content).slice(0, 1500)
      : '(metin yok)';
    const attachText =
      attachments.length > 0
        ? `\n\n**Silinen Ekler:**\n${attachments.slice(0, 5).join('\n')}`
        : '';

    const embed = new EmbedBuilder()
      .setTitle('🗑️ Mesaj Silindi')
      .setColor(0xe74c3c)
      .setDescription(`${bodyText}${attachText}`.slice(0, 4000))
      .addFields(
        { name: 'Yazan', value: `\`${authorTag}\` (\`${authorId}\`)`, inline: true },
        { name: 'Kanal', value: `\`${channelName}\` (\`${message.channelId}\`)`, inline: true },
        { name: 'Silinme Saati', value: `\`${formatReadableTime(now)}\``, inline: true },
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

    const now = new Date();
    const lines: string[] = [];
    for (const msg of messages.values()) {
      const cached = cache.get(msg.id);
      const authorTag = msg.author?.tag ?? cached?.authorTag ?? 'unknown';
      const authorId = msg.author?.id ?? cached?.authorId ?? '?';
      const text = sanitizeNoPing(msg.content ?? cached?.content ?? '(icerik yok)').slice(0, 120);
      lines.push(`• \`${authorTag}\` (\`${authorId}\`): ${text}`);
      cache.delete(msg.id);
    }

    const embed = new EmbedBuilder()
      .setTitle(`🗑️ Toplu Mesaj Silindi (${messages.size} adet)`)
      .setColor(0xc0392b)
      .setDescription(lines.join('\n').slice(0, 4000) || '(icerik yok)')
      .addFields(
        { name: 'Kanal', value: `\`#${channel.name}\` (\`${channel.id}\`)`, inline: true },
        { name: 'Saat', value: `\`${formatReadableTime(now)}\``, inline: true },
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
      .setTitle('✏️ Mesaj Düzenlendi')
      .setColor(0xf39c12)
      .addFields(
        { name: 'Yazan', value: `\`${authorTag}\` (\`${authorId ?? 'unknown'}\`)`, inline: true },
        { name: 'Kanal', value: `\`${channelName}\` (\`${newMsg.channelId}\`)`, inline: true },
        { name: 'Saat', value: `\`${formatReadableTime(now)}\``, inline: true },
        { name: 'Önce', value: sanitizeNoPing(before || '(bos)').slice(0, 1000), inline: false },
        { name: 'Sonra', value: sanitizeNoPing(after || '(bos)').slice(0, 1000), inline: false },
      )
      .setFooter({ text: `edited msg: ${newMsg.id}` })
      .setTimestamp(now);

    await sendSilentEmbed(guildId, embed);
  });
}
