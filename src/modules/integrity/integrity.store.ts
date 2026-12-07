import type {
  IntegrityFlag,
  IntegrityFlagStatus,
  IntegrityFlagType,
  IntegritySeverity,
  Match,
  PairLock,
  PairMatchHistory,
  Prisma,
  PrismaClient,
} from '@prisma/client';
import { canonicalPair } from '../matches/match-utils.js';

export interface CreateIntegrityFlagInput {
  guildId: string;
  matchId?: string | null;
  flagType: IntegrityFlagType;
  severity: IntegritySeverity;
  primaryDiscordId: string;
  secondaryDiscordId?: string | null;
  summary: string;
  metadata: Record<string, unknown>;
}

export interface ProofDuplicateHit {
  source: 'MATCH_PROOF' | 'DISCONNECT_REDO';
  matchId: string;
  submittedByDiscordId: string;
  videoUrl: string;
}

export interface IntegrityStore {
  findDuplicateVideoProof(
    guildId: string,
    normalizedUrl: string,
  ): Promise<ProofDuplicateHit | null>;
  createFlag(input: CreateIntegrityFlagInput): Promise<IntegrityFlag>;
  listFlags(
    guildId: string,
    status?: IntegrityFlagStatus,
    limit?: number,
  ): Promise<IntegrityFlag[]>;
  findFlagById(flagId: string): Promise<IntegrityFlag | null>;
  resolveFlag(
    flagId: string,
    status: 'REVIEWED' | 'DISMISSED' | 'ACTIONED',
    reviewerDiscordId: string,
    note: string,
    now: Date,
  ): Promise<IntegrityFlag>;
  upsertDailyPairHistory(params: {
    guildId: string;
    playerADiscordId: string;
    playerBDiscordId: string;
    utcDate: string;
    winnerDiscordId: string | null;
    now: Date;
  }): Promise<PairMatchHistory>;
  listPairHistorySince(
    guildId: string,
    playerADiscordId: string,
    playerBDiscordId: string,
    sinceUtcDate: string,
  ): Promise<PairMatchHistory[]>;
  countActivePlayersInRankRange(
    guildId: string,
    rankCodes: readonly string[],
    activeSince: Date,
  ): Promise<number>;
  findActivePairLock(
    guildId: string,
    playerADiscordId: string,
    playerBDiscordId: string,
    now: Date,
  ): Promise<PairLock | null>;
  createAutoPairLock(params: {
    guildId: string;
    playerADiscordId: string;
    playerBDiscordId: string;
    reason: string;
    expiresAt: Date;
  }): Promise<PairLock>;
  listRecentCompletedMatchesBetween(
    guildId: string,
    playerADiscordId: string,
    playerBDiscordId: string,
    limit: number,
  ): Promise<Match[]>;
  listRecentCompletedMatchesForPlayer(
    guildId: string,
    discordId: string,
    limit: number,
  ): Promise<Match[]>;
}

export class PrismaIntegrityStore implements IntegrityStore {
  constructor(private readonly prisma: PrismaClient) {}

  async findDuplicateVideoProof(
    guildId: string,
    normalizedUrl: string,
  ): Promise<ProofDuplicateHit | null> {
    const existingProof = await this.prisma.matchProofSubmission.findFirst({
      where: { guildId, videoUrlNormalized: normalizedUrl },
      orderBy: { createdAt: 'asc' },
    });
    if (existingProof) {
      return {
        source: 'MATCH_PROOF',
        matchId: existingProof.matchId,
        submittedByDiscordId: existingProof.submittedByDiscordId,
        videoUrl: existingProof.videoUrl,
      };
    }

    const existingRedo = await this.prisma.matchDisconnectRedo.findFirst({
      where: { guildId, videoUrlNormalized: normalizedUrl },
      orderBy: { createdAt: 'asc' },
    });
    if (existingRedo) {
      return {
        source: 'DISCONNECT_REDO',
        matchId: existingRedo.matchId,
        submittedByDiscordId: existingRedo.claimedByDiscordId,
        videoUrl: existingRedo.videoUrl,
      };
    }

    return null;
  }

  async createFlag(input: CreateIntegrityFlagInput): Promise<IntegrityFlag> {
    return this.prisma.integrityFlag.create({
      data: {
        guildId: input.guildId,
        matchId: input.matchId ?? null,
        flagType: input.flagType,
        severity: input.severity,
        status: 'OPEN',
        primaryDiscordId: input.primaryDiscordId,
        secondaryDiscordId: input.secondaryDiscordId ?? null,
        summary: input.summary,
        metadataJson: input.metadata as Prisma.InputJsonValue,
      },
    });
  }

  async listFlags(
    guildId: string,
    status?: IntegrityFlagStatus,
    limit = 20,
  ): Promise<IntegrityFlag[]> {
    return this.prisma.integrityFlag.findMany({
      where: {
        guildId,
        ...(status ? { status } : {}),
      },
      orderBy: { createdAt: 'desc' },
      take: limit,
    });
  }

  async findFlagById(flagId: string): Promise<IntegrityFlag | null> {
    return this.prisma.integrityFlag.findUnique({ where: { id: flagId } });
  }

  async resolveFlag(
    flagId: string,
    status: 'REVIEWED' | 'DISMISSED' | 'ACTIONED',
    reviewerDiscordId: string,
    note: string,
    now: Date,
  ): Promise<IntegrityFlag> {
    const current = await this.prisma.integrityFlag.findUniqueOrThrow({
      where: { id: flagId },
    });
    const prevMeta =
      current.metadataJson && typeof current.metadataJson === 'object'
        ? (current.metadataJson as Record<string, unknown>)
        : {};

    return this.prisma.integrityFlag.update({
      where: { id: flagId },
      data: {
        status,
        reviewedByDiscordId: reviewerDiscordId,
        reviewedAt: now,
        metadataJson: {
          ...prevMeta,
          resolutionNote: note,
        } as Prisma.InputJsonValue,
      },
    });
  }

  async upsertDailyPairHistory(params: {
    guildId: string;
    playerADiscordId: string;
    playerBDiscordId: string;
    utcDate: string;
    winnerDiscordId: string | null;
    now: Date;
  }): Promise<PairMatchHistory> {
    const [low, high] = canonicalPair(
      params.playerADiscordId,
      params.playerBDiscordId,
    );
    const lowWon = params.winnerDiscordId === low;
    const highWon = params.winnerDiscordId === high;
    const isDraw = params.winnerDiscordId === null;

    return this.prisma.pairMatchHistory.upsert({
      where: {
        guildId_playerLowDiscordId_playerHighDiscordId_utcDate: {
          guildId: params.guildId,
          playerLowDiscordId: low,
          playerHighDiscordId: high,
          utcDate: params.utcDate,
        },
      },
      create: {
        guildId: params.guildId,
        playerLowDiscordId: low,
        playerHighDiscordId: high,
        utcDate: params.utcDate,
        matchCount: 1,
        lowWins: lowWon ? 1 : 0,
        highWins: highWon ? 1 : 0,
        draws: isDraw ? 1 : 0,
        lastMatchAt: params.now,
      },
      update: {
        matchCount: { increment: 1 },
        ...(lowWon ? { lowWins: { increment: 1 } } : {}),
        ...(highWon ? { highWins: { increment: 1 } } : {}),
        ...(isDraw ? { draws: { increment: 1 } } : {}),
        lastMatchAt: params.now,
      },
    });
  }

  async listPairHistorySince(
    guildId: string,
    playerADiscordId: string,
    playerBDiscordId: string,
    sinceUtcDate: string,
  ): Promise<PairMatchHistory[]> {
    const [low, high] = canonicalPair(playerADiscordId, playerBDiscordId);
    return this.prisma.pairMatchHistory.findMany({
      where: {
        guildId,
        playerLowDiscordId: low,
        playerHighDiscordId: high,
        utcDate: { gte: sinceUtcDate },
      },
      orderBy: { utcDate: 'asc' },
    });
  }

  async countActivePlayersInRankRange(
    guildId: string,
    rankCodes: readonly string[],
    activeSince: Date,
  ): Promise<number> {
    return this.prisma.playerProfile.count({
      where: {
        guildId,
        isVerified: true,
        currentRankCode: { in: [...rankCodes] },
        lastMatchAt: { gte: activeSince },
      },
    });
  }

  async findActivePairLock(
    guildId: string,
    playerADiscordId: string,
    playerBDiscordId: string,
    now: Date,
  ): Promise<PairLock | null> {
    const [low, high] = canonicalPair(playerADiscordId, playerBDiscordId);
    return this.prisma.pairLock.findFirst({
      where: {
        guildId,
        playerLowDiscordId: low,
        playerHighDiscordId: high,
        revokedAt: null,
        expiresAt: { gt: now },
      },
    });
  }

  async createAutoPairLock(params: {
    guildId: string;
    playerADiscordId: string;
    playerBDiscordId: string;
    reason: string;
    expiresAt: Date;
  }): Promise<PairLock> {
    const [low, high] = canonicalPair(
      params.playerADiscordId,
      params.playerBDiscordId,
    );
    return this.prisma.pairLock.create({
      data: {
        guildId: params.guildId,
        playerLowDiscordId: low,
        playerHighDiscordId: high,
        reason: params.reason,
        isAutoApplied: true,
        issuedByDiscordId: null,
        expiresAt: params.expiresAt,
      },
    });
  }

  async listRecentCompletedMatchesBetween(
    guildId: string,
    playerADiscordId: string,
    playerBDiscordId: string,
    limit: number,
  ): Promise<Match[]> {
    return this.prisma.match.findMany({
      where: {
        guildId,
        status: { in: ['COMPLETED', 'FORFEITED'] },
        OR: [
          {
            playerADiscordId,
            playerBDiscordId,
          },
          {
            playerADiscordId: playerBDiscordId,
            playerBDiscordId: playerADiscordId,
          },
        ],
      },
      orderBy: { completedAt: 'desc' },
      take: limit,
    });
  }

  async listRecentCompletedMatchesForPlayer(
    guildId: string,
    discordId: string,
    limit: number,
  ): Promise<Match[]> {
    return this.prisma.match.findMany({
      where: {
        guildId,
        status: { in: ['COMPLETED', 'FORFEITED'] },
        OR: [
          { playerADiscordId: discordId },
          { playerBDiscordId: discordId },
        ],
      },
      orderBy: { completedAt: 'desc' },
      take: limit,
    });
  }
}
