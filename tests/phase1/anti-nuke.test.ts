import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { AntiNukeEventType, SecurityAlertEvent } from '@prisma/client';
import { createLogger } from '../../src/shared/logger.js';
import {
  AntiNukeWatchdogService,
  type AntiNukeGuildPolicy,
  type AntiNukeNotifier,
  type SecurityAlertStore,
} from '../../src/modules/security/anti-nuke.service.js';

class InMemorySecurityAlertStore implements SecurityAlertStore {
  public events: SecurityAlertEvent[] = [];
  private seq = 1;

  async create(input: {
    guildId: string;
    eventType: AntiNukeEventType;
    executorDiscordId: string | null;
    targetId: string | null;
    details: string;
    countInWindow: number;
    lockdownTriggered: boolean;
  }): Promise<SecurityAlertEvent> {
    const saved: SecurityAlertEvent = {
      id: `sec_${this.seq++}`,
      ...input,
      createdAt: new Date(),
    };
    this.events.push(saved);
    return saved;
  }
}

describe('Phase 1: Anti-Nuke Watchdog (AuditLog Monitor)', () => {
  const basePolicy: AntiNukeGuildPolicy = {
    guildId: 'guild_1',
    founderIds: ['founder_1', 'founder_2'],
    staffSecurityAlertsChannelId: 'chan_sec_alerts',
    antiNukeEnabled: true,
    antiNukeLockdownEnabled: false,
    antiNukeWindowSeconds: 60,
    antiNukeDeleteThreshold: 3,
    antiNukeBanKickThreshold: 3,
    antiNukeWebhookThreshold: 2,
  };

  let store: InMemorySecurityAlertStore;
  let notifier: AntiNukeNotifier;
  let notifyChannelSpy: ReturnType<typeof vi.fn>;
  let dmFoundersSpy: ReturnType<typeof vi.fn>;
  let lockdownSpy: ReturnType<typeof vi.fn>;
  let watchdog: AntiNukeWatchdogService;

  beforeEach(() => {
    store = new InMemorySecurityAlertStore();
    notifyChannelSpy = vi.fn(async () => undefined);
    dmFoundersSpy = vi.fn(async () => undefined);
    lockdownSpy = vi.fn(async () => undefined);
    notifier = {
      notifySecurityChannel: notifyChannelSpy,
      dmFounders: dmFoundersSpy,
      triggerLockdown: lockdownSpy,
    };
    watchdog = new AntiNukeWatchdogService(
      store,
      notifier,
      createLogger({ level: 'silent' }),
      'bot_self_id',
    );
  });

  it('triggers security alert and DMs both Founders on rapid channel/role deletions', async () => {
    const t0 = new Date('2026-12-07T12:00:00Z');

    const r1 = await watchdog.observeEvent(basePolicy, {
      guildId: 'guild_1',
      eventType: 'CHANNEL_DELETE',
      executorDiscordId: 'attacker_1',
      targetId: 'ch_1',
      details: 'Deleted #general',
      occurredAt: t0,
    });
    expect(r1.triggered).toBe(false);

    const r2 = await watchdog.observeEvent(basePolicy, {
      guildId: 'guild_1',
      eventType: 'ROLE_DELETE',
      executorDiscordId: 'attacker_1',
      targetId: 'role_1',
      details: 'Deleted @Skilled',
      occurredAt: new Date(t0.getTime() + 5_000),
    });
    expect(r2.triggered).toBe(false);

    const r3 = await watchdog.observeEvent(basePolicy, {
      guildId: 'guild_1',
      eventType: 'CHANNEL_DELETE',
      executorDiscordId: 'attacker_1',
      targetId: 'ch_2',
      details: 'Deleted #1vs1-search',
      occurredAt: new Date(t0.getTime() + 10_000),
    });

    expect(r3.triggered).toBe(true);
    expect(r3.countInWindow).toBe(3);
    expect(r3.lockdownTriggered).toBe(false);
    expect(store.events).toHaveLength(1);
    expect(notifyChannelSpy).toHaveBeenCalledTimes(1);
    expect(notifyChannelSpy).toHaveBeenCalledWith(
      'guild_1',
      'chan_sec_alerts',
      expect.stringContaining('CHANNEL_DELETE'),
    );
    expect(dmFoundersSpy).toHaveBeenCalledWith(
      ['founder_1', 'founder_2'],
      expect.stringContaining('attacker_1'),
    );
    expect(lockdownSpy).not.toHaveBeenCalled();
  });

  it('triggers optional lockdown mode when antiNukeLockdownEnabled is true', async () => {
    const lockdownPolicy: AntiNukeGuildPolicy = {
      ...basePolicy,
      antiNukeLockdownEnabled: true,
      antiNukeWebhookThreshold: 1,
    };

    const res = await watchdog.observeEvent(lockdownPolicy, {
      guildId: 'guild_1',
      eventType: 'WEBHOOK_CREATE',
      executorDiscordId: 'attacker_2',
      targetId: 'ch_9',
      details: 'Unauthorized webhook created',
    });

    expect(res.triggered).toBe(true);
    expect(res.lockdownTriggered).toBe(true);
    expect(lockdownSpy).toHaveBeenCalledTimes(1);
  });

  it('ignores actions performed by the bot itself and expires old events outside sliding window', async () => {
    const selfRes = await watchdog.observeEvent(
      { ...basePolicy, antiNukeDeleteThreshold: 1 },
      {
        guildId: 'guild_1',
        eventType: 'CHANNEL_DELETE',
        executorDiscordId: 'bot_self_id',
        targetId: 'ch_1',
        details: 'Bot cleanup',
      },
    );
    expect(selfRes.triggered).toBe(false);

    const t0 = new Date('2026-12-07T12:00:00Z');
    await watchdog.observeEvent(basePolicy, {
      guildId: 'guild_1',
      eventType: 'MEMBER_BAN',
      executorDiscordId: 'actor_x',
      targetId: 'u1',
      details: 'Ban 1',
      occurredAt: t0,
    });
    await watchdog.observeEvent(basePolicy, {
      guildId: 'guild_1',
      eventType: 'MEMBER_KICK',
      executorDiscordId: 'actor_x',
      targetId: 'u2',
      details: 'Kick 2',
      occurredAt: new Date(t0.getTime() + 10_000),
    });
    // 90 seconds later -> prior 2 events expired beyond 60s window
    const afterWindow = await watchdog.observeEvent(basePolicy, {
      guildId: 'guild_1',
      eventType: 'MEMBER_BAN',
      executorDiscordId: 'actor_x',
      targetId: 'u3',
      details: 'Ban 3',
      occurredAt: new Date(t0.getTime() + 90_000),
    });
    expect(afterWindow.triggered).toBe(false);
    expect(afterWindow.countInWindow).toBe(1);
  });
});
