import { describe, expect, it } from 'vitest';
import pino from 'pino';
import { createHttpServer } from '../../src/http/server.js';
import {
  RobloxVerificationService,
  generateGameVerifyCode,
} from '../../src/modules/verification/verification.service.js';
import type {
  BioVerificationSessionRecord,
  VerificationStore,
} from '../../src/modules/verification/verification.store.js';
import type {
  RobloxOAuthClient,
  RobloxUserProfileDetails,
} from '../../src/modules/verification/roblox-oidc.client.js';
import {
  VERIFY_GAME_NEW_CODE_BUTTON_ID,
  buildGameVerifyReply,
} from '../../src/bot/commands/verification/verification.commands.js';
import { RbacService } from '../../src/modules/security/rbac.service.js';
import { StaffAuditService } from '../../src/modules/security/audit.service.js';
import { InMemoryVerificationStore } from './helpers.js';

const silentLogger = pino({ enabled: false });

function createTestHarness(opts?: {
  verifyGameSecret?: string;
  verifyGameUrl?: string;
  robloxUsers?: Record<string, RobloxUserProfileDetails>;
}) {
  const baseStore = new InMemoryVerificationStore();
  const gameSessions = new Map<string, BioVerificationSessionRecord>();
  const grantedRoles: Array<{ guildId: string; discordId: string; roleId: string | null }> = [];
  const revokedRoles: Array<{ guildId: string; discordId: string; roleId: string | null }> = [];

  const store: VerificationStore = {
    createOAuthState: (i) => baseStore.createOAuthState(i),
    findOAuthStateBySessionHash: (h) => baseStore.findOAuthStateBySessionHash(h),
    consumeOAuthStateByStateHash: (h, now) => baseStore.consumeOAuthStateByStateHash(h, now),
    findPlayerProfile: (g, d) => baseStore.findPlayerProfile(g, d),
    bindRobloxAccountTx: (i) => baseStore.bindRobloxAccountTx(i),
    unlinkPlayerAccount: (g, d, n, c) => baseStore.unlinkPlayerAccount(g, d, n, c),
    approveUnderageOverride: (g, d, f, r, n) => baseStore.approveUnderageOverride(g, d, f, r, n),
    clearRelinkCooldown: (g, d) => baseStore.clearRelinkCooldown(g, d),
    recordSecurityFlag: (i) => baseStore.recordSecurityFlag(i),
    upsertBioSession: async (record) => {
      gameSessions.set(`${record.guildId}:${record.discordId}`, record);
      return record;
    },
    findBioSession: async (guildId, discordId) =>
      gameSessions.get(`${guildId}:${discordId}`) ?? null,
    consumeBioSessionByCode: async (code, now) => {
      const normalized = code.trim().toUpperCase();
      for (const [key, session] of gameSessions.entries()) {
        if (session.code.toUpperCase() === normalized) {
          gameSessions.delete(key);
          if (session.expiresAt <= now) {
            return { status: 'EXPIRED' as const };
          }
          return { status: 'CONSUMED' as const, session };
        }
      }
      return { status: 'NOT_FOUND' as const };
    },
    deleteBioSession: async (guildId, discordId) => {
      gameSessions.delete(`${guildId}:${discordId}`);
    },
  };

  const usersMap: Record<string, RobloxUserProfileDetails> = opts?.robloxUsers ?? {
    '1001': {
      id: 1001,
      name: 'VeteranPlayer',
      displayName: 'VeteranPlayer',
      createdAt: new Date(Date.now() - 400 * 24 * 60 * 60 * 1000),
      isBanned: false,
    },
    '2002': {
      id: 2002,
      name: 'BrandNewAlt',
      displayName: 'BrandNewAlt',
      createdAt: new Date(Date.now() - 5 * 24 * 60 * 60 * 1000),
      isBanned: false,
    },
  };

  const mockRobloxClient: RobloxOAuthClient = {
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
    fetchUserProfile: async (robloxUserId) => {
      const found = usersMap[robloxUserId];
      if (!found) {
        throw new Error(`Unexpected robloxUserId ${robloxUserId}`);
      }
      return found;
    },
  };

  const audit = new StaffAuditService(
    {
      create: async () => ({ id: 'a1' } as never),
      countRecentAllowedPenalties: async () => 0,
    },
    silentLogger,
  );
  const rbac = new RbacService(audit);

  const verificationService = new RobloxVerificationService(
    store,
    mockRobloxClient,
    async (guildId) => ({
      guildId,
      verifiedRoleId: '1579634447362293880',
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
      grantVerifiedRole: async (guildId, discordId, roleId) => {
        grantedRoles.push({ guildId, discordId, roleId });
      },
      revokeVerifiedRole: async (guildId, discordId, roleId) => {
        revokedRoles.push({ guildId, discordId, roleId });
      },
    },
    silentLogger,
    {
      publicBaseUrl: 'https://aacl-bot.onrender.com',
      oauthStateSecret: 'a'.repeat(64),
      oauthWebEnabled: false,
      verifyGameSecret: opts?.verifyGameSecret ?? 'super-secret-game-key-1234',
      verifyGameUrl:
        opts?.verifyGameUrl ?? 'https://www.roblox.com/games/123456789/AACL-Verify',
    },
  );

  return { verificationService, baseStore, gameSessions, grantedRoles, revokedRoles };
}

describe('In-Game Verification Flow & POST /api/verify/game-confirm', () => {
  it('generates 6-char unambiguous codes and renders [New Code] + [Open Verify Game] buttons', async () => {
    for (let i = 0; i < 40; i += 1) {
      const code = generateGameVerifyCode();
      expect(code).toMatch(/^[A-HJ-NP-Z2-9]{6}$/);
      expect(code).not.toMatch(/[0O1I]/);
    }

    const { verificationService } = createTestHarness();
    const challenge = await verificationService.startGameVerification('g1', 'discord_1');
    const reply = buildGameVerifyReply(challenge);
    const buttons = reply.components[0]?.toJSON().components ?? [];

    expect(
      buttons.some(
        (b) => 'custom_id' in b && b.custom_id === VERIFY_GAME_NEW_CODE_BUTTON_ID,
      ),
    ).toBe(true);
    expect(
      buttons.some(
        (b) =>
          'url' in b &&
          b.url === 'https://www.roblox.com/games/123456789/AACL-Verify',
      ),
    ).toBe(true);
  });

  it('returns 503 when VERIFY_GAME_SECRET is empty and 401 on wrong/missing x-verify-secret', async () => {
    const unconfigured = createTestHarness({ verifyGameSecret: '' });
    const app503 = await createHttpServer({
      logger: silentLogger,
      rateLimitMax: 100,
      rateLimitWindowMs: 60_000,
      verificationService: unconfigured.verificationService,
    });

    const res503 = await app503.inject({
      method: 'POST',
      url: '/api/verify/game-confirm',
      payload: { code: 'K7M4X2', robloxUserId: 1001, robloxUsername: 'VeteranPlayer' },
    });
    expect(res503.statusCode).toBe(503);
    expect(res503.json()).toEqual({
      ok: false,
      error: 'Game verification is not configured.',
    });
    await app503.close();

    const configured = createTestHarness({ verifyGameSecret: 'correct-secret' });
    const app401 = await createHttpServer({
      logger: silentLogger,
      rateLimitMax: 100,
      rateLimitWindowMs: 60_000,
      verificationService: configured.verificationService,
    });

    const resMissing = await app401.inject({
      method: 'POST',
      url: '/api/verify/game-confirm',
      payload: { code: 'K7M4X2', robloxUserId: 1001, robloxUsername: 'VeteranPlayer' },
    });
    expect(resMissing.statusCode).toBe(401);

    const resWrong = await app401.inject({
      method: 'POST',
      url: '/api/verify/game-confirm',
      headers: { 'x-verify-secret': 'wrong-secret!!' },
      payload: { code: 'K7M4X2', robloxUserId: 1001, robloxUsername: 'VeteranPlayer' },
    });
    expect(resWrong.statusCode).toBe(401);
    expect(resWrong.json()).toEqual({ ok: false, error: 'Unauthorized.' });
    await app401.close();
  });

  it('verifies valid code atomically, blocks replay, rejects expired, under-30d, and duplicate Roblox IDs', async () => {
    const secret = 'test-game-verify-secret';
    const { verificationService, baseStore, gameSessions, grantedRoles } =
      createTestHarness({ verifyGameSecret: secret });

    const app = await createHttpServer({
      logger: silentLogger,
      rateLimitMax: 100,
      rateLimitWindowMs: 60_000,
      verificationService,
    });

    // 1. Valid verification flow (lowercase + whitespace normalized)
    const ch1 = await verificationService.startGameVerification('g1', 'discord_user_1');
    const okRes = await app.inject({
      method: 'POST',
      url: '/api/verify/game-confirm',
      headers: { 'x-verify-secret': secret },
      payload: {
        code: `  ${ch1.code.toLowerCase()}  `,
        robloxUserId: 1001,
        robloxUsername: 'VeteranPlayer',
      },
    });
    expect(okRes.statusCode).toBe(200);
    expect(okRes.json()).toEqual({
      ok: true,
      message: 'Verified! You can close Roblox and return to Discord.',
    });
    expect(grantedRoles).toHaveLength(1);
    expect(grantedRoles[0]).toEqual({
      guildId: 'g1',
      discordId: 'discord_user_1',
      roleId: '1579634447362293880',
    });
    const linked = await baseStore.findPlayerProfile('g1', 'discord_user_1');
    expect(linked?.isVerified).toBe(true);
    expect(linked?.robloxUserId).toBe('1001');

    // 2. Reused code is rejected (atomic single-use)
    const replayRes = await app.inject({
      method: 'POST',
      url: '/api/verify/game-confirm',
      headers: { 'x-verify-secret': secret },
      payload: {
        code: ch1.code,
        robloxUserId: 1001,
        robloxUsername: 'VeteranPlayer',
      },
    });
    expect(replayRes.statusCode).toBe(404);
    expect(replayRes.json().ok).toBe(false);

    // 3. Expired code is rejected with 410
    const chExp = await verificationService.startGameVerification('g1', 'discord_user_exp');
    const storedExp = gameSessions.get('g1:discord_user_exp')!;
    storedExp.expiresAt = new Date(Date.now() - 1000);

    const expRes = await app.inject({
      method: 'POST',
      url: '/api/verify/game-confirm',
      headers: { 'x-verify-secret': secret },
      payload: {
        code: chExp.code,
        robloxUserId: 1001,
        robloxUsername: 'VeteranPlayer',
      },
    });
    expect(expRes.statusCode).toBe(410);
    expect(expRes.json().ok).toBe(false);

    // 4. Under-30-day Roblox account is rejected with 403 and Verified role NOT granted
    const chAlt = await verificationService.startGameVerification('g1', 'discord_user_alt');
    const altRes = await app.inject({
      method: 'POST',
      url: '/api/verify/game-confirm',
      headers: { 'x-verify-secret': secret },
      payload: {
        code: chAlt.code,
        robloxUserId: 2002,
        robloxUsername: 'BrandNewAlt',
      },
    });
    expect(altRes.statusCode).toBe(403);
    expect(altRes.json().ok).toBe(false);
    expect(grantedRoles).toHaveLength(1); // still only user_1

    // 5. Duplicate Roblox ID (1001 already linked to discord_user_1) is rejected with 409
    const chDup = await verificationService.startGameVerification('g1', 'discord_user_2');
    const dupRes = await app.inject({
      method: 'POST',
      url: '/api/verify/game-confirm',
      headers: { 'x-verify-secret': secret },
      payload: {
        code: chDup.code,
        robloxUserId: 1001,
        robloxUsername: 'VeteranPlayer',
      },
    });
    expect(dupRes.statusCode).toBe(409);
    expect(dupRes.json().ok).toBe(false);

    await app.close();
  });
});
