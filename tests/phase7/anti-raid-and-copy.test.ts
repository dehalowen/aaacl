import { describe, it, expect, beforeEach } from 'vitest';
import type {
  AntiNukeEventType,
  Prisma,
  SecurityAlertEvent,
  StaffAuditLog,
} from '@prisma/client';
import { createLogger } from '../../src/shared/logger.js';
import { AuthorizationError } from '../../src/shared/errors.js';
import {
  StaffAuditService,
  type AuditLogStore,
  type RecordAuditInput,
} from '../../src/modules/security/audit.service.js';
import { RbacService } from '../../src/modules/security/rbac.service.js';
import type { SecurityAlertStore } from '../../src/modules/security/anti-nuke.service.js';
import {
  AntiRaidService,
  HONEYPOT_TIMEOUT_MS,
  type AntiRaidDiscordActions,
  type AntiRaidGuildPolicy,
} from '../../src/modules/security/anti-raid.service.js';
import { CommandRegistry } from '../../src/bot/commands/registry.js';
import { HybridCommandRouter } from '../../src/bot/commands/router.js';
import type { CommandReplyPayload } from '../../src/bot/commands/types.js';
import { createPingCommand } from '../../src/bot/commands/builtins/ping.command.js';
import { createHelpCommand } from '../../src/bot/commands/builtins/help.command.js';
import { createStaffHealthCommand } from '../../src/bot/commands/builtins/staff-health.command.js';
import { createVerificationCommands } from '../../src/bot/commands/verification/verification.commands.js';
import { createEloCommands } from '../../src/bot/commands/elo/elo.commands.js';
import { createMatchCommands } from '../../src/bot/commands/matches/match.commands.js';
import { createPhase5Commands } from '../../src/bot/commands/moderation/moderation.commands.js';
import { createPhase6Commands } from '../../src/bot/commands/admin/admin.commands.js';
import type { RobloxVerificationService } from '../../src/modules/verification/verification.service.js';
import type { EloService } from '../../src/modules/elo/elo.service.js';
import type { MatchmakingService } from '../../src/modules/matches/matchmaking.service.js';
import type { TicketService } from '../../src/modules/tickets/ticket.service.js';
import type { ModerationService } from '../../src/modules/moderation/moderation.service.js';
import type { AdminService } from '../../src/modules/admin/admin.service.js';

class InMemorySecurityStore implements SecurityAlertStore {
  public events: SecurityAlertEvent[] = [];
  private seq = 1;

  async create(input: {
    guildId: string;
    eventType: AntiNukeEventType;
    executorDiscordId: string | null;
    targetId: string | null;
    details: string;
    countInWindow: number;
    lockdownTriggered: boolean;
  }): Promise<SecurityAlertEvent> {
    const row: SecurityAlertEvent = {
      id: `sec_${this.seq++}`,
      ...input,
      createdAt: new Date(),
    };
    this.events.push(row);
    return row;
  }
}

class InMemoryAuditStore implements AuditLogStore {
  public entries: StaffAuditLog[] = [];
  async create(entry: RecordAuditInput): Promise<StaffAuditLog> {
    const row: StaffAuditLog = {
      id: `aud_${this.entries.length + 1}`,
      guildId: entry.guildId,
      actorDiscordId: entry.actorDiscordId,
      actorRoleLevel: entry.actorRoleLevel,
      action: entry.action,
      isPenaltyAction: entry.isPenaltyAction ?? false,
      targetDiscordId: entry.targetDiscordId ?? null,
      targetEntityId: entry.targetEntityId ?? null,
      reason: entry.reason,
      allowed: entry.allowed,
      metadataJson: (entry.metadata ?? null) as Prisma.JsonValue,
      createdAt: new Date(),
    };
    this.entries.push(row);
    return row;
  }
  async countRecentAllowedPenalties(): Promise<number> {
    return 0;
  }
}

describe('Phase 7: Honeypot Trap, Join-Raid Shield, Spam Burst, CLAN_JUMPING, /lockdown & Non-AI Copy', () => {
  const basePolicy: AntiRaidGuildPolicy = {
    guildId: 'guild_1',
    founderIds: ['founder_1', 'founder_2'],
    moderatorRoleIds: ['role_mod'],
    verifiedRoleId: 'role_verified',
    quarantineRoleId: 'role_quarantine',
    honeypotChannelId: 'chan_do_not_type',
    staffSecurityAlertsChannelId: 'chan_sec_alerts',
    publicChannelIds: ['chan_search', 'chan_results', 'chan_bot_cmds'],
    minDiscordAccountAgeDays: 7,
    raidJoinThreshold: 6,
    raidJoinWindowSeconds: 15,
    lockdownActive: false,
    rbacPolicy: {
      guildId: 'guild_1',
      founderIds: ['founder_1', 'founder_2'],
      moderatorRoleIds: ['role_mod'],
      modMaxPenaltiesPerHour: 5,
    },
  };

  let secStore: InMemorySecurityStore;
  let auditStore: InMemoryAuditStore;
  let rbacService: RbacService;
  let antiRaid: AntiRaidService;

  let deletedMessages: Array<{ channelId: string; messageId: string }>;
  let quarantinedMembers: Array<{ discordId: string; roleId: string | null; timeoutMs?: number }>;
  let lockdownStates: boolean[];
  let securityAlerts: string[];
  let founderDms: Array<{ founderIds: readonly string[]; message: string }>;

  beforeEach(() => {
    secStore = new InMemorySecurityStore();
    auditStore = new InMemoryAuditStore();
    deletedMessages = [];
    quarantinedMembers = [];
    lockdownStates = [];
    securityAlerts = [];
    founderDms = [];

    const logger = createLogger({ level: 'silent' });
    const auditService = new StaffAuditService(auditStore, logger);
    rbacService = new RbacService(auditService);

    const actions: AntiRaidDiscordActions = {
      async deleteMessage(channelId, messageId) {
        deletedMessages.push({ channelId, messageId });
      },
      async quarantineMember({ discordId, quarantineRoleId, timeoutMs }) {
        quarantinedMembers.push({
          discordId,
          roleId: quarantineRoleId,
          timeoutMs,
        });
        return { roleApplied: true, timeoutApplied: Boolean(timeoutMs) };
      },
      async setPublicChannelsLockdown({ channelIds, locked }) {
        lockdownStates.push(locked);
        return channelIds.length;
      },
      async notifySecurityChannel(_g, _ch, message) {
        securityAlerts.push(message);
      },
      async dmFounders(founderIds, message) {
        founderDms.push({ founderIds, message });
      },
      async persistLockdownState(_g, locked) {
        basePolicy.lockdownActive = locked;
      },
    };

    antiRaid = new AntiRaidService(
      secStore,
      rbacService,
      auditService,
      actions,
      logger,
    );
  });

  it('triggers honeypot trap for non-staff, deletes message, quarantines with 28d timeout, alerts staff, and ignores Founders/Mods', async () => {
    // Founder & Mod typing in #do-not-type are ignored
    const founderRes = await antiRaid.handleMessage(basePolicy, {
      guildId: 'guild_1',
      channelId: 'chan_do_not_type',
      messageId: 'm_f',
      author: { discordId: 'founder_1', roleIds: [] },
      content: 'testing honeypot',
    });
    expect(founderRes.action).toBe('NONE');

    const modRes = await antiRaid.handleMessage(basePolicy, {
      guildId: 'guild_1',
      channelId: 'chan_do_not_type',
      messageId: 'm_m',
      author: { discordId: 'mod_1', roleIds: ['role_mod'] },
      content: 'mod check',
    });
    expect(modRes.action).toBe('NONE');

    // Raider/bot typing in #do-not-type -> deleted + quarantined + 28d timeout + alert
    const trapRes = await antiRaid.handleMessage(basePolicy, {
      guildId: 'guild_1',
      channelId: 'chan_do_not_type',
      messageId: 'm_raid_1',
      author: { discordId: 'raider_99', roleIds: [] },
      content: 'free nitro link',
    });
    expect(trapRes.action).toBe('HONEYPOT_TRIGGERED');
    expect(deletedMessages).toEqual([
      { channelId: 'chan_do_not_type', messageId: 'm_raid_1' },
    ]);
    expect(quarantinedMembers).toEqual([
      {
        discordId: 'raider_99',
        roleId: 'role_quarantine',
        timeoutMs: HONEYPOT_TIMEOUT_MS,
      },
    ]);
    expect(secStore.events[0]?.eventType).toBe('HONEYPOT_TRIGGERED');
    expect(securityAlerts[0]).toContain('honeypot triggered');
  });

  it('quarantines fresh <7d Discord accounts and auto-triggers Raid Lockdown on >=6 joins within 15s', async () => {
    const t0 = new Date('2026-12-07T20:00:00Z');

    // 1. Fresh account (2 days old) quarantined immediately
    const freshRes = await antiRaid.handleMemberJoin(basePolicy, {
      guildId: 'guild_1',
      discordId: 'fresh_alt_1',
      accountCreatedAt: new Date(t0.getTime() - 2 * 86_400_000),
      occurredAt: t0,
    });
    expect(freshRes.freshAccountQuarantined).toBe(true);
    expect(freshRes.raidTriggered).toBe(false);
    expect(secStore.events.some((e) => e.eventType === 'FRESH_DISCORD_ACCOUNT')).toBe(
      true,
    );

    // 2. 5 more rapid joins within 10s -> 6th join hits raidJoinThreshold (6 in 15s) -> Raid Lockdown!
    const oldAcc = new Date('2022-01-01T00:00:00Z');
    for (let i = 2; i <= 5; i += 1) {
      const r = await antiRaid.handleMemberJoin(basePolicy, {
        guildId: 'guild_1',
        discordId: `raider_${i}`,
        accountCreatedAt: oldAcc,
        occurredAt: new Date(t0.getTime() + i * 1000),
      });
      expect(r.raidTriggered).toBe(false);
    }

    const sixth = await antiRaid.handleMemberJoin(basePolicy, {
      guildId: 'guild_1',
      discordId: 'raider_6',
      accountCreatedAt: oldAcc,
      occurredAt: new Date(t0.getTime() + 6000),
    });
    expect(sixth.raidTriggered).toBe(true);
    expect(sixth.joinsInWindow).toBe(6);
    expect(sixth.quarantinedWaveUserIds).toHaveLength(6);
    expect(lockdownStates).toEqual([true]);
    expect(founderDms).toHaveLength(1);
    expect(founderDms[0]?.founderIds).toEqual(['founder_1', 'founder_2']);
    expect(secStore.events.some((e) => e.eventType === 'JOIN_RAID_BURST')).toBe(true);
  });

  it('catches duplicate spam burst (>=3 distinct non-staff users sending identical message within 10s)', async () => {
    const t0 = new Date('2026-12-07T20:05:00Z');
    const spamText = 'join discord.gg/fake-raid-server';

    const m1 = await antiRaid.handleMessage(basePolicy, {
      guildId: 'guild_1',
      channelId: 'chan_bot_cmds',
      messageId: 'sp_1',
      author: { discordId: 'spammer_1', roleIds: [] },
      content: spamText,
      occurredAt: t0,
    });
    expect(m1.action).toBe('NONE');

    const m2 = await antiRaid.handleMessage(basePolicy, {
      guildId: 'guild_1',
      channelId: 'chan_bot_cmds',
      messageId: 'sp_2',
      author: { discordId: 'spammer_2', roleIds: [] },
      content: spamText.toUpperCase(),
      occurredAt: new Date(t0.getTime() + 2000),
    });
    expect(m2.action).toBe('NONE');

    const m3 = await antiRaid.handleMessage(basePolicy, {
      guildId: 'guild_1',
      channelId: 'chan_bot_cmds',
      messageId: 'sp_3',
      author: { discordId: 'spammer_3', roleIds: [] },
      content: `  ${spamText}  `,
      occurredAt: new Date(t0.getTime() + 4000),
    });
    expect(m3.action).toBe('SPAM_BURST');
    expect(m3.quarantinedUserIds.sort()).toEqual([
      'spammer_1',
      'spammer_2',
      'spammer_3',
    ]);
    expect(deletedMessages).toHaveLength(3);
    expect(secStore.events.some((e) => e.eventType === 'SPAM_BURST')).toBe(true);
  });

  it('enforces Founder-only RBAC and sensitiveStaffOnly on /lockdown, and verifies CLAN_JUMPING + /help + aliases + non-AI copy', async () => {
    // Non-founder Moderator denied toggleLockdown
    await expect(
      antiRaid.toggleLockdown({
        policy: basePolicy,
        actor: { discordId: 'mod_1', roleIds: ['role_mod'] },
        locked: true,
        reason: 'mod trying to lock server',
      }),
    ).rejects.toThrowError(AuthorizationError);

    // Founder succeeds and writes StaffAuditLog
    const lockedRes = await antiRaid.toggleLockdown({
      policy: basePolicy,
      actor: { discordId: 'founder_1', roleIds: [] },
      locked: true,
      reason: 'active raid wave detected',
    });
    expect(lockedRes).toEqual({ locked: true, channelsUpdated: 3 });
    expect(
      auditStore.entries.some(
        (e) => e.action === 'lockdown:on' && e.allowed === true,
      ),
    ).toBe(true);

    // Build full registry to check CLAN_JUMPING choice, /lockdown sensitiveStaffOnly, /help, aliases & non-AI copy
    const registry = new CommandRegistry();
    registry.registerMany([
      createPingCommand(() => 20),
      createHelpCommand(),
      createStaffHealthCommand({
        checkDatabase: async () => 'ok',
        getDiscordStatus: () => ({ ready: true, pingMs: 20, guilds: 1 }),
        getSchedulerStatus: () => ({ running: true }),
      }),
      ...createVerificationCommands({} as RobloxVerificationService),
      ...createEloCommands({} as EloService),
      ...createMatchCommands({} as MatchmakingService),
      ...createPhase5Commands({
        ticketService: {} as TicketService,
        moderationService: {} as ModerationService,
      }),
      ...createPhase6Commands({} as AdminService, {
        service: antiRaid,
        loadPolicy: async () => basePolicy,
      }),
    ]);

    // Verify CLAN_JUMPING ticket category & /jumping-penalty command
    const ticketCmd = registry.resolve('ticket-create')!;
    const catOpt = ticketCmd.options?.find((o) => o.name === 'category');
    expect(catOpt?.choices?.some((c) => c.value === 'CLAN_JUMPING')).toBe(true);

    const jumpingCmd = registry.resolve('jumping-penalty')!;
    expect(jumpingCmd.accessLevel).toBe('MODERATOR');
    expect(jumpingCmd.sensitiveStaffOnly).toBe(true);

    // Verify /1vs1-create and ?play are retired, while active short aliases resolve cleanly
    expect(registry.resolve('1vs1-create')).toBeUndefined();
    expect(registry.resolve('play')).toBeUndefined();
    expect(registry.resolve('res')?.name).toBe('1vs1-results');
    expect(registry.resolve('score')?.name).toBe('1vs1-results');
    expect(registry.resolve('dc')?.name).toBe('match-disconnect');
    expect(registry.resolve('rank')?.name).toBe('elo');
    expect(registry.resolve('top')?.name).toBe('leaderboard');
    expect(registry.resolve('streak')?.name).toBe('streaks');
    expect(registry.resolve('report')?.name).toBe('ticket-create');
    expect(registry.resolve('rules')?.name).toBe('rules-info');
    expect(registry.resolve('help')?.name).toBe('help');

    // Verify ?lockdown blocked in public channel via sensitiveStaffOnly
    const router = new HybridCommandRouter({
      registry,
      rbacService,
      logger: createLogger({ level: 'silent' }),
      loadGuildContext: async (guildId) => ({
        guildId,
        commandPrefix: '?',
        rbacPolicy: basePolicy.rbacPolicy,
        staffChannelIds: new Set(['chan_staff_locked']),
      }),
    });

    const publicBlocked = await router.route({
      source: 'prefix',
      guildId: 'guild_1',
      channelId: 'chan_public',
      actorDiscordId: 'founder_1',
      actorRoleIds: [],
      commandName: 'lockdown',
      prefixTokens: ['on', 'raid'],
      reply: async () => undefined,
    });
    expect(publicBlocked.executed).toBe(false);
    expect(publicBlocked.blockedReason).toBe(
      'SENSITIVE_STAFF_PREFIX_PUBLIC_CHANNEL_BLOCKED',
    );

    // Verify /help runs cleanly and groups commands into 1v1, stats, help
    const helpReplies: CommandReplyPayload[] = [];
    const helpRes = await router.route({
      source: 'prefix',
      guildId: 'guild_1',
      channelId: 'chan_public',
      actorDiscordId: 'new_player',
      actorRoleIds: [],
      commandName: 'help',
      prefixTokens: [],
      reply: async (p) => {
        helpReplies.push(p);
      },
    });
    expect(helpRes.executed).toBe(true);
    const helpEmbed = helpReplies[0]?.embeds?.[0]?.toJSON();
    expect(helpEmbed?.fields?.map((f) => f.name)).toEqual([
      '1v1',
      'stats',
      'help & reports',
    ]);

    // Strict non-AI copy check across ALL registered commands & options
    const forbidden = [
      /\bcertainly\b/i,
      /\bkindly\b/i,
      /\bplease note\b/i,
      /\bsuccessfully\b/i,
      /\berror:/i,
      /—/,
    ];
    for (const cmd of registry.listAll()) {
      const texts = [
        cmd.description,
        ...(cmd.options ?? []).map((o) => o.description),
        ...(cmd.subcommands ?? []).flatMap((s) => [
          s.description,
          ...(s.options ?? []).map((o) => o.description),
        ]),
      ];
      for (const t of texts) {
        for (const rx of forbidden) {
          expect(t, `AI copy detected in "${cmd.name}": ${t}`).not.toMatch(rx);
        }
      }
    }
  });
});
