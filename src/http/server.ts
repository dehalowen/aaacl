import Fastify, { type FastifyInstance } from 'fastify';
import rateLimit from '@fastify/rate-limit';
import type { Logger } from 'pino';
import { DomainError } from '../shared/errors.js';
import type { RobloxVerificationService } from '../modules/verification/verification.service.js';
import { registerRobloxOAuthRoutes } from './routes/roblox-oauth.routes.js';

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
  } = options;

  const app = Fastify({
    logger: false,
    exposeHeadRoutes: true,
    // Trust only the single reverse proxy hop (Render edge) so spoofed X-Forwarded-For headers cannot bypass rate limits
    trustProxy: (_address: string, hop: number) => hop <= 1,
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
      logger.error({ err, path: request.url }, 'Unhandled HTTP server error');
    }

    const errorCode =
      statusCode === 429
        ? 'RATE_LIMIT_EXCEEDED'
        : statusCode >= 500
          ? 'INTERNAL_SERVER_ERROR'
          : 'HTTP_ERROR';
    const errorMessage = err instanceof Error ? err.message : 'Request failed';
    return reply.status(statusCode).send({
      error: errorCode,
      message: statusCode >= 500 ? 'Internal server error' : errorMessage,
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

  app.get('/', async (_request, reply) => {
    return reply.status(200).send({
      service: 'aacl-bot',
      league: 'AACL / ACL (Ability Arena Competitive League)',
      status: 'online',
      health: '/health',
    });
  });

  if (verificationService) {
    registerRobloxOAuthRoutes(app, verificationService);
  }

  return app;
}
