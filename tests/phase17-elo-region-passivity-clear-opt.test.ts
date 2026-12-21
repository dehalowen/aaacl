import { describe, expect, it, vi } from 'vitest';
import pino from 'pino';
import type { PrismaClient } from '@prisma/client';
import {
  ANTI_STALLING_RULE_SHORT,
  CROSS_REGION_HOST_RULE,
  canChangeRegion,
  computeChessQueueWindow,
  getPingRing,
  scoreQueueCandidate,
} from '../src/modules/matches/region.utils.js';
import { createRegionCommand } from '../src/bot/commands/matches/region.command.js';
import { ClearMessagesService } from '../src/modules/moderation/clear.service.js';
import { RbacService } from '../src/modules/security/rbac.service.js';
import { StaffAuditService } from '../src/modules/security/audit.service.js';
import { PrismaGuildConfigService } from '../src/modules/guild/guild-config.service.js';

const silentLogger = pino({ enabled: false });

describe('Phase 17: Chess.com ELO + Regional Matchmaking, Anti-Stalling, Deep /clear & Bounded Cache', () => {
  it('computes ping-ring adjacency, density-aware Chess.com windows, and candidate scores accurately', () => {
    expect(getPingRing('EU', 'EU')).toBe(0);
    expect(getPingRing('EU', 'NA_E')).toBe(1);
    expect(getPingRing('EU', 'OCE')).toBe(2);
    expect(getPingRing('ASIA', 'OCE')).toBe(1);

    // Crowded (>= 6) keeps tighter window at 10s
    const crowded10 = computeChessQueueWindow({ waitedSeconds: 10, queueSize: 8, regionMode: 'BALANCED' });
    expect(crowded10.maxEloDiff).toBe(50);
    expect(crowded10.allowRing1).toBe(false);

    // Low-pop (< 6) expands faster at 20s and allows Ring 1 in BALANCED
    const low20 = computeChessQueueWindow({ waitedSeconds: 20, queueSize: 3, regionMode: 'BALANCED' });
    expect(low20.maxEloDiff).toBe(150);
    expect(low20.allowRing1).toBe(true);

    // STRICT never opens Ring 1 automatically
    const strict120 = computeChessQueueWindow({ waitedSeconds: 120, queueSize: 3, regionMode: 'STRICT' });
    expect(strict120.allowRing1).toBe(false);

    // 150s+ low-pop prompts user instead of dumping into Ring 2
    const prompt160 = computeChessQueueWindow({ waitedSeconds: 160, queueSize: 3, regionMode: 'BALANCED' });
    expect(prompt160.needsExpandPrompt).toBe(true);
    expect(prompt160.allowGlobal).toBe(false);

    // Same-region close ELO beats cross-region
    const localScore = scoreQueueCandidate({ eloA: 1200, eloB: 1240, regionA: 'EU', regionB: 'EU' });
    const crossScore = scoreQueueCandidate({ eloA: 1200, eloB: 1210, regionA: 'EU', regionB: 'NA_E' });
    expect(localScore).toBeLessThan(crossScore);
  });

  it('enforces 7-day region change cooldown while allowing mode toggles and Owner/Founder bypass', async () => {
    const recent = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000);
    expect(canChangeRegion({ existingRegion: 'EU', regionUpdatedAt: recent }).allowed).toBe(false);
    expect(
      canChangeRegion({ existingRegion: 'EU', regionUpdatedAt: recent, bypassCooldown: true }).allowed,
    ).toBe(true);

    const saveProfileRegion = vi.fn().mockResolvedValue(undefined);
    const cmd = createRegionCommand({
      getProfileRegion: async () => ({
        region: 'EU',
        regionMode: 'BALANCED',
        regionUpdatedAt: recent,
      }),
      saveProfileRegion,
    });
    const replies: Array<{ content?: string }> = [];
    await cmd.execute!({
      source: 'slash',
      guildId: 'g1',
      channelId: 'c1',
      actorDiscordId: 'u1',
      actorRoleIds: [],
      actorLevel: 'PLAYER',
      commandName: 'region',
      args: { region: 'NA_E', mode: 'STRICT' },
      rawPrefixArgs: [],
      reply: async (p) => { replies.push(p); },
    });
    expect(replies[0]?.content).toContain('7-day cooldown');
    expect(saveProfileRegion).toHaveBeenCalledWith(
      expect.objectContaining({ regionMode: 'STRICT', updateTimestamp: false }),
    );
  });

  it('exports concise anti-stalling and cross-region host rules', () => {
    expect(ANTI_STALLING_RULE_SHORT).toContain('No Extreme Passivity / Full-Map Running');
    expect(CROSS_REGION_HOST_RULE).toContain('Round 1');
    expect(CROSS_REGION_HOST_RULE).toContain('Round 2');
  });

  it('hybrid /clear purges both <14d bulk and >=14d deep messages, skips 10008, and releases lock in finally', async () => {
    const now = Date.now();
    const auditRecord = vi.fn().mockResolvedValue(undefined);
    const audit = new StaffAuditService(
      {
        create: auditRecord,
        countRecentAllowedPenalties: async () => 0,
      },
      silentLogger,
    );
    const rbac = new RbacService(audit, []);
    const service = new ClearMessagesService(
      rbac,
      audit,
      async (guildId) => ({
        guildId,
        founderIds: ['owner1'],
        moderatorRoleIds: ['mod1'],
        modMaxPenaltiesPerHour: 5,
      }),
      silentLogger,
      { batchPauseMs: 0 },
    );

    const oldTs = now - 20 * 24 * 60 * 60 * 1000;
    const bulkDeleteIds = vi.fn().mockResolvedValue(1);
    const deleteSingleId = vi
      .fn()
      .mockResolvedValueOnce(true)
      .mockRejectedValueOnce({ code: 10008 }); // already deleted -> skip gracefully

    const res = await service.executeBulkClear(
      {
        guildId: 'g1',
        channelId: 'ch1',
        actor: { discordId: 'owner1', roleIds: [] },
        amount: 3,
        now: new Date(now),
      },
      {
        channelId: 'ch1',
        channelName: '#general',
        checkBotPermissions: async () => ({ hasManageMessages: true, hasReadHistory: true }),
        fetchMessages: async () => [
          { id: 'm_new', createdTimestamp: now - 1000, pinned: false, authorId: 'u1', authorIsBot: false },
          { id: 'm_old_1', createdTimestamp: oldTs, pinned: false, authorId: 'u1', authorIsBot: false },
          { id: 'm_old_2', createdTimestamp: oldTs - 1000, pinned: false, authorId: 'u1', authorIsBot: false },
        ],
        bulkDeleteIds,
        deleteSingleId,
      },
    );

    expect(bulkDeleteIds).toHaveBeenCalledWith(['m_new']);
    expect(deleteSingleId).toHaveBeenCalledTimes(2);
    expect(res.bulkDeletedCount).toBe(1);
    expect(res.deepDeletedCount).toBe(1);
    expect(res.deletedCount).toBe(2);
    expect(service.isChannelClearActive('ch1')).toBe(false);
    expect(auditRecord).toHaveBeenCalledOnce();
  });

  it('bounded GuildConfig TTL cache serves repeat reads and invalidates immediately on update', async () => {
    const findUnique = vi.fn().mockResolvedValue({ guildId: 'g1', commandPrefix: '?' });
    const mockPrisma = {
      guildConfig: { findUnique },
    } as unknown as PrismaClient;

    const svc = new PrismaGuildConfigService(mockPrisma, [], '?', 30_000);
    await svc.findByGuildId('g1');
    await svc.findByGuildId('g1');
    expect(findUnique).toHaveBeenCalledTimes(1);

    svc.invalidateCache('g1');
    await svc.findByGuildId('g1');
    expect(findUnique).toHaveBeenCalledTimes(2);
  });
});
