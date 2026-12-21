import { describe, expect, it } from 'vitest';
import pino from 'pino';
import {
  STARTING_ELO,
  calculateAaclMatchElo,
} from '../../src/modules/elo/aacl-elo-calculator.js';
import {
  RankSyncService,
  formatRankLabelForElo,
  getDefaultRankDefinitions,
  getMaxLevel,
  getNextRankProgress,
  resolveRankForElo,
} from '../../src/modules/elo/rank-sync.service.js';
import { formatPromotionTension } from '../../src/modules/elo/hype.utils.js';
import { renderRanksPage } from '../../src/http/portal/portal.hub-pages.js';

const silentLogger = pino({ enabled: false });

describe('Phase 13: Rebalanced ELO Gain Curve (3-0 = +10), New r1..r10 Thresholds & Uncapped MAX Lv.N Prestige Tier', () => {
  it('1. halves equal-ELO gains so 3-0 is +10/-10, 2-1 is +7/-7, 1.5-1.5 is 0/0, and 1000->2050 takes 105 net wins', () => {
    const pA = { elo: 1000, rankedMatchesPlayed: 0 };
    const pB = { elo: 1000, rankedMatchesPlayed: 0 };

    const win30 = calculateAaclMatchElo(pA, pB, 3, 0);
    expect(win30.deltaA).toBe(10);
    expect(win30.deltaB).toBe(-10);

    const win21 = calculateAaclMatchElo(pA, pB, 2, 1);
    expect(win21.deltaA).toBe(7);
    expect(win21.deltaB).toBe(-7);

    expect(() => calculateAaclMatchElo(pA, pB, 1.5, 1.5)).toThrow(/Draws are disabled/);

    // Same scale holds after placement threshold too
    const std30 = calculateAaclMatchElo(
      { elo: 1500, rankedMatchesPlayed: 50 },
      { elo: 1500, rankedMatchesPlayed: 50 },
      3,
      0,
    );
    expect(std30.deltaA).toBe(10);
    expect(std30.deltaB).toBe(-10);

    // Reaching r10 (2050) from starting ELO (1000) via equal-ELO 3-0 wins takes exactly 105 wins (>= 100)
    let elo = STARTING_ELO;
    let wins = 0;
    while (elo < 2050) {
      const r = calculateAaclMatchElo(
        { elo, rankedMatchesPlayed: wins },
        { elo, rankedMatchesPlayed: wins },
        3,
        0,
      );
      elo = r.eloAfterA;
      wins += 1;
    }
    expect(wins).toBe(105);
    expect(elo).toBe(2050);

    // Upset yields > +10, favored win yields < +10
    const upset = calculateAaclMatchElo(
      { elo: 1200, rankedMatchesPlayed: 20 },
      { elo: 1600, rankedMatchesPlayed: 20 },
      3,
      0,
    );
    expect(upset.deltaA).toBeGreaterThan(10);
    expect(upset.deltaB).toBeLessThan(-10);
  });

  it('2. resolves exact r1..r10 boundaries and uncapped MAX Lv.N prestige levels', () => {
    const ranks = getDefaultRankDefinitions();
    expect(resolveRankForElo(1000, ranks).name).toBe('r1');
    expect(resolveRankForElo(1099, ranks).name).toBe('r1');
    expect(resolveRankForElo(1100, ranks).name).toBe('r2');
    expect(resolveRankForElo(1200, ranks).name).toBe('r3');
    expect(resolveRankForElo(1300, ranks).name).toBe('r4');
    expect(resolveRankForElo(1400, ranks).name).toBe('r5');
    expect(resolveRankForElo(1500, ranks).name).toBe('r6');
    expect(resolveRankForElo(1620, ranks).name).toBe('r7');
    expect(resolveRankForElo(1740, ranks).name).toBe('r8');
    expect(resolveRankForElo(1890, ranks).name).toBe('r9');
    expect(resolveRankForElo(2049, ranks).name).toBe('r9');
    expect(resolveRankForElo(2050, ranks).name).toBe('r10');
    expect(resolveRankForElo(2199, ranks).name).toBe('r10');

    expect(getMaxLevel(2199)).toBeNull();
    expect(getMaxLevel(2200)).toBe(1);
    expect(getMaxLevel(2299)).toBe(1);
    expect(getMaxLevel(2300)).toBe(2);
    expect(getMaxLevel(2550)).toBe(4);
    expect(formatRankLabelForElo(2200)).toBe('MAX Lv.1');
    expect(formatRankLabelForElo(2300)).toBe('MAX Lv.2');
    expect(formatRankLabelForElo(2550)).toBe('MAX Lv.4');
  });

  it('3. advances Next-Rank progress bar seamlessly from r1 (starting at 0%) through r10 -> MAX Lv.1 -> MAX Lv.2', () => {
    const ranks = getDefaultRankDefinitions();

    const p950 = getNextRankProgress(950, ranks);
    expect(p950.currentRank.name).toBe('r1');
    expect(p950.nextRank?.name).toBe('r2');
    expect(p950.progressPercent).toBe(0);
    expect(p950.eloToNextRank).toBe(150);

    const p1000 = getNextRankProgress(1000, ranks);
    expect(p1000.currentRank.name).toBe('r1');
    expect(p1000.nextRank?.name).toBe('r2');
    expect(p1000.progressPercent).toBe(0);
    expect(p1000.eloToNextRank).toBe(100);

    const p1010 = getNextRankProgress(1010, ranks);
    expect(p1010.currentRank.name).toBe('r1');
    expect(p1010.nextRank?.name).toBe('r2');
    expect(p1010.progressPercent).toBe(10);
    expect(p1010.eloToNextRank).toBe(90);

    const p1100 = getNextRankProgress(1100, ranks);
    expect(p1100.currentRank.name).toBe('r2');
    expect(p1100.nextRank?.name).toBe('r3');
    expect(p1100.progressPercent).toBe(0);
    expect(p1100.eloToNextRank).toBe(100);

    const p1101 = getNextRankProgress(1101, ranks);
    expect(p1101.currentRank.name).toBe('r2');
    expect(p1101.nextRank?.name).toBe('r3');
    expect(p1101.progressPercent).toBe(1);
    expect(p1101.eloToNextRank).toBe(99);

    const p1150 = getNextRankProgress(1150, ranks);
    expect(p1150.currentRank.name).toBe('r2');
    expect(p1150.nextRank?.name).toBe('r3');
    expect(p1150.progressPercent).toBe(50);
    expect(p1150.eloToNextRank).toBe(50);

    const p1560 = getNextRankProgress(1560, ranks);
    expect(p1560.currentRank.name).toBe('r6');
    expect(p1560.nextRank?.name).toBe('r7');
    expect(p1560.progressPercent).toBe(50);
    expect(p1560.eloToNextRank).toBe(60);

    const p2050 = getNextRankProgress(2050, ranks);
    expect(p2050.currentRank.name).toBe('r10');
    expect(p2050.nextRank?.name).toBe('MAX Lv.1');
    expect(p2050.progressPercent).toBe(0);
    expect(p2050.eloToNextRank).toBe(150);

    const pR10 = getNextRankProgress(2150, ranks);
    expect(pR10.currentRank.name).toBe('r10');
    expect(pR10.nextRank?.name).toBe('MAX Lv.1');
    expect(pR10.eloToNextRank).toBe(50);
    expect(
      formatPromotionTension({
        nextRank: pR10.nextRank,
        eloToNextRank: pR10.eloToNextRank ?? 0,
      }),
    ).toContain('MAX Lv.1');

    const p2200 = getNextRankProgress(2200, ranks);
    expect(p2200.currentRank.name).toBe('MAX Lv.1');
    expect(p2200.nextRank?.name).toBe('MAX Lv.2');
    expect(p2200.progressPercent).toBe(0);
    expect(p2200.eloToNextRank).toBe(100);

    const p2201 = getNextRankProgress(2201, ranks);
    expect(p2201.currentRank.name).toBe('MAX Lv.1');
    expect(p2201.nextRank?.name).toBe('MAX Lv.2');
    expect(p2201.progressPercent).toBe(1);
    expect(p2201.eloToNextRank).toBe(99);

    const pMax1 = getNextRankProgress(2240, ranks);
    expect(pMax1.currentRank.name).toBe('MAX Lv.1');
    expect(pMax1.nextRank?.name).toBe('MAX Lv.2');
    expect(pMax1.eloToNextRank).toBe(60);
    expect(pMax1.progressPercent).toBe(40);

    const pMax3 = getNextRankProgress(2495, ranks);
    expect(pMax3.currentRank.name).toBe('MAX Lv.3');
    expect(pMax3.nextRank?.name).toBe('MAX Lv.4');
    expect(pMax3.eloToNextRank).toBe(5);
    expect(
      formatPromotionTension({
        nextRank: pMax3.nextRank,
        eloToNextRank: pMax3.eloToNextRank ?? 0,
      }),
    ).toContain('1 win away');
  });

  it('4. assigns maxRoleId at 2200+ ELO, removes r1..r10, and falls back to r10 if maxRoleId is unset', async () => {
    const ranks = getDefaultRankDefinitions().map((r) => ({
      ...r,
      discordRoleId: `role_r${r.rankNumber}`,
    }));
    const memberRoles = new Set<string>(['role_verified', 'role_r10']);
    const sync = new RankSyncService(
      {
        getMemberRoleIds: async () => Array.from(memberRoles),
        addRole: async (_g, _d, roleId) => {
          memberRoles.add(roleId);
        },
        removeRole: async (_g, _d, roleId) => {
          memberRoles.delete(roleId);
        },
      },
      silentLogger,
    );

    // Promote to 2200 WITH maxRoleId
    const res1 = await sync.syncPlayerRankRole({
      guildId: 'g1',
      discordId: 'u1',
      previousElo: 2190,
      newElo: 2200,
      ranks,
      maxRoleId: 'role_max',
    });
    expect(res1.direction).toBe('PROMOTED');
    expect(memberRoles.has('role_max')).toBe(true);
    expect(memberRoles.has('role_r10')).toBe(false);
    expect(memberRoles.has('role_verified')).toBe(true);

    // Demote back to 2190 -> remove maxRoleId, restore r10
    const res2 = await sync.syncPlayerRankRole({
      guildId: 'g1',
      discordId: 'u1',
      previousElo: 2200,
      newElo: 2190,
      ranks,
      maxRoleId: 'role_max',
    });
    expect(res2.direction).toBe('DEMOTED');
    expect(memberRoles.has('role_max')).toBe(false);
    expect(memberRoles.has('role_r10')).toBe(true);

    // Promote to 2250 WITHOUT maxRoleId -> falls back gracefully to r10
    await sync.syncPlayerRankRole({
      guildId: 'g1',
      discordId: 'u1',
      previousElo: 2190,
      newElo: 2250,
      ranks,
      maxRoleId: null,
    });
    expect(memberRoles.has('role_r10')).toBe(true);
  });

  it('5. renders MAX Lv.1+ apex tier and K=20 simulator on GET /ranks', () => {
    const page = renderRanksPage({
      season: 1,
      totalVerified: 10,
      tiers: getDefaultRankDefinitions().map((r) => ({
        rankNumber: r.rankNumber,
        code: r.code,
        name: r.name,
        minElo: r.minElo,
        maxElo: r.maxElo,
        playerCount: r.rankNumber === 1 ? 10 : 0,
        sharePercent: r.rankNumber === 1 ? 100 : 0,
        colorHex: r.colorHex,
      })),
    });
    expect(page.html).toContain('MAX Lv.1+');
    expect(page.html).toContain('2200+ ELO');
    expect(page.html).toContain('value="20"');
    expect(page.html).toContain('t-max');
  });
});
