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
        description: 'also bind or create starter..elite discord rank roles',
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
    description: 'view or edit live aacl league settings',
    accessLevel: 'FOUNDER',
    sensitiveStaffOnly: true,
    subcommands: [
      {
        name: 'view',
        description: 'show current league config values',
        async execute(ctx) {
          const c = await adminService.viewGuildConfig({
            guildId: ctx.guildId,
            actor: {
              discordId: ctx.actorDiscordId,
              roleIds: ctx.actorRoleIds,
            },
          });

          const embed = new EmbedBuilder()
            .setTitle('aacl guild config')
            .setColor(0x3498db)
            .addFields(
              {
                name: 'General & Verification',
                value: [
                  `prefix: \`${c.commandPrefix}\` | season: \`${c.currentSeasonNumber}\``,
                  `minRobloxAccountAgeDays: \`${c.minRobloxAccountAgeDays}d\``,
                  `blockUnderageRobloxAccounts: \`${c.blockUnderageRobloxAccounts}\``,
                  `relinkCooldownHours: \`${c.relinkCooldownHours}h\``,
                  `verifiedRoleId: ${c.verifiedRoleId ? `<@&${c.verifiedRoleId}>` : '`unset`'}`,
                ].join('\n'),
                inline: false,
              },
              {
                name: 'Matches & Penalties',
                value: [
                  `confirmTimeoutMinutes: \`${c.confirmTimeoutMinutes}m\``,
                  `leaverPenaltyMinElo: \`${c.leaverPenaltyTotalElo}\``,
                  `leaverQueueBanMinutes: \`${c.leaverQueueBanMinutes}m\``,
                  `randomAuditPercent: \`${c.randomAuditPercent}%\``,
                  `requireVideoOnEveryMatch: \`${c.requireVideoOnEveryMatch}\``,
                ].join('\n'),
                inline: false,
              },
              {
                name: 'Integrity, Streaks & Staff',
                value: [
                  `minMatchDurationSeconds: \`${c.minMatchDurationSeconds}s\``,
                  `smallPoolActiveThreshold: \`${c.smallPoolActiveThreshold}\``,
                  `autoApplyWeeklyPairLock: \`${c.autoApplyPairLock}\``,
                  `drawResetsStreak: \`${c.drawResetsStreak}\` | streakBreakerThreshold: \`${c.streakBreakerThreshold}\``,
                  `modMaxPenaltiesPerHour: \`${c.modMaxPenaltiesPerHour}\``,
                ].join('\n'),
                inline: false,
              },
            )
            .setTimestamp();

          await ctx.reply({ embeds: [embed], ephemeral: true });
        },
      },
      {
        name: 'set',
        description: 'update a guild config setting live',
        options: [
          {
            name: 'key',
            description: 'config key (e.g. minRobloxAccountAgeDays, randomAuditPercent)',
            type: 'string',
            required: true,
          },
          {
            name: 'value',
            description: 'new value (use none to clear optional channel/role ids)',
            type: 'string',
            required: true,
          },
        ],
        async execute(ctx) {
          const key = String(ctx.args.key ?? '');
          const value = String(ctx.args.value ?? '');

          const res = await adminService.setGuildConfigValue({
            guildId: ctx.guildId,
            actor: {
              discordId: ctx.actorDiscordId,
              roleIds: ctx.actorRoleIds,
            },
            key,
            value,
          });

          await ctx.reply({
            content: `updated \`${res.normalizedKey}\` -> \`${String(res.parsedValue)}\``,
            ephemeral: true,
          });
        },
      },
    ],
  };

  const rankConfigCommand: HybridCommandDefinition = {
    name: 'rank-config',
    description: 'view, edit, or sync the 10 aacl competitive ranks',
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
            return `• Rank ${r.rankNumber} **${r.name}**: \`${range}\` | ${roleStr}`;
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
            content: `updated Rank ${updated.rankNumber} (**${updated.name}**): \`${range}\` | role: ${updated.discordRoleId ? `<@&${updated.discordRoleId}>` : '`none`'}`,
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
        .setTitle('aacl 1v1 rules & quick guide')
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
              '• everyone starts at 1000 elo (Rank 4 Improving), floor is 0',
              '• first 10 matches use K=40, after that K=32',
              '• 3-0 gives 100% elo, 2-1 gives 67%, 1.5-1.5 is a draw, winners always gain at least +1',
              '• 300+ elo gaps are allowed, 10 ranks from Starter (<800) to Elite (1600+)',
            ].join('\n'),
            inline: false,
          },
          {
            name: 'recording & disconnect redo',
            value: [
              '• both players record all 3 rounds and keep the clip for 24h (medal.tv or youtube only)',
              '• lagged out? use `/match-disconnect` (`?dc`) with a clip link to replay only that round (max 1 per player)',
              '• 2nd disconnect in the same match counts as an auto forfeit',
            ].join('\n'),
            inline: false,
          },
          {
            name: 'penalties & anti-farming',
            value: [
              `• leaving mid-match or not confirming within ${c.confirmTimeoutMinutes}m = 0-3 loss, at least -${c.leaverPenaltyTotalElo} elo (extra is burned), and a ${banHours} queue ban`,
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
