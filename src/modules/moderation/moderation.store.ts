import type {
  IntegrityFlag,
  Match,
  MatchStatus,
  PairLock,
  PrismaClient,
  QueueBan,
  Ticket,
} from '@prisma/client';
import { ConflictError } from '../../shared/errors.js';
import { canonicalPair } from '../matches/match-utils.js';

export interface OpponentFrequencyStat {
  opponentDiscordId: string;
  matches24h: number;
  matches7d: number;
}

export interface ModerationStore {
  findMatchByCode(guildId: string, matchCode: string): Promise<Match | null>;
  listReviewableMatches(guildId: string, limit: number): Promise<Match[]>;
  updateMatchResolved(params: {
    matchId: string;
    expectedStatuses?: MatchStatus[];
    status: 'COMPLETED' | 'CANCELLED' | 'FORFEITED';
    pointsA?: number | null;
    pointsB?: number | null;
    winnerDiscordId?: string | null;
    playerAEloAfter?: number | null;
    playerBEloAfter?: number | null;
    playerAEloDelta?: number | null;
    playerBEloDelta?: number | null;
    now: Date;
  }): Promise<Match>;
  createQueueBan(params: {
    guildId: string;
    targetDiscordId: string;
    issuedByDiscordId: string;
    reason: string;
    matchId?: string | null;
    expiresAt: Date;
  }): Promise<QueueBan>;
  revokeActiveQueueBans(params: {
    guildId: string;
    targetDiscordId: string;
    revokedByDiscordId: string;
    revokeReason: string;
    now: Date;
  }): Promise<number>;
  createPairLock(params: {
    guildId: string;
    playerADiscordId: string;
    playerBDiscordId: string;
    issuedByDiscordId: string;
    reason: string;
    expiresAt: Date;
  }): Promise<PairLock>;
  revokeActivePairLocks(params: {
    guildId: string;
    playerADiscordId: string;
    playerBDiscordId: string;
    revokedByDiscordId: string;
    revokeReason: string;
    now: Date;
  }): Promise<number>;
  resolveOpenTicketsForMatch(
    matchId: string,
    staffDiscordId: string,
    summary: string,
    now: Date,
  ): Promise<number>;
  getPlayerInvestigationRecords(params: {
    guildId: string;
    discordId: string;
    since24h: Date;
    since7d: Date;
    now: Date;
  }): Promise<{
    frequentOpponents: OpponentFrequencyStat[];
    queueBans: QueueBan[];
    activePairLocks: PairLock[];
    integrityFlags: IntegrityFlag[];
    tickets: Ticket[];
  }>;
}

export class PrismaModerationStore implements ModerationStore {
  constructor(private readonly prisma: PrismaClient) {}

  async findMatchByCode(
    guildId: string,
    matchCode: string,
  ): Promise<Match | null> {
    return this.prisma.match.findFirst({
      where: { guildId, matchCode: matchCode.trim() },
    });
  }

  async listReviewableMatches(guildId: string, limit: number): Promise<Match[]> {
    return this.prisma.match.findMany({
      where: {
        guildId,
        status: {
          in: ['DISPUTED', 'UNDER_REVIEW', 'PENDING_CONFIRMATION', 'IN_PROGRESS', 'OPEN'],
        },
      },
      orderBy: { updatedAt: 'desc' },
      take: limit,
    });
  }

  async updateMatchResolved(params: {
    matchId: string;
    expectedStatuses?: MatchStatus[];
    status: 'COMPLETED' | 'CANCELLED' | 'FORFEITED';
    pointsA?: number | null;
    pointsB?: number | null;
    winnerDiscordId?: string | null;
    playerAEloAfter?: number | null;
    playerBEloAfter?: number | null;
    playerAEloDelta?: number | null;
    playerBEloDelta?: number | null;
    now: Date;
  }): Promise<Match> {
    const data = {
      status: params.status,
      resultSource:
        params.status === 'CANCELLED'
          ? null
          : ('REFEREE_RESOLVED' as const),
      confirmTimerPaused: false,
      completedAt: params.now,
      ...(params.pointsA !== undefined ? { pointsA: params.pointsA } : {}),
      ...(params.pointsB !== undefined ? { pointsB: params.pointsB } : {}),
      ...(params.winnerDiscordId !== undefined
        ? { winnerDiscordId: params.winnerDiscordId }
        : {}),
      ...(params.playerAEloAfter !== undefined
        ? { playerAEloAfter: params.playerAEloAfter }
        : {}),
      ...(params.playerBEloAfter !== undefined
        ? { playerBEloAfter: params.playerBEloAfter }
        : {}),
      ...(params.playerAEloDelta !== undefined
        ? { playerAEloDelta: params.playerAEloDelta }
        : {}),
      ...(params.playerBEloDelta !== undefined
        ? { playerBEloDelta: params.playerBEloDelta }
        : {}),
    };

    if (params.expectedStatuses && params.expectedStatuses.length > 0) {
      const claimed = await this.prisma.match.updateMany({
        where: {
          id: params.matchId,
          status: { in: params.expectedStatuses },
        },
        data,
      });
      if (claimed.count === 0) {
        throw new ConflictError(
          'this match was already resolved or changed state',
          'MATCH_ALREADY_RESOLVED',
        );
      }
      return this.prisma.match.findUniqueOrThrow({ where: { id: params.matchId } });
    }

    return this.prisma.match.update({
      where: { id: params.matchId },
      data,
    });
  }

  async createQueueBan(params: {
    guildId: string;
    targetDiscordId: string;
    issuedByDiscordId: string;
    reason: string;
    matchId?: string | null;
    expiresAt: Date;
  }): Promise<QueueBan> {
    return this.prisma.queueBan.create({
      data: {
        guildId: params.guildId,
        targetDiscordId: params.targetDiscordId,
        issuedByDiscordId: params.issuedByDiscordId,
        isSystemAuto: false,
        reason: params.reason,
        matchId: params.matchId ?? null,
        expiresAt: params.expiresAt,
      },
    });
  }

  async revokeActiveQueueBans(params: {
    guildId: string;
    targetDiscordId: string;
    revokedByDiscordId: string;
    revokeReason: string;
    now: Date;
  }): Promise<number> {
    const res = await this.prisma.queueBan.updateMany({
      where: {
        guildId: params.guildId,
        targetDiscordId: params.targetDiscordId,
        revokedAt: null,
        expiresAt: { gt: params.now },
      },
      data: {
        revokedAt: params.now,
        revokedByDiscordId: params.revokedByDiscordId,
        revokeReason: params.revokeReason,
      },
    });
    return res.count;
  }

  async createPairLock(params: {
    guildId: string;
    playerADiscordId: string;
    playerBDiscordId: string;
    issuedByDiscordId: string;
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
        isAutoApplied: false,
        issuedByDiscordId: params.issuedByDiscordId,
        expiresAt: params.expiresAt,
      },
    });
  }

  async revokeActivePairLocks(params: {
    guildId: string;
    playerADiscordId: string;
    playerBDiscordId: string;
    revokedByDiscordId: string;
    revokeReason: string;
    now: Date;
  }): Promise<number> {
    const [low, high] = canonicalPair(
      params.playerADiscordId,
      params.playerBDiscordId,
    );
    const res = await this.prisma.pairLock.updateMany({
      where: {
        guildId: params.guildId,
        playerLowDiscordId: low,
        playerHighDiscordId: high,
        revokedAt: null,
        expiresAt: { gt: params.now },
      },
      data: {
        revokedAt: params.now,
        revokedByDiscordId: params.revokedByDiscordId,
        revokeReason: params.revokeReason,
      },
    });
    return res.count;
  }

  async resolveOpenTicketsForMatch(
    matchId: string,
    staffDiscordId: string,
    summary: string,
    now: Date,
  ): Promise<number> {
    const res = await this.prisma.ticket.updateMany({
      where: {
        matchId,
        status: { in: ['OPEN', 'CLAIMED'] },
      },
      data: {
        status: 'CLOSED',
        resolvedByDiscordId: staffDiscordId,
        resolutionSummary: summary,
        resolvedAt: now,
      },
    });
    return res.count;
  }

  async getPlayerInvestigationRecords(params: {
    guildId: string;
    discordId: string;
    since24h: Date;
    since7d: Date;
    now: Date;
  }) {
    const [recentMatches, queueBans, activePairLocks, integrityFlags, tickets] =
      await Promise.all([
        this.prisma.match.findMany({
          where: {
            guildId: params.guildId,
            status: { in: ['COMPLETED', 'FORFEITED'] },
            completedAt: { gte: params.since7d },
            OR: [
              { playerADiscordId: params.discordId },
              { playerBDiscordId: params.discordId },
            ],
          },
          select: {
            playerADiscordId: true,
            playerBDiscordId: true,
            completedAt: true,
          },
        }),
        this.prisma.queueBan.findMany({
          where: {
            guildId: params.guildId,
            targetDiscordId: params.discordId,
          },
          orderBy: { createdAt: 'desc' },
          take: 5,
        }),
        this.prisma.pairLock.findMany({
          where: {
            guildId: params.guildId,
            revokedAt: null,
            expiresAt: { gt: params.now },
            OR: [
              { playerLowDiscordId: params.discordId },
              { playerHighDiscordId: params.discordId },
            ],
          },
          orderBy: { expiresAt: 'desc' },
          take: 10,
        }),
        this.prisma.integrityFlag.findMany({
          where: {
            guildId: params.guildId,
            OR: [
              { primaryDiscordId: params.discordId },
              { secondaryDiscordId: params.discordId },
            ],
          },
          orderBy: { createdAt: 'desc' },
          take: 8,
        }),
        this.prisma.ticket.findMany({
          where: {
            guildId: params.guildId,
            OR: [
              { openerDiscordId: params.discordId },
              { againstDiscordId: params.discordId },
            ],
          },
          orderBy: { createdAt: 'desc' },
          take: 5,
        }),
      ]);

    const freqMap = new Map<string, OpponentFrequencyStat>();
    for (const m of recentMatches) {
      const opp =
        m.playerADiscordId === params.discordId
          ? m.playerBDiscordId
          : m.playerADiscordId;
      if (!opp) continue;
      const cur = freqMap.get(opp) ?? {
        opponentDiscordId: opp,
        matches24h: 0,
        matches7d: 0,
      };
      cur.matches7d += 1;
      if (m.completedAt && m.completedAt >= params.since24h) {
        cur.matches24h += 1;
      }
      freqMap.set(opp, cur);
    }

    const frequentOpponents = Array.from(freqMap.values())
      .sort((a, b) => b.matches7d - a.matches7d || b.matches24h - a.matches24h)
      .slice(0, 5);

    return {
      frequentOpponents,
      queueBans,
      activePairLocks,
      integrityFlags,
      tickets,
    };
  }
}
