import {
  AttachmentBuilder,
  ChannelType,
  EmbedBuilder,
  type Client,
  type TextChannel,
} from 'discord.js';
import type { Prisma, PrismaClient, TicketMessageLog } from '@prisma/client';
import type { Logger } from 'pino';
import { escapeHtml } from '../../http/routes/roblox-oauth.routes.js';

export interface TrackedChannelMeta {
  guildId: string;
  ticketId?: string | null;
  matchId?: string | null;
}

export interface AttachmentMeta {
  name: string;
  url: string;
}

export interface EditHistoryItem {
  content: string;
  editedAt: string;
}

export interface TicketLogStore {
  hydrateTrackedChannels(): Promise<
    Array<{
      channelId: string;
      guildId: string;
      ticketId: string | null;
      matchId: string | null;
    }>
  >;
  createMessage(input: {
    guildId: string;
    channelId: string;
    ticketId: string | null;
    matchId: string | null;
    messageId: string;
    authorDiscordId: string;
    authorTag: string;
    content: string;
    attachments: AttachmentMeta[];
    createdAt: Date;
  }): Promise<void>;
  updateMessage(input: {
    messageId: string;
    newContent: string;
    editedAt: Date;
  }): Promise<void>;
  markDeleted(messageIds: readonly string[], deletedAt: Date): Promise<void>;
  listMessagesForChannels(channelIds: readonly string[]): Promise<TicketMessageLog[]>;
  pruneOlderThan(cutoff: Date): Promise<number>;
}

export class PrismaTicketLogStore implements TicketLogStore {
  constructor(private readonly prisma: PrismaClient) {}

  async hydrateTrackedChannels() {
    const [openTickets, activeMatches] = await Promise.all([
      this.prisma.ticket.findMany({
        where: {
          status: { in: ['OPEN', 'CLAIMED'] },
          threadId: { not: null },
        },
        select: { id: true, guildId: true, matchId: true, threadId: true },
      }),
      this.prisma.match.findMany({
        where: {
          status: {
            in: ['IN_PROGRESS', 'PENDING_CONFIRMATION', 'DISPUTED', 'UNDER_REVIEW'],
          },
          threadId: { not: null },
        },
        select: { id: true, guildId: true, threadId: true },
      }),
    ]);

    const result: Array<{
      channelId: string;
      guildId: string;
      ticketId: string | null;
      matchId: string | null;
    }> = [];

    for (const t of openTickets) {
      if (!t.threadId) continue;
      result.push({
        channelId: t.threadId,
        guildId: t.guildId,
        ticketId: t.id,
        matchId: t.matchId,
      });
    }
    for (const m of activeMatches) {
      if (!m.threadId) continue;
      result.push({
        channelId: m.threadId,
        guildId: m.guildId,
        ticketId: null,
        matchId: m.id,
      });
    }
    return result;
  }

  async createMessage(input: {
    guildId: string;
    channelId: string;
    ticketId: string | null;
    matchId: string | null;
    messageId: string;
    authorDiscordId: string;
    authorTag: string;
    content: string;
    attachments: AttachmentMeta[];
    createdAt: Date;
  }): Promise<void> {
    await this.prisma.ticketMessageLog.upsert({
      where: { messageId: input.messageId },
      create: {
        guildId: input.guildId,
        channelId: input.channelId,
        ticketId: input.ticketId,
        matchId: input.matchId,
        messageId: input.messageId,
        authorDiscordId: input.authorDiscordId,
        authorTag: input.authorTag,
        content: input.content,
        attachmentsJson:
          input.attachments.length > 0
            ? (input.attachments as unknown as Prisma.InputJsonValue)
            : undefined,
        createdAt: input.createdAt,
      },
      update: {},
    });
  }

  async updateMessage(input: {
    messageId: string;
    newContent: string;
    editedAt: Date;
  }): Promise<void> {
    const existing = await this.prisma.ticketMessageLog.findUnique({
      where: { messageId: input.messageId },
      select: { content: true, editHistoryJson: true },
    });
    if (!existing) return;
    if (existing.content === input.newContent) return;

    const history = Array.isArray(existing.editHistoryJson)
      ? ([...existing.editHistoryJson] as unknown as EditHistoryItem[])
      : [];
    history.push({
      content: existing.content,
      editedAt: input.editedAt.toISOString(),
    });

    await this.prisma.ticketMessageLog.update({
      where: { messageId: input.messageId },
      data: {
        content: input.newContent,
        editHistoryJson: history as unknown as Prisma.InputJsonValue,
      },
    });
  }

  async markDeleted(messageIds: readonly string[], deletedAt: Date): Promise<void> {
    if (messageIds.length === 0) return;
    await this.prisma.ticketMessageLog.updateMany({
      where: { messageId: { in: [...messageIds] } },
      data: { isDeleted: true, deletedAt },
    });
  }

  async listMessagesForChannels(
    channelIds: readonly string[],
  ): Promise<TicketMessageLog[]> {
    if (channelIds.length === 0) return [];
    return this.prisma.ticketMessageLog.findMany({
      where: { channelId: { in: [...channelIds] } },
      orderBy: { createdAt: 'asc' },
    });
  }

  async pruneOlderThan(cutoff: Date): Promise<number> {
    const res = await this.prisma.ticketMessageLog.deleteMany({
      where: { createdAt: { lt: cutoff } },
    });
    return res.count;
  }
}

export function renderTicketTranscriptHtml(params: {
  title: string;
  subtitle: string;
  messages: readonly TicketMessageLog[];
}): string {
  const { title, subtitle, messages } = params;
  const rows =
    messages.length === 0
      ? '<div class="empty">No captured messages recorded for this thread.</div>'
      : messages
          .map((m) => {
            const ts = m.createdAt.toISOString().replace('T', ' ').slice(0, 19) + ' UTC';
            const delTime = m.deletedAt
              ? m.deletedAt.toISOString().slice(11, 19)
              : '';
            const edits = Array.isArray(m.editHistoryJson)
              ? (m.editHistoryJson as unknown as EditHistoryItem[])
              : [];
            const attachments = Array.isArray(m.attachmentsJson)
              ? (m.attachmentsJson as unknown as AttachmentMeta[])
              : [];

            const editHtml =
              edits.length > 0
                ? `<div class="edits">${edits
                    .map(
                      (e) =>
                        `<div class="edit-item"><span class="badge-edit">[EDITED ${escapeHtml(e.editedAt.slice(11, 19))}]</span> Previous: ${escapeHtml(e.content || '(empty)')}</div>`,
                    )
                    .join('')}</div>`
                : '';

            const attachHtml =
              attachments.length > 0
                ? `<div class="atts">${attachments
                    .map((a) =>
                      a.url.startsWith('https://')
                        ? `<a href="${escapeHtml(a.url)}" target="_blank" rel="noopener noreferrer">📎 ${escapeHtml(a.name)}</a>`
                        : `<span>📎 ${escapeHtml(a.name)}</span>`,
                    )
                    .join(' ')}</div>`
                : '';

            const deletedBadge = m.isDeleted
              ? `<span class="badge-del">[DELETED AT ${escapeHtml(delTime || 'UNKNOWN')}]</span>`
              : '';

            return `<article class="msg${m.isDeleted ? ' msg-del' : ''}">
              <header class="msg-head">
                <span class="author">${escapeHtml(m.authorTag)}</span>
                <span class="uid">(${escapeHtml(m.authorDiscordId)})</span>
                <span class="time">${escapeHtml(ts)}</span>
                ${deletedBadge}
                ${edits.length > 0 ? '<span class="badge-edit">[EDITED]</span>' : ''}
              </header>
              <div class="content">${escapeHtml(m.content || '(no text content)')}</div>
              ${editHtml}
              ${attachHtml}
            </article>`;
          })
          .join('\n');

  const deletedCount = messages.filter((m) => m.isDeleted).length;

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>${escapeHtml(title)} — Ability Arena League Transcript</title>
<style>
  body{margin:0;padding:24px;background:#05050A;color:#F8FAFC;font-family:Inter,system-ui,-apple-system,sans-serif;line-height:1.5}
  .wrap{max-width:920px;margin:0 auto;background:#0D0819;border:1px solid rgba(192,132,252,0.28);border-radius:16px;padding:24px}
  h1{margin:0 0 6px;font-size:22px;color:#E9D5FF}
  .sub{color:#94A3B8;font-size:13px;margin-bottom:18px;padding-bottom:14px;border-bottom:1px solid rgba(192,132,252,0.2)}
  .msg{padding:12px 14px;margin-bottom:10px;border-radius:12px;background:rgba(18,17,29,0.85);border:1px solid rgba(192,132,252,0.14)}
  .msg-del{background:rgba(127,29,29,0.22);border-color:rgba(239,68,68,0.55)}
  .msg-head{display:flex;flex-wrap:wrap;align-items:center;gap:8px;font-size:12px;margin-bottom:5px}
  .author{font-weight:800;color:#C084FC}
  .uid,.time{color:#64748B;font-family:ui-monospace,monospace}
  .content{white-space:pre-wrap;word-break:break-word;font-size:14px}
  .badge-del{padding:2px 7px;border-radius:999px;background:rgba(239,68,68,0.28);border:1px solid rgba(248,113,113,0.7);color:#FECACA;font-weight:800;font-size:10px}
  .badge-edit{padding:2px 7px;border-radius:999px;background:rgba(245,158,11,0.22);border:1px solid rgba(251,191,36,0.55);color:#FDE68A;font-weight:800;font-size:10px}
  .edits{margin-top:8px;padding-top:8px;border-top:1px dashed rgba(255,255,255,0.12);font-size:12px;color:#CBD5E1}
  .edit-item{margin-top:3px}
  .atts{margin-top:8px;display:flex;flex-wrap:wrap;gap:8px;font-size:12px}
  .atts a{color:#C084FC;text-decoration:none}
  .empty{padding:28px;text-align:center;color:#94A3B8}
</style>
</head>
<body>
  <main class="wrap">
    <h1>${escapeHtml(title)}</h1>
    <div class="sub">${escapeHtml(subtitle)} • Total Messages: ${messages.length} • Deleted Preserved: ${deletedCount}</div>
    ${rows}
  </main>
</body>
</html>`;
}

export class TicketLogService {
  private readonly tracked = new Map<
    string,
    { guildId: string; ticketId: string | null; matchId: string | null }
  >();

  constructor(
    private readonly store: TicketLogStore,
    private readonly logger: Logger,
  ) {}

  async hydrate(): Promise<number> {
    const rows = await this.store.hydrateTrackedChannels();
    for (const r of rows) {
      const existing = this.tracked.get(r.channelId);
      this.tracked.set(r.channelId, {
        guildId: r.guildId,
        ticketId: r.ticketId ?? existing?.ticketId ?? null,
        matchId: r.matchId ?? existing?.matchId ?? null,
      });
    }
    return this.tracked.size;
  }

  trackChannel(channelId: string, meta: TrackedChannelMeta): void {
    const existing = this.tracked.get(channelId);
    this.tracked.set(channelId, {
      guildId: meta.guildId,
      ticketId: meta.ticketId ?? existing?.ticketId ?? null,
      matchId: meta.matchId ?? existing?.matchId ?? null,
    });
  }

  untrackChannel(channelId: string): void {
    this.tracked.delete(channelId);
  }

  isTracked(channelId: string): boolean {
    return this.tracked.has(channelId);
  }

  async handleMessageCreate(input: {
    channelId: string;
    messageId: string;
    authorDiscordId: string;
    authorTag: string;
    content: string;
    attachments: AttachmentMeta[];
    createdAt: Date;
  }): Promise<boolean> {
    const meta = this.tracked.get(input.channelId);
    if (!meta) return false;

    await this.store.createMessage({
      guildId: meta.guildId,
      channelId: input.channelId,
      ticketId: meta.ticketId,
      matchId: meta.matchId,
      messageId: input.messageId,
      authorDiscordId: input.authorDiscordId,
      authorTag: input.authorTag,
      content: input.content,
      attachments: input.attachments,
      createdAt: input.createdAt,
    });
    return true;
  }

  async handleMessageUpdate(input: {
    channelId: string;
    messageId: string;
    newContent: string;
    editedAt: Date;
  }): Promise<boolean> {
    if (!this.tracked.has(input.channelId)) return false;
    await this.store.updateMessage({
      messageId: input.messageId,
      newContent: input.newContent,
      editedAt: input.editedAt,
    });
    return true;
  }

  async handleMessageDelete(
    channelId: string,
    messageIds: readonly string[],
    deletedAt = new Date(),
  ): Promise<boolean> {
    if (!this.tracked.has(channelId)) return false;
    await this.store.markDeleted(messageIds, deletedAt);
    return true;
  }

  async buildTranscriptForChannels(params: {
    code: string;
    title: string;
    subtitle: string;
    channelIds: readonly string[];
  }): Promise<{
    html: string;
    filename: string;
    totalMessages: number;
    deletedCount: number;
  }> {
    const messages = await this.store.listMessagesForChannels(params.channelIds);
    const deletedCount = messages.filter((m) => m.isDeleted).length;
    const html = renderTicketTranscriptHtml({
      title: params.title,
      subtitle: params.subtitle,
      messages,
    });
    const safeCode = params.code.replace(/[^a-zA-Z0-9_-]/g, '');
    return {
      html,
      filename: `transcript-${safeCode || 'ticket'}.html`,
      totalMessages: messages.length,
      deletedCount,
    };
  }

  async postTranscriptToTicketLogs(params: {
    client: Client;
    guildId: string;
    ticketLogsChannelId: string | null;
    code: string;
    category: string;
    openerDiscordId: string;
    closerDiscordId: string;
    verdict: string;
    channelIds: readonly string[];
  }): Promise<{ posted: boolean; messageId: string | null; channelId: string | null }> {
    const uniqueChannels = Array.from(new Set(params.channelIds.filter(Boolean)));
    const transcript = await this.buildTranscriptForChannels({
      code: params.code,
      title: `Ability Arena League Transcript • ${params.code}`,
      subtitle: `Category: ${params.category} • Verdict: ${params.verdict}`,
      channelIds: uniqueChannels,
    });

    for (const cid of uniqueChannels) {
      this.untrackChannel(cid);
    }

    if (!params.client.isReady()) {
      return { posted: false, messageId: null, channelId: null };
    }

    let targetChannel: TextChannel | null = null;
    if (params.ticketLogsChannelId) {
      const ch = await params.client.channels
        .fetch(params.ticketLogsChannelId)
        .catch(() => null);
      if (ch && ch.type === ChannelType.GuildText) {
        targetChannel = ch as TextChannel;
      }
    }

    if (!targetChannel) {
      const guild = await params.client.guilds.fetch(params.guildId).catch(() => null);
      if (guild) {
        const all = await guild.channels.fetch().catch(() => null);
        if (all) {
          targetChannel =
            (all.find(
              (c) =>
                Boolean(c) &&
                c!.type === ChannelType.GuildText &&
                c!.name.toLowerCase() === 'ticket-logs',
            ) as TextChannel | undefined) ??
            (all.find(
              (c) =>
                Boolean(c) &&
                c!.type === ChannelType.GuildText &&
                c!.name.toLowerCase().includes('ticket-logs'),
            ) as TextChannel | undefined) ??
            null;
        }
      }
    }

    if (!targetChannel) {
      this.logger.warn(
        { guildId: params.guildId, code: params.code },
        'No #ticket-logs channel configured or found; transcript was generated but could not be posted',
      );
      return { posted: false, messageId: null, channelId: null };
    }

    const safeVerdict =
      params.verdict.length > 1024
        ? `${params.verdict.slice(0, 1021)}...`
        : params.verdict;

    const embed = new EmbedBuilder()
      .setTitle(`📜 Ticket Transcript • ${params.code}`)
      .setColor(0x7c3aed)
      .addFields(
        { name: 'Category', value: params.category.slice(0, 256), inline: true },
        { name: 'Opener', value: `<@${params.openerDiscordId}>`, inline: true },
        { name: 'Closed By', value: `<@${params.closerDiscordId}>`, inline: true },
        { name: 'Verdict', value: safeVerdict || 'Closed', inline: false },
        { name: 'Messages Captured', value: `\`${transcript.totalMessages}\``, inline: true },
        {
          name: 'Deleted Preserved',
          value: `\`${transcript.deletedCount}\``,
          inline: true,
        },
      )
      .setTimestamp();

    // P1.4: Guard Discord 8 MiB attachment limit (cap safely at 7.5 MiB)
    const MAX_TRANSCRIPT_BYTES = Math.floor(7.5 * 1024 * 1024);
    let htmlPayload = transcript.html;
    if (Buffer.byteLength(htmlPayload, 'utf8') > MAX_TRANSCRIPT_BYTES) {
      const notice =
        '<div style="padding:12px;margin:12px 0;border:1px solid #f59e0b;border-radius:8px;background:#1e1408;color:#fde68a;font-weight:700;">[TRUNCATED FOR DISCORD 8MB LIMIT — Older/middle transcript content omitted to preserve upload]</div>';
      const headKeep = Math.floor(MAX_TRANSCRIPT_BYTES * 0.35);
      const tailKeep = Math.floor(MAX_TRANSCRIPT_BYTES * 0.6);
      const rawBuf = Buffer.from(htmlPayload, 'utf8');
      htmlPayload =
        rawBuf.subarray(0, headKeep).toString('utf8') +
        notice +
        rawBuf.subarray(rawBuf.length - tailKeep).toString('utf8');
    }

    const attachment = new AttachmentBuilder(Buffer.from(htmlPayload, 'utf8'), {
      name: transcript.filename,
    });

    const sent = await targetChannel.send({
      embeds: [embed],
      files: [attachment],
    });
    return { posted: true, messageId: sent.id, channelId: targetChannel.id };
  }

  async pruneOldLogs(daysToKeep = 30, now = new Date()): Promise<number> {
    const cutoff = new Date(now.getTime() - daysToKeep * 24 * 60 * 60 * 1000);
    return this.store.pruneOlderThan(cutoff);
  }
}

export function bindTicketMessageLogListeners(
  client: Client,
  service: TicketLogService,
  logger: Logger,
): void {
  client.on('messageCreate', (msg) => {
    if (!service.isTracked(msg.channelId)) return;
    const attachments: AttachmentMeta[] = Array.from(msg.attachments.values()).map(
      (a) => ({ name: a.name ?? 'file', url: a.url }),
    );
    void service
      .handleMessageCreate({
        channelId: msg.channelId,
        messageId: msg.id,
        authorDiscordId: msg.author?.id ?? 'unknown',
        authorTag: msg.author?.tag ?? msg.author?.username ?? 'Unknown',
        content: msg.content ?? '',
        attachments,
        createdAt: msg.createdAt ?? new Date(),
      })
      .catch((err) => logger.warn({ err, messageId: msg.id }, 'TicketLog create failed'));
  });

  client.on('messageUpdate', (_oldMsg, newMsg) => {
    if (!service.isTracked(newMsg.channelId)) return;
    if (typeof newMsg.content !== 'string') return;
    void service
      .handleMessageUpdate({
        channelId: newMsg.channelId,
        messageId: newMsg.id,
        newContent: newMsg.content,
        editedAt: new Date(),
      })
      .catch((err) => logger.warn({ err, messageId: newMsg.id }, 'TicketLog update failed'));
  });

  client.on('messageDelete', (msg) => {
    if (!service.isTracked(msg.channelId)) return;
    void service
      .handleMessageDelete(msg.channelId, [msg.id], new Date())
      .catch((err) => logger.warn({ err, messageId: msg.id }, 'TicketLog delete failed'));
  });

  client.on('messageDeleteBulk', (messages, channel) => {
    if (!service.isTracked(channel.id)) return;
    const ids = Array.from(messages.keys());
    void service
      .handleMessageDelete(channel.id, ids, new Date())
      .catch((err) => logger.warn({ err, channelId: channel.id }, 'TicketLog bulkDelete failed'));
  });
}
