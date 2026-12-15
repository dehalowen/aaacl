import type { FastifyInstance } from 'fastify';
import { DomainError } from '../../shared/errors.js';
import type { RobloxVerificationService } from '../../modules/verification/verification.service.js';

function escapeHtml(input: string): string {
  return input
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function renderStatusHtml(params: {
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
  <title>${escapeHtml(params.title)} — AACL</title>
</head>
<body style="margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#030712;color:#f9fafb;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;padding:24px;">
  <main style="max-width:520px;width:100%;background:#0f172a;border:1px solid #1e293b;border-top:4px solid ${escapeHtml(params.accentColor)};border-radius:14px;padding:28px;text-align:center;box-shadow:0 20px 45px rgba(0,0,0,0.45);">
    <p style="margin:0 0 8px;font-size:12px;letter-spacing:0.12em;text-transform:uppercase;color:#94a3b8;">AACL / ACL — Ability Arena Competitive League</p>
    <h1 style="margin:0 0 12px;font-size:24px;">${escapeHtml(params.heading)}</h1>
    <p style="margin:0;color:#cbd5e1;line-height:1.6;">${escapeHtml(params.body)}</p>
    ${detailsHtml}
    <p style="margin:20px 0 0;font-size:13px;color:#64748b;">You can safely close this browser tab and return to Discord.</p>
  </main>
</body>
</html>`;
}

export function registerRobloxOAuthRoutes(
  app: FastifyInstance,
  verificationService: RobloxVerificationService,
): void {
  // In-Game Verification confirmation endpoint called by Roblox verification place server
  app.post<{
    Body?: {
      code?: unknown;
      robloxUserId?: unknown;
      robloxUsername?: unknown;
      accountAgeDays?: unknown;
    };
  }>('/api/verify/game-confirm', async (request, reply) => {
    reply.header('Cache-Control', 'no-store');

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

    if (!code.trim() || !String(robloxUserId).trim() || !robloxUsername.trim()) {
      return reply.status(400).send({
        ok: false,
        error: 'Missing required fields: code, robloxUserId, robloxUsername.',
      });
    }

    try {
      await verificationService.confirmGameVerification({
        code,
        robloxUserId,
        robloxUsername,
      });

      return reply.status(200).send({
        ok: true,
        message: 'Verified! You can close Roblox and return to Discord.',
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
  });

  app.get<{ Querystring: { session?: string } }>(
    '/api/v1/oauth/roblox/start',
    async (request, reply) => {
      reply.header('Cache-Control', 'no-store');
      reply.header('Referrer-Policy', 'no-referrer');

      const session = request.query.session ?? '';
      try {
        const authorizeUrl =
          await verificationService.resolveStartRedirectUrl(session);
        return reply.redirect(authorizeUrl, 302);
      } catch (err) {
        const statusCode = err instanceof DomainError ? err.statusCode : 500;
        const message =
          err instanceof DomainError
            ? err.message
            : 'Unable to start Roblox verification. Please run /verify again.';
        return reply
          .status(statusCode)
          .type('text/html; charset=utf-8')
          .send(
            renderStatusHtml({
              title: 'Verification Link Invalid',
              heading: 'Verification Link Unavailable',
              body: message,
              accentColor: '#ef4444',
            }),
          );
      }
    },
  );

  app.get<{
    Querystring: {
      code?: string;
      state?: string;
      error?: string;
      error_description?: string;
    };
  }>('/api/v1/oauth/roblox/callback', async (request, reply) => {
    reply.header('Cache-Control', 'no-store');
    reply.header('Referrer-Policy', 'no-referrer');

    if (request.query.error) {
      const desc =
        request.query.error_description ??
        'Roblox authorization was cancelled or denied.';
      return reply
        .status(400)
        .type('text/html; charset=utf-8')
        .send(
          renderStatusHtml({
            title: 'Verification Cancelled',
            heading: 'Roblox Authorization Denied',
            body: desc,
            accentColor: '#f59e0b',
          }),
        );
    }

    const code = request.query.code ?? '';
    const state = request.query.state ?? '';

    try {
      const result = await verificationService.handleOAuthCallback({
        code,
        state,
      });

      return reply
        .status(200)
        .type('text/html; charset=utf-8')
        .send(
          renderStatusHtml({
            title: 'Verification Complete',
            heading: 'Roblox Account Verified!',
            body: 'Your Discord and Roblox accounts are now linked 1:1 for AACL competitive 1v1 matchmaking. Your Verified role has been synced.',
            accentColor: '#22c55e',
            details: [
              { label: 'Roblox Username', value: `@${result.robloxUsername}` },
              { label: 'Display Name', value: result.robloxDisplayName },
              { label: 'Roblox User ID', value: result.robloxUserId },
              {
                label: 'Account Age',
                value: `${result.accountAgeDays} day(s)`,
              },
            ],
          }),
        );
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
          : codeLabel === 'ROBLOX_LINK_CONFLICT'
            ? 'Roblox Account Already Linked'
            : codeLabel === 'OAUTH_STATE_REPLAY'
              ? 'Verification Link Already Used'
              : 'Verification Failed';

      return reply
        .status(statusCode)
        .type('text/html; charset=utf-8')
        .send(
          renderStatusHtml({
            title: heading,
            heading,
            body: message,
            accentColor: '#ef4444',
            details: [{ label: 'Error Code', value: codeLabel }],
          }),
        );
    }
  });
}
