import type {
  IntegrityFlag,
  IntegrityFlagStatus,
  Match,
  PairLock,
  QueueBan,
  Ticket,
} from '@prisma/client';
import {
  AuthorizationError,
  ConflictError,
  NotFoundError,
  ValidationError,
} from '../../shared/errors.js';
import type { StaffAuditService } from '../security/audit.service.js';
import type {
  ActorIdentity,
  RbacGuildPolicy,
  RbacService,
} from '../security/rbac.service.js';
import type { JobSchedulerService } from '../scheduler/job-scheduler.service.js';
import { parseThreeRoundScoreString } from '../elo/aacl-elo-calculator.js';
import type {
  ApplyRankedMatchOutcomeResult,
  EloService,
  PlayerEloSummary,
} from '../elo/elo.service.js';
import { buildConfirmTimeoutDedupeKey } from '../matches/matchmaking.service.js';
import type { IntegrityService } from '../integrity/integrity.service.js';
import type {
  ModerationStore,
  OpponentFrequencyStat,
} from './moderation.store.js';

export interface ModerationGuildPolicy {
  guildId: string;
  leaverQueueBanMinutes: number;
  rbacPolicy: RbacGuildPolicy;
}

export type TargetRoleResolver = (
  guildId: string,
  discordId: string,
) => Promise<readonly string[]>;

export type MatchResolveAction =
  | 'enforce_score'
  | 'void'
  | 'void_completed'
  | 'forfeit_a'
  | 'forfeit_b';

export interface MatchResolvedResult {
  match: Match;
  action: MatchResolveAction;
  eloOutcome?: ApplyRankedMatchOutcomeResult;
  reversal?: {
    revertedDeltaA: number;
    revertedDeltaB: number;
    eloAfterA: number;
    eloAfterB: number;
  };
  queueBan?: QueueBan;
  ticketsClosed: number;
}

export interface PlayerInvestigationDossier {
  summary: PlayerEloSummary;
  frequentOpponents: OpponentFrequencyStat[];
  queueBans: QueueBan[];
  activePairLocks: PairLock[];
  integrityFlags: IntegrityFlag[];
  tickets: Ticket[];
}

export class ModerationService {
  constructor(
    private readonly store: ModerationStore,
    private readonly eloService: EloService,
    private readonly integrityService: IntegrityService,
    private readonly scheduler: JobSchedulerService,
    private readonly rbacService: RbacService,
    private readonly auditService: StaffAuditService,
    private readonly loadPolicy: (guildId: string) => Promise<ModerationGuildPolicy>,
    private readonly resolveTargetRoleIds: TargetRoleResolver = async () => [],
  ) {}

  async autocompleteReviewableMatches(
    guildId: string,
    query: string,
  ): Promise<Array<{ name: string; value: string }>> {
    const matches = await this.store.listReviewableMatches(guildId, 25);
    const q = query.trim().toLowerCase();
    return matches
      .filter(
        (m) =>
          q.length === 0 ||
          m.matchCode.includes(q) ||
          m.abilityName.toLowerCase().includes(q),
      )
      .slice(0, 25)
      .map((m) => ({
        name: `${m.matchCode} | ${m.abilityName} (${m.status.toLowerCase()})`.slice(0, 100),
        value: m.matchCode.slice(0, 100),
      }));
  }

  async resolveMatch(params: {
    guildId: string;
    actor: ActorIdentity;
    isGuildOwner?: boolean;
    matchCode: string;
    action: MatchResolveAction;
    reason: string;
    scoreInput?: string | null;
    winnerDiscordId?: string | null;
    queueBanHours?: number | null;
    now?: Date;
    clipReviewStatus?: string;
    clipVerifiedByDiscordId?: string;
  }): Promise<MatchResolvedResult> {
    const now = params.now ?? new Date();
    const policy = await this.loadPolicy(params.guildId);
    const resolvedLevel = this.rbacService.resolveRoleLevel(
      policy.rbacPolicy,
      params.actor,
    );
    const actorLevel = params.isGuildOwner
      ? 'FOUNDER'
      : await this.rbacService.assertAccessLevel(
          policy.rbacPolicy,
          params.actor,
          'MODERATOR',
          `match-resolve:${params.action}`,
        );
    const sanitizedReason = this.rbacService.assertMandatoryReason(params.reason);

    const match = await this.store.findMatchByCode(
      params.guildId,
      params.matchCode,
    );
    if (!match) {
      throw new NotFoundError('couldnt find that match id', 'MATCH_NOT_FOUND');
    }

    // Conflict-of-interest protection: non-Owner/non-Founder moderators cannot resolve their own matches
    const actorIsParticipant =
      params.actor.discordId === match.playerADiscordId ||
      (match.playerBDiscordId !== null &&
        params.actor.discordId === match.playerBDiscordId);
    if (actorIsParticipant && !params.isGuildOwner && resolvedLevel !== 'FOUNDER') {
      await this.auditService.record({
        guildId: params.guildId,
        actorDiscordId: params.actor.discordId,
        actorRoleLevel: this.rbacService.toStaffRoleLevel(actorLevel),
        action: `match-resolve:${params.action}`,
        targetEntityId: match.matchCode,
        reason: `Blocked conflict of interest: moderator is a participant (${sanitizedReason})`,
        allowed: false,
        metadata: { matchId: match.id },
      });
      throw new AuthorizationError(
        'you cannot resolve a match you are playing in — ask another moderator or Founder to review it.',
        'MODERATOR_CONFLICT_OF_INTEREST',
      );
    }

    await this.scheduler.cancel(buildConfirmTimeoutDedupeKey(match.id));

    // Void & reverse an already-completed/forfeited match (restores Elo, stats, streak, PairMatchHistory)
    if (
      params.action === 'void_completed' ||
      (params.action === 'void' &&
        (match.status === 'COMPLETED' || match.status === 'FORFEITED'))
    ) {
      if (match.status !== 'COMPLETED' && match.status !== 'FORFEITED') {
        throw new ConflictError(
          `void_completed only applies to completed or forfeited matches (status: ${match.status.toLowerCase()})`,
          'INVALID_MATCH_STATE',
        );
      }

      const reversed = await this.eloService.reverseCompletedMatch({
        guildId: params.guildId,
        matchId: match.id,
        matchCode: match.matchCode,
        actorDiscordId: params.actor.discordId,
        reason: sanitizedReason,
        now,
        clipReviewStatus: params.clipReviewStatus,
        clipVerifiedByDiscordId: params.clipVerifiedByDiscordId,
      });

      const ticketsClosed = await this.store.resolveOpenTicketsForMatch(
        match.id,
        params.actor.discordId,
        `Completed match voided & reversed: ${sanitizedReason}`,
        now,
      );

      await this.auditService.record({
        guildId: params.guildId,
        actorDiscordId: params.actor.discordId,
        actorRoleLevel: this.rbacService.toStaffRoleLevel(actorLevel),
        action: 'match-resolve:void_completed',
        targetEntityId: match.matchCode,
        reason: sanitizedReason,
        allowed: true,
        metadata: {
          matchId: match.id,
          revertedDeltaA: reversed.deltaA,
          revertedDeltaB: reversed.deltaB,
          ticketsClosed,
        },
      });

      return {
        match: reversed.match,
        action: 'void_completed',
        reversal: {
          revertedDeltaA: reversed.deltaA,
          revertedDeltaB: reversed.deltaB,
          eloAfterA: reversed.eloAfterA,
          eloAfterB: reversed.eloAfterB,
        },
        ticketsClosed,
      };
    }

    if (params.action === 'void') {
      const voidableStatuses = [
        'OPEN',
        'IN_PROGRESS',
        'PENDING_CONFIRMATION',
        'DISPUTED',
        'UNDER_REVIEW',
      ] as const;
      if (!voidableStatuses.includes(match.status as (typeof voidableStatuses)[number])) {
        throw new ConflictError(
          `cant void a match with status ${match.status.toLowerCase()}`,
          'INVALID_MATCH_STATE',
        );
      }

      const updated = await this.store.updateMatchResolved({
        matchId: match.id,
        expectedStatuses: [...voidableStatuses],
        status: 'CANCELLED',
        now,
      });

      const ticketsClosed = await this.store.resolveOpenTicketsForMatch(
        match.id,
        params.actor.discordId,
        `Match voided: ${sanitizedReason}`,
        now,
      );

      await this.auditService.record({
        guildId: params.guildId,
        actorDiscordId: params.actor.discordId,
        actorRoleLevel: this.rbacService.toStaffRoleLevel(actorLevel),
        action: 'match-resolve:void',
        targetEntityId: match.matchCode,
        reason: sanitizedReason,
        allowed: true,
        metadata: { matchId: match.id, ticketsClosed },
      });

      return { match: updated, action: 'void', ticketsClosed };
    }

    if (!match.playerBDiscordId) {
      throw new ConflictError(
        'match has no opponent yet — use void instead',
        'INVALID_MATCH_STATE',
      );
    }

    const resolvableStatuses = [
      'IN_PROGRESS',
      'PENDING_CONFIRMATION',
      'DISPUTED',
      'UNDER_REVIEW',
    ] as const;
    if (
      !resolvableStatuses.includes(
        match.status as (typeof resolvableStatuses)[number],
      )
    ) {
      throw new ConflictError(
        `cant resolve a match with status ${match.status.toLowerCase()}`,
        'INVALID_MATCH_STATE',
      );
    }

    if (params.action === 'enforce_score') {
      if (!params.scoreInput) {
        throw new ValidationError(
          'provide a valid 3-round score (3-0, 2.5-0.5, 2-1, or 1.5-1.5)',
        );
      }
      const parsed = parseThreeRoundScoreString(params.scoreInput);
      const isDraw = parsed.pointsA === parsed.pointsB;

      let pointsA: number;
      let pointsB: number;
      let winnerDiscordId: string | null = null;

      if (isDraw) {
        throw new ValidationError(
          'Draws are disabled in AAL. Replay double-KO rounds until a player wins.',
        );
      } else {
        if (!params.winnerDiscordId) {
          throw new ValidationError('pick which player won to enforce the score');
        }
        if (
          params.winnerDiscordId !== match.playerADiscordId &&
          params.winnerDiscordId !== match.playerBDiscordId
        ) {
          throw new ValidationError('winner has to be one of the 2 match players');
        }
        winnerDiscordId = params.winnerDiscordId;
        const high = Math.max(parsed.pointsA, parsed.pointsB);
        const low = Math.min(parsed.pointsA, parsed.pointsB);
        pointsA = winnerDiscordId === match.playerADiscordId ? high : low;
        pointsB = winnerDiscordId === match.playerADiscordId ? low : high;
      }

      let eloOutcome: ApplyRankedMatchOutcomeResult;
      let updated: Match;

      if (this.eloService.supportsAtomicMatchClaim()) {
        const atomic = await this.eloService.applyMatchOutcomeWithAtomicClaim({
          input: {
            guildId: params.guildId,
            matchId: match.id,
            matchCode: match.matchCode,
            playerADiscordId: match.playerADiscordId,
            playerBDiscordId: match.playerBDiscordId,
            pointsA,
            pointsB,
            priorMatches24h: match.priorMatches24h,
            actorDiscordId: params.actor.discordId,
            note: `Referee resolved (${pointsA}-${pointsB}): ${sanitizedReason}`,
            now,
          },
          expectedStatuses: [...resolvableStatuses],
          nextStatus: 'COMPLETED',
          matchUpdate: {
            pointsA,
            pointsB,
            winnerDiscordId,
            resultSource: 'REFEREE_RESOLVED',
            confirmTimerPaused: false,
            completedAt: now,
          },
        });
        if (!atomic.claimed) {
          throw new ConflictError(
            'this match was already resolved or changed state',
            'MATCH_ALREADY_RESOLVED',
          );
        }
        eloOutcome = atomic.eloOutcome;
        updated = atomic.match;
      } else {
        eloOutcome = await this.eloService.applyRankedMatchOutcome({
          guildId: params.guildId,
          matchId: match.id,
          matchCode: match.matchCode,
          playerADiscordId: match.playerADiscordId,
          playerBDiscordId: match.playerBDiscordId,
          pointsA,
          pointsB,
          priorMatches24h: match.priorMatches24h,
          actorDiscordId: params.actor.discordId,
          note: `Referee resolved (${pointsA}-${pointsB}): ${sanitizedReason}`,
          now,
        });

        updated = await this.store.updateMatchResolved({
          matchId: match.id,
          expectedStatuses: [...resolvableStatuses],
          status: 'COMPLETED',
          pointsA,
          pointsB,
          winnerDiscordId,
          playerAEloAfter: eloOutcome.eloAfterA,
          playerBEloAfter: eloOutcome.eloAfterB,
          playerAEloDelta: eloOutcome.deltaA,
          playerBEloDelta: eloOutcome.deltaB,
          now,
        });
      }

      const ticketsClosed = await this.store.resolveOpenTicketsForMatch(
        match.id,
        params.actor.discordId,
        `Score enforced (${pointsA}-${pointsB}): ${sanitizedReason}`,
        now,
      );

      await this.auditService.record({
        guildId: params.guildId,
        actorDiscordId: params.actor.discordId,
        actorRoleLevel: this.rbacService.toStaffRoleLevel(actorLevel),
        action: 'match-resolve:enforce_score',
        targetEntityId: match.matchCode,
        reason: sanitizedReason,
        allowed: true,
        metadata: {
          matchId: match.id,
          pointsA,
          pointsB,
          winnerDiscordId,
          deltaA: eloOutcome.deltaA,
          deltaB: eloOutcome.deltaB,
        },
      });

      return {
        match: updated,
        action: 'enforce_score',
        eloOutcome,
        ticketsClosed,
      };
    }

    // forfeit_a or forfeit_b
    const offenderIsA = params.action === 'forfeit_a';
    const offenderDiscordId = offenderIsA
      ? match.playerADiscordId
      : match.playerBDiscordId;
    const winnerDiscordId = offenderIsA
      ? match.playerBDiscordId
      : match.playerADiscordId;

    const targetRoles = await this.resolveTargetRoleIds(
      params.guildId,
      offenderDiscordId,
    );

    // Zero-Trust sanction guard: protects Founders, equal/higher staff, self, and enforces hourly mod limit
    await this.rbacService.assertCanSanctionTarget({
      policy: policy.rbacPolicy,
      actor: params.actor,
      target: { discordId: offenderDiscordId, roleIds: targetRoles },
      action: `match-resolve:${params.action}`,
      reason: sanitizedReason,
      isPenaltyAction: true,
      targetEntityId: match.matchCode,
      now,
    });

    const pointsA = offenderIsA ? 0 : 3;
    const pointsB = offenderIsA ? 3 : 0;

    let eloOutcome: ApplyRankedMatchOutcomeResult;
    let updated: Match;

    if (this.eloService.supportsAtomicMatchClaim()) {
      const atomic = await this.eloService.applyMatchOutcomeWithAtomicClaim({
        input: {
          guildId: params.guildId,
          matchId: match.id,
          matchCode: match.matchCode,
          playerADiscordId: match.playerADiscordId,
          playerBDiscordId: match.playerBDiscordId,
          pointsA,
          pointsB,
          priorMatches24h: match.priorMatches24h,
          forfeitOffenderDiscordId: offenderDiscordId,
          actorDiscordId: params.actor.discordId,
          note: `Referee forfeit (${params.action}): ${sanitizedReason}`,
          now,
        },
        expectedStatuses: [...resolvableStatuses],
        nextStatus: 'FORFEITED',
        matchUpdate: {
          pointsA,
          pointsB,
          winnerDiscordId,
          resultSource: 'REFEREE_RESOLVED',
          confirmTimerPaused: false,
          completedAt: now,
        },
      });
      if (!atomic.claimed) {
        throw new ConflictError(
          'this match was already resolved or changed state',
          'MATCH_ALREADY_RESOLVED',
        );
      }
      eloOutcome = atomic.eloOutcome;
      updated = atomic.match;
    } else {
      eloOutcome = await this.eloService.applyRankedMatchOutcome({
        guildId: params.guildId,
        matchId: match.id,
        matchCode: match.matchCode,
        playerADiscordId: match.playerADiscordId,
        playerBDiscordId: match.playerBDiscordId,
        pointsA,
        pointsB,
        priorMatches24h: match.priorMatches24h,
        forfeitOffenderDiscordId: offenderDiscordId,
        actorDiscordId: params.actor.discordId,
        note: `Referee forfeit (${params.action}): ${sanitizedReason}`,
        now,
      });

      updated = await this.store.updateMatchResolved({
        matchId: match.id,
        expectedStatuses: [...resolvableStatuses],
        status: 'FORFEITED',
        pointsA,
        pointsB,
        winnerDiscordId,
        playerAEloAfter: eloOutcome.eloAfterA,
        playerBEloAfter: eloOutcome.eloAfterB,
        playerAEloDelta: eloOutcome.deltaA,
        playerBEloDelta: eloOutcome.deltaB,
        now,
      });
    }

    const banMinutes =
      params.queueBanHours && params.queueBanHours > 0
        ? Math.round(params.queueBanHours * 60)
        : policy.leaverQueueBanMinutes;

    const queueBan = await this.store.createQueueBan({
      guildId: params.guildId,
      targetDiscordId: offenderDiscordId,
      issuedByDiscordId: params.actor.discordId,
      reason: `Match ${match.matchCode} forfeit: ${sanitizedReason}`,
      matchId: match.id,
      expiresAt: new Date(now.getTime() + banMinutes * 60_000),
    });

    const ticketsClosed = await this.store.resolveOpenTicketsForMatch(
      match.id,
      params.actor.discordId,
      `Forfeit applied to <@${offenderDiscordId}>: ${sanitizedReason}`,
      now,
    );

    await this.auditService.record({
      guildId: params.guildId,
      actorDiscordId: params.actor.discordId,
      actorRoleLevel: this.rbacService.toStaffRoleLevel(actorLevel),
      action: `match-resolve:${params.action}`,
      isPenaltyAction: true,
      targetDiscordId: offenderDiscordId,
      targetEntityId: match.matchCode,
      reason: sanitizedReason,
      allowed: true,
      metadata: {
        matchId: match.id,
        winnerDiscordId,
        queueBanId: queueBan.id,
        banMinutes,
        deltaA: eloOutcome.deltaA,
        deltaB: eloOutcome.deltaB,
        burnedA: eloOutcome.burnedPenaltyA,
        burnedB: eloOutcome.burnedPenaltyB,
      },
    });

    return {
      match: updated,
      action: params.action,
      eloOutcome,
      queueBan,
      ticketsClosed,
    };
  }

  async issueQueueBan(params: {
    guildId: string;
    actor: ActorIdentity;
    targetDiscordId: string;
    durationHours: number;
    reason: string;
    now?: Date;
  }): Promise<QueueBan> {
    const now = params.now ?? new Date();
    if (
      !Number.isFinite(params.durationHours) ||
      params.durationHours <= 0 ||
      params.durationHours > 24 * 90
    ) {
      throw new ValidationError('duration_hours has to be between 1 and 2160');
    }

    const policy = await this.loadPolicy(params.guildId);
    const targetRoles = await this.resolveTargetRoleIds(
      params.guildId,
      params.targetDiscordId,
    );

    const check = await this.rbacService.assertCanSanctionTarget({
      policy: policy.rbacPolicy,
      actor: params.actor,
      target: { discordId: params.targetDiscordId, roleIds: targetRoles },
      action: 'queue-ban',
      reason: params.reason,
      isPenaltyAction: true,
      now,
    });

    const expiresAt = new Date(
      now.getTime() + Math.round(params.durationHours * 60 * 60_000),
    );

    const ban = await this.store.createQueueBan({
      guildId: params.guildId,
      targetDiscordId: params.targetDiscordId,
      issuedByDiscordId: params.actor.discordId,
      reason: check.sanitizedReason,
      expiresAt,
    });

    await this.auditService.record({
      guildId: params.guildId,
      actorDiscordId: params.actor.discordId,
      actorRoleLevel: check.actorLevel,
      action: 'queue-ban',
      isPenaltyAction: true,
      targetDiscordId: params.targetDiscordId,
      targetEntityId: ban.id,
      reason: check.sanitizedReason,
      allowed: true,
      metadata: {
        durationHours: params.durationHours,
        expiresAt: expiresAt.toISOString(),
      },
    });

    return ban;
  }

  async revokeQueueBan(params: {
    guildId: string;
    actor: ActorIdentity;
    targetDiscordId: string;
    reason: string;
    now?: Date;
  }): Promise<number> {
    const now = params.now ?? new Date();
    const policy = await this.loadPolicy(params.guildId);
    const level = await this.rbacService.assertAccessLevel(
      policy.rbacPolicy,
      params.actor,
      'MODERATOR',
      'queue-unban',
    );
    const sanitizedReason = this.rbacService.assertMandatoryReason(params.reason);

    const revokedCount = await this.store.revokeActiveQueueBans({
      guildId: params.guildId,
      targetDiscordId: params.targetDiscordId,
      revokedByDiscordId: params.actor.discordId,
      revokeReason: sanitizedReason,
      now,
    });

    await this.auditService.record({
      guildId: params.guildId,
      actorDiscordId: params.actor.discordId,
      actorRoleLevel: this.rbacService.toStaffRoleLevel(level),
      action: 'queue-unban',
      targetDiscordId: params.targetDiscordId,
      reason: sanitizedReason,
      allowed: true,
      metadata: { revokedCount },
    });

    return revokedCount;
  }

  async createPairLock(params: {
    guildId: string;
    actor: ActorIdentity;
    playerADiscordId: string;
    playerBDiscordId: string;
    days: number;
    reason: string;
    now?: Date;
  }): Promise<PairLock> {
    const now = params.now ?? new Date();
    if (params.playerADiscordId === params.playerBDiscordId) {
      throw new ValidationError('pick two different players to pair lock');
    }
    if (!Number.isInteger(params.days) || params.days < 1 || params.days > 90) {
      throw new ValidationError('days has to be a whole number from 1 to 90');
    }

    const policy = await this.loadPolicy(params.guildId);
    const [rolesA, rolesB] = await Promise.all([
      this.resolveTargetRoleIds(params.guildId, params.playerADiscordId),
      this.resolveTargetRoleIds(params.guildId, params.playerBDiscordId),
    ]);

    // Check sanction eligibility on both players (checks Founder/equal-staff/self/rate limit)
    const checkA = await this.rbacService.assertCanSanctionTarget({
      policy: policy.rbacPolicy,
      actor: params.actor,
      target: { discordId: params.playerADiscordId, roleIds: rolesA },
      action: 'pair-lock',
      reason: params.reason,
      isPenaltyAction: true,
      now,
    });
    await this.rbacService.assertCanSanctionTarget({
      policy: policy.rbacPolicy,
      actor: params.actor,
      target: { discordId: params.playerBDiscordId, roleIds: rolesB },
      action: 'pair-lock',
      reason: params.reason,
      isPenaltyAction: false, // already checked rate limit above
      now,
    });

    const expiresAt = new Date(now.getTime() + params.days * 86_400_000);
    const lock = await this.store.createPairLock({
      guildId: params.guildId,
      playerADiscordId: params.playerADiscordId,
      playerBDiscordId: params.playerBDiscordId,
      issuedByDiscordId: params.actor.discordId,
      reason: checkA.sanitizedReason,
      expiresAt,
    });

    await this.auditService.record({
      guildId: params.guildId,
      actorDiscordId: params.actor.discordId,
      actorRoleLevel: checkA.actorLevel,
      action: 'pair-lock',
      isPenaltyAction: true,
      targetDiscordId: params.playerADiscordId,
      targetEntityId: lock.id,
      reason: checkA.sanitizedReason,
      allowed: true,
      metadata: {
        playerADiscordId: params.playerADiscordId,
        playerBDiscordId: params.playerBDiscordId,
        days: params.days,
      },
    });

    return lock;
  }

  async revokePairLock(params: {
    guildId: string;
    actor: ActorIdentity;
    playerADiscordId: string;
    playerBDiscordId: string;
    reason: string;
    now?: Date;
  }): Promise<number> {
    const now = params.now ?? new Date();
    const policy = await this.loadPolicy(params.guildId);
    const level = await this.rbacService.assertAccessLevel(
      policy.rbacPolicy,
      params.actor,
      'MODERATOR',
      'pair-unlock',
    );
    const sanitizedReason = this.rbacService.assertMandatoryReason(params.reason);

    const count = await this.store.revokeActivePairLocks({
      guildId: params.guildId,
      playerADiscordId: params.playerADiscordId,
      playerBDiscordId: params.playerBDiscordId,
      revokedByDiscordId: params.actor.discordId,
      revokeReason: sanitizedReason,
      now,
    });

    await this.auditService.record({
      guildId: params.guildId,
      actorDiscordId: params.actor.discordId,
      actorRoleLevel: this.rbacService.toStaffRoleLevel(level),
      action: 'pair-unlock',
      targetDiscordId: params.playerADiscordId,
      reason: sanitizedReason,
      allowed: true,
      metadata: {
        playerADiscordId: params.playerADiscordId,
        playerBDiscordId: params.playerBDiscordId,
        revokedCount: count,
      },
    });

    return count;
  }

  async listAlerts(params: {
    guildId: string;
    actor: ActorIdentity;
    status?: IntegrityFlagStatus;
  }): Promise<IntegrityFlag[]> {
    const policy = await this.loadPolicy(params.guildId);
    await this.rbacService.assertAccessLevel(
      policy.rbacPolicy,
      params.actor,
      'MODERATOR',
      'alerts',
    );
    return this.integrityService.listAlerts(params.guildId, params.status, 20);
  }

  async resolveAlert(params: {
    guildId: string;
    actor: ActorIdentity;
    alertId: string;
    status: 'REVIEWED' | 'DISMISSED' | 'ACTIONED';
    note: string;
    now?: Date;
  }): Promise<IntegrityFlag> {
    const now = params.now ?? new Date();
    const policy = await this.loadPolicy(params.guildId);
    const level = await this.rbacService.assertAccessLevel(
      policy.rbacPolicy,
      params.actor,
      'MODERATOR',
      'alert-resolve',
    );
    const sanitizedNote = this.rbacService.assertMandatoryReason(params.note);

    const existing = await this.integrityService.findFlagById(params.alertId);
    if (!existing || existing.guildId !== params.guildId) {
      throw new NotFoundError('couldnt find that alert id', 'ALERT_NOT_FOUND');
    }

    const updated = await this.integrityService.resolveAlertRecord(
      existing.id,
      params.status,
      params.actor.discordId,
      sanitizedNote,
      now,
    );

    await this.auditService.record({
      guildId: params.guildId,
      actorDiscordId: params.actor.discordId,
      actorRoleLevel: this.rbacService.toStaffRoleLevel(level),
      action: 'alert-resolve',
      targetDiscordId: existing.primaryDiscordId,
      targetEntityId: existing.id,
      reason: sanitizedNote,
      allowed: true,
      metadata: { flagType: existing.flagType, newStatus: params.status },
    });

    return updated;
  }

  async investigatePlayer(params: {
    guildId: string;
    actor: ActorIdentity;
    targetDiscordId: string;
    now?: Date;
  }): Promise<PlayerInvestigationDossier> {
    const now = params.now ?? new Date();
    const policy = await this.loadPolicy(params.guildId);
    await this.rbacService.assertAccessLevel(
      policy.rbacPolicy,
      params.actor,
      'MODERATOR',
      'player-investigate',
    );

    const since24h = new Date(now.getTime() - 24 * 60 * 60_000);
    const since7d = new Date(now.getTime() - 7 * 86_400_000);

    const [summary, records] = await Promise.all([
      this.eloService.getPlayerEloSummary(
        params.guildId,
        params.targetDiscordId,
        now,
      ),
      this.store.getPlayerInvestigationRecords({
        guildId: params.guildId,
        discordId: params.targetDiscordId,
        since24h,
        since7d,
        now,
      }),
    ]);

    return {
      summary,
      ...records,
    };
  }

  async applyClanJumpingPenalty(params: {
    guildId: string;
    actor: ActorIdentity;
    targetDiscordId: string;
    reason: string;
    permanent?: boolean;
    now?: Date;
  }): Promise<{
    eloBefore: number;
    eloAfter: number;
    eloDelta: number;
    queueBan: QueueBan;
    permanent: boolean;
  }> {
    const now = params.now ?? new Date();
    const permanent = params.permanent ?? false;
    const policy = await this.loadPolicy(params.guildId);
    const targetRoles = await this.resolveTargetRoleIds(
      params.guildId,
      params.targetDiscordId,
    );

    const check = await this.rbacService.assertCanSanctionTarget({
      policy: policy.rbacPolicy,
      actor: params.actor,
      target: { discordId: params.targetDiscordId, roleIds: targetRoles },
      action: 'jumping-penalty',
      reason: params.reason,
      isPenaltyAction: true,
      now,
    });

    // -50 elo penalty (burned, never transferred)
    const eloRes = await this.eloService.applyPenaltyEloDelta({
      guildId: params.guildId,
      actorDiscordId: params.actor.discordId,
      targetDiscordId: params.targetDiscordId,
      delta: -50,
      reason: `CLAN_JUMPING penalty: ${check.sanitizedReason}`,
    });

    // 7d ban by default, or 10-year (permanent league) queue ban when permanent: true
    const banDays = permanent ? 3650 : 7;
    const expiresAt = new Date(now.getTime() + banDays * 86_400_000);

    const queueBan = await this.store.createQueueBan({
      guildId: params.guildId,
      targetDiscordId: params.targetDiscordId,
      issuedByDiscordId: params.actor.discordId,
      reason: `CLAN_JUMPING (${permanent ? 'permanent' : '7d'}): ${check.sanitizedReason}`,
      expiresAt,
    });

    await this.auditService.record({
      guildId: params.guildId,
      actorDiscordId: params.actor.discordId,
      actorRoleLevel: check.actorLevel,
      action: 'jumping-penalty',
      isPenaltyAction: true,
      targetDiscordId: params.targetDiscordId,
      targetEntityId: queueBan.id,
      reason: check.sanitizedReason,
      allowed: true,
      metadata: {
        eloBefore: eloRes.ledger.eloBefore,
        eloAfter: eloRes.ledger.eloAfter,
        eloDelta: eloRes.ledger.delta,
        banDays,
        permanent,
      },
    });

    return {
      eloBefore: eloRes.ledger.eloBefore,
      eloAfter: eloRes.ledger.eloAfter,
      eloDelta: eloRes.ledger.delta,
      queueBan,
      permanent,
    };
  }
}
