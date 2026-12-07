import { describe, it, expect, beforeEach } from 'vitest';
import type { Prisma, ScheduledJob } from '@prisma/client';
import { createLogger } from '../../src/shared/logger.js';
import {
  JobSchedulerService,
  type ScheduledJobStore,
  type ScheduleJobInput,
} from '../../src/modules/scheduler/job-scheduler.service.js';

class InMemoryScheduledJobStore implements ScheduledJobStore {
  public jobs = new Map<string, ScheduledJob>();
  private seq = 1;

  async upsertJob(input: ScheduleJobInput): Promise<ScheduledJob> {
    const existing = Array.from(this.jobs.values()).find(
      (j) => j.dedupeKey === input.dedupeKey,
    );
    const now = new Date();
    if (existing) {
      const updated: ScheduledJob = {
        ...existing,
        status: 'PENDING',
        runAt: input.runAt,
        payloadJson: input.payload as Prisma.JsonValue,
        attempts: 0,
        lastError: null,
        lockedAt: null,
        completedAt: null,
        maxAttempts: input.maxAttempts ?? 5,
        updatedAt: now,
      };
      this.jobs.set(updated.id, updated);
      return updated;
    }

    const created: ScheduledJob = {
      id: `job_${this.seq++}`,
      dedupeKey: input.dedupeKey,
      guildId: input.guildId,
      jobType: input.jobType,
      status: 'PENDING',
      runAt: input.runAt,
      payloadJson: input.payload as Prisma.JsonValue,
      attempts: 0,
      maxAttempts: input.maxAttempts ?? 5,
      lastError: null,
      lockedAt: null,
      completedAt: null,
      createdAt: now,
      updatedAt: now,
    };
    this.jobs.set(created.id, created);
    return created;
  }

  async cancelByDedupeKey(dedupeKey: string): Promise<boolean> {
    for (const job of this.jobs.values()) {
      if (
        job.dedupeKey === dedupeKey &&
        (job.status === 'PENDING' || job.status === 'RUNNING')
      ) {
        job.status = 'CANCELLED';
        job.lockedAt = null;
        return true;
      }
    }
    return false;
  }

  async recoverStaleRunningJobs(staleBefore: Date): Promise<number> {
    let count = 0;
    for (const job of this.jobs.values()) {
      if (job.status === 'RUNNING' && job.lockedAt && job.lockedAt < staleBefore) {
        job.status = 'PENDING';
        job.lockedAt = null;
        count += 1;
      }
    }
    return count;
  }

  async findDuePendingJobs(now: Date, limit: number): Promise<ScheduledJob[]> {
    return Array.from(this.jobs.values())
      .filter((j) => j.status === 'PENDING' && j.runAt <= now)
      .sort((a, b) => a.runAt.getTime() - b.runAt.getTime())
      .slice(0, limit)
      .map((j) => ({ ...j }));
  }

  async claimJob(jobId: string, now: Date): Promise<boolean> {
    const job = this.jobs.get(jobId);
    if (!job || job.status !== 'PENDING') return false;
    job.status = 'RUNNING';
    job.lockedAt = now;
    job.attempts += 1;
    return true;
  }

  async markCompleted(jobId: string, now: Date): Promise<void> {
    const job = this.jobs.get(jobId);
    if (!job) return;
    job.status = 'COMPLETED';
    job.lockedAt = null;
    job.completedAt = now;
    job.lastError = null;
  }

  async rescheduleForRetry(
    jobId: string,
    nextRunAt: Date,
    errorMessage: string,
  ): Promise<void> {
    const job = this.jobs.get(jobId);
    if (!job) return;
    job.status = 'PENDING';
    job.runAt = nextRunAt;
    job.lockedAt = null;
    job.lastError = errorMessage;
  }

  async markFailed(jobId: string, errorMessage: string): Promise<void> {
    const job = this.jobs.get(jobId);
    if (!job) return;
    job.status = 'FAILED';
    job.lockedAt = null;
    job.lastError = errorMessage;
  }

  async countPendingJobs(): Promise<number> {
    return Array.from(this.jobs.values()).filter((j) => j.status === 'PENDING').length;
  }
}

describe('Phase 1: Persistent Restart-Safe JobScheduler', () => {
  let store: InMemoryScheduledJobStore;
  let scheduler: JobSchedulerService;

  beforeEach(() => {
    store = new InMemoryScheduledJobStore();
    scheduler = new JobSchedulerService(
      store,
      createLogger({ level: 'silent' }),
      { staleLockMs: 30_000, retryBaseDelayMs: 1_000 },
    );
  });

  it('executes due scheduled jobs once and marks them COMPLETED', async () => {
    const executed: string[] = [];
    scheduler.registerHandler('MATCH_CONFIRM_TIMEOUT', async (job) => {
      executed.push(job.dedupeKey);
    });

    const t0 = new Date('2026-12-07T12:00:00Z');
    await scheduler.schedule({
      dedupeKey: 'match-timeout:ACL-8F4K2',
      guildId: 'guild_1',
      jobType: 'MATCH_CONFIRM_TIMEOUT',
      runAt: new Date(t0.getTime() + 30 * 60_000),
      payload: { matchCode: 'ACL-8F4K2' },
    });

    // Before deadline: should not run
    const early = await scheduler.tick(new Date(t0.getTime() + 10 * 60_000));
    expect(early.processed).toBe(0);

    // At deadline: runs once
    const atDeadline = await scheduler.tick(new Date(t0.getTime() + 30 * 60_000));
    expect(atDeadline).toEqual({ processed: 1, completed: 1, retried: 0, failed: 0 });
    expect(executed).toEqual(['match-timeout:ACL-8F4K2']);

    // Next tick: idempotent, does not re-run
    const after = await scheduler.tick(new Date(t0.getTime() + 35 * 60_000));
    expect(after.processed).toBe(0);
  });

  it('recovers stale RUNNING jobs after crash/restart and executes them', async () => {
    const t0 = new Date('2026-12-07T12:00:00Z');
    const job = await scheduler.schedule({
      dedupeKey: 'match-timeout:ACL-CRASH',
      guildId: 'guild_1',
      jobType: 'MATCH_CONFIRM_TIMEOUT',
      runAt: t0,
      payload: { matchCode: 'ACL-CRASH' },
    });

    // Simulate process crash mid-execution 2 minutes ago
    const stored = store.jobs.get(job.id)!;
    stored.status = 'RUNNING';
    stored.lockedAt = new Date(t0.getTime() - 120_000);

    const ran: string[] = [];
    scheduler.registerHandler('MATCH_CONFIRM_TIMEOUT', async (j) => {
      ran.push(j.id);
    });

    const tickResult = await scheduler.tick(t0);
    expect(tickResult.completed).toBe(1);
    expect(ran).toEqual([job.id]);
    expect(store.jobs.get(job.id)?.status).toBe('COMPLETED');
  });

  it('supports cancelling scheduled jobs cleanly by dedupeKey', async () => {
    const t0 = new Date('2026-12-07T12:00:00Z');
    await scheduler.schedule({
      dedupeKey: 'match-timeout:ACL-DISPUTE',
      guildId: 'guild_1',
      jobType: 'MATCH_CONFIRM_TIMEOUT',
      runAt: t0,
      payload: { matchCode: 'ACL-DISPUTE' },
    });

    const cancelled = await scheduler.cancel('match-timeout:ACL-DISPUTE');
    expect(cancelled).toBe(true);

    let called = false;
    scheduler.registerHandler('MATCH_CONFIRM_TIMEOUT', async () => {
      called = true;
    });

    const res = await scheduler.tick(new Date(t0.getTime() + 1000));
    expect(res.processed).toBe(0);
    expect(called).toBe(false);
  });

  it('retries failed jobs with backoff and marks FAILED after maxAttempts', async () => {
    const t0 = new Date('2026-12-07T12:00:00Z');
    const job = await scheduler.schedule({
      dedupeKey: 'retry-test',
      guildId: 'guild_1',
      jobType: 'MATCH_THREAD_ARCHIVE',
      runAt: t0,
      payload: {},
      maxAttempts: 2,
    });

    scheduler.registerHandler('MATCH_THREAD_ARCHIVE', async () => {
      throw new Error('Discord transient 503');
    });

    const first = await scheduler.tick(t0);
    expect(first).toEqual({ processed: 1, completed: 0, retried: 1, failed: 0 });
    expect(store.jobs.get(job.id)?.status).toBe('PENDING');

    // Second attempt after backoff -> exhausts maxAttempts -> FAILED
    const second = await scheduler.tick(new Date(t0.getTime() + 5_000));
    expect(second).toEqual({ processed: 1, completed: 0, retried: 0, failed: 1 });
    expect(store.jobs.get(job.id)?.status).toBe('FAILED');
    expect(store.jobs.get(job.id)?.lastError).toContain('Discord transient 503');
  });
});
