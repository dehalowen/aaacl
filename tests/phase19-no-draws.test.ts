import { describe, expect, it } from 'vitest';
import type { Match } from '@prisma/client';
import { CommandRegistry } from '../src/bot/commands/registry.js';
import { createPhase5Commands } from '../src/bot/commands/moderation/moderation.commands.js';
import { createMatchCommands } from '../src/bot/commands/matches/match.commands.js';
import { buildRoundTrackerButtons, MATCH_ROUND_DRAW_PREFIX } from '../src/modules/matches/match-embeds.js';
import { buildTicket1v1CloseButtons } from '../src/modules/tickets/ticket1v1close.discord.js';
import { assertValidThreeRoundScore, calculateAaclMatchElo, previewMatchStakes } from '../src/modules/elo/aacl-elo-calculator.js';
import { renderComparePage, renderRanksPage } from '../src/http/portal/portal.hub-pages.js';

describe('Phase 19: Complete Removal of Draws (1.5-1.5 / Draw)', () => {
  it('Round Tracker and /ticket1v1close emit ZERO Draw buttons', () => {
    const match = {
      id: 'm1',
      matchCode: '1234567890',
      guildId: 'g1',
      status: 'IN_PROGRESS',
      round1Result: null,
      round2Result: null,
      round3Result: null,
      pendingRoundNumber: null,
      pendingRoundClaim: null,
      pendingRoundClaimedBy: null,
    } as unknown as Match;

    const rtRows = buildRoundTrackerButtons({ match, playerALabel: 'Alpha', playerBLabel: 'Beta' });
    const rtIds = rtRows.flatMap((r) => r.toJSON().components.map((c) => (c as { custom_id: string }).custom_id));
    expect(rtIds.some((id) => id.startsWith(MATCH_ROUND_DRAW_PREFIX))).toBe(false);
    expect(rtIds).toHaveLength(2); // P1 win & P2 win only

    const t1cRows = buildTicket1v1CloseButtons({ matchCode: '1234567890', playerALabel: 'Alpha', playerBLabel: 'Beta' });
    const t1cJson = JSON.stringify(t1cRows.map((r) => r.toJSON()));
    expect(t1cJson).not.toContain('DRAW');
    expect(t1cJson).not.toContain('1.5 - 1.5');
    expect(t1cRows[0]!.toJSON().components).toHaveLength(3); // Player A, Player B, Void
  });

  it('deployed slash payloads for /1vs1-results and /match-resolve contain ZERO 1.5-1.5 / Draw choices', () => {
    const reg = new CommandRegistry();
    reg.registerMany([
      ...createMatchCommands({} as never),
      ...createPhase5Commands({ ticketService: {} as never, moderationService: {} as never }),
    ]);
    const payloads = reg.buildSlashCommandPayloads();
    const resultsCmd = payloads.find((p) => p.name === '1vs1-results');
    const resolveCmd = payloads.find((p) => p.name === 'match-resolve');
    expect(JSON.stringify(resultsCmd)).not.toContain('1.5-1.5');
    expect(JSON.stringify(resultsCmd)).not.toContain('Draw');
    expect(JSON.stringify(resolveCmd)).not.toContain('1.5-1.5');
  });

  it('ELO calculator rejects draw scores (1.5-1.5) cleanly while previewMatchStakes remains safe', () => {
    expect(() => assertValidThreeRoundScore(1.5, 1.5)).toThrow(/Draws are disabled in AAL/);
    expect(() =>
      calculateAaclMatchElo(
        { elo: 1000, rankedMatchesPlayed: 5 },
        { elo: 1000, rankedMatchesPlayed: 5 },
        1.5,
        1.5,
        0,
      ),
    ).toThrow(/Draws are disabled in AAL/);

    const stakes = previewMatchStakes(
      { elo: 1000, rankedMatchesPlayed: 5 },
      { elo: 1000, rankedMatchesPlayed: 5 },
      0,
    );
    expect(stakes.outcomes.win3_0.deltaA).toBe(10);
    expect(stakes.outcomes.win2_1.deltaA).toBe(7);
  });

  it('/compare and /ranks web portal calculators contain ZERO 1.5-1.5 Draw options', () => {
    const cmp = renderComparePage({
      season: 1,
      options: [],
      playerA: null,
      playerB: null,
      headToHead: { matches: 2, winsA: 1, winsB: 1, draws: 0 },
      stakesPreview: null,
    });
    expect(cmp.html).not.toContain('1.5 - 1.5 Draw');
    expect(cmp.html).not.toContain('1.5-1.5');

    const ranks = renderRanksPage({
      season: 1,
      totalVerified: 5,
      maxPlayerCount: 1,
      maxSharePercent: 20,
      tiers: [],
    });
    expect(ranks.html).not.toContain('1.5 - 1.5 Draw');
    expect(ranks.html).not.toContain('1.5-1.5');
  });
});
