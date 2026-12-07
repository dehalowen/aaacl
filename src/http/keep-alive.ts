import type { Logger } from 'pino';

export interface KeepAliveOptions {
  enabled: boolean;
  publicBaseUrl: string;
  intervalMs?: number;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

const DEFAULT_INTERVAL_MS = 4 * 60 * 1000; // 4 minutes (Render sleeps after 15 min)
const DEFAULT_TIMEOUT_MS = 10_000;

export class KeepAliveService {
  private timer: NodeJS.Timeout | null = null;
  private running = false;
  private readonly intervalMs: number;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;
  private readonly healthUrl: string;

  constructor(
    private readonly options: KeepAliveOptions,
    private readonly logger: Logger,
  ) {
    this.intervalMs = options.intervalMs ?? DEFAULT_INTERVAL_MS;
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.healthUrl = `${options.publicBaseUrl.replace(/\/+$/, '')}/health`;
  }

  isRunning(): boolean {
    return this.running;
  }

  getHealthUrl(): string {
    return this.healthUrl;
  }

  async pingOnce(): Promise<boolean> {
    try {
      const res = await this.fetchImpl(this.healthUrl, {
        method: 'GET',
        headers: { 'User-Agent': 'aacl-bot-keepalive/1.0' },
        signal: AbortSignal.timeout(this.timeoutMs),
      });

      if (!res.ok) {
        this.logger.warn(
          { status: res.status, url: this.healthUrl },
          'Keep-alive /health ping returned non-200 status',
        );
        return false;
      }

      return true;
    } catch (err) {
      this.logger.warn(
        { err, url: this.healthUrl },
        'Keep-alive /health ping failed (non-fatal)',
      );
      return false;
    }
  }

  start(): boolean {
    if (!this.options.enabled || this.running) {
      return false;
    }

    const isLocalhost =
      this.healthUrl.includes('localhost') ||
      this.healthUrl.includes('127.0.0.1');
    if (isLocalhost) {
      this.logger.info(
        { url: this.healthUrl },
        'Keep-alive self-ping skipped for localhost URL',
      );
      return false;
    }

    this.running = true;
    this.timer = setInterval(() => {
      void this.pingOnce();
    }, this.intervalMs);
    this.timer.unref();

    this.logger.info(
      { url: this.healthUrl, intervalMs: this.intervalMs },
      'Keep-alive /health ping loop started',
    );
    return true;
  }

  stop(): void {
    this.running = false;
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }
}
