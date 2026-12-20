import {
  EmbedBuilder,
  type Client,
  type TextBasedChannel,
} from 'discord.js';
import type {
  IntegrityFlag,
  IntegrityFlagStatus,
  Match,
  PairLock,
} from '@prisma/client';
import type { Logger } from 'pino';
import { ConflictError } from '../../shared/errors.js';
import type { RankTierDefinition } from '../elo/rank-sync.service.js';
import type { IntegrityStore } from './integrity.store.js';

export interface IntegrityGuildPolicy {
  guildId: string;
  staffAlertsChannelId: string | null;
  minMatchDurationSeconds: number;
  pairFarmingDailyThreshold: number;
  pairFarmingConsecutiveDays: number;
  pairFarmingWindowDays: number;
  pairFarmingWindowMinDays: number;
  pairLockDurationDays: number;
  smallPoolActiveThreshold: number;
  activePlayerWindowDays: number;
  autoApplyPairLock: boolean;
}

export interface StaffAlertPublisher {
  sendAlertEmbed(
    guildId: string,
    channelId: string | null,
    embed: EmbedBuilder,
  ): Promise<void>;
}

export interface PairFarmingEvaluationResult {
  triggered: boolean;
  exemptedSmallPool: boolean;
  activePoolCount: number;
  pairLockCreated: PairLock | null;
  flagCreated: IntegrityFlag | null;
}

export interface CompletedMatchIntegrityReport {
  pairFarming: PairFarmingEvaluationResult;
  oneSidedBoostFlag: IntegrityFlag | null;
}

export function formatUtcDateKey(date: Date): string {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  const d = String(date.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function countMaxConsecutiveDates(sortedUtcDates: readonly string[]): number {
  if (sortedUtcDates.length === 0) return 0;
  const uniqueDays = Array.from(new Set(sortedUtcDates)).sort();
  let maxRun = 1;
  let currentRun = 1;

  for (let i = 1; i < uniqueDays.length; i += 1) {
    const prevMs = Date.parse(`${uniqueDays[i - 1]!}T00:00:00Z`);
    const curMs = Date.parse(`${uniqueDays[i]!}T00:00:00Z`);
    if (curMs - prevMs === 86_400_000) {
      currentRun += 1;
      if (currentRun > maxRun) maxRun = currentRun;
    } else {
      currentRun = 1;
    }
  }

  return maxRun;
}

export class IntegrityService {
  constructor(
    private readonly store: IntegrityStore,
    private readonly loadPolicy: (guildId: string) => Promise<IntegrityGuildPolicy>,
    private readonly publisher: StaffAlertPublisher,
    private readonly logger: Logger,
  ) {}

  private async dispatchStaffAlert(
    guildId: string,
    channelId: string | null,
    flag: IntegrityFlag,
  ): Promise<void> {
    if (!channelId) return;
    const color =
      flag.severity === 'CRITICAL' || flag.severity === 'HIGH'
        ? 0xe74c3c
        : flag.severity === 'WARNING'
          ? 0xf39c12
          : 0x3498db;

    const embed = new EmbedBuilder()
      .setTitle(`staff alert: ${flag.flagType}`)
      .setColor(color)
      .setDescription(flag.summary)
      .addFields(
        { name: 'Alert ID', value: `\`${flag.id}\``, inline: true },
        { name: 'Severity', value: flag.severity, inline: true },
        {
          name: 'Players',
          value: flag.secondaryDiscordId
            ? `<@${flag.primaryDiscordId}> & <@${flag.secondaryDiscordId}>`
            : `<@${flag.primaryDiscordId}>`,
          inline: true,
        },
      )
      .setTimestamp(flag.createdAt);

    await this.publisher
      .sendAlertEmbed(guildId, channelId, embed)
      .catch((err) => {
        this.logger.warn(
          { err, guildId, flagId: flag.id },
          'Failed to dispatch integrity alert to #staff-alerts',
        );
      });
  }

  async assertUniqueVideoProof(params: {
    guildId: string;
    matchId: string;
    matchCode: string;
    submitterDiscordId: string;
    normalizedUrl: string;
    rawUrl: string;
  }): Promise<void> {
    const duplicate = await this.store.findDuplicateVideoProof(
      params.guildId,
      params.normalizedUrl,
    );
    if (!duplicate) return;

    const policy = await this.loadPolicy(params.guildId);
    const sameMatch = duplicate.matchId === params.matchId;

    const flag = await this.store.createFlag({
      guildId: params.guildId,
      matchId: params.matchId,
      flagType: 'DUPLICATE_VIDEO_PROOF',
      severity: 'HIGH',
      primaryDiscordId: params.submitterDiscordId,
      secondaryDiscordId:
        duplicate.submittedByDiscordId !== params.submitterDiscordId
          ? duplicate.submittedByDiscordId
          : null,
      summary: sameMatch
        ? `duplicate clip submitted in match \`${params.matchCode}\` by <@${params.submitterDiscordId}> (same link as <@${duplicate.submittedByDiscordId}>)`
        : `reused clip submitted in match \`${params.matchCode}\` by <@${params.submitterDiscordId}> (already used in match \`${duplicate.matchId}\`)`,
      metadata: {
        normalizedUrl: params.normalizedUrl,
        rawUrl: params.rawUrl,
        originalMatchId: duplicate.matchId,
        originalSubmitter: duplicate.submittedByDiscordId,
        sameMatch,
      },
    });

    await this.dispatchStaffAlert(
      params.guildId,
      policy.staffAlertsChannelId,
      flag,
    );

    throw new ConflictError(
      sameMatch
        ? 'cant submit the same clip twice, upload ur own pov'
        : 'this clip was already used in another match, upload the new recording',
      'DUPLICATE_VIDEO_PROOF',
    );
  }

  async checkSpeedAnomaly(params: {
    guildId: string;
    match: Match;
    submitterDiscordId: string;
    now: Date;
  }): Promise<{ isTooFast: boolean; durationSeconds: number | null; flag: IntegrityFlag | null }> {
    const policy = await this.loadPolicy(params.guildId);
    if (!params.match.startedAt) {
      return { isTooFast: false, durationSeconds: null, flag: null };
    }

    const durationSeconds = Math.max(
      0,
      Math.floor(
        (params.now.getTime() - params.match.startedAt.getTime()) / 1000,
      ),
    );

    if (durationSeconds >= policy.minMatchDurationSeconds) {
      return { isTooFast: false, durationSeconds, flag: null };
    }

    const flag = await this.store.createFlag({
      guildId: params.guildId,
      matchId: params.match.id,
      flagType: 'TOO_FAST_MATCH',
      severity: 'HIGH',
      primaryDiscordId: params.match.playerADiscordId,
      secondaryDiscordId: params.match.playerBDiscordId,
      summary: `match \`${params.match.matchCode}\` submitted after only **${durationSeconds}s** (min ${policy.minMatchDurationSeconds}s). frozen as UNDER_REVIEW, check clips`,
      metadata: {
        matchCode: params.match.matchCode,
        durationSeconds,
        minMatchDurationSeconds: policy.minMatchDurationSeconds,
        submittedBy: params.submitterDiscordId,
      },
    });

    await this.dispatchStaffAlert(
      params.guildId,
      policy.staffAlertsChannelId,
      flag,
    );

    return { isTooFast: true, durationSeconds, flag };
  }

  async evaluateCompletedMatch(params: {
    guildId: string;
    match: Match;
    playerARank: RankTierDefinition;
    playerBRank: RankTierDefinition;
    allRanks: readonly RankTierDefinition[];
    now?: Date;
  }): Promise<CompletedMatchIntegrityReport> {
    const now = params.now ?? new Date();
    const { guildId, match, playerARank, playerBRank, allRanks } = params;
    if (!match.playerBDiscordId) {
      return {
        pairFarming: {
          triggered: false,
          exemptedSmallPool: false,
          activePoolCount: 0,
          pairLockCreated: null,
          flagCreated: null,
        },
        oneSidedBoostFlag: null,
      };
    }

    const policy = await this.loadPolicy(guildId);
    const utcDate = formatUtcDateKey(now);

    // 1. Update daily PairMatchHistory bucket
    await this.store.upsertDailyPairHistory({
      guildId,
      playerADiscordId: match.playerADiscordId,
      playerBDiscordId: match.playerBDiscordId,
      utcDate,
      winnerDiscordId: match.winnerDiscordId,
      now,
    });

    // 2. Evaluate repeated daily pair-farming over rolling 7-day window
    const windowStart = new Date(
      now.getTime() - (policy.pairFarmingWindowDays - 1) * 86_400_000,
    );
    const history = await this.store.listPairHistorySince(
      guildId,
      match.playerADiscordId,
      match.playerBDiscordId,
      formatUtcDateKey(windowStart),
    );

    const heavyDays = history
      .filter((h) => h.matchCount >= policy.pairFarmingDailyThreshold)
      .map((h) => h.utcDate);
    const consecutiveHeavyDays = countMaxConsecutiveDates(heavyDays);
    const distinctHeavyDays = heavyDays.length;

    const farmingPatternDetected =
      consecutiveHeavyDays >= policy.pairFarmingConsecutiveDays ||
      distinctHeavyDays >= policy.pairFarmingWindowMinDays;

    let pairFarmingResult: PairFarmingEvaluationResult = {
      triggered: false,
      exemptedSmallPool: false,
      activePoolCount: 0,
      pairLockCreated: null,
      flagCreated: null,
    };

    if (farmingPatternDetected) {
      // CRITICAL: Check Rank Pool Population FIRST (within ±1 rank of higher player's rank)
      const higherRankNumber = Math.max(
        playerARank.rankNumber,
        playerBRank.rankNumber,
      );
      const bracketRankCodes = allRanks
        .filter((r) => Math.abs(r.rankNumber - higherRankNumber) <= 1)
        .map((r) => r.code);

      const activeSince = new Date(
        now.getTime() - policy.activePlayerWindowDays * 86_400_000,
      );
      const activePoolCount = await this.store.countActivePlayersInRankRange(
        guildId,
        bracketRankCodes,
        activeSince,
      );

      if (activePoolCount < policy.smallPoolActiveThreshold) {
        // Small top-rank pool exemption -> DO NOT auto-lock, log informational notice
        const exemptionFlag = await this.store.createFlag({
          guildId,
          matchId: match.id,
          flagType: 'LOW_POPULATION_POOL_EXEMPTION',
          severity: 'INFO',
          primaryDiscordId: match.playerADiscordId,
          secondaryDiscordId: match.playerBDiscordId,
          summary: `pair <@${match.playerADiscordId}> & <@${match.playerBDiscordId}> played heavy daily games (${distinctHeavyDays}d in ${policy.pairFarmingWindowDays}d), skipped auto pair lock because only **${activePoolCount}** active players exist near Rank ${higherRankNumber} (threshold ${policy.smallPoolActiveThreshold})`,
          metadata: {
            higherRankNumber,
            activePoolCount,
            smallPoolActiveThreshold: policy.smallPoolActiveThreshold,
            consecutiveHeavyDays,
            distinctHeavyDays,
          },
        });
        await this.dispatchStaffAlert(
          guildId,
          policy.staffAlertsChannelId,
          exemptionFlag,
        );

        pairFarmingResult = {
          triggered: true,
          exemptedSmallPool: true,
          activePoolCount,
          pairLockCreated: null,
          flagCreated: exemptionFlag,
        };
      } else {
        // Populated rank bracket -> Flag CONSTANT_DAILY_PAIR_FARMING + auto-apply 7-day PairLock
        const existingLock = await this.store.findActivePairLock(
          guildId,
          match.playerADiscordId,
          match.playerBDiscordId,
          now,
        );

        let pairLockCreated: PairLock | null = null;
        if (policy.autoApplyPairLock && !existingLock) {
          const expiresAt = new Date(
            now.getTime() + policy.pairLockDurationDays * 86_400_000,
          );
          pairLockCreated = await this.store.createAutoPairLock({
            guildId,
            playerADiscordId: match.playerADiscordId,
            playerBDiscordId: match.playerBDiscordId,
            reason: `auto ${policy.pairLockDurationDays}d pair lock (repeated daily farming: ${consecutiveHeavyDays} consecutive / ${distinctHeavyDays} days in ${policy.pairFarmingWindowDays}d)`,
            expiresAt,
          });
        }

        const farmingFlag = await this.store.createFlag({
          guildId,
          matchId: match.id,
          flagType: 'CONSTANT_DAILY_PAIR_FARMING',
          severity: 'HIGH',
          primaryDiscordId: match.playerADiscordId,
          secondaryDiscordId: match.playerBDiscordId,
          summary: `repeated pair farming detected between <@${match.playerADiscordId}> & <@${match.playerBDiscordId}> (${consecutiveHeavyDays} consecutive days / ${distinctHeavyDays} heavy days in ${policy.pairFarmingWindowDays}d; active rank pool: ${activePoolCount}). ${pairLockCreated ? `auto ${policy.pairLockDurationDays}d pair lock applied` : 'mod review needed'}`,
          metadata: {
            higherRankNumber,
            activePoolCount,
            consecutiveHeavyDays,
            distinctHeavyDays,
            pairLockId: pairLockCreated?.id ?? existingLock?.id ?? null,
          },
        });

        await this.dispatchStaffAlert(
          guildId,
          policy.staffAlertsChannelId,
          farmingFlag,
        );

        pairFarmingResult = {
          triggered: true,
          exemptedSmallPool: false,
          activePoolCount,
          pairLockCreated,
          flagCreated: farmingFlag,
        };
      }
    }

    // 3. One-Sided Win-Trading Detector (5+ consecutive wins vs same opponent + >=65% loss rate vs others)
    let oneSidedBoostFlag: IntegrityFlag | null = null;
    if (match.winnerDiscordId) {
      const winnerId = match.winnerDiscordId;
      const loserId =
        winnerId === match.playerADiscordId
          ? match.playerBDiscordId
          : match.playerADiscordId;

      const recentPairMatches = await this.store.listRecentCompletedMatchesBetween(
        guildId,
        winnerId,
        loserId,
        5,
      );

      if (
        recentPairMatches.length >= 5 &&
        recentPairMatches.every((m) => m.winnerDiscordId === winnerId)
      ) {
        const winnerRecentAll = await this.store.listRecentCompletedMatchesForPlayer(
          guildId,
          winnerId,
          30,
        );
        const vsOthers = winnerRecentAll.filter(
          (m) =>
            m.playerADiscordId !== loserId && m.playerBDiscordId !== loserId,
        );

        if (vsOthers.length >= 5) {
          const lossesVsOthers = vsOthers.filter(
            (m) => m.winnerDiscordId !== null && m.winnerDiscordId !== winnerId,
          ).length;
          const lossRateVsOthers = lossesVsOthers / vsOthers.length;

          if (lossRateVsOthers >= 0.65) {
            oneSidedBoostFlag = await this.store.createFlag({
              guildId,
              matchId: match.id,
              flagType: 'ONE_SIDED_BOOST_SUSPECT',
              severity: 'HIGH',
              primaryDiscordId: winnerId,
              secondaryDiscordId: loserId,
              summary: `possible win-trading: <@${winnerId}> beat <@${loserId}> **5+ times in a row** while losing **${Math.round(lossRateVsOthers * 100)}%** (${lossesVsOthers}/${vsOthers.length}) vs everyone else`,
              metadata: {
                winnerId,
                loserId,
                consecutiveWinsVsLoser: recentPairMatches.length,
                lossesVsOthers,
                totalMatchesVsOthers: vsOthers.length,
                lossRateVsOthers,
              },
            });
            await this.dispatchStaffAlert(
              guildId,
              policy.staffAlertsChannelId,
              oneSidedBoostFlag,
            );
          }
        } else {
          // Dedicated feeder/alt-account detector: 5+ consecutive wins vs ONLY this opponent (<5 matches vs anyone else)
          oneSidedBoostFlag = await this.store.createFlag({
            guildId,
            matchId: match.id,
            flagType: 'ONE_SIDED_BOOST_SUSPECT',
            severity: 'HIGH',
            primaryDiscordId: winnerId,
            secondaryDiscordId: loserId,
            summary: `isolated win-trading suspect: <@${winnerId}> beat <@${loserId}> **5+ times in a row** with only **${vsOthers.length}** match(es) against any other opponent`,
            metadata: {
              winnerId,
              loserId,
              consecutiveWinsVsLoser: recentPairMatches.length,
              totalMatchesVsOthers: vsOthers.length,
              isolatedPairBoost: true,
            },
          });
          await this.dispatchStaffAlert(
            guildId,
            policy.staffAlertsChannelId,
            oneSidedBoostFlag,
          );
        }
      }
    }

    return {
      pairFarming: pairFarmingResult,
      oneSidedBoostFlag,
    };
  }

  async listAlerts(
    guildId: string,
    status?: IntegrityFlagStatus,
    limit = 20,
  ): Promise<IntegrityFlag[]> {
    return this.store.listFlags(guildId, status, limit);
  }

  async findFlagById(flagId: string): Promise<IntegrityFlag | null> {
    return this.store.findFlagById(flagId);
  }

  async resolveAlertRecord(
    flagId: string,
    status: 'REVIEWED' | 'DISMISSED' | 'ACTIONED',
    reviewerDiscordId: string,
    note: string,
    now = new Date(),
  ): Promise<IntegrityFlag> {
    return this.store.resolveFlag(flagId, status, reviewerDiscordId, note, now);
  }
}

export function createDiscordStaffAlertPublisher(
  client: Client,
): StaffAlertPublisher {
  return {
    async sendAlertEmbed(_guildId, channelId, embed) {
      if (!channelId || !client.isReady()) return;
      const ch = await client.channels.fetch(channelId);
      if (!ch || !ch.isTextBased() || !('send' in ch)) return;
      await (
        ch as TextBasedChannel & {
          send: (opts: { embeds: EmbedBuilder[] }) => Promise<unknown>;
        }
      ).send({ embeds: [embed] });
    },
  };
}
