import type { PrismaClient, StaffSecurityLock } from '@prisma/client';

export const GLOBAL_LOCKDOWN_TARGET = 'GLOBAL_LOCKDOWN';

export type SecurityActionType =
  | 'BAN'
  | 'KICK'
  | 'WARN'
  | 'CLEAR_DEEP'
  | 'CHANNEL_OR_ROLE_DELETE'
  | 'WEBHOOK_CREATE_OR_EDIT';

interface BurstRule {
  maxCount: number;
  windowMs: number;
}

export const STAFF_BURST_RULES: Record<SecurityActionType, BurstRule> = {
  BAN: { maxCount: 3, windowMs: 10 * 60_000 },
  KICK: { maxCount: 5, windowMs: 10 * 60_000 },
  WARN: { maxCount: 10, windowMs: 10 * 60_000 },
  CLEAR_DEEP: { maxCount: 3, windowMs: 10 * 60_000 },
  CHANNEL_OR_ROLE_DELETE: { maxCount: 2, windowMs: 5 * 60_000 },
  WEBHOOK_CREATE_OR_EDIT: { maxCount: 2, windowMs: 5 * 60_000 },
};

const MAX_WINDOWS = 1500;
const LOCK_CACHE_TTL_MS = 10_000;

export interface SecurityLockStore {
  createLock(data: {
    guildId: string;
    targetDiscordId: string;
    reason: string;
    triggeredBy: string;
  }): Promise<StaffSecurityLock>;
  findActiveLocks(guildId: string): Promise<StaffSecurityLock[]>;
  unlockTarget(params: {
    guildId: string;
    targetDiscordId: string;
    unlockedByDiscordId: string;
    now: Date;
  }): Promise<number>;
}

export class PrismaSecurityLockStore implements SecurityLockStore {
  constructor(private readonly prisma: PrismaClient) {}

  async createLock(data: {
    guildId: string;
    targetDiscordId: string;
    reason: string;
    triggeredBy: string;
  }): Promise<StaffSecurityLock> {
    return this.prisma.staffSecurityLock.create({ data });
  }

  async findActiveLocks(guildId: string): Promise<StaffSecurityLock[]> {
    return this.prisma.staffSecurityLock.findMany({
      where: { guildId, active: true },
      orderBy: { createdAt: 'desc' },
    });
  }

  async unlockTarget(params: {
    guildId: string;
    targetDiscordId: string;
    unlockedByDiscordId: string;
    now: Date;
  }): Promise<number> {
    const res = await this.prisma.staffSecurityLock.updateMany({
      where: {
        guildId: params.guildId,
        targetDiscordId: params.targetDiscordId,
        active: true,
      },
      data: {
        active: false,
        unlockedByDiscordId: params.unlockedByDiscordId,
        unlockedAt: params.now,
      },
    });
    return res.count;
  }
}

export class SecurityShieldService {
  private readonly windows = new Map<string, number[]>();
  private readonly lockCache = new Map<
    string,
    { locks: StaffSecurityLock[]; expiresAt: number }
  >();
  private readonly prefixRates = new Map<string, number[]>();

  constructor(
    private readonly store: SecurityLockStore,
    private readonly onAutoFreeze?: (params: {
      guildId: string;
      staffDiscordId: string;
      action: SecurityActionType;
      reason: string;
    }) => Promise<void>,
  ) {}

  invalidateCache(guildId?: string): void {
    if (guildId) this.lockCache.delete(guildId);
    else this.lockCache.clear();
  }

  /** Per-user bounded prefix command rate limit (5 commands / 10s, max 2000 entries). */
  checkPrefixRateLimit(userId: string, nowMs = Date.now()): boolean {
    if (this.prefixRates.size >= 2000 && !this.prefixRates.has(userId)) {
      const oldest = this.prefixRates.keys().next().value;
      if (oldest) this.prefixRates.delete(oldest);
    }
    const cutoff = nowMs - 10_000;
    const recent = (this.prefixRates.get(userId) ?? []).filter((t) => t > cutoff);
    if (recent.length >= 5) {
      this.prefixRates.set(userId, recent);
      return false;
    }
    recent.push(nowMs);
    this.prefixRates.set(userId, recent);
    return true;
  }

  async getActiveLocks(guildId: string, nowMs = Date.now()): Promise<StaffSecurityLock[]> {
    const cached = this.lockCache.get(guildId);
    if (cached && cached.expiresAt > nowMs) {
      return cached.locks;
    }
    const locks = await this.store.findActiveLocks(guildId);
    if (this.lockCache.size >= 200 && !this.lockCache.has(guildId)) {
      const oldest = this.lockCache.keys().next().value;
      if (oldest) this.lockCache.delete(oldest);
    }
    this.lockCache.set(guildId, { locks, expiresAt: nowMs + LOCK_CACHE_TTL_MS });
    return locks;
  }

  async isGlobalLockdownActive(guildId: string): Promise<boolean> {
    const locks = await this.getActiveLocks(guildId);
    return locks.some((l) => l.targetDiscordId === GLOBAL_LOCKDOWN_TARGET);
  }

  async isStaffFrozen(guildId: string, discordId: string): Promise<boolean> {
    const locks = await this.getActiveLocks(guildId);
    return locks.some((l) => l.targetDiscordId === discordId);
  }

  /**
   * Checks sliding-window burst limit for destructive staff actions.
   * If a non-Owner exceeds the threshold, IMMEDIATELY persists a StaffSecurityLock
   * and returns `{ allowed: false, autoFrozen: true, reason }`.
   */
  async checkAndRecordStaffAction(params: {
    guildId: string;
    staffDiscordId: string;
    isGuildOwner: boolean;
    action: SecurityActionType;
    nowMs?: number;
  }): Promise<{ allowed: boolean; autoFrozen: boolean; reason?: string }> {
    const nowMs = params.nowMs ?? Date.now();
    // Server Owner can never be auto-frozen (recovery guarantee)
    if (params.isGuildOwner) {
      return { allowed: true, autoFrozen: false };
    }

    // Already frozen?
    if (await this.isStaffFrozen(params.guildId, params.staffDiscordId)) {
      return {
        allowed: false,
        autoFrozen: false,
        reason: 'Your staff account is currently frozen by Anti-Hack security lock.',
      };
    }

    const rule = STAFF_BURST_RULES[params.action];
    const key = `${params.guildId}:${params.staffDiscordId}:${params.action}`;
    if (this.windows.size >= MAX_WINDOWS && !this.windows.has(key)) {
      const oldest = this.windows.keys().next().value;
      if (oldest) this.windows.delete(oldest);
    }

    const cutoff = nowMs - rule.windowMs;
    const hist = (this.windows.get(key) ?? []).filter((t) => t > cutoff);
    hist.push(nowMs);
    this.windows.set(key, hist);

    if (hist.length > rule.maxCount) {
      const reason = `Exceeded ${params.action} burst limit (${hist.length}/${rule.maxCount} in ${Math.round(rule.windowMs / 60_000)}m)`;
      await this.store.createLock({
        guildId: params.guildId,
        targetDiscordId: params.staffDiscordId,
        reason,
        triggeredBy: 'ANTI_HACK_AUTO',
      });
      this.invalidateCache(params.guildId);
      if (this.onAutoFreeze) {
        await this.onAutoFreeze({
          guildId: params.guildId,
          staffDiscordId: params.staffDiscordId,
          action: params.action,
          reason,
        }).catch(() => undefined);
      }
      return { allowed: false, autoFrozen: true, reason };
    }

    return { allowed: true, autoFrozen: false };
  }

  async setGlobalLockdown(params: {
    guildId: string;
    actorDiscordId: string;
    active: boolean;
    reason?: string;
  }): Promise<void> {
    if (params.active) {
      const already = await this.isGlobalLockdownActive(params.guildId);
      if (!already) {
        await this.store.createLock({
          guildId: params.guildId,
          targetDiscordId: GLOBAL_LOCKDOWN_TARGET,
          reason: params.reason?.trim() || 'Emergency global lockdown activated',
          triggeredBy: params.actorDiscordId,
        });
      }
    } else {
      await this.store.unlockTarget({
        guildId: params.guildId,
        targetDiscordId: GLOBAL_LOCKDOWN_TARGET,
        unlockedByDiscordId: params.actorDiscordId,
        now: new Date(),
      });
    }
    this.invalidateCache(params.guildId);
  }

  async unfreezeStaff(params: {
    guildId: string;
    targetDiscordId: string;
    actorDiscordId: string;
  }): Promise<number> {
    const count = await this.store.unlockTarget({
      guildId: params.guildId,
      targetDiscordId: params.targetDiscordId,
      unlockedByDiscordId: params.actorDiscordId,
      now: new Date(),
    });
    this.invalidateCache(params.guildId);
    return count;
  }
}
