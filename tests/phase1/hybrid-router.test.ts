import { describe, it, expect, beforeEach } from 'vitest';
import type { Prisma, StaffAuditLog } from '@prisma/client';
import { createLogger } from '../../src/shared/logger.js';
import {
  StaffAuditService,
  type AuditLogStore,
  type RecordAuditInput,
} from '../../src/modules/security/audit.service.js';
import { RbacService } from '../../src/modules/security/rbac.service.js';
import { CommandRegistry } from '../../src/bot/commands/registry.js';
import { HybridCommandRouter } from '../../src/bot/commands/router.js';
import type { CommandReplyPayload } from '../../src/bot/commands/types.js';
import {
  parsePrefixOptionTokens,
  tokenizePrefixInput,
} from '../../src/bot/commands/prefix-parser.js';

class MockAuditStore implements AuditLogStore {
  public entries: StaffAuditLog[] = [];
  async create(entry: RecordAuditInput): Promise<StaffAuditLog> {
    const row: StaffAuditLog = {
      id: `a_${this.entries.length + 1}`,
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

describe('Phase 1: Unified Dual (/ + ?) Hybrid Command Router', () => {
  let registry: CommandRegistry;
  let router: HybridCommandRouter;
  let auditStore: MockAuditStore;
  const replies: CommandReplyPayload[] = [];
  const verifiedUsers = new Set<string>(['verified_player']);

  beforeEach(() => {
    replies.length = 0;
    auditStore = new MockAuditStore();
    const logger = createLogger({ level: 'silent' });
    const auditService = new StaffAuditService(auditStore, logger);
    const rbacService = new RbacService(auditService);

    registry = new CommandRegistry();
    registry.register({
      name: 'demo',
      description: 'Demo hybrid command with subcommands',
      accessLevel: 'VERIFIED_PLAYER',
      subcommands: [
        {
          name: 'submit',
          description: 'Submit demo score',
          options: [
            { name: 'match_id', description: 'Match ID', type: 'string', required: true },
            { name: 'score', description: 'Score', type: 'string', required: true },
          ],
          async execute(ctx) {
            await ctx.reply({
              content: `MATCH=${ctx.args.match_id}|SCORE=${ctx.args.score}|SRC=${ctx.source}`,
            });
          },
        },
      ],
    });

    registry.register({
      name: 'player-investigate',
      description: 'Sensitive mod investigation report',
      accessLevel: 'MODERATOR',
      sensitiveStaffOnly: true,
      options: [{ name: 'member', description: 'Target member', type: 'user', required: true }],
      async execute(ctx) {
        await ctx.reply({
          content: `PRIVATE_REPORT_FOR=${ctx.args.member}`,
          ephemeral: false,
        });
      },
    });

    router = new HybridCommandRouter({
      registry,
      rbacService,
      logger,
      loadGuildContext: async (guildId) => ({
        guildId,
        commandPrefix: '?',
        rbacPolicy: {
          guildId,
          founderIds: ['founder_1'],
          moderatorRoleIds: ['role_mod'],
          modMaxPenaltiesPerHour: 5,
        },
        staffChannelIds: new Set(['chan_staff_mod_chat']),
      }),
      isPlayerVerified: async (_guildId, discordId) => verifiedUsers.has(discordId),
    });
  });

  it('executes the exact same handler for both / slash and ? prefix subcommands', async () => {
    const slashRes = await router.route({
      source: 'slash',
      guildId: 'guild_1',
      channelId: 'chan_results',
      actorDiscordId: 'verified_player',
      actorRoleIds: [],
      commandName: 'demo',
      subcommandName: 'submit',
      slashArgs: { match_id: 'ACL-8F4K2', score: '3-0' },
      reply: async (p) => {
        replies.push(p);
      },
    });
    expect(slashRes.executed).toBe(true);

    const prefixRes = await router.route({
      source: 'prefix',
      guildId: 'guild_1',
      channelId: 'chan_results',
      actorDiscordId: 'verified_player',
      actorRoleIds: [],
      commandName: 'demo',
      prefixTokens: ['submit', 'ACL-8F4K2', '3-0'],
      reply: async (p) => {
        replies.push(p);
      },
    });
    expect(prefixRes.executed).toBe(true);

    expect(replies[0]?.content).toBe('MATCH=ACL-8F4K2|SCORE=3-0|SRC=slash');
    expect(replies[1]?.content).toBe('MATCH=ACL-8F4K2|SCORE=3-0|SRC=prefix');
  });

  it('blocks unverified players from VERIFIED_PLAYER commands', async () => {
    const res = await router.route({
      source: 'prefix',
      guildId: 'guild_1',
      channelId: 'chan_results',
      actorDiscordId: 'unverified_user',
      actorRoleIds: [],
      commandName: 'demo',
      prefixTokens: ['submit', 'ACL-8F4K2', '3-0'],
      reply: async (p) => {
        replies.push(p);
      },
    });

    expect(res.executed).toBe(false);
    expect(res.blockedReason).toBe('VERIFICATION_REQUIRED');
  });

  it('BLOCKS sensitiveStaffOnly commands via ? prefix in public channels without leaking data', async () => {
    const publicPrefix = await router.route({
      source: 'prefix',
      guildId: 'guild_1',
      channelId: 'chan_public_general',
      actorDiscordId: 'mod_1',
      actorRoleIds: ['role_mod'],
      commandName: 'player-investigate',
      prefixTokens: ['<@123456789012345678>'],
      reply: async (p) => {
        replies.push(p);
      },
    });

    expect(publicPrefix.executed).toBe(false);
    expect(publicPrefix.blockedReason).toBe(
      'SENSITIVE_STAFF_PREFIX_PUBLIC_CHANNEL_BLOCKED',
    );
    expect(replies[0]?.content).not.toContain('PRIVATE_REPORT_FOR');

    // Allowed via ? prefix inside locked staff channel
    const staffPrefix = await router.route({
      source: 'prefix',
      guildId: 'guild_1',
      channelId: 'chan_staff_mod_chat',
      actorDiscordId: 'mod_1',
      actorRoleIds: ['role_mod'],
      commandName: 'player-investigate',
      prefixTokens: ['<@123456789012345678>'],
      reply: async (p) => {
        replies.push(p);
      },
    });
    expect(staffPrefix.executed).toBe(true);
    expect(replies[1]?.content).toBe('PRIVATE_REPORT_FOR=123456789012345678');

    // Allowed via / slash in public channel AND forces ephemeral: true
    const publicSlash = await router.route({
      source: 'slash',
      guildId: 'guild_1',
      channelId: 'chan_public_general',
      actorDiscordId: 'mod_1',
      actorRoleIds: ['role_mod'],
      commandName: 'player-investigate',
      slashArgs: { member: '123456789012345678' },
      reply: async (p) => {
        replies.push(p);
      },
    });
    expect(publicSlash.executed).toBe(true);
    expect(replies[2]?.ephemeral).toBe(true);
    expect(replies[2]?.content).toBe('PRIVATE_REPORT_FOR=123456789012345678');
  });

  it('blocks unauthorized player from Moderator command and records StaffAuditLog', async () => {
    const res = await router.route({
      source: 'slash',
      guildId: 'guild_1',
      channelId: 'chan_public',
      actorDiscordId: 'regular_player',
      actorRoleIds: [],
      commandName: 'player-investigate',
      slashArgs: { member: '123456789012345678' },
      reply: async (p) => {
        replies.push(p);
      },
    });

    expect(res.executed).toBe(false);
    expect(res.blockedReason).toBe('INSUFFICIENT_STAFF_PERMISSIONS');
    expect(auditStore.entries).toHaveLength(1);
    expect(auditStore.entries[0]?.allowed).toBe(false);
  });

  it('tokenizes quotes, mentions, integers, booleans, and rest reasons accurately', () => {
    const tokens = tokenizePrefixInput('<@!123456789012345678> 120 true "Repeated mid-match leaving"');
    const parsed = parsePrefixOptionTokens(
      [
        { name: 'target', description: 'User', type: 'user', required: true },
        { name: 'minutes', description: 'Duration', type: 'integer', required: true },
        { name: 'notify', description: 'Notify', type: 'boolean', required: true },
        { name: 'reason', description: 'Reason', type: 'string', required: true, rest: true },
      ],
      tokens,
    );

    expect(parsed).toEqual({
      target: '123456789012345678',
      minutes: 120,
      notify: true,
      reason: 'Repeated mid-match leaving',
    });
  });

  it('builds valid Discord slash command JSON payloads from the registry', () => {
    const payloads = registry.buildSlashCommandPayloads();
    expect(payloads).toHaveLength(2);
    expect(payloads.map((p) => p.name).sort()).toEqual(['demo', 'player-investigate']);
  });
});
