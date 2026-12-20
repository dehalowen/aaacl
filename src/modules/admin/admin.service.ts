import type { AbilityOption, GuildConfig, Prisma } from '@prisma/client';
import { NotFoundError, ValidationError } from '../../shared/errors.js';
import type { StaffAuditService } from '../security/audit.service.js';
import type {
  ActorIdentity,
  RbacGuildPolicy,
  RbacService,
} from '../security/rbac.service.js';
import {
  resolveRankForElo,
  type RankSyncService,
  type RankTierDefinition,
} from '../elo/rank-sync.service.js';
import type {
  AdminStore,
  SeasonRolloverPlayerMutation,
} from './admin.store.js';

export interface StaffSetupChannelSpec {
  key: keyof Pick<
    GuildConfig,
    | 'welcomeChannelId'
    | 'verificationChannelId'
    | 'rulesChannelId'
    | 'searchChannelId'
    | 'duelChannelId'
    | 'resultsChannelId'
    | 'clipsChannelId'
    | 'streaksChannelId'
    | 'leaderboardChannelId'
    | 'botCommandsChannelId'
    | 'ticketsChannelId'
    | 'ticketLogsChannelId'
    | 'honeypotChannelId'
    | 'staffAlertsChannelId'
    | 'staffAuditLogChannelId'
    | 'staffSecurityAlertsChannelId'
    | 'staffModChatChannelId'
    | 'messageLogChannelId'
  >;
  name: string;
  slug: string;
  category: string;
  visibility: 'PUBLIC' | 'VERIFIED_ONLY' | 'LOCKED_STAFF' | 'FOUNDERS_ONLY' | 'HONEYPOT';
  topic: string;
}

export const AACL_CHANNEL_SPECS: readonly StaffSetupChannelSpec[] = [
  {
    key: 'welcomeChannelId',
    name: '👋・welcome',
    slug: 'welcome',
    category: '📌 INFO & START',
    visibility: 'PUBLIC',
    topic: 'welcome to Ability Arena League (AAL), verify your roblox account to start playing',
  },
  {
    key: 'rulesChannelId',
    name: '📜・rules',
    slug: 'rules',
    category: '📌 INFO & START',
    visibility: 'PUBLIC',
    topic: 'AAL 3-round 1v1 rules, neutrality, elo formula, recording and disconnect rules',
  },
  {
    key: 'verificationChannelId',
    name: '🔐・verification',
    slug: 'verification',
    category: '📌 INFO & START',
    visibility: 'PUBLIC',
    topic: 'run /verify to link ur roblox account 1:1',
  },
  {
    key: 'honeypotChannelId',
    name: '🚫・do-not-type',
    slug: 'do-not-type',
    category: '📌 INFO & START',
    visibility: 'HONEYPOT',
    topic: 'do not type here, anti-raid trap for spam bots',
  },
  {
    key: 'searchChannelId',
    name: '⚔️・1vs1-search',
    slug: '1vs1-search',
    category: '⚔️ COMPETITIVE 1V1',
    visibility: 'VERIFIED_ONLY',
    topic: 'challenge players with /1v1 @player (verified players only)',
  },
  {
    key: 'duelChannelId',
    name: '⚔️・player-search',
    slug: 'player-search',
    category: '⚔️ COMPETITIVE 1V1',
    visibility: 'VERIFIED_ONLY',
    topic: 'challenge players directly with /1v1 @player',
  },
  {
    key: 'resultsChannelId',
    name: '📊・match-results',
    slug: 'match-results',
    category: '⚔️ COMPETITIVE 1V1',
    visibility: 'VERIFIED_ONLY',
    topic: 'submit and confirm 3-round results with /1vs1-results',
  },
  {
    key: 'clipsChannelId',
    name: '🎬・1v1-clips',
    slug: '1v1-clips',
    category: '⚔️ COMPETITIVE 1V1',
    visibility: 'VERIFIED_ONLY',
    topic: 'archived 1v1 proof clips and moderator review cards',
  },
  {
    key: 'streaksChannelId',
    name: '🔥・streaks',
    slug: 'streaks',
    category: '⚔️ COMPETITIVE 1V1',
    visibility: 'PUBLIC',
    topic: 'live win streak milestones and streak breaker announcements',
  },
  {
    key: 'leaderboardChannelId',
    name: '🏆・leaderboards',
    slug: 'leaderboards',
    category: '⚔️ COMPETITIVE 1V1',
    visibility: 'PUBLIC',
    topic: 'top AAL elo rankings',
  },
  {
    key: 'botCommandsChannelId',
    name: '🤖・bot-commands',
    slug: 'bot-commands',
    category: '💬 COMMUNITY & SUPPORT',
    visibility: 'PUBLIC',
    topic: 'check /elo, /ranks, /profile, /streaks, /leaderboard, /help',
  },
  {
    key: 'ticketsChannelId',
    name: '🎫・tickets',
    slug: 'tickets',
    category: '💬 COMMUNITY & SUPPORT',
    visibility: 'PUBLIC',
    topic: 'open dispute or clan-jumping tickets with /ticket-create',
  },
  {
    key: 'ticketLogsChannelId',
    name: '📜・ticket-logs',
    slug: 'ticket-logs',
    category: '🛡️ STAFF HQ',
    visibility: 'LOCKED_STAFF',
    topic: 'archived ticket HTML transcripts',
  },
  {
    key: 'staffAlertsChannelId',
    name: '🚨・staff-alerts',
    slug: 'staff-alerts',
    category: '🛡️ STAFF HQ',
    visibility: 'LOCKED_STAFF',
    topic: 'anti-abuse alerts (speed anomaly, pair farming, win-trading, duplicate clips)',
  },
  {
    key: 'staffAuditLogChannelId',
    name: '📋・staff-audit-log',
    slug: 'staff-audit-log',
    category: '🛡️ STAFF HQ',
    visibility: 'LOCKED_STAFF',
    topic: 'immutable audit trail of every staff action and blocked attempt',
  },
  {
    key: 'staffSecurityAlertsChannelId',
    name: '🛡️・staff-security-alerts',
    slug: 'staff-security-alerts',
    category: '🛡️ STAFF HQ',
    visibility: 'LOCKED_STAFF',
    topic: 'anti-nuke watchdog, honeypot, raid, and underage security alerts',
  },
  {
    key: 'staffModChatChannelId',
    name: '💬・staff-mod-chat',
    slug: 'staff-mod-chat',
    category: '🛡️ STAFF HQ',
    visibility: 'LOCKED_STAFF',
    topic: 'private staff coordination channel',
  },
  {
    key: 'messageLogChannelId',
    name: '🗂️・message-logs',
    slug: 'message-logs',
    category: '🛡️ STAFF HQ',
    visibility: 'FOUNDERS_ONLY',
    topic: 'silent message, edit, and deleted history archive (founders only)',
  },
] as const;

export interface GuildProvisioningAdapter {
  findChannelByName(
    guildId: string,
    name: string,
  ): Promise<{ id: string; name: string } | null>;
  createTextChannel(params: {
    guildId: string;
    name: string;
    category?: string;
    topic: string;
    visibility: 'PUBLIC' | 'VERIFIED_ONLY' | 'LOCKED_STAFF' | 'FOUNDERS_ONLY' | 'HONEYPOT';
    verifiedRoleId: string | null;
    moderatorRoleIds: readonly string[];
    founderIds: readonly string[];
  }): Promise<{ id: string; name: string }>;
  findRoleByName(
    guildId: string,
    name: string,
  ): Promise<{ id: string; name: string } | null>;
  createRankRole(params: {
    guildId: string;
    name: string;
    colorHex: string | null;
  }): Promise<{ id: string; name: string }>;
}

export interface StaffSetupActionItem {
  kind: 'CHANNEL' | 'RANK_ROLE' | 'SYSTEM_ROLE';
  name: string;
  action: 'WOULD_CREATE' | 'WOULD_BIND' | 'CREATED' | 'BOUND' | 'ALREADY_BOUND';
  id?: string;
}

export interface StaffSetupResult {
  dryRun: boolean;
  items: StaffSetupActionItem[];
}

export interface SeasonRolloverPreviewRow {
  discordId: string;
  robloxUsername: string | null;
  oldElo: number;
  newElo: number;
  delta: number;
  peakEloPreserved: number;
}

export interface SeasonRolloverResult {
  dryRun: boolean;
  closingSeasonNumber: number;
  nextSeasonNumber: number;
  seasonName: string;
  totalPlayersAffected: number;
  topPreview: SeasonRolloverPreviewRow[];
  snapshotsCreated: number;
  rolesSynced: number;
}

/**
 * Pure soft-reset formula: newElo = Math.max(0, Math.round(1000 + 0.5 * (oldElo - 1000)))
 */
export function computeSeasonSoftResetElo(oldElo: number): number {
  return Math.max(0, Math.round(1000 + 0.5 * (oldElo - 1000)));
}

function buildRbacPolicy(config: GuildConfig): RbacGuildPolicy {
  return {
    guildId: config.guildId,
    founderIds: config.founderIds,
    moderatorRoleIds: config.moderatorRoleIds,
    modMaxPenaltiesPerHour: config.modMaxPenaltiesPerHour,
  };
}

export class AdminService {
  constructor(
    private readonly store: AdminStore,
    private readonly rankSyncService: RankSyncService,
    private readonly rbacService: RbacService,
    private readonly auditService: StaffAuditService,
    private readonly provisioning?: GuildProvisioningAdapter,
  ) {}

  async getPublicGuildConfig(guildId: string): Promise<GuildConfig> {
    return this.store.getGuildConfig(guildId);
  }

  async runStaffSetup(params: {
    guildId: string;
    actor: ActorIdentity;
    dryRun?: boolean;
    setupRankRoles?: boolean;
  }): Promise<StaffSetupResult> {
    const dryRun = params.dryRun ?? true; // Default strictly dry_run: true
    const setupRankRoles = params.setupRankRoles ?? false;

    const config = await this.store.getGuildConfig(params.guildId);
    await this.rbacService.assertAccessLevel(
      buildRbacPolicy(config),
      params.actor,
      'FOUNDER',
      'staff-setup',
    );

    if (!this.provisioning) {
      throw new ValidationError(
        'discord client isnt connected, cant inspect guild channels right now',
      );
    }

    const items: StaffSetupActionItem[] = [];
    const configPatch: Prisma.GuildConfigUpdateInput = {};

    for (const spec of AACL_CHANNEL_SPECS) {
      const currentBoundId = config[spec.key];
      if (currentBoundId) {
        items.push({
          kind: 'CHANNEL',
          name: `#${spec.name}`,
          action: 'ALREADY_BOUND',
          id: currentBoundId,
        });
        continue;
      }

      const existing =
        (await this.provisioning.findChannelByName(params.guildId, spec.name)) ??
        (await this.provisioning.findChannelByName(params.guildId, spec.slug));

      if (existing) {
        if (dryRun) {
          items.push({
            kind: 'CHANNEL',
            name: `#${spec.name}`,
            action: 'WOULD_BIND',
            id: existing.id,
          });
        } else {
          configPatch[spec.key] = existing.id;
          items.push({
            kind: 'CHANNEL',
            name: `#${spec.name}`,
            action: 'BOUND',
            id: existing.id,
          });
        }
      } else {
        if (dryRun) {
          items.push({
            kind: 'CHANNEL',
            name: `#${spec.name}`,
            action: 'WOULD_CREATE',
          });
        } else {
          const created = await this.provisioning.createTextChannel({
            guildId: params.guildId,
            name: spec.name,
            category: spec.category,
            topic: spec.topic,
            visibility: spec.visibility,
            verifiedRoleId: config.verifiedRoleId,
            moderatorRoleIds: config.moderatorRoleIds,
            founderIds: config.founderIds,
          });
          configPatch[spec.key] = created.id;
          items.push({
            kind: 'CHANNEL',
            name: `#${spec.name}`,
            action: 'CREATED',
            id: created.id,
          });
        }
      }
    }

    // Bind or create Quarantined role (zero destructive perms)
    if (config.quarantineRoleId || config.quarantinedRoleId) {
      const resolvedQ = config.quarantinedRoleId ?? config.quarantineRoleId;
      items.push({
        kind: 'SYSTEM_ROLE',
        name: 'Quarantined',
        action: 'ALREADY_BOUND',
        id: resolvedQ ?? undefined,
      });
    } else {
      const existingQuarantine = await this.provisioning.findRoleByName(
        params.guildId,
        'Quarantined',
      );
      if (existingQuarantine) {
        if (dryRun) {
          items.push({
            kind: 'SYSTEM_ROLE',
            name: 'Quarantined',
            action: 'WOULD_BIND',
            id: existingQuarantine.id,
          });
        } else {
          configPatch.quarantineRoleId = existingQuarantine.id;
          configPatch.quarantinedRoleId = existingQuarantine.id;
          items.push({
            kind: 'SYSTEM_ROLE',
            name: 'Quarantined',
            action: 'BOUND',
            id: existingQuarantine.id,
          });
        }
      } else if (dryRun) {
        items.push({
          kind: 'SYSTEM_ROLE',
          name: 'Quarantined',
          action: 'WOULD_CREATE',
        });
      } else {
        const createdQ = await this.provisioning.createRankRole({
          guildId: params.guildId,
          name: 'Quarantined',
          colorHex: '#607D8B',
        });
        configPatch.quarantineRoleId = createdQ.id;
        configPatch.quarantinedRoleId = createdQ.id;
        items.push({
          kind: 'SYSTEM_ROLE',
          name: 'Quarantined',
          action: 'CREATED',
          id: createdQ.id,
        });
      }
    }

    // Bind @MAX prestige role (2200+ ELO) if already present in server
    if (config.maxRoleId) {
      items.push({
        kind: 'SYSTEM_ROLE',
        name: 'MAX',
        action: 'ALREADY_BOUND',
        id: config.maxRoleId,
      });
    } else {
      const existingMax = await this.provisioning.findRoleByName(params.guildId, 'MAX');
      if (existingMax) {
        if (dryRun) {
          items.push({
            kind: 'SYSTEM_ROLE',
            name: 'MAX',
            action: 'WOULD_BIND',
            id: existingMax.id,
          });
        } else {
          configPatch.maxRoleId = existingMax.id;
          items.push({
            kind: 'SYSTEM_ROLE',
            name: 'MAX',
            action: 'BOUND',
            id: existingMax.id,
          });
        }
      }
    }

    if (!dryRun && Object.keys(configPatch).length > 0) {
      await this.store.updateGuildConfig(params.guildId, configPatch);
    }

    if (setupRankRoles) {
      const ranks = await this.store.listRanks(params.guildId);
      for (const rank of ranks) {
        if (rank.discordRoleId) {
          items.push({
            kind: 'RANK_ROLE',
            name: rank.name,
            action: 'ALREADY_BOUND',
            id: rank.discordRoleId,
          });
          continue;
        }

        const existingRole = await this.provisioning.findRoleByName(
          params.guildId,
          rank.name,
        );
        if (existingRole) {
          if (dryRun) {
            items.push({
              kind: 'RANK_ROLE',
              name: rank.name,
              action: 'WOULD_BIND',
              id: existingRole.id,
            });
          } else {
            await this.store.updateRank(params.guildId, rank.rankNumber, {
              discordRoleId: existingRole.id,
            });
            items.push({
              kind: 'RANK_ROLE',
              name: rank.name,
              action: 'BOUND',
              id: existingRole.id,
            });
          }
        } else {
          if (dryRun) {
            items.push({
              kind: 'RANK_ROLE',
              name: rank.name,
              action: 'WOULD_CREATE',
            });
          } else {
            const createdRole = await this.provisioning.createRankRole({
              guildId: params.guildId,
              name: rank.name,
              colorHex: rank.colorHex,
            });
            await this.store.updateRank(params.guildId, rank.rankNumber, {
              discordRoleId: createdRole.id,
            });
            items.push({
              kind: 'RANK_ROLE',
              name: rank.name,
              action: 'CREATED',
              id: createdRole.id,
            });
          }
        }
      }
    }

    await this.auditService.record({
      guildId: params.guildId,
      actorDiscordId: params.actor.discordId,
      actorRoleLevel: 'FOUNDER',
      action: dryRun ? 'staff-setup:dry_run' : 'staff-setup:apply',
      reason: dryRun
        ? 'Founder ran staff-setup dry-run preview'
        : 'Founder executed staff-setup channel/role provisioning',
      allowed: true,
      metadata: {
        dryRun,
        setupRankRoles,
        totalItems: items.length,
      },
    });

    return { dryRun, items };
  }

  async viewGuildConfig(params: {
    guildId: string;
    actor: ActorIdentity;
  }): Promise<GuildConfig> {
    const config = await this.store.getGuildConfig(params.guildId);
    await this.rbacService.assertAccessLevel(
      buildRbacPolicy(config),
      params.actor,
      'FOUNDER',
      'guild-config:view',
    );
    return config;
  }

  async setGuildConfigValue(params: {
    guildId: string;
    actor: ActorIdentity;
    key: string;
    value: string;
  }): Promise<{ config: GuildConfig; normalizedKey: string; parsedValue: unknown }> {
    const config = await this.store.getGuildConfig(params.guildId);
    await this.rbacService.assertAccessLevel(
      buildRbacPolicy(config),
      params.actor,
      'FOUNDER',
      'guild-config:set',
    );

    const rawKey = params.key.trim();
    const rawVal = params.value.trim();

    const intFieldMap: Record<
      string,
      { dbKey: keyof Prisma.GuildConfigUpdateInput; min: number; max: number }
    > = {
      minRobloxAccountAgeDays: { dbKey: 'minRobloxAccountAgeDays', min: 0, max: 3650 },
      confirmTimeoutMinutes: { dbKey: 'confirmTimeoutMinutes', min: 5, max: 1440 },
      leaverPenaltyMinElo: { dbKey: 'leaverPenaltyTotalElo', min: 0, max: 500 },
      leaverPenaltyTotalElo: { dbKey: 'leaverPenaltyTotalElo', min: 0, max: 500 },
      leaverQueueBanMinutes: { dbKey: 'leaverQueueBanMinutes', min: 0, max: 43200 },
      minMatchDurationSeconds: { dbKey: 'minMatchDurationSeconds', min: 0, max: 3600 },
      randomAuditPercent: { dbKey: 'randomAuditPercent', min: 0, max: 100 },
      smallPoolActiveThreshold: { dbKey: 'smallPoolActiveThreshold', min: 0, max: 500 },
      streakBreakerThreshold: { dbKey: 'streakBreakerThreshold', min: 2, max: 100 },
      modMaxPenaltiesPerHour: { dbKey: 'modMaxPenaltiesPerHour', min: 1, max: 100 },
      relinkCooldownHours: { dbKey: 'relinkCooldownHours', min: 0, max: 720 },
      minDiscordAccountAgeDays: { dbKey: 'minDiscordAccountAgeDays', min: 0, max: 365 },
      raidJoinThreshold: { dbKey: 'raidJoinThreshold', min: 2, max: 100 },
      raidJoinWindowSeconds: { dbKey: 'raidJoinWindowSeconds', min: 3, max: 300 },
    };

    const boolFieldMap: Record<string, keyof Prisma.GuildConfigUpdateInput> = {
      requireVideoOnEveryMatch: 'requireVideoOnEveryMatch',
      autoApplyWeeklyPairLock: 'autoApplyPairLock',
      autoApplyPairLock: 'autoApplyPairLock',
      drawResetsStreak: 'drawResetsStreak',
      blockUnderageRobloxAccounts: 'blockUnderageRobloxAccounts',
      antiNukeEnabled: 'antiNukeEnabled',
      antiNukeLockdownEnabled: 'antiNukeLockdownEnabled',
    };

    const stringFieldSet = new Set<string>([
      'commandPrefix',
      'verifiedRoleId',
      'maxRoleId',
      'lockedRoleId',
      'quarantineRoleId',
      'quarantinedRoleId',
      'welcomeChannelId',
      'verificationChannelId',
      'rulesChannelId',
      'searchChannelId',
      'duelChannelId',
      'resultsChannelId',
      'clipsChannelId',
      'streaksChannelId',
      'leaderboardChannelId',
      'botCommandsChannelId',
      'ticketsChannelId',
      'ticketLogsChannelId',
      'honeypotChannelId',
      'staffAlertsChannelId',
      'staffAuditLogChannelId',
      'staffSecurityAlertsChannelId',
      'staffModChatChannelId',
    ]);

    const patch: Record<string, unknown> = {};
    let parsedValue: unknown;

    if (rawKey in intFieldMap) {
      const spec = intFieldMap[rawKey]!;
      const num = Number(rawVal);
      if (!Number.isInteger(num) || num < spec.min || num > spec.max) {
        throw new ValidationError(
          `${rawKey} needs a whole number between ${spec.min} and ${spec.max}`,
        );
      }
      patch[spec.dbKey] = num;
      parsedValue = num;
    } else if (rawKey in boolFieldMap) {
      const dbKey = boolFieldMap[rawKey]!;
      const lower = rawVal.toLowerCase();
      if (!['true', 'false', '1', '0', 'yes', 'no'].includes(lower)) {
        throw new ValidationError(`${rawKey} has to be true or false`);
      }
      const boolVal = ['true', '1', 'yes'].includes(lower);
      patch[dbKey] = boolVal;
      parsedValue = boolVal;
    } else if (stringFieldSet.has(rawKey)) {
      if (rawKey === 'commandPrefix' && (rawVal.length < 1 || rawVal.length > 3)) {
        throw new ValidationError('prefix has to be 1-3 chars');
      }
      const normalizedVal =
        rawVal.toLowerCase() === 'none' || rawVal.toLowerCase() === 'null'
          ? null
          : rawVal.replace(/^<[#@]&?(\d+)>$/, '$1');
      patch[rawKey] = normalizedVal;
      parsedValue = normalizedVal;
    } else if (rawKey === 'moderatorRoleIds' || rawKey === 'founderIds') {
      const ids = rawVal
        .split(',')
        .map((s) => s.trim().replace(/^<@&?(\d+)>$/, '$1'))
        .filter((s) => /^\d{17,22}$/.test(s));
      if (rawKey === 'founderIds' && ids.length === 0) {
        throw new ValidationError('founderIds cant be empty');
      }
      patch[rawKey] = Array.from(new Set(ids));
      parsedValue = patch[rawKey];
    } else {
      throw new ValidationError(`unknown config key "${rawKey}"`);
    }

    const updated = await this.store.updateGuildConfig(
      params.guildId,
      patch as Prisma.GuildConfigUpdateInput,
    );

    await this.auditService.record({
      guildId: params.guildId,
      actorDiscordId: params.actor.discordId,
      actorRoleLevel: 'FOUNDER',
      action: 'guild-config:set',
      reason: `Updated guild config ${rawKey} = ${String(parsedValue)}`,
      allowed: true,
      metadata: { key: rawKey, value: parsedValue },
    });

    return { config: updated, normalizedKey: rawKey, parsedValue };
  }

  async updateGuildConfigBatch(params: {
    guildId: string;
    actor: ActorIdentity;
    section: 'channels' | 'roles' | 'rules' | 'antiraid';
    updates: {
      // Channels
      searchChannelId?: string;
      duelChannelId?: string;
      resultsChannelId?: string;
      clipsChannelId?: string;
      streaksChannelId?: string;
      ticketsChannelId?: string;
      ticketLogsChannelId?: string;
      rulesChannelId?: string;
      staffAlertsChannelId?: string;
      staffAuditLogChannelId?: string;
      staffSecurityAlertsChannelId?: string;
      honeypotChannelId?: string;
      welcomeChannelId?: string;
      verificationChannelId?: string;
      // Roles
      verifiedRoleId?: string;
      maxRoleId?: string;
      lockedRoleId?: string;
      modRoleId?: string;
      quarantineRoleId?: string;
      // Rules
      minRobloxAccountAgeDays?: number;
      confirmTimeoutMinutes?: number;
      leaverPenaltyTotalElo?: number;
      leaverQueueBanMinutes?: number;
      minMatchDurationSeconds?: number;
      randomAuditPercent?: number;
      requireVideoOnEveryMatch?: boolean;
      requireModClipApproval?: boolean;
      smallPoolActiveThreshold?: number;
      autoApplyPairLock?: boolean;
      drawResetsStreak?: boolean;
      streakBreakerThreshold?: number;
      modMaxPenaltiesPerHour?: number;
      // Anti-Raid
      minDiscordAccountAgeDays?: number;
      raidJoinThreshold?: number;
      raidJoinWindowSeconds?: number;
      antiNukeEnabled?: boolean;
      antiNukeLockdownEnabled?: boolean;
      antiNukeDeleteThreshold?: number;
      antiNukeBanKickThreshold?: number;
      antiNukeWebhookThreshold?: number;
    };
  }): Promise<{ config: GuildConfig; changes: string[] }> {
    const config = await this.store.getGuildConfig(params.guildId);
    await this.rbacService.assertAccessLevel(
      buildRbacPolicy(config),
      params.actor,
      'FOUNDER',
      `guild-config:${params.section}`,
    );

    const u = params.updates;
    const patch: Prisma.GuildConfigUpdateInput = {};
    const changes: string[] = [];

    const checkInt = (
      val: number | undefined,
      label: string,
      min: number,
      max: number,
      apply: (n: number) => void,
      suffix = '',
    ): void => {
      if (val === undefined) return;
      if (!Number.isInteger(val) || val < min || val > max) {
        throw new ValidationError(`${label} needs a whole number between ${min} and ${max}`);
      }
      apply(val);
      changes.push(`${label}: \`${val}${suffix}\``);
    };

    const checkBool = (
      val: boolean | undefined,
      label: string,
      apply: (b: boolean) => void,
    ): void => {
      if (val === undefined) return;
      apply(val);
      changes.push(`${label}: \`${val ? 'on' : 'off'}\``);
    };

    const checkChannel = (
      val: string | undefined,
      label: string,
      apply: (id: string) => void,
    ): void => {
      if (!val) return;
      const cleaned = val.trim().replace(/^<#(\d+)>$/, '$1');
      if (!/^\d{17,22}$/.test(cleaned)) {
        throw new ValidationError(`${label} needs a valid discord channel`);
      }
      apply(cleaned);
      changes.push(`${label}: <#${cleaned}>`);
    };

    const checkRole = (
      val: string | undefined,
      label: string,
      apply: (id: string) => void,
    ): void => {
      if (!val) return;
      const cleaned = val.trim().replace(/^<@&(\d+)>$/, '$1');
      if (!/^\d{17,22}$/.test(cleaned)) {
        throw new ValidationError(`${label} needs a valid discord role`);
      }
      apply(cleaned);
      changes.push(`${label}: <@&${cleaned}>`);
    };

    // Channels
    checkChannel(u.searchChannelId, 'search', (id) => (patch.searchChannelId = id));
    checkChannel(u.duelChannelId, 'duel', (id) => (patch.duelChannelId = id));
    checkChannel(u.resultsChannelId, 'results', (id) => (patch.resultsChannelId = id));
    checkChannel(u.clipsChannelId, '1v1 clips', (id) => (patch.clipsChannelId = id));
    checkChannel(u.streaksChannelId, 'streaks', (id) => (patch.streaksChannelId = id));
    checkChannel(u.ticketsChannelId, 'tickets', (id) => (patch.ticketsChannelId = id));
    checkChannel(u.ticketLogsChannelId, 'ticket logs', (id) => (patch.ticketLogsChannelId = id));
    checkChannel(u.rulesChannelId, 'rules', (id) => (patch.rulesChannelId = id));
    checkChannel(u.staffAlertsChannelId, 'alerts', (id) => (patch.staffAlertsChannelId = id));
    checkChannel(u.staffAuditLogChannelId, 'audit log', (id) => (patch.staffAuditLogChannelId = id));
    checkChannel(u.staffSecurityAlertsChannelId, 'security alerts', (id) => (patch.staffSecurityAlertsChannelId = id));
    checkChannel(u.honeypotChannelId, 'honeypot', (id) => (patch.honeypotChannelId = id));
    checkChannel(u.welcomeChannelId, 'welcome', (id) => (patch.welcomeChannelId = id));
    checkChannel(u.verificationChannelId, 'verification', (id) => (patch.verificationChannelId = id));

    // Roles
    checkRole(u.verifiedRoleId, 'verified role', (id) => (patch.verifiedRoleId = id));
    checkRole(u.maxRoleId, 'MAX rank role (2200+)', (id) => (patch.maxRoleId = id));
    checkRole(u.lockedRoleId, 'locked role', (id) => (patch.lockedRoleId = id));
    checkRole(u.modRoleId, 'mod role', (id) => {
      patch.moderatorRoleIds = Array.from(new Set([...config.moderatorRoleIds, id]));
    });
    checkRole(u.quarantineRoleId, 'quarantine role', (id) => {
      patch.quarantineRoleId = id;
      patch.quarantinedRoleId = id;
    });

    // Rules
    checkInt(u.minRobloxAccountAgeDays, 'min roblox age', 0, 3650, (n) => (patch.minRobloxAccountAgeDays = n), 'd');
    checkInt(u.confirmTimeoutMinutes, 'confirm timeout', 5, 1440, (n) => (patch.confirmTimeoutMinutes = n), 'm');
    checkInt(u.leaverPenaltyTotalElo, 'leaver elo penalty', 0, 500, (n) => (patch.leaverPenaltyTotalElo = n));
    checkInt(u.leaverQueueBanMinutes, 'leaver queue ban', 0, 43200, (n) => (patch.leaverQueueBanMinutes = n), 'm');
    checkInt(u.minMatchDurationSeconds, 'min match duration', 0, 3600, (n) => (patch.minMatchDurationSeconds = n), 's');
    checkInt(u.randomAuditPercent, 'random audit %', 0, 100, (n) => (patch.randomAuditPercent = n), '%');
    checkBool(u.requireVideoOnEveryMatch, 'require video every match', (b) => (patch.requireVideoOnEveryMatch = b));
    checkBool(u.requireModClipApproval, 'require mod clip approval', (b) => (patch.requireModClipApproval = b));
    checkInt(u.smallPoolActiveThreshold, 'small pool threshold', 0, 500, (n) => (patch.smallPoolActiveThreshold = n));
    checkBool(u.autoApplyPairLock, 'auto weekly pair lock', (b) => (patch.autoApplyPairLock = b));
    checkBool(u.drawResetsStreak, 'draw resets streak', (b) => (patch.drawResetsStreak = b));
    checkInt(u.streakBreakerThreshold, 'streak breaker min', 2, 100, (n) => (patch.streakBreakerThreshold = n));
    checkInt(u.modMaxPenaltiesPerHour, 'mod penalties/hr', 1, 100, (n) => (patch.modMaxPenaltiesPerHour = n));

    // Anti-Raid
    checkInt(u.minDiscordAccountAgeDays, 'min discord age', 0, 365, (n) => (patch.minDiscordAccountAgeDays = n), 'd');
    checkInt(u.raidJoinThreshold, 'raid join threshold', 2, 100, (n) => (patch.raidJoinThreshold = n));
    checkInt(u.raidJoinWindowSeconds, 'raid join window', 3, 300, (n) => (patch.raidJoinWindowSeconds = n), 's');
    checkBool(u.antiNukeEnabled, 'anti-nuke', (b) => (patch.antiNukeEnabled = b));
    checkBool(u.antiNukeLockdownEnabled, 'anti-nuke auto lockdown', (b) => (patch.antiNukeLockdownEnabled = b));
    checkInt(u.antiNukeDeleteThreshold, 'anti-nuke delete limit', 1, 50, (n) => (patch.antiNukeDeleteThreshold = n));
    checkInt(u.antiNukeBanKickThreshold, 'anti-nuke ban/kick limit', 1, 50, (n) => (patch.antiNukeBanKickThreshold = n));
    checkInt(u.antiNukeWebhookThreshold, 'anti-nuke webhook limit', 1, 50, (n) => (patch.antiNukeWebhookThreshold = n));

    if (changes.length === 0) {
      throw new ValidationError('pick at least one option to update');
    }

    const updated = await this.store.updateGuildConfig(params.guildId, patch);

    await this.auditService.record({
      guildId: params.guildId,
      actorDiscordId: params.actor.discordId,
      actorRoleLevel: 'FOUNDER',
      action: `guild-config:${params.section}`,
      reason: `Updated guild config (${params.section}): ${changes.join(', ')}`,
      allowed: true,
      metadata: { section: params.section, changes },
    });

    return { config: updated, changes };
  }

  async removeModeratorRole(params: {
    guildId: string;
    actor: ActorIdentity;
    roleId: string;
    reason?: string;
  }): Promise<{ config: GuildConfig; removed: boolean; remainingRoleIds: string[] }> {
    const config = await this.store.getGuildConfig(params.guildId);
    await this.rbacService.assertAccessLevel(
      buildRbacPolicy(config),
      params.actor,
      'FOUNDER',
      'guild-config:mod-remove',
    );

    const cleaned = params.roleId.trim().replace(/^<@&(\d+)>$/, '$1');
    if (!/^\d{17,22}$/.test(cleaned)) {
      throw new ValidationError('provide a valid discord role to remove');
    }

    const hadRole = config.moderatorRoleIds.includes(cleaned);
    const remainingRoleIds = config.moderatorRoleIds.filter((id) => id !== cleaned);
    const updated = hadRole
      ? await this.store.updateGuildConfig(params.guildId, {
          moderatorRoleIds: remainingRoleIds,
        })
      : config;

    await this.auditService.record({
      guildId: params.guildId,
      actorDiscordId: params.actor.discordId,
      actorRoleLevel: 'FOUNDER',
      action: 'guild-config:mod-remove',
      targetEntityId: cleaned,
      reason: params.reason?.trim() || `Removed moderator role ${cleaned}`,
      allowed: true,
      metadata: { roleId: cleaned, removed: hadRole, remainingCount: remainingRoleIds.length },
    });

    return { config: updated, removed: hadRole, remainingRoleIds };
  }

  async listRanks(params: {
    guildId: string;
    actor: ActorIdentity;
  }): Promise<RankTierDefinition[]> {
    const config = await this.store.getGuildConfig(params.guildId);
    await this.rbacService.assertAccessLevel(
      buildRbacPolicy(config),
      params.actor,
      'FOUNDER',
      'rank-config:list',
    );
    return this.store.listRanks(params.guildId);
  }

  async updateRankTier(params: {
    guildId: string;
    actor: ActorIdentity;
    rankNumber: number;
    name?: string;
    minElo?: number;
    maxElo?: number | null;
    discordRoleId?: string | null;
  }): Promise<RankTierDefinition> {
    if (
      !Number.isInteger(params.rankNumber) ||
      params.rankNumber < 1 ||
      params.rankNumber > 10
    ) {
      throw new ValidationError('rank_number has to be 1 to 10');
    }

    const config = await this.store.getGuildConfig(params.guildId);
    await this.rbacService.assertAccessLevel(
      buildRbacPolicy(config),
      params.actor,
      'FOUNDER',
      'rank-config:set',
    );

    const cleanedRoleId =
      params.discordRoleId === undefined
        ? undefined
        : params.discordRoleId === null ||
            params.discordRoleId.toLowerCase() === 'none'
          ? null
          : params.discordRoleId.replace(/^<@&(\d+)>$/, '$1');

    const updated = await this.store.updateRank(params.guildId, params.rankNumber, {
      name: params.name?.trim(),
      minElo: params.minElo,
      maxElo: params.maxElo,
      discordRoleId: cleanedRoleId,
    });

    await this.auditService.record({
      guildId: params.guildId,
      actorDiscordId: params.actor.discordId,
      actorRoleLevel: 'FOUNDER',
      action: 'rank-config:set',
      targetEntityId: updated.code,
      reason: `Updated Rank ${params.rankNumber} (${updated.name})`,
      allowed: true,
      metadata: { ...updated },
    });

    return updated;
  }

  async syncAllRankRoles(params: {
    guildId: string;
    actor: ActorIdentity;
    dryRun?: boolean;
  }): Promise<{ dryRun: boolean; totalPlayers: number; syncedCount: number }> {
    const dryRun = params.dryRun ?? true;
    const config = await this.store.getGuildConfig(params.guildId);
    await this.rbacService.assertAccessLevel(
      buildRbacPolicy(config),
      params.actor,
      'FOUNDER',
      'rank-config:sync-all',
    );

    const [ranks, players] = await Promise.all([
      this.store.listRanks(params.guildId),
      this.store.listVerifiedPlayers(params.guildId),
    ]);

    let syncedCount = 0;
    if (!dryRun) {
      const paceMs = players.length > 10 ? 150 : 0;
      for (const p of players) {
        await this.rankSyncService.syncPlayerRankRole({
          guildId: params.guildId,
          discordId: p.discordId,
          previousElo: p.elo,
          newElo: p.elo,
          ranks,
        });
        syncedCount += 1;
        if (paceMs > 0) {
          await new Promise((resolve) => setTimeout(resolve, paceMs));
        }
      }
    }

    await this.auditService.record({
      guildId: params.guildId,
      actorDiscordId: params.actor.discordId,
      actorRoleLevel: 'FOUNDER',
      action: dryRun ? 'rank-config:sync-all:dry_run' : 'rank-config:sync-all',
      reason: dryRun
        ? `Previewed rank sync for ${players.length} players`
        : `Synced rank roles for ${syncedCount} players`,
      allowed: true,
    });

    return { dryRun, totalPlayers: players.length, syncedCount };
  }

  async listAbilities(params: {
    guildId: string;
    actor: ActorIdentity;
  }): Promise<AbilityOption[]> {
    const config = await this.store.getGuildConfig(params.guildId);
    await this.rbacService.assertAccessLevel(
      buildRbacPolicy(config),
      params.actor,
      'FOUNDER',
      'ability-config:list',
    );
    return this.store.listAbilities(params.guildId);
  }

  async addAbility(params: {
    guildId: string;
    actor: ActorIdentity;
    name: string;
    tier?: 'F2P' | 'P2W';
  }): Promise<AbilityOption> {
    const config = await this.store.getGuildConfig(params.guildId);
    await this.rbacService.assertAccessLevel(
      buildRbacPolicy(config),
      params.actor,
      'FOUNDER',
      'ability-config:add',
    );

    const trimmed = params.name.trim().replace(/\s+/g, ' ');
    if (trimmed.length < 2 || trimmed.length > 48) {
      throw new ValidationError('ability name has to be 2-48 chars');
    }

    const baseName = trimmed.replace(/\s+ability$/i, '').trim();
    if (baseName.length < 2) {
      throw new ValidationError('ability name has to be at least 2 chars');
    }
    const displayName = `${baseName} Ability`;
    const tier = params.tier === 'P2W' ? 'P2W' : 'F2P';
    const code = baseName
      .toUpperCase()
      .replace(/[^A-Z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '');

    const saved = await this.store.addAbility(params.guildId, code, displayName, tier);

    await this.auditService.record({
      guildId: params.guildId,
      actorDiscordId: params.actor.discordId,
      actorRoleLevel: 'FOUNDER',
      action: 'ability-config:add',
      targetEntityId: saved.code,
      reason: `Added ${tier} ability ${saved.name} (${saved.code})`,
      allowed: true,
    });

    return saved;
  }

  async removeAbility(params: {
    guildId: string;
    actor: ActorIdentity;
    ability: string;
  }): Promise<void> {
    const config = await this.store.getGuildConfig(params.guildId);
    await this.rbacService.assertAccessLevel(
      buildRbacPolicy(config),
      params.actor,
      'FOUNDER',
      'ability-config:remove',
    );

    const removed = await this.store.removeAbility(params.guildId, params.ability);
    if (!removed) {
      throw new NotFoundError(
        `couldnt find ability "${params.ability}"`,
        'ABILITY_NOT_FOUND',
      );
    }

    await this.auditService.record({
      guildId: params.guildId,
      actorDiscordId: params.actor.discordId,
      actorRoleLevel: 'FOUNDER',
      action: 'ability-config:remove',
      targetEntityId: params.ability,
      reason: `Removed ability ${params.ability}`,
      allowed: true,
    });
  }

  async toggleAbility(params: {
    guildId: string;
    actor: ActorIdentity;
    ability: string;
    enabled: boolean;
  }): Promise<AbilityOption> {
    const config = await this.store.getGuildConfig(params.guildId);
    await this.rbacService.assertAccessLevel(
      buildRbacPolicy(config),
      params.actor,
      'FOUNDER',
      'ability-config:toggle',
    );

    const updated = await this.store.toggleAbility(
      params.guildId,
      params.ability,
      params.enabled,
    );
    if (!updated) {
      throw new NotFoundError(
        `couldnt find ability "${params.ability}"`,
        'ABILITY_NOT_FOUND',
      );
    }

    await this.auditService.record({
      guildId: params.guildId,
      actorDiscordId: params.actor.discordId,
      actorRoleLevel: 'FOUNDER',
      action: 'ability-config:toggle',
      targetEntityId: updated.code,
      reason: `Set ability ${updated.name} enabled=${params.enabled}`,
      allowed: true,
    });

    return updated;
  }

  async executeSeasonRollover(params: {
    guildId: string;
    actor: ActorIdentity;
    dryRun?: boolean;
    seasonName?: string;
    reason?: string;
  }): Promise<SeasonRolloverResult> {
    const dryRun = params.dryRun ?? true;
    const config = await this.store.getGuildConfig(params.guildId);
    await this.rbacService.assertAccessLevel(
      buildRbacPolicy(config),
      params.actor,
      'FOUNDER',
      'season-rollover',
    );

    const closingSeasonNumber = config.currentSeasonNumber;
    const nextSeasonNumber = closingSeasonNumber + 1;
    const seasonName =
      params.seasonName?.trim() || `Season ${nextSeasonNumber}`;

    if (!dryRun) {
      if (!params.seasonName || params.seasonName.trim().length < 2) {
        throw new ValidationError('provide a season_name to run rollover');
      }
      this.rbacService.assertMandatoryReason(params.reason ?? '');
    }

    const [players, ranks] = await Promise.all([
      this.store.listVerifiedPlayers(params.guildId),
      this.store.listRanks(params.guildId),
    ]);

    const mutations: SeasonRolloverPlayerMutation[] = players.map((p) => {
      const eloAfter = computeSeasonSoftResetElo(p.elo);
      const rankBefore = resolveRankForElo(p.elo, ranks);
      const rankAfter = resolveRankForElo(eloAfter, ranks);
      return {
        discordId: p.discordId,
        eloBefore: p.elo,
        eloAfter,
        delta: eloAfter - p.elo,
        rankBeforeCode: rankBefore.code,
        rankAfterCode: rankAfter.code,
        peakElo: p.peakElo,
        peakRankCode: p.peakRankCode,
        rankedMatchesPlayed: p.rankedMatchesPlayed,
        wins: p.wins,
        losses: p.losses,
        draws: p.draws,
        bestWinStreak: p.bestWinStreak,
      };
    });

    const topPreview: SeasonRolloverPreviewRow[] = players
      .slice(0, 10)
      .map((p, idx) => {
        const m = mutations[idx]!;
        return {
          discordId: p.discordId,
          robloxUsername: p.robloxUsername,
          oldElo: m.eloBefore,
          newElo: m.eloAfter,
          delta: m.delta,
          peakEloPreserved: m.peakElo,
        };
      });

    if (dryRun) {
      return {
        dryRun: true,
        closingSeasonNumber,
        nextSeasonNumber,
        seasonName,
        totalPlayersAffected: mutations.length,
        topPreview,
        snapshotsCreated: 0,
        rolesSynced: 0,
      };
    }

    const sanitizedReason = this.rbacService.assertMandatoryReason(
      params.reason ?? '',
    );

    const committed = await this.store.commitSeasonRolloverTx({
      guildId: params.guildId,
      closingSeasonNumber,
      nextSeasonNumber,
      seasonName,
      actorDiscordId: params.actor.discordId,
      reason: sanitizedReason,
      mutations,
    });

    let rolesSynced = 0;
    const paceMs = mutations.length > 10 ? 150 : 0;
    for (const m of mutations) {
      await this.rankSyncService.syncPlayerRankRole({
        guildId: params.guildId,
        discordId: m.discordId,
        previousElo: m.eloBefore,
        newElo: m.eloAfter,
        ranks,
      });
      rolesSynced += 1;
      if (paceMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, paceMs));
      }
    }

    await this.auditService.record({
      guildId: params.guildId,
      actorDiscordId: params.actor.discordId,
      actorRoleLevel: 'FOUNDER',
      action: 'season-rollover',
      targetEntityId: seasonName,
      reason: sanitizedReason,
      allowed: true,
      metadata: {
        closingSeasonNumber,
        nextSeasonNumber,
        snapshotsCreated: committed.snapshotsCreated,
        playersReset: committed.playersReset,
      },
    });

    return {
      dryRun: false,
      closingSeasonNumber,
      nextSeasonNumber,
      seasonName,
      totalPlayersAffected: mutations.length,
      topPreview,
      snapshotsCreated: committed.snapshotsCreated,
      rolesSynced,
    };
  }
}
