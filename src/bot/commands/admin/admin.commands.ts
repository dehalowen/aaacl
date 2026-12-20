import { EmbedBuilder } from 'discord.js';
import type { HybridCommandDefinition } from '../types.js';
import { formatSignedElo } from '../../../modules/elo/aacl-elo-calculator.js';
import type { AdminService } from '../../../modules/admin/admin.service.js';
import type {
  AntiRaidGuildPolicy,
  AntiRaidService,
} from '../../../modules/security/anti-raid.service.js';

export function createPhase6Commands(
  adminService: AdminService,
  antiRaid?: {
    service: AntiRaidService;
    loadPolicy: (guildId: string) => Promise<AntiRaidGuildPolicy>;
  },
): HybridCommandDefinition[] {
  const staffSetupCommand: HybridCommandDefinition = {
    name: 'staff-setup',
    description: 'setup channels, honeypot, and rank roles',
    accessLevel: 'FOUNDER',
    sensitiveStaffOnly: true,
    options: [
      {
        name: 'dry_run',
        description: 'preview only without creating anything (default true)',
        type: 'boolean',
        required: false,
      },
      {
        name: 'setup_rank_roles',
        description: 'also bind or create r1..r10 discord rank roles',
        type: 'boolean',
        required: false,
      },
    ],
    async execute(ctx) {
      const dryRun =
        typeof ctx.args.dry_run === 'boolean' ? ctx.args.dry_run : true;
      const setupRankRoles =
        typeof ctx.args.setup_rank_roles === 'boolean'
          ? ctx.args.setup_rank_roles
          : false;

      const res = await adminService.runStaffSetup({
        guildId: ctx.guildId,
        actor: {
          discordId: ctx.actorDiscordId,
          roleIds: ctx.actorRoleIds,
        },
        dryRun,
        setupRankRoles,
      });

      const lines = res.items.map((item) => {
        const ref = item.id
          ? item.kind === 'CHANNEL'
            ? ` (<#${item.id}>)`
            : ` (<@&${item.id}>)`
          : '';
        return `• \`${item.action}\` ${item.name}${ref}`;
      });

      const embed = new EmbedBuilder()
        .setTitle(res.dryRun ? 'staff setup preview (dry run)' : 'staff setup applied')
        .setColor(res.dryRun ? 0xf39c12 : 0x2ecc71)
        .setDescription(lines.join('\n').slice(0, 4000))
        .setFooter({
          text: res.dryRun
            ? 'nothing was changed. run again with dry_run:false to apply'
            : 'setup done and logged to staff audit log',
        })
        .setTimestamp();

      await ctx.reply({ embeds: [embed], ephemeral: true });
    },
  };

  const guildConfigCommand: HybridCommandDefinition = {
    name: 'guild-config',
    description: 'view or edit live server settings',
    accessLevel: 'FOUNDER',
    sensitiveStaffOnly: true,
    subcommands: [
      {
        name: 'view',
        description: 'show current server channels, roles, rules, and anti-raid',
        async execute(ctx) {
          const c = await adminService.viewGuildConfig({
            guildId: ctx.guildId,
            actor: {
              discordId: ctx.actorDiscordId,
              roleIds: ctx.actorRoleIds,
            },
          });

          const ch = (id: string | null) => (id ? `<#${id}>` : '`unset`');
          const role = (id: string | null) => (id ? `<@&${id}>` : '`unset`');
          const modRoles =
            c.moderatorRoleIds.length > 0
              ? c.moderatorRoleIds.map((id) => `<@&${id}>`).join(', ')
              : '`unset`';

          const embed = new EmbedBuilder()
            .setTitle('AAL Server Config')
            .setColor(0x3498db)
            .addFields(
              {
                name: 'Channels',
                value: [
                  `search: ${ch(c.searchChannelId)} | duel: ${ch(c.duelChannelId)} | results: ${ch(c.resultsChannelId)}`,
                  `clips: ${ch(c.clipsChannelId)} | streaks: ${ch(c.streaksChannelId)}`,
                  `tickets: ${ch(c.ticketsChannelId)} | ticket logs: ${ch(c.ticketLogsChannelId)}`,
                  `welcome: ${ch(c.welcomeChannelId)} | verification: ${ch(c.verificationChannelId)} | rules: ${ch(c.rulesChannelId)}`,
                  `honeypot: ${ch(c.honeypotChannelId)}`,
                  `alerts: ${ch(c.staffAlertsChannelId)} | audit log: ${ch(c.staffAuditLogChannelId)}`,
                  `security alerts: ${ch(c.staffSecurityAlertsChannelId)}`,
                ].join('\n'),
                inline: false,
              },
              {
                name: 'Roles',
                value: [
                  `verified: ${role(c.verifiedRoleId)} | MAX (2200+): ${role(c.maxRoleId)}`,
                  `locked: ${role(c.lockedRoleId)}`,
                  `mod / ref: ${modRoles}`,
                  `quarantine: ${role(c.quarantinedRoleId ?? c.quarantineRoleId)}`,
                ].join('\n'),
                inline: false,
              },
              {
                name: 'Match & Elo Rules',
                value: [
                  `prefix: \`${c.commandPrefix}\` | season: \`${c.currentSeasonNumber}\``,
                  `min roblox age: \`${c.minRobloxAccountAgeDays}d\` | confirm timeout: \`${c.confirmTimeoutMinutes}m\``,
                  `leaver penalty: \`-${c.leaverPenaltyTotalElo} elo\` + \`${c.leaverQueueBanMinutes}m\` ban`,
                  `min match time: \`${c.minMatchDurationSeconds}s\` | random audit: \`${c.randomAuditPercent}%\``,
                  `video every match: \`${c.requireVideoOnEveryMatch ? 'on' : 'off'}\` | mod clip approval: \`${c.requireModClipApproval ? 'on' : 'off'}\``,
                  `auto pair lock: \`${c.autoApplyPairLock ? 'on' : 'off'}\` | small pool: \`${c.smallPoolActiveThreshold}\``,
                  `draw resets streak: \`${c.drawResetsStreak ? 'on' : 'off'}\` | streak breaker: \`${c.streakBreakerThreshold}\` | mod pen/hr: \`${c.modMaxPenaltiesPerHour}\``,
                ].join('\n'),
                inline: false,
              },
              {
                name: 'Anti-Raid & Anti-Nuke',
                value: [
                  `min discord age: \`${c.minDiscordAccountAgeDays}d\` | raid burst: \`${c.raidJoinThreshold}\` joins in \`${c.raidJoinWindowSeconds}s\``,
                  `anti-nuke: \`${c.antiNukeEnabled ? 'on' : 'off'}\` | auto lockdown: \`${c.antiNukeLockdownEnabled ? 'on' : 'off'}\``,
                  `limits: delete \`${c.antiNukeDeleteThreshold}\` | ban/kick \`${c.antiNukeBanKickThreshold}\` | webhook \`${c.antiNukeWebhookThreshold}\``,
                ].join('\n'),
                inline: false,
              },
            )
            .setTimestamp();

          await ctx.reply({ embeds: [embed], ephemeral: true });
        },
      },
      {
        name: 'channels',
        description: 'pick server channels for matches, logs, and alerts',
        options: [
          { name: 'search', description: '1v1 search channel', type: 'channel', required: false },
          { name: 'duel', description: 'direct /1v1 duel channel (e.g. #player-search)', type: 'channel', required: false },
          { name: 'results', description: 'match results channel', type: 'channel', required: false },
          { name: 'clips', description: '1v1 proof clips archive channel', type: 'channel', required: false },
          { name: 'streaks', description: 'win streaks channel', type: 'channel', required: false },
          { name: 'tickets', description: 'tickets channel', type: 'channel', required: false },
          { name: 'ticket_logs', description: 'ticket HTML transcripts archive channel', type: 'channel', required: false },
          { name: 'rules', description: 'server rules channel (visible to Quarantined)', type: 'channel', required: false },
          { name: 'alerts', description: 'staff alerts channel', type: 'channel', required: false },
          { name: 'audit_log', description: 'staff audit log channel', type: 'channel', required: false },
          { name: 'security_alerts', description: 'staff security alerts channel', type: 'channel', required: false },
          { name: 'honeypot', description: 'do-not-type honeypot channel', type: 'channel', required: false },
          { name: 'welcome', description: 'welcome channel', type: 'channel', required: false },
          { name: 'verification', description: 'verification channel', type: 'channel', required: false },
        ],
        async execute(ctx) {
          const pick = (k: string) =>
            typeof ctx.args[k] === 'string' ? String(ctx.args[k]) : undefined;
          const res = await adminService.updateGuildConfigBatch({
            guildId: ctx.guildId,
            actor: { discordId: ctx.actorDiscordId, roleIds: ctx.actorRoleIds },
            section: 'channels',
            updates: {
              searchChannelId: pick('search'),
              duelChannelId: pick('duel'),
              resultsChannelId: pick('results'),
              clipsChannelId: pick('clips'),
              streaksChannelId: pick('streaks'),
              ticketsChannelId: pick('tickets'),
              ticketLogsChannelId: pick('ticket_logs'),
              rulesChannelId: pick('rules'),
              staffAlertsChannelId: pick('alerts'),
              staffAuditLogChannelId: pick('audit_log'),
              staffSecurityAlertsChannelId: pick('security_alerts'),
              honeypotChannelId: pick('honeypot'),
              welcomeChannelId: pick('welcome'),
              verificationChannelId: pick('verification'),
            },
          });
          await ctx.reply({
            content: `updated channels:\n${res.changes.map((line) => `• ${line}`).join('\n')}`,
            ephemeral: true,
          });
        },
      },
      {
        name: 'roles',
        description: 'pick verified, locked, mod, or quarantine roles',
        options: [
          { name: 'verified', description: 'verified player role', type: 'role', required: false },
          { name: 'max_role', description: 'MAX prestige role (2200+ ELO)', type: 'role', required: false },
          { name: 'locked', description: 'unverified/locked role removed on verify', type: 'role', required: false },
          { name: 'mod', description: 'moderator or referee role to add', type: 'role', required: false },
          { name: 'quarantine', description: 'quarantine anti-raid role', type: 'role', required: false },
        ],
        async execute(ctx) {
          const pick = (k: string) =>
            typeof ctx.args[k] === 'string' ? String(ctx.args[k]) : undefined;
          const res = await adminService.updateGuildConfigBatch({
            guildId: ctx.guildId,
            actor: { discordId: ctx.actorDiscordId, roleIds: ctx.actorRoleIds },
            section: 'roles',
            updates: {
              verifiedRoleId: pick('verified'),
              maxRoleId: pick('max_role'),
              lockedRoleId: pick('locked'),
              modRoleId: pick('mod'),
              quarantineRoleId: pick('quarantine'),
            },
          });
          await ctx.reply({
            content: `updated roles:\n${res.changes.map((line) => `• ${line}`).join('\n')}`,
            ephemeral: true,
          });
        },
      },
      {
        name: 'mod-remove',
        description: 'remove a moderator/referee role from staff permissions',
        options: [
          { name: 'role', description: 'moderator role to remove', type: 'role', required: true },
          { name: 'reason', description: 'optional audit reason', type: 'string', required: false, rest: true },
        ],
        async execute(ctx) {
          const roleId = String(ctx.args.role ?? '');
          const reason =
            typeof ctx.args.reason === 'string' ? ctx.args.reason : undefined;
          const res = await adminService.removeModeratorRole({
            guildId: ctx.guildId,
            actor: { discordId: ctx.actorDiscordId, roleIds: ctx.actorRoleIds },
            roleId,
            reason,
          });
          await ctx.reply({
            content: res.removed
              ? `removed <@&${roleId.replace(/^<@&(\d+)>$/, '$1')}> from moderator roles (${res.remainingRoleIds.length} remaining)`
              : `that role was not in moderatorRoleIds`,
            ephemeral: true,
          });
        },
      },
      {
        name: 'rules',
        description: 'edit match timers, elo penalties, audits, and streaks',
        options: [
          { name: 'min_roblox_age_days', description: 'min roblox account age in days', type: 'integer', required: false },
          { name: 'confirm_timeout_mins', description: 'minutes opponent has to confirm score', type: 'integer', required: false },
          { name: 'leaver_penalty_elo', description: 'min elo penalty for leavers', type: 'integer', required: false },
          { name: 'leaver_ban_mins', description: 'queue ban minutes for leavers', type: 'integer', required: false },
          { name: 'min_match_seconds', description: 'min match duration before speed flag', type: 'integer', required: false },
          { name: 'random_audit_percent', description: 'random video audit chance (0-100)', type: 'integer', required: false },
          { name: 'require_video_every_match', description: 'require clip link on every match', type: 'boolean', required: false },
          { name: 'require_mod_clip_approval', description: 'hold ELO until mod approves clip in #1v1-clips', type: 'boolean', required: false },
          { name: 'small_pool_threshold', description: 'active player count for small-pool exemption', type: 'integer', required: false },
          { name: 'auto_pair_lock', description: 'auto 7d pair lock on daily farming', type: 'boolean', required: false },
          { name: 'draw_resets_streak', description: 'whether a 1.5-1.5 draw resets win streaks', type: 'boolean', required: false },
          { name: 'streak_breaker_min', description: 'min streak length for streak-breaker callout', type: 'integer', required: false },
          { name: 'mod_penalties_per_hour', description: 'max penalties a mod can issue per hour', type: 'integer', required: false },
        ],
        async execute(ctx) {
          const intArg = (k: string) =>
            typeof ctx.args[k] === 'number' ? Number(ctx.args[k]) : undefined;
          const boolArg = (k: string) =>
            typeof ctx.args[k] === 'boolean' ? Boolean(ctx.args[k]) : undefined;
          const res = await adminService.updateGuildConfigBatch({
            guildId: ctx.guildId,
            actor: { discordId: ctx.actorDiscordId, roleIds: ctx.actorRoleIds },
            section: 'rules',
            updates: {
              minRobloxAccountAgeDays: intArg('min_roblox_age_days'),
              confirmTimeoutMinutes: intArg('confirm_timeout_mins'),
              leaverPenaltyTotalElo: intArg('leaver_penalty_elo'),
              leaverQueueBanMinutes: intArg('leaver_ban_mins'),
              minMatchDurationSeconds: intArg('min_match_seconds'),
              randomAuditPercent: intArg('random_audit_percent'),
              requireVideoOnEveryMatch: boolArg('require_video_every_match'),
              requireModClipApproval: boolArg('require_mod_clip_approval'),
              smallPoolActiveThreshold: intArg('small_pool_threshold'),
              autoApplyPairLock: boolArg('auto_pair_lock'),
              drawResetsStreak: boolArg('draw_resets_streak'),
              streakBreakerThreshold: intArg('streak_breaker_min'),
              modMaxPenaltiesPerHour: intArg('mod_penalties_per_hour'),
            },
          });
          await ctx.reply({
            content: `updated rules:\n${res.changes.map((line) => `• ${line}`).join('\n')}`,
            ephemeral: true,
          });
        },
      },
      {
        name: 'antiraid',
        description: 'edit join-raid, fresh account, and anti-nuke settings',
        options: [
          { name: 'min_discord_age_days', description: 'quarantine discord accounts newer than this', type: 'integer', required: false },
          { name: 'raid_join_threshold', description: 'joins in window to trigger raid alert', type: 'integer', required: false },
          { name: 'raid_join_window_secs', description: 'join burst window in seconds', type: 'integer', required: false },
          { name: 'anti_nuke_enabled', description: 'enable anti-nuke watchdog', type: 'boolean', required: false },
          { name: 'anti_nuke_lockdown', description: 'auto lockdown on anti-nuke trigger', type: 'boolean', required: false },
          { name: 'anti_nuke_delete_threshold', description: 'max channel/role deletes per window', type: 'integer', required: false },
          { name: 'anti_nuke_bankick_threshold', description: 'max bans/kicks per window', type: 'integer', required: false },
          { name: 'anti_nuke_webhook_threshold', description: 'max webhook creates per window', type: 'integer', required: false },
        ],
        async execute(ctx) {
          const intArg = (k: string) =>
            typeof ctx.args[k] === 'number' ? Number(ctx.args[k]) : undefined;
          const boolArg = (k: string) =>
            typeof ctx.args[k] === 'boolean' ? Boolean(ctx.args[k]) : undefined;
          const res = await adminService.updateGuildConfigBatch({
            guildId: ctx.guildId,
            actor: { discordId: ctx.actorDiscordId, roleIds: ctx.actorRoleIds },
            section: 'antiraid',
            updates: {
              minDiscordAccountAgeDays: intArg('min_discord_age_days'),
              raidJoinThreshold: intArg('raid_join_threshold'),
              raidJoinWindowSeconds: intArg('raid_join_window_secs'),
              antiNukeEnabled: boolArg('anti_nuke_enabled'),
              antiNukeLockdownEnabled: boolArg('anti_nuke_lockdown'),
              antiNukeDeleteThreshold: intArg('anti_nuke_delete_threshold'),
              antiNukeBanKickThreshold: intArg('anti_nuke_bankick_threshold'),
              antiNukeWebhookThreshold: intArg('anti_nuke_webhook_threshold'),
            },
          });
          await ctx.reply({
            content: `updated anti-raid settings:\n${res.changes.map((line) => `• ${line}`).join('\n')}`,
            ephemeral: true,
          });
        },
      },
    ],
  };

  const rankConfigCommand: HybridCommandDefinition = {
    name: 'rank-config',
    description: 'view, edit, or sync the 10 AAL competitive ranks',
    accessLevel: 'FOUNDER',
    sensitiveStaffOnly: true,
    subcommands: [
      {
        name: 'list',
        description: 'list all 10 rank tiers and mapped discord roles',
        async execute(ctx) {
          const ranks = await adminService.listRanks({
            guildId: ctx.guildId,
            actor: {
              discordId: ctx.actorDiscordId,
              roleIds: ctx.actorRoleIds,
            },
          });

          const lines = ranks.map((r) => {
            const range =
              r.maxElo === null ? `${r.minElo}+` : `${r.minElo}-${r.maxElo}`;
            const roleStr = r.discordRoleId
              ? `<@&${r.discordRoleId}>`
              : '`no role`';
            return `• **${r.name}** (\`${range}\`) | ${roleStr}`;
          });

          await ctx.reply({
            content: lines.join('\n'),
            ephemeral: true,
          });
        },
      },
      {
        name: 'set',
        description: 'edit a rank tier name, elo range, or discord role id',
        options: [
          {
            name: 'rank_number',
            description: 'rank number (1 to 10)',
            type: 'integer',
            required: true,
          },
          {
            name: 'name',
            description: 'optional new rank name',
            type: 'string',
            required: false,
          },
          {
            name: 'min_elo',
            description: 'optional minimum elo',
            type: 'integer',
            required: false,
          },
          {
            name: 'max_elo',
            description: 'optional maximum elo (omit for rank 10)',
            type: 'integer',
            required: false,
          },
          {
            name: 'role_id',
            description: 'optional discord role id or mention (or none)',
            type: 'string',
            required: false,
          },
        ],
        async execute(ctx) {
          const rankNumber = Number(ctx.args.rank_number);
          const updated = await adminService.updateRankTier({
            guildId: ctx.guildId,
            actor: {
              discordId: ctx.actorDiscordId,
              roleIds: ctx.actorRoleIds,
            },
            rankNumber,
            name: typeof ctx.args.name === 'string' ? ctx.args.name : undefined,
            minElo:
              typeof ctx.args.min_elo === 'number' ? ctx.args.min_elo : undefined,
            maxElo:
              typeof ctx.args.max_elo === 'number' ? ctx.args.max_elo : undefined,
            discordRoleId:
              typeof ctx.args.role_id === 'string'
                ? ctx.args.role_id
                : undefined,
          });

          const range =
            updated.maxElo === null
              ? `${updated.minElo}+`
              : `${updated.minElo}-${updated.maxElo}`;
          await ctx.reply({
            content: `updated **${updated.name}** (tier ${updated.rankNumber}): \`${range}\` | role: ${updated.discordRoleId ? `<@&${updated.discordRoleId}>` : '`none`'}`,
            ephemeral: true,
          });
        },
      },
      {
        name: 'sync-all',
        description: 'recalculate and sync elo rank roles for all verified players',
        options: [
          {
            name: 'dry_run',
            description: 'preview count only (default true)',
            type: 'boolean',
            required: false,
          },
        ],
        async execute(ctx) {
          const dryRun =
            typeof ctx.args.dry_run === 'boolean' ? ctx.args.dry_run : true;
          const res = await adminService.syncAllRankRoles({
            guildId: ctx.guildId,
            actor: {
              discordId: ctx.actorDiscordId,
              roleIds: ctx.actorRoleIds,
            },
            dryRun,
          });

          await ctx.reply({
            content: res.dryRun
              ? `dry run: would sync rank roles for ${res.totalPlayers} verified player(s). run with dry_run:false to apply`
              : `synced elo rank roles for ${res.syncedCount}/${res.totalPlayers} verified player(s)`,
            ephemeral: true,
          });
        },
      },
    ],
  };

  const abilityConfigCommand: HybridCommandDefinition = {
    name: 'ability-config',
    description: 'manage the mirror ability pool for /1vs1-create',
    accessLevel: 'FOUNDER',
    sensitiveStaffOnly: true,
    subcommands: [
      {
        name: 'list',
        description: 'list all configured mirror abilities',
        async execute(ctx) {
          const abilities = await adminService.listAbilities({
            guildId: ctx.guildId,
            actor: {
              discordId: ctx.actorDiscordId,
              roleIds: ctx.actorRoleIds,
            },
          });

          if (abilities.length === 0) {
            await ctx.reply({ content: 'no abilities configured yet', ephemeral: true });
            return;
          }

          const f2p = abilities.filter((a) => a.tier !== 'P2W');
          const p2w = abilities.filter((a) => a.tier === 'P2W');
          const formatRow = (a: (typeof abilities)[number]) =>
            `${a.name}${a.isEnabled ? '' : ' (off)'}`;

          const sections = [
            `**F2P (${f2p.length}):** ${f2p.map(formatRow).join(', ') || 'none'}`,
            `**P2W (${p2w.length}):** ${p2w.map(formatRow).join(', ') || 'none'}`,
          ];

          await ctx.reply({ content: sections.join('\n\n'), ephemeral: true });
        },
      },
      {
        name: 'add',
        description: 'add an ability to the 1v1 mirror pool',
        options: [
          {
            name: 'name',
            description: 'ability display name (e.g. Wind, Reaper)',
            type: 'string',
            required: true,
          },
          {
            name: 'tier',
            description: 'F2P or P2W (default F2P)',
            type: 'string',
            required: false,
            choices: [
              { name: 'F2P', value: 'F2P' },
              { name: 'P2W', value: 'P2W' },
            ],
          },
        ],
        async execute(ctx) {
          const name = String(ctx.args.name ?? '');
          const rawTier = String(ctx.args.tier ?? 'F2P').toUpperCase();
          const tier = rawTier === 'P2W' ? 'P2W' : 'F2P';
          const saved = await adminService.addAbility({
            guildId: ctx.guildId,
            actor: {
              discordId: ctx.actorDiscordId,
              roleIds: ctx.actorRoleIds,
            },
            name,
            tier,
          });
          await ctx.reply({
            content: `added **${saved.name}** [${saved.tier}] (\`${saved.code}\`) to the 1v1 pool`,
            ephemeral: true,
          });
        },
      },
      {
        name: 'remove',
        description: 'remove an ability from the 1v1 mirror pool',
        options: [
          {
            name: 'ability',
            description: 'ability name or code',
            type: 'string',
            required: true,
            rest: true,
          },
        ],
        async execute(ctx) {
          const ability = String(ctx.args.ability ?? '');
          await adminService.removeAbility({
            guildId: ctx.guildId,
            actor: {
              discordId: ctx.actorDiscordId,
              roleIds: ctx.actorRoleIds,
            },
            ability,
          });
          await ctx.reply({
            content: `removed ability \`${ability}\` from the pool`,
            ephemeral: true,
          });
        },
      },
      {
        name: 'toggle',
        description: 'enable or disable an ability without deleting it',
        options: [
          {
            name: 'ability',
            description: 'ability name or code',
            type: 'string',
            required: true,
          },
          {
            name: 'enabled',
            description: 'true to enable, false to disable',
            type: 'boolean',
            required: true,
          },
        ],
        async execute(ctx) {
          const ability = String(ctx.args.ability ?? '');
          const enabled = Boolean(ctx.args.enabled);
          const updated = await adminService.toggleAbility({
            guildId: ctx.guildId,
            actor: {
              discordId: ctx.actorDiscordId,
              roleIds: ctx.actorRoleIds,
            },
            ability,
            enabled,
          });
          await ctx.reply({
            content: `ability **${updated.name}** is now ${updated.isEnabled ? 'enabled' : 'disabled'}`,
            ephemeral: true,
          });
        },
      },
    ],
  };

  const seasonRolloverCommand: HybridCommandDefinition = {
    name: 'season-rollover',
    description: 'preview or run a season soft-reset (1000 + 0.5*(old-1000), keeps peak elo)',
    accessLevel: 'FOUNDER',
    sensitiveStaffOnly: true,
    options: [
      {
        name: 'dry_run',
        description: 'preview only without resetting anyone (default true)',
        type: 'boolean',
        required: false,
      },
      {
        name: 'season_name',
        description: 'name for the new season (required when dry_run:false)',
        type: 'string',
        required: false,
      },
      {
        name: 'reason',
        description: 'mandatory audit reason (required when dry_run:false)',
        type: 'string',
        required: false,
        rest: true,
      },
    ],
    async execute(ctx) {
      const dryRun =
        typeof ctx.args.dry_run === 'boolean' ? ctx.args.dry_run : true;
      const seasonName =
        typeof ctx.args.season_name === 'string'
          ? ctx.args.season_name
          : undefined;
      const reason =
        typeof ctx.args.reason === 'string' ? ctx.args.reason : undefined;

      const res = await adminService.executeSeasonRollover({
        guildId: ctx.guildId,
        actor: {
          discordId: ctx.actorDiscordId,
          roleIds: ctx.actorRoleIds,
        },
        dryRun,
        seasonName,
        reason,
      });

      const previewLines =
        res.topPreview.length === 0
          ? ['no verified players to reset']
          : res.topPreview.map(
              (row) =>
                `• <@${row.discordId}>: \`${row.oldElo} -> ${row.newElo}\` (${formatSignedElo(row.delta)}, peak \`${row.peakEloPreserved}\` kept)`,
            );

      const embed = new EmbedBuilder()
        .setTitle(
          res.dryRun
            ? `season rollover preview (S${res.closingSeasonNumber} -> S${res.nextSeasonNumber})`
            : `season rollover done (${res.seasonName})`,
        )
        .setColor(res.dryRun ? 0xf39c12 : 0x2ecc71)
        .setDescription(
          [
            `affected verified players: **${res.totalPlayersAffected}**`,
            res.dryRun
              ? 'formula: `1000 + 0.5 * (old - 1000)` (peak elo and full ledger history stay saved)'
              : `snapshots saved: **${res.snapshotsCreated}** | rank roles synced: **${res.rolesSynced}**`,
            '',
            '**top player preview:**',
            ...previewLines,
          ].join('\n'),
        )
        .setTimestamp();

      await ctx.reply({ embeds: [embed], ephemeral: true });
    },
  };

  const lockdownCommand: HybridCommandDefinition = {
    name: 'lockdown',
    description: 'lock or unlock public channels during a raid',
    accessLevel: 'FOUNDER',
    sensitiveStaffOnly: true,
    options: [
      {
        name: 'mode',
        description: 'on to lock public channels, off to unlock',
        type: 'string',
        required: true,
        choices: [
          { name: 'On (Lock Channels)', value: 'on' },
          { name: 'Off (Unlock Channels)', value: 'off' },
        ],
      },
      {
        name: 'reason',
        description: 'short reason for audit log',
        type: 'string',
        required: false,
        rest: true,
      },
    ],
    async execute(ctx) {
      if (!antiRaid) {
        await ctx.reply({
          content: 'anti-raid service isnt wired right now',
          ephemeral: true,
        });
        return;
      }

      const mode = String(ctx.args.mode ?? 'on').toLowerCase();
      const locked = mode === 'on';
      const reason =
        typeof ctx.args.reason === 'string' && ctx.args.reason.trim().length >= 5
          ? ctx.args.reason.trim()
          : locked
            ? 'manual raid lockdown enabled by founder'
            : 'manual raid lockdown lifted by founder';

      const policy = await antiRaid.loadPolicy(ctx.guildId);
      const res = await antiRaid.service.toggleLockdown({
        policy,
        actor: {
          discordId: ctx.actorDiscordId,
          roleIds: ctx.actorRoleIds,
        },
        locked,
        reason,
      });

      await ctx.reply({
        content: res.locked
          ? `lockdown ON (${res.channelsUpdated} public channels locked)`
          : `lockdown OFF (${res.channelsUpdated} public channels unlocked)`,
        ephemeral: true,
      });
    },
  };

  const rulesInfoCommand: HybridCommandDefinition = {
    name: 'rules-info',
    aliases: ['rules'],
    description: 'how 1v1s and rules work',
    accessLevel: 'PUBLIC',
    async execute(ctx) {
      const c = await adminService.getPublicGuildConfig(ctx.guildId);
      const banHours =
        c.leaverQueueBanMinutes % 60 === 0
          ? `${c.leaverQueueBanMinutes / 60}h`
          : `${c.leaverQueueBanMinutes}m`;

      const embed = new EmbedBuilder()
        .setTitle('AAL 1v1 Rules & Quick Guide')
        .setColor(0x3498db)
        .addFields(
          {
            name: 'how 1v1s work',
            value: [
              `1. verify ur roblox account with \`/verify\` (account must be at least ${c.minRobloxAccountAgeDays}d old)`,
              '2. run `/1vs1-create` (`?1v1`) and pick the mirror ability (u get a 10-digit match id)',
              '3. once someone hits Join Match, head into the private match thread',
              '4. play all 3 rounds even if its 2-0',
              `5. post the score with \`/1vs1-results\` (\`?res\`), opponent has ${c.confirmTimeoutMinutes}m to confirm`,
            ].join('\n'),
            inline: false,
          },
          {
            name: 'strict neutrality & no clan jumping',
            value: [
              '• strictly neutral 1v1 server, no clan recruiting or clan drama',
              '• calling clans or friends to jump/target someone after losing a 1v1 = heavy penalty (-50 elo + 7d ban, or permanent league ban)',
              '• play in private servers when possible so outside players cant interfere',
            ].join('\n'),
            inline: false,
          },
          {
            name: 'elo rules',
            value: [
              '• everyone starts at 1000 elo (r4), floor is 0',
              '• first 10 matches use K=40, after that K=32',
              '• 3-0 gives 100% elo, 2-1 gives 67%, 1.5-1.5 is a draw, winners always gain at least +1',
              '• 300+ elo gaps are allowed, 10 ranks from r1 (<800) to r10 (1600+)',
            ].join('\n'),
            inline: false,
          },
          {
            name: 'recording & disconnect redo',
            value: [
              '• recording a video clip (youtube or medal.tv) is mandatory for every ranked 1v1 match',
              '• keep ur full clip for 24h and submit it after round 3 (or in /1vs1-results) to finalize elo',
              '• lagged out? use `/match-disconnect` (`?dc`) with a clip link to replay only that round (max 1 per player)',
              '• 2nd disconnect in the same match counts as an auto forfeit',
            ].join('\n'),
            inline: false,
          },
          {
            name: 'penalties & anti-farming',
            value: [
              `• leaving mid-match = 0-3 loss, at least -${c.leaverPenaltyTotalElo} elo (extra is burned), and a ${banHours} queue ban`,
              `• unconfirmed scores after ${c.confirmTimeoutMinutes}m are auto-escalated to staff dispute review (no blind auto-forfeit)`,
              '• vs the same opponent in 24h: first 2 games = 100%, 3rd = 50%, 4th = 25%, 5th+ blocked',
              `• farming the same person every day triggers an automatic ${c.pairLockDurationDays}d pair lock in populated ranks (small top-rank pools under ${c.smallPoolActiveThreshold} active players arent locked out)`,
            ].join('\n'),
            inline: false,
          },
        )
        .setFooter({ text: `type /help or ${c.commandPrefix}help for all commands` })
        .setTimestamp();

      await ctx.reply({ embeds: [embed] });
    },
  };

  return [
    staffSetupCommand,
    guildConfigCommand,
    rankConfigCommand,
    abilityConfigCommand,
    seasonRolloverCommand,
    lockdownCommand,
    rulesInfoCommand,
  ];
}
