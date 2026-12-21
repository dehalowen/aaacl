import 'dotenv/config';
import { pathToFileURL } from 'node:url';
import { REST, Routes } from 'discord.js';
import type { Logger } from 'pino';
import { parseEnv } from '../config/env.js';
import { createLogger } from '../shared/logger.js';
import { CommandRegistry } from './commands/registry.js';
import { createPingCommand } from './commands/builtins/ping.command.js';
import { createHelpCommand } from './commands/builtins/help.command.js';
import { createStaffHealthCommand } from './commands/builtins/staff-health.command.js';
import { createLaunchCheckCommand } from './commands/builtins/launch-check.command.js';
import { createVerificationCommands } from './commands/verification/verification.commands.js';
import { createEloCommands } from './commands/elo/elo.commands.js';
import { createMatchCommands } from './commands/matches/match.commands.js';
import { createMatchLookupCommand } from './commands/matches/match-lookup.command.js';
import { createRegionCommand } from './commands/matches/region.command.js';
import { createPhase5Commands } from './commands/moderation/moderation.commands.js';
import { createPhase6Commands } from './commands/admin/admin.commands.js';
import { createSearchPanelCommand } from '../modules/matches/smart-queue.discord.js';
import { createBattleCommands } from '../modules/battles/battle.discord.js';
import { createTicketPanelCommand } from '../modules/tickets/ticket-discord.handlers.js';
import { createTicket1v1CloseCommand } from '../modules/tickets/ticket1v1close.discord.js';
import { createQuarantineSyncCommand } from '../modules/security/quarantine-sync.service.js';
import {
  DuelChallengeManager,
  createDirectDuelCommand,
} from '../modules/matches/duel.discord.js';
import {
  createClearCommand,
  type ClearMessagesService,
} from '../modules/moderation/clear.service.js';
import { createPhase20Commands } from '../modules/moderation/staff-moderation.commands.js';
import type { SmartQueueService } from '../modules/matches/smart-queue.service.js';
import type { BattleService } from '../modules/battles/battle.service.js';
import type { RobloxVerificationService } from '../modules/verification/verification.service.js';
import type { EloService } from '../modules/elo/elo.service.js';
import type { MatchmakingService } from '../modules/matches/matchmaking.service.js';
import type { TicketService } from '../modules/tickets/ticket.service.js';
import type { ModerationService } from '../modules/moderation/moderation.service.js';
import type { AdminService } from '../modules/admin/admin.service.js';

export interface DeployCommandsOptions {
  token: string;
  clientId: string;
  guildId?: string;
  registry: CommandRegistry;
  logger: Logger;
}

export async function deploySlashCommands(
  options: DeployCommandsOptions,
): Promise<number> {
  const { token, clientId, guildId, registry, logger } = options;
  const payload = registry.buildSlashCommandPayloads();
  const rest = new REST({ version: '10' }).setToken(token);

  if (guildId && guildId.trim().length > 0) {
    await rest.put(Routes.applicationGuildCommands(clientId, guildId), {
      body: payload,
    });
    logger.info(
      { guildId, count: payload.length },
      'Deployed guild slash commands',
    );
  } else {
    await rest.put(Routes.applicationCommands(clientId), {
      body: payload,
    });
    logger.info({ count: payload.length }, 'Deployed global slash commands');
  }

  return payload.length;
}

async function runCli(): Promise<void> {
  const env = parseEnv();
  const logger = createLogger({ level: env.LOG_LEVEL });
  if (!env.DISCORD_BOT_TOKEN || !env.DISCORD_CLIENT_ID) {
    throw new Error('DISCORD_BOT_TOKEN and DISCORD_CLIENT_ID are required to deploy commands.');
  }

  const registry = new CommandRegistry();
  registry.registerMany([
    createPingCommand(() => null),
    createHelpCommand(),
    createStaffHealthCommand({
      checkDatabase: async () => 'ok',
      getDiscordStatus: () => ({ ready: false, pingMs: null, guilds: 0 }),
      getSchedulerStatus: () => ({ running: false }),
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
      logger,
    }),
    ...createBattleCommands({
      battleService: {} as BattleService,
      getClient: () => null,
    }),
    createClearCommand({
      clearService: {} as ClearMessagesService,
      getClient: () => null,
    }),
    createTicketPanelCommand({
      getClient: () => null,
      logger,
    }),
    createQuarantineSyncCommand({
      getClient: () => null,
      rbacService: {} as never,
      auditService: {} as never,
      loadPolicy: async () => ({
        rbacPolicy: {} as never,
        config: {
          quarantinedRoleId: null,
          rulesChannelId: null,
          doNotTypeChannelId: null,
        },
      }),
      saveConfig: async () => undefined,
      logger,
    }),
    createTicket1v1CloseCommand({
      prisma: {} as never,
      rbacService: {} as never,
      auditService: {} as never,
      loadPolicy: async () => ({} as never),
    }),
    createLaunchCheckCommand({
      getClient: () => null,
      loadGuildData: async () => ({
        config: {} as never,
        ranks: [],
        stuckMatchesCount: 0,
        disputedMatchesCount: 0,
        openTicketsCount: 0,
      }),
      getPortalStatus: () => ({
        verifyMode: 'oauth',
        oauthConfigured: true,
        publicBaseUrl: 'https://aacl-bot.onrender.com',
      }),
    }),
    createMatchLookupCommand({
      loadMatchDossier: async () => null,
      autocompleteMatches: async () => [],
    }),
    createRegionCommand({
      getProfileRegion: async () => null,
      saveProfileRegion: async () => undefined,
    }),
    createDirectDuelCommand({
      matchmakingService: {} as MatchmakingService,
      duelManager: new DuelChallengeManager(),
      getClient: () => null,
      validateDuelPair: async () => ({
        abilityList: [],
        eloA: 1000,
        matchesPlayedA: 0,
        eloB: 1000,
        matchesPlayedB: 0,
        priorMatches24h: 0,
      }),
      logger,
    }),
    ...createPhase20Commands({
      getClient: () => null,
      warningService: {} as never,
      securityShield: {} as never,
      auditService: {} as never,
      loadStaffPolicy: async () => ({
        founderIds: [],
        moderatorRoleIds: [],
        quarantineRoleId: null,
        prefix: '?',
      }),
      logger,
    }),
  ]);

  await deploySlashCommands({
    token: env.DISCORD_BOT_TOKEN,
    clientId: env.DISCORD_CLIENT_ID,
    guildId: env.DISCORD_GUILD_ID || undefined,
    registry,
    logger,
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  void runCli().catch((err) => {
    console.error('Failed to deploy slash commands:', err);
    process.exit(1);
  });
}

