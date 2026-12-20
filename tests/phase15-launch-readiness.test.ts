import { describe, expect, it } from 'vitest';
import {
  buildLaunchCheckEmbed,
  evaluateLaunchCheck,
  type LaunchCheckSnapshot,
} from '../src/bot/commands/builtins/launch-check.command.js';
import { createPhase6Commands } from '../src/bot/commands/admin/admin.commands.js';
import { AACL_CHANNEL_SPECS } from '../src/modules/admin/admin.service.js';
import { DEFAULT_AACL_RANKS } from '../src/modules/guild/guild-config.service.js';

function makeHealthySnapshot(): LaunchCheckSnapshot {
  return {
    botHighestRolePosition: 20,
    channels: [
      'search',
      'results',
      'clips',
      'streaks',
      'tickets',
      'ticket_logs',
      'alerts',
      'audit_log',
      'security_alerts',
      'honeypot',
      'welcome',
      'verification',
    ].map((key, idx) => ({
      key,
      label: key,
      channelId: `10000000000000000${idx}`,
      exists: true,
      missingPermissions: [],
    })),
    roles: [
      { label: 'Verified', roleId: '200000000000000001', exists: true, position: 5, mustBeBelowBot: true, required: true },
      { label: 'Quarantined', roleId: '200000000000000002', exists: true, position: 4, mustBeBelowBot: true, required: true },
      { label: 'Moderator', roleId: '200000000000000003', exists: true, position: 15, mustBeBelowBot: false, required: true },
      { label: 'MAX (2200+)', roleId: '200000000000000004', exists: true, position: 12, mustBeBelowBot: true, required: false },
    ],
    dbRanks: DEFAULT_AACL_RANKS.map((r, i) => ({
      rankNumber: r.rankNumber,
      name: r.name,
      minElo: r.minElo,
      maxElo: r.maxElo,
      discordRoleId: `30000000000000000${i}`,
    })),
    verifyMode: 'oauth',
    oauthConfigured: true,
    publicBaseUrl: 'https://aacl-bot.onrender.com',
    ogBannerExists: true,
    stuckMatchesCount: 0,
    disputedMatchesCount: 0,
    openTicketsCount: 0,
  };
}

describe('Phase 15: Pre-Launch Readiness & Config Completeness', () => {
  it('/guild-config channels exposes ticket_logs, clips, rules (no duel, <=25 options) and roles exposes max_role & quarantine', () => {
    const cmds = createPhase6Commands({} as never);
    const guildCfg = cmds.find((c) => c.name === 'guild-config')!;
    expect(guildCfg).toBeDefined();

    const channelsSub = guildCfg.subcommands?.find((s) => s.name === 'channels')!;
    const channelOptNames = (channelsSub.options ?? []).map((o) => o.name);
    expect(channelOptNames.length).toBeLessThanOrEqual(25);
    expect(channelOptNames).toContain('ticket_logs');
    expect(channelOptNames).not.toContain('duel');
    expect(channelOptNames).toContain('clips');
    expect(channelOptNames).toContain('rules');

    const rolesSub = guildCfg.subcommands?.find((s) => s.name === 'roles')!;
    const roleOptNames = (rolesSub.options ?? []).map((o) => o.name);
    expect(roleOptNames).toContain('verified');
    expect(roleOptNames).toContain('max_role');
    expect(roleOptNames).toContain('locked');
    expect(roleOptNames).toContain('quarantine');
    expect(roleOptNames).toContain('mod');

    const blueprintKeys = AACL_CHANNEL_SPECS.map((b) => b.key);
    expect(blueprintKeys).toContain('clipsChannelId');
    expect(blueprintKeys).toContain('ticketLogsChannelId');
    expect(blueprintKeys).not.toContain('duelChannelId');
  });

  it('/launch-check returns READY FOR LAUNCH when all channels, permissions, role hierarchy, DB ranks, OAuth & og-banner pass', () => {
    const res = evaluateLaunchCheck(makeHealthySnapshot());
    expect(res.ready).toBe(true);
    expect(res.failCount).toBe(0);
    const embedJson = buildLaunchCheckEmbed(res).toJSON();
    expect(embedJson.description).toContain('READY FOR LAUNCH');
  });

  it('/launch-check detects missing #ticket-logs and role positioned above the bot (50013 risk)', () => {
    const snap = makeHealthySnapshot();
    const ticketLogs = snap.channels.find((c) => c.key === 'ticket_logs')!;
    ticketLogs.channelId = null;
    ticketLogs.exists = false;

    const verifiedRole = snap.roles.find((r) => r.label === 'Verified')!;
    verifiedRole.position = 25; // above bot position 20

    const res = evaluateLaunchCheck(snap);
    expect(res.ready).toBe(false);
    expect(res.failCount).toBe(2);

    const embedJson = buildLaunchCheckEmbed(res).toJSON();
    expect(embedJson.description).toContain('NOT READY');
    const serialized = JSON.stringify(embedJson);
    expect(serialized).toContain('ticket_logs');
    expect(serialized).toContain('50013 risk');
  });

  it('/launch-check warns when Moderator role is bot-managed (role.managed === true)', () => {
    const snap = makeHealthySnapshot();
    const modRole = snap.roles.find((r) => r.label === 'Moderator')!;
    modRole.managed = true;
    const res = evaluateLaunchCheck(snap);
    expect(res.ready).toBe(true);
    expect(res.warnCount).toBe(1);
    const modItem = res.roles.find((i) => i.label === 'Moderator')!;
    expect(modItem.severity).toBe('WARN');
    expect(modItem.detail).toContain('bot-managed role');
  });

  it('/launch-check flags legacy DB ELO thresholds', () => {
    const snap = makeHealthySnapshot();
    snap.dbRanks[0]!.maxElo = 999; // stale legacy value
    const res = evaluateLaunchCheck(snap);
    expect(res.ready).toBe(false);
    expect(res.ranks.some((i) => i.severity === 'FAIL')).toBe(true);
  });
});
