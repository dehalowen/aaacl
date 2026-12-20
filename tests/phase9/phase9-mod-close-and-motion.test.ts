import { describe, expect, it } from 'vitest';
import type { Match } from '@prisma/client';
import pino from 'pino';
import {
  MATCH_MOD_CLOSE_PREFIX,
  MATCH_THREAD_DELETE_PREFIX,
  buildMatchDeleteThreadRow,
  buildMatchResultButtons,
  buildMatchThreadButtons,
  buildRoundTrackerEmbed,
} from '../../src/modules/matches/match-embeds.js';
import { handleMatchButtonInteraction } from '../../src/modules/matches/match-discord.handlers.js';
import {
  getAalFaviconDataUri,
  renderAalLogoMark,
} from '../../src/http/portal/aal-brand.js';
import { renderHomePage } from '../../src/http/portal/portal.pages.js';

const silentLogger = pino({ enabled: false });

describe('Phase 9: Close 1v1 (Mod), Delete Thread (10s), Cancelled Tracker, Diagonal-Slash AAL Brand & 60 FPS Motion Engine', () => {
  it('1. includes Close 1v1 (Mod) button on both thread and result match cards plus Delete Thread post-close row', () => {
    const threadBtns = buildMatchThreadButtons('1234567890')[0]!.toJSON()
      .components as Array<{ custom_id?: string; label?: string }>;
    expect(
      threadBtns.some(
        (b) =>
          b.label === 'Close 1v1 (Mod)' &&
          b.custom_id === `${MATCH_MOD_CLOSE_PREFIX}1234567890`,
      ),
    ).toBe(true);

    const resultBtns = buildMatchResultButtons('1234567890', false, 'https://aacl-bot.onrender.com')[0]!
      .toJSON()
      .components as Array<{ custom_id?: string; label?: string }>;
    expect(resultBtns.some((b) => b.label === 'Close 1v1 (Mod)')).toBe(true);

    const delBtns = buildMatchDeleteThreadRow('1234567890')[0]!.toJSON()
      .components as Array<{ custom_id?: string; label?: string }>;
    expect(delBtns[0]!.custom_id).toBe(`${MATCH_THREAD_DELETE_PREFIX}1234567890`);
    expect(delBtns[0]!.label).toBe('Delete Thread');
  });

  it('2. cancelled round-tracker embed replaces Submit Video Clip with Match cancelled (0 ELO change).', () => {
    const cancelledMatch = {
      matchCode: '1234567890',
      status: 'CANCELLED',
      round1Result: 'A',
      round2Result: 'A',
      round3Result: 'B',
      pendingRoundNumber: null,
      pendingRoundClaim: null,
      pendingRoundClaimedBy: null,
      playerADiscordId: 'u1',
      playerBDiscordId: 'u2',
    } as unknown as Match;

    const json = buildRoundTrackerEmbed({
      match: cancelledMatch,
      playerALabel: 'Alpha',
      playerBLabel: 'Beta',
    }).toJSON();
    expect(json.description).toContain('Match cancelled (0 ELO change).');
    expect(json.description).not.toContain('Submit Video Clip');
  });

  it('3. Delete Thread blocks non-moderators cleanly and allows 10s confirmation for moderators', async () => {
    const match = {
      id: 'm1',
      matchCode: '1234567890',
      status: 'CANCELLED',
      threadId: 'th_1',
    } as unknown as Match;

    const replies: Array<{ content?: string; components?: unknown[] }> = [];
    await handleMatchButtonInteraction({
      interaction: {
        customId: `${MATCH_THREAD_DELETE_PREFIX}1234567890`,
        guildId: 'g1',
        channelId: 'th_1',
        user: { id: 'player_1' },
        replied: false,
        deferred: false,
        async reply(p: { content?: string; components?: unknown[] }) {
          replies.push(p);
        },
      } as never,
      client: { isReady: () => true } as never,
      matchmakingService: {
        async findMatchByCode() {
          return match;
        },
      } as never,
      loadGuildPolicy: async () => ({}) as never,
      logger: silentLogger,
      onDeleteThreadRequested: async () => ({
        allowed: false,
        reason: 'Only Moderators can delete this match thread.',
      }),
    });

    expect(replies[0]?.content).toContain('Only Moderators');

    const modReplies: Array<{ content?: string; components?: unknown[] }> = [];
    await handleMatchButtonInteraction({
      interaction: {
        customId: `${MATCH_THREAD_DELETE_PREFIX}1234567890`,
        guildId: 'g1',
        channelId: 'th_1',
        user: { id: 'mod_1' },
        replied: false,
        deferred: false,
        async reply(p: { content?: string; components?: unknown[] }) {
          modReplies.push(p);
        },
        async deleteReply() {
          return undefined;
        },
        async editReply() {
          return undefined;
        },
      } as never,
      client: { isReady: () => true } as never,
      matchmakingService: {
        async findMatchByCode() {
          return match;
        },
      } as never,
      loadGuildPolicy: async () => ({}) as never,
      logger: silentLogger,
      onDeleteThreadRequested: async () => ({ allowed: true }),
    });

    expect(modReplies[0]?.content).toContain('10 seconds');
    expect(modReplies[0]?.components).toHaveLength(1);
  });

  it('4. renders diagonal-slash AAL lockup/plate SVGs, favicon, @view-transition, GPU motion tokens, and strict CSP nonce', () => {
    const lockup = renderAalLogoMark(38, 'aal-emblem', 'lockup');
    const plate = renderAalLogoMark(108, 'aal-emblem', 'plate');
    expect(lockup).toContain('<clipPath');
    expect(lockup).toContain('#A855F7');
    expect(plate).toContain('aal-half-top');
    expect(plate).toContain('#6D28D9');
    expect(getAalFaviconDataUri()).toContain('data:image/svg+xml');

    const home = renderHomePage({
      verifiedPlayers: 12,
      completedMatches: 4,
      activeLiveMatches: 1,
      currentSeason: 1,
      topElo: 1250,
      topPlayerName: 'Alpha',
      recentPulse: [],
      recentClips: [],
    });
    expect(home.html).toContain('@view-transition{navigation:auto}');
    expect(home.html).toContain('--ease-out-expo');
    expect(home.html).toContain('scroll-laser');
    expect(home.html).toContain('@media (hover: hover) and (pointer: fine)');
    expect(home.html).toContain('@media (prefers-reduced-motion:reduce)');
    expect(home.html).not.toContain('transition:all');
    expect(home.csp).toContain("script-src 'nonce-");
    expect(home.csp).not.toMatch(/script-src[^;]*unsafe-inline/);
    expect(home.csp).toContain("style-src-attr 'unsafe-inline'");
  });
});
