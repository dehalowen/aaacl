import { describe, it, expect, beforeEach, vi } from 'vitest';
import { createLogger } from '../../src/shared/logger.js';
import { StaffAuditService } from '../../src/modules/security/audit.service.js';
import { RbacService } from '../../src/modules/security/rbac.service.js';
import { RobloxVerificationService } from '../../src/modules/verification/verification.service.js';
import type { RobloxOAuthClient } from '../../src/modules/verification/roblox-oidc.client.js';
import { CommandRegistry } from '../../src/bot/commands/registry.js';
import { HybridCommandRouter } from '../../src/bot/commands/router.js';
import type { CommandReplyPayload } from '../../src/bot/commands/types.js';
import {
  VERIFY_START_BUTTON_ID,
  createVerificationCommands,
} from '../../src/bot/commands/verification/verification.commands.js';
import { buildWelcomeEmbed } from '../../src/modules/verification/verification-discord.handlers.js';
import { InMemoryAuditStore, InMemoryVerificationStore } from './helpers.js';

describe('Phase 2: Verification Commands (?verify Safe Button, /roblox, sensitiveStaffOnly Override)', () => {
  let store: InMemoryVerificationStore;
  let auditStore: InMemoryAuditStore;
  let verificationService: RobloxVerificationService;
  let router: HybridCommandRouter;
  const replies: CommandReplyPayload[] = [];

  beforeEach(async () => {
    replies.length = 0;
    store = new InMemoryVerificationStore();
    auditStore = new InMemoryAuditStore();
    const logger = createLogger({ level: 'silent' });
    const auditService = new StaffAuditService(auditStore, logger);
    const rbacService = new RbacService(auditService);

    const fakeClient: RobloxOAuthClient = {
      buildAuthorizeUrl: ({ state }) =>
        `https://apis.roblox.com/oauth/v1/authorize?state=${state}`,
      exchangeCodeForTokens: vi.fn(),
      verifyIdToken: vi.fn(),
      fetchUserInfo: vi.fn(),
      revokeToken: vi.fn(),
      fetchUserProfile: vi.fn(),
    };

    verificationService = new RobloxVerificationService(
      store,
      fakeClient,
      async (guildId) => ({
        guildId,
        verifiedRoleId: 'role_verified',
        minRobloxAccountAgeDays: 30,
        blockUnderageRobloxAccounts: true,
        relinkCooldownHours: 24,
        staffSecurityAlertsChannelId: 'chan_sec',
        rbacPolicy: {
          guildId,
          founderIds: ['founder_1'],
          moderatorRoleIds: ['role_mod'],
          modMaxPenaltiesPerHour: 5,
        },
      }),
      rbacService,
      auditService,
      {
        grantVerifiedRole: async () => undefined,
        revokeVerifiedRole: async () => undefined,
      },
      logger,
      {
        publicBaseUrl: 'https://aacl.example.com',
        oauthStateSecret: 'test-secret-for-command-router-32-chars',
      },
    );

    const registry = new CommandRegistry();
    registry.registerMany(createVerificationCommands(verificationService));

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
        staffChannelIds: new Set(['chan_staff_mod']),
      }),
    });

    // Seed a verified player profile for /roblox lookup
    await store.bindRobloxAccountTx({
      guildId: 'guild_1',
      discordId: '111222333444555666',
      robloxUserId: '424242',
      robloxUsername: 'ArenaLegend',
      robloxDisplayName: 'Legend',
      robloxAccountCreatedAt: new Date('2021-06-01T00:00:00Z'),
      markUnderageBlocked: false,
      now: new Date('2026-12-07T15:00:00Z'),
    });
  });

  it('?verify NEVER leaks private OAuth URLs in public channels and responds with safe interactive button', async () => {
    const res = await router.route({
      source: 'prefix',
      guildId: 'guild_1',
      channelId: 'chan_public_chat',
      actorDiscordId: 'player_99',
      actorRoleIds: [],
      commandName: 'verify',
      prefixTokens: [],
      reply: async (p) => {
        replies.push(p);
      },
    });

    expect(res.executed).toBe(true);
    expect(store.oauthStates.size).toBe(0); // No private session created for public message!

    const reply = replies[0]!;
    const serialized = JSON.stringify({
      content: reply.content,
      embeds: reply.embeds?.map((e) => e.toJSON()),
      components: reply.components?.map((c) => c.toJSON()),
    });
    expect(serialized).not.toContain('session=');
    expect(serialized).not.toContain('/api/v1/oauth/roblox/start');
    expect(serialized).toContain(VERIFY_START_BUTTON_ID);
  });

  it('/verify slash command creates a private ephemeral OAuth Link button', async () => {
    const res = await router.route({
      source: 'slash',
      guildId: 'guild_1',
      channelId: 'chan_public_chat',
      actorDiscordId: 'player_99',
      actorRoleIds: [],
      commandName: 'verify',
      slashArgs: {},
      reply: async (p) => {
        replies.push(p);
      },
    });

    expect(res.executed).toBe(true);
    expect(store.oauthStates.size).toBe(1);
    const reply = replies[0]!;
    expect(reply.ephemeral).toBe(true);

    const componentsJson = JSON.stringify(reply.components?.map((c) => c.toJSON()));
    expect(componentsJson).toContain(
      'https://aacl.example.com/api/v1/oauth/roblox/start?session=',
    );
  });

  it('blocks ?verification-override in public channels (sensitiveStaffOnly) and allows Founder /verification-override ephemerally', async () => {
    // Public channel ? prefix -> BLOCKED by sensitiveStaffOnly
    const blockedPublic = await router.route({
      source: 'prefix',
      guildId: 'guild_1',
      channelId: 'chan_public_chat',
      actorDiscordId: 'founder_1',
      actorRoleIds: [],
      commandName: 'verification-override',
      prefixTokens: ['force_unlink', '<@111222333444555666>', 'Manual', 'cleanup', 'test'],
      reply: async (p) => {
        replies.push(p);
      },
    });

    expect(blockedPublic.executed).toBe(false);
    expect(blockedPublic.blockedReason).toBe(
      'SENSITIVE_STAFF_PREFIX_PUBLIC_CHANNEL_BLOCKED',
    );

    // Locked staff channel ? prefix -> ALLOWED for Founder
    const allowedStaff = await router.route({
      source: 'prefix',
      guildId: 'guild_1',
      channelId: 'chan_staff_mod',
      actorDiscordId: 'founder_1',
      actorRoleIds: [],
      commandName: 'verification-override',
      prefixTokens: ['force_unlink', '<@111222333444555666>', 'Manual', 'cleanup', 'test'],
      reply: async (p) => {
        replies.push(p);
      },
    });

    expect(allowedStaff.executed).toBe(true);
    const profileAfter = await store.findPlayerProfile(
      'guild_1',
      '111222333444555666',
    );
    expect(profileAfter?.isVerified).toBe(false);
    expect(profileAfter?.robloxUserId).toBeNull();
  });

  it('supports /roblox and ?roblox lookups and builds welcome embed with interactive verify button', async () => {
    const lookupRes = await router.route({
      source: 'prefix',
      guildId: 'guild_1',
      channelId: 'chan_bot_cmds',
      actorDiscordId: 'anyone',
      actorRoleIds: [],
      commandName: 'roblox',
      prefixTokens: ['<@111222333444555666>'],
      reply: async (p) => {
        replies.push(p);
      },
    });

    expect(lookupRes.executed).toBe(true);
    const embedJson = JSON.stringify(replies[0]?.embeds?.[0]?.toJSON());
    expect(embedJson).toContain('ArenaLegend');
    expect(embedJson).toContain('424242');
    expect(embedJson).toContain('https://www.roblox.com/users/424242/profile');

    const welcome = buildWelcomeEmbed({
      memberId: '999888777',
      verificationChannelId: 'chan_verify',
      rulesChannelId: 'chan_rules',
    });
    expect(JSON.stringify(welcome.components.map((c) => c.toJSON()))).toContain(
      VERIFY_START_BUTTON_ID,
    );
  });
});
