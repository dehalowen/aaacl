import { describe, it, expect } from 'vitest';
import { createLogger } from '../../src/shared/logger.js';
import { KeepAliveService } from '../../src/http/keep-alive.js';

describe('KeepAliveService (/health 24/7 keep-alive)', () => {
  it('pings /health cleanly and handles network errors without throwing', async () => {
    const calledUrls: string[] = [];
    const okService = new KeepAliveService(
      {
        enabled: true,
        publicBaseUrl: 'https://aacl-bot.onrender.com/',
        intervalMs: 60_000,
        fetchImpl: async (url) => {
          calledUrls.push(String(url));
          return new Response(JSON.stringify({ status: 'ok' }), { status: 200 });
        },
      },
      createLogger({ level: 'silent' }),
    );

    expect(okService.getHealthUrl()).toBe('https://aacl-bot.onrender.com/health');
    expect(await okService.pingOnce()).toBe(true);
    expect(calledUrls).toEqual(['https://aacl-bot.onrender.com/health']);

    expect(okService.start()).toBe(true);
    expect(okService.isRunning()).toBe(true);
    okService.stop();
    expect(okService.isRunning()).toBe(false);

    // Network error returns false and never crashes the process
    const failService = new KeepAliveService(
      {
        enabled: true,
        publicBaseUrl: 'https://aacl-bot.onrender.com',
        fetchImpl: async () => {
          throw new Error('network timeout');
        },
      },
      createLogger({ level: 'silent' }),
    );
    expect(await failService.pingOnce()).toBe(false);
  });

  it('skips self-ping loop on localhost', () => {
    const localService = new KeepAliveService(
      {
        enabled: true,
        publicBaseUrl: 'http://localhost:3000',
      },
      createLogger({ level: 'silent' }),
    );
    expect(localService.start()).toBe(false);
    expect(localService.isRunning()).toBe(false);
  });
});
