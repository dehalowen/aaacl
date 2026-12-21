import type {
  OAuthVerificationState,
  PlayerProfile,
  Prisma,
  StaffAuditLog,
} from '@prisma/client';
import {
  ConflictError,
  DomainError,
  ValidationError,
} from '../../src/shared/errors.js';
import type {
  AuditLogStore,
  RecordAuditInput,
} from '../../src/modules/security/audit.service.js';
import type {
  BindVerifiedPlayerInput,
  ConsumedOAuthState,
  CreateOAuthStateInput,
  RecordSecurityFlagInput,
  VerificationStore,
} from '../../src/modules/verification/verification.store.js';

export class InMemoryAuditStore implements AuditLogStore {
  public entries: StaffAuditLog[] = [];
  private seq = 1;

  async create(entry: RecordAuditInput): Promise<StaffAuditLog> {
    const saved: StaffAuditLog = {
      id: `audit_${this.seq++}`,
      guildId: entry.guildId,
      actorDiscordId: entry.actorDiscordId,
      actorRoleLevel: entry.actorRoleLevel,
      action: entry.action,
      isPenaltyAction: entry.isPenaltyAction ?? false,
      targetDiscordId: entry.targetDiscordId ?? null,
      targetEntityId: entry.targetEntityId ?? null,
      reason: entry.reason,
      allowed: entry.allowed,
      metadataJson: (entry.metadata ?? null) as Prisma.JsonValue,
      createdAt: new Date(),
    };
    this.entries.push(saved);
    return saved;
  }

  async countRecentAllowedPenalties(): Promise<number> {
    return 0;
  }
}

export class InMemoryVerificationStore implements VerificationStore {
  public oauthStates = new Map<string, OAuthVerificationState>();
  public profiles = new Map<string, PlayerProfile>();
  public securityFlags: RecordSecurityFlagInput[] = [];
  private seq = 1;

  private profileKey(guildId: string, discordId: string): string {
    return `${guildId}:${discordId}`;
  }

  async createOAuthState(
    input: CreateOAuthStateInput,
  ): Promise<OAuthVerificationState> {
    const row: OAuthVerificationState = {
      id: `oauth_${this.seq++}`,
      sessionTokenHash: input.sessionTokenHash,
      stateHash: input.stateHash,
      nonceHash: input.nonceHash,
      codeVerifierEncrypted: input.codeVerifierEncrypted,
      statePayloadEncrypted: input.statePayloadEncrypted,
      csrfTokenHash: null,
      guildId: input.guildId,
      discordId: input.discordId,
      status: 'PENDING',
      expiresAt: input.expiresAt,
      consumedAt: null,
      createdAt: new Date(),
    };
    this.oauthStates.set(row.id, row);
    return { ...row };
  }

  async findOAuthStateBySessionHash(
    sessionTokenHash: string,
  ): Promise<OAuthVerificationState | null> {
    for (const row of this.oauthStates.values()) {
      if (row.sessionTokenHash === sessionTokenHash) {
        return { ...row };
      }
    }
    return null;
  }

  async consumeOAuthStateByStateHash(
    stateHash: string,
    now: Date,
  ): Promise<ConsumedOAuthState> {
    let target: OAuthVerificationState | undefined;
    for (const row of this.oauthStates.values()) {
      if (row.stateHash === stateHash) {
        target = row;
        break;
      }
    }

    if (!target) {
      throw new ValidationError('Invalid or unknown OAuth verification state.');
    }

    if (target.status === 'CONSUMED' || target.consumedAt !== null) {
      throw new ConflictError(
        'This verification session has already been used.',
        'OAUTH_STATE_REPLAY',
      );
    }

    if (target.status === 'EXPIRED' || target.expiresAt <= now) {
      target.status = 'EXPIRED';
      target.codeVerifierEncrypted = null;
      target.statePayloadEncrypted = null;
      throw new DomainError(
        'OAUTH_STATE_EXPIRED',
        'This verification session has expired. Please run /verify again.',
        410,
      );
    }

    if (!target.codeVerifierEncrypted) {
      throw new ConflictError(
        'Verification PKCE state was already consumed.',
        'OAUTH_STATE_REPLAY',
      );
    }

    // Synchronous atomic state transition + PKCE wipe BEFORE returning
    const encryptedVerifier = target.codeVerifierEncrypted;
    target.status = 'CONSUMED';
    target.consumedAt = now;
    target.codeVerifierEncrypted = null;
    target.statePayloadEncrypted = null;

    return {
      id: target.id,
      guildId: target.guildId,
      discordId: target.discordId,
      nonceHash: target.nonceHash,
      codeVerifierEncrypted: encryptedVerifier,
    };
  }

  async findPlayerProfile(
    guildId: string,
    discordId: string,
  ): Promise<PlayerProfile | null> {
    const found = this.profiles.get(this.profileKey(guildId, discordId));
    return found ? { ...found } : null;
  }

  async bindRobloxAccountTx(
    input: BindVerifiedPlayerInput,
  ): Promise<
    | { ok: true; profile: PlayerProfile }
    | { ok: false; conflictDiscordId: string }
  > {
    for (const existing of this.profiles.values()) {
      if (
        existing.guildId === input.guildId &&
        existing.robloxUserId === input.robloxUserId &&
        existing.discordId !== input.discordId
      ) {
        return { ok: false, conflictDiscordId: existing.discordId };
      }
    }

    const key = this.profileKey(input.guildId, input.discordId);
    const prev = this.profiles.get(key);
    const now = input.now;

    const saved: PlayerProfile = {
      id: prev?.id ?? `prof_${this.seq++}`,
      guildId: input.guildId,
      discordId: input.discordId,
      robloxUserId: input.robloxUserId,
      robloxUsername: input.robloxUsername,
      robloxDisplayName: input.robloxDisplayName,
      robloxAvatarUrl: input.robloxAvatarUrl ?? prev?.robloxAvatarUrl ?? null,
      robloxAccountCreatedAt: input.robloxAccountCreatedAt,
      isVerified: !input.markUnderageBlocked,
      verifiedAt: input.markUnderageBlocked ? null : now,
      underageFlagged: input.markUnderageBlocked,
      unlinkedAt: prev?.unlinkedAt ?? null,
      relinkCooldownUntil: null,
      verificationOverriddenBy: prev?.verificationOverriddenBy ?? null,
      verificationOverrideReason: prev?.verificationOverrideReason ?? null,
      verificationOverriddenAt: prev?.verificationOverriddenAt ?? null,
      elo: prev?.elo ?? 1000,
      peakElo: prev?.peakElo ?? 1000,
      currentRankCode: prev?.currentRankCode ?? 'RANK_4_IMPROVING',
      peakRankCode: prev?.peakRankCode ?? 'RANK_4_IMPROVING',
      rankedMatchesPlayed: prev?.rankedMatchesPlayed ?? 0,
      wins: prev?.wins ?? 0,
      losses: prev?.losses ?? 0,
      draws: prev?.draws ?? 0,
      battleWins: prev?.battleWins ?? 0,
      battleLosses: prev?.battleLosses ?? 0,
      currentWinStreak: prev?.currentWinStreak ?? 0,
      bestWinStreak: prev?.bestWinStreak ?? 0,
      streakStartedAt: prev?.streakStartedAt ?? null,
      lastStreakBrokenByDiscordId: prev?.lastStreakBrokenByDiscordId ?? null,
      kingslayerCount: prev?.kingslayerCount ?? 0,
      lastKingslayerAt: prev?.lastKingslayerAt ?? null,
      lastMatchAt: prev?.lastMatchAt ?? null,
      region: prev?.region ?? null,
      regionMode: prev?.regionMode ?? 'BALANCED',
      regionUpdatedAt: prev?.regionUpdatedAt ?? null,
      createdAt: prev?.createdAt ?? now,
      updatedAt: now,
    };

    this.profiles.set(key, saved);
    return { ok: true, profile: { ...saved } };
  }

  async unlinkPlayerAccount(
    guildId: string,
    discordId: string,
    now: Date,
    relinkCooldownUntil: Date | null,
  ): Promise<PlayerProfile> {
    const key = this.profileKey(guildId, discordId);
    const prev = this.profiles.get(key);
    if (!prev) {
      throw new Error('Profile not found');
    }
    const updated: PlayerProfile = {
      ...prev,
      robloxUserId: null,
      robloxUsername: null,
      robloxDisplayName: null,
      robloxAccountCreatedAt: null,
      isVerified: false,
      verifiedAt: null,
      underageFlagged: false,
      unlinkedAt: now,
      relinkCooldownUntil,
      verificationOverriddenBy: null,
      verificationOverrideReason: null,
      verificationOverriddenAt: null,
      updatedAt: now,
    };
    this.profiles.set(key, updated);
    return { ...updated };
  }

  async approveUnderageOverride(
    guildId: string,
    discordId: string,
    founderDiscordId: string,
    reason: string,
    now: Date,
  ): Promise<PlayerProfile> {
    const key = this.profileKey(guildId, discordId);
    const prev = this.profiles.get(key);
    if (!prev) {
      throw new Error('Profile not found');
    }
    const updated: PlayerProfile = {
      ...prev,
      isVerified: true,
      underageFlagged: false,
      verifiedAt: now,
      verificationOverriddenBy: founderDiscordId,
      verificationOverrideReason: reason,
      verificationOverriddenAt: now,
      updatedAt: now,
    };
    this.profiles.set(key, updated);
    return { ...updated };
  }

  async clearRelinkCooldown(
    guildId: string,
    discordId: string,
  ): Promise<PlayerProfile> {
    const key = this.profileKey(guildId, discordId);
    const prev = this.profiles.get(key);
    if (!prev) {
      throw new Error('Profile not found');
    }
    const updated: PlayerProfile = {
      ...prev,
      relinkCooldownUntil: null,
      updatedAt: new Date(),
    };
    this.profiles.set(key, updated);
    return { ...updated };
  }

  async recordSecurityFlag(input: RecordSecurityFlagInput): Promise<void> {
    this.securityFlags.push(input);
  }
}
