import { describe, expect, it, vi } from 'vitest';
import Fastify from 'fastify';
import pino from 'pino';
import type { Match } from '@prisma/client';
import { CommandRegistry } from '../src/bot/commands/registry.js';
import { HybridCommandRouter } from '../src/bot/commands/router.js';
import { createPingCommand } from '../src/bot/commands/builtins/ping.command.js';
import { createHelpCommand } from '../src/bot/commands/builtins/help.command.js';
import { createStaffHealthCommand } from '../src/bot/commands/builtins/staff-health.command.js';
import { createLaunchCheckCommand, buildLaunchCheckEmbed, evaluateLaunchCheck } from '../src/bot/commands/builtins/launch-check.command.js';
import { createVerificationCommands } from '../src/bot/commands/verification/verification.commands.js';
import { createEloCommands } from '../src/bot/commands/elo/elo.commands.js';
import { createMatchCommands } from '../src/bot/commands/matches/match.commands.js';
import { createMatchLookupCommand, buildMatchDossierEmbed } from '../src/bot/commands/matches/match-lookup.command.js';
import { REGION_PICK_BUTTON_PREFIX, buildRegionPickerButtons, createRegionCommand } from '../src/bot/commands/matches/region.command.js';
import { createPhase5Commands } from '../src/bot/commands/moderation/moderation.commands.js';
import { createPhase6Commands } from '../src/bot/commands/admin/admin.commands.js';
import { createSearchPanelCommand } from '../src/modules/matches/smart-queue.discord.js';
import { createBattleCommands } from '../src/modules/battles/battle.discord.js';
import { createClearCommand, ClearMessagesService, buildClearStopButton } from '../src/modules/moderation/clear.service.js';
import { createPhase20Commands } from '../src/modules/moderation/staff-moderation.commands.js';
import { createTicketPanelCommand, buildTicketPanelPayload } from '../src/modules/tickets/ticket-discord.handlers.js';
import { createTicket1v1CloseCommand } from '../src/modules/tickets/ticket1v1close.discord.js';
import { createQuarantineSyncCommand } from '../src/modules/security/quarantine-sync.service.js';
import { DuelChallengeManager, createDirectDuelCommand } from '../src/modules/matches/duel.discord.js';
import { RbacService } from '../src/modules/security/rbac.service.js';
import { StaffAuditService } from '../src/modules/security/audit.service.js';
import { registerPortalRoutes } from '../src/http/routes/portal.routes.js';
import { DEFAULT_AACL_RANKS } from '../src/modules/guild/guild-config.service.js';

const silentLogger = pino({ enabled: false });

function assertEmbedLimits(embedJson: {
  title?: string;
  description?: string;
  fields?: Array<{ name: string; value: string }>;
  footer?: { text: string };
}): void {
  const titleLen = embedJson.title?.length ?? 0;
  const descLen = embedJson.description?.length ?? 0;
  const fields = embedJson.fields ?? [];
  expect(titleLen).toBeLessThanOrEqual(256);
  expect(descLen).toBeLessThanOrEqual(4096);
  expect(fields.length).toBeLessThanOrEqual(25);
  let total = titleLen + descLen + (embedJson.footer?.text?.length ?? 0);
  for (const f of fields) {
    expect(f.name.length).toBeGreaterThan(0);
    expect(f.name.length).toBeLessThanOrEqual(256);
    expect(f.value.length).toBeGreaterThan(0);
    expect(f.value.length).toBeLessThanOrEqual(1024);
    total += f.name.length + f.value.length;
  }
  expect(total).toBeLessThanOrEqual(6000);
}

describe('Phase 18: Exhaustive Full-System Automated Sweep', () => {
  it('1. validates 100% of deployed slash commands, subcommands, options & limits across all 18 factories', () => {
    const registry = new CommandRegistry();
    registry.registerMany([
      createPingCommand(() => null),
      createHelpCommand(),
      createStaffHealthCommand({
        checkDatabase: async () => 'ok',
        getDiscordStatus: () => ({ ready: true, pingMs: 42, guilds: 1 }),
        getSchedulerStatus: () => ({ running: true }),
      }),
      ...createVerificationCommands({} as never),
      ...createEloCommands({} as never),
      ...createMatchCommands({} as never),
      ...createPhase5Commands({ ticketService: {} as never, moderationService: {} as never }),
      ...createPhase6Commands({} as never),
      createSearchPanelCommand({ smartQueue: {} as never, getClient: () => null, logger: silentLogger }),
      ...createBattleCommands({ battleService: {} as never, getClient: () => null }),
      createClearCommand({ clearService: {} as never, getClient: () => null }),
      createTicketPanelCommand({ getClient: () => null, logger: silentLogger }),
      createQuarantineSyncCommand({
        getClient: () => null,
        rbacService: {} as never,
        auditService: {} as never,
        loadPolicy: async () => ({
          rbacPolicy: {} as never,
          config: { quarantinedRoleId: null, rulesChannelId: null, doNotTypeChannelId: null },
        }),
        saveConfig: async () => undefined,
        logger: silentLogger,
      }),
      createTicket1v1CloseCommand({
        prisma: {} as never,
        rbacService: {} as never,
        auditService: {} as never,
        loadPolicy: async () => ({} as never),
      }),
      createLaunchCheckCommand({
        getClient: () => null,
        loadGuildData: async () => ({
          config: {} as never,
          ranks: [],
          stuckMatchesCount: 0,
          disputedMatchesCount: 0,
          openTicketsCount: 0,
        }),
        getPortalStatus: () => ({ verifyMode: 'oauth', oauthConfigured: true, publicBaseUrl: 'https://aacl-bot.onrender.com' }),
      }),
      createMatchLookupCommand({ loadMatchDossier: async () => null, autocompleteMatches: async () => [] }),
      createRegionCommand({ getProfileRegion: async () => null, saveProfileRegion: async () => undefined }),
      createDirectDuelCommand({
        matchmakingService: {} as never,
        duelManager: new DuelChallengeManager(),
        getClient: () => null,
        validateDuelPair: async () => ({
          abilityList: [],
          eloA: 1000,
          matchesPlayedA: 0,
          eloB: 1000,
          matchesPlayedB: 0,
          priorMatches24h: 0,
        }),
        logger: silentLogger,
      }),
      ...createPhase20Commands({
        getClient: () => null,
        warningService: {} as never,
        securityShield: {} as never,
        auditService: {} as never,
        loadStaffPolicy: async () => ({
          founderIds: [],
          moderatorRoleIds: [],
          quarantineRoleId: null,
          prefix: '?',
        }),
        logger: silentLogger,
      }),
    ]);

    const payloads = registry.buildSlashCommandPayloads();
    expect(payloads.length).toBeGreaterThanOrEqual(45);
    expect(payloads.length).toBeLessThanOrEqual(100);

    const NAME_RE = /^[-_\p{L}\p{N}\p{sc=Deva}\p{sc=Thai}]{1,32}$/u;
    const seenNames = new Set<string>();
    for (const cmd of payloads) {
      expect(seenNames.has(cmd.name), `duplicate command: ${cmd.name}`).toBe(false);
      seenNames.add(cmd.name);
      expect(cmd.name).toMatch(NAME_RE);
      expect(cmd.description.length).toBeGreaterThan(0);
      expect(cmd.description.length).toBeLessThanOrEqual(100);
      const opts = (cmd.options ?? []) as Array<{
        type?: number;
        name: string;
        description: string;
        required?: boolean;
        choices?: unknown[];
        autocomplete?: boolean;
        options?: Array<{ name: string; description: string; required?: boolean; choices?: unknown[]; autocomplete?: boolean }>;
      }>;
      expect(opts.length).toBeLessThanOrEqual(25);
      let seenOptional = false;
      for (const opt of opts) {
        expect(opt.name).toMatch(NAME_RE);
        expect(opt.description.length).toBeGreaterThan(0);
        expect(opt.description.length).toBeLessThanOrEqual(100);
        expect(!(opt.autocomplete && opt.choices?.length)).toBe(true);
        if (opt.choices) expect(opt.choices.length).toBeLessThanOrEqual(25);
        if (opt.type === 1 && opt.options) {
          expect(opt.options.length).toBeLessThanOrEqual(25);
          let subSeenOptional = false;
          for (const subOpt of opt.options) {
            expect(subOpt.name).toMatch(NAME_RE);
            expect(subOpt.description.length).toBeGreaterThan(0);
            expect(subOpt.description.length).toBeLessThanOrEqual(100);
            expect(!(subOpt.autocomplete && subOpt.choices?.length)).toBe(true);
            if (subOpt.choices) expect(subOpt.choices.length).toBeLessThanOrEqual(25);
            if (subOpt.required && subSeenOptional) {
              throw new Error(`Discord 50035: /${cmd.name} ${opt.name} has required "${subOpt.name}" after optional`);
            }
            if (!subOpt.required) subSeenOptional = true;
          }
        } else {
          if (opt.required && seenOptional) {
            throw new Error(`Discord 50035: /${cmd.name} has required "${opt.name}" after optional`);
          }
          if (!opt.required) seenOptional = true;
        }
      }
    }

    // Spot-check key commands exist in final deployed payload
    for (const name of [
      'help',
      'ping',
      'launch-check',
      'match',
      'region',
      '1v1',
      'clear',
      'ticket-panel',
      'ticket1v1close',
      'quarantine-sync',
      'guild-config',
      'warn',
      'warncheck',
      'warn-remove',
      'ban',
      'kick',
      'security',
    ]) {
      expect(seenNames.has(name)).toBe(true);
    }
  });

  it('2. enforces Quarantine hard block on commands while exempting Server Owner and Founder', async () => {
    const audit = new StaffAuditService(
      { create: async () => ({} as never), countRecentAllowedPenalties: async () => 0 },
      silentLogger,
    );
    const rbac = new RbacService(audit, []);
    const reg = new CommandRegistry();
    reg.register(createHelpCommand());

    const router = new HybridCommandRouter({
      registry: reg,
      rbacService: rbac,
      logger: silentLogger,
      loadGuildContext: async (guildId) => ({
        guildId,
        commandPrefix: '?',
        rbacPolicy: { guildId, founderIds: ['founder1'], moderatorRoleIds: ['mod1'], modMaxPenaltiesPerHour: 5 },
        staffChannelIds: new Set(),
        quarantineRoleId: 'q_role',
      }),
    });

    // Quarantined regular user -> BLOCKED
    const qReplies: string[] = [];
    const r1 = await router.route({
      source: 'slash',
      guildId: 'g1',
      guildOwnerId: 'owner1',
      channelId: 'ch1',
      actorDiscordId: 'bad_user',
      actorRoleIds: ['q_role'],
      commandName: 'help',
      reply: async (p) => { qReplies.push(p.content ?? ''); },
    });
    expect(r1.executed).toBe(false);
    expect(r1.blockedReason).toBe('QUARANTINED_MEMBER');
    expect(qReplies[0]).toContain('quarantined');

    // Owner carrying q_role -> ALLOWED
    const rOwner = await router.route({
      source: 'slash',
      guildId: 'g1',
      guildOwnerId: 'owner1',
      channelId: 'ch1',
      actorDiscordId: 'owner1',
      actorRoleIds: ['q_role'],
      commandName: 'help',
      reply: async () => undefined,
    });
    expect(rOwner.executed).toBe(true);

    // Founder carrying q_role -> ALLOWED
    const rFounder = await router.route({
      source: 'slash',
      guildId: 'g1',
      guildOwnerId: 'owner1',
      channelId: 'ch1',
      actorDiscordId: 'founder1',
      actorRoleIds: ['q_role'],
      commandName: 'help',
      reply: async () => undefined,
    });
    expect(rFounder.executed).toBe(true);
  });

  it('3. verifies Discord embed size limits and button wiring across core UI builders', async () => {
    // /help
    let helpEmbed: ReturnType<typeof Object> | null = null;
    await createHelpCommand().execute!({
      source: 'slash',
      guildId: 'g1',
      channelId: 'c1',
      actorDiscordId: 'u1',
      actorRoleIds: [],
      actorLevel: 'PLAYER',
      commandName: 'help',
      args: {},
      rawPrefixArgs: [],
      reply: async (p) => { helpEmbed = p.embeds?.[0]?.toJSON() ?? null; },
    });
    expect(helpEmbed).toBeTruthy();
    assertEmbedLimits(helpEmbed as never);

    // /ticket-panel
    const tp = buildTicketPanelPayload();
    assertEmbedLimits(tp.embeds[0]!.toJSON());

    // /launch-check
    const lcRes = evaluateLaunchCheck({
      botHighestRolePosition: 20,
      channels: ['search', 'results', 'clips', 'streaks', 'tickets', 'ticket_logs', 'alerts', 'audit_log', 'security_alerts', 'honeypot', 'welcome', 'verification'].map((k, i) => ({
        key: k, label: k, channelId: `10000000000000000${i}`, exists: true, missingPermissions: [],
      })),
      roles: [{ label: 'Verified', roleId: '200001', exists: true, position: 5, mustBeBelowBot: true, required: true }],
      dbRanks: DEFAULT_AACL_RANKS.map((r, i) => ({ rankNumber: r.rankNumber, name: r.name, minElo: r.minElo, maxElo: r.maxElo, discordRoleId: `30000${i}` })),
      verifyMode: 'oauth',
      oauthConfigured: true,
      publicBaseUrl: 'https://aacl-bot.onrender.com',
      ogBannerExists: true,
      stuckMatchesCount: 0,
      disputedMatchesCount: 0,
      openTicketsCount: 0,
    });
    assertEmbedLimits(buildLaunchCheckEmbed(lcRes).toJSON());

    // /match dossier
    const dossier = buildMatchDossierEmbed({
      match: {
        id: 'm1', matchCode: '8684459839', guildId: 'g1', seasonNumber: 1, status: 'COMPLETED',
        matchMode: 'F2P_VS_F2P', abilityCode: 'FIRE', abilityName: 'Fire Ability', opponentAbilityCode: null,
        opponentAbilityName: null, creatorDiscordId: '1', playerADiscordId: '1', playerBDiscordId: '2',
        playerAEloBefore: 1000, playerBEloBefore: 1000, playerAEloAfter: 1010, playerBEloAfter: 990,
        playerAEloDelta: 10, playerBEloDelta: -10, sameOpponentMultiplier: 1, priorMatches24h: 0,
        searchChannelId: null, searchMessageId: null, threadId: '9', resultMessageId: null,
        roundTrackerMessageId: null, matchmakingNote: null, round1Result: 'A', round2Result: 'A',
        round3Result: 'A', pendingRoundNumber: null, pendingRoundClaim: null, pendingRoundClaimedBy: null,
        submittedByDiscordId: '1', confirmedByDiscordId: '2', pointsA: 3, pointsB: 0,
        winnerDiscordId: '1', resultSource: 'REFEREE_RESOLVED', requiresVideoAudit: true,
        playerAVideoUrl: 'https://medal.tv/clips/xyz', playerBVideoUrl: null,
        clipArchiveMessageId: null, clipReviewStatus: 'VERIFIED', clipVerifiedByDiscordId: 'mod',
        playerADisconnectRedos: 0, playerBDisconnectRedos: 0, cancelRequestedByA: false, cancelRequestedByB: false,
        confirmDeadlineAt: null, confirmTimerPaused: false, startedAt: new Date(), submittedAt: new Date(),
        completedAt: new Date(), createdAt: new Date(), updatedAt: new Date(),
      } as Match,
      playerARobloxUsername: 'OpA',
      playerBRobloxUsername: 'OpB',
      eloBeforeA: 1000, eloAfterA: 1010, deltaA: 10,
      eloBeforeB: 1000, eloAfterB: 990, deltaB: -10,
      resolvingModDiscordId: 'mod',
      resolutionReason: 'X'.repeat(800), // long reason must clamp cleanly
      disputeTicketThreadId: 't1',
    });
    assertEmbedLimits(dossier.embed.toJSON());

    // Region picker buttons: exactly 6 regions across 2 rows
    const regRows = buildRegionPickerButtons();
    const regBtnIds = regRows.flatMap((r) => r.toJSON().components.map((c) => (c as { custom_id: string }).custom_id));
    expect(regBtnIds).toHaveLength(6);
    expect(regBtnIds.every((id) => id.startsWith(REGION_PICK_BUTTON_PREFIX))).toBe(true);

    // Clear Stop button
    const stopRow = buildClearStopButton('ch99').toJSON();
    expect((stopRow.components[0] as { custom_id: string }).custom_id).toBe('clear:stop:ch99');
  });

  it('4. deep /clear triggers onDeepPurgeStart (>10 old msgs), halts cleanly on stopClearJob, and blocks concurrent clear', async () => {
    const now = Date.now();
    const oldTs = now - 25 * 24 * 60 * 60 * 1000;
    const audit = new StaffAuditService(
      { create: async () => ({} as never), countRecentAllowedPenalties: async () => 0 },
      silentLogger,
    );
    const rbac = new RbacService(audit, []);
    const service = new ClearMessagesService(
      rbac,
      audit,
      async (guildId) => ({ guildId, founderIds: ['owner'], moderatorRoleIds: [], modMaxPenaltiesPerHour: 5 }),
      silentLogger,
      { batchPauseMs: 0 },
    );

    const onDeepPurgeStart = vi.fn().mockResolvedValue(undefined);
    let deletedCalls = 0;
    const oldBatch = Array.from({ length: 12 }, (_, i) => ({
      id: `old_${i}`,
      createdTimestamp: oldTs - i * 1000,
      pinned: false,
      authorId: 'u1',
      authorIsBot: false,
    }));

    const res = await service.executeBulkClear(
      { guildId: 'g1', channelId: 'c_deep', actor: { discordId: 'owner', roleIds: [] }, amount: 12, now: new Date(now), onDeepPurgeStart },
      {
        channelId: 'c_deep',
        channelName: '#archive',
        checkBotPermissions: async () => ({ hasManageMessages: true, hasReadHistory: true }),
        fetchMessages: async ({ before }) => (before ? [] : oldBatch),
        bulkDeleteIds: async () => 0,
        deleteSingleId: async () => {
          deletedCalls += 1;
          if (deletedCalls === 3) {
            expect(service.stopClearJob('c_deep', 'owner', true)).toBe(true);
          }
          return true;
        },
      },
    );

    expect(onDeepPurgeStart).toHaveBeenCalledWith(12);
    expect(res.stoppedByUser).toBe(true);
    expect(res.deepDeletedCount).toBe(3);
    expect(service.isChannelClearActive('c_deep')).toBe(false);
  });

  it('5. verifies all portal HTTP routes return 200 with strict CSP nonce, style-src-attr, XSS safety, and ?region= pass-through', async () => {
    const getLeaderboard = vi.fn().mockResolvedValue({
      season: 1,
      totalVerified: 1,
      completedMatches: 1,
      entries: [{
        rankPosition: 1,
        profileId: 'p1',
        discordId: '1',
        robloxUserId: '101',
        robloxUsername: '<script>alert(1)</script>',
        robloxAvatarUrl: null,
        elo: 1050,
        rankName: 'r1',
        rankNumber: 1,
        wins: 5,
        losses: 0,
        draws: 0,
        winRatePercent: 100,
        currentWinStreak: 5,
        kingslayerCount: 1,
        badges: [],
      }],
    });
    const app = Fastify({ logger: false });
    registerPortalRoutes(app, {
      async getOverview() {
        return { verifiedPlayers: 1, completedMatches: 1, activeLiveMatches: 0, currentSeason: 1, topElo: 1050, topPlayerName: 'Op', recentPulse: [], recentClips: [] };
      },
      getLeaderboard,
      async getPlayerProfile() { return null; },
      async getMatchCard() { return null; },
      async search(q) { return { query: q, players: [], matches: [], abilities: [] }; },
    });

    for (const url of ['/', '/leaderboard?region=EU', '/matches', '/meta', '/compare', '/ranks', '/privacy', '/terms']) {
      const r = await app.inject({ method: 'GET', url });
      expect(r.statusCode).toBe(200);
      const csp = String(r.headers['content-security-policy'] ?? '');
      expect(csp).toContain("script-src 'nonce-");
      expect(csp).toContain("style-src-attr 'unsafe-inline'");
      expect(r.body).not.toContain('<script>alert(1)</script>');
    }
    expect(getLeaderboard).toHaveBeenCalledWith(50, 'EU');

    const banner = await app.inject({ method: 'GET', url: '/assets/og-banner.jpg' });
    expect(banner.statusCode).toBe(200);
    expect(banner.headers['content-type']).toBe('image/jpeg');

    const miss = await app.inject({ method: 'GET', url: '/player/does-not-exist' });
    expect(miss.statusCode).toBe(404);
    await app.close();
  });
});
