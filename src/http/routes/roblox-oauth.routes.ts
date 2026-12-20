import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';

const OAUTH_CSRF_COOKIE = 'aal_oauth_csrf';
const OAUTH_CSRF_TTL_MS = 10 * 60 * 1000;
const OAUTH_CSRF_MAX_ENTRIES = 1000;

function hashCsrfToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

function parseCookieValue(cookieHeader: string | undefined, name: string): string | null {
  if (!cookieHeader) return null;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const k = part.slice(0, idx).trim();
    if (k === name) return decodeURIComponent(part.slice(idx + 1).trim());
  }
  return null;
}
import { DomainError } from '../../shared/errors.js';
import type {
  RobloxVerificationService,
  VerificationCompletedResult,
} from '../../modules/verification/verification.service.js';

export function escapeHtml(input: string): string {
  return input
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export interface OAuthCallbackHtmlRenderer {
  renderSuccess(result: VerificationCompletedResult): { html: string; csp?: string };
  renderError(params: {
    statusCode: number;
    code: string;
    heading: string;
    message: string;
  }): { html: string; csp?: string };
}

function defaultRenderStatusHtml(params: {
  title: string;
  heading: string;
  body: string;
  accentColor: string;
  details?: ReadonlyArray<{ label: string; value: string }>;
}): string {
  const detailsHtml = params.details
    ? `<dl style="margin:20px 0;text-align:left;background:#111827;padding:16px;border-radius:10px;border:1px solid #1f2937;">${params.details
        .map(
          (d) =>
            `<div style="display:flex;justify-content:space-between;gap:12px;padding:6px 0;border-bottom:1px solid #1f2937;"><dt style="color:#9ca3af;font-weight:600;">${escapeHtml(d.label)}</dt><dd style="margin:0;color:#f9fafb;font-weight:500;">${escapeHtml(d.value)}</dd></div>`,
        )
        .join('')}</dl>`
    : '';

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>${escapeHtml(params.title)} — Ability Arena League (AAL)</title>
</head>
<body style="margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#05050A;color:#f9fafb;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;padding:24px;">
  <main style="max-width:520px;width:100%;background:#0D0819;border:1px solid #2e1065;border-top:4px solid ${escapeHtml(params.accentColor)};border-radius:14px;padding:28px;text-align:center;box-shadow:0 20px 45px rgba(0,0,0,0.55);">
    <p style="margin:0 0 8px;font-size:12px;letter-spacing:0.12em;text-transform:uppercase;color:#c084fc;">Ability Arena League (AAL) • Competitive League</p>
    <h1 style="margin:0 0 12px;font-size:24px;">${escapeHtml(params.heading)}</h1>
    <p style="margin:0;color:#cbd5e1;line-height:1.6;">${escapeHtml(params.body)}</p>
    ${detailsHtml}
    <p style="margin:20px 0 0;font-size:13px;color:#94a3b8;">You can safely close this browser tab and return to Discord.</p>
  </main>
</body>
</html>`;
}

const defaultRenderer: OAuthCallbackHtmlRenderer = {
  renderSuccess(result) {
    const hasWarning = Boolean(result.roleSyncWarning);
    return {
      html: defaultRenderStatusHtml({
        title: hasWarning ? 'Account Linked — Role Sync Pending' : 'Verification Complete',
        heading: hasWarning
          ? 'Account Linked (Role Sync Pending)'
          : 'Roblox Account Verified!',
        body: hasWarning
          ? `Your Discord and Roblox accounts are linked, but automatic Discord role assignment hit a snag: ${result.roleSyncWarning}`
          : 'Your Discord and Roblox accounts are now linked 1:1 for Ability Arena League (AAL) competitive 1v1 matchmaking. Your Verified role has been synced.',
        accentColor: hasWarning ? '#f59e0b' : '#22c55e',
        details: [
          { label: 'Roblox Username', value: `@${result.robloxUsername}` },
          { label: 'Display Name', value: result.robloxDisplayName },
          { label: 'Roblox User ID', value: result.robloxUserId },
          { label: 'Account Age', value: `${result.accountAgeDays} day(s)` },
        ],
      }),
    };
  },
  renderError({ code, heading, message }) {
    return {
      html: defaultRenderStatusHtml({
        title: heading,
        heading,
        body: message,
        accentColor: code === 'OAUTH_DENIED' ? '#f59e0b' : '#ef4444',
        details: [{ label: 'Error Code', value: code }],
      }),
    };
  },
};

function setOAuthSecurityHeaders(reply: FastifyReply, csp?: string): void {
  reply.header('Cache-Control', 'no-store');
  reply.header('Referrer-Policy', 'no-referrer');
  reply.header('X-Content-Type-Options', 'nosniff');
  reply.header('X-Frame-Options', 'DENY');
  if (csp) {
    reply.header('Content-Security-Policy', csp);
  }
}

export function registerRobloxOAuthRoutes(
  app: FastifyInstance,
  verificationService: RobloxVerificationService,
  renderer: OAuthCallbackHtmlRenderer = defaultRenderer,
): void {
  const oauthRateLimitConfig = {
    rateLimit: {
      max: 15,
      timeWindow: 60_000,
    },
  };

  const gameConfirmRateLimitConfig = {
    rateLimit: {
      max: 30,
      timeWindow: 60_000,
    },
  };

  // Backup In-Game Verification confirmation endpoint called by Roblox verification place server
  app.post<{
    Body?: {
      code?: unknown;
      robloxUserId?: unknown;
      robloxUsername?: unknown;
      guildId?: unknown;
      accountAgeDays?: unknown;
    };
  }>(
    '/api/verify/game-confirm',
    { config: gameConfirmRateLimitConfig },
    async (request, reply) => {
      reply.header('Cache-Control', 'no-store');
      reply.header('X-Content-Type-Options', 'nosniff');

      if (!verificationService.isGameVerifyConfigured()) {
        return reply.status(503).send({
          ok: false,
          error: 'Game verification is not configured.',
        });
      }

      const rawHeader = request.headers['x-verify-secret'];
      const providedSecret = Array.isArray(rawHeader) ? rawHeader[0] : rawHeader;
      if (!verificationService.verifyGameSecretHeader(providedSecret)) {
        return reply.status(401).send({
          ok: false,
          error: 'Unauthorized.',
        });
      }

      const body = request.body ?? {};
      const code = typeof body.code === 'string' ? body.code : '';
      const robloxUserId =
        typeof body.robloxUserId === 'number' || typeof body.robloxUserId === 'string'
          ? body.robloxUserId
          : '';
      const robloxUsername =
        typeof body.robloxUsername === 'string' ? body.robloxUsername : '';
      const guildId =
        typeof body.guildId === 'string' && body.guildId.trim().length > 0
          ? body.guildId.trim()
          : undefined;

      if (!code.trim() || !String(robloxUserId).trim() || !robloxUsername.trim()) {
        return reply.status(400).send({
          ok: false,
          error: 'Missing required fields: code, robloxUserId, robloxUsername.',
        });
      }

      try {
        const result = await verificationService.confirmGameVerification({
          code,
          robloxUserId,
          robloxUsername,
          guildId,
        });

        return reply.status(200).send({
          ok: true,
          message: result.roleSyncWarning
            ? `Linked! However: ${result.roleSyncWarning}`
            : 'Verified! You can close Roblox and return to Discord.',
          ...(result.roleSyncWarning ? { warning: result.roleSyncWarning } : {}),
        });
      } catch (err) {
        const statusCode = err instanceof DomainError ? err.statusCode : 500;
        const errorMessage =
          err instanceof DomainError
            ? err.message
            : 'Unable to complete verification right now.';
        return reply.status(statusCode).send({
          ok: false,
          error: errorMessage,
        });
      }
    },
  );

  // Bounded TTL map binding Roblox OAuth authorize redirects to the initiating browser cookie (P1.7)
  const csrfByStateHash = new Map<string, { cookieHash: string; expiresAt: number }>();
  const pruneCsrfMap = (nowMs: number) => {
    if (csrfByStateHash.size <= OAUTH_CSRF_MAX_ENTRIES) return;
    for (const [k, v] of csrfByStateHash.entries()) {
      if (v.expiresAt <= nowMs || csrfByStateHash.size > OAUTH_CSRF_MAX_ENTRIES) {
        csrfByStateHash.delete(k);
      }
    }
  };

  const handleOAuthStart = async (
    request: FastifyRequest<{ Querystring: { state?: string; session?: string } }>,
    reply: FastifyReply,
  ) => {
    setOAuthSecurityHeaders(reply);

    const token = request.query.state ?? request.query.session ?? '';
    try {
      const authorizeUrl = await verificationService.resolveStartRedirectUrl(token);
      const csrfToken = randomBytes(24).toString('base64url');
      const cookieHash = hashCsrfToken(csrfToken);
      const nowMs = Date.now();
      pruneCsrfMap(nowMs);
      try {
        const parsed = new URL(authorizeUrl);
        const oauthState = parsed.searchParams.get('state');
        if (oauthState) {
          csrfByStateHash.set(hashCsrfToken(oauthState), {
            cookieHash,
            expiresAt: nowMs + OAUTH_CSRF_TTL_MS,
          });
        }
      } catch {
        // ignore URL parse edge cases
      }
      const isHttps =
        request.protocol === 'https' ||
        String(request.headers['x-forwarded-proto'] ?? '').includes('https') ||
        (process.env.PUBLIC_BASE_URL ?? '').startsWith('https://');
      reply.header(
        'Set-Cookie',
        `${OAUTH_CSRF_COOKIE}=${csrfToken}; HttpOnly; SameSite=Lax; Path=/auth/roblox; Max-Age=600${isHttps ? '; Secure' : ''}`,
      );
      return reply.redirect(authorizeUrl, 302);
    } catch (err) {
      const statusCode = err instanceof DomainError ? err.statusCode : 500;
      const code = err instanceof DomainError ? err.code : 'OAUTH_START_ERROR';
      const message =
        err instanceof DomainError
          ? err.message
          : 'Unable to start Roblox verification. Please run /verify again.';
      const rendered = renderer.renderError({
        statusCode,
        code,
        heading: 'Verification Link Unavailable',
        message,
      });
      setOAuthSecurityHeaders(reply, rendered.csp);
      return reply
        .status(statusCode)
        .type('text/html; charset=utf-8')
        .send(rendered.html);
    }
  };

  const handleOAuthCallback = async (
    request: FastifyRequest<{
      Querystring: {
        code?: string;
        state?: string;
        error?: string;
        error_description?: string;
      };
    }>,
    reply: FastifyReply,
  ) => {
    setOAuthSecurityHeaders(reply);

    if (request.query.error) {
      const desc =
        request.query.error_description ??
        'Roblox authorization was cancelled or denied.';
      const rendered = renderer.renderError({
        statusCode: 400,
        code: 'OAUTH_DENIED',
        heading: 'Roblox Authorization Denied',
        message: desc,
      });
      setOAuthSecurityHeaders(reply, rendered.csp);
      return reply
        .status(400)
        .type('text/html; charset=utf-8')
        .send(rendered.html);
    }

    const code = request.query.code ?? '';
    const state = request.query.state ?? '';

    const clearCsrfCookie = () => {
      reply.header(
        'Set-Cookie',
        `${OAUTH_CSRF_COOKIE}=; HttpOnly; SameSite=Lax; Path=/auth/roblox; Max-Age=0`,
      );
    };

    let csrfKeyToDelete: string | null = null;
    if (state) {
      const sHash = hashCsrfToken(state);
      const expected = csrfByStateHash.get(sHash);
      if (expected) {
        const providedCookie = parseCookieValue(request.headers.cookie, OAUTH_CSRF_COOKIE);
        const matches =
          expected.expiresAt > Date.now() &&
          Boolean(providedCookie) &&
          (() => {
            const a = Buffer.from(hashCsrfToken(providedCookie!), 'hex');
            const b = Buffer.from(expected.cookieHash, 'hex');
            return a.length === b.length && timingSafeEqual(a, b);
          })();
        if (!matches) {
          csrfByStateHash.delete(sHash);
          clearCsrfCookie();
          const rendered = renderer.renderError({
            statusCode: 403,
            code: 'OAUTH_CSRF_MISMATCH',
            heading: 'Verification Session Mismatch',
            message: 'Browser session check failed. Please run /verify in Discord and open the link in the same browser.',
          });
          setOAuthSecurityHeaders(reply, rendered.csp);
          return reply
            .status(403)
            .type('text/html; charset=utf-8')
            .send(rendered.html);
        }
        csrfKeyToDelete = sHash;
      }
    }

    try {
      const result = await verificationService.handleOAuthCallback({
        code,
        state,
      });

      clearCsrfCookie();
      const rendered = renderer.renderSuccess(result);
      setOAuthSecurityHeaders(reply, rendered.csp);
      return reply
        .status(200)
        .type('text/html; charset=utf-8')
        .send(rendered.html);
    } catch (err) {
      const statusCode = err instanceof DomainError ? err.statusCode : 500;
      const codeLabel = err instanceof DomainError ? err.code : 'INTERNAL_ERROR';
      const message =
        err instanceof DomainError
          ? err.message
          : 'An unexpected error occurred while verifying your Roblox account.';

      const heading =
        codeLabel === 'UNDERAGE_ROBLOX_ACCOUNT'
          ? 'Account Age Requirement Not Met'
          : codeLabel === 'ROBLOX_ACCOUNT_BANNED'
            ? 'Roblox Account Banned'
            : codeLabel === 'ROBLOX_ACCOUNT_BLACKLISTED'
              ? 'Account Blacklisted from League'
              : codeLabel === 'ROBLOX_LINK_CONFLICT' || codeLabel === 'DISCORD_ALREADY_LINKED'
                ? 'Account Already Linked'
                : codeLabel === 'OAUTH_STATE_REPLAY'
                  ? 'Verification Link Already Used'
                  : codeLabel === 'OAUTH_STATE_EXPIRED'
                    ? 'Verification Link Expired'
                    : 'Verification Failed';

      const rendered = renderer.renderError({
        statusCode,
        code: codeLabel,
        heading,
        message,
      });
      setOAuthSecurityHeaders(reply, rendered.csp);
      return reply
        .status(statusCode)
        .type('text/html; charset=utf-8')
        .send(rendered.html);
    } finally {
      if (csrfKeyToDelete) {
        csrfByStateHash.delete(csrfKeyToDelete);
      }
    }
  };

  // Primary Roblox OAuth 2.0 routes
  app.get('/auth/roblox/start', { config: oauthRateLimitConfig }, handleOAuthStart);
  app.get('/auth/roblox/callback', { config: oauthRateLimitConfig }, handleOAuthCallback);

  // Backwards-compatible legacy route aliases
  app.get('/api/v1/oauth/roblox/start', { config: oauthRateLimitConfig }, handleOAuthStart);
  app.get('/api/v1/oauth/roblox/callback', { config: oauthRateLimitConfig }, handleOAuthCallback);
}
