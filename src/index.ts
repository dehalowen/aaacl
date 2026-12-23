import 'dotenv/config';
import {
  AuditLogEvent,
  EmbedBuilder,
  MessageFlags,
  PermissionFlagsBits,
  type TextBasedChannel,
} from 'discord.js';
import { parseEnv, resolveRobloxRedirectUri } from './config/env.js';
import {
  AuthorizationError,
  ConflictError,
  ValidationError,
} from './shared/errors.js';
import { createLogger } from './shared/logger.js';
import { redactSecrets } from './shared/secret-redactor.js';
import { disconnectPrisma, getPrismaClient } from './db/prisma.js';
import {
  PrismaGuildConfigService,
  resolveQuarantineRoleId,
} from './modules/guild/guild-config.service.js';
import {
  PrismaAuditLogStore,
  StaffAuditService,
} from './modules/security/audit.service.js';
import { RbacService } from './modules/security/rbac.service.js';
import {
  AntiNukeWatchdogService,
  PrismaSecurityAlertStore,
  bindAntiNukeListeners,
} from './modules/security/anti-nuke.service.js';
import {
  AntiRaidService,
  bindAntiRaidListeners,
  createDiscordAntiRaidActions,
  type AntiRaidDiscordActions,
  type AntiRaidGuildPolicy,
} from './modules/security/anti-raid.service.js';
import { bindSilentMessageLogger } from './modules/security/message-log.service.js';
import {
  bindQuarantineChannelCreateListener,
  createQuarantineSyncCommand,
} from './modules/security/quarantine-sync.service.js';
import {
  PrismaTicketLogStore,
  TicketLogService,
  bindTicketMessageLogListeners,
} from './modules/tickets/ticket-log.service.js';
import {
  buildTicket1v1CloseButtons,
  createTicket1v1CloseCommand,
  handleTicket1v1CloseButtonInteraction,
} from './modules/tickets/ticket1v1close.discord.js';
import {
  JobSchedulerService,
  PrismaScheduledJobStore,
} from './modules/scheduler/job-scheduler.service.js';
import { HttpRobloxOAuthClient } from './modules/verification/roblox-oidc.client.js';
import { PrismaVerificationStore } from './modules/verification/verification.store.js';
import {
  RobloxVerificationService,
  type VerificationRoleSync,
} from './modules/verification/verification.service.js';
import {
  bindWelcomeMemberListener,
  createDiscordVerificationRoleSync,
  handleVerificationButtonInteraction,
  handleVerificationModalSubmit,
} from './modules/verification/verification-discord.handlers.js';
import {
  RankSyncService,
  createDiscordMemberRoleAdapter,
  type DiscordMemberRoleAdapter,
} from './modules/elo/rank-sync.service.js';
import {
  StreakService,
  createDiscordStreakPublisher,
  type StreakChannelPublisher,
} from './modules/streaks/streak.service.js';
import { PrismaEloStore } from './modules/elo/elo.store.js';
import { EloService } from './modules/elo/elo.service.js';
import { CommandRegistry } from './bot/commands/registry.js';
import { HybridCommandRouter } from './bot/commands/router.js';
import { createPingCommand } from './bot/commands/builtins/ping.command.js';
import { createHelpCommand } from './bot/commands/builtins/help.command.js';
import { createStaffHealthCommand } from './bot/commands/builtins/staff-health.command.js';
import { createLaunchCheckCommand } from './bot/commands/builtins/launch-check.command.js';
import { createVerificationCommands } from './bot/commands/verification/verification.commands.js';
import {
  createEloCommands,
  handleLeaderboardButtonInteraction,
} from './bot/commands/elo/elo.commands.js';
import { PrismaMatchStore } from './modules/matches/match.store.js';
import {
  MatchmakingService,
  type MatchGuildPolicy,
} from './modules/matches/matchmaking.service.js';
import {
  DuelChallengeManager,
  createDirectDuelCommand,
  handleDuelButtonInteraction,
} from './modules/matches/duel.discord.js';
import { AAL_BRAND } from './http/portal/aal-brand.js';
import {
  archiveMatchThreadSafe,
  handleMatchButtonInteraction,
  handleMatchClipModalSubmit,
  handleMatchDisconnectModalSubmit,
  provisionPrivateMatchThread,
} from './modules/matches/match-discord.handlers.js';
import {
  buildSearchRequestButtons,
  buildSearchRequestEmbed,
} from './modules/matches/match-embeds.js';
import {
  PrismaSmartQueueStore,
  SmartQueueService,
} from './modules/matches/smart-queue.service.js';
import {
  createSearchPanelCommand,
  handleSmartQueueButtonInteraction,
  handleSmartQueueModalSubmit,
  handleSmartQueueSelectInteraction,
  notifyBlindOfferCancelled,
  refreshSearchPanelInGuild,
  sendBlindOfferAnnouncement,
} from './modules/matches/smart-queue.discord.js';
import {
  BattleService,
  PrismaBattleStore,
} from './modules/battles/battle.service.js';
import {
  createBattleCommands,
  handleBattleButtonInteraction,
  handleBattleWinModalSubmit,
} from './modules/battles/battle.discord.js';
import { createMatchCommands } from './bot/commands/matches/match.commands.js';
import { createMatchLookupCommand } from './bot/commands/matches/match-lookup.command.js';
import {
  REGION_PICK_BUTTON_PREFIX,
  createRegionCommand,
} from './bot/commands/matches/region.command.js';
import { normalizeRegionInput } from './modules/matches/region.utils.js';
import { PrismaIntegrityStore } from './modules/integrity/integrity.store.js';
import {
  IntegrityService,
  createDiscordStaffAlertPublisher,
  type StaffAlertPublisher,
} from './modules/integrity/integrity.service.js';
import { PrismaTicketStore } from './modules/tickets/ticket.store.js';
import {
  TicketService,
  type TicketGuildPolicy,
} from './modules/tickets/ticket.service.js';
import {
  createTicketPanelCommand,
  handleTicketButtonInteraction,
  handleTicketPanelModalSubmit,
  handleTicketPanelSelectInteraction,
  handleTicketProofModalSubmit,
  provisionPrivateTicketThread,
} from './modules/tickets/ticket-discord.handlers.js';
import { PrismaModerationStore } from './modules/moderation/moderation.store.js';
import { ModerationService } from './modules/moderation/moderation.service.js';
import {
  ClearMessagesService,
  createClearCommand,
  sendClearSummaryToMessageLog,
} from './modules/moderation/clear.service.js';
import {
  PrismaWarningStore,
  WarningService,
} from './modules/moderation/warning.service.js';
import {
  PrismaSecurityLockStore,
  SecurityShieldService,
} from './modules/security/security-shield.service.js';
import {
  createPhase20Commands,
  handlePrefixModerationMessage,
  type StaffModerationDeps,
} from './modules/moderation/staff-moderation.commands.js';
import { createPhase5Commands } from './bot/commands/moderation/moderation.commands.js';
import { PrismaAdminStore } from './modules/admin/admin.store.js';
import {
  AdminService,
  type GuildProvisioningAdapter,
} from './modules/admin/admin.service.js';
import { createDiscordGuildProvisioningAdapter } from './modules/admin/staff-setup.discord.js';
import { createPhase6Commands } from './bot/commands/admin/admin.commands.js';
import {
  createDiscordAntiNukeNotifier,
  createDiscordClient,
} from './bot/client.js';
import { deploySlashCommands } from './bot/deploy-commands.js';
import {
  createHttpServer,
  type HealthCheckProvider,
} from './http/server.js';
import { PrismaPortalDataProvider } from './http/portal/portal.data.js';
import { KeepAliveService } from './http/keep-alive.js';

async function bootstrap(): Promise<void> {
  const env = parseEnv();
  const logger = createLogger({
    level: env.LOG_LEVEL,
    pretty: env.NODE_ENV === 'development',
  });

  const prisma = getPrismaClient();
  const guildConfigService = new PrismaGuildConfigService(
    prisma,
    env.FOUNDER_IDS,
    env.DEFAULT_PREFIX,
  );
  const auditStore = new PrismaAuditLogStore(prisma);
  const auditService = new StaffAuditService(auditStore, logger);
  const rbacService = new RbacService(auditService, env.FOUNDER_IDS);

  const jobStore = new PrismaScheduledJobStore(prisma);
  const scheduler = new JobSchedulerService(jobStore, logger, {
    pollIntervalMs: env.SCHEDULER_POLL_INTERVAL_MS,
    staleLockMs: env.SCHEDULER_STALE_LOCK_MS,
  });

  const registry = new CommandRegistry();

  let discordClient: ReturnType<typeof createDiscordClient> | null = null;

  const healthProvider: HealthCheckProvider = {
    async checkDatabase() {
      try {
        await prisma.$queryRaw`SELECT 1`;
        return 'ok';
      } catch {
        return 'unavailable';
      }
    },
    getDiscordStatus() {
      return {
        ready: Boolean(discordClient?.isReady()),
        pingMs: discordClient?.isReady() ? Math.round(discordClient.ws.ping) : null,
        guilds: discordClient?.guilds.cache.size ?? 0,
      };
    },
    getSchedulerStatus() {
      return {
        running: scheduler.isRunning(),
      };
    },
  };

  // Roblox OAuth 2.0 + OIDC + PKCE Verification Service
  const redirectUri = resolveRobloxRedirectUri(env);
  const oauthConfigured = Boolean(
    env.ROBLOX_CLIENT_ID && env.ROBLOX_CLIENT_SECRET,
  );
  logger.info(
    {
      verifyMode: env.VERIFY_MODE,
      oauthConfigured,
      redirectUri,
      publicBaseUrl: env.PUBLIC_BASE_URL,
    },
    'Verification configuration initialized',
  );

  const robloxOAuthClient = new HttpRobloxOAuthClient(
    {
      clientId: env.ROBLOX_CLIENT_ID,
      clientSecret: env.ROBLOX_CLIENT_SECRET,
      redirectUri,
    },
    logger,
  );

  const verificationStore = new PrismaVerificationStore(prisma);
  let discordRoleSync: VerificationRoleSync = {
    grantVerifiedRole: async () => undefined,
    revokeVerifiedRole: async () => undefined,
    revokeRankRoles: async () => undefined,
    notifySecurityAlert: async () => undefined,
  };

  const verificationService = new RobloxVerificationService(
    verificationStore,
    robloxOAuthClient,
    async (guildId) => {
      const config = await guildConfigService.ensureGuildConfig(guildId);
      return {
        guildId,
        verifiedRoleId: config.verifiedRoleId,
        lockedRoleId: config.lockedRoleId,
        minRobloxAccountAgeDays: config.minRobloxAccountAgeDays,
        blockUnderageRobloxAccounts: config.blockUnderageRobloxAccounts,
        relinkCooldownHours: config.relinkCooldownHours,
        staffSecurityAlertsChannelId: config.staffSecurityAlertsChannelId,
        rbacPolicy: {
          guildId,
          founderIds: config.founderIds,
          moderatorRoleIds: config.moderatorRoleIds,
          modMaxPenaltiesPerHour: config.modMaxPenaltiesPerHour,
        },
      };
    },
    rbacService,
    auditService,
    {
      grantVerifiedRole: (g, d, r, l) => discordRoleSync.grantVerifiedRole(g, d, r, l),
      revokeVerifiedRole: (g, d, r, l) => discordRoleSync.revokeVerifiedRole(g, d, r, l),
      revokeRankRoles: (g, d) =>
        discordRoleSync.revokeRankRoles
          ? discordRoleSync.revokeRankRoles(g, d)
          : Promise.resolve(),
      notifySecurityAlert: (g, c, m) =>
        discordRoleSync.notifySecurityAlert
          ? discordRoleSync.notifySecurityAlert(g, c, m)
          : Promise.resolve(),
    },
    logger,
    {
      publicBaseUrl: env.PUBLIC_BASE_URL,
      oauthStateSecret: env.OAUTH_STATE_SECRET,
      verifyMode: env.VERIFY_MODE,
      oauthConfigured,
      verifyGameSecret: env.VERIFY_GAME_SECRET,
      verifyGameUrl: env.VERIFY_GAME_URL,
    },
  );

  // Elo, 10-Rank Sync & #streaks Services (Phase 3)
  let discordRoleAdapter: DiscordMemberRoleAdapter = {
    getMemberRoleIds: async () => [],
    addRole: async () => undefined,
    removeRole: async () => undefined,
  };
  let discordStreakPublisher: StreakChannelPublisher = {
    sendEmbed: async () => undefined,
  };

  const rankSyncService = new RankSyncService(
    {
      getMemberRoleIds: (g, d) => discordRoleAdapter.getMemberRoleIds(g, d),
      addRole: (g, d, r, reason) => discordRoleAdapter.addRole(g, d, r, reason),
      removeRole: (g, d, r, reason) =>
        discordRoleAdapter.removeRole(g, d, r, reason),
    },
    logger,
  );

  const streakService = new StreakService(
    {
      sendEmbed: (g, c, e) => discordStreakPublisher.sendEmbed(g, c, e),
    },
    logger,
  );

  const eloStore = new PrismaEloStore(prisma);
  const eloService = new EloService(
    eloStore,
    rankSyncService,
    streakService,
    rbacService,
    auditService,
    async (guildId) => {
      const config = await guildConfigService.ensureGuildConfig(guildId);
      return {
        guildId,
        currentSeasonNumber: config.currentSeasonNumber,
        leaverPenaltyTotalElo: config.leaverPenaltyTotalElo,
        maxRoleId: config.maxRoleId,
        streakConfig: {
          streaksChannelId: config.streaksChannelId,
          streakMilestones: config.streakMilestones,
          streakBreakerThreshold: config.streakBreakerThreshold,
          drawResetsStreak: config.drawResetsStreak,
        },
        rbacPolicy: {
          guildId,
          founderIds: config.founderIds,
          moderatorRoleIds: config.moderatorRoleIds,
          modMaxPenaltiesPerHour: config.modMaxPenaltiesPerHour,
        },
      };
    },
  );

  // Integrity, Tickets & Zero-Trust Moderation Services (Phase 5)
  let discordStaffAlertPublisher: StaffAlertPublisher = {
    sendAlertEmbed: async () => undefined,
  };

  const integrityStore = new PrismaIntegrityStore(prisma);
  const integrityService = new IntegrityService(
    integrityStore,
    async (guildId) => {
      const config = await guildConfigService.ensureGuildConfig(guildId);
      return {
        guildId,
        staffAlertsChannelId: config.staffAlertsChannelId,
        minMatchDurationSeconds: config.minMatchDurationSeconds,
        pairFarmingDailyThreshold: config.pairFarmingDailyThreshold,
        pairFarmingConsecutiveDays: config.pairFarmingConsecutiveDays,
        pairFarmingWindowDays: config.pairFarmingWindowDays,
        pairFarmingWindowMinDays: config.pairFarmingWindowMinDays,
        pairLockDurationDays: config.pairLockDurationDays,
        smallPoolActiveThreshold: config.smallPoolActiveThreshold,
        activePlayerWindowDays: config.activePlayerWindowDays,
        autoApplyPairLock: config.autoApplyPairLock,
      };
    },
    {
      sendAlertEmbed: (g, c, e) =>
        discordStaffAlertPublisher.sendAlertEmbed(g, c, e),
    },
    logger,
  );

  const loadTicketGuildPolicy = async (
    guildId: string,
  ): Promise<TicketGuildPolicy> => {
    const config = await guildConfigService.ensureGuildConfig(guildId);
    return {
      guildId,
      ticketsChannelId: config.ticketsChannelId,
      moderatorRoleIds: config.moderatorRoleIds,
      allowedVideoHosts: config.allowedVideoHosts,
      rbacPolicy: {
        guildId,
        founderIds: config.founderIds,
        moderatorRoleIds: config.moderatorRoleIds,
        modMaxPenaltiesPerHour: config.modMaxPenaltiesPerHour,
      },
    };
  };

  const ticketStore = new PrismaTicketStore(prisma);
  const ticketLogStore = new PrismaTicketLogStore(prisma);
  const ticketLogService = new TicketLogService(ticketLogStore, logger);
  const ticketService = new TicketService(
    ticketStore,
    integrityService,
    scheduler,
    rbacService,
    auditService,
    loadTicketGuildPolicy,
  );

  const moderationStore = new PrismaModerationStore(prisma);
  const moderationService = new ModerationService(
    moderationStore,
    eloService,
    integrityService,
    scheduler,
    rbacService,
    auditService,
    async (guildId) => {
      const config = await guildConfigService.ensureGuildConfig(guildId);
      return {
        guildId,
        leaverQueueBanMinutes: config.leaverQueueBanMinutes,
        rbacPolicy: {
          guildId,
          founderIds: config.founderIds,
          moderatorRoleIds: config.moderatorRoleIds,
          modMaxPenaltiesPerHour: config.modMaxPenaltiesPerHour,
        },
      };
    },
    async (guildId, discordId) => {
      return discordRoleAdapter.getMemberRoleIds(guildId, discordId).catch(() => []);
    },
  );

  // Matchmaking, Private Threads, Results & Disconnect Redo Service (Phase 4)
  const loadMatchGuildPolicy = async (
    guildId: string,
  ): Promise<MatchGuildPolicy> => {
    const config = await guildConfigService.ensureGuildConfig(guildId);
    return {
      guildId,
      currentSeasonNumber: config.currentSeasonNumber,
      searchChannelId: config.searchChannelId,
      resultsChannelId: config.resultsChannelId,
      clipsChannelId: config.clipsChannelId,
      requireModClipApproval: config.requireModClipApproval,
      founderIds: config.founderIds.length > 0 ? config.founderIds : env.FOUNDER_IDS,
      moderatorRoleIds: config.moderatorRoleIds,
      confirmTimeoutMinutes: config.confirmTimeoutMinutes,
      leaverPenaltyTotalElo: config.leaverPenaltyTotalElo,
      leaverQueueBanMinutes: config.leaverQueueBanMinutes,
      randomAuditPercent: config.randomAuditPercent,
      requireVideoOnEveryMatch: config.requireVideoOnEveryMatch,
      allowedVideoHosts: config.allowedVideoHosts,
    };
  };

  const matchStore = new PrismaMatchStore(prisma);
  const matchmakingService = new MatchmakingService(
    matchStore,
    eloService,
    scheduler,
    loadMatchGuildPolicy,
    logger,
    {
      onConfirmTimeoutDisputed: async (view) => {
        if (!discordClient?.isReady()) return;
        const policy = await loadMatchGuildPolicy(view.match.guildId);
        const channelId = view.match.threadId ?? policy.resultsChannelId;
        if (!channelId) return;
        const ch = await discordClient.channels.fetch(channelId).catch(() => null);
        if (!ch || !ch.isTextBased() || !('send' in ch)) return;
        await (
          ch as TextBasedChannel & { send: (m: string) => Promise<unknown> }
        ).send(
          `⚠️ Match \`${view.match.matchCode}\` was not confirmed within the timeout window and has been escalated to **DISPUTED** for staff review (Ticket \`${view.ticket.ticketCode}\`). No automatic Elo penalty was applied.`,
        );
      },
      onMatchArchiveRequested: async (_guildId, threadId) => {
        if (!discordClient) return;
        await archiveMatchThreadSafe(discordClient, threadId, logger);
      },
    },
    undefined,
    integrityService,
  );
  matchmakingService.registerSchedulerHandlers();

  // Smart #1v1-search Matchmaking Queue & Preferences (Phase 8)
  const smartQueueStore = new PrismaSmartQueueStore(prisma);
  const smartQueueService = new SmartQueueService(smartQueueStore, logger, {
    onOfferCreated: async (offer) => {
      if (!discordClient) return;
      await sendBlindOfferAnnouncement({
        client: discordClient,
        offer,
        smartQueue: smartQueueService,
        logger,
      });
    },
    onOfferCancelled: async ({ offer, declinerDiscordIds, requeuedDiscordIds, reason }) => {
      if (!discordClient) return;
      await notifyBlindOfferCancelled({
        client: discordClient,
        offer,
        declinerDiscordIds,
        requeuedDiscordIds,
        reason,
        logger,
      });
    },
    onQueueChanged: async (guildId) => {
      if (!discordClient) return;
      await refreshSearchPanelInGuild({
        client: discordClient,
        guildId,
        smartQueue: smartQueueService,
        logger,
      });
    },
  });

  // Organized Battles (2v2/3v3/4v4 — Strictly separate from 1v1 Elo)
  const battleStore = new PrismaBattleStore(prisma);
  const battleService = new BattleService(
    battleStore,
    rbacService,
    async (guildId) => {
      const config = await guildConfigService.ensureGuildConfig(guildId);
      return {
        guildId,
        founderIds: config.founderIds,
        moderatorRoleIds: config.moderatorRoleIds,
        modMaxPenaltiesPerHour: config.modMaxPenaltiesPerHour,
      };
    },
  );

  // Founder Setup, Live Config & Season Soft-Reset Service (Phase 6)
  let discordProvisioningAdapter: GuildProvisioningAdapter = {
    findChannelByName: async () => null,
    createTextChannel: async () => {
      throw new Error('discord client not ready');
    },
    findRoleByName: async () => null,
    createRankRole: async () => {
      throw new Error('discord client not ready');
    },
  };

  const adminStore = new PrismaAdminStore(
    prisma,
    (guildId) => guildConfigService.ensureGuildConfig(guildId),
    (guildId) => guildConfigService.invalidateCache(guildId),
  );
  const adminService = new AdminService(
    adminStore,
    rankSyncService,
    rbacService,
    auditService,
    {
      findChannelByName: (g, n) =>
        discordProvisioningAdapter.findChannelByName(g, n),
      createTextChannel: (p) => discordProvisioningAdapter.createTextChannel(p),
      findRoleByName: (g, n) => discordProvisioningAdapter.findRoleByName(g, n),
      createRankRole: (p) => discordProvisioningAdapter.createRankRole(p),
    },
  );

  // Honeypot, Join-Raid Shield, Spam Burst Guard & /lockdown (Phase 7)
  const securityAlertStore = new PrismaSecurityAlertStore(prisma);
  let discordAntiRaidActions: AntiRaidDiscordActions = {
    deleteMessage: async () => undefined,
    quarantineMember: async () => ({ roleApplied: false, timeoutApplied: false }),
    setPublicChannelsLockdown: async () => 0,
    notifySecurityChannel: async () => undefined,
    dmFounders: async () => undefined,
    persistLockdownState: async () => undefined,
  };

  const antiRaidService = new AntiRaidService(
    securityAlertStore,
    rbacService,
    auditService,
    {
      deleteMessage: (c, m) => discordAntiRaidActions.deleteMessage(c, m),
      quarantineMember: (p) => discordAntiRaidActions.quarantineMember(p),
      setPublicChannelsLockdown: (p) =>
        discordAntiRaidActions.setPublicChannelsLockdown(p),
      notifySecurityChannel: (g, c, m) =>
        discordAntiRaidActions.notifySecurityChannel(g, c, m),
      dmFounders: (f, m) => discordAntiRaidActions.dmFounders(f, m),
      persistLockdownState: (g, l) =>
        discordAntiRaidActions.persistLockdownState
          ? discordAntiRaidActions.persistLockdownState(g, l)
          : Promise.resolve(),
    },
    logger,
  );

  const loadAntiRaidGuildPolicy = async (
    guildId: string,
  ): Promise<AntiRaidGuildPolicy> => {
    const config = await guildConfigService.ensureGuildConfig(guildId);
    const founderIds =
      config.founderIds.length > 0 ? config.founderIds : env.FOUNDER_IDS;
    const publicChannelIds = [
      config.welcomeChannelId,
      config.verificationChannelId,
      config.searchChannelId,
      config.resultsChannelId,
      config.botCommandsChannelId,
      config.ticketsChannelId,
    ].filter((id): id is string => Boolean(id));

    return {
      guildId,
      founderIds,
      moderatorRoleIds: config.moderatorRoleIds,
      verifiedRoleId: config.verifiedRoleId,
      quarantineRoleId: resolveQuarantineRoleId(config),
      honeypotChannelId: config.honeypotChannelId,
      staffSecurityAlertsChannelId: config.staffSecurityAlertsChannelId,
      publicChannelIds,
      minDiscordAccountAgeDays: config.minDiscordAccountAgeDays,
      raidJoinThreshold: config.raidJoinThreshold,
      raidJoinWindowSeconds: config.raidJoinWindowSeconds,
      lockdownActive: config.lockdownActive,
      rbacPolicy: {
        guildId,
        founderIds,
        moderatorRoleIds: config.moderatorRoleIds,
        modMaxPenaltiesPerHour: config.modMaxPenaltiesPerHour,
      },
    };
  };

  const warningStore = new PrismaWarningStore(prisma);
  const warningService = new WarningService(warningStore, auditService);
  const securityLockStore = new PrismaSecurityLockStore(prisma);

  const sendSecurityAlertAndDmOwner = async (
    guildId: string,
    messageText: string,
  ): Promise<void> => {
    if (!discordClient?.isReady()) return;
    const cfg = await guildConfigService.findByGuildId(guildId).catch(() => null);
    if (cfg?.staffSecurityAlertsChannelId) {
      const ch = await discordClient.channels
        .fetch(cfg.staffSecurityAlertsChannelId)
        .catch(() => null);
      if (ch && ch.isTextBased() && 'send' in ch) {
        await (
          ch as TextBasedChannel & {
            send: (opts: { content: string; allowedMentions: { parse: never[] } }) => Promise<unknown>;
          }
        )
          .send({ content: messageText, allowedMentions: { parse: [] } })
          .catch(() => undefined);
      }
    }
    const guild = await discordClient.guilds.fetch(guildId).catch(() => null);
    if (guild?.ownerId) {
      const ownerUser = await discordClient.users.fetch(guild.ownerId).catch(() => null);
      if (ownerUser) {
        await ownerUser.send(messageText).catch(() => undefined);
      }
    }
  };

  const securityShield = new SecurityShieldService(
    securityLockStore,
    async ({ guildId, staffDiscordId, action, reason }) => {
      logger.error(
        { guildId, staffDiscordId, action, reason },
        'ANTI-HACK AUTO-FREEZE triggered for staff account',
      );
      await auditService
        .record({
          guildId,
          actorDiscordId: staffDiscordId,
          actorRoleLevel: 'MODERATOR',
          action: `anti-hack-auto-freeze:${action}`,
          targetDiscordId: staffDiscordId,
          reason,
          allowed: false,
        })
        .catch(() => undefined);
      await sendSecurityAlertAndDmOwner(
        guildId,
        `🚨 **ANTI-HACK AUTO-FREEZE**\n• **Staff:** <@${staffDiscordId}> (\`${staffDiscordId}\`)\n• **Action:** \`${action}\`\n• **Reason:** ${reason}\n• Account has been persistently frozen. Use \`/security unfreeze staff:@user\` (Owner/Founder) to restore access.`,
      );
    },
  );

  const staffModDeps: StaffModerationDeps = {
    getClient: () => discordClient,
    warningService,
    securityShield,
    auditService,
    getFastPrefix: (guildId) => guildConfigService.getCachedPrefix(guildId),
    loadStaffPolicy: async (guildId) => {
      const cfg = await guildConfigService.ensureGuildConfig(guildId);
      return {
        founderIds: cfg.founderIds.length > 0 ? cfg.founderIds : env.FOUNDER_IDS,
        moderatorRoleIds: cfg.moderatorRoleIds,
        quarantineRoleId: resolveQuarantineRoleId(cfg),
        prefix: cfg.commandPrefix || env.DEFAULT_PREFIX,
      };
    },
    logger,
  };

  const clearService = new ClearMessagesService(
    rbacService,
    auditService,
    async (guildId) => {
      const config = await guildConfigService.ensureGuildConfig(guildId);
      return {
        guildId,
        founderIds: config.founderIds,
        moderatorRoleIds: config.moderatorRoleIds,
        modMaxPenaltiesPerHour: config.modMaxPenaltiesPerHour,
      };
    },
    logger,
    {
      onBulkClearComplete: async ({
        guildId,
        actorDiscordId,
        channelId,
        channelName,
        result,
      }) => {
        if (!discordClient?.isReady()) return;
        const config = await guildConfigService.ensureGuildConfig(guildId);
        if (result.deletedCount > 50) {
          const guild = await discordClient.guilds.fetch(guildId).catch(() => null);
          await securityShield
            .checkAndRecordStaffAction({
              guildId,
              staffDiscordId: actorDiscordId,
              isGuildOwner: guild?.ownerId === actorDiscordId,
              action: 'CLEAR_DEEP',
            })
            .catch(() => undefined);
        }
        await sendClearSummaryToMessageLog({
          client: discordClient,
          logChannelId: config.messageLogChannelId,
          guildId,
          actorDiscordId,
          channelId,
          channelName,
          deletedCount: result.deletedCount,
          skippedPinnedCount: result.skippedPinnedCount,
          filtersSummary: result.filtersSummary,
          stoppedByAgeLimit: result.stoppedByAgeLimit,
          logger,
        });
      },
    },
  );

  const duelManager = new DuelChallengeManager();
  registry.registerMany([
    createPingCommand(() =>
      discordClient?.isReady() ? Math.round(discordClient.ws.ping) : null,
    ),
    createHelpCommand(),
    createStaffHealthCommand(healthProvider),
    ...createVerificationCommands(verificationService, {
      getClient: () => discordClient,
      getVerificationChannelId: async (guildId) => {
        const cfg = await guildConfigService.findByGuildId(guildId);
        return cfg?.verificationChannelId ?? null;
      },
    }),
    ...createEloCommands(eloService, { publicBaseUrl: env.PUBLIC_BASE_URL }),
    ...createMatchCommands(matchmakingService, {
      onMatchJoined: async (joined, channelId) => {
        if (!discordClient) return null;
        const policy = await loadMatchGuildPolicy(joined.match.guildId);
        return provisionPrivateMatchThread({
          client: discordClient,
          joined,
          policy,
          fallbackChannelId: channelId,
          matchmakingService,
          logger,
        });
      },
      onOpenMatchCancelled: async (cancelled) => {
        if (
          !discordClient?.isReady() ||
          !cancelled.searchChannelId ||
          !cancelled.searchMessageId
        ) {
          return;
        }
        const ch = await discordClient.channels
          .fetch(cancelled.searchChannelId)
          .catch(() => null);
        if (!ch || !ch.isTextBased() || !('messages' in ch)) return;
        const msg = await ch.messages
          .fetch(cancelled.searchMessageId)
          .catch(() => null);
        if (!msg) return;
        const creatorStats = await matchmakingService
          .getMatchPlayerCardStats(cancelled.guildId, cancelled.creatorDiscordId)
          .catch(() => null);
        await msg
          .edit({
            content: `match \`${cancelled.matchCode}\` was cancelled by the creator`,
            ...(creatorStats
              ? {
                  embeds: [
                    buildSearchRequestEmbed({
                      match: cancelled,
                      creator: creatorStats,
                      statusLabel: 'cancelled',
                    }),
                  ],
                }
              : {}),
            components: buildSearchRequestButtons(cancelled.matchCode, true),
          })
          .catch(() => undefined);
      },
      onModForceCancel: async (p) => {
        const cfg = await guildConfigService.ensureGuildConfig(p.guildId);
        const lvl = rbacService.resolveRoleLevel(
          {
            founderIds: cfg.founderIds.length > 0 ? cfg.founderIds : env.FOUNDER_IDS,
            moderatorRoleIds: cfg.moderatorRoleIds,
          },
          { discordId: p.actorDiscordId, roleIds: p.actorRoleIds },
        );
        const isModOrAbove =
          Boolean(p.isGuildOwner) || lvl === 'FOUNDER' || lvl === 'MODERATOR';
        if (!isModOrAbove) return { handled: false };

        let targetMatch = p.matchCode
          ? await prisma.match.findFirst({
              where: { guildId: p.guildId, matchCode: p.matchCode },
            })
          : await prisma.match.findFirst({
              where: { guildId: p.guildId, threadId: p.channelId },
            });
        let linkedTicket = null;
        if (!targetMatch) {
          linkedTicket = await prisma.ticket.findFirst({
            where: { guildId: p.guildId, threadId: p.channelId },
          });
          if (linkedTicket?.matchId) {
            targetMatch = await prisma.match.findUnique({
              where: { id: linkedTicket.matchId },
            });
          }
        }
        if (
          !targetMatch ||
          !['OPEN', 'IN_PROGRESS', 'DISPUTED', 'UNDER_REVIEW', 'PENDING_CONFIRMATION'].includes(
            targetMatch.status,
          )
        ) {
          return { handled: false };
        }
        const isParticipant =
          targetMatch.playerADiscordId === p.actorDiscordId ||
          targetMatch.playerBDiscordId === p.actorDiscordId;
        if (isParticipant && !p.isGuildOwner && lvl !== 'FOUNDER') {
          await auditService.record({
            guildId: p.guildId,
            actorDiscordId: p.actorDiscordId,
            actorRoleLevel: rbacService.toStaffRoleLevel(lvl),
            action: 'match-mod-cancel',
            targetEntityId: targetMatch.matchCode,
            reason: 'Blocked COI attempt via /1vs1-cancel',
            allowed: false,
          });
          return { handled: false };
        }

        await moderationService.resolveMatch({
          guildId: p.guildId,
          actor: { discordId: p.actorDiscordId, roleIds: p.actorRoleIds },
          matchCode: targetMatch.matchCode,
          action: 'void',
          reason: `Force-cancelled via /1vs1-cancel by moderator <@${p.actorDiscordId}>`,
        });

        let ticketClosed = false;
        const openTicket =
          linkedTicket && linkedTicket.status === 'OPEN'
            ? linkedTicket
            : await prisma.ticket.findFirst({
                where: { guildId: p.guildId, matchId: targetMatch.id, status: 'OPEN' },
              });
        if (openTicket) {
          await prisma.ticket.update({
            where: { id: openTicket.id },
            data: { status: 'CLOSED', resolvedByDiscordId: p.actorDiscordId, resolvedAt: new Date() },
          });
          if (discordClient && openTicket.threadId) {
            await ticketLogService
              .postTranscriptToTicketLogs({
                client: discordClient,
                guildId: p.guildId,
                ticketLogsChannelId: cfg.ticketLogsChannelId,
                code: openTicket.ticketCode,
                channelIds: [openTicket.threadId, targetMatch.threadId ?? ''].filter(Boolean),
                openerDiscordId: openTicket.openerDiscordId,
                closerDiscordId: p.actorDiscordId,
                category: openTicket.category,
                verdict: `Force-cancelled (0 ELO) via /1vs1-cancel`,
              })
              .catch(() => undefined);
          }
          ticketClosed = true;
        }
        return {
          handled: true,
          matchCode: targetMatch.matchCode,
          threadId: targetMatch.threadId,
          ticketClosed,
        };
      },
    }),
    ...createPhase5Commands({
      ticketService,
      moderationService,
      ticketHooks: {
        onTicketCreated: async (created, channelId) => {
          if (!discordClient) return null;
          const policy = await loadTicketGuildPolicy(created.ticket.guildId);
          return provisionPrivateTicketThread({
            client: discordClient,
            ticket: created.ticket,
            linkedMatch: created.linkedMatch,
            policy,
            fallbackChannelId: channelId,
            ticketService,
            logger,
          });
        },
        onTicketClosed: async (threadId) => {
          if (!discordClient) return;
          await archiveMatchThreadSafe(discordClient, threadId, logger);
        },
      },
    }),
    ...createPhase6Commands(adminService, {
      service: antiRaidService,
      loadPolicy: loadAntiRaidGuildPolicy,
    }),
    createSearchPanelCommand({
      smartQueue: smartQueueService,
      getClient: () => discordClient,
      logger,
    }),
    ...createBattleCommands({
      battleService,
      getClient: () => discordClient,
    }),
    createClearCommand({
      clearService,
      getClient: () => discordClient,
    }),
    createTicketPanelCommand({
      getClient: () => discordClient,
      logger,
    }),
    createLaunchCheckCommand({
      getClient: () => discordClient,
      loadGuildData: async (guildId) => {
        guildConfigService.invalidateCache(guildId);
        const [config, ranks, stuckMatchesCount, disputedMatchesCount, openTicketsCount] =
          await Promise.all([
            guildConfigService.ensureGuildConfig(guildId),
            eloStore.getRankDefinitions(guildId),
            prisma.match.count({
              where: {
                guildId,
                status: { in: ['OPEN', 'IN_PROGRESS'] },
                threadId: null,
              },
            }),
            prisma.match.count({ where: { guildId, status: 'DISPUTED' } }),
            prisma.ticket.count({
              where: { guildId, status: { in: ['OPEN', 'CLAIMED'] } },
            }),
          ]);
        return { config, ranks, stuckMatchesCount, disputedMatchesCount, openTicketsCount };
      },
      getPortalStatus: () => ({
        verifyMode: verificationService.getVerifyMode(),
        oauthConfigured: verificationService.isOAuthConfigured(),
        publicBaseUrl: env.PUBLIC_BASE_URL,
      }),
    }),
    createRegionCommand({
      getProfileRegion: async (guildId, discordId) => {
        const p = await prisma.playerProfile.findUnique({
          where: { guildId_discordId: { guildId, discordId } },
          select: { region: true, regionMode: true, regionUpdatedAt: true },
        });
        return p ?? null;
      },
      saveProfileRegion: async ({ guildId, discordId, region, regionMode, updateTimestamp }) => {
        await prisma.playerProfile.upsert({
          where: { guildId_discordId: { guildId, discordId } },
          create: {
            guildId,
            discordId,
            ...(region ? { region } : {}),
            ...(regionMode ? { regionMode } : {}),
            ...(updateTimestamp ? { regionUpdatedAt: new Date() } : {}),
          },
          update: {
            ...(region ? { region } : {}),
            ...(regionMode ? { regionMode } : {}),
            ...(updateTimestamp ? { regionUpdatedAt: new Date() } : {}),
          },
        });
      },
    }),
    createMatchLookupCommand({
      loadMatchDossier: async (guildId, rawQuery) => {
        const cleaned = rawQuery.trim().replace(/^#/, '');
        const match = await prisma.match.findFirst({
          where: {
            guildId,
            OR: [{ matchCode: cleaned }, { id: cleaned }],
          },
        });
        if (!match) return null;

        const [profA, profB, ledgers, ticket] = await Promise.all([
          prisma.playerProfile.findUnique({
            where: { guildId_discordId: { guildId, discordId: match.playerADiscordId } },
            select: { robloxUsername: true },
          }),
          match.playerBDiscordId
            ? prisma.playerProfile.findUnique({
                where: { guildId_discordId: { guildId, discordId: match.playerBDiscordId } },
                select: { robloxUsername: true },
              })
            : Promise.resolve(null),
          prisma.eloLedger.findMany({
            where: { matchId: match.id, reason: { in: ['MATCH_RESULT', 'LEAVER_PENALTY_BURN'] } },
          }),
          prisma.ticket.findFirst({
            where: { guildId, matchId: match.id },
            orderBy: { createdAt: 'desc' },
            select: { threadId: true },
          }),
        ]);
        const legA = ledgers.find((l) => l.discordId === match.playerADiscordId);
        const legB = match.playerBDiscordId
          ? ledgers.find((l) => l.discordId === match.playerBDiscordId)
          : undefined;
        const audit = await prisma.staffAuditLog.findFirst({
          where: {
            guildId,
            targetEntityId: match.matchCode,
            allowed: true,
            action: { startsWith: 'match-resolve:' },
          },
          orderBy: { createdAt: 'desc' },
          select: { actorDiscordId: true, reason: true },
        });
        return {
          match,
          playerARobloxUsername: profA?.robloxUsername ?? null,
          playerBRobloxUsername: profB?.robloxUsername ?? null,
          eloBeforeA: legA?.eloBefore ?? match.playerAEloBefore ?? null,
          eloAfterA: legA?.eloAfter ?? match.playerAEloAfter ?? null,
          deltaA: legA?.delta ?? match.playerAEloDelta ?? null,
          eloBeforeB: legB?.eloBefore ?? match.playerBEloBefore ?? null,
          eloAfterB: legB?.eloAfter ?? match.playerBEloAfter ?? null,
          deltaB: legB?.delta ?? match.playerBEloDelta ?? null,
          resolvingModDiscordId: audit?.actorDiscordId ?? null,
          resolutionReason: audit?.reason ?? null,
          disputeTicketThreadId: ticket?.threadId ?? null,
        };
      },
      autocompleteMatches: async (guildId, query) => {
        const q = query.trim().replace(/^#/, '').toLowerCase();
        const rows = await prisma.match.findMany({
          where: q
            ? {
                guildId,
                matchCode: { startsWith: q },
              }
            : { guildId },
          orderBy: { createdAt: 'desc' },
          take: 25,
          select: {
            matchCode: true,
            status: true,
            pointsA: true,
            pointsB: true,
            playerADiscordId: true,
            playerBDiscordId: true,
          },
        });
        return rows.map((m) => {
          const score =
            m.pointsA !== null && m.pointsB !== null ? ` • ${m.pointsA}-${m.pointsB}` : '';
          const p2 = m.playerBDiscordId ? m.playerBDiscordId.slice(-4) : 'OPEN';
          return {
            name: `${m.matchCode} • ${m.playerADiscordId.slice(-4)} vs ${p2}${score} (${m.status})`.slice(0, 100),
            value: m.matchCode,
          };
        });
      },
    }),
    createQuarantineSyncCommand({
      getClient: () => discordClient,
      rbacService,
      auditService,
      loadPolicy: async (guildId) => {
        const cfg = await guildConfigService.ensureGuildConfig(guildId);
        return {
          rbacPolicy: {
            guildId,
            founderIds: cfg.founderIds.length > 0 ? cfg.founderIds : env.FOUNDER_IDS,
            moderatorRoleIds: cfg.moderatorRoleIds,
            modMaxPenaltiesPerHour: cfg.modMaxPenaltiesPerHour,
          },
          config: {
            quarantinedRoleId: resolveQuarantineRoleId(cfg),
            rulesChannelId: cfg.rulesChannelId,
            doNotTypeChannelId: cfg.doNotTypeChannelId,
          },
        };
      },
      saveConfig: async (guildId, patch) => {
        await adminStore.updateGuildConfig(guildId, patch);
      },
      logger,
    }),
    createTicket1v1CloseCommand({
      prisma,
      rbacService,
      auditService,
      loadPolicy: async (guildId) => {
        const cfg = await guildConfigService.ensureGuildConfig(guildId);
        return {
          guildId,
          founderIds: cfg.founderIds.length > 0 ? cfg.founderIds : env.FOUNDER_IDS,
          moderatorRoleIds: cfg.moderatorRoleIds,
          modMaxPenaltiesPerHour: cfg.modMaxPenaltiesPerHour,
        };
      },
    }),
    createDirectDuelCommand({
      matchmakingService,
      duelManager,
      getClient: () => discordClient,
      getHoneypotChannelId: async (guildId) => {
        const cfg = await guildConfigService.findByGuildId(guildId);
        return cfg?.honeypotChannelId ?? null;
      },
      validateDuelPair: async ({ guildId, challengerDiscordId, opponentDiscordId }) => {
        const now = new Date();
        // Auto-heal dead-thread (10003) or self-joined zombie matches so players are never deadlocked
        const healIfZombie = async (discordId: string) => {
          const active = await prisma.match.findFirst({
            where: {
              guildId,
              status: { in: ['OPEN', 'IN_PROGRESS', 'PENDING_CONFIRMATION'] },
              OR: [{ playerADiscordId: discordId }, { playerBDiscordId: discordId }],
            },
          });
          if (!active) return null;
          const isSelfZombie =
            active.playerBDiscordId !== null &&
            active.playerADiscordId === active.playerBDiscordId;
          const isOldThreadless =
            active.status === 'IN_PROGRESS' &&
            !active.threadId &&
            now.getTime() - active.createdAt.getTime() > 2 * 60_000;
          let isDeadThread = false;
          if (active.status === 'IN_PROGRESS' && active.threadId && discordClient?.isReady()) {
            const exists = await discordClient.channels.fetch(active.threadId).catch((err) => {
              const code = (err as { code?: number })?.code;
              if (code === 10003) return null;
              return 'unknown';
            });
            if (exists === null) isDeadThread = true;
          }
          if (isSelfZombie || isOldThreadless || isDeadThread) {
            await prisma.match.update({
              where: { id: active.id },
              data: { status: 'CANCELLED', completedAt: now },
            });
            if (active.threadId) ticketLogService.untrackChannel(active.threadId);
            logger.warn(
              { guildId, matchCode: active.matchCode, isSelfZombie, isOldThreadless, isDeadThread },
              'Auto-healed zombie/dead-thread match before blocking /1v1',
            );
            return null;
          }
          return active;
        };

        const [pA, pB, banA, banB, matchA, matchB, pairLock, abilityList, priorMatches24h] =
          await Promise.all([
            prisma.playerProfile.findUnique({ where: { guildId_discordId: { guildId, discordId: challengerDiscordId } } }),
            prisma.playerProfile.findUnique({ where: { guildId_discordId: { guildId, discordId: opponentDiscordId } } }),
            prisma.queueBan.findFirst({ where: { guildId, targetDiscordId: challengerDiscordId, revokedAt: null, expiresAt: { gt: now } } }),
            prisma.queueBan.findFirst({ where: { guildId, targetDiscordId: opponentDiscordId, revokedAt: null, expiresAt: { gt: now } } }),
            healIfZombie(challengerDiscordId),
            healIfZombie(opponentDiscordId),
            matchStore.findActivePairLock(guildId, challengerDiscordId, opponentDiscordId, now),
            matchStore.listEnabledAbilities(guildId),
            eloService.getPriorMatches24h(guildId, challengerDiscordId, opponentDiscordId, now),
          ]);

        if (!pA?.isVerified || pA.underageFlagged) {
          throw new AuthorizationError('Verify your Roblox account first with /verify.', 'VERIFICATION_REQUIRED');
        }
        if (!pB?.isVerified || pB.underageFlagged) {
          throw new ValidationError('Your opponent must verify their Roblox account first with /verify.');
        }
        if (banA) throw new AuthorizationError('You currently have an active queue ban.', 'QUEUE_BANNED');
        if (banB) throw new AuthorizationError('Your opponent currently has an active queue ban.', 'QUEUE_BANNED');
        if (matchA) {
          const ref = matchA.threadId ? `<#${matchA.threadId}>` : `\`${matchA.matchCode}\``;
          throw new ConflictError(`You already have an active match (${ref}).`, 'ALREADY_IN_MATCH');
        }
        if (matchB) {
          const ref = matchB.threadId ? `<#${matchB.threadId}>` : `\`${matchB.matchCode}\``;
          throw new ConflictError(`Your opponent already has an active match (${ref}).`, 'ALREADY_IN_MATCH');
        }
        if (pairLock) throw new AuthorizationError('You and this opponent have an active pair lock.', 'PAIR_LOCKED');
        if (priorMatches24h >= 4) throw new AuthorizationError('You have already played this opponent 4 times in the last 24h.', 'DAILY_OPPONENT_LIMIT_REACHED');

        return {
          abilityList,
          eloA: pA.elo,
          matchesPlayedA: pA.rankedMatchesPlayed,
          eloB: pB.elo,
          matchesPlayedB: pB.rankedMatchesPlayed,
          priorMatches24h,
        };
      },
      logger,
      publicBaseUrl: env.PUBLIC_BASE_URL,
    }),
    ...createPhase20Commands(staffModDeps),
  ]);

  const router = new HybridCommandRouter({
    registry,
    rbacService,
    logger,
    defaultPrefix: env.DEFAULT_PREFIX,
    getFastPrefix: (guildId) => guildConfigService.getCachedPrefix(guildId),
    externallyHandledPrefixCommands: new Set(['warn', 'warncheck', 'ban', 'kick']),
    isSecurityLocked: async ({ guildId, actorDiscordId, isOwner, isFounder, accessLevel, commandName }) => {
      if (isOwner) return null;
      if (commandName.startsWith('security:')) return null;
      if (await securityShield.isStaffFrozen(guildId, actorDiscordId)) {
        return '🚨 Your staff account is frozen by Anti-Hack security lock. Contact the Server Owner.';
      }
      if (
        !isFounder &&
        (accessLevel === 'MODERATOR' || accessLevel === 'FOUNDER') &&
        (await securityShield.isGlobalLockdownActive(guildId))
      ) {
        return '🔒 Bot moderation is under emergency GLOBAL LOCKDOWN.';
      }
      return null;
    },
    loadGuildContext: async (guildId) => {
      const config = await guildConfigService.ensureGuildConfig(guildId);
      return {
        guildId,
        commandPrefix: config.commandPrefix,
        rbacPolicy: {
          guildId,
          founderIds: config.founderIds,
          moderatorRoleIds: config.moderatorRoleIds,
          modMaxPenaltiesPerHour: config.modMaxPenaltiesPerHour,
        },
        staffChannelIds: guildConfigService.getStaffChannelIds(config),
        quarantineRoleId: resolveQuarantineRoleId(config),
      };
    },
    isPlayerVerified: async (guildId, discordId) => {
      const profile = await prisma.playerProfile.findUnique({
        where: { guildId_discordId: { guildId, discordId } },
        select: { isVerified: true, underageFlagged: true },
      });
      return Boolean(profile?.isVerified && !profile.underageFlagged);
    },
  });

  discordClient = createDiscordClient({
    router,
    logger,
    onComponentInteraction: async (interaction) => {
      // Central Quarantine hard block across ALL buttons, select menus & modals (Owner & Founder exempt)
      if (interaction.guildId) {
        const cfg = await guildConfigService.findByGuildId(interaction.guildId);
        const qRoleId = resolveQuarantineRoleId(cfg);
        if (qRoleId && cfg) {
          const memberRoles = interaction.member?.roles;
          const rIds = Array.isArray(memberRoles)
            ? memberRoles
            : memberRoles
              ? Array.from(memberRoles.cache.keys())
              : [];
          if (rIds.includes(qRoleId)) {
            const isOwner = interaction.guild?.ownerId === interaction.user.id;
            const lvl = rbacService.resolveRoleLevel(
              {
                founderIds: cfg.founderIds.length > 0 ? cfg.founderIds : env.FOUNDER_IDS,
                moderatorRoleIds: cfg.moderatorRoleIds,
              },
              { discordId: interaction.user.id, roleIds: rIds },
            );
            if (!isOwner && lvl !== 'FOUNDER') {
              if (interaction.isRepliable()) {
                await interaction
                  .reply({
                    content: 'You are quarantined and cannot use AAL commands or interactions.',
                    flags: MessageFlags.Ephemeral,
                  })
                  .catch(() => undefined);
              }
              return;
            }
          }
        }
      }

      if (interaction.isModalSubmit()) {
        const handledVerifyModal = await handleVerificationModalSubmit(
          interaction,
          verificationService,
          logger,
        );
        if (handledVerifyModal) return;

        const handledQueueModal = await handleSmartQueueModalSubmit({
          interaction,
          smartQueue: smartQueueService,
          logger,
        });
        if (handledQueueModal) return;

        const handledBattleModal = await handleBattleWinModalSubmit({
          interaction,
          battleService,
          logger,
        });
        if (handledBattleModal) return;

        if (discordClient) {
          const handledClipModal = await handleMatchClipModalSubmit({
            interaction,
            client: discordClient,
            matchmakingService,
            loadGuildPolicy: loadMatchGuildPolicy,
            logger,
            publicBaseUrl: env.PUBLIC_BASE_URL,
          });
          if (handledClipModal) return;

          const handledDcModal = await handleMatchDisconnectModalSubmit({
            interaction,
            client: discordClient,
            matchmakingService,
            logger,
          });
          if (handledDcModal) return;
        }

        if (discordClient) {
          const handledTicketPanelModal = await handleTicketPanelModalSubmit({
            interaction,
            client: discordClient,
            ticketService,
            loadGuildPolicy: loadTicketGuildPolicy,
            logger,
          });
          if (handledTicketPanelModal) return;
        }

        await handleTicketProofModalSubmit({
          interaction,
          ticketService,
          logger,
        });
        return;
      }

      if (interaction.isStringSelectMenu()) {
        const handledTicketSelect = await handleTicketPanelSelectInteraction({
          interaction,
        });
        if (handledTicketSelect) return;

        await handleSmartQueueSelectInteraction({
          interaction,
          smartQueue: smartQueueService,
          logger,
        });
        return;
      }

      if (interaction.isButton()) {
        // Phase 17: Handle [🛑 Stop Clear] button
        if (interaction.customId.startsWith('clear:stop:') && interaction.guildId) {
          const targetChannelId = interaction.customId.slice('clear:stop:'.length);
          const cfg = await guildConfigService.findByGuildId(interaction.guildId);
          const mRoles = interaction.member?.roles;
          const rIds = Array.isArray(mRoles)
            ? mRoles
            : mRoles
              ? Array.from(mRoles.cache.keys())
              : [];
          const isOwner = interaction.guild?.ownerId === interaction.user.id;
          const lvl = cfg
            ? rbacService.resolveRoleLevel(
                {
                  founderIds: cfg.founderIds.length > 0 ? cfg.founderIds : env.FOUNDER_IDS,
                  moderatorRoleIds: cfg.moderatorRoleIds,
                },
                { discordId: interaction.user.id, roleIds: rIds },
              )
            : 'PLAYER';
          const ok = clearService.stopClearJob(
            targetChannelId,
            interaction.user.id,
            isOwner || lvl === 'FOUNDER' || lvl === 'MODERATOR',
          );
          await interaction.reply({
            content: ok
              ? '🛑 Stop signal sent — `/clear` will halt after the current deletion.'
              : 'No active `/clear` job to stop (or you lack permission).',
            flags: MessageFlags.Ephemeral,
          });
          return;
        }

        // Phase 17: Handle quick region picker buttons
        if (interaction.customId.startsWith(REGION_PICK_BUTTON_PREFIX) && interaction.guildId) {
          const picked = normalizeRegionInput(
            interaction.customId.slice(REGION_PICK_BUTTON_PREFIX.length),
          );
          if (!picked) return;
          await prisma.playerProfile.upsert({
            where: {
              guildId_discordId: {
                guildId: interaction.guildId,
                discordId: interaction.user.id,
              },
            },
            create: {
              guildId: interaction.guildId,
              discordId: interaction.user.id,
              region: picked,
              regionMode: 'BALANCED',
              regionUpdatedAt: new Date(),
            },
            update: {
              region: picked,
              regionUpdatedAt: new Date(),
            },
          });
          await interaction.reply({
            content: `🌍 Region set to **${picked.replace(/_/g, '-')}** (mode: **BALANCED**).`,
            flags: MessageFlags.Ephemeral,
          });
          return;
        }

        const handledVerify = await handleVerificationButtonInteraction(
          interaction,
          verificationService,
          logger,
        );
        if (handledVerify) return;

        const handledLb = await handleLeaderboardButtonInteraction(
          interaction,
          eloService,
          env.PUBLIC_BASE_URL,
          logger,
        );
        if (handledLb) return;

        if (discordClient) {
          const handledT1C = await handleTicket1v1CloseButtonInteraction({
            interaction,
            client: discordClient,
            prisma,
            moderationService,
            rbacService,
            auditService,
            ticketLogService,
            loadGuildInfo: async (guildId) => {
              const cfg = await guildConfigService.ensureGuildConfig(guildId);
              return {
                rbacPolicy: {
                  guildId,
                  founderIds:
                    cfg.founderIds.length > 0 ? cfg.founderIds : env.FOUNDER_IDS,
                  moderatorRoleIds: cfg.moderatorRoleIds,
                  modMaxPenaltiesPerHour: cfg.modMaxPenaltiesPerHour,
                },
                resultsChannelId: cfg.resultsChannelId,
                ticketLogsChannelId: cfg.ticketLogsChannelId,
              };
            },
            logger,
          });
          if (handledT1C) return;
          const handledDuel = await handleDuelButtonInteraction({
            interaction,
            client: discordClient,
            duelManager,
            matchmakingService,
            loadGuildPolicy: loadMatchGuildPolicy,
            onMatchThreadCreated: (matchId, guildId, threadId) => {
              ticketLogService.trackChannel(threadId, { guildId, matchId });
            },
            logger,
            publicBaseUrl: env.PUBLIC_BASE_URL,
          });
          if (handledDuel) return;

          const handledQueue = await handleSmartQueueButtonInteraction({
            interaction,
            client: discordClient,
            smartQueue: smartQueueService,
            matchmakingService,
            loadGuildPolicy: loadMatchGuildPolicy,
            logger,
          });
          if (handledQueue) return;

          const handledBattle = await handleBattleButtonInteraction({
            interaction,
            client: discordClient,
            battleService,
            logger,
          });
          if (handledBattle) return;

          const handledMatch = await handleMatchButtonInteraction({
            interaction,
            client: discordClient,
            matchmakingService,
            loadGuildPolicy: loadMatchGuildPolicy,
            logger,
            publicBaseUrl: env.PUBLIC_BASE_URL,
            onMatchReported: async ({ match, ticket, fallbackChannelId }) => {
              if (!discordClient) return null;
              const tPolicy = await loadTicketGuildPolicy(match.guildId);
              const tThreadId = await provisionPrivateTicketThread({
                client: discordClient,
                ticket,
                linkedMatch: match,
                policy: tPolicy,
                fallbackChannelId,
                ticketService,
                logger,
              });
              if (tThreadId) {
                ticketLogService.trackChannel(tThreadId, {
                  guildId: match.guildId,
                  ticketId: ticket.id,
                  matchId: match.id,
                });
              }
              if (match.threadId) {
                ticketLogService.trackChannel(match.threadId, {
                  guildId: match.guildId,
                  ticketId: ticket.id,
                  matchId: match.id,
                });
              }
              return tThreadId;
            },
            onModCloseRequested: async ({ interaction: btnInt, match }) => {
              const cfg = await guildConfigService.ensureGuildConfig(match.guildId);
              const memberRoles = btnInt.member?.roles;
              const rIds = Array.isArray(memberRoles)
                ? memberRoles
                : memberRoles
                  ? Array.from(memberRoles.cache.keys())
                  : [];
              const lvl = rbacService.resolveRoleLevel(
                {
                  founderIds:
                    cfg.founderIds.length > 0 ? cfg.founderIds : env.FOUNDER_IDS,
                  moderatorRoleIds: cfg.moderatorRoleIds,
                },
                { discordId: btnInt.user.id, roleIds: rIds },
              );
              if (lvl !== 'FOUNDER' && lvl !== 'MODERATOR') {
                await btnInt.reply({
                  content: 'Only Moderators can force-close a 1v1 match.',
                  flags: 64,
                });
                return;
              }
              const isParticipant =
                match.playerADiscordId === btnInt.user.id ||
                match.playerBDiscordId === btnInt.user.id;
              if (isParticipant && lvl !== 'FOUNDER') {
                await auditService.record({
                  guildId: match.guildId,
                  actorDiscordId: btnInt.user.id,
                  actorRoleLevel: rbacService.toStaffRoleLevel(lvl),
                  action: 'match-mod-close',
                  targetEntityId: match.matchCode,
                  reason: 'Blocked COI attempt via Close 1v1 (Mod) button',
                  allowed: false,
                });
                await btnInt.reply({
                  content:
                    'Conflict of Interest: you cannot close a match you participated in (Founder required).',
                  flags: 64,
                });
                return;
              }
              const ids = [match.playerADiscordId, match.playerBDiscordId].filter(
                (x): x is string => Boolean(x),
              );
              const profiles = await prisma.playerProfile.findMany({
                where: { guildId: match.guildId, discordId: { in: ids } },
                select: { discordId: true, robloxUsername: true },
              });
              const pMap = new Map(profiles.map((p) => [p.discordId, p.robloxUsername]));
              const labelA =
                pMap.get(match.playerADiscordId) ??
                `PlayerA_${match.playerADiscordId.slice(-4)}`;
              const labelB = match.playerBDiscordId
                ? pMap.get(match.playerBDiscordId) ??
                  `PlayerB_${match.playerBDiscordId.slice(-4)}`
                : 'Player B';
              await btnInt.reply({
                content: `⚖️ **Close Match \`${match.matchCode}\`** — Who won?`,
                components: buildTicket1v1CloseButtons({
                  matchCode: match.matchCode,
                  playerALabel: labelA,
                  playerBLabel: labelB,
                }),
                flags: 64,
              });
            },
            onModCancelRequested: async ({ interaction: btnInt, match }) => {
              const cfg = await guildConfigService.ensureGuildConfig(match.guildId);
              const memberRoles = btnInt.member?.roles;
              const rIds = Array.isArray(memberRoles)
                ? memberRoles
                : memberRoles
                  ? Array.from(memberRoles.cache.keys())
                  : [];
              const isOwner = btnInt.guild?.ownerId === btnInt.user.id;
              const lvl = rbacService.resolveRoleLevel(
                {
                  founderIds: cfg.founderIds.length > 0 ? cfg.founderIds : env.FOUNDER_IDS,
                  moderatorRoleIds: cfg.moderatorRoleIds,
                },
                { discordId: btnInt.user.id, roleIds: rIds },
              );
              const isMod = isOwner || lvl === 'FOUNDER' || lvl === 'MODERATOR';
              if (!isMod) return false;
              const isParticipant =
                match.playerADiscordId === btnInt.user.id ||
                match.playerBDiscordId === btnInt.user.id;
              if (isParticipant && !isOwner && lvl !== 'FOUNDER') return false;
              return true;
            },
            onModCancelConfirmed: async ({ interaction: btnInt, match }) => {
              const memberRoles = btnInt.member?.roles;
              const rIds = Array.isArray(memberRoles)
                ? memberRoles
                : memberRoles
                  ? Array.from(memberRoles.cache.keys())
                  : [];
              await moderationService.resolveMatch({
                guildId: match.guildId,
                actor: { discordId: btnInt.user.id, roleIds: rIds },
                matchCode: match.matchCode,
                action: 'void',
                reason: `Force-cancelled in-thread by moderator <@${btnInt.user.id}>`,
              });
            },
            onModVerifyClip: async ({ interaction: btnInt, match }) => {
              const cfg = await guildConfigService.ensureGuildConfig(match.guildId);
              const memberRoles = btnInt.member?.roles;
              const rIds = Array.isArray(memberRoles)
                ? memberRoles
                : memberRoles
                  ? Array.from(memberRoles.cache.keys())
                  : [];
              const isOwner = btnInt.guild?.ownerId === btnInt.user.id;
              const lvl = rbacService.resolveRoleLevel(
                {
                  founderIds: cfg.founderIds.length > 0 ? cfg.founderIds : env.FOUNDER_IDS,
                  moderatorRoleIds: cfg.moderatorRoleIds,
                },
                { discordId: btnInt.user.id, roleIds: rIds },
              );
              if (!isOwner && lvl !== 'FOUNDER' && lvl !== 'MODERATOR') {
                return { allowed: false, reason: 'Only Moderators can verify clips.' };
              }
              const isParticipant =
                match.playerADiscordId === btnInt.user.id ||
                match.playerBDiscordId === btnInt.user.id;
              if (isParticipant && !isOwner && lvl !== 'FOUNDER') {
                return {
                  allowed: false,
                  reason: 'Conflict of Interest: you cannot verify the clip of a match you played in.',
                };
              }
              if (
                match.clipReviewStatus === 'VERIFIED' ||
                match.clipReviewStatus === 'REJECTED' ||
                match.status === 'CANCELLED'
              ) {
                return {
                  allowed: false,
                  reason: `Clip cannot be verified (current status: ${match.clipReviewStatus ?? match.status}).`,
                };
              }
              // P0.2: If match was held awaiting mod clip approval, award ELO atomically now
              if (
                match.status === 'UNDER_REVIEW' &&
                match.clipReviewStatus === 'PENDING_MOD_APPROVAL' &&
                match.playerBDiscordId &&
                match.pointsA !== null &&
                match.pointsB !== null
              ) {
                await eloService.applyMatchOutcomeWithAtomicClaim({
                  input: {
                    guildId: match.guildId,
                    matchId: match.id,
                    matchCode: match.matchCode,
                    playerADiscordId: match.playerADiscordId,
                    playerBDiscordId: match.playerBDiscordId,
                    pointsA: match.pointsA,
                    pointsB: match.pointsB,
                    priorMatches24h: match.priorMatches24h,
                    actorDiscordId: btnInt.user.id,
                    note: `Mod clip approved in #1v1-clips by ${btnInt.user.id}`,
                  },
                  expectedStatuses: ['UNDER_REVIEW'],
                  nextStatus: 'COMPLETED',
                  matchUpdate: {
                    pointsA: match.pointsA,
                    pointsB: match.pointsB,
                    winnerDiscordId: match.winnerDiscordId,
                    resultSource: 'PLAYER_CONFIRMED',
                    confirmTimerPaused: false,
                    completedAt: new Date(),
                  },
                });
              }
              const updated = await prisma.match.updateMany({
                where: {
                  id: match.id,
                  NOT: { clipReviewStatus: { in: ['VERIFIED', 'REJECTED'] } },
                },
                data: { clipReviewStatus: 'VERIFIED', clipVerifiedByDiscordId: btnInt.user.id },
              });
              if (updated.count === 0) {
                return { allowed: false, reason: 'Clip was already reviewed by another moderator.' };
              }
              const [profA, profB] = await Promise.all([
                prisma.playerProfile.findUnique({
                  where: { guildId_discordId: { guildId: match.guildId, discordId: match.playerADiscordId } },
                  select: { robloxUsername: true },
                }),
                match.playerBDiscordId
                  ? prisma.playerProfile.findUnique({
                      where: { guildId_discordId: { guildId: match.guildId, discordId: match.playerBDiscordId } },
                      select: { robloxUsername: true },
                    })
                  : Promise.resolve(null),
              ]);
              await auditService.record({
                guildId: match.guildId,
                actorDiscordId: btnInt.user.id,
                actorRoleLevel: rbacService.toStaffRoleLevel(isOwner ? 'FOUNDER' : lvl),
                action: 'clip-verify',
                targetEntityId: match.matchCode,
                reason: `Verified match clip in #1v1-clips`,
                allowed: true,
              });
              return {
                allowed: true,
                playerALabel: `<@${match.playerADiscordId}> (@${profA?.robloxUsername ?? 'unlinked'})`,
                playerBLabel: match.playerBDiscordId
                  ? `<@${match.playerBDiscordId}> (@${profB?.robloxUsername ?? 'unlinked'})`
                  : 'TBD',
              };
            },
            onModRejectClipCheck: async ({ interaction: btnInt, match }) => {
              const cfg = await guildConfigService.ensureGuildConfig(match.guildId);
              const memberRoles = btnInt.member?.roles;
              const rIds = Array.isArray(memberRoles)
                ? memberRoles
                : memberRoles
                  ? Array.from(memberRoles.cache.keys())
                  : [];
              const isOwner = btnInt.guild?.ownerId === btnInt.user.id;
              const lvl = rbacService.resolveRoleLevel(
                {
                  founderIds: cfg.founderIds.length > 0 ? cfg.founderIds : env.FOUNDER_IDS,
                  moderatorRoleIds: cfg.moderatorRoleIds,
                },
                { discordId: btnInt.user.id, roleIds: rIds },
              );
              if (!isOwner && lvl !== 'FOUNDER' && lvl !== 'MODERATOR') {
                return { allowed: false, reason: 'Only Moderators can reject clips.' };
              }
              const isParticipant =
                match.playerADiscordId === btnInt.user.id ||
                match.playerBDiscordId === btnInt.user.id;
              if (isParticipant && !isOwner && lvl !== 'FOUNDER') {
                return {
                  allowed: false,
                  reason: 'Conflict of Interest: you cannot reject the clip of a match you played in.',
                };
              }
              return { allowed: true };
            },
            onModRejectClipConfirmed: async ({ interaction: btnInt, match }) => {
              const memberRoles = btnInt.member?.roles;
              const rIds = Array.isArray(memberRoles)
                ? memberRoles
                : memberRoles
                  ? Array.from(memberRoles.cache.keys())
                  : [];
              const isOwner = btnInt.guild?.ownerId === btnInt.user.id;
              const action =
                match.status === 'COMPLETED' || match.status === 'FORFEITED'
                  ? 'void_completed'
                  : 'void';
              await moderationService.resolveMatch({
                guildId: match.guildId,
                actor: { discordId: btnInt.user.id, roleIds: rIds },
                isGuildOwner: isOwner,
                matchCode: match.matchCode,
                action,
                reason: `Clip rejected in #1v1-clips by <@${btnInt.user.id}> — ELO reversed/voided`,
                clipReviewStatus: 'REJECTED',
                clipVerifiedByDiscordId: btnInt.user.id,
              });
              if (action === 'void') {
                await prisma.match.update({
                  where: { id: match.id },
                  data: { clipReviewStatus: 'REJECTED', clipVerifiedByDiscordId: btnInt.user.id },
                });
              }
              return {
                ok: true,
                message: `Clip rejected for match \`${match.matchCode}\` — ELO reversed/voided.`,
              };
            },
            onDeleteThreadRequested: async ({ interaction: btnInt, match }) => {
              const cfg = await guildConfigService.ensureGuildConfig(match.guildId);
              const memberRoles = btnInt.member?.roles;
              const rIds = Array.isArray(memberRoles)
                ? memberRoles
                : memberRoles
                  ? Array.from(memberRoles.cache.keys())
                  : [];
              const lvl = rbacService.resolveRoleLevel(
                {
                  founderIds:
                    cfg.founderIds.length > 0 ? cfg.founderIds : env.FOUNDER_IDS,
                  moderatorRoleIds: cfg.moderatorRoleIds,
                },
                { discordId: btnInt.user.id, roleIds: rIds },
              );
              if (lvl !== 'FOUNDER' && lvl !== 'MODERATOR') {
                return { allowed: false, reason: 'Only Moderators can delete this match thread.' };
              }
              if (match.status === 'DISPUTED' && discordClient) {
                const res = await ticketLogService
                  .postTranscriptToTicketLogs({
                    client: discordClient,
                    guildId: match.guildId,
                    ticketLogsChannelId: cfg.ticketLogsChannelId,
                    code: `MATCH-${match.matchCode}`,
                    category: 'MATCH_DISPUTE',
                    openerDiscordId: match.playerADiscordId,
                    closerDiscordId: btnInt.user.id,
                    verdict: 'Disputed match thread deleted by moderator',
                    channelIds: match.threadId ? [match.threadId] : [],
                  })
                  .catch(() => ({ posted: false, messageId: null, channelId: null }));
                if (!res.posted) {
                  return {
                    allowed: false,
                    reason:
                      'Cannot delete disputed match thread: `#ticket-logs` transcript upload failed or is not configured.',
                  };
                }
              }
              return { allowed: true };
            },
            onDeleteThreadConfirmed: async ({ interaction: btnInt, match }) => {
              const cfg = await guildConfigService.ensureGuildConfig(match.guildId);
              const memberRoles = btnInt.member?.roles;
              const rIds = Array.isArray(memberRoles)
                ? memberRoles
                : memberRoles
                  ? Array.from(memberRoles.cache.keys())
                  : [];
              const lvl = rbacService.resolveRoleLevel(
                {
                  founderIds:
                    cfg.founderIds.length > 0 ? cfg.founderIds : env.FOUNDER_IDS,
                  moderatorRoleIds: cfg.moderatorRoleIds,
                },
                { discordId: btnInt.user.id, roleIds: rIds },
              );
              await auditService.record({
                guildId: match.guildId,
                actorDiscordId: btnInt.user.id,
                actorRoleLevel: rbacService.toStaffRoleLevel(lvl),
                action: 'match-thread-delete',
                targetEntityId: match.matchCode,
                reason: `Deleted 1v1 match thread ${match.matchCode}`,
                allowed: true,
              });
              if (match.threadId) {
                ticketLogService.untrackChannel(match.threadId);
              }
            },
          });
          if (handledMatch) return;

          await handleTicketButtonInteraction({
            interaction,
            client: discordClient,
            ticketService,
            logger,
            onTicketClosed: async (closed, closerDiscordId) => {
              if (!discordClient) {
                return { posted: false, messageId: null, channelId: null };
              }
              const cfg = await guildConfigService.ensureGuildConfig(closed.guildId);
              return ticketLogService.postTranscriptToTicketLogs({
                client: discordClient,
                guildId: closed.guildId,
                ticketLogsChannelId: cfg.ticketLogsChannelId,
                code: closed.ticketCode,
                category: closed.category,
                openerDiscordId: closed.openerDiscordId,
                closerDiscordId,
                verdict: closed.resolutionSummary ?? 'Closed via ticket button',
                channelIds: closed.threadId ? [closed.threadId] : [],
              });
            },
            onTicketReopened: (reopened) => {
              if (reopened.threadId) {
                ticketLogService.trackChannel(reopened.threadId, {
                  guildId: reopened.guildId,
                  ticketId: reopened.id,
                  matchId: reopened.matchId,
                });
              }
            },
            onTicketDeleted: (ticket) => {
              if (ticket.threadId) {
                ticketLogService.untrackChannel(ticket.threadId);
              }
            },
            getTicketLogsChannelId: async (guildId) => {
              const cfg = await guildConfigService.ensureGuildConfig(guildId);
              return cfg.ticketLogsChannelId;
            },
            isStaffMember: async (guildId, discordId, roleIds) => {
              const cfg = await guildConfigService.ensureGuildConfig(guildId);
              const lvl = rbacService.resolveRoleLevel(
                {
                  founderIds:
                    cfg.founderIds.length > 0 ? cfg.founderIds : env.FOUNDER_IDS,
                  moderatorRoleIds: cfg.moderatorRoleIds,
                },
                { discordId, roleIds },
              );
              return lvl === 'FOUNDER' || lvl === 'MODERATOR';
            },
            onDisputeCloseRequested: async ({ interaction: btnInt, match }) => {
              const cfg = await guildConfigService.ensureGuildConfig(match.guildId);
              const memberRoles = btnInt.member?.roles;
              const rIds = Array.isArray(memberRoles)
                ? memberRoles
                : memberRoles
                  ? Array.from(memberRoles.cache.keys())
                  : [];
              const lvl = await rbacService.assertAccessLevel(
                {
                  guildId: match.guildId,
                  founderIds:
                    cfg.founderIds.length > 0 ? cfg.founderIds : env.FOUNDER_IDS,
                  moderatorRoleIds: cfg.moderatorRoleIds,
                  modMaxPenaltiesPerHour: cfg.modMaxPenaltiesPerHour,
                },
                { discordId: btnInt.user.id, roleIds: rIds },
                'MODERATOR',
                'ticket1v1close',
              );
              const isParticipant =
                match.playerADiscordId === btnInt.user.id ||
                match.playerBDiscordId === btnInt.user.id;
              if (isParticipant && lvl !== 'FOUNDER') {
                throw new AuthorizationError(
                  'Conflict of Interest: you cannot resolve a match you participated in (Founder required).',
                  'COI_SELF_MATCH',
                );
              }
              const ids = [match.playerADiscordId, match.playerBDiscordId].filter(
                (x): x is string => Boolean(x),
              );
              const profiles = await prisma.playerProfile.findMany({
                where: { guildId: match.guildId, discordId: { in: ids } },
                select: { discordId: true, robloxUsername: true },
              });
              const pMap = new Map(profiles.map((p) => [p.discordId, p.robloxUsername]));
              const labelA =
                pMap.get(match.playerADiscordId) ??
                `PlayerA_${match.playerADiscordId.slice(-4)}`;
              const labelB = match.playerBDiscordId
                ? pMap.get(match.playerBDiscordId) ??
                  `PlayerB_${match.playerBDiscordId.slice(-4)}`
                : 'Player B';
              await btnInt.reply({
                content: `⚖️ **Resolve Disputed Match \`${match.matchCode}\`** — Who won?`,
                components: buildTicket1v1CloseButtons({
                  matchCode: match.matchCode,
                  playerALabel: labelA,
                  playerBLabel: labelB,
                }),
                flags: 64,
              });
            },
          });
        }
      }
    },
  });

  discordRoleSync = createDiscordVerificationRoleSync(discordClient, logger, {
    getRankRoleIds: async (guildId) => {
      const ranks = await eloStore.getRankDefinitions(guildId);
      return ranks
        .map((r) => r.discordRoleId)
        .filter((id): id is string => Boolean(id));
    },
  });
  discordRoleAdapter = createDiscordMemberRoleAdapter(discordClient);
  discordStreakPublisher = createDiscordStreakPublisher(discordClient);
  discordStaffAlertPublisher = createDiscordStaffAlertPublisher(discordClient);
  discordProvisioningAdapter = createDiscordGuildProvisioningAdapter(discordClient);

  // Welcome embed on guildMemberAdd
  bindWelcomeMemberListener(
    discordClient,
    async (guildId) => {
      const config = await guildConfigService.findByGuildId(guildId);
      if (!config) return null;
      return {
        welcomeChannelId: config.welcomeChannelId,
        verificationChannelId: config.verificationChannelId,
        rulesChannelId: config.rulesChannelId,
        lockedRoleId: config.lockedRoleId,
      };
    },
    logger,
  );

  // Dispatch StaffAuditLog entries to #staff-audit-log
  auditService.addSink(async (entry) => {
    if (!discordClient?.isReady()) return;
    const config = await guildConfigService.findByGuildId(entry.guildId);
    if (!config?.staffAuditLogChannelId) return;
    const channel = await discordClient.channels.fetch(config.staffAuditLogChannelId);
    if (!channel || !channel.isTextBased() || !('send' in channel)) return;

    const embed = new EmbedBuilder()
      .setTitle(
        entry.allowed
          ? '📋 Staff Action Logged'
          : '🚫 Unauthorized Staff Attempt Blocked',
      )
      .setColor(entry.allowed ? 0x3498db : 0xe74c3c)
      .addFields(
        {
          name: 'Actor',
          value: `<@${entry.actorDiscordId}> (\`${entry.actorRoleLevel ?? 'NONE'}\`)`,
          inline: true,
        },
        { name: 'Action', value: `\`${entry.action}\``, inline: true },
        {
          name: 'Target',
          value: entry.targetDiscordId ? `<@${entry.targetDiscordId}>` : 'N/A',
          inline: true,
        },
        { name: 'Reason', value: entry.reason },
      )
      .setFooter({ text: `Audit ID: ${entry.id}` })
      .setTimestamp(entry.createdAt);

    await (
      channel as TextBasedChannel & {
        send: (opts: { embeds: EmbedBuilder[] }) => Promise<unknown>;
      }
    ).send({ embeds: [embed] });
  });

  // Bind Anti-Nuke AuditLog Watchdog & Anti-Raid Honeypot/Join-Raid Shield
  discordAntiRaidActions = createDiscordAntiRaidActions(
    discordClient,
    async (guildId, locked) => {
      await adminStore.updateGuildConfig(guildId, { lockdownActive: locked });
    },
    logger,
  );
  bindAntiRaidListeners(
    discordClient,
    antiRaidService,
    async (guildId) => loadAntiRaidGuildPolicy(guildId),
    logger,
  );

  bindQuarantineChannelCreateListener({
    client: discordClient,
    loadConfig: async (guildId) => {
      const cfg = await guildConfigService.findByGuildId(guildId);
      if (!cfg) return null;
      return {
        quarantinedRoleId: resolveQuarantineRoleId(cfg),
        rulesChannelId: cfg.rulesChannelId,
        doNotTypeChannelId: cfg.doNotTypeChannelId,
      };
    },
    logger,
  });

  bindTicketMessageLogListeners(discordClient, ticketLogService, logger);

  // Phase 20: Hardened Prefix Moderation Suite (?warn, ?warncheck, ?ban, ?kick)
  discordClient.on('messageCreate', (message) => {
    void handlePrefixModerationMessage(message, staffModDeps).catch((err) => {
      logger.error(
        { errMessage: redactSecrets(err instanceof Error ? err.message : String(err)), guildId: message.guildId },
        'Prefix moderation handler failed',
      );
    });
  });

  // Phase 20: Unauthorized Bot Detection (guildMemberAdd + AuditLogEvent.BotAdd)
  discordClient.on('guildMemberAdd', (member) => {
    if (!member.user.bot) return;
    void (async () => {
      try {
        const cfg = await guildConfigService.findByGuildId(member.guild.id);
        const founderIds =
          cfg && cfg.founderIds.length > 0 ? cfg.founderIds : env.FOUNDER_IDS;
        const logs = await member.guild
          .fetchAuditLogs({ type: AuditLogEvent.BotAdd, limit: 5 })
          .catch(() => null);
        const entry = logs?.entries.find((e) => e.target?.id === member.id);
        const adderId = entry?.executor?.id ?? null;
        const authorized =
          adderId !== null &&
          (adderId === member.guild.ownerId || founderIds.includes(adderId));
        if (!authorized) {
          await sendSecurityAlertAndDmOwner(
            member.guild.id,
            `🚨 **UNAUTHORIZED BOT ADDED**\n• **Bot:** <@${member.id}> (\`${member.user.tag}\` / \`${member.id}\`)\n• **Added By:** ${adderId ? `<@${adderId}> (\`${adderId}\`)` : 'Unknown (audit log unavailable)'}\n• Verify immediately and kick/revoke permissions if unauthorized!`,
          );
        }
      } catch (err) {
        logger.warn({ err, guildId: member.guild.id }, 'BotAdd audit monitor failed');
      }
    })();
  });

  // Phase 20: Privilege Escalation Monitor (guildMemberUpdate & roleUpdate)
  const DANGEROUS_PERMS = [
    { bit: PermissionFlagsBits.Administrator, name: 'Administrator' },
    { bit: PermissionFlagsBits.ManageGuild, name: 'ManageGuild' },
    { bit: PermissionFlagsBits.ManageRoles, name: 'ManageRoles' },
    { bit: PermissionFlagsBits.ManageWebhooks, name: 'ManageWebhooks' },
    { bit: PermissionFlagsBits.BanMembers, name: 'BanMembers' },
  ] as const;

  discordClient.on('roleUpdate', (oldRole, newRole) => {
    const added = DANGEROUS_PERMS.filter(
      (p) => !oldRole.permissions.has(p.bit) && newRole.permissions.has(p.bit),
    ).map((p) => p.name);
    if (added.length === 0) return;
    void (async () => {
      try {
        const cfg = await guildConfigService.findByGuildId(newRole.guild.id);
        const founderIds =
          cfg && cfg.founderIds.length > 0 ? cfg.founderIds : env.FOUNDER_IDS;
        const logs = await newRole.guild
          .fetchAuditLogs({ type: AuditLogEvent.RoleUpdate, limit: 5 })
          .catch(() => null);
        const entry = logs?.entries.find((e) => e.target?.id === newRole.id);
        const actorId = entry?.executor?.id ?? null;
        if (actorId && (actorId === newRole.guild.ownerId || founderIds.includes(actorId))) {
          return;
        }
        await sendSecurityAlertAndDmOwner(
          newRole.guild.id,
          `⚠️ **PRIVILEGE ESCALATION (ROLE UPDATE)**\n• **Role:** <@&${newRole.id}> (\`${newRole.name}\`)\n• **Added Perms:** \`${added.join(', ')}\`\n• **Actor:** ${actorId ? `<@${actorId}> (\`${actorId}\`)` : 'Unknown'}`,
        );
      } catch (err) {
        logger.warn({ err, guildId: newRole.guild.id }, 'roleUpdate escalation monitor failed');
      }
    })();
  });

  discordClient.on('guildMemberUpdate', (oldMember, newMember) => {
    if (oldMember.roles.cache.size === newMember.roles.cache.size) return;
    const addedRoles = newMember.roles.cache.filter(
      (r) => !oldMember.roles.cache.has(r.id),
    );
    const dangerousAdded = addedRoles.filter((r) =>
      DANGEROUS_PERMS.some((p) => r.permissions.has(p.bit)),
    );
    if (dangerousAdded.size === 0) return;
    void (async () => {
      try {
        const cfg = await guildConfigService.findByGuildId(newMember.guild.id);
        const founderIds =
          cfg && cfg.founderIds.length > 0 ? cfg.founderIds : env.FOUNDER_IDS;
        const logs = await newMember.guild
          .fetchAuditLogs({ type: AuditLogEvent.MemberRoleUpdate, limit: 5 })
          .catch(() => null);
        const entry = logs?.entries.find((e) => e.target?.id === newMember.id);
        const actorId = entry?.executor?.id ?? null;
        if (actorId && (actorId === newMember.guild.ownerId || founderIds.includes(actorId))) {
          return;
        }
        const roleLabels = dangerousAdded.map((r) => `<@&${r.id}> (\`${r.name}\`)`).join(', ');
        await sendSecurityAlertAndDmOwner(
          newMember.guild.id,
          `⚠️ **PRIVILEGE ESCALATION (MEMBER ROLE)**\n• **Member:** <@${newMember.id}> (\`${newMember.id}\`)\n• **Dangerous Role(s) Added:** ${roleLabels}\n• **Actor:** ${actorId ? `<@${actorId}> (\`${actorId}\`)` : 'Unknown'}`,
        );
      } catch (err) {
        logger.warn({ err, guildId: newMember.guild.id }, 'guildMemberUpdate escalation monitor failed');
      }
    })();
  });

  // Auto-heal when a tracked match thread or ticket thread is manually deleted
  const handleDeletedChannelOrThread = async (channelId: string, guildId: string | null) => {
    try {
      const orphanedMatch = await prisma.match.findFirst({
        where: {
          threadId: channelId,
          status: { in: ['OPEN', 'IN_PROGRESS', 'PENDING_CONFIRMATION'] },
        },
      });
      if (orphanedMatch) {
        await prisma.match.update({
          where: { id: orphanedMatch.id },
          data: { status: 'CANCELLED', completedAt: new Date() },
        });
        ticketLogService.untrackChannel(channelId);
        logger.warn(
          { guildId: orphanedMatch.guildId, matchCode: orphanedMatch.matchCode, channelId },
          'Auto-cancelled orphaned match after thread/channel deletion',
        );
      }

      const orphanedTicket = await prisma.ticket.findFirst({
        where: {
          threadId: channelId,
          status: { in: ['OPEN', 'CLAIMED'] },
        },
      });
      if (orphanedTicket && discordClient) {
        await prisma.ticket.update({
          where: { id: orphanedTicket.id },
          data: {
            status: 'CLOSED',
            resolutionSummary: 'Auto-closed because Discord thread/channel was deleted',
            resolvedAt: new Date(),
          },
        });
        const cfg = await guildConfigService.findByGuildId(orphanedTicket.guildId);
        await ticketLogService
          .postTranscriptToTicketLogs({
            client: discordClient,
            guildId: orphanedTicket.guildId,
            ticketLogsChannelId: cfg?.ticketLogsChannelId ?? null,
            code: orphanedTicket.ticketCode,
            category: orphanedTicket.category,
            openerDiscordId: orphanedTicket.openerDiscordId,
            closerDiscordId: discordClient.user?.id ?? 'system',
            verdict: 'Thread/channel deleted externally (auto-closed)',
            channelIds: [channelId],
          })
          .catch(() => undefined);
      }
      if (guildId) {
        ticketLogService.untrackChannel(channelId);
      }
    } catch (err) {
      logger.warn({ err, channelId }, 'Failed auto-cleanup on deleted thread/channel');
    }
  };
  discordClient.on('threadDelete', (thread) => {
    void handleDeletedChannelOrThread(thread.id, thread.guildId);
  });
  discordClient.on('channelDelete', (channel) => {
    const gId = 'guildId' in channel ? channel.guildId : null;
    void handleDeletedChannelOrThread(channel.id, gId);
  });
  void ticketLogService
    .hydrate()
    .then((count) => logger.info({ count }, 'Hydrated tracked ticket/match channels'))
    .catch((err) => logger.warn({ err }, 'Failed to hydrate tracked ticket channels'));

  // Silent no-ping message & deleted history logger (intentionally no commands)
  const messageLogChannelCache = new Map<string, { channelId: string | null; expiresAt: number }>();
  bindSilentMessageLogger(
    discordClient,
    async (guildId) => {
      const now = Date.now();
      const cached = messageLogChannelCache.get(guildId);
      if (cached && cached.expiresAt > now) {
        return cached.channelId;
      }
      const config = await guildConfigService.findByGuildId(guildId);
      const channelId = config?.messageLogChannelId ?? null;
      messageLogChannelCache.set(guildId, { channelId, expiresAt: now + 60_000 });
      return channelId;
    },
    logger,
  );

  const antiNukeNotifier = createDiscordAntiNukeNotifier(
    discordClient,
    logger,
    async (guildId, reason) => {
      const policy = await loadAntiRaidGuildPolicy(guildId);
      await discordAntiRaidActions.setPublicChannelsLockdown({
        guildId,
        channelIds: policy.publicChannelIds,
        verifiedRoleId: policy.verifiedRoleId,
        locked: true,
        reason,
      });
      await adminStore.updateGuildConfig(guildId, { lockdownActive: true });
    },
  );
  const antiNukeWatchdog = new AntiNukeWatchdogService(
    securityAlertStore,
    antiNukeNotifier,
    logger,
    env.DISCORD_CLIENT_ID || undefined,
  );

  // Register housekeeping & legacy ScheduledJobType handlers so no job ever gets stuck unhandled
  scheduler.registerHandler('TTL_CLEANUP', async () => {
    const now = new Date();
    const verificationPruned = await verificationStore.pruneExpiredVerificationRecords(now);
    const jobsPruned = await jobStore.pruneFinishedJobs(
      new Date(now.getTime() - 7 * 86_400_000),
    );
    antiRaidService.pruneExpired(now.getTime());
    antiNukeWatchdog.pruneWindows(now.getTime());
    const ticketLogsPruned = await ticketLogService.pruneOldLogs(30, now).catch(() => 0);
    logger.info(
      { ...verificationPruned, jobsPruned, ticketLogsPruned },
      'Completed scheduled TTL cleanup',
    );
    // Reschedule next TTL cleanup in 6 hours
    await scheduler.schedule({
      guildId: 'system',
      jobType: 'TTL_CLEANUP',
      dedupeKey: 'system:ttl-cleanup',
      runAt: new Date(now.getTime() + 6 * 60 * 60_000),
      payload: {},
    });
  });

  scheduler.registerHandler('QUEUE_BAN_EXPIRE', async (job) => {
    logger.debug({ jobId: job.id }, 'QUEUE_BAN_EXPIRE evaluated (bans auto-expire by expiresAt)');
  });
  scheduler.registerHandler('PAIR_LOCK_EXPIRE', async (job) => {
    logger.debug({ jobId: job.id }, 'PAIR_LOCK_EXPIRE evaluated (locks auto-expire by expiresAt)');
  });
  scheduler.registerHandler('ANTI_NUKE_UNLOCK', async (job) => {
    if (!job.guildId) return;
    const policy = await loadAntiRaidGuildPolicy(job.guildId);
    if (!policy.lockdownActive) return;
    await discordAntiRaidActions.setPublicChannelsLockdown({
      guildId: job.guildId,
      channelIds: policy.publicChannelIds,
      verifiedRoleId: policy.verifiedRoleId,
      locked: false,
      reason: 'Scheduled anti-nuke unlock',
    });
    await adminStore.updateGuildConfig(job.guildId, { lockdownActive: false });
  });

  bindAntiNukeListeners(
    discordClient,
    antiNukeWatchdog,
    async (guildId) => {
      const config = await guildConfigService.findByGuildId(guildId);
      if (!config) return null;
      return {
        guildId,
        founderIds:
          config.founderIds.length > 0 ? config.founderIds : env.FOUNDER_IDS,
        staffSecurityAlertsChannelId: config.staffSecurityAlertsChannelId,
        antiNukeEnabled: config.antiNukeEnabled,
        antiNukeLockdownEnabled: config.antiNukeLockdownEnabled,
        antiNukeWindowSeconds: config.antiNukeWindowSeconds,
        antiNukeDeleteThreshold: config.antiNukeDeleteThreshold,
        antiNukeBanKickThreshold: config.antiNukeBanKickThreshold,
        antiNukeWebhookThreshold: config.antiNukeWebhookThreshold,
      };
    },
    logger,
  );

  // Start HTTP Server (Render keep-alive + Ability Arena League Web Portal + Roblox OAuth 2.0 routes)
  const portalData = new PrismaPortalDataProvider(
    prisma,
    env.DISCORD_GUILD_ID || undefined,
  );
  const httpServer = await createHttpServer({
    logger,
    rateLimitMax: env.HTTP_RATE_LIMIT_MAX,
    rateLimitWindowMs: env.HTTP_RATE_LIMIT_WINDOW_MS,
    healthProvider,
    verificationService,
    portalData,
  });

  const listenPort = Number(process.env.PORT) || env.PORT || env.API_PORT;
  await httpServer.listen({ host: env.HOST, port: listenPort });
  logger.info({ host: env.HOST, port: listenPort }, 'Fastify HTTP server listening');

  const keepAlive = new KeepAliveService(
    {
      enabled: env.KEEP_ALIVE_ENABLED,
      publicBaseUrl: env.PUBLIC_BASE_URL,
      intervalMs: env.KEEP_ALIVE_INTERVAL_MS,
    },
    logger,
  );
  keepAlive.start();
  smartQueueService.startBackgroundLoop(5_000);

  // Start persistent scheduler (if DB reachable)
  try {
    await scheduler.start();
    const bootNow = Date.now();
    await scheduler.schedule({
      guildId: 'system',
      jobType: 'STALE_MATCH_SWEEP',
      dedupeKey: 'system:stale-match-sweep',
      runAt: new Date(bootNow + 5 * 60_000),
      payload: {},
    });
    await scheduler.schedule({
      guildId: 'system',
      jobType: 'TTL_CLEANUP',
      dedupeKey: 'system:ttl-cleanup',
      runAt: new Date(bootNow + 10 * 60_000),
      payload: {},
    });
    logger.info('Persistent JobScheduler started');
  } catch (err) {
    logger.warn(
      { err },
      'JobScheduler failed to start immediately (DB may be offline)',
    );
  }

  // Optionally deploy slash commands and connect Discord bot
  if (env.DISCORD_BOT_TOKEN) {
    if (env.AUTO_DEPLOY_COMMANDS_ON_BOOT && env.DISCORD_CLIENT_ID) {
      try {
        const deployedCount = await deploySlashCommands({
          token: env.DISCORD_BOT_TOKEN,
          clientId: env.DISCORD_CLIENT_ID,
          guildId: env.DISCORD_GUILD_ID || undefined,
          registry,
          logger,
        });
        logger.info(
          { deployedCount, guildId: env.DISCORD_GUILD_ID || 'global' },
          'Slash commands synced on boot',
        );
      } catch (err) {
        const apiErr = err as {
          code?: string | number;
          status?: number;
          rawError?: unknown;
          message?: string;
        };
        logger.error(
          {
            errCode: apiErr?.code,
            errStatus: apiErr?.status,
            errRawError: apiErr?.rawError,
            errMessage: redactSecrets(apiErr?.message ?? String(err)),
          },
          'AUTO_DEPLOY_COMMANDS_ON_BOOT failed',
        );
      }
    }

    await discordClient.login(env.DISCORD_BOT_TOKEN);
  } else {
    logger.warn('DISCORD_BOT_TOKEN not set; running in HTTP-only mode');
  }

  const shutdown = async (signal: string): Promise<void> => {
    logger.info({ signal }, 'Shutting down AACL bot gracefully');
    keepAlive.stop();
    smartQueueService.stopBackgroundLoop();
    scheduler.stop();
    await httpServer.close().catch(() => undefined);
    discordClient?.destroy();
    await disconnectPrisma();
    process.exit(0);
  };

  process.on('unhandledRejection', (reason) => {
    const safeReason = redactSecrets(
      reason instanceof Error ? (reason.stack ?? reason.message) : String(reason),
    );
    logger.error({ errMessage: safeReason }, 'Unhandled promise rejection (kept alive)');
  });

  process.once('SIGINT', () => void shutdown('SIGINT'));
  process.once('SIGTERM', () => void shutdown('SIGTERM'));
}

void bootstrap().catch((err) => {
  console.error(
    'Fatal startup error:',
    redactSecrets(err instanceof Error ? (err.stack ?? err.message) : String(err)),
  );
  process.exit(1);
});
