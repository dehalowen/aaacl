import type {
  AbilityOption,
  Match,
  MatchDisconnectRedo,
  MatchMode,
  MatchResultSource,
  PairLock,
  PrismaClient,
  QueueBan,
  RoundOutcome,
  Ticket,
} from '@prisma/client';
import {
  AuthorizationError,
  ConflictError,
} from '../../shared/errors.js';
import {
  canonicalPair,
  generateTenDigitMatchCode,
  generateTicketCode,
} from './match-utils.js';

export interface CreateOpenMatchInput {
  guildId: string;
  seasonNumber: number;
  matchMode: MatchMode;
  abilityCode: string;
  abilityName: string;
  opponentAbilityCode?: string | null;
  opponentAbilityName?: string | null;
  creatorDiscordId: string;
  creatorElo: number;
}

export interface JoinMatchAtomicInput {
  matchId: string;
  joinerDiscordId: string;
  joinerElo: number;
  priorMatches24h: number;
  sameOpponentMultiplier: number;
  now: Date;
}

export interface SubmitResultAtomicInput {
  matchId: string;
  guildId: string;
  submittedByDiscordId: string;
  pointsA: number;
  pointsB: number;
  winnerDiscordId: string | null;
  requiresVideoAudit: boolean;
  submitterIsPlayerA: boolean;
  videoProof?: {
    rawUrl: string;
    normalizedUrl: string;
    host: string;
  };
  confirmDeadlineAt: Date;
  now: Date;
}

export interface RecordDisconnectRedoInput {
  matchId: string;
  guildId: string;
  claimedByDiscordId: string;
  isPlayerA: boolean;
  roundNumber: number;
  videoUrl: string;
  videoUrlNormalized: string;
}

export interface ForfeitTransitionInput {
  matchId: string;
  guildId: string;
  offenderDiscordId: string;
  winnerDiscordId: string;
  pointsA: number;
  pointsB: number;
  resultSource: MatchResultSource;
  queueBanMinutes: number;
  queueBanReason: string;
  now: Date;
}

export interface CreateActiveMatchedPairInput {
  guildId: string;
  seasonNumber: number;
  matchMode: MatchMode;
  abilityCode: string;
  abilityName: string;
  opponentAbilityCode?: string | null;
  opponentAbilityName?: string | null;
  matchmakingNote?: string | null;
  playerADiscordId: string;
  playerBDiscordId: string;
  playerAEloBefore: number;
  playerBEloBefore: number;
  priorMatches24h: number;
  sameOpponentMultiplier: number;
  now: Date;
}

export interface UpdateRoundTrackerInput {
  round1Result?: RoundOutcome | null;
  round2Result?: RoundOutcome | null;
  round3Result?: RoundOutcome | null;
  pendingRoundNumber?: number | null;
  pendingRoundClaim?: RoundOutcome | null;
  pendingRoundClaimedBy?: string | null;
}

export interface FinalizeRoundTrackerTxInput {
  matchId: string;
  guildId: string;
  submittedByDiscordId: string;
  pointsA: number;
  pointsB: number;
  winnerDiscordId: string | null;
  submitterIsPlayerA: boolean;
  videoProof: {
    rawUrl: string;
    normalizedUrl: string;
    host: string;
  };
  now: Date;
}

export interface MatchStore {
  listEnabledAbilities(guildId: string): Promise<AbilityOption[]>;
  findAbilityByInput(
    guildId: string,
    input: string,
  ): Promise<AbilityOption | null>;
  findMatchByCode(guildId: string, matchCode: string): Promise<Match | null>;
  findMatchById(matchId: string): Promise<Match | null>;
  findActiveMatchForPlayer(
    guildId: string,
    discordId: string,
  ): Promise<Match | null>;
  listActiveMatchesForPlayer(
    guildId: string,
    discordId: string,
  ): Promise<Match[]>;
  listReportableMatches?(params: {
    guildId: string;
    discordId: string;
    isStaff: boolean;
    completedSince: Date;
    limit?: number;
  }): Promise<Match[]>;
  findActiveQueueBan(
    guildId: string,
    discordId: string,
    now: Date,
  ): Promise<QueueBan | null>;
  findActivePairLock(
    guildId: string,
    discordIdA: string,
    discordIdB: string,
    now: Date,
  ): Promise<PairLock | null>;
  createOpenMatch(input: CreateOpenMatchInput): Promise<Match>;
  attachSearchMessage(
    matchId: string,
    channelId: string,
    messageId: string,
  ): Promise<Match>;
  joinOpenMatchAtomically(
    input: JoinMatchAtomicInput,
  ): Promise<{ joined: true; match: Match } | { joined: false }>;
  attachThreadId(matchId: string, threadId: string): Promise<Match>;
  rollbackJoinedMatchToOpen?(matchId: string): Promise<Match | null>;
  cancelOpenMatchAtomically(
    matchId: string,
    creatorDiscordId: string,
  ): Promise<{ cancelled: true; match: Match } | { cancelled: false }>;
  requestMutualCancelTx(
    matchId: string,
    discordId: string,
  ): Promise<{
    bothAgreed: boolean;
    match: Match;
  }>;
  submitResultAtomically(
    input: SubmitResultAtomicInput,
  ): Promise<{ submitted: true; match: Match } | { submitted: false }>;
  freezeMatchUnderReviewAtomically(
    input: SubmitResultAtomicInput,
  ): Promise<{ frozen: true; match: Match } | { frozen: false }>;
  attachResultMessage(matchId: string, messageId: string): Promise<Match>;
  saveAdditionalProof(params: {
    matchId: string;
    guildId: string;
    discordId: string;
    isPlayerA: boolean;
    videoUrl: string;
    videoUrlNormalized: string;
    host: string;
  }): Promise<Match>;
  claimConfirmTransition(
    matchId: string,
    confirmerDiscordId: string,
    now: Date,
  ): Promise<{ claimed: true; match: Match } | { claimed: false }>;
  holdForModClipApproval?(
    matchId: string,
    confirmerDiscordId: string,
    now: Date,
  ): Promise<Match>;
  updateMatchFinalElo(
    matchId: string,
    data: {
      playerAEloAfter: number;
      playerBEloAfter: number;
      playerAEloDelta: number;
      playerBEloDelta: number;
    },
  ): Promise<Match>;
  freezeMatchAsDisputedTx(params: {
    matchId: string;
    guildId: string;
    reporterDiscordId: string;
    againstDiscordId: string | null;
    reason: string;
    now: Date;
  }): Promise<{ match: Match; ticket: Ticket }>;
  claimForfeitAndBanTx(
    input: ForfeitTransitionInput,
  ): Promise<{ claimed: true; match: Match; queueBan: QueueBan } | { claimed: false }>;
  recordDisconnectRedoTx(input: RecordDisconnectRedoInput): Promise<{
    redo: MatchDisconnectRedo;
    redoCount: number;
    triggeredForfeit: boolean;
    match: Match;
  }>;
  createActiveMatchedPair?(input: CreateActiveMatchedPairInput): Promise<Match>;
  attachRoundTrackerMessage?(matchId: string, messageId: string): Promise<Match>;
  updateRoundTrackerState?(
    matchId: string,
    data: UpdateRoundTrackerInput,
  ): Promise<Match>;
  finalizeFromRoundTrackerTx?(
    input: FinalizeRoundTrackerTxInput,
  ): Promise<{ claimed: true; match: Match } | { claimed: false }>;
  expireStaleMatches?(params: {
    openBefore: Date;
    inProgressBefore: Date;
    now: Date;
  }): Promise<Match[]>;
}

export class PrismaMatchStore implements MatchStore {
  constructor(private readonly prisma: PrismaClient) {}

  async listEnabledAbilities(guildId: string): Promise<AbilityOption[]> {
    return this.prisma.abilityOption.findMany({
      where: { guildId, isEnabled: true },
      orderBy: { name: 'asc' },
    });
  }

  async findAbilityByInput(
    guildId: string,
    input: string,
  ): Promise<AbilityOption | null> {
    const cleaned = input.trim();
    if (!cleaned) return null;
    const baseName = cleaned.replace(/\s+ability$/i, '').trim();
    const withAbility = baseName ? `${baseName} Ability` : cleaned;
    const normalizedCode = (baseName || cleaned)
      .toUpperCase()
      .replace(/[^A-Z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '');
    return this.prisma.abilityOption.findFirst({
      where: {
        guildId,
        isEnabled: true,
        OR: [
          { code: { equals: cleaned, mode: 'insensitive' } },
          { code: { equals: normalizedCode, mode: 'insensitive' } },
          { name: { equals: cleaned, mode: 'insensitive' } },
          { name: { equals: withAbility, mode: 'insensitive' } },
        ],
      },
    });
  }

  async findMatchByCode(
    guildId: string,
    matchCode: string,
  ): Promise<Match | null> {
    return this.prisma.match.findFirst({
      where: { guildId, matchCode: matchCode.trim() },
    });
  }

  async findMatchById(matchId: string): Promise<Match | null> {
    return this.prisma.match.findUnique({ where: { id: matchId } });
  }

  async findActiveMatchForPlayer(
    guildId: string,
    discordId: string,
  ): Promise<Match | null> {
    return this.prisma.match.findFirst({
      where: {
        guildId,
        status: { in: ['OPEN', 'IN_PROGRESS', 'PENDING_CONFIRMATION'] },
        OR: [
          { playerADiscordId: discordId },
          { playerBDiscordId: discordId },
        ],
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  async listActiveMatchesForPlayer(
    guildId: string,
    discordId: string,
  ): Promise<Match[]> {
    return this.prisma.match.findMany({
      where: {
        guildId,
        status: { in: ['IN_PROGRESS', 'PENDING_CONFIRMATION', 'OPEN'] },
        OR: [
          { playerADiscordId: discordId },
          { playerBDiscordId: discordId },
        ],
      },
      orderBy: { createdAt: 'desc' },
      take: 15,
    });
  }

  async listReportableMatches(params: {
    guildId: string;
    discordId: string;
    isStaff: boolean;
    completedSince: Date;
    limit?: number;
  }): Promise<Match[]> {
    return this.prisma.match.findMany({
      where: {
        guildId: params.guildId,
        AND: [
          {
            OR: [
              { status: { in: ['IN_PROGRESS', 'PENDING_CONFIRMATION', 'UNDER_REVIEW'] } },
              {
                status: 'COMPLETED',
                completedAt: { gte: params.completedSince },
              },
            ],
          },
          ...(params.isStaff
            ? []
            : [
                {
                  OR: [
                    { playerADiscordId: params.discordId },
                    { playerBDiscordId: params.discordId },
                  ],
                },
              ]),
        ],
      },
      orderBy: { updatedAt: 'desc' },
      take: params.limit ?? 25,
    });
  }

  async findActiveQueueBan(
    guildId: string,
    discordId: string,
    now: Date,
  ): Promise<QueueBan | null> {
    return this.prisma.queueBan.findFirst({
      where: {
        guildId,
        targetDiscordId: discordId,
        revokedAt: null,
        expiresAt: { gt: now },
      },
      orderBy: { expiresAt: 'desc' },
    });
  }

  async findActivePairLock(
    guildId: string,
    discordIdA: string,
    discordIdB: string,
    now: Date,
  ): Promise<PairLock | null> {
    const [low, high] = canonicalPair(discordIdA, discordIdB);
    return this.prisma.pairLock.findFirst({
      where: {
        guildId,
        playerLowDiscordId: low,
        playerHighDiscordId: high,
        revokedAt: null,
        expiresAt: { gt: now },
      },
      orderBy: { expiresAt: 'desc' },
    });
  }

  async createOpenMatch(input: CreateOpenMatchInput): Promise<Match> {
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const matchCode = generateTenDigitMatchCode();
      try {
        return await this.prisma.match.create({
          data: {
            matchCode,
            guildId: input.guildId,
            seasonNumber: input.seasonNumber,
            status: 'OPEN',
            matchMode: input.matchMode,
            abilityCode: input.abilityCode,
            abilityName: input.abilityName,
            opponentAbilityCode: input.opponentAbilityCode ?? null,
            opponentAbilityName: input.opponentAbilityName ?? null,
            creatorDiscordId: input.creatorDiscordId,
            playerADiscordId: input.creatorDiscordId,
            playerAEloBefore: input.creatorElo,
          },
        });
      } catch (err) {
        const code = (err as { code?: string }).code;
        if (code === 'P2002' && attempt < 4) {
          continue;
        }
        throw err;
      }
    }
    throw new Error('Failed to generate unique 10-digit match code');
  }

  async attachSearchMessage(
    matchId: string,
    channelId: string,
    messageId: string,
  ): Promise<Match> {
    return this.prisma.match.update({
      where: { id: matchId },
      data: { searchChannelId: channelId, searchMessageId: messageId },
    });
  }

  async joinOpenMatchAtomically(
    input: JoinMatchAtomicInput,
  ): Promise<{ joined: true; match: Match } | { joined: false }> {
    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.match.updateMany({
        where: {
          id: input.matchId,
          status: 'OPEN',
          playerBDiscordId: null,
          playerADiscordId: { not: input.joinerDiscordId },
        },
        data: {
          status: 'IN_PROGRESS',
          playerBDiscordId: input.joinerDiscordId,
          playerBEloBefore: input.joinerElo,
          priorMatches24h: input.priorMatches24h,
          sameOpponentMultiplier: input.sameOpponentMultiplier,
          startedAt: input.now,
        },
      });

      if (updated.count !== 1) {
        return { joined: false };
      }

      const match = await tx.match.findUniqueOrThrow({
        where: { id: input.matchId },
      });
      return { joined: true, match };
    });
  }

  async attachThreadId(matchId: string, threadId: string): Promise<Match> {
    return this.prisma.match.update({
      where: { id: matchId },
      data: { threadId },
    });
  }

  async rollbackJoinedMatchToOpen(matchId: string): Promise<Match | null> {
    const res = await this.prisma.match.updateMany({
      where: {
        id: matchId,
        status: 'IN_PROGRESS',
        threadId: null,
      },
      data: {
        status: 'OPEN',
        playerBDiscordId: null,
        playerBEloBefore: null,
        startedAt: null,
      },
    });
    if (res.count !== 1) return null;
    return this.prisma.match.findUnique({ where: { id: matchId } });
  }

  async cancelOpenMatchAtomically(
    matchId: string,
    creatorDiscordId: string,
  ): Promise<{ cancelled: true; match: Match } | { cancelled: false }> {
    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.match.updateMany({
        where: {
          id: matchId,
          creatorDiscordId,
          OR: [
            { status: 'OPEN', playerBDiscordId: null },
            { status: 'IN_PROGRESS', playerBDiscordId: creatorDiscordId },
            { status: 'IN_PROGRESS', threadId: null },
          ],
        },
        data: {
          status: 'CANCELLED',
          completedAt: new Date(),
        },
      });

      if (updated.count !== 1) {
        return { cancelled: false };
      }

      const match = await tx.match.findUniqueOrThrow({ where: { id: matchId } });
      return { cancelled: true, match };
    });
  }

  async requestMutualCancelTx(
    matchId: string,
    discordId: string,
  ): Promise<{ bothAgreed: boolean; match: Match }> {
    return this.prisma.$transaction(async (tx) => {
      const current = await tx.match.findUniqueOrThrow({
        where: { id: matchId },
      });

      const isA = current.playerADiscordId === discordId;
      const nextA = isA ? true : current.cancelRequestedByA;
      const nextB = !isA ? true : current.cancelRequestedByB;
      const bothAgreed = nextA && nextB;

      const updated = await tx.match.update({
        where: { id: matchId },
        data: {
          cancelRequestedByA: nextA,
          cancelRequestedByB: nextB,
          ...(bothAgreed
            ? { status: 'CANCELLED', completedAt: new Date() }
            : {}),
        },
      });

      return { bothAgreed, match: updated };
    });
  }

  async submitResultAtomically(
    input: SubmitResultAtomicInput,
  ): Promise<{ submitted: true; match: Match } | { submitted: false }> {
    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.match.updateMany({
        where: {
          id: input.matchId,
          status: 'IN_PROGRESS',
        },
        data: {
          status: 'PENDING_CONFIRMATION',
          submittedByDiscordId: input.submittedByDiscordId,
          pointsA: input.pointsA,
          pointsB: input.pointsB,
          winnerDiscordId: input.winnerDiscordId,
          requiresVideoAudit: input.requiresVideoAudit,
          ...(input.videoProof
            ? input.submitterIsPlayerA
              ? { playerAVideoUrl: input.videoProof.rawUrl }
              : { playerBVideoUrl: input.videoProof.rawUrl }
            : {}),
          confirmDeadlineAt: input.confirmDeadlineAt,
          confirmTimerPaused: false,
          submittedAt: input.now,
        },
      });

      if (updated.count !== 1) {
        return { submitted: false };
      }

      if (input.videoProof) {
        await tx.matchProofSubmission.create({
          data: {
            matchId: input.matchId,
            guildId: input.guildId,
            submittedByDiscordId: input.submittedByDiscordId,
            videoUrl: input.videoProof.rawUrl,
            videoUrlNormalized: input.videoProof.normalizedUrl,
            host: input.videoProof.host,
          },
        });
      }

      const match = await tx.match.findUniqueOrThrow({
        where: { id: input.matchId },
      });
      return { submitted: true, match };
    });
  }

  async freezeMatchUnderReviewAtomically(
    input: SubmitResultAtomicInput,
  ): Promise<{ frozen: true; match: Match } | { frozen: false }> {
    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.match.updateMany({
        where: {
          id: input.matchId,
          status: 'IN_PROGRESS',
        },
        data: {
          status: 'UNDER_REVIEW',
          submittedByDiscordId: input.submittedByDiscordId,
          pointsA: input.pointsA,
          pointsB: input.pointsB,
          winnerDiscordId: input.winnerDiscordId,
          requiresVideoAudit: true,
          ...(input.videoProof
            ? input.submitterIsPlayerA
              ? { playerAVideoUrl: input.videoProof.rawUrl }
              : { playerBVideoUrl: input.videoProof.rawUrl }
            : {}),
          confirmDeadlineAt: null,
          confirmTimerPaused: true,
          submittedAt: input.now,
        },
      });

      if (updated.count !== 1) {
        return { frozen: false };
      }

      if (input.videoProof) {
        await tx.matchProofSubmission.create({
          data: {
            matchId: input.matchId,
            guildId: input.guildId,
            submittedByDiscordId: input.submittedByDiscordId,
            videoUrl: input.videoProof.rawUrl,
            videoUrlNormalized: input.videoProof.normalizedUrl,
            host: input.videoProof.host,
          },
        });
      }

      const match = await tx.match.findUniqueOrThrow({
        where: { id: input.matchId },
      });
      return { frozen: true, match };
    });
  }

  async attachResultMessage(matchId: string, messageId: string): Promise<Match> {
    return this.prisma.match.update({
      where: { id: matchId },
      data: { resultMessageId: messageId },
    });
  }

  async saveAdditionalProof(params: {
    matchId: string;
    guildId: string;
    discordId: string;
    isPlayerA: boolean;
    videoUrl: string;
    videoUrlNormalized: string;
    host: string;
  }): Promise<Match> {
    return this.prisma.$transaction(async (tx) => {
      await tx.matchProofSubmission.create({
        data: {
          matchId: params.matchId,
          guildId: params.guildId,
          submittedByDiscordId: params.discordId,
          videoUrl: params.videoUrl,
          videoUrlNormalized: params.videoUrlNormalized,
          host: params.host,
        },
      });

      return tx.match.update({
        where: { id: params.matchId },
        data: params.isPlayerA
          ? { playerAVideoUrl: params.videoUrl }
          : { playerBVideoUrl: params.videoUrl },
      });
    });
  }

  async claimConfirmTransition(
    matchId: string,
    confirmerDiscordId: string,
    now: Date,
  ): Promise<{ claimed: true; match: Match } | { claimed: false }> {
    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.match.updateMany({
        where: {
          id: matchId,
          status: 'PENDING_CONFIRMATION',
          submittedByDiscordId: { not: confirmerDiscordId },
        },
        data: {
          status: 'COMPLETED',
          confirmedByDiscordId: confirmerDiscordId,
          resultSource: 'PLAYER_CONFIRMED',
          completedAt: now,
        },
      });

      if (updated.count !== 1) {
        return { claimed: false };
      }

      const match = await tx.match.findUniqueOrThrow({ where: { id: matchId } });
      return { claimed: true, match };
    });
  }

  async holdForModClipApproval(
    matchId: string,
    confirmerDiscordId: string,
    _now: Date,
  ): Promise<Match> {
    return this.prisma.match.update({
      where: { id: matchId },
      data: {
        status: 'UNDER_REVIEW',
        confirmedByDiscordId: confirmerDiscordId,
        confirmTimerPaused: true,
        clipReviewStatus: 'PENDING_MOD_APPROVAL',
      },
    });
  }

  async updateMatchFinalElo(
    matchId: string,
    data: {
      playerAEloAfter: number;
      playerBEloAfter: number;
      playerAEloDelta: number;
      playerBEloDelta: number;
    },
  ): Promise<Match> {
    return this.prisma.match.update({
      where: { id: matchId },
      data,
    });
  }

  async freezeMatchAsDisputedTx(params: {
    matchId: string;
    guildId: string;
    reporterDiscordId: string;
    againstDiscordId: string | null;
    reason: string;
    now: Date;
  }): Promise<{ match: Match; ticket: Ticket }> {
    return this.prisma.$transaction(async (tx) => {
      const match = await tx.match.update({
        where: { id: params.matchId },
        data: {
          status: 'DISPUTED',
          confirmTimerPaused: true,
        },
      });

      const existingTicket = await tx.ticket.findFirst({
        where: {
          matchId: params.matchId,
          status: { in: ['OPEN', 'CLAIMED'] },
        },
      });

      if (existingTicket) {
        return { match, ticket: existingTicket };
      }

      const ticket = await tx.ticket.create({
        data: {
          ticketCode: generateTicketCode(),
          guildId: params.guildId,
          matchId: params.matchId,
          openerDiscordId: params.reporterDiscordId,
          againstDiscordId: params.againstDiscordId,
          category: 'MATCH_DISPUTE',
          status: 'OPEN',
          description: params.reason,
        },
      });

      return { match, ticket };
    });
  }

  async claimForfeitAndBanTx(
    input: ForfeitTransitionInput,
  ): Promise<{ claimed: true; match: Match; queueBan: QueueBan } | { claimed: false }> {
    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.match.updateMany({
        where: {
          id: input.matchId,
          status: { in: ['IN_PROGRESS', 'PENDING_CONFIRMATION'] },
        },
        data: {
          status: 'FORFEITED',
          pointsA: input.pointsA,
          pointsB: input.pointsB,
          winnerDiscordId: input.winnerDiscordId,
          resultSource: input.resultSource,
          confirmTimerPaused: false,
          completedAt: input.now,
        },
      });

      if (updated.count !== 1) {
        return { claimed: false };
      }

      const expiresAt = new Date(
        input.now.getTime() + input.queueBanMinutes * 60_000,
      );

      const queueBan = await tx.queueBan.create({
        data: {
          guildId: input.guildId,
          targetDiscordId: input.offenderDiscordId,
          issuedByDiscordId: null,
          isSystemAuto: true,
          reason: input.queueBanReason,
          matchId: input.matchId,
          expiresAt,
        },
      });

      const match = await tx.match.findUniqueOrThrow({
        where: { id: input.matchId },
      });

      return { claimed: true, match, queueBan };
    });
  }

  async recordDisconnectRedoTx(input: RecordDisconnectRedoInput): Promise<{
    redo: MatchDisconnectRedo;
    redoCount: number;
    triggeredForfeit: boolean;
    match: Match;
  }> {
    return this.prisma.$transaction(async (tx) => {
      const current = await tx.match.findUniqueOrThrow({
        where: { id: input.matchId },
      });

      const nextCount = input.isPlayerA
        ? current.playerADisconnectRedos + 1
        : current.playerBDisconnectRedos + 1;
      const triggeredForfeit = nextCount >= 2;

      const match = await tx.match.update({
        where: { id: input.matchId },
        data: input.isPlayerA
          ? { playerADisconnectRedos: nextCount }
          : { playerBDisconnectRedos: nextCount },
      });

      const redo = await tx.matchDisconnectRedo.create({
        data: {
          matchId: input.matchId,
          guildId: input.guildId,
          claimedByDiscordId: input.claimedByDiscordId,
          roundNumber: input.roundNumber,
          videoUrl: input.videoUrl,
          videoUrlNormalized: input.videoUrlNormalized,
          countedAsForfeit: triggeredForfeit,
        },
      });

      return { redo, redoCount: nextCount, triggeredForfeit, match };
    });
  }

  async createActiveMatchedPair(
    input: CreateActiveMatchedPairInput,
  ): Promise<Match> {
    const [low, high] = canonicalPair(
      input.playerADiscordId,
      input.playerBDiscordId,
    );
    return this.prisma.$transaction(async (tx) => {
      // Re-verify inside DB transaction that neither player is banned, in an active match, or pair-locked
      const [activeBan, activeMatch, activePairLock] = await Promise.all([
        tx.queueBan.findFirst({
          where: {
            guildId: input.guildId,
            targetDiscordId: { in: [input.playerADiscordId, input.playerBDiscordId] },
            revokedAt: null,
            expiresAt: { gt: input.now },
          },
        }),
        tx.match.findFirst({
          where: {
            guildId: input.guildId,
            status: { in: ['OPEN', 'IN_PROGRESS', 'PENDING_CONFIRMATION'] },
            OR: [
              { playerADiscordId: { in: [input.playerADiscordId, input.playerBDiscordId] } },
              { playerBDiscordId: { in: [input.playerADiscordId, input.playerBDiscordId] } },
            ],
          },
        }),
        tx.pairLock.findFirst({
          where: {
            guildId: input.guildId,
            playerLowDiscordId: low,
            playerHighDiscordId: high,
            revokedAt: null,
            expiresAt: { gt: input.now },
          },
        }),
      ]);

      if (activeBan) {
        throw new AuthorizationError(
          `cannot start match — <@${activeBan.targetDiscordId}> has an active queue ban`,
          'QUEUE_BANNED',
        );
      }
      if (activeMatch) {
        throw new ConflictError(
          `cannot start match — one of the players is already in active match \`${activeMatch.matchCode}\``,
          'ALREADY_IN_MATCH',
        );
      }
      if (activePairLock) {
        throw new AuthorizationError(
          'cannot start match — these players have an active pair lock',
          'PAIR_LOCKED',
        );
      }

      for (let attempt = 0; attempt < 5; attempt += 1) {
        const matchCode = generateTenDigitMatchCode();
        try {
          return await tx.match.create({
            data: {
              matchCode,
              guildId: input.guildId,
              seasonNumber: input.seasonNumber,
              status: 'IN_PROGRESS',
              matchMode: input.matchMode,
              abilityCode: input.abilityCode,
              abilityName: input.abilityName,
              opponentAbilityCode: input.opponentAbilityCode ?? null,
              opponentAbilityName: input.opponentAbilityName ?? null,
              matchmakingNote: input.matchmakingNote ?? null,
              creatorDiscordId: input.playerADiscordId,
              playerADiscordId: input.playerADiscordId,
              playerBDiscordId: input.playerBDiscordId,
              playerAEloBefore: input.playerAEloBefore,
              playerBEloBefore: input.playerBEloBefore,
              priorMatches24h: input.priorMatches24h,
              sameOpponentMultiplier: input.sameOpponentMultiplier,
              startedAt: input.now,
            },
          });
        } catch (err) {
          const code = (err as { code?: string }).code;
          if (code === 'P2002' && attempt < 4) {
            continue;
          }
          throw err;
        }
      }
      throw new Error('Failed to generate unique 10-digit match code');
    });
  }

  async expireStaleMatches(params: {
    openBefore: Date;
    inProgressBefore: Date;
    now: Date;
  }): Promise<Match[]> {
    const stale = await this.prisma.match.findMany({
      where: {
        OR: [
          { status: 'OPEN', createdAt: { lt: params.openBefore } },
          {
            status: 'IN_PROGRESS',
            updatedAt: { lt: params.inProgressBefore },
          },
        ],
      },
      take: 50,
    });
    if (stale.length === 0) return [];

    const ids = stale.map((m) => m.id);
    await this.prisma.match.updateMany({
      where: { id: { in: ids }, status: { in: ['OPEN', 'IN_PROGRESS'] } },
      data: {
        status: 'CANCELLED',
        completedAt: params.now,
      },
    });
    return stale;
  }

  async attachRoundTrackerMessage(
    matchId: string,
    messageId: string,
  ): Promise<Match> {
    return this.prisma.match.update({
      where: { id: matchId },
      data: { roundTrackerMessageId: messageId },
    });
  }

  async updateRoundTrackerState(
    matchId: string,
    data: UpdateRoundTrackerInput,
  ): Promise<Match> {
    return this.prisma.match.update({
      where: { id: matchId },
      data: {
        ...(data.round1Result !== undefined
          ? { round1Result: data.round1Result }
          : {}),
        ...(data.round2Result !== undefined
          ? { round2Result: data.round2Result }
          : {}),
        ...(data.round3Result !== undefined
          ? { round3Result: data.round3Result }
          : {}),
        ...(data.pendingRoundNumber !== undefined
          ? { pendingRoundNumber: data.pendingRoundNumber }
          : {}),
        ...(data.pendingRoundClaim !== undefined
          ? { pendingRoundClaim: data.pendingRoundClaim }
          : {}),
        ...(data.pendingRoundClaimedBy !== undefined
          ? { pendingRoundClaimedBy: data.pendingRoundClaimedBy }
          : {}),
      },
    });
  }

  async finalizeFromRoundTrackerTx(
    input: FinalizeRoundTrackerTxInput,
  ): Promise<{ claimed: true; match: Match } | { claimed: false }> {
    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.match.updateMany({
        where: {
          id: input.matchId,
          status: 'IN_PROGRESS',
        },
        data: {
          status: 'COMPLETED',
          submittedByDiscordId: input.submittedByDiscordId,
          confirmedByDiscordId: input.submittedByDiscordId,
          pointsA: input.pointsA,
          pointsB: input.pointsB,
          winnerDiscordId: input.winnerDiscordId,
          resultSource: 'PLAYER_CONFIRMED',
          requiresVideoAudit: true,
          ...(input.submitterIsPlayerA
            ? { playerAVideoUrl: input.videoProof.rawUrl }
            : { playerBVideoUrl: input.videoProof.rawUrl }),
          confirmDeadlineAt: null,
          confirmTimerPaused: true,
          submittedAt: input.now,
          completedAt: input.now,
        },
      });

      if (updated.count !== 1) {
        return { claimed: false };
      }

      await tx.matchProofSubmission.create({
        data: {
          matchId: input.matchId,
          guildId: input.guildId,
          submittedByDiscordId: input.submittedByDiscordId,
          videoUrl: input.videoProof.rawUrl,
          videoUrlNormalized: input.videoProof.normalizedUrl,
          host: input.videoProof.host,
        },
      });

      const match = await tx.match.findUniqueOrThrow({
        where: { id: input.matchId },
      });
      return { claimed: true, match };
    });
  }
}
