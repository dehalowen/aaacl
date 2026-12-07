import type { StaffRoleLevel } from '@prisma/client';
import {
  AuthorizationError,
  RateLimitError,
  ValidationError,
} from '../../shared/errors.js';
import type { StaffAuditService } from './audit.service.js';

export type ResolvedActorLevel = 'FOUNDER' | 'MODERATOR' | 'PLAYER';

export interface RbacGuildPolicy {
  guildId: string;
  founderIds: readonly string[];
  moderatorRoleIds: readonly string[];
  modMaxPenaltiesPerHour: number;
}

export interface ActorIdentity {
  discordId: string;
  roleIds: readonly string[];
}

export interface SanctionCheckInput {
  policy: RbacGuildPolicy;
  actor: ActorIdentity;
  target: ActorIdentity;
  action: string;
  reason: string;
  isPenaltyAction?: boolean;
  targetEntityId?: string | null;
  now?: Date;
}

const MIN_REASON_LENGTH = 5;
const MAX_REASON_LENGTH = 500;
const ONE_HOUR_MS = 60 * 60 * 1000;

export class RbacService {
  constructor(
    private readonly auditService: StaffAuditService,
    private readonly bootstrapFounderIds: readonly string[] = [],
  ) {}

  resolveRoleLevel(
    policy: Pick<RbacGuildPolicy, 'founderIds' | 'moderatorRoleIds'>,
    identity: ActorIdentity,
  ): ResolvedActorLevel {
    if (
      policy.founderIds.includes(identity.discordId) ||
      this.bootstrapFounderIds.includes(identity.discordId)
    ) {
      return 'FOUNDER';
    }

    const modRoleSet = new Set(policy.moderatorRoleIds);
    for (const roleId of identity.roleIds) {
      if (modRoleSet.has(roleId)) {
        return 'MODERATOR';
      }
    }

    return 'PLAYER';
  }

  toStaffRoleLevel(level: ResolvedActorLevel): StaffRoleLevel | null {
    if (level === 'FOUNDER') return 'FOUNDER';
    if (level === 'MODERATOR') return 'MODERATOR';
    return null;
  }

  assertMandatoryReason(reason: string): string {
    const trimmed = reason.trim();
    if (trimmed.length < MIN_REASON_LENGTH) {
      throw new ValidationError(
        `give a reason (at least ${MIN_REASON_LENGTH} chars)`,
      );
    }
    if (trimmed.length > MAX_REASON_LENGTH) {
      throw new ValidationError(
        `reason is too long (max ${MAX_REASON_LENGTH} chars)`,
      );
    }
    return trimmed;
  }

  async assertAccessLevel(
    policy: RbacGuildPolicy,
    actor: ActorIdentity,
    required: 'MODERATOR' | 'FOUNDER',
    action: string,
  ): Promise<ResolvedActorLevel> {
    const level = this.resolveRoleLevel(policy, actor);
    const permitted =
      required === 'FOUNDER'
        ? level === 'FOUNDER'
        : level === 'FOUNDER' || level === 'MODERATOR';

    if (!permitted) {
      await this.auditService.record({
        guildId: policy.guildId,
        actorDiscordId: actor.discordId,
        actorRoleLevel: this.toStaffRoleLevel(level),
        action,
        reason: `Unauthorized attempt to invoke ${required}-only action`,
        allowed: false,
        metadata: { requiredLevel: required, actualLevel: level },
      });
      throw new AuthorizationError(
        required === 'FOUNDER'
          ? 'only founders can run this command'
          : 'only mods/referees and founders can run this command',
        'INSUFFICIENT_STAFF_PERMISSIONS',
      );
    }

    return level;
  }

  async assertCanSanctionTarget(input: SanctionCheckInput): Promise<{
    actorLevel: 'FOUNDER' | 'MODERATOR';
    targetLevel: ResolvedActorLevel;
    sanitizedReason: string;
  }> {
    const {
      policy,
      actor,
      target,
      action,
      reason,
      isPenaltyAction = true,
      targetEntityId = null,
      now = new Date(),
    } = input;

    const actorLevel = this.resolveRoleLevel(policy, actor);
    const targetLevel = this.resolveRoleLevel(policy, target);

    if (actorLevel === 'PLAYER') {
      await this.auditService.record({
        guildId: policy.guildId,
        actorDiscordId: actor.discordId,
        actorRoleLevel: null,
        action,
        isPenaltyAction,
        targetDiscordId: target.discordId,
        targetEntityId,
        reason: reason.trim() || 'Unauthorized staff sanction attempt',
        allowed: false,
        metadata: { deniedCode: 'INSUFFICIENT_STAFF_PERMISSIONS' },
      });
      throw new AuthorizationError(
        'Only AACL Staff can execute sanctions.',
        'INSUFFICIENT_STAFF_PERMISSIONS',
      );
    }

    if (actor.discordId === target.discordId) {
      await this.auditService.record({
        guildId: policy.guildId,
        actorDiscordId: actor.discordId,
        actorRoleLevel: this.toStaffRoleLevel(actorLevel),
        action,
        isPenaltyAction,
        targetDiscordId: target.discordId,
        targetEntityId,
        reason: reason.trim() || 'Attempted self-sanction',
        allowed: false,
        metadata: { deniedCode: 'SELF_SANCTION_FORBIDDEN' },
      });
      throw new AuthorizationError(
        'u cant sanction urself',
        'SELF_SANCTION_FORBIDDEN',
      );
    }

    if (targetLevel === 'FOUNDER') {
      await this.auditService.record({
        guildId: policy.guildId,
        actorDiscordId: actor.discordId,
        actorRoleLevel: this.toStaffRoleLevel(actorLevel),
        action,
        isPenaltyAction,
        targetDiscordId: target.discordId,
        targetEntityId,
        reason: reason.trim() || 'Attempted sanction on Founder',
        allowed: false,
        metadata: {
          deniedCode: 'CANNOT_SANCTION_FOUNDER',
          actorLevel,
          targetLevel,
        },
      });
      throw new AuthorizationError(
        'founders cant be sanctioned through the bot',
        'CANNOT_SANCTION_FOUNDER',
      );
    }

    if (actorLevel === 'MODERATOR' && targetLevel === 'MODERATOR') {
      await this.auditService.record({
        guildId: policy.guildId,
        actorDiscordId: actor.discordId,
        actorRoleLevel: 'MODERATOR',
        action,
        isPenaltyAction,
        targetDiscordId: target.discordId,
        targetEntityId,
        reason: reason.trim() || 'Attempted sanction on equal-rank moderator',
        allowed: false,
        metadata: {
          deniedCode: 'CANNOT_SANCTION_EQUAL_OR_HIGHER_STAFF',
          actorLevel,
          targetLevel,
        },
      });
      throw new AuthorizationError(
        'mods cant sanction equal or higher staff',
        'CANNOT_SANCTION_EQUAL_OR_HIGHER_STAFF',
      );
    }

    const sanitizedReason = this.assertMandatoryReason(reason);

    if (actorLevel === 'MODERATOR' && isPenaltyAction) {
      const recentCount = await this.auditService.countRecentAllowedPenalties(
        policy.guildId,
        actor.discordId,
        ONE_HOUR_MS,
        now,
      );

      if (recentCount >= policy.modMaxPenaltiesPerHour) {
        await this.auditService.record({
          guildId: policy.guildId,
          actorDiscordId: actor.discordId,
          actorRoleLevel: 'MODERATOR',
          action,
          isPenaltyAction: true,
          targetDiscordId: target.discordId,
          targetEntityId,
          reason: sanitizedReason,
          allowed: false,
          metadata: {
            deniedCode: 'MOD_PENALTY_RATE_LIMIT_EXCEEDED',
            recentCount,
            maxPerHour: policy.modMaxPenaltiesPerHour,
          },
        });
        throw new RateLimitError(
          `mod penalty limit hit (${recentCount}/${policy.modMaxPenaltiesPerHour} this hour), ping a founder if its urgent`,
          { recentCount, maxPerHour: policy.modMaxPenaltiesPerHour },
        );
      }
    }

    return {
      actorLevel,
      targetLevel,
      sanitizedReason,
    };
  }
}
