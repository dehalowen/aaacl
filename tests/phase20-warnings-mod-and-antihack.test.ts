import { describe, expect, it, vi } from 'vitest';
import type { PlayerWarning, StaffSecurityLock } from '@prisma/client';
import type { Client, Message } from 'discord.js';
import pino from 'pino';
import {
  WarningService,
  type WarningStore,
} from '../src/modules/moderation/warning.service.js';
import {
  GLOBAL_LOCKDOWN_TARGET,
  SecurityShieldService,
  type SecurityLockStore,
} from '../src/modules/security/security-shield.service.js';
import {
  createPhase20Commands,
  handlePrefixModerationMessage,
  parseSnowflakeToken,
  type StaffModerationDeps,
} from '../src/modules/moderation/staff-moderation.commands.js';
import { redactSecrets } from '../src/shared/secret-redactor.js';
import { createHttpServer } from '../src/http/server.js';
import { CommandRegistry } from '../src/bot/commands/registry.js';
import { HybridCommandRouter } from '../src/bot/commands/router.js';
import { RbacService } from '../src/modules/security/rbac.service.js';
import type { StaffAuditService } from '../src/modules/security/audit.service.js';

const logger = pino({ level: 'silent' });

function createInMemoryWarningStore(): { store: WarningStore; rows: PlayerWarning[] } {
  const rows: PlayerWarning[] = [];
  let seq = 1;
  const store: WarningStore = {
    async create(data) {
      const row: PlayerWarning = {
        id: `warn_0000000${seq++}`,
        guildId: data.guildId,
        targetDiscordId: data.targetDiscordId,
        moderatorDiscordId: data.moderatorDiscordId,
        reason: data.reason,
        category: data.category,
        active: true,
        revokedByDiscordId: null,
        revokedAt: null,
        revokeReason: null,
        createdAt: new Date(),
      };
      rows.push(row);
      return row;
    },
    async listActive(guildId, targetDiscordId, limit) {
      const guildUser = rows.filter(
        (r) => r.guildId === guildId && r.targetDiscordId === targetDiscordId,
      );
      const active = guildUser.filter((r) => r.active).reverse();
      const revoked = guildUser.filter((r) => !r.active);
      return {
        items: active.slice(0, limit),
        totalActive: active.length,
        totalRevoked: revoked.length,
      };
    },
    async findById(guildId, warningId) {
      return rows.find((r) => r.guildId === guildId && r.id === warningId) ?? null;
    },
    async revoke({ id, revokedByDiscordId, revokeReason, now }) {
      const row = rows.find((r) => r.id === id);
      if (!row) throw new Error('missing');
      row.active = false;
      row.revokedByDiscordId = revokedByDiscordId;
      row.revokeReason = revokeReason;
      row.revokedAt = now;
      return row;
    },
  };
  return { store, rows };
}

function createInMemorySecurityLockStore(): {
  store: SecurityLockStore;
  rows: StaffSecurityLock[];
} {
  const rows: StaffSecurityLock[] = [];
  let seq = 1;
  const store: SecurityLockStore = {
    async createLock(data) {
      const row: StaffSecurityLock = {
        id: `lock_${seq++}`,
        guildId: data.guildId,
        targetDiscordId: data.targetDiscordId,
        reason: data.reason,
        triggeredBy: data.triggeredBy,
        active: true,
        createdAt: new Date(),
        unlockedByDiscordId: null,
        unlockedAt: null,
      };
      rows.push(row);
      return row;
    },
    async findActiveLocks(guildId) {
      return rows.filter((r) => r.guildId === guildId && r.active);
    },
    async unlockTarget({ guildId, targetDiscordId, unlockedByDiscordId, now }) {
      let count = 0;
      for (const r of rows) {
        if (r.guildId === guildId && r.targetDiscordId === targetDiscordId && r.active) {
          r.active = false;
          r.unlockedByDiscordId = unlockedByDiscordId;
          r.unlockedAt = now;
          count++;
        }
      }
      return count;
    },
  };
  return { store, rows };
}

function createAuditStub() {
  const records: Array<Record<string, unknown>> = [];
  const auditService = {
    async record(entry: Record<string, unknown>) {
      records.push(entry);
      return { id: `audit_${records.length}`, createdAt: new Date(), ...entry };
    },
  } as unknown as StaffAuditService;
  return { auditService, records };
}

describe('Phase 20: Persistent warnings, prefix/slash mod suite & anti-hack fortress', () => {
  it('parseSnowflakeToken accepts mentions and raw IDs and rejects junk', () => {
    expect(parseSnowflakeToken('<@123456789012345678>')).toBe('123456789012345678');
    expect(parseSnowflakeToken('<@!123456789012345678>')).toBe('123456789012345678');
    expect(parseSnowflakeToken('123456789012345678')).toBe('123456789012345678');
    expect(parseSnowflakeToken('@everyone')).toBeNull();
    expect(parseSnowflakeToken('1234')).toBeNull();
    expect(parseSnowflakeToken(undefined)).toBeNull();
  });

  it('WarningService persists warnings, returns #1/#2/#3+ guidance, enforces immunity & Owner-only revoke', async () => {
    const { store } = createInMemoryWarningStore();
    const { auditService, records } = createAuditStub();
    const svc = new WarningService(store, auditService);

    const w1 = await svc.issueWarning({
      guildId: 'g1',
      targetDiscordId: 'u1',
      moderatorDiscordId: 'mod1',
      moderatorHighestRolePos: 10,
      targetHighestRolePos: 5,
      reason: 'Toxicity in match chat',
      category: 'TOXICITY',
    });
    expect(w1.activeCount).toBe(1);
    expect(w1.guidance).toContain('#1');

    const w2 = await svc.issueWarning({
      guildId: 'g1',
      targetDiscordId: 'u1',
      moderatorDiscordId: 'mod1',
      moderatorHighestRolePos: 10,
      targetHighestRolePos: 5,
      reason: 'Repeated stalling',
      category: 'GAMEPLAY',
    });
    expect(w2.activeCount).toBe(2);
    expect(w2.guidance).toContain('Final Warning');

    const w3 = await svc.issueWarning({
      guildId: 'g1',
      targetDiscordId: 'u1',
      moderatorDiscordId: 'mod1',
      moderatorHighestRolePos: 10,
      targetHighestRolePos: 5,
      reason: 'Severe offense',
      category: 'SEVERE',
    });
    expect(w3.activeCount).toBe(3);
    expect(w3.guidance).toContain('Threshold Reached');

    // Immunity checks
    await expect(
      svc.issueWarning({
        guildId: 'g1',
        targetDiscordId: 'mod1',
        moderatorDiscordId: 'mod1',
        reason: 'self',
      }),
    ).rejects.toThrow(/yourself/i);

    await expect(
      svc.issueWarning({
        guildId: 'g1',
        targetDiscordId: 'bot1',
        targetIsBot: true,
        moderatorDiscordId: 'mod1',
        reason: 'bot',
      }),
    ).rejects.toThrow(/bot/i);

    await expect(
      svc.issueWarning({
        guildId: 'g1',
        targetDiscordId: 'owner1',
        targetIsOwner: true,
        moderatorDiscordId: 'mod1',
        reason: 'owner',
      }),
    ).rejects.toThrow(/Owner/i);

    await expect(
      svc.issueWarning({
        guildId: 'g1',
        targetDiscordId: 'founder1',
        targetIsFounder: true,
        moderatorDiscordId: 'mod1',
        reason: 'founder',
      }),
    ).rejects.toThrow(/Founder/i);

    await expect(
      svc.issueWarning({
        guildId: 'g1',
        targetDiscordId: 'senior1',
        targetHighestRolePos: 15,
        moderatorDiscordId: 'mod1',
        moderatorHighestRolePos: 10,
        reason: 'higher role',
      }),
    ).rejects.toThrow(/hierarchy/i);

    // Non-owner/founder cannot revoke
    await expect(
      svc.revokeWarning({
        guildId: 'g1',
        warningId: w1.warning.id,
        actorDiscordId: 'mod1',
        actorIsOwnerOrFounder: false,
        reason: 'erasing my friend',
      }),
    ).rejects.toThrow(/Owner or Founder/i);

    // Owner/Founder can revoke
    const revoked = await svc.revokeWarning({
      guildId: 'g1',
      warningId: w1.warning.id,
      actorDiscordId: 'owner1',
      actorIsOwnerOrFounder: true,
      reason: 'appealed',
    });
    expect(revoked.active).toBe(false);
    const list = await svc.getWarnings({ guildId: 'g1', targetDiscordId: 'u1' });
    expect(list.totalActive).toBe(2);
    expect(list.totalRevoked).toBe(1);
    expect(records.length).toBeGreaterThanOrEqual(4);
  });

  it('SecurityShieldService auto-freezes mod on 4th ban in 10m, exempts Owner, supports unfreeze & global lockdown', async () => {
    const { store, rows } = createInMemorySecurityLockStore();
    const onAutoFreeze = vi.fn().mockResolvedValue(undefined);
    const shield = new SecurityShieldService(store, onAutoFreeze);

    const t0 = 1_700_000_000_000;
    for (let i = 0; i < 3; i++) {
      const r = await shield.checkAndRecordStaffAction({
        guildId: 'g1',
        staffDiscordId: 'mod1',
        isGuildOwner: false,
        action: 'BAN',
        nowMs: t0 + i * 1000,
      });
      expect(r.allowed).toBe(true);
    }

    // 4th ban triggers persistent auto-freeze
    const fourth = await shield.checkAndRecordStaffAction({
      guildId: 'g1',
      staffDiscordId: 'mod1',
      isGuildOwner: false,
      action: 'BAN',
      nowMs: t0 + 4000,
    });
    expect(fourth.allowed).toBe(false);
    expect(fourth.autoFrozen).toBe(true);
    expect(onAutoFreeze).toHaveBeenCalledTimes(1);
    expect(rows.some((r) => r.targetDiscordId === 'mod1' && r.active)).toBe(true);
    expect(await shield.isStaffFrozen('g1', 'mod1')).toBe(true);

    // Owner is never auto-frozen even past threshold
    for (let i = 0; i < 10; i++) {
      const ownerRes = await shield.checkAndRecordStaffAction({
        guildId: 'g1',
        staffDiscordId: 'owner1',
        isGuildOwner: true,
        action: 'BAN',
        nowMs: t0 + i * 1000,
      });
      expect(ownerRes.allowed).toBe(true);
    }

    // Unfreeze restores mod access
    const cleared = await shield.unfreezeStaff({
      guildId: 'g1',
      targetDiscordId: 'mod1',
      actorDiscordId: 'owner1',
    });
    expect(cleared).toBe(1);
    expect(await shield.isStaffFrozen('g1', 'mod1')).toBe(false);

    // Global lockdown toggle
    await shield.setGlobalLockdown({
      guildId: 'g1',
      actorDiscordId: 'owner1',
      active: true,
      reason: 'raid incident',
    });
    expect(await shield.isGlobalLockdownActive('g1')).toBe(true);
    expect(rows.some((r) => r.targetDiscordId === GLOBAL_LOCKDOWN_TARGET && r.active)).toBe(true);

    await shield.setGlobalLockdown({
      guildId: 'g1',
      actorDiscordId: 'owner1',
      active: false,
    });
    expect(await shield.isGlobalLockdownActive('g1')).toBe(false);
  });

  it('Hardened prefix commands enforce safe mentions, quarantine, bot/webhook ignore, hackban, and rate limits', async () => {
    const { store: warnStore } = createInMemoryWarningStore();
    const { store: lockStore } = createInMemorySecurityLockStore();
    const { auditService, records } = createAuditStub();
    const warningService = new WarningService(warnStore, auditService);
    const securityShield = new SecurityShieldService(lockStore);

    const banFn = vi.fn().mockResolvedValue(undefined);
    const kickFn = vi.fn().mockResolvedValue(undefined);

    const makeRoleCache = (ids: string[]) => new Map(ids.map((id) => [id, { id }]));

    const guild = {
      id: 'g1',
      ownerId: '999999999999999999',
      members: {
        me: {
          permissions: { has: () => true },
          roles: { highest: { position: 50 } },
        },
        fetchMe: async () => ({
          permissions: { has: () => true },
          roles: { highest: { position: 50 } },
        }),
        fetch: async (id: string) => {
          if (id === '888888888888888888') return null; // Not in server (hackban target)
          if (id === '111111111111111111') {
            return {
              id,
              user: { bot: false },
              roles: { highest: { position: 5 } },
              kick: kickFn,
            };
          }
          if (id === '222222222222222222') {
            return {
              id,
              user: { bot: false },
              roles: { highest: { position: 20 } },
            };
          }
          return null;
        },
        ban: banFn,
      },
    };

    const deps: StaffModerationDeps = {
      getClient: () => null,
      warningService,
      securityShield,
      auditService,
      loadStaffPolicy: async () => ({
        founderIds: ['777777777777777777'],
        moderatorRoleIds: ['mod_role'],
        quarantineRoleId: 'q_role',
        prefix: '?',
      }),
      logger,
    };

    const makeMsg = (opts: {
      content: string;
      authorId: string;
      roleIds?: string[];
      bot?: boolean;
      webhookId?: string | null;
      system?: boolean;
    }) => {
      const replies: Array<{ content?: string; embeds?: unknown[]; allowedMentions?: unknown }> = [];
      const msg = {
        content: opts.content,
        guildId: 'g1',
        guild,
        webhookId: opts.webhookId ?? null,
        system: opts.system ?? false,
        author: { id: opts.authorId, bot: opts.bot ?? false },
        member: {
          roles: {
            cache: makeRoleCache(opts.roleIds ?? []),
            highest: { position: opts.roleIds?.includes('mod_role') ? 20 : 5 },
          },
        },
        client: { user: { id: '333333333333333333' } },
        reply: vi.fn(async (payload: { content?: string; embeds?: unknown[]; allowedMentions?: unknown }) => {
          replies.push(payload);
        }),
      } as unknown as Message;
      return { msg, replies };
    };

    // Bot, webhook, system ignored
    expect(
      await handlePrefixModerationMessage(
        makeMsg({ content: '?warn <@111111111111111111> test', authorId: '222222222222222222', bot: true }).msg,
        deps,
      ),
    ).toBe(false);
    expect(
      await handlePrefixModerationMessage(
        makeMsg({ content: '?warn <@111111111111111111> test', authorId: '222222222222222222', webhookId: 'wh1' }).msg,
        deps,
      ),
    ).toBe(false);
    expect(
      await handlePrefixModerationMessage(
        makeMsg({ content: '?warn <@111111111111111111> test', authorId: '222222222222222222', system: true }).msg,
        deps,
      ),
    ).toBe(false);

    // Quarantined user silently blocked
    const q = makeMsg({
      content: '?warncheck',
      authorId: '444444444444444444',
      roleIds: ['q_role'],
    });
    expect(await handlePrefixModerationMessage(q.msg, deps)).toBe(true);
    expect(q.replies.length).toBe(0);

    // Regular member cannot inspect others with ?warncheck
    const regOther = makeMsg({
      content: '?warncheck <@111111111111111111>',
      authorId: '555555555555555555',
    });
    await handlePrefixModerationMessage(regOther.msg, deps);
    expect(regOther.replies[0]?.content).toMatch(/own warnings/i);
    expect(regOther.replies[0]?.allowedMentions).toEqual({ parse: [], repliedUser: false });

    // Mod ?warn persists & replies with allowedMentions disabled
    const warnMsg = makeMsg({
      content: '?warn <@111111111111111111> spamming @everyone',
      authorId: '222222222222222222',
      roleIds: ['mod_role'],
    });
    await handlePrefixModerationMessage(warnMsg.msg, deps);
    expect(warnMsg.replies[0]?.content).toContain('Active: `1`');
    expect(warnMsg.replies[0]?.allowedMentions).toEqual({ parse: [], repliedUser: false });

    // Mod ?ban supports raw User ID hackban
    const banMsg = makeMsg({
      content: '?ban 888888888888888888 raid account',
      authorId: '222222222222222222',
      roleIds: ['mod_role'],
    });
    await handlePrefixModerationMessage(banMsg.msg, deps);
    expect(banFn).toHaveBeenCalledWith('888888888888888888', expect.objectContaining({ reason: expect.stringContaining('raid account') }));

    // Mod ?kick works and logs audit
    const kickMsg = makeMsg({
      content: '?kick <@111111111111111111> trolling',
      authorId: '222222222222222222',
      roleIds: ['mod_role'],
    });
    await handlePrefixModerationMessage(kickMsg.msg, deps);
    expect(kickFn).toHaveBeenCalledTimes(1);
    expect(records.some((r) => r.action === 'ban')).toBe(true);
    expect(records.some((r) => r.action === 'kick')).toBe(true);

    // Rate limit kicks in after 5 cmds / 10s
    const limiterUser = '666666666666666666';
    for (let i = 0; i < 5; i++) {
      await handlePrefixModerationMessage(makeMsg({ content: '?warncheck', authorId: limiterUser }).msg, deps);
    }
    const sixth = makeMsg({ content: '?warncheck', authorId: limiterUser });
    await handlePrefixModerationMessage(sixth.msg, deps);
    expect(sixth.replies[0]?.content).toMatch(/Rate limit/i);
  });

  it('redactSecrets masks env secrets, Postgres URLs, Bearer tokens, and Discord tokens', () => {
    process.env.DISCORD_TOKEN = 'super_secret_discord_tok_12345';
    process.env.DATABASE_URL = 'postgresql://aaluser:s3cr3tpass@db.example.com:5432/aal';
    process.env.ROBLOX_CLIENT_SECRET = 'rbx_oauth_super_secret_9876';
    try {
      const sample = [
        `tok=${process.env.DISCORD_TOKEN}`,
        `db=${process.env.DATABASE_URL}`,
        `rbx=${process.env.ROBLOX_CLIENT_SECRET}`,
        'other=postgresql://other:pw123@host:5432/db',
        'auth=Bearer eyJhbGciOiJIUzI1NiJ9.payload.sig',
        'raw=MN123456789012345678901234.AbCdEf.123456789012345678901234567890',
      ].join(' ');
      const clean = redactSecrets(sample);
      expect(clean).not.toContain('super_secret_discord_tok_12345');
      expect(clean).not.toContain('s3cr3tpass');
      expect(clean).not.toContain('rbx_oauth_super_secret_9876');
      expect(clean).not.toContain('pw123');
      expect(clean).not.toContain('eyJhbGciOiJIUzI1NiJ9');
      expect(clean).not.toContain('MN123456789012345678901234');
      expect(clean).toContain('Bearer [REDACTED]');
      expect(clean).toContain('[REDACTED_TOKEN]');
    } finally {
      delete process.env.DISCORD_TOKEN;
      delete process.env.DATABASE_URL;
      delete process.env.ROBLOX_CLIENT_SECRET;
    }
  });

  it('Fastify HTTP server emits defense-in-depth global security headers', async () => {
    const app = await createHttpServer({
      logger,
      rateLimitMax: 60,
      rateLimitWindowMs: 60_000,
    });
    try {
      const res = await app.inject({
        method: 'GET',
        url: '/health',
        headers: { 'x-forwarded-proto': 'https' },
      });
      expect(res.statusCode).toBe(200);
      expect(res.headers['x-content-type-options']).toBe('nosniff');
      expect(res.headers['x-frame-options']).toBe('DENY');
      expect(res.headers['referrer-policy']).toBe('no-referrer');
      expect(res.headers['permissions-policy']).toContain('camera=()');
      expect(res.headers['cross-origin-opener-policy']).toBe('same-origin');
      expect(res.headers['cross-origin-resource-policy']).toBe('same-origin');
      expect(res.headers['strict-transport-security']).toContain('max-age=31536000');
    } finally {
      await app.close();
    }
  });

  it('Phase 20 command payloads contain zero em-dashes and router skips externally handled prefix commands', async () => {
    const { store: warnStore } = createInMemoryWarningStore();
    const { store: lockStore } = createInMemorySecurityLockStore();
    const { auditService } = createAuditStub();
    const cmds = createPhase20Commands({
      getClient: () => ({ isReady: () => false }) as unknown as Client,
      warningService: new WarningService(warnStore, auditService),
      securityShield: new SecurityShieldService(lockStore),
      auditService,
      loadStaffPolicy: async () => ({
        founderIds: ['f1'],
        moderatorRoleIds: ['m1'],
        quarantineRoleId: null,
        prefix: '?',
      }),
      logger,
    });

    const registry = new CommandRegistry();
    registry.registerMany(cmds);
    const payloads = registry.buildSlashCommandPayloads();
    const json = JSON.stringify(payloads);
    expect(json).not.toContain('—');

    // Discord API schema guardrail for ALL Phase 20 commands (catches 50035 required-after-optional, duplicates, limits)
    const names = payloads.map((c) => c.name);
    expect(new Set(names).size).toBe(names.length);
    expect(names).toEqual(
      expect.arrayContaining(['warn', 'warncheck', 'warn-remove', 'ban', 'kick', 'security']),
    );
    expect(payloads.length).toBeLessThanOrEqual(100);

    const NAME_RE = /^[-_\p{L}\p{N}\p{sc=Deva}\p{sc=Thai}]{1,32}$/u;
    const validateOptions = (label: string, opts: readonly Record<string, unknown>[] = []) => {
      expect(opts.length, `${label} max 25 options`).toBeLessThanOrEqual(25);
      let seenOptional = false;
      for (const opt of opts) {
        const optName = String(opt.name ?? '');
        const optDesc = String(opt.description ?? '');
        expect(optName, `${label}.${optName} name`).toMatch(NAME_RE);
        expect(optDesc.length, `${label}.${optName} desc min`).toBeGreaterThanOrEqual(1);
        expect(optDesc.length, `${label}.${optName} desc max`).toBeLessThanOrEqual(100);
        if (opt.type === 1) {
          validateOptions(`${label} ${optName}`, (opt.options as readonly Record<string, unknown>[]) ?? []);
          continue;
        }
        const required = Boolean(opt.required);
        if (required && seenOptional) {
          throw new Error(`Discord 50035 violation: ${label} has required option "${optName}" after an optional option`);
        }
        if (!required) seenOptional = true;
        const hasChoices = Array.isArray(opt.choices) && opt.choices.length > 0;
        if (hasChoices) {
          expect((opt.choices as unknown[]).length).toBeLessThanOrEqual(25);
          expect(Boolean(opt.autocomplete)).toBe(false);
        }
      }
    };
    for (const cmd of payloads) {
      expect(cmd.name).toMatch(NAME_RE);
      expect(cmd.description.length).toBeGreaterThanOrEqual(1);
      expect(cmd.description.length).toBeLessThanOrEqual(100);
      validateOptions(`/${cmd.name}`, (cmd.options as unknown as readonly Record<string, unknown>[]) ?? []);
    }

    const router = new HybridCommandRouter({
      registry,
      rbacService: new RbacService(auditService, ['f1']),
      logger,
      defaultPrefix: '?',
      externallyHandledPrefixCommands: new Set(['warn', 'warncheck', 'ban', 'kick']),
      loadGuildContext: async (guildId) => ({
        guildId,
        commandPrefix: '?',
        rbacPolicy: { guildId, founderIds: ['f1'], moderatorRoleIds: ['m1'], modMaxPenaltiesPerHour: 10 },
        staffChannelIds: new Set(['staff_ch']),
      }),
      isSecurityLocked: async ({ actorDiscordId }) =>
        actorDiscordId === 'frozen_mod' ? 'Frozen!' : null,
    });

    const fakePrefixMsg = {
      content: '?warn <@111111111111111111> test',
      guildId: 'g1',
      channelId: 'ch1',
      author: { id: 'm_user', bot: false },
      member: { roles: { cache: new Map([['m1', {}]]) } },
      reply: vi.fn(),
    } as unknown as Message;
    const prefixRes = await router.handlePrefixMessage(fakePrefixMsg);
    expect(prefixRes.executed).toBe(false);
    expect(prefixRes.blockedReason).toBe('EXTERNALLY_HANDLED_PREFIX');

    // Frozen staff blocked by isSecurityLocked hook on slash route
    const lockedRes = await router.route({
      source: 'slash',
      guildId: 'g1',
      channelId: 'staff_ch',
      actorDiscordId: 'frozen_mod',
      actorRoleIds: ['m1'],
      commandName: 'warn',
      slashArgs: { player: '111111111111111111', reason: 'test' },
      reply: vi.fn(),
    });
    expect(lockedRes.executed).toBe(false);
    expect(lockedRes.blockedReason).toBe('SECURITY_LOCKED');
  });
});
