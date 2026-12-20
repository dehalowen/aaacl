import { describe, it, expect } from 'vitest';
import type { Prisma, StaffAuditLog } from '@prisma/client';
import { createLogger } from '../../src/shared/logger.js';
import {
  StaffAuditService,
  type AuditLogStore,
  type RecordAuditInput,
} from '../../src/modules/security/audit.service.js';
import { RbacService } from '../../src/modules/security/rbac.service.js';
import { CommandRegistry } from '../../src/bot/commands/registry.js';
import { HybridCommandRouter } from '../../src/bot/commands/router.js';
import type { CommandReplyPayload } from '../../src/bot/commands/types.js';
import { createPingCommand } from '../../src/bot/commands/builtins/ping.command.js';
import { createHelpCommand } from '../../src/bot/commands/builtins/help.command.js';
import { createStaffHealthCommand } from '../../src/bot/commands/builtins/staff-health.command.js';
import { createVerificationCommands } from '../../src/bot/commands/verification/verification.commands.js';
import { createEloCommands } from '../../src/bot/commands/elo/elo.commands.js';
import { createMatchCommands } from '../../src/bot/commands/matches/match.commands.js';
import { createPhase5Commands } from '../../src/bot/commands/moderation/moderation.commands.js';
import { createPhase6Commands } from '../../src/bot/commands/admin/admin.commands.js';
import { createSearchPanelCommand } from '../../src/modules/matches/smart-queue.discord.js';
import { createBattleCommands } from '../../src/modules/battles/battle.discord.js';
import type { SmartQueueService } from '../../src/modules/matches/smart-queue.service.js';
import type { BattleService } from '../../src/modules/battles/battle.service.js';
import type { RobloxVerificationService } from '../../src/modules/verification/verification.service.js';
import type { EloService } from '../../src/modules/elo/elo.service.js';
import type { MatchmakingService } from '../../src/modules/matches/matchmaking.service.js';
import type { TicketService } from '../../src/modules/tickets/ticket.service.js';
import type { ModerationService } from '../../src/modules/moderation/moderation.service.js';
import type { AdminService } from '../../src/modules/admin/admin.service.js';

function buildFullProductionRegistry(): CommandRegistry {
  const registry = new CommandRegistry();
  registry.registerMany([
    createPingCommand(() => 25),
    createHelpCommand(),
    createStaffHealthCommand({
      checkDatabase: async () => 'ok',
      getDiscordStatus: () => ({ ready: true, pingMs: 25, guilds: 1 }),
      getSchedulerStatus: () => ({ running: true, pendingJobs: 0 }),
    }),
    ...createVerificationCommands({} as RobloxVerificationService),
    ...createEloCommands({} as EloService),
    ...createMatchCommands({} as MatchmakingService),
    ...createPhase5Commands({
      ticketService: {} as TicketService,
      moderationService: {} as ModerationService,
    }),
    ...createPhase6Commands({} as AdminService),
    createSearchPanelCommand({
      smartQueue: {} as SmartQueueService,
      getClient: () => null,
      logger: createLogger({ level: 'silent' }),
    }),
    ...createBattleCommands({
      battleService: {} as BattleService,
      getClient: () => null,
    }),
  ]);
  return registry;
}

describe('Phase 6: 100% Command Parity, sensitiveStaffOnly Audit, Zero-Trust RBAC Matrix & Non-AI Copy Check', () => {
  const registry = buildFullProductionRegistry();
  const allCommands = registry.listAll();

  const auditStore: AuditLogStore = {
    async create(entry: RecordAuditInput): Promise<StaffAuditLog> {
      return {
        id: 'aud_matrix',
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
    },
    async countRecentAllowedPenalties() {
      return 0;
    },
  };

  const logger = createLogger({ level: 'silent' });
  const auditService = new StaffAuditService(auditStore, logger);
  const rbacService = new RbacService(auditService);

  const router = new HybridCommandRouter({
    registry,
    rbacService,
    logger,
    loadGuildContext: async (guildId) => ({
      guildId,
      commandPrefix: '?',
      rbacPolicy: {
        guildId,
        founderIds: ['founder_1'],
        moderatorRoleIds: ['role_mod'],
        modMaxPenaltiesPerHour: 5,
      },
      staffChannelIds: new Set(['chan_staff_locked']),
    }),
    isPlayerVerified: async (_g, discordId) => discordId === 'verified_player',
  });

  it('registers the complete AACL command suite and builds valid Discord slash command payloads with 100% / and ? parity', () => {
    expect(allCommands.length).toBeGreaterThanOrEqual(30);

    // Every registered command resolves via registry and produces valid Discord SlashCommandBuilder JSON
    const slashPayloads = registry.buildSlashCommandPayloads();
    expect(slashPayloads).toHaveLength(allCommands.length);

    for (const cmd of allCommands) {
      expect(registry.resolve(cmd.name)).toBe(cmd);

      // Verify Discord API rule: required options must ALWAYS precede optional options
      const checkOptionOrder = (opts: readonly { required?: boolean }[] = []) => {
        let seenOptional = false;
        for (const opt of opts) {
          if (opt.required) {
            expect(seenOptional).toBe(false);
          } else {
            seenOptional = true;
          }
        }
      };

      checkOptionOrder(cmd.options);
      for (const sub of cmd.subcommands ?? []) {
        checkOptionOrder(sub.options);
      }
    }
  });

  it('enforces sensitiveStaffOnly: true on EVERY sensitive Moderator and Founder command and blocks ? in public channels', async () => {
    // /battle-create is deliberately usable in public/battle channels to post lobbies
    const publicLobbyExceptions = new Set(['battle-create']);
    const staffCommands = allCommands.filter(
      (c) =>
        (c.accessLevel === 'MODERATOR' || c.accessLevel === 'FOUNDER') &&
        !publicLobbyExceptions.has(c.name),
    );
    expect(staffCommands.length).toBeGreaterThanOrEqual(15);

    for (const cmd of staffCommands) {
      expect(cmd.sensitiveStaffOnly).toBe(true);

      const prefixTokens =
        cmd.subcommands && cmd.subcommands.length > 0
          ? [cmd.subcommands[0]!.name]
          : [];

      const replies: CommandReplyPayload[] = [];
      const res = await router.route({
        source: 'prefix',
        guildId: 'guild_audit',
        channelId: 'chan_public_general',
        actorDiscordId: 'founder_1',
        actorRoleIds: [],
        commandName: cmd.name,
        prefixTokens,
        reply: async (p) => {
          replies.push(p);
        },
      });

      expect(res.executed).toBe(false);
      expect(res.blockedReason).toBe(
        'SENSITIVE_STAFF_PREFIX_PUBLIC_CHANNEL_BLOCKED',
      );
    }
  });

  it('enforces Zero-Trust RBAC privilege escalation matrix across Unverified, Verified, Moderator, and Founder', async () => {
    const founderOnlyCommands = allCommands.filter((c) => c.accessLevel === 'FOUNDER');
    const modCommands = allCommands.filter((c) => c.accessLevel === 'MODERATOR');
    const verifiedCommands = allCommands.filter((c) => c.accessLevel === 'VERIFIED_PLAYER');

    // 1. Unverified player blocked from all VERIFIED_PLAYER, MODERATOR, and FOUNDER commands
    for (const cmd of verifiedCommands) {
      const res = await router.route({
        source: 'slash',
        guildId: 'guild_audit',
        channelId: 'chan_public',
        actorDiscordId: 'unverified_user',
        actorRoleIds: [],
        commandName: cmd.name,
        subcommandName: cmd.subcommands?.[0]?.name,
        slashArgs: {},
        reply: async () => undefined,
      });
      expect(res.executed).toBe(false);
      expect(res.blockedReason).toBe('VERIFICATION_REQUIRED');
    }

    // 2. Verified player blocked from all MODERATOR and FOUNDER commands
    for (const cmd of [...modCommands, ...founderOnlyCommands]) {
      const res = await router.route({
        source: 'slash',
        guildId: 'guild_audit',
        channelId: 'chan_public',
        actorDiscordId: 'verified_player',
        actorRoleIds: [],
        commandName: cmd.name,
        subcommandName: cmd.subcommands?.[0]?.name,
        slashArgs: {},
        reply: async () => undefined,
      });
      expect(res.executed).toBe(false);
      expect(res.blockedReason).toBe('INSUFFICIENT_STAFF_PERMISSIONS');
    }

    // 3. Moderator blocked from all FOUNDER-only commands
    for (const cmd of founderOnlyCommands) {
      const res = await router.route({
        source: 'slash',
        guildId: 'guild_audit',
        channelId: 'chan_staff_locked',
        actorDiscordId: 'mod_user',
        actorRoleIds: ['role_mod'],
        commandName: cmd.name,
        subcommandName: cmd.subcommands?.[0]?.name,
        slashArgs: {},
        reply: async () => undefined,
      });
      expect(res.executed).toBe(false);
      expect(res.blockedReason).toBe('INSUFFICIENT_STAFF_PERMISSIONS');
    }
  });

  it('passes non-AI copy sanity check across all registered command, subcommand, and option descriptions', () => {
    const forbiddenPatterns = [
      /\bcertainly\b/i,
      /\bkindly\b/i,
      /\bplease note\b/i,
      /\bsuccessfully\b/i,
      /—/,
    ];

    for (const cmd of allCommands) {
      const texts: string[] = [cmd.description];
      for (const opt of cmd.options ?? []) texts.push(opt.description);
      for (const sub of cmd.subcommands ?? []) {
        texts.push(sub.description);
        for (const opt of sub.options ?? []) texts.push(opt.description);
      }

      for (const text of texts) {
        for (const pattern of forbiddenPatterns) {
          expect(text, `Command "${cmd.name}" description violated non-AI rule: "${text}"`).not.toMatch(pattern);
        }
      }
    }
  });
});
