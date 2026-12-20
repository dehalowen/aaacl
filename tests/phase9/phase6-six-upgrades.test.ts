import { describe, expect, it } from 'vitest';
import type { TicketMessageLog } from '@prisma/client';
import pino from 'pino';
import { buildLeaderboardMessagePayload } from '../../src/bot/commands/elo/elo.commands.js';
import { getDefaultRankDefinitions } from '../../src/modules/elo/rank-sync.service.js';
import {
  bindQuarantineChannelCreateListener,
  runQuarantineChannelSync,
  type QuarantineChannelTarget,
} from '../../src/modules/security/quarantine-sync.service.js';
import { buildBlindOfferPayload } from '../../src/modules/matches/smart-queue.discord.js';
import {
  buildTicket1v1CloseButtons,
  buildTicket1v1ScoreButtons,
} from '../../src/modules/tickets/ticket1v1close.discord.js';
import {
  TicketLogService,
  renderTicketTranscriptHtml,
  type TicketLogStore,
} from '../../src/modules/tickets/ticket-log.service.js';

const silentLogger = pino({ enabled: false });

describe('Phase 6: 6 Targeted Fixes & Upgrades', () => {
  it('1. /leaderboard handles 0 players, 1 player, 15+ players (pagination), and empty/unset PUBLIC_BASE_URL cleanly', async () => {
    const ranks = getDefaultRankDefinitions();
    const makeFakeEloService = (count: number) => ({
      async getLeaderboardPage(_guildId: string, page: number, pageSize: number) {
        const all = Array.from({ length: count }, (_, idx) => ({
          id: `p_${idx}`,
          discordId: `1000${idx}`,
          robloxUsername: `Op_${idx}`,
          elo: 1500 - idx * 20,
          wins: 10 - (idx % 5),
          losses: idx % 4,
          draws: 0,
          currentWinStreak: idx === 0 ? 4 : 0,
          kingslayerCount: idx === 0 ? 2 : 0,
          currentRankCode: ranks[4]!.code,
        }));
        const totalPages = Math.max(1, Math.ceil(all.length / pageSize));
        const safePage = Math.min(totalPages, Math.max(1, page));
        const start = (safePage - 1) * pageSize;
        return {
          items: all.slice(start, start + pageSize),
          total: all.length,
          page: safePage,
          totalPages,
          ranks,
        };
      },
    });

    // 0 players + empty PUBLIC_BASE_URL -> no Link button crash
    const emptyPayload = await buildLeaderboardMessagePayload(
      makeFakeEloService(0) as never,
      'g1',
      1,
      10,
      '',
    );
    expect(emptyPayload.embeds[0]!.toJSON().description).toContain('No verified ranked players yet');
    expect(emptyPayload.components[0]!.toJSON().components).toHaveLength(2);

    // 1 player + valid PUBLIC_BASE_URL -> includes Live Leaderboard button
    const onePayload = await buildLeaderboardMessagePayload(
      makeFakeEloService(1) as never,
      'g1',
      1,
      10,
      'https://sng.example.com',
    );
    expect(onePayload.embeds[0]!.toJSON().description).toContain('BOUNTY');
    expect(onePayload.components[0]!.toJSON().components).toHaveLength(3);

    // 15 players -> page 2 shows 5 entries and enables Previous / disables Next
    const page2Payload = await buildLeaderboardMessagePayload(
      makeFakeEloService(15) as never,
      'g1',
      2,
      10,
      undefined,
    );
    expect(page2Payload.embeds[0]!.toJSON().footer?.text).toContain('Page 2 of 2');
    const btns = page2Payload.components[0]!.toJSON().components as Array<{
      disabled?: boolean;
    }>;
    expect(btns[0]!.disabled).toBe(false);
    expect(btns[1]!.disabled).toBe(true);
  });

  it('2. Quarantined isolation keeps #rules read-only, #do-not-type visible without altering SendMessages, and hides all other channels + new channels', async () => {
    const applied: Array<{ id: string; roleId: string; perms: Record<string, boolean> }> = [];
    const mk = (id: string, name: string, fail = false): QuarantineChannelTarget => ({
      id,
      name,
      async applyOverwrite(roleId, perms) {
        if (fail) throw new Error('Missing Permissions');
        applied.push({ id, roleId, perms: { ...perms } });
      },
    });

    const summary = await runQuarantineChannelSync({
      roleId: 'role_q',
      rulesChannelId: 'ch_rules',
      doNotTypeChannelId: 'ch_dnt',
      channels: [
        mk('ch_rules', 'rules'),
        mk('ch_dnt', 'do-not-type'),
        mk('ch_gen', 'general'),
        mk('ch_locked', 'staff-only', true),
      ],
      delayMs: 0,
    });

    expect(summary.updatedCount).toBe(3);
    expect(summary.allowedChannelIds).toEqual(['ch_rules', 'ch_dnt']);
    expect(summary.skippedChannelNames).toEqual(['staff-only']);

    expect(applied.find((x) => x.id === 'ch_rules')?.perms).toEqual({
      ViewChannel: true,
      SendMessages: false,
      AddReactions: false,
    });
    expect(applied.find((x) => x.id === 'ch_dnt')?.perms).toEqual({
      ViewChannel: true,
    });
    expect(applied.find((x) => x.id === 'ch_gen')?.perms).toEqual({
      ViewChannel: false,
    });

    // Verify channelCreate listener locks newly created channels automatically
    let listener: ((ch: unknown) => Promise<void>) | null = null;
    const fakeClient = {
      on(ev: string, fn: (ch: unknown) => Promise<void>) {
        if (ev === 'channelCreate') listener = fn;
      },
    };
    bindQuarantineChannelCreateListener({
      client: fakeClient as never,
      loadConfig: async () => ({
        quarantinedRoleId: 'role_q',
        rulesChannelId: 'ch_rules',
        doNotTypeChannelId: 'ch_dnt',
      }),
      logger: silentLogger,
    });

    const newChannelEdits: Array<{ roleId: string; perms: Record<string, boolean> }> = [];
    await listener!({
      id: 'ch_new_99',
      guildId: 'g1',
      permissionOverwrites: {
        async edit(roleId: string, perms: Record<string, boolean>) {
          newChannelEdits.push({ roleId, perms });
        },
      },
    });
    expect(newChannelEdits).toEqual([{ roleId: 'role_q', perms: { ViewChannel: false } }]);
  });

  it('3. SmartQueue offer displays both players preferences while hiding opponent name, mention, and ELO', () => {
    const payload = buildBlindOfferPayload({
      offerId: 'offer_123',
      guildId: 'g1',
      stage: 'EXACT',
      matchMode: 'F2P_VS_F2P',
      matchmakingNote: 'Exact mirror',
      createdAt: new Date(),
      expiresAt: new Date(Date.now() + 30_000),
      acceptedA: false,
      acceptedB: true,
      abilityA: {
        id: 'ab1',
        guildId: 'g1',
        code: 'fire',
        name: 'Fire',
        tier: 'F2P',
        isEnabled: true,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
      abilityB: {
        id: 'ab2',
        guildId: 'g1',
        code: 'ice',
        name: 'Ice',
        tier: 'F2P',
        isEnabled: true,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
      playerA: {
        guildId: 'g1',
        discordId: 'SECRET_ID_AAA',
        elo: 1425,
        enqueuedAt: new Date(),
        priorityFront: false,
        preference: {
          id: 'pref1',
          guildId: 'g1',
          discordId: 'SECRET_ID_AAA',
          topAbilities: ['fire'],
          wantedOpponentAbility: 'Ice',
          modePreference: 'OPEN',
          allowP2W: false,
          createdAt: new Date(),
          updatedAt: new Date(),
        },
      },
      playerB: {
        guildId: 'g1',
        discordId: 'SECRET_ID_BBB',
        elo: 1390,
        enqueuedAt: new Date(),
        priorityFront: false,
        preference: {
          id: 'pref2',
          guildId: 'g1',
          discordId: 'SECRET_ID_BBB',
          topAbilities: ['ice'],
          wantedOpponentAbility: null,
          modePreference: 'ANY',
          allowP2W: true,
          createdAt: new Date(),
          updatedAt: new Date(),
        },
      },
    });

    const json = payload.embeds[0]!.toJSON();
    const fullText = JSON.stringify(json);
    expect(fullText).toContain('Fire');
    expect(fullText).toContain('Ice');
    expect(fullText).toContain('F2P Only');
    expect(fullText).toContain('F2P + P2W Allowed');
    expect(fullText).not.toContain('SECRET_ID_AAA');
    expect(fullText).not.toContain('SECRET_ID_BBB');
    expect(fullText).not.toContain('1425');
    expect(fullText).not.toContain('1390');
  });

  it('4. /ticket1v1close renders 4 outcome buttons and 2 score precision buttons (3-0 vs 2-1)', () => {
    const pickRows = buildTicket1v1CloseButtons({
      matchCode: '1234567890',
      playerALabel: 'AlphaOp',
      playerBLabel: 'BetaOp',
    });
    const labels = pickRows[0]!.toJSON().components.map((c) => (c as { label: string }).label);
    expect(labels).toEqual([
      '🏆 AlphaOp',
      '🏆 BetaOp',
      '🤝 Draw (1.5 - 1.5)',
      '🚫 No one (Void / 0 ELO)',
    ]);

    const scoreRows = buildTicket1v1ScoreButtons({
      matchCode: '1234567890',
      winnerSide: 'A',
      winnerLabel: 'AlphaOp',
    });
    const sLabels = scoreRows[0]!.toJSON().components.map((c) => (c as { label: string }).label);
    expect(sLabels[0]).toContain('3-0');
    expect(sLabels[1]).toContain('2-1');
  });

  it('5. TicketLogService ignores untracked channels, preserves deleted & edited messages, and renders XSS-safe HTML transcript', async () => {
    const rows = new Map<string, TicketMessageLog>();
    const store: TicketLogStore = {
      async hydrateTrackedChannels() {
        return [];
      },
      async createMessage(input) {
        rows.set(input.messageId, {
          id: `log_${rows.size + 1}`,
          guildId: input.guildId,
          channelId: input.channelId,
          ticketId: input.ticketId,
          matchId: input.matchId,
          messageId: input.messageId,
          authorDiscordId: input.authorDiscordId,
          authorTag: input.authorTag,
          content: input.content,
          attachmentsJson: (input.attachments.length > 0 ? input.attachments : null) as never,
          editHistoryJson: null,
          isDeleted: false,
          deletedAt: null,
          createdAt: input.createdAt,
          updatedAt: input.createdAt,
        });
      },
      async updateMessage({ messageId, newContent, editedAt }) {
        const cur = rows.get(messageId);
        if (!cur) return;
        const hist = Array.isArray(cur.editHistoryJson) ? [...cur.editHistoryJson] : [];
        hist.push({ content: cur.content, editedAt: editedAt.toISOString() });
        cur.content = newContent;
        cur.editHistoryJson = hist as never;
      },
      async markDeleted(messageIds, deletedAt) {
        for (const id of messageIds) {
          const cur = rows.get(id);
          if (cur) {
            cur.isDeleted = true;
            cur.deletedAt = deletedAt;
          }
        }
      },
      async listMessagesForChannels(channelIds) {
        const set = new Set(channelIds);
        return Array.from(rows.values()).filter((r) => set.has(r.channelId));
      },
      async pruneOlderThan(cutoff) {
        let removed = 0;
        for (const [k, v] of rows.entries()) {
          if (v.createdAt < cutoff) {
            rows.delete(k);
            removed += 1;
          }
        }
        return removed;
      },
    };

    const service = new TicketLogService(store, silentLogger);

    // Untracked channel -> zero DB writes
    const ignored = await service.handleMessageCreate({
      channelId: 'ch_normal_chat',
      messageId: 'm_ignore',
      authorDiscordId: 'u1',
      authorTag: 'User#0001',
      content: 'normal chat',
      attachments: [],
      createdAt: new Date(),
    });
    expect(ignored).toBe(false);
    expect(rows.size).toBe(0);

    // Track ticket thread
    service.trackChannel('ch_ticket_1', { guildId: 'g1', ticketId: 't1' });
    await service.handleMessageCreate({
      channelId: 'ch_ticket_1',
      messageId: 'm_secret',
      authorDiscordId: 'u_bad',
      authorTag: 'Cheater<script>',
      content: 'original incriminating message',
      attachments: [],
      createdAt: new Date('2026-12-20T10:00:00Z'),
    });
    await service.handleMessageUpdate({
      channelId: 'ch_ticket_1',
      messageId: 'm_secret',
      newContent: 'edited clean message <img src=x onerror=alert(1)>',
      editedAt: new Date('2026-12-20T10:01:00Z'),
    });
    await service.handleMessageDelete(
      'ch_ticket_1',
      ['m_secret'],
      new Date('2026-12-20T10:02:00Z'),
    );

    const transcript = await service.buildTranscriptForChannels({
      code: 'TKT-123456',
      title: 'Test Transcript',
      subtitle: 'Match Dispute',
      channelIds: ['ch_ticket_1'],
    });
    expect(transcript.totalMessages).toBe(1);
    expect(transcript.deletedCount).toBe(1);
    expect(transcript.html).toContain('original incriminating message');
    expect(transcript.html).toContain('[EDITED');
    expect(transcript.html).toContain('[DELETED AT 10:02:00]');
    expect(transcript.html).not.toContain('Cheater<script>');
    expect(transcript.html).not.toContain('<img src=x onerror=alert(1)>');

    // Direct render helper sanity check
    const rawHtml = renderTicketTranscriptHtml({
      title: 'Direct',
      subtitle: 'Empty',
      messages: [],
    });
    expect(rawHtml).toContain('No captured messages recorded');
  });
});
