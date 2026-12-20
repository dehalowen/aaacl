import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  SignJWT,
  createLocalJWKSet,
  exportJWK,
  generateKeyPair,
} from 'jose';
import type { FastifyInstance } from 'fastify';
import { createLogger } from '../../src/shared/logger.js';
import { createHttpServer } from '../../src/http/server.js';
import { StaffAuditService } from '../../src/modules/security/audit.service.js';
import { RbacService } from '../../src/modules/security/rbac.service.js';
import { HttpRobloxOAuthClient } from '../../src/modules/verification/roblox-oidc.client.js';
import { RobloxVerificationService } from '../../src/modules/verification/verification.service.js';
import { computePkceS256Challenge } from '../../src/modules/verification/pkce-crypto.js';
import { InMemoryAuditStore, InMemoryVerificationStore } from './helpers.js';

describe('Phase 2: Roblox OAuth 2.0 + OIDC RS256 JWKS + PKCE & Replay Defense', () => {
  const clientId = 'roblox-client-test-123';
  const clientSecret = 'roblox-secret-test-xyz';
  const issuer = 'https://apis.roblox.com/oauth/';
  const redirectUri = 'http://localhost:3000/api/v1/oauth/roblox/callback';

  let privateKey: Awaited<ReturnType<typeof generateKeyPair>>['privateKey'];
  let jwks: ReturnType<typeof createLocalJWKSet>;
  let store: InMemoryVerificationStore;
  let auditStore: InMemoryAuditStore;
  let server: FastifyInstance | null = null;

  let revokedTokens: string[];
  let tokenExchangeCalls: number;
  let grantedRoles: Array<{ guildId: string; discordId: string; roleId: string | null }>;
  let nextNonceToSign: string | null;
  let nextSubToSign: string;
  let nextAccountCreatedIso: string;

  async function buildTestHarness(options?: { sessionTtlMs?: number }) {
    const logger = createLogger({ level: 'silent' });
    store = new InMemoryVerificationStore();
    auditStore = new InMemoryAuditStore();
    const auditService = new StaffAuditService(auditStore, logger);
    const rbacService = new RbacService(auditService);

    const mockFetch: typeof fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();

      if (url.includes('/oauth/v1/token/revoke')) {
        const params = new URLSearchParams(String(init?.body ?? ''));
        const tok = params.get('token');
        if (tok) revokedTokens.push(tok);
        return new Response('', { status: 200 });
      }

      if (url.includes('/oauth/v1/token')) {
        tokenExchangeCalls += 1;
        const params = new URLSearchParams(String(init?.body ?? ''));
        const verifier = params.get('code_verifier') ?? '';
        expect(verifier.length).toBeGreaterThanOrEqual(43);

        const idToken = await new SignJWT({
          sub: nextSubToSign,
          nonce: nextNonceToSign ?? 'missing-nonce',
        })
          .setProtectedHeader({ alg: 'RS256', kid: 'test-key-1' })
          .setIssuedAt()
          .setIssuer(issuer)
          .setAudience(clientId)
          .setExpirationTime('5m')
          .sign(privateKey);

        return new Response(
          JSON.stringify({
            access_token: 'ephemeral_access_token_123',
            refresh_token: 'ephemeral_refresh_token_456',
            id_token: idToken,
            token_type: 'Bearer',
            expires_in: 900,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }

      if (url.includes('/oauth/v1/userinfo')) {
        return new Response(
          JSON.stringify({
            sub: nextSubToSign,
            preferred_username: 'AbilityChamp',
            nickname: 'Champ',
            profile: `https://www.roblox.com/users/${nextSubToSign}/profile`,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }

      if (url.includes('users.roblox.com/v1/users/')) {
        return new Response(
          JSON.stringify({
            id: Number(nextSubToSign),
            name: 'AbilityChamp',
            displayName: 'Champ',
            created: nextAccountCreatedIso,
            isBanned: false,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }

      throw new Error(`Unexpected fetch URL: ${url}`);
    };

    const robloxClient = new HttpRobloxOAuthClient(
      { clientId, clientSecret, redirectUri, issuer },
      logger,
      { jwks, fetchImpl: mockFetch },
    );

    const verificationService = new RobloxVerificationService(
      store,
      robloxClient,
      async (guildId) => ({
        guildId,
        verifiedRoleId: 'role_verified_1',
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
        grantVerifiedRole: async (guildId, discordId, roleId) => {
          grantedRoles.push({ guildId, discordId, roleId });
        },
        revokeVerifiedRole: vi.fn(async () => undefined),
      },
      logger,
      {
        publicBaseUrl: 'http://localhost:3000',
        oauthStateSecret: 'super-secret-oauth-encryption-key-for-tests-32bytes',
        sessionTtlMs: options?.sessionTtlMs,
      },
    );

    server = await createHttpServer({
      logger,
      rateLimitMax: 100,
      rateLimitWindowMs: 60_000,
      verificationService,
    });

    return { verificationService, server };
  }

  beforeEach(async () => {
    const pair = await generateKeyPair('RS256');
    privateKey = pair.privateKey;
    const publicJwk = await exportJWK(pair.publicKey);
    publicJwk.kid = 'test-key-1';
    publicJwk.alg = 'RS256';
    publicJwk.use = 'sig';
    jwks = createLocalJWKSet({ keys: [publicJwk] });

    revokedTokens = [];
    tokenExchangeCalls = 0;
    grantedRoles = [];
    nextNonceToSign = null;
    nextSubToSign = '987654321';
    nextAccountCreatedIso = '2022-01-15T10:00:00.000Z';
  });

  afterEach(async () => {
    if (server) {
      await server.close();
      server = null;
    }
  });

  it('completes full RS256 OIDC + PKCE S256 /start -> /callback flow, wipes verifier, and revokes tokens immediately', async () => {
    const { verificationService, server: app } = await buildTestHarness();

    const session = await verificationService.createVerificationSession(
      'guild_1',
      'discord_user_1',
    );
    expect(session.startUrl).toContain('/auth/roblox/start?state=');

    // 1. Hit /start -> 302 redirect to Roblox with PKCE S256 & openid profile
    const startRes = await app.inject({
      method: 'GET',
      url: `/api/v1/oauth/roblox/start?session=${encodeURIComponent(session.sessionToken)}`,
    });
    expect(startRes.statusCode).toBe(302);
    expect(startRes.headers['cache-control']).toBe('no-store');

    const redirectLocation = String(startRes.headers.location);
    const authorizeUrl = new URL(redirectLocation);
    expect(authorizeUrl.origin + authorizeUrl.pathname).toBe(
      'https://apis.roblox.com/oauth/v1/authorize',
    );
    expect(authorizeUrl.searchParams.get('scope')).toBe('openid profile');
    expect(authorizeUrl.searchParams.get('code_challenge_method')).toBe('S256');

    const state = authorizeUrl.searchParams.get('state')!;
    const nonce = authorizeUrl.searchParams.get('nonce')!;
    const challenge = authorizeUrl.searchParams.get('code_challenge')!;
    expect(state.length).toBeGreaterThan(20);
    expect(nonce.length).toBeGreaterThan(20);
    expect(challenge.length).toBe(43);

    // Check S256 challenge math sanity
    expect(computePkceS256Challenge('sample-verifier')).toHaveLength(43);

    nextNonceToSign = nonce;

    // 2. Hit /callback -> verifies RS256 id_token + nonce + userinfo + account age
    const csrfCookie = String(startRes.headers['set-cookie'] ?? '').split(';')[0] ?? '';
    const callbackRes = await app.inject({
      method: 'GET',
      url: `/api/v1/oauth/roblox/callback?code=auth_code_abc&state=${encodeURIComponent(state)}`,
      headers: { cookie: csrfCookie },
    });
    expect(callbackRes.statusCode).toBe(200);
    expect(callbackRes.body).toContain('VERIFIED OPERATOR');
    expect(callbackRes.body).toContain('@AbilityChamp');

    // 3. Tokens MUST be revoked immediately and NEVER stored
    expect(revokedTokens).toEqual([
      'ephemeral_access_token_123',
      'ephemeral_refresh_token_456',
    ]);

    // 4. OAuthVerificationState MUST be CONSUMED with PKCE codeVerifier wiped
    const savedState = Array.from(store.oauthStates.values())[0]!;
    expect(savedState.status).toBe('CONSUMED');
    expect(savedState.consumedAt).toBeInstanceOf(Date);
    expect(savedState.codeVerifierEncrypted).toBeNull();
    expect(savedState.statePayloadEncrypted).toBeNull();

    // 5. Verified role synced & PlayerProfile bound
    expect(grantedRoles).toEqual([
      { guildId: 'guild_1', discordId: 'discord_user_1', roleId: 'role_verified_1' },
    ]);
    const profile = await store.findPlayerProfile('guild_1', 'discord_user_1');
    expect(profile?.isVerified).toBe(true);
    expect(profile?.robloxUserId).toBe('987654321');
    expect(profile?.robloxAccountCreatedAt?.toISOString()).toBe(
      '2022-01-15T10:00:00.000Z',
    );
  });

  it('rejects invalid state (400), tampered nonce (401), and expired session (410)', async () => {
    const { verificationService, server: app } = await buildTestHarness();

    // Invalid state
    const badState = await app.inject({
      method: 'GET',
      url: '/api/v1/oauth/roblox/callback?code=xyz&state=nonexistent_state',
    });
    expect(badState.statusCode).toBe(400);

    // Tampered nonce
    const session = await verificationService.createVerificationSession(
      'guild_1',
      'discord_user_nonce',
    );
    const startRes = await app.inject({
      method: 'GET',
      url: `/api/v1/oauth/roblox/start?session=${encodeURIComponent(session.sessionToken)}`,
    });
    const authorizeUrl = new URL(String(startRes.headers.location));
    const state = authorizeUrl.searchParams.get('state')!;
    nextNonceToSign = 'tampered-evil-nonce';

    const nonceCsrf = String(startRes.headers['set-cookie'] ?? '').split(';')[0] ?? '';
    const tamperedRes = await app.inject({
      method: 'GET',
      url: `/api/v1/oauth/roblox/callback?code=xyz&state=${encodeURIComponent(state)}`,
      headers: { cookie: nonceCsrf },
    });
    expect(tamperedRes.statusCode).toBe(401);
    expect(tamperedRes.body).toContain('ROBLOX_NONCE_MISMATCH');
    // Even on failed nonce verification, access/refresh tokens were revoked!
    expect(revokedTokens).toContain('ephemeral_access_token_123');

    // Expired session
    const pastNow = new Date(Date.now() - 20 * 60_000);
    const expiredSession = await verificationService.createVerificationSession(
      'guild_1',
      'discord_user_exp',
      pastNow,
    );
    const expiredStart = await app.inject({
      method: 'GET',
      url: `/api/v1/oauth/roblox/start?session=${encodeURIComponent(expiredSession.sessionToken)}`,
    });
    expect(expiredStart.statusCode).toBe(410);
  });

  it('defeats concurrent callback replay attacks with 409 Conflict BEFORE token exchange', async () => {
    const { verificationService, server: app } = await buildTestHarness();

    const session = await verificationService.createVerificationSession(
      'guild_1',
      'discord_user_replay',
    );
    const startRes = await app.inject({
      method: 'GET',
      url: `/api/v1/oauth/roblox/start?session=${encodeURIComponent(session.sessionToken)}`,
    });
    const authorizeUrl = new URL(String(startRes.headers.location));
    const state = authorizeUrl.searchParams.get('state')!;
    nextNonceToSign = authorizeUrl.searchParams.get('nonce')!;

    const replayCsrf = String(startRes.headers['set-cookie'] ?? '').split(';')[0] ?? '';
    const [resA, resB] = await Promise.all([
      app.inject({
        method: 'GET',
        url: `/api/v1/oauth/roblox/callback?code=same_code&state=${encodeURIComponent(state)}`,
        headers: { cookie: replayCsrf },
      }),
      app.inject({
        method: 'GET',
        url: `/api/v1/oauth/roblox/callback?code=same_code&state=${encodeURIComponent(state)}`,
        headers: { cookie: replayCsrf },
      }),
    ]);

    const statuses = [resA.statusCode, resB.statusCode].sort();
    expect(statuses).toEqual([200, 409]);
    // Token exchange MUST have been called strictly ONCE!
    expect(tokenExchangeCalls).toBe(1);
  });
});
