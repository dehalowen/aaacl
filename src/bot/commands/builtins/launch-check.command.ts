import { existsSync } from 'node:fs';
import path from 'node:path';
import {
  EmbedBuilder,
  PermissionsBitField,
  type Client,
  type GuildBasedChannel,
} from 'discord.js';
import type { HybridCommandDefinition } from '../types.js';

export type CheckSeverity = 'PASS' | 'WARN' | 'FAIL';

export interface LaunchCheckItem {
  label: string;
  severity: CheckSeverity;
  detail: string;
}

export interface LaunchCheckChannelSnapshot {
  key: string;
  label: string;
  channelId: string | null;
  exists: boolean;
  missingPermissions: string[];
}

export interface LaunchCheckRoleSnapshot {
  label: string;
  roleId: string | null;
  exists: boolean;
  position: number | null;
  mustBeBelowBot: boolean;
  required: boolean;
  managed?: boolean;
}

export interface LaunchCheckRankRow {
  rankNumber: number;
  name: string;
  minElo: number;
  maxElo: number | null;
  discordRoleId: string | null;
}

export interface LaunchCheckSnapshot {
  botHighestRolePosition: number;
  channels: LaunchCheckChannelSnapshot[];
  roles: LaunchCheckRoleSnapshot[];
  dbRanks: LaunchCheckRankRow[];
  verifyMode: 'oauth' | 'game';
  oauthConfigured: boolean;
  publicBaseUrl: string;
  ogBannerExists: boolean;
  stuckMatchesCount: number;
  disputedMatchesCount: number;
  openTicketsCount: number;
}

export interface LaunchCheckResult {
  ready: boolean;
  passCount: number;
  warnCount: number;
  failCount: number;
  channels: LaunchCheckItem[];
  roles: LaunchCheckItem[];
  ranks: LaunchCheckItem[];
  portal: LaunchCheckItem[];
  hygiene: LaunchCheckItem[];
}

const EXPECTED_RANK_BOUNDS: Record<number, { minElo: number; maxElo: number }> = {
  1: { minElo: 0, maxElo: 1099 },
  2: { minElo: 1100, maxElo: 1199 },
  3: { minElo: 1200, maxElo: 1299 },
  4: { minElo: 1300, maxElo: 1399 },
  5: { minElo: 1400, maxElo: 1499 },
  6: { minElo: 1500, maxElo: 1619 },
  7: { minElo: 1620, maxElo: 1739 },
  8: { minElo: 1740, maxElo: 1889 },
  9: { minElo: 1890, maxElo: 2049 },
  10: { minElo: 2050, maxElo: 2199 },
};

const ICON: Record<CheckSeverity, string> = {
  PASS: '✅',
  WARN: '⚠️',
  FAIL: '❌',
};

export function evaluateLaunchCheck(snap: LaunchCheckSnapshot): LaunchCheckResult {
  let passCount = 0;
  let warnCount = 0;
  let failCount = 0;

  const tally = (item: LaunchCheckItem): LaunchCheckItem => {
    if (item.severity === 'PASS') passCount += 1;
    else if (item.severity === 'WARN') warnCount += 1;
    else failCount += 1;
    return item;
  };

  // 1. Channels & Bot Permissions
  const channels = snap.channels.map((ch) => {
    if (!ch.channelId) {
      return tally({
        label: ch.label,
        severity: 'FAIL',
        detail: 'Not bound in /guild-config channels',
      });
    }
    if (!ch.exists) {
      return tally({
        label: ch.label,
        severity: 'FAIL',
        detail: `Channel \`${ch.channelId}\` missing/deleted`,
      });
    }
    if (ch.missingPermissions.length > 0) {
      return tally({
        label: ch.label,
        severity: 'FAIL',
        detail: `Missing: ${ch.missingPermissions.join(', ')}`,
      });
    }
    return tally({
      label: ch.label,
      severity: 'PASS',
      detail: `<#${ch.channelId}>`,
    });
  });

  // 2. Role Hierarchy Check
  const roles = snap.roles.map((r) => {
    if (!r.roleId) {
      return tally({
        label: r.label,
        severity: r.required ? 'FAIL' : 'WARN',
        detail: 'Not configured',
      });
    }
    if (!r.exists || r.position === null) {
      return tally({
        label: r.label,
        severity: r.required ? 'FAIL' : 'WARN',
        detail: `Role \`${r.roleId}\` missing/deleted`,
      });
    }
    if (r.mustBeBelowBot && r.position >= snap.botHighestRolePosition) {
      return tally({
        label: r.label,
        severity: 'FAIL',
        detail: `<@&${r.roleId}> (pos ${r.position}) >= bot role (pos ${snap.botHighestRolePosition}) — 50013 risk!`,
      });
    }
    if (r.managed && (r.label === 'Moderator' || r.label === 'Referee')) {
      return tally({
        label: r.label,
        severity: 'WARN',
        detail: `<@&${r.roleId}> is a bot-managed role — bind your real @Moderator role via /guild-config roles`,
      });
    }
    return tally({
      label: r.label,
      severity: 'PASS',
      detail: `<@&${r.roleId}> (pos ${r.position})`,
    });
  });

  // 3. DB ELO Thresholds Check (K=20 r1..r10)
  const ranks: LaunchCheckItem[] = [];
  if (snap.dbRanks.length < 10) {
    ranks.push(
      tally({
        label: 'r1..r10 rows',
        severity: 'FAIL',
        detail: `Expected 10 rows, found ${snap.dbRanks.length}`,
      }),
    );
  } else {
    let mismatches = 0;
    const sampleBad: string[] = [];
    for (let n = 1; n <= 10; n += 1) {
      const expected = EXPECTED_RANK_BOUNDS[n]!;
      const row = snap.dbRanks.find((r) => r.rankNumber === n);
      if (!row || row.minElo !== expected.minElo || row.maxElo !== expected.maxElo) {
        mismatches += 1;
        sampleBad.push(
          `r${n} (${row ? `${row.minElo}..${row.maxElo ?? '∞'}` : 'missing'})`,
        );
      }
    }
    if (mismatches === 0) {
      ranks.push(
        tally({
          label: 'ELO Ladder (r1..r10)',
          severity: 'PASS',
          detail: 'r1 (0..1099) → r10 (2050..2199) • MAX (2200+)',
        }),
      );
    } else {
      ranks.push(
        tally({
          label: 'ELO Ladder (r1..r10)',
          severity: 'FAIL',
          detail: `Mismatch on ${sampleBad.slice(0, 4).join(', ')}`,
        }),
      );
    }
  }

  // 4. Web Portal & OAuth Check
  const portal: LaunchCheckItem[] = [
    tally(
      snap.verifyMode === 'oauth' && snap.oauthConfigured
        ? { label: 'Roblox OAuth 2.0', severity: 'PASS', detail: 'oauth active & configured' }
        : {
            label: 'Roblox OAuth 2.0',
            severity: snap.verifyMode === 'game' ? 'WARN' : 'FAIL',
            detail: `mode=${snap.verifyMode}, configured=${snap.oauthConfigured}`,
          },
    ),
    tally(
      /^https:\/\/.+/i.test(snap.publicBaseUrl.trim())
        ? { label: 'PUBLIC_BASE_URL', severity: 'PASS', detail: snap.publicBaseUrl.trim() }
        : {
            label: 'PUBLIC_BASE_URL',
            severity: 'FAIL',
            detail: `Must be valid https:// URL (got: ${snap.publicBaseUrl || 'unset'})`,
          },
    ),
    tally(
      snap.ogBannerExists
        ? { label: 'public/og-banner.jpg', severity: 'PASS', detail: 'Present on disk' }
        : { label: 'public/og-banner.jpg', severity: 'WARN', detail: 'Missing — Discord embeds lack banner' },
    ),
  ];

  // 5. State-Machine Hygiene Check
  const hygiene: LaunchCheckItem[] = [
    tally(
      snap.stuckMatchesCount === 0
        ? { label: 'Stuck matches (missing thread)', severity: 'PASS', detail: '0 stuck' }
        : {
            label: 'Stuck matches (missing thread)',
            severity: 'WARN',
            detail: `${snap.stuckMatchesCount} match(es) need cleanup`,
          },
    ),
    tally({
      label: 'Disputed matches / Open tickets',
      severity: 'PASS',
      detail: `${snap.disputedMatchesCount} disputed match(es) • ${snap.openTicketsCount} open ticket(s)`,
    }),
  ];

  return {
    ready: failCount === 0,
    passCount,
    warnCount,
    failCount,
    channels,
    roles,
    ranks,
    portal,
    hygiene,
  };
}

function clampField(lines: string[], maxLen = 1000): string {
  const out: string[] = [];
  let len = 0;
  for (const line of lines) {
    if (len + line.length + 1 > maxLen) {
      out.push('…');
      break;
    }
    out.push(line);
    len += line.length + 1;
  }
  return out.length > 0 ? out.join('\n') : '—';
}

export function buildLaunchCheckEmbed(res: LaunchCheckResult): EmbedBuilder {
  const fmt = (items: LaunchCheckItem[]) =>
    clampField(items.map((i) => `${ICON[i.severity]} **${i.label}:** ${i.detail}`));

  const verdict = res.ready
    ? '🟢 **READY FOR LAUNCH**'
    : `🔴 **NOT READY — Fix ${res.failCount} critical item(s) above**`;

  return new EmbedBuilder()
    .setTitle('AAL Pre-Launch Check')
    .setDescription(
      `${verdict}\n✅ \`${res.passCount}\` pass • ⚠️ \`${res.warnCount}\` warn • ❌ \`${res.failCount}\` fail`,
    )
    .setColor(res.ready ? 0x22c55e : 0xef4444)
    .addFields(
      { name: 'Channels & Bot Permissions', value: fmt(res.channels), inline: false },
      { name: 'Role Hierarchy', value: fmt(res.roles), inline: false },
      { name: 'DB ELO Thresholds', value: fmt(res.ranks), inline: false },
      { name: 'Web Portal & OAuth', value: fmt(res.portal), inline: false },
      { name: 'State-Machine Hygiene', value: fmt(res.hygiene), inline: false },
    )
    .setTimestamp();
}

export interface LaunchCheckCommandDeps {
  getClient: () => Client | null;
  loadGuildData: (guildId: string) => Promise<{
    config: {
      searchChannelId: string | null;
      resultsChannelId: string | null;
      clipsChannelId: string | null;
      streaksChannelId: string | null;
      ticketsChannelId: string | null;
      ticketLogsChannelId: string | null;
      duelChannelId?: string | null;
      staffAlertsChannelId: string | null;
      staffAuditLogChannelId: string | null;
      staffSecurityAlertsChannelId: string | null;
      honeypotChannelId: string | null;
      welcomeChannelId: string | null;
      verificationChannelId: string | null;
      verifiedRoleId: string | null;
      quarantinedRoleId: string | null;
      quarantineRoleId: string | null;
      moderatorRoleIds: string[];
      maxRoleId: string | null;
    };
    ranks: LaunchCheckRankRow[];
    stuckMatchesCount: number;
    disputedMatchesCount: number;
    openTicketsCount: number;
  }>;
  getPortalStatus: () => {
    verifyMode: 'oauth' | 'game';
    oauthConfigured: boolean;
    publicBaseUrl: string;
  };
}

export function createLaunchCheckCommand(
  deps: LaunchCheckCommandDeps,
): HybridCommandDefinition {
  return {
    name: 'launch-check',
    description: 'run a read-only pre-launch readiness audit on channels, roles, DB & OAuth',
    accessLevel: 'MODERATOR',
    sensitiveStaffOnly: true,
    async execute(ctx) {
      const client = deps.getClient();
      if (!client || !client.isReady()) {
        await ctx.reply({
          content: 'Discord client is not ready yet.',
          ephemeral: true,
        });
        return;
      }

      const guild = await client.guilds.fetch(ctx.guildId);
      const me = guild.members.me ?? (await guild.members.fetchMe());
      const botHighestRolePosition = me.roles.highest.position;

      const data = await deps.loadGuildData(ctx.guildId);
      const c = data.config;

      const channelSpecs: Array<{
        key: string;
        label: string;
        id: string | null;
        extraPerms: bigint[];
      }> = [
        {
          key: 'search',
          label: 'search',
          id: c.searchChannelId,
          extraPerms: [
            PermissionsBitField.Flags.ManageThreads,
            PermissionsBitField.Flags.CreatePrivateThreads,
          ],
        },
        { key: 'results', label: 'results', id: c.resultsChannelId, extraPerms: [] },
        { key: 'clips', label: 'clips', id: c.clipsChannelId, extraPerms: [] },
        { key: 'streaks', label: 'streaks', id: c.streaksChannelId, extraPerms: [] },
        {
          key: 'tickets',
          label: 'tickets',
          id: c.ticketsChannelId,
          extraPerms: [
            PermissionsBitField.Flags.ManageThreads,
            PermissionsBitField.Flags.CreatePrivateThreads,
          ],
        },
        {
          key: 'ticket_logs',
          label: 'ticket_logs',
          id: c.ticketLogsChannelId,
          extraPerms: [PermissionsBitField.Flags.AttachFiles],
        },
        { key: 'alerts', label: 'alerts', id: c.staffAlertsChannelId, extraPerms: [] },
        { key: 'audit_log', label: 'audit_log', id: c.staffAuditLogChannelId, extraPerms: [] },
        {
          key: 'security_alerts',
          label: 'security_alerts',
          id: c.staffSecurityAlertsChannelId,
          extraPerms: [],
        },
        {
          key: 'honeypot',
          label: 'honeypot',
          id: c.honeypotChannelId,
          extraPerms: [PermissionsBitField.Flags.ManageMessages],
        },
        { key: 'welcome', label: 'welcome', id: c.welcomeChannelId, extraPerms: [] },
        { key: 'verification', label: 'verification', id: c.verificationChannelId, extraPerms: [] },
      ];

      const fetchedChannels = await guild.channels.fetch();
      const basePerms = [
        PermissionsBitField.Flags.ViewChannel,
        PermissionsBitField.Flags.SendMessages,
        PermissionsBitField.Flags.EmbedLinks,
      ];

      const channels: LaunchCheckChannelSnapshot[] = channelSpecs.map((spec) => {
        if (!spec.id) {
          return {
            key: spec.key,
            label: spec.label,
            channelId: null,
            exists: false,
            missingPermissions: [],
          };
        }
        const ch = fetchedChannels.get(spec.id) as GuildBasedChannel | undefined;
        if (!ch) {
          return {
            key: spec.key,
            label: spec.label,
            channelId: spec.id,
            exists: false,
            missingPermissions: [],
          };
        }
        const perms = ch.permissionsFor(me);
        const missingPermissions: string[] = [];
        for (const p of [...basePerms, ...spec.extraPerms]) {
          if (!perms?.has(p)) {
            const name = new PermissionsBitField(p).toArray()[0] ?? 'Permission';
            missingPermissions.push(name);
          }
        }
        return {
          key: spec.key,
          label: spec.label,
          channelId: spec.id,
          exists: true,
          missingPermissions,
        };
      });

      const fetchedRoles = await guild.roles.fetch();
      const checkRoleSnap = (
        label: string,
        roleId: string | null,
        mustBeBelowBot: boolean,
        required: boolean,
      ): LaunchCheckRoleSnapshot => {
        if (!roleId) {
          return { label, roleId: null, exists: false, position: null, mustBeBelowBot, required };
        }
        const r = fetchedRoles.get(roleId);
        return {
          label,
          roleId,
          exists: Boolean(r),
          position: r ? r.position : null,
          mustBeBelowBot,
          required,
          managed: Boolean(r?.managed),
        };
      };

      const preferredModRoleId =
        c.moderatorRoleIds.find((id) => {
          const r = fetchedRoles.get(id);
          return Boolean(r && !r.managed);
        }) ??
        c.moderatorRoleIds[0] ??
        null;
      const qRoleId = c.quarantinedRoleId ?? c.quarantineRoleId;
      const roles: LaunchCheckRoleSnapshot[] = [
        checkRoleSnap('Verified', c.verifiedRoleId, true, true),
        checkRoleSnap('Quarantined', qRoleId, true, true),
        checkRoleSnap('Moderator', preferredModRoleId, false, true),
        checkRoleSnap('MAX (2200+)', c.maxRoleId, true, false),
        ...data.ranks.map((rk) =>
          checkRoleSnap(rk.name, rk.discordRoleId, true, false),
        ),
      ];

      const portalStatus = deps.getPortalStatus();
      const ogBannerExists = existsSync(
        path.resolve(process.cwd(), 'public', 'og-banner.jpg'),
      );

      const res = evaluateLaunchCheck({
        botHighestRolePosition,
        channels,
        roles,
        dbRanks: data.ranks,
        verifyMode: portalStatus.verifyMode,
        oauthConfigured: portalStatus.oauthConfigured,
        publicBaseUrl: portalStatus.publicBaseUrl,
        ogBannerExists,
        stuckMatchesCount: data.stuckMatchesCount,
        disputedMatchesCount: data.disputedMatchesCount,
        openTicketsCount: data.openTicketsCount,
      });

      await ctx.reply({
        embeds: [buildLaunchCheckEmbed(res)],
        ephemeral: true,
      });
    },
  };
}
