import { describe, expect, it, afterEach, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import pino from 'pino';
import {
  DEFAULT_INSECURE_OAUTH_STATE_SECRET,
  parseEnv,
  resolveRobloxRedirectUri,
} from '../../src/config/env.js';
import { createHttpServer } from '../../src/http/server.js';
import { RobloxVerificationService } from '../../src/modules/verification/verification.service.js';
import type { RobloxOAuthClient } from '../../src/modules/verification/roblox-oidc.client.js';
import type { GameChallengeRecord } from '../../src/modules/verification/verification.store.js';
import { StaffAuditService } from '../../src/modules/security/audit.service.js';
import { RbacService } from '../../src/modules/security/rbac.service.js';
import { DomainError } from '../../src/shared/errors.js';
import { InMemoryVerificationStore } from '../phase2/helpers.js';

const silentLogger = pino({ enabled: false });

describe('Phase 2: Hardened Env, Roblox OAuth 2.0 Migration, XSS Escaping & Game-Confirm Resilience', () => {
  let server: FastifyInstance | null = null;

  afterEach(async () => {
    if (server) {
      await server.close();
      server = null;
    }
  });

  it('trims Render whitespace/newlines, resolves redirect URI fallback cleanly, degrades bad VERIFY_GAME_URL, and rejects default OAUTH_STATE_SECRET in production', () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      const env = parseEnv({
        NODE_ENV: 'production',
        PUBLIC_BASE_URL: '  https://sng-bot.onrender.com/\n',
        ROBLOX_CLIENT_ID: '  client-123\r\n',
        ROBLOX_CLIENT_SECRET: ' secret-xyz \n',
        ROBLOX_REDIRECT_URI: '   \n',
        VERIFY_MODE: '  OAUTH \n',
        VERIFY_GAME_URL: 'not-a-valid-url',
        OAUTH_STATE_SECRET: '  super-strong-random-production-secret-32chars  \n',
      });

      expect(env.PUBLIC_BASE_URL).toBe('https://sng-bot.onrender.com/');
      expect(env.ROBLOX_CLIENT_ID).toBe('client-123');
      expect(env.ROBLOX_CLIENT_SECRET).toBe('secret-xyz');
      expect(env.ROBLOX_REDIRECT_URI).toBe('');
      expect(env.VERIFY_MODE).toBe('oauth');
      expect(env.VERIFY_GAME_URL).toBe(''); // Safely degraded without crashing boot
      expect(env.OAUTH_STATE_SECRET).toBe(
        'super-strong-random-production-secret-32chars',
      );
      expect(resolveRobloxRedirectUri(env)).toBe(
        'https://sng-bot.onrender.com/auth/roblox/callback',
      );

      // Explicit ROBLOX_REDIRECT_URI wins when set
      expect(
        resolveRobloxRedirectUri({
          PUBLIC_BASE_URL: 'https://sng-bot.onrender.com',
          ROBLOX_REDIRECT_URI: 'https://custom.sng.gg/auth/roblox/callback',
        }),
      ).toBe('https://custom.sng.gg/auth/roblox/callback');

      // Production MUST reject default insecure OAUTH_STATE_SECRET
      expect(() =>
        parseEnv({
          NODE_ENV: 'production',
          PUBLIC_BASE_URL: 'https://sng-bot.onrender.com',
          OAUTH_STATE_SECRET: DEFAULT_INSECURE_OAUTH_STATE_SECRET,
        }),
      ).toThrow(/OAUTH_STATE_SECRET/);
    } finally {
      warnSpy.mockRestore();
    }
  });

  it('runs /auth/roblox/start PKCE S256 redirect, escapes HTML XSS on callback, surfaces roleSyncWarning, and blocks banned accounts', async () => {
    const store = new InMemoryVerificationStore();
    const audit = new StaffAuditService(
      {
        create: async () => ({ id: 'a1' } as never),
        countRecentAllowedPenalties: async () => 0,
      },
      silentLogger,
    );
    const rbac = new RbacService(audit, ['founder_1']);

    let nextIsBanned = false;
    let nextDisplayName = '<script>alert("xss")</script>Champ';
    let nextRoleSyncWarning: string | undefined;

    const mockClient: RobloxOAuthClient = {
      buildAuthorizeUrl: ({ state, nonce, codeVerifier }) => {
        const u = new URL('https://apis.roblox.com/oauth/v1/authorize');
        u.searchParams.set('client_id', 'cid_123');
        u.searchParams.set('redirect_uri', 'https://sng.example.com/auth/roblox/callback');
        u.searchParams.set('response_type', 'code');
        u.searchParams.set('scope', 'openid profile');
        u.searchParams.set('state', state);
        u.searchParams.set('nonce', nonce);
        u.searchParams.set('code_challenge', `s256_${codeVerifier.slice(0, 10)}`);
        u.searchParams.set('code_challenge_method', 'S256');
        return u.toString();
      },
      exchangeCodeForTokens: async () => ({
        accessToken: 'acc_1',
        idToken: 'id_1',
        tokenType: 'Bearer',
      }),
      verifyIdToken: async () => ({ sub: '555123', payload: { sub: '555123' } }),
      fetchUserInfo: async () => ({
        robloxUserId: '555123',
        robloxUsername: 'SafeUser_1',
        robloxDisplayName: nextDisplayName,
        profileUrl: 'https://www.roblox.com/users/555123/profile',
        avatarUrl: 'https://tr.rbxcdn.com/avatar/555123.png',
      }),
      revokeToken: async () => undefined,
      fetchUserProfile: async () => ({
        id: 555123,
        name: 'SafeUser_1',
        displayName: nextDisplayName,
        createdAt: new Date('2020-01-01T00:00:00Z'),
        isBanned: nextIsBanned,
      }),
    };

    const service = new RobloxVerificationService(
      store,
      mockClient,
      async (guildId) => ({
        guildId,
        verifiedRoleId: 'role_v',
        lockedRoleId: 'role_l',
        minRobloxAccountAgeDays: 30,
        blockUnderageRobloxAccounts: true,
        relinkCooldownHours: 24,
        staffSecurityAlertsChannelId: null,
        rbacPolicy: {
          guildId,
          founderIds: ['founder_1'],
          moderatorRoleIds: [],
          modMaxPenaltiesPerHour: 5,
        },
      }),
      rbac,
      audit,
      {
        grantVerifiedRole: async () =>
          nextRoleSyncWarning
            ? { verifiedRoleApplied: false, lockedRoleUpdated: false, warning: nextRoleSyncWarning }
            : { verifiedRoleApplied: true, lockedRoleUpdated: true },
        revokeVerifiedRole: async () => undefined,
      },
      silentLogger,
      {
        publicBaseUrl: 'https://sng.example.com',
        oauthStateSecret: 'test-oauth-state-secret-phase2-32-chars!',
        verifyMode: 'oauth',
        oauthConfigured: true,
      },
    );

    server = await createHttpServer({
      logger: silentLogger,
      rateLimitMax: 100,
      rateLimitWindowMs: 60_000,
      verificationService: service,
    });

    // 1. Start redirect sets PKCE S256 & nonce
    const sess = await service.createVerificationSession('g1', 'u1');
    expect(sess.startUrl).toContain('/auth/roblox/start?state=');

    const startRes = await server.inject({
      method: 'GET',
      url: `/auth/roblox/start?state=${encodeURIComponent(sess.sessionToken)}`,
    });
    expect(startRes.statusCode).toBe(302);
    const loc = new URL(startRes.headers.location as string);
    expect(loc.searchParams.get('code_challenge_method')).toBe('S256');
    expect(loc.searchParams.get('scope')).toBe('openid profile');
    expect(loc.searchParams.get('nonce')).toBeTruthy();

    // 2. Callback escapes XSS payload & persists avatarUrl
    nextRoleSyncWarning = 'Missing ManageRoles permission';
    const csrfCookie = String(startRes.headers['set-cookie'] ?? '').split(';')[0] ?? '';
    const cbRes = await server.inject({
      method: 'GET',
      url: `/auth/roblox/callback?code=auth_code_1&state=${encodeURIComponent(loc.searchParams.get('state')!)}`,
      headers: { cookie: csrfCookie },
    });
    expect(cbRes.statusCode).toBe(200);
    expect(cbRes.headers['content-type']).toContain('text/html');
    expect(cbRes.headers['x-content-type-options']).toBe('nosniff');
    expect(cbRes.body).not.toContain('<script>alert("xss")</script>');
    expect(cbRes.body).toContain('&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt;');
    expect(cbRes.body).toContain('Role Sync Pending');

    const profile = await store.findPlayerProfile('g1', 'u1');
    expect(profile?.robloxAvatarUrl).toBe('https://tr.rbxcdn.com/avatar/555123.png');

    // 3. Replaying same state is blocked with 409
    const replayRes = await server.inject({
      method: 'GET',
      url: `/auth/roblox/callback?code=auth_code_1&state=${encodeURIComponent(loc.searchParams.get('state')!)}`,
    });
    expect(replayRes.statusCode).toBe(409);

    // 4. Banned Roblox account rejected with 403
    nextIsBanned = true;
    nextDisplayName = 'BannedPlayer';
    const sess2 = await service.createVerificationSession('g1', 'u2');
    const start2 = await server.inject({
      method: 'GET',
      url: `/auth/roblox/start?state=${encodeURIComponent(sess2.sessionToken)}`,
    });
    const state2 = new URL(start2.headers.location as string).searchParams.get('state')!;
    const csrf2 = String(start2.headers['set-cookie'] ?? '').split(';')[0] ?? '';
    const bannedRes = await server.inject({
      method: 'GET',
      url: `/auth/roblox/callback?code=auth_code_2&state=${encodeURIComponent(state2)}`,
      headers: { cookie: csrf2 },
    });
    expect(bannedRes.statusCode).toBe(403);
    expect(bannedRes.body).toContain('Roblox Account Banned');
  });

  it('uses constant-time secret verification and does NOT burn game-confirm code on transient Roblox API 5xx', async () => {
    const baseStore = new InMemoryVerificationStore();
    const challenges = new Map<string, GameChallengeRecord>();
    const store = Object.assign(baseStore, {
      upsertGameChallenge: async (record: GameChallengeRecord) => {
        const saved = { ...record, id: `gc_${record.discordId}` };
        challenges.set(`${record.guildId}:${record.discordId}`, saved);
        return saved;
      },
      findGameChallenge: async (guildId: string, discordId: string) =>
        challenges.get(`${guildId}:${discordId}`) ?? null,
      findGameChallengeByCode: async (code: string, guildId?: string) => {
        for (const c of challenges.values()) {
          if (c.code === code && (!guildId || c.guildId === guildId)) {
            return c;
          }
        }
        return null;
      },
      consumeGameChallengeByCode: async (code: string, now: Date, guildId?: string) => {
        for (const [k, c] of challenges.entries()) {
          if (c.code === code && (!guildId || c.guildId === guildId)) {
            challenges.delete(k);
            if (c.expiresAt <= now) return { status: 'EXPIRED' as const };
            return { status: 'CONSUMED' as const, session: c };
          }
        }
        return { status: 'NOT_FOUND' as const };
      },
    });

    const audit = new StaffAuditService(
      {
        create: async () => ({ id: 'a1' } as never),
        countRecentAllowedPenalties: async () => 0,
      },
      silentLogger,
    );
    const rbac = new RbacService(audit, ['founder_1']);

    let failRobloxApi = true;
    const mockClient: RobloxOAuthClient = {
      buildAuthorizeUrl: () => '',
      exchangeCodeForTokens: async () => {
        throw new Error('unused');
      },
      verifyIdToken: async () => {
        throw new Error('unused');
      },
      fetchUserInfo: async () => {
        throw new Error('unused');
      },
      revokeToken: async () => undefined,
      fetchUserProfile: async (id) => {
        if (failRobloxApi) {
          throw new DomainError('ROBLOX_USERS_API_UNAVAILABLE', 'Roblox API 503', 503);
        }
        return {
          id: Number(id),
          name: 'RetryChamp',
          displayName: 'RetryChamp',
          createdAt: new Date('2020-01-01T00:00:00Z'),
          isBanned: false,
        };
      },
    };

    const service = new RobloxVerificationService(
      store,
      mockClient,
      async (guildId) => ({
        guildId,
        verifiedRoleId: 'role_v',
        minRobloxAccountAgeDays: 30,
        blockUnderageRobloxAccounts: true,
        relinkCooldownHours: 24,
        staffSecurityAlertsChannelId: null,
        rbacPolicy: {
          guildId,
          founderIds: ['founder_1'],
          moderatorRoleIds: [],
          modMaxPenaltiesPerHour: 5,
        },
      }),
      rbac,
      audit,
      {
        grantVerifiedRole: async () => ({ verifiedRoleApplied: true, lockedRoleUpdated: true }),
        revokeVerifiedRole: async () => undefined,
      },
      silentLogger,
      {
        publicBaseUrl: 'https://sng.example.com',
        oauthStateSecret: 'test-oauth-state-secret-phase2-32-chars!',
        verifyMode: 'game',
        oauthConfigured: false,
        verifyGameSecret: 'top-secret-verify-key-999',
      },
    );

    // Constant-time header checks (different lengths + wrong value + exact match)
    expect(service.verifyGameSecretHeader('short')).toBe(false);
    expect(service.verifyGameSecretHeader('top-secret-verify-key-998')).toBe(false);
    expect(service.verifyGameSecretHeader('top-secret-verify-key-999')).toBe(true);

    const ch = await service.startGameVerification('g1', 'u_retry');

    // First attempt hits transient Roblox 503 -> challenge must NOT be burned
    await expect(
      service.confirmGameVerification({
        code: ch.code,
        robloxUserId: '888999',
        robloxUsername: 'RetryChamp',
        guildId: 'g1',
      }),
    ).rejects.toThrow(/Roblox API 503/);

    expect(challenges.size).toBe(1);

    // Second attempt succeeds with the SAME code once Roblox recovers!
    failRobloxApi = false;
    const ok = await service.confirmGameVerification({
      code: ch.code,
      robloxUserId: '888999',
      robloxUsername: 'RetryChamp',
      guildId: 'g1',
    });
    expect(ok.robloxUsername).toBe('RetryChamp');
    expect(challenges.size).toBe(0);
  });
});
