import { readFileSync } from 'node:fs';
import path from 'node:path';
import Fastify from 'fastify';
import { describe, expect, it, vi } from 'vitest';
import {
  AAL_SPACE_FRAGMENT_GLSL1,
  AAL_SPACE_FRAGMENT_GLSL3,
  buildAalSpace3DScript,
} from '../src/http/portal/aal-space-3d.js';
import { renderComparePage, renderRanksPage } from '../src/http/portal/portal.hub-pages.js';
import { registerPortalRoutes } from '../src/http/routes/portal.routes.js';
import { registerRobloxOAuthRoutes } from '../src/http/routes/roblox-oauth.routes.js';
import { resolveQuarantineRoleId } from '../src/modules/guild/guild-config.service.js';
import { buildClipArchiveEmbed } from '../src/modules/matches/match-embeds.js';
import type { Match } from '@prisma/client';

describe('Phase 14 Final 360 Audit Hardening', () => {
  it('P0.1 + P0.3 + P1.7: migration SQL updates EloRankDefinition r1..r10 thresholds, backfills quarantine role IDs, and adds csrfTokenHash', () => {
    const sqlPath = path.resolve(
      process.cwd(),
      'prisma',
      'migrations',
      '20261221020000_phase14_audit_hardening',
      'migration.sql',
    );
    const sql = readFileSync(sqlPath, 'utf8');
    expect(sql).toContain('UPDATE "EloRankDefinition"');
    expect(sql).toContain('WHEN 1 THEN 0');
    expect(sql).toContain('WHEN 10 THEN 2050');
    expect(sql).toContain('WHEN 10 THEN 2199');
    expect(sql).not.toContain('"discordRoleId" =');
    expect(sql).toContain('COALESCE("quarantinedRoleId", "quarantineRoleId")');
    expect(sql).toContain('ADD COLUMN IF NOT EXISTS "csrfTokenHash" TEXT');
  });

  it('P0.3: resolveQuarantineRoleId unifies quarantinedRoleId and legacy quarantineRoleId', () => {
    expect(resolveQuarantineRoleId(null)).toBeNull();
    expect(resolveQuarantineRoleId({ quarantineRoleId: 'q-legacy', quarantinedRoleId: null })).toBe('q-legacy');
    expect(resolveQuarantineRoleId({ quarantineRoleId: 'q-legacy', quarantinedRoleId: 'q-new' })).toBe('q-new');
    expect(resolveQuarantineRoleId({ quarantineRoleId: '  ', quarantinedRoleId: 'q-new' })).toBe('q-new');
  });

  it('P0.4 + P0.5: aal-space-3d uses disposeWebGL + replaceCanvas and eliminates negative pow(x,2.0) / unguarded normalize', () => {
    const script = buildAalSpace3DScript();
    expect(script).toContain('function disposeWebGL()');
    expect(script).toContain('WEBGL_lose_context');
    expect(script).toContain('function replaceCanvas()');
    expect(script).toContain('disposeWebGL();');
    expect(script).toContain('replaceCanvas();');

    for (const frag of [AAL_SPACE_FRAGMENT_GLSL3, AAL_SPACE_FRAGMENT_GLSL1]) {
      expect(frag).not.toMatch(/pow\([^,]+,\s*2\.0\)/);
      expect(frag).toContain('hLen > 1e-4 ? horiz / hLen');
      expect(frag).toContain('pLen > 1e-4 ? pDiff / pLen');
      expect(frag).toContain('pow(max(doppler, 0.0), 1.65)');
    }
  });

  it('P0.2: buildClipArchiveEmbed supports PENDING_MOD_APPROVAL held-ELO status and real player labels', () => {
    const match = {
      matchCode: '1234567890',
      abilityName: 'Fire Ability',
      opponentAbilityName: null,
      matchMode: 'F2P_VS_F2P',
      playerADiscordId: '1111',
      playerBDiscordId: '2222',
      pointsA: 3,
      pointsB: 0,
      playerAVideoUrl: 'https://medal.tv/clips/abc',
      playerBVideoUrl: null,
    } as unknown as Match;

    const embed = buildClipArchiveEmbed({
      match,
      playerALabel: '<@1111> (@Alpha)',
      playerBLabel: '<@2222> (@Beta)',
      reviewStatus: 'PENDING_MOD_APPROVAL',
    });
    const json = embed.toJSON();
    expect(JSON.stringify(json)).toContain('Pending Mod Approval (ELO Held until Verified)');
    expect(JSON.stringify(json)).toContain('@Alpha');
    expect(JSON.stringify(json)).toContain('@Beta');
  });

  it('P1.5: /compare and /ranks safely parse 0 ELO, include priorMatches24h decay, and show real MAX player count', () => {
    const cmp = renderComparePage({
      season: 1,
      options: [],
      playerA: null,
      playerB: null,
      headToHead: { matches: 0, winsA: 0, winsB: 0, draws: 0 },
      stakesPreview: null,
    });
    expect(cmp.html).toContain('sim-prior');
    expect(cmp.html).toContain('function parseElo(');
    expect(cmp.html).toContain('K=20');
    expect(cmp.html).not.toContain('Placement K=48');

    const ranks = renderRanksPage({
      season: 1,
      totalVerified: 10,
      maxPlayerCount: 3,
      maxSharePercent: 30,
      tiers: [],
    });
    expect(ranks.html).toContain('3 operators');
    expect(ranks.html).toContain('30% of ladder');
    expect(ranks.html).not.toContain('∞ Infinite');
    expect(ranks.html).toContain('rc-prior');
    expect(ranks.html).toContain('function parseElo(');
  });

  it('P1.6: portal routes return 503 with Cache-Control: no-store on DB failure (never cache empty 200)', async () => {
    const app = Fastify({ logger: false });
    registerPortalRoutes(app, {
      async getOverview() {
        throw new Error('DB connection lost');
      },
      async getLeaderboard() {
        throw new Error('DB connection lost');
      },
      async getPlayerProfile() {
        return null;
      },
      async getMatchCard() {
        return null;
      },
      async search() {
        throw new Error('DB connection lost');
      },
    });

    const homeRes = await app.inject({ method: 'GET', url: '/' });
    expect(homeRes.statusCode).toBe(503);
    expect(homeRes.headers['cache-control']).toBe('no-store');

    const searchRes = await app.inject({ method: 'GET', url: '/api/portal/search?q=test' });
    expect(searchRes.statusCode).toBe(503);
    expect(searchRes.headers['cache-control']).toBe('no-store');
    await app.close();
  });

  it('P1.7: OAuth start sets HttpOnly SameSite=Lax CSRF cookie and callback rejects mismatched browser cookie with 403', async () => {
    const app = Fastify({ logger: false });
    const mockVerify = {
      isGameVerifyConfigured: () => false,
      verifyGameSecretHeader: () => false,
      resolveStartRedirectUrl: vi.fn().mockResolvedValue(
        'https://apis.roblox.com/oauth/v1/authorize?state=test-state-123',
      ),
      handleOAuthCallback: vi.fn(),
      confirmGameVerification: vi.fn(),
    };
    registerRobloxOAuthRoutes(app, mockVerify as never);

    const startRes = await app.inject({
      method: 'GET',
      url: '/auth/roblox/start?state=init-token',
    });
    expect(startRes.statusCode).toBe(302);
    const setCookie = String(startRes.headers['set-cookie'] ?? '');
    expect(setCookie).toContain('aal_oauth_csrf=');
    expect(setCookie).toContain('HttpOnly');
    expect(setCookie).toContain('SameSite=Lax');

    // Callback without matching cookie must be blocked with 403
    const badCb = await app.inject({
      method: 'GET',
      url: '/auth/roblox/callback?code=abc&state=test-state-123',
      headers: { cookie: 'aal_oauth_csrf=wrong-cookie' },
    });
    expect(badCb.statusCode).toBe(403);
    expect(badCb.body).toContain('OAUTH_CSRF_MISMATCH');
    expect(mockVerify.handleOAuthCallback).not.toHaveBeenCalled();
    await app.close();
  });
});
