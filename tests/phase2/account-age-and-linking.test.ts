import { describe, it, expect, beforeEach, vi } from 'vitest';
import { createLogger } from '../../src/shared/logger.js';
import {
  AuthorizationError,
  ConflictError,
  DomainError,
  ValidationError,
} from '../../src/shared/errors.js';
import { StaffAuditService } from '../../src/modules/security/audit.service.js';
import { RbacService } from '../../src/modules/security/rbac.service.js';
import { RobloxVerificationService } from '../../src/modules/verification/verification.service.js';
import type { RobloxOAuthClient } from '../../src/modules/verification/roblox-oidc.client.js';
import { sha256Hex } from '../../src/modules/verification/pkce-crypto.js';
import { InMemoryAuditStore, InMemoryVerificationStore } from './helpers.js';

describe('Phase 2: Account Age Gate, Strict 1:1 Linking, Unlink Cooldown & Founder Override', () => {
  let store: InMemoryVerificationStore;
  let auditStore: InMemoryAuditStore;
  let service: RobloxVerificationService;
  let grantedRoles: string[];
  let revokedRoles: string[];
  let securityAlerts: string[];

  let mockRobloxUserId: string;
  let mockRobloxUsername: string;
  let mockCreatedAt: Date;

  async function runSimulatedCallback(
    discordId: string,
    now = new Date('2026-12-07T15:00:00Z'),
  ) {
    const session = await service.createVerificationSession(
      'guild_1',
      discordId,
      now,
    );
    const authorizeUrl = new URL(
      await service.resolveStartRedirectUrl(session.sessionToken, now),
    );
    const state = authorizeUrl.searchParams.get('state')!;
    return service.handleOAuthCallback({ code: 'valid_code', state, now });
  }

  beforeEach(() => {
    store = new InMemoryVerificationStore();
    auditStore = new InMemoryAuditStore();
    grantedRoles = [];
    revokedRoles = [];
    securityAlerts = [];
    mockRobloxUserId = '555000111';
    mockRobloxUsername = 'VeteranPlayer';
    mockCreatedAt = new Date('2025-01-01T00:00:00Z'); // > 30 days old

    const logger = createLogger({ level: 'silent' });
    const auditService = new StaffAuditService(auditStore, logger);
    const rbacService = new RbacService(auditService);

    const fakeRobloxClient: RobloxOAuthClient = {
      buildAuthorizeUrl: ({ state, nonce }) =>
        `https://apis.roblox.com/oauth/v1/authorize?state=${encodeURIComponent(state)}&nonce=${encodeURIComponent(nonce)}`,
      exchangeCodeForTokens: async () => ({
        accessToken: 'acc_tok',
        refreshToken: 'ref_tok',
        idToken: 'id_tok',
        tokenType: 'Bearer',
      }),
      verifyIdToken: async ({ expectedNonceHash }) => ({
        sub: mockRobloxUserId,
        payload: { sub: mockRobloxUserId, nonceHashChecked: expectedNonceHash },
      }),
      fetchUserInfo: async () => ({
        robloxUserId: mockRobloxUserId,
        robloxUsername: mockRobloxUsername,
        robloxDisplayName: mockRobloxUsername,
        profileUrl: `https://www.roblox.com/users/${mockRobloxUserId}/profile`,
      }),
      revokeToken: vi.fn(async () => undefined),
      fetchUserProfile: async () => ({
        id: Number(mockRobloxUserId),
        name: mockRobloxUsername,
        displayName: mockRobloxUsername,
        createdAt: mockCreatedAt,
        isBanned: false,
      }),
    };

    service = new RobloxVerificationService(
      store,
      fakeRobloxClient,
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
        grantVerifiedRole: async (_g, discordId) => {
          grantedRoles.push(discordId);
        },
        revokeVerifiedRole: async (_g, discordId) => {
          revokedRoles.push(discordId);
        },
        notifySecurityAlert: async (_g, _ch, msg) => {
          securityAlerts.push(msg);
        },
      },
      logger,
      {
        publicBaseUrl: 'http://localhost:3000',
        oauthStateSecret: 'unit-test-secret-key-at-least-32-chars-long',
      },
    );
  });

  it('approves Roblox accounts >= 30 days old and assigns Verified role', async () => {
    const now = new Date('2026-12-07T15:00:00Z');
    mockCreatedAt = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000); // exact 30d boundary

    const res = await runSimulatedCallback('user_ok', now);
    expect(res.accountAgeDays).toBe(30);
    expect(res.underageFlagged).toBe(false);
    expect(grantedRoles).toEqual(['user_ok']);
    expect(store.securityFlags).toHaveLength(0);
  });

  it('blocks underage Roblox accounts (< 30 days), logs UNDERAGE_ROBLOX_ACCOUNT, and supports audited Founder override', async () => {
    const now = new Date('2026-12-07T15:00:00Z');
    mockRobloxUserId = '777111222';
    mockRobloxUsername = 'FreshAlt123';
    mockCreatedAt = new Date(now.getTime() - 5 * 24 * 60 * 60 * 1000); // 5 days old

    await expect(runSimulatedCallback('user_alt', now)).rejects.toMatchObject({
      code: 'UNDERAGE_ROBLOX_ACCOUNT',
      statusCode: 403,
    });

    const flaggedProfile = await store.findPlayerProfile('guild_1', 'user_alt');
    expect(flaggedProfile?.isVerified).toBe(false);
    expect(flaggedProfile?.underageFlagged).toBe(true);
    expect(flaggedProfile?.robloxAccountCreatedAt?.toISOString()).toBe(
      mockCreatedAt.toISOString(),
    );
    expect(grantedRoles).toHaveLength(0);
    expect(store.securityFlags).toHaveLength(1);
    expect(store.securityFlags[0]?.flagType).toBe('UNDERAGE_ROBLOX_ACCOUNT');
    expect(securityAlerts[0]).toContain('UNDERAGE_ROBLOX_ACCOUNT');

    // Non-Founder Moderator cannot run Founder override
    await expect(
      service.founderOverride({
        guildId: 'guild_1',
        actor: { discordId: 'mod_1', roleIds: ['role_mod'] },
        targetDiscordId: 'user_alt',
        action: 'approve_underage',
        reason: 'Trying to override as mod',
      }),
    ).rejects.toThrowError(AuthorizationError);

    // Founder approves with mandatory reason -> verified + role granted + StaffAuditLog
    const approved = await service.founderOverride({
      guildId: 'guild_1',
      actor: { discordId: 'founder_1', roleIds: [] },
      targetDiscordId: 'user_alt',
      action: 'approve_underage',
      reason: 'Verified competitive veteran migrating to new main account',
      now,
    });

    expect(approved.isVerified).toBe(true);
    expect(approved.underageFlagged).toBe(false);
    expect(approved.verificationOverriddenBy).toBe('founder_1');
    expect(grantedRoles).toEqual(['user_alt']);
    expect(
      auditStore.entries.some(
        (e) =>
          e.action === 'verification-override:approve_underage' &&
          e.allowed === true &&
          e.actorRoleLevel === 'FOUNDER',
      ),
    ).toBe(true);
  });

  it('enforces strict 1:1 Roblox ID binding and logs ROBLOX_LINK_CONFLICT on duplicate attempt', async () => {
    const now = new Date('2026-12-07T15:00:00Z');
    await runSimulatedCallback('user_first', now);

    // Different Discord account tries to bind the exact same Roblox User ID
    await expect(runSimulatedCallback('user_second', now)).rejects.toThrowError(
      ConflictError,
    );

    expect(
      store.securityFlags.some((f) => f.flagType === 'ROBLOX_LINK_CONFLICT'),
    ).toBe(true);
    expect(
      auditStore.entries.some(
        (e) => e.action === 'ROBLOX_LINK_CONFLICT' && e.allowed === false,
      ),
    ).toBe(true);
    expect(securityAlerts.some((m) => m.includes('ROBLOX_LINK_CONFLICT'))).toBe(
      true,
    );
  });

  it('enforces relink cooldown after /unlink until expiry or Founder clear_cooldown', async () => {
    const t0 = new Date('2026-12-07T15:00:00Z');
    await runSimulatedCallback('user_relink', t0);

    const unlinkRes = await service.unlinkOwnAccount('guild_1', 'user_relink', t0);
    expect(unlinkRes.cooldownHours).toBe(24);
    expect(revokedRoles).toContain('user_relink');

    // Immediately trying to re-verify within 24h is blocked
    await expect(
      service.createVerificationSession(
        'guild_1',
        'user_relink',
        new Date(t0.getTime() + 2 * 60 * 60 * 1000),
      ),
    ).rejects.toThrowError(ValidationError);

    // After 24h cooldown passes, creating a new verification session succeeds
    const afterCooldown = await service.createVerificationSession(
      'guild_1',
      'user_relink',
      new Date(t0.getTime() + 25 * 60 * 60 * 1000),
    );
    expect(afterCooldown.startUrl).toContain('/api/v1/oauth/roblox/start?session=');
    expect(sha256Hex(afterCooldown.sessionToken)).toHaveLength(64);

    // Also test DomainError type check sanity
    expect(new DomainError('TEST', 'msg')).toBeInstanceOf(Error);
  });
});
