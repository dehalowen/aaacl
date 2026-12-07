import { describe, it, expect, afterEach } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { createLogger } from '../../src/shared/logger.js';
import { createHttpServer } from '../../src/http/server.js';

describe('Phase 1: Fastify HTTP Server & Health / Rate Limiting', () => {
  let server: FastifyInstance | null = null;

  afterEach(async () => {
    if (server) {
      await server.close();
      server = null;
    }
  });

  it('responds 200 OK to GET /health and HEAD /health for Render keep-alive', async () => {
    server = await createHttpServer({
      logger: createLogger({ level: 'silent' }),
      rateLimitMax: 50,
      rateLimitWindowMs: 60_000,
      healthProvider: {
        checkDatabase: async () => 'ok',
        getDiscordStatus: () => ({ ready: true, pingMs: 42, guilds: 1 }),
        getSchedulerStatus: () => ({ running: true, pendingJobs: 2 }),
      },
    });

    const getRes = await server.inject({ method: 'GET', url: '/health' });
    expect(getRes.statusCode).toBe(200);
    const body = getRes.json();
    expect(body.status).toBe('ok');
    expect(body.service).toBe('aacl-bot');
    expect(body.db).toBe('ok');
    expect(body.discord).toEqual({ ready: true, pingMs: 42, guilds: 1 });
    expect(body.scheduler).toEqual({ running: true, pendingJobs: 2 });

    const headRes = await server.inject({ method: 'HEAD', url: '/health' });
    expect(headRes.statusCode).toBe(200);
    expect(headRes.body).toBe('');
  });

  it('reports degraded status cleanly when database health check fails', async () => {
    server = await createHttpServer({
      logger: createLogger({ level: 'silent' }),
      rateLimitMax: 50,
      rateLimitWindowMs: 60_000,
      healthProvider: {
        checkDatabase: async () => 'unavailable',
        getDiscordStatus: () => ({ ready: false, pingMs: null, guilds: 0 }),
        getSchedulerStatus: () => ({ running: false }),
      },
    });

    const res = await server.inject({ method: 'GET', url: '/health' });
    expect(res.statusCode).toBe(200);
    expect(res.json().status).toBe('degraded');
    expect(res.json().db).toBe('unavailable');
  });

  it('enforces HTTP rate limiting and returns 429 when limit exceeded', async () => {
    server = await createHttpServer({
      logger: createLogger({ level: 'silent' }),
      rateLimitMax: 2,
      rateLimitWindowMs: 60_000,
    });

    const r1 = await server.inject({ method: 'GET', url: '/health' });
    const r2 = await server.inject({ method: 'GET', url: '/health' });
    const r3 = await server.inject({ method: 'GET', url: '/health' });

    expect(r1.statusCode).toBe(200);
    expect(r2.statusCode).toBe(200);
    expect(r3.statusCode).toBe(429);
    expect(r3.json().error).toBe('RATE_LIMIT_EXCEEDED');
  });
});
