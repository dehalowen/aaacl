import { describe, it, expect, beforeEach } from 'vitest';
import type { Prisma, StaffAuditLog } from '@prisma/client';
import { createLogger } from '../../src/shared/logger.js';
import {
  AuthorizationError,
  RateLimitError,
  ValidationError,
} from '../../src/shared/errors.js';
import {
  StaffAuditService,
  type AuditLogStore,
  type RecordAuditInput,
} from '../../src/modules/security/audit.service.js';
import {
  RbacService,
  type RbacGuildPolicy,
} from '../../src/modules/security/rbac.service.js';

class InMemoryAuditLogStore implements AuditLogStore {
  public entries: StaffAuditLog[] = [];
  private seq = 1;

  async create(entry: RecordAuditInput): Promise<StaffAuditLog> {
    const saved: StaffAuditLog = {
      id: `audit_${this.seq++}`,
      guildId: entry.guildId,
      actorDiscordId: entry.actorDiscordId,
      actorRoleLevel: entry.actorRoleLevel,
      action: entry.action,
      isPenaltyAction: entry.isPenaltyAction ?? false,
      targetDiscordId: entry.targetDiscordId ?? null,
      targetEntityId: entry.targetEntityId ?? null,
      reason: entry.reason,
      allowed: entry.allowed,
      metadataJson: (entry.metadata ?? null) as Prisma.JsonValue,
      createdAt: new Date(),
    };
    this.entries.push(saved);
    return saved;
  }

  async countRecentAllowedPenalties(
    guildId: string,
    actorDiscordId: string,
    since: Date,
  ): Promise<number> {
    return this.entries.filter(
      (e) =>
        e.guildId === guildId &&
        e.actorDiscordId === actorDiscordId &&
        e.isPenaltyAction &&
        e.allowed &&
        e.createdAt >= since,
    ).length;
  }
}

describe('Phase 1: Zero-Trust RBAC, Hierarchy & Per-Mod Rate Limiting', () => {
  const policy: RbacGuildPolicy = {
    guildId: 'guild_1',
    founderIds: ['founder_1', 'founder_2'],
    moderatorRoleIds: ['role_mod'],
    modMaxPenaltiesPerHour: 3,
  };

  let store: InMemoryAuditLogStore;
  let auditService: StaffAuditService;
  let rbac: RbacService;

  beforeEach(() => {
    store = new InMemoryAuditLogStore();
    auditService = new StaffAuditService(store, createLogger({ level: 'silent' }));
    rbac = new RbacService(auditService);
  });

  it('resolves Founder, Moderator, and Player strictly via bot-only policy', () => {
    expect(
      rbac.resolveRoleLevel(policy, { discordId: 'founder_1', roleIds: [] }),
    ).toBe('FOUNDER');
    expect(
      rbac.resolveRoleLevel(policy, { discordId: 'mod_1', roleIds: ['role_mod'] }),
    ).toBe('MODERATOR');
    expect(
      rbac.resolveRoleLevel(policy, { discordId: 'player_1', roleIds: ['some_other_role'] }),
    ).toBe('PLAYER');
  });

  it('blocks Moderators from sanctioning Founders and logs immutable denied audit entry', async () => {
    await expect(
      rbac.assertCanSanctionTarget({
        policy,
        actor: { discordId: 'mod_1', roleIds: ['role_mod'] },
        target: { discordId: 'founder_1', roleIds: [] },
        action: 'queue-ban',
        reason: 'Attempted unauthorized founder ban',
      }),
    ).rejects.toThrowError(AuthorizationError);

    expect(store.entries).toHaveLength(1);
    expect(store.entries[0]?.allowed).toBe(false);
    expect(store.entries[0]?.actorDiscordId).toBe('mod_1');
    expect(store.entries[0]?.targetDiscordId).toBe('founder_1');
  });

  it('blocks Moderators from sanctioning equal-rank Moderators or themselves', async () => {
    await expect(
      rbac.assertCanSanctionTarget({
        policy,
        actor: { discordId: 'mod_1', roleIds: ['role_mod'] },
        target: { discordId: 'mod_2', roleIds: ['role_mod'] },
        action: 'queue-ban',
        reason: 'Trying to ban another mod',
      }),
    ).rejects.toThrowError(AuthorizationError);

    await expect(
      rbac.assertCanSanctionTarget({
        policy,
        actor: { discordId: 'mod_1', roleIds: ['role_mod'] },
        target: { discordId: 'mod_1', roleIds: ['role_mod'] },
        action: 'queue-ban',
        reason: 'Self sanction attempt',
      }),
    ).rejects.toThrowError(AuthorizationError);

    expect(store.entries.filter((e) => !e.allowed)).toHaveLength(2);
  });

  it('blocks Founders from sanctioning the other Founder while allowing sanction of Mods and Players', async () => {
    await expect(
      rbac.assertCanSanctionTarget({
        policy,
        actor: { discordId: 'founder_1', roleIds: [] },
        target: { discordId: 'founder_2', roleIds: [] },
        action: 'queue-ban',
        reason: 'Co-founder protection test',
      }),
    ).rejects.toThrowError(AuthorizationError);

    const modResult = await rbac.assertCanSanctionTarget({
      policy,
      actor: { discordId: 'founder_1', roleIds: [] },
      target: { discordId: 'mod_1', roleIds: ['role_mod'] },
      action: 'queue-ban',
      reason: 'Rogue moderator penalty',
    });
    expect(modResult.actorLevel).toBe('FOUNDER');
    expect(modResult.targetLevel).toBe('MODERATOR');
  });

  it('enforces mandatory reason length for staff actions', async () => {
    await expect(
      rbac.assertCanSanctionTarget({
        policy,
        actor: { discordId: 'mod_1', roleIds: ['role_mod'] },
        target: { discordId: 'player_1', roleIds: [] },
        action: 'queue-ban',
        reason: 'no',
      }),
    ).rejects.toThrowError(ValidationError);
  });

  it('enforces per-moderator hourly penalty rate limit while keeping Founders exempt', async () => {
    for (let i = 0; i < 3; i += 1) {
      await rbac.assertCanSanctionTarget({
        policy,
        actor: { discordId: 'mod_1', roleIds: ['role_mod'] },
        target: { discordId: `player_${i}`, roleIds: [] },
        action: 'queue-ban',
        reason: `Repeated leaving offense #${i + 1}`,
        isPenaltyAction: true,
      });

      await auditService.record({
        guildId: policy.guildId,
        actorDiscordId: 'mod_1',
        actorRoleLevel: 'MODERATOR',
        action: 'queue-ban',
        isPenaltyAction: true,
        targetDiscordId: `player_${i}`,
        reason: `Repeated leaving offense #${i + 1}`,
        allowed: true,
      });
    }

    // 4th penalty within 1 hour exceeds modMaxPenaltiesPerHour (3)
    await expect(
      rbac.assertCanSanctionTarget({
        policy,
        actor: { discordId: 'mod_1', roleIds: ['role_mod'] },
        target: { discordId: 'player_4', roleIds: [] },
        action: 'queue-ban',
        reason: 'Fourth penalty in same hour',
        isPenaltyAction: true,
      }),
    ).rejects.toThrowError(RateLimitError);

    // Founder is not blocked by moderator rate limit
    const founderCheck = await rbac.assertCanSanctionTarget({
      policy,
      actor: { discordId: 'founder_1', roleIds: [] },
      target: { discordId: 'player_4', roleIds: [] },
      action: 'queue-ban',
      reason: 'Founder override sanction',
      isPenaltyAction: true,
    });
    expect(founderCheck.actorLevel).toBe('FOUNDER');
  });
});
