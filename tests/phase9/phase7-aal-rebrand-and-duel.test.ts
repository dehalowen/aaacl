import { describe, expect, it } from 'vitest';
import type { AbilityOption } from '@prisma/client';
import pino from 'pino';
import { CommandRegistry } from '../../src/bot/commands/registry.js';
import { HybridCommandRouter } from '../../src/bot/commands/router.js';
import { RbacService } from '../../src/modules/security/rbac.service.js';
import { StaffAuditService } from '../../src/modules/security/audit.service.js';
import { createEloCommands } from '../../src/bot/commands/elo/elo.commands.js';
import { getDefaultRankDefinitions } from '../../src/modules/elo/rank-sync.service.js';
import { AAL_BRAND, renderAalLogoMark } from '../../src/http/portal/aal-brand.js';
import { renderHomePage } from '../../src/http/portal/portal.pages.js';
import {
  TICKET_PANEL_CATEGORIES,
  buildTicketPanelPayload,
} from '../../src/modules/tickets/ticket-discord.handlers.js';
import {
  DuelChallengeManager,
  buildDuelChallengePayload,
  createDirectDuelCommand,
  resolveDuelMatchMode,
} from '../../src/modules/matches/duel.discord.js';
import { previewMatchStakes } from '../../src/modules/elo/aacl-elo-calculator.js';

const silentLogger = pino({ enabled: false });

describe('Phase 7: AAL Rebrand, /leaderboard Router Integration, Zombie Match Guard, /1v1 Duel & 4-Category Panel', () => {
  it('1. executes /leaderboard through HybridCommandRouter with valid defer/editReply lifecycle and Discord.js JSON payloads', async () => {
    const ranks = getDefaultRankDefinitions();
    const audit = new StaffAuditService(
      {
        async create() {
          throw new Error('not called');
        },
        async countRecentAllowedPenalties() {
          return 0;
        },
      },
      silentLogger,
    );
    const rbac = new RbacService(audit, []);
    const registry = new CommandRegistry();

    const makeEloService = (count: number) => ({
      async getLeaderboardPage(_guildId: string, page: number, pageSize: number) {
        const all = Array.from({ length: count }, (_, i) => ({
          id: `p_${i}`,
          discordId: `10000000${i}`,
          robloxUsername: `AAL_Op_${i}`,
          elo: 1400 - i * 15,
          wins: 5,
          losses: 2,
          draws: 0,
          currentWinStreak: i === 0 ? 3 : 0,
          kingslayerCount: i === 0 ? 1 : 0,
          currentRankCode: ranks[4]!.code,
        }));
        const totalPages = Math.max(1, Math.ceil(all.length / pageSize));
        const safePage = Math.min(totalPages, Math.max(1, page));
        return {
          items: all.slice((safePage - 1) * pageSize, safePage * pageSize),
          ranks,
          page: safePage,
          totalPages,
          total: all.length,
        };
      },
    });

    for (const count of [0, 1, 15]) {
      const localReg = new CommandRegistry();
      localReg.registerMany(createEloCommands(makeEloService(count) as never, { publicBaseUrl: '' }));
      const router = new HybridCommandRouter({
        registry: localReg,
        rbacService: rbac,
        logger: silentLogger,
        loadGuildContext: async (guildId) => ({
          guildId,
          commandPrefix: '?',
          rbacPolicy: { guildId, founderIds: [], moderatorRoleIds: [], modMaxPenaltiesPerHour: 5 },
          staffChannelIds: new Set(),
        }),
      });

      const events: string[] = [];
      let lastEdit: { embeds?: Array<{ toJSON: () => unknown }>; components?: Array<{ toJSON: () => unknown }> } | null = null;
      const interaction = {
        guildId: 'g1',
        channelId: 'ch1',
        commandName: 'leaderboard',
        user: { id: 'u1' },
        member: { roles: [] },
        deferred: false,
        replied: false,
        options: {
          getInteger: () => (count === 15 ? 2 : null),
          getString: () => null,
          getNumber: () => null,
          getBoolean: () => null,
          getUser: () => null,
          getChannel: () => null,
          getRole: () => null,
          getSubcommand: () => null,
        },
        async deferReply() {
          events.push('defer');
          this.deferred = true;
        },
        async editReply(payload: typeof lastEdit) {
          events.push('edit');
          lastEdit = payload;
        },
        async reply() {
          events.push('reply');
          this.replied = true;
        },
        async followUp() {
          events.push('followUp');
        },
      };

      const res = await router.handleSlashInteraction(interaction as never);
      expect(res.executed).toBe(true);
      expect(events).toEqual(['defer', 'edit']);
      expect(lastEdit).not.toBeNull();
      const embedJson = lastEdit!.embeds![0]!.toJSON() as { title?: string; description?: string };
      expect(embedJson.title).toContain('Ability Arena League (AAL)');
      expect(embedJson.description!.length).toBeGreaterThan(0);
      expect(embedJson.description!.length).toBeLessThanOrEqual(4096);
    }
    expect(registry).toBeDefined();
  });

  it('2. renders Ability Arena League (AAL) brand with zero SINGULARITY/SNG leftovers', () => {
    expect(AAL_BRAND.fullName).toBe('Ability Arena League');
    expect(AAL_BRAND.shortName).toBe('AAL');
    expect(renderAalLogoMark(32)).toContain('<svg');

    const home = renderHomePage({
      verifiedPlayers: 4,
      completedMatches: 0,
      activeLiveMatches: 0,
      currentSeason: 1,
      topElo: 1000,
      topPlayerName: null,
      recentPulse: [],
      recentClips: [],
    });
    expect(home.html).toContain('Ability Arena League');
    expect(home.html).not.toContain('SINGULARITY');
    expect(home.html).not.toContain('SNG');
  });

  it('3. /ticket-panel has exactly 4 categories (no General / Clan Support)', () => {
    expect(TICKET_PANEL_CATEGORIES).toHaveLength(4);
    expect(TICKET_PANEL_CATEGORIES.map((c) => c.label)).toEqual([
      'Match Disputes',
      'Player Reports',
      'Appeals',
      'Staff Reports',
    ]);
    const payload = buildTicketPanelPayload();
    const title = payload.embeds[0]!.toJSON().title ?? '';
    const desc = payload.embeds[0]!.toJSON().description ?? '';
    expect(title).toContain('Ability Arena League');
    expect(desc).not.toContain('General / Clan Support');
  });

  it('4. DuelChallengeManager enforces atomic claim, cooldowns, auto-mode detection, and clean duel payload', async () => {
    const mgr = new DuelChallengeManager();
    const wait0 = mgr.checkAndSetCooldown('g1', 'u1', 1000);
    expect(wait0).toBe(0);
    const wait1 = mgr.checkAndSetCooldown('g1', 'u1', 5000);
    expect(wait1).toBeGreaterThan(0);

    const abP2W: AbilityOption = {
      id: 'a1',
      guildId: 'g1',
      code: 'horseman',
      name: 'Horseman',
      tier: 'P2W',
      isEnabled: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    const abF2P: AbilityOption = {
      id: 'a2',
      guildId: 'g1',
      code: 'fire',
      name: 'Fire',
      tier: 'F2P',
      isEnabled: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    expect(resolveDuelMatchMode(abP2W, abP2W)).toBe('P2W_VS_P2W');
    expect(resolveDuelMatchMode(abF2P, abF2P)).toBe('F2P_VS_F2P');
    expect(resolveDuelMatchMode(abP2W, abF2P)).toBe('P2W_VS_F2P');

    const duel = mgr.create({
      guildId: 'g1',
      channelId: '1579632052079296532',
      challengerDiscordId: 'u1',
      opponentDiscordId: 'u2',
      abilityA: abP2W,
      abilityB: abF2P,
      matchMode: 'P2W_VS_F2P',
      stakes: previewMatchStakes(
        { elo: 1000, rankedMatchesPlayed: 5 },
        { elo: 1050, rankedMatchesPlayed: 12 },
        0,
      ),
    });

    const payload = buildDuelChallengePayload({ duel });
    expect(payload.embeds[0]!.toJSON().title).toContain('AAL');
    expect(payload.components[0]!.toJSON().components).toHaveLength(3);

    const c1 = mgr.claim(duel.id);
    expect(c1.ok).toBe(true);
    const c2 = mgr.claim(duel.id);
    expect(c2.ok).toBe(false);

    // /1v1 runs in any normal text channel without duelChannelId and blocks honeypot
    const duelCmd = createDirectDuelCommand({
      matchmakingService: {} as never,
      duelManager: new DuelChallengeManager(),
      getClient: () => null,
      getHoneypotChannelId: async () => '999999999999999999',
      validateDuelPair: async () => ({
        abilityList: [abF2P, abP2W],
        eloA: 1000,
        matchesPlayedA: 0,
        eloB: 1000,
        matchesPlayedB: 0,
        priorMatches24h: 0,
      }),
      logger: silentLogger,
    });
    const replies: Array<{ content?: string; ephemeral?: boolean }> = [];
    await duelCmd.execute!({
      source: 'slash',
      guildId: 'g1',
      channelId: '999999999999999999',
      actorDiscordId: 'u1',
      actorRoleIds: [],
      actorLevel: 'PLAYER',
      commandName: '1v1',
      args: { player: 'u2', my_ability: 'fire', opponent_ability: 'fire' },
      rawPrefixArgs: [],
      reply: async (p) => { replies.push(p); },
    });
    expect(replies[0]?.content).toContain('honeypot');

    replies.length = 0;
    await duelCmd.execute!({
      source: 'slash',
      guildId: 'g1',
      channelId: 'any-normal-channel-123',
      actorDiscordId: 'u1',
      actorRoleIds: [],
      actorLevel: 'PLAYER',
      commandName: '1v1',
      args: { player: 'u2', my_ability: 'fire', opponent_ability: 'angelic' },
      rawPrefixArgs: [],
      reply: async (p) => { replies.push(p); },
    });
    expect(replies[0]?.content).toBeDefined();
    expect(replies[0]?.content).not.toContain('only be used in');
  });
});
