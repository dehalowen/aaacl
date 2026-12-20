import type {
  Prisma,
  PrismaClient,
  ScheduledJob,
  ScheduledJobType,
} from '@prisma/client';
import type { Logger } from 'pino';

export interface ScheduleJobInput {
  dedupeKey: string;
  guildId: string;
  jobType: ScheduledJobType;
  runAt: Date;
  payload: Record<string, unknown>;
  maxAttempts?: number;
}

export type JobHandler = (job: ScheduledJob) => Promise<void>;

export interface ScheduledJobStore {
  upsertJob(input: ScheduleJobInput): Promise<ScheduledJob>;
  cancelByDedupeKey(dedupeKey: string): Promise<boolean>;
  recoverStaleRunningJobs(staleBefore: Date): Promise<number>;
  findDuePendingJobs(now: Date, limit: number): Promise<ScheduledJob[]>;
  claimJob(jobId: string, now: Date): Promise<boolean>;
  markCompleted(jobId: string, now: Date): Promise<void>;
  rescheduleForRetry(
    jobId: string,
    nextRunAt: Date,
    errorMessage: string,
  ): Promise<void>;
  markFailed(jobId: string, errorMessage: string): Promise<void>;
  countPendingJobs(): Promise<number>;
  pruneFinishedJobs?(olderThan: Date): Promise<number>;
}

export class PrismaScheduledJobStore implements ScheduledJobStore {
  constructor(private readonly prisma: PrismaClient) {}

  async upsertJob(input: ScheduleJobInput): Promise<ScheduledJob> {
    return this.prisma.scheduledJob.upsert({
      where: { dedupeKey: input.dedupeKey },
      create: {
        dedupeKey: input.dedupeKey,
        guildId: input.guildId,
        jobType: input.jobType,
        status: 'PENDING',
        runAt: input.runAt,
        payloadJson: input.payload as Prisma.InputJsonValue,
        maxAttempts: input.maxAttempts ?? 5,
      },
      update: {
        status: 'PENDING',
        runAt: input.runAt,
        payloadJson: input.payload as Prisma.InputJsonValue,
        attempts: 0,
        lastError: null,
        lockedAt: null,
        completedAt: null,
        maxAttempts: input.maxAttempts ?? 5,
      },
    });
  }

  async cancelByDedupeKey(dedupeKey: string): Promise<boolean> {
    const result = await this.prisma.scheduledJob.updateMany({
      where: {
        dedupeKey,
        status: { in: ['PENDING', 'RUNNING'] },
      },
      data: {
        status: 'CANCELLED',
        lockedAt: null,
      },
    });
    return result.count > 0;
  }

  async recoverStaleRunningJobs(staleBefore: Date): Promise<number> {
    const result = await this.prisma.scheduledJob.updateMany({
      where: {
        status: 'RUNNING',
        lockedAt: { lt: staleBefore },
      },
      data: {
        status: 'PENDING',
        lockedAt: null,
      },
    });
    return result.count;
  }

  async findDuePendingJobs(now: Date, limit: number): Promise<ScheduledJob[]> {
    return this.prisma.scheduledJob.findMany({
      where: {
        status: 'PENDING',
        runAt: { lte: now },
      },
      orderBy: { runAt: 'asc' },
      take: limit,
    });
  }

  async claimJob(jobId: string, now: Date): Promise<boolean> {
    const result = await this.prisma.scheduledJob.updateMany({
      where: {
        id: jobId,
        status: 'PENDING',
      },
      data: {
        status: 'RUNNING',
        lockedAt: now,
        attempts: { increment: 1 },
      },
    });
    return result.count === 1;
  }

  async markCompleted(jobId: string, now: Date): Promise<void> {
    await this.prisma.scheduledJob.update({
      where: { id: jobId },
      data: {
        status: 'COMPLETED',
        lockedAt: null,
        completedAt: now,
        lastError: null,
      },
    });
  }

  async rescheduleForRetry(
    jobId: string,
    nextRunAt: Date,
    errorMessage: string,
  ): Promise<void> {
    await this.prisma.scheduledJob.update({
      where: { id: jobId },
      data: {
        status: 'PENDING',
        runAt: nextRunAt,
        lockedAt: null,
        lastError: errorMessage.slice(0, 1000),
      },
    });
  }

  async markFailed(jobId: string, errorMessage: string): Promise<void> {
    await this.prisma.scheduledJob.update({
      where: { id: jobId },
      data: {
        status: 'FAILED',
        lockedAt: null,
        lastError: errorMessage.slice(0, 1000),
      },
    });
  }

  async countPendingJobs(): Promise<number> {
    return this.prisma.scheduledJob.count({ where: { status: 'PENDING' } });
  }

  async pruneFinishedJobs(olderThan: Date): Promise<number> {
    const res = await this.prisma.scheduledJob.deleteMany({
      where: {
        status: { in: ['COMPLETED', 'CANCELLED', 'FAILED'] },
        updatedAt: { lt: olderThan },
      },
    });
    return res.count;
  }
}

export interface JobSchedulerOptions {
  pollIntervalMs?: number;
  idleMaxPollIntervalMs?: number;
  staleLockMs?: number;
  batchSize?: number;
  retryBaseDelayMs?: number;
}

export class JobSchedulerService {
  private readonly handlers = new Map<ScheduledJobType, JobHandler>();
  private timer: NodeJS.Timeout | null = null;
  private isTickRunning = false;
  private running = false;
  private consecutiveIdleTicks = 0;

  private readonly pollIntervalMs: number;
  private readonly idleMaxPollIntervalMs: number;
  private readonly staleLockMs: number;
  private readonly batchSize: number;
  private readonly retryBaseDelayMs: number;

  constructor(
    private readonly store: ScheduledJobStore,
    private readonly logger: Logger,
    options: JobSchedulerOptions = {},
  ) {
    this.pollIntervalMs = options.pollIntervalMs ?? 15_000;
    this.idleMaxPollIntervalMs =
      options.idleMaxPollIntervalMs ?? Math.max(this.pollIntervalMs * 2, 30_000);
    this.staleLockMs = options.staleLockMs ?? 60_000;
    this.batchSize = options.batchSize ?? 25;
    this.retryBaseDelayMs = options.retryBaseDelayMs ?? 15_000;
  }

  registerHandler(jobType: ScheduledJobType, handler: JobHandler): void {
    this.handlers.set(jobType, handler);
  }

  async schedule(input: ScheduleJobInput): Promise<ScheduledJob> {
    return this.store.upsertJob(input);
  }

  async cancel(dedupeKey: string): Promise<boolean> {
    return this.store.cancelByDedupeKey(dedupeKey);
  }

  isRunning(): boolean {
    return this.running;
  }

  async start(): Promise<void> {
    if (this.running) return;
    this.running = true;

    const recovered = await this.recoverStaleJobs();
    if (recovered > 0) {
      this.logger.warn(
        { recovered },
        'Recovered stale RUNNING scheduled jobs on boot',
      );
    }

    await this.tick();
    this.scheduleNextPoll();
  }

  private scheduleNextPoll(): void {
    if (!this.running) return;
    const delayMs =
      this.consecutiveIdleTicks >= 2
        ? this.idleMaxPollIntervalMs
        : this.pollIntervalMs;
    this.timer = setTimeout(() => {
      this.timer = null;
      this.tick()
        .catch((err) => {
          this.logger.warn(
            { err },
            'JobScheduler tick failed (transient DB/network error); retrying next poll',
          );
        })
        .finally(() => {
          this.scheduleNextPoll();
        });
    }, delayMs);
    this.timer.unref();
  }

  stop(): void {
    this.running = false;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }

  async recoverStaleJobs(now = new Date()): Promise<number> {
    const staleBefore = new Date(now.getTime() - this.staleLockMs);
    return this.store.recoverStaleRunningJobs(staleBefore);
  }

  async tick(now = new Date()): Promise<{
    processed: number;
    completed: number;
    retried: number;
    failed: number;
  }> {
    if (this.isTickRunning) {
      return { processed: 0, completed: 0, retried: 0, failed: 0 };
    }

    this.isTickRunning = true;
    let processed = 0;
    let completed = 0;
    let retried = 0;
    let failed = 0;

    try {
      await this.recoverStaleJobs(now);
      const dueJobs = await this.store.findDuePendingJobs(now, this.batchSize);

      for (const job of dueJobs) {
        const priorAttempts = job.attempts;
        const claimed = await this.store.claimJob(job.id, now);
        if (!claimed) continue;

        processed += 1;
        const currentAttempt = priorAttempts + 1;
        const handler = this.handlers.get(job.jobType);

        if (!handler) {
          const msg = `No handler registered for job type ${job.jobType}`;
          this.logger.error({ jobId: job.id, jobType: job.jobType }, msg);
          await this.store.markFailed(job.id, msg);
          failed += 1;
          continue;
        }

        try {
          await handler({ ...job, attempts: currentAttempt, status: 'RUNNING' });
          await this.store.markCompleted(job.id, new Date());
          completed += 1;
        } catch (err) {
          const errMsg = err instanceof Error ? err.message : String(err);
          this.logger.error(
            { err, jobId: job.id, jobType: job.jobType, attempt: currentAttempt },
            'Scheduled job execution failed',
          );

          if (currentAttempt >= job.maxAttempts) {
            await this.store.markFailed(job.id, errMsg);
            failed += 1;
          } else {
            const backoffMs =
              this.retryBaseDelayMs * Math.pow(2, currentAttempt - 1);
            const nextRunAt = new Date(now.getTime() + backoffMs);
            await this.store.rescheduleForRetry(job.id, nextRunAt, errMsg);
            retried += 1;
          }
        }
      }
    } finally {
      this.isTickRunning = false;
      if (processed === 0) {
        this.consecutiveIdleTicks = Math.min(10, this.consecutiveIdleTicks + 1);
      } else {
        this.consecutiveIdleTicks = 0;
      }
    }

    return { processed, completed, retried, failed };
  }
}
