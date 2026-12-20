import { describe, expect, it, vi } from 'vitest';
import type { Match } from '@prisma/client';
import { CommandRegistry } from '../src/bot/commands/registry.js';
import { createPhase6Commands } from '../src/bot/commands/admin/admin.commands.js';
import {
  buildMatchDossierEmbed,
  createMatchLookupCommand,
  type MatchDossierData,
} from '../src/bot/commands/matches/match-lookup.command.js';

function baseMatch(overrides: Partial<Match> = {}): Match {
  return {
    id: 'm_internal_1',
    matchCode: '8684459839',
    guildId: 'g1',
    seasonNumber: 1,
    status: 'COMPLETED',
    matchMode: 'F2P_VS_F2P',
    abilityCode: 'FIRE',
    abilityName: 'Fire Ability',
    opponentAbilityCode: 'ICE',
    opponentAbilityName: 'Ice Ability',
    creatorDiscordId: '1111',
    playerADiscordId: '1111',
    playerBDiscordId: '2222',
    playerAEloBefore: 1000,
    playerBEloBefore: 1000,
    playerAEloAfter: 1010,
    playerBEloAfter: 990,
    playerAEloDelta: 10,
    playerBEloDelta: -10,
    sameOpponentMultiplier: 1,
    priorMatches24h: 0,
    searchChannelId: null,
    searchMessageId: null,
    threadId: '9999',
    resultMessageId: null,
    roundTrackerMessageId: null,
    matchmakingNote: null,
    round1Result: 'A',
    round2Result: 'A',
    round3Result: 'A',
    pendingRoundNumber: null,
    pendingRoundClaim: null,
    pendingRoundClaimedBy: null,
    submittedByDiscordId: '1111',
    confirmedByDiscordId: '2222',
    pointsA: 3,
    pointsB: 0,
    winnerDiscordId: '1111',
    resultSource: 'PLAYER_CONFIRMED',
    requiresVideoAudit: true,
    playerAVideoUrl: 'https://medal.tv/clips/abc123',
    playerBVideoUrl: null,
    clipArchiveMessageId: null,
    clipReviewStatus: 'VERIFIED',
    clipVerifiedByDiscordId: '5555',
    playerADisconnectRedos: 0,
    playerBDisconnectRedos: 0,
    cancelRequestedByA: false,
    cancelRequestedByB: false,
    confirmDeadlineAt: null,
    confirmTimerPaused: false,
    startedAt: new Date('2026-12-20T18:00:00Z'),
    submittedAt: new Date('2026-12-20T18:10:00Z'),
    completedAt: new Date('2026-12-20T18:12:00Z'),
    createdAt: new Date('2026-12-20T18:00:00Z'),
    updatedAt: new Date('2026-12-20T18:12:00Z'),
    ...overrides,
  };
}

describe('Phase 16: /guild-config channels JSON Payload & /match Full Dossier Lookup', () => {
  it('serializes all 14 /guild-config channels options (including ticket_logs, duel, clips, rules) into Discord JSON payload', () => {
    const registry = new CommandRegistry();
    registry.registerMany(createPhase6Commands({} as never));
    const payloads = registry.buildSlashCommandPayloads();
    const guildCfg = payloads.find((p) => p.name === 'guild-config');
    expect(guildCfg).toBeDefined();

    const channelsSub = (guildCfg?.options ?? []).find(
      (o) => o.name === 'channels',
    ) as { options?: Array<{ name: string }> } | undefined;
    expect(channelsSub).toBeDefined();
    const names = (channelsSub?.options ?? []).map((o) => o.name);
    expect(names).toHaveLength(14);
    expect(names).toContain('ticket_logs');
    expect(names).toContain('duel');
    expect(names).toContain('clips');
    expect(names).toContain('rules');
  });

  it('renders complete /match dossier for completed ranked 1v1 with rounds, abilities, ELO delta & clip', () => {
    const dossier: MatchDossierData = {
      match: baseMatch(),
      playerARobloxUsername: 'AlphaPro',
      playerBRobloxUsername: 'BetaChamp',
      eloBeforeA: 1000,
      eloAfterA: 1010,
      deltaA: 10,
      eloBeforeB: 1000,
      eloAfterB: 990,
      deltaB: -10,
      resolvingModDiscordId: null,
      resolutionReason: null,
      disputeTicketThreadId: null,
      isKingslayer: true,
    };
    const { embed, components } = buildMatchDossierEmbed(dossier);
    const json = JSON.stringify(embed.toJSON());
    expect(json).toContain('AAL Match #8684459839');
    expect(json).toContain('COMPLETED');
    expect(json).toContain('@AlphaPro');
    expect(json).toContain('@BetaChamp');
    expect(json).toContain('1000 → 1010 (+10)');
    expect(json).toContain('1000 → 990 (-10)');
    expect(json).toContain('Standard Ranked 1v1 (Clip Verified)');
    expect(json).toContain('R1:');
    expect(json).toContain('https://medal.tv/clips/abc123');
    expect(json).toContain('Kingslayer');
    expect(components.length).toBe(1);
  });

  it('renders moderator-resolved and voided/cancelled matches cleanly', () => {
    const modResolved = buildMatchDossierEmbed({
      match: baseMatch({
        status: 'COMPLETED',
        resultSource: 'REFEREE_RESOLVED',
      }),
      playerARobloxUsername: 'Alpha',
      playerBRobloxUsername: 'Beta',
      eloBeforeA: 1000,
      eloAfterA: 1007,
      deltaA: 7,
      eloBeforeB: 1000,
      eloAfterB: 993,
      deltaB: -7,
      resolvingModDiscordId: '7777',
      resolutionReason: 'Opponent disconnected after R2',
      disputeTicketThreadId: '8888',
    });
    const modJson = JSON.stringify(modResolved.embed.toJSON());
    expect(modJson).toContain('Moderator Decision');
    expect(modJson).toContain('<@7777>');
    expect(modJson).toContain('Opponent disconnected after R2');
    expect(modJson).toContain('<#8888>');

    const voided = buildMatchDossierEmbed({
      match: baseMatch({ status: 'CANCELLED', winnerDiscordId: null, pointsA: null, pointsB: null }),
      playerARobloxUsername: 'Alpha',
      playerBRobloxUsername: 'Beta',
      eloBeforeA: 1000,
      eloAfterA: 1000,
      deltaA: 0,
      eloBeforeB: 1000,
      eloAfterB: 1000,
      deltaB: 0,
      resolvingModDiscordId: null,
      resolutionReason: null,
      disputeTicketThreadId: null,
    });
    const voidJson = JSON.stringify(voided.embed.toJSON());
    expect(voidJson).toContain('VOID / CANCELLED');
    expect(voidJson).toContain('0 ELO');
    expect(voidJson).toContain('Mutual Cancel');
  });

  it('returns clean ephemeral not-found for missing match and exposes autocomplete choices', async () => {
    const loadMatchDossier = vi.fn().mockResolvedValue(null);
    const autocompleteMatches = vi.fn().mockResolvedValue([
      { name: '8684459839 • 1111 vs 2222 • 3-0 (COMPLETED)', value: '8684459839' },
    ]);
    const cmd = createMatchLookupCommand({ loadMatchDossier, autocompleteMatches });

    const reply = vi.fn();
    await cmd.execute!({
      source: 'slash',
      guildId: 'g1',
      channelId: 'c1',
      actorDiscordId: '1111',
      actorRoleIds: [],
      actorLevel: 'PLAYER',
      commandName: 'match',
      args: { match_id: '#0000000000', private: false },
      rawPrefixArgs: [],
      reply,
    });
    expect(loadMatchDossier).toHaveBeenCalledWith('g1', '0000000000');
    expect(reply).toHaveBeenCalledWith({
      content: '❌ Match not found in this server.',
      ephemeral: true,
    });

    const choices = await cmd.autocomplete!({
      guildId: 'g1',
      actorDiscordId: '1111',
      commandName: 'match',
      focusedOptionName: 'match_id',
      focusedValue: '868',
    });
    expect(choices[0]?.value).toBe('8684459839');
  });
});
