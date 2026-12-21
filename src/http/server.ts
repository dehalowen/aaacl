import Fastify, { type FastifyInstance } from 'fastify';
import rateLimit from '@fastify/rate-limit';
import type { Logger } from 'pino';
import { DomainError } from '../shared/errors.js';
import { redactSecrets } from '../shared/secret-redactor.js';
import type { RobloxVerificationService } from '../modules/verification/verification.service.js';
import { registerRobloxOAuthRoutes } from './routes/roblox-oauth.routes.js';
import { registerPortalRoutes } from './routes/portal.routes.js';
import type { PortalDataProvider } from './portal/portal.data.js';
import { sngOAuthCallbackRenderer } from './portal/portal.pages.js';

export interface HealthCheckProvider {
  checkDatabase(): Promise<'ok' | 'degraded' | 'unavailable'>;
  getDiscordStatus(): { ready: boolean; pingMs: number | null; guilds: number };
  getSchedulerStatus(): { running: boolean; pendingJobs?: number };
}

export interface CreateHttpServerOptions {
  logger: Logger;
  rateLimitMax: number;
  rateLimitWindowMs: number;
  healthProvider?: HealthCheckProvider;
  verificationService?: RobloxVerificationService;
  portalData?: PortalDataProvider;
}

export async function createHttpServer(
  options: CreateHttpServerOptions,
): Promise<FastifyInstance> {
  const {
    logger,
    rateLimitMax,
    rateLimitWindowMs,
    healthProvider,
    verificationService,
    portalData,
  } = options;

  const app = Fastify({
    logger: false,
    exposeHeadRoutes: true,
    bodyLimit: 65_536,
    routerOptions: { maxParamLength: 100 },
    // Trust only the single reverse proxy hop (Render edge) so spoofed X-Forwarded-For headers cannot bypass rate limits
    trustProxy: (_address: string, hop: number) => hop <= 1,
  });

  // Global defense-in-depth HTTP security headers (preserve stricter/route-specific headers if already set)
  app.addHook('onSend', async (request, reply, payload) => {
    if (!reply.getHeader('x-content-type-options')) {
      reply.header('X-Content-Type-Options', 'nosniff');
    }
    if (!reply.getHeader('x-frame-options')) {
      reply.header('X-Frame-Options', 'DENY');
    }
    if (!reply.getHeader('referrer-policy')) {
      reply.header('Referrer-Policy', 'no-referrer');
    }
    if (!reply.getHeader('permissions-policy')) {
      reply.header('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()');
    }
    if (!reply.getHeader('cross-origin-opener-policy')) {
      reply.header('Cross-Origin-Opener-Policy', 'same-origin');
    }
    if (!reply.getHeader('cross-origin-resource-policy')) {
      reply.header('Cross-Origin-Resource-Policy', 'same-origin');
    }
    const protoHeader = request.headers['x-forwarded-proto'];
    const isHttps =
      request.protocol === 'https' ||
      (typeof protoHeader === 'string' && protoHeader.split(',')[0]?.trim() === 'https');
    if (isHttps && !reply.getHeader('strict-transport-security')) {
      reply.header('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }
    return payload;
  });

  await app.register(rateLimit, {
    max: rateLimitMax,
    timeWindow: rateLimitWindowMs,
    errorResponseBuilder: (_req, context) => ({
      error: 'RATE_LIMIT_EXCEEDED',
      message: `Too many requests. Retry after ${Math.ceil(context.ttl / 1000)}s.`,
      statusCode: 429,
    }),
  });

  app.setErrorHandler((err, request, reply) => {
    if (err instanceof DomainError) {
      logger.warn(
        { code: err.code, statusCode: err.statusCode, path: request.url },
        err.message,
      );
      return reply.status(err.statusCode).send({
        error: err.code,
        message: err.message,
      });
    }

    const statusCode =
      typeof (err as { statusCode?: unknown }).statusCode === 'number'
        ? (err as { statusCode: number }).statusCode
        : 500;

    if (statusCode >= 500) {
      const safeErrMsg = redactSecrets(err instanceof Error ? (err.stack ?? err.message) : String(err));
      logger.error({ errMessage: safeErrMsg, path: request.url }, 'Unhandled HTTP server error');
    }

    const errorCode =
      statusCode === 429
        ? 'RATE_LIMIT_EXCEEDED'
        : statusCode >= 500
          ? 'INTERNAL_SERVER_ERROR'
          : 'HTTP_ERROR';
    const rawErrorMessage = err instanceof Error ? err.message : 'Request failed';
    return reply.status(statusCode).send({
      error: errorCode,
      message: statusCode >= 500 ? 'Internal server error' : redactSecrets(rawErrorMessage),
    });
  });

  app.get('/health', async (_request, reply) => {
    const dbStatus = healthProvider
      ? await healthProvider.checkDatabase().catch(() => 'unavailable' as const)
      : 'ok';
    const discord = healthProvider
      ? healthProvider.getDiscordStatus()
      : { ready: false, pingMs: null, guilds: 0 };
    const scheduler = healthProvider
      ? healthProvider.getSchedulerStatus()
      : { running: false };

    return reply.status(200).send({
      status: dbStatus === 'unavailable' ? 'degraded' : 'ok',
      service: 'aacl-bot',
      uptimeSeconds: Math.floor(process.uptime()),
      timestamp: new Date().toISOString(),
      db: dbStatus,
      discord,
      scheduler,
    });
  });

  // Public Ability Arena League (AAL) Web Portal (/, /leaderboard, /player/:id, /match/:code, /privacy, /terms)
  registerPortalRoutes(app, portalData);

  if (verificationService) {
    registerRobloxOAuthRoutes(app, verificationService, sngOAuthCallbackRenderer);
  }

  return app;
}
