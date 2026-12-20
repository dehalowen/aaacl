import type {
  BannedRobloxAccount,
  IntegrityFlagType,
  IntegritySeverity,
  OAuthVerificationState,
  PlayerProfile,
  Prisma,
  PrismaClient,
} from '@prisma/client';
import {
  ConflictError,
  DomainError,
  ValidationError,
} from '../../shared/errors.js';

export interface CreateOAuthStateInput {
  sessionTokenHash: string;
  stateHash: string;
  nonceHash: string;
  codeVerifierEncrypted: string;
  statePayloadEncrypted: string;
  guildId: string;
  discordId: string;
  expiresAt: Date;
}

export interface ConsumedOAuthState {
  id: string;
  guildId: string;
  discordId: string;
  nonceHash: string;
  codeVerifierEncrypted: string;
}

export interface BindVerifiedPlayerInput {
  guildId: string;
  discordId: string;
  robloxUserId: string;
  robloxUsername: string;
  robloxDisplayName: string;
  robloxAvatarUrl?: string | null;
  robloxAccountCreatedAt: Date;
  markUnderageBlocked: boolean;
  now: Date;
}

export interface GameChallengeRecord {
  id?: string;
  guildId: string;
  discordId: string;
  code: string;
  lastRegeneratedAt: Date;
  expiresAt: Date;
}

export interface RecordSecurityFlagInput {
  guildId: string;
  flagType: IntegrityFlagType;
  severity: IntegritySeverity;
  primaryDiscordId: string;
  secondaryDiscordId?: string | null;
  summary: string;
  metadata: Record<string, unknown>;
}

export interface BioVerificationSessionRecord {
  guildId: string;
  discordId: string;
  robloxUserId: string;
  robloxUsername: string;
  robloxDisplayName: string;
  code: string;
  lastRegeneratedAt: Date;
  expiresAt: Date;
}

export interface VerificationStore {
  createOAuthState(input: CreateOAuthStateInput): Promise<OAuthVerificationState>;
  findOAuthStateBySessionHash(
    sessionTokenHash: string,
  ): Promise<OAuthVerificationState | null>;
  consumeOAuthStateByStateHash(
    stateHash: string,
    now: Date,
  ): Promise<ConsumedOAuthState>;
  upsertBioSession?(
    input: BioVerificationSessionRecord,
  ): Promise<BioVerificationSessionRecord>;
  findBioSession?(
    guildId: string,
    discordId: string,
  ): Promise<BioVerificationSessionRecord | null>;
  consumeBioSessionByCode?(
    code: string,
    now: Date,
  ): Promise<
    | { status: 'CONSUMED'; session: BioVerificationSessionRecord }
    | { status: 'EXPIRED' }
    | { status: 'NOT_FOUND' }
  >;
  deleteBioSession?(guildId: string, discordId: string): Promise<void>;
  upsertGameChallenge?(input: GameChallengeRecord): Promise<GameChallengeRecord>;
  findGameChallenge?(
    guildId: string,
    discordId: string,
  ): Promise<GameChallengeRecord | null>;
  findGameChallengeByCode?(
    code: string,
    guildId?: string,
  ): Promise<GameChallengeRecord | null>;
  deleteGameChallengeById?(id: string): Promise<boolean>;
  consumeGameChallengeByCode?(
    code: string,
    now: Date,
    guildId?: string,
  ): Promise<
    | { status: 'CONSUMED'; session: GameChallengeRecord }
    | { status: 'EXPIRED' }
    | { status: 'NOT_FOUND' }
  >;
  findActiveRobloxBan?(
    guildId: string,
    robloxUserId: string,
    now: Date,
  ): Promise<BannedRobloxAccount | null>;
  banRobloxAccount?(input: {
    guildId: string;
    robloxUserId: string;
    reason: string;
    bannedByDiscordId: string;
    expiresAt: Date | null;
  }): Promise<BannedRobloxAccount>;
  unbanRobloxAccount?(guildId: string, robloxUserId: string): Promise<boolean>;
  listBannedRobloxAccounts?(
    guildId: string,
    now: Date,
  ): Promise<BannedRobloxAccount[]>;
  hasActiveQueueBan?(
    guildId: string,
    discordId: string,
    now: Date,
  ): Promise<boolean>;
  hasActiveMatch?(guildId: string, discordId: string): Promise<boolean>;
  pruneExpiredVerificationRecords?(
    now: Date,
  ): Promise<{ oauthDeleted: number; bioDeleted: number; gameDeleted: number }>;
  findPlayerProfile(
    guildId: string,
    discordId: string,
  ): Promise<PlayerProfile | null>;
  bindRobloxAccountTx(input: BindVerifiedPlayerInput): Promise<
    | { ok: true; profile: PlayerProfile }
    | { ok: false; conflictDiscordId: string }
  >;
  unlinkPlayerAccount(
    guildId: string,
    discordId: string,
    now: Date,
    relinkCooldownUntil: Date | null,
  ): Promise<PlayerProfile>;
  approveUnderageOverride(
    guildId: string,
    discordId: string,
    founderDiscordId: string,
    reason: string,
    now: Date,
  ): Promise<PlayerProfile>;
  clearRelinkCooldown(guildId: string, discordId: string): Promise<PlayerProfile>;
  recordSecurityFlag(input: RecordSecurityFlagInput): Promise<void>;
}

export class PrismaVerificationStore implements VerificationStore {
  constructor(private readonly prisma: PrismaClient) {}

  async createOAuthState(
    input: CreateOAuthStateInput,
  ): Promise<OAuthVerificationState> {
    return this.prisma.oAuthVerificationState.create({
      data: {
        sessionTokenHash: input.sessionTokenHash,
        stateHash: input.stateHash,
        nonceHash: input.nonceHash,
        codeVerifierEncrypted: input.codeVerifierEncrypted,
        statePayloadEncrypted: input.statePayloadEncrypted,
        guildId: input.guildId,
        discordId: input.discordId,
        status: 'PENDING',
        expiresAt: input.expiresAt,
      },
    });
  }

  async findOAuthStateBySessionHash(
    sessionTokenHash: string,
  ): Promise<OAuthVerificationState | null> {
    return this.prisma.oAuthVerificationState.findUnique({
      where: { sessionTokenHash },
    });
  }

  async consumeOAuthStateByStateHash(
    stateHash: string,
    now: Date,
  ): Promise<ConsumedOAuthState> {
    const existing = await this.prisma.oAuthVerificationState.findUnique({
      where: { stateHash },
    });

    if (!existing) {
      throw new ValidationError('Invalid or unknown OAuth verification state.');
    }

    if (existing.status === 'CONSUMED' || existing.consumedAt !== null) {
      throw new ConflictError(
        'This verification session has already been used.',
        'OAUTH_STATE_REPLAY',
      );
    }

    if (existing.status === 'EXPIRED' || existing.expiresAt <= now) {
      await this.prisma.oAuthVerificationState.updateMany({
        where: { id: existing.id, status: 'PENDING' },
        data: {
          status: 'EXPIRED',
          codeVerifierEncrypted: null,
          statePayloadEncrypted: null,
        },
      });
      throw new DomainError(
        'OAUTH_STATE_EXPIRED',
        'This verification session has expired. Please run /verify again.',
        410,
      );
    }

    if (!existing.codeVerifierEncrypted) {
      throw new ConflictError(
        'Verification PKCE state was already consumed.',
        'OAUTH_STATE_REPLAY',
      );
    }

    // Atomic conditional consume + wipe PKCE verifier BEFORE token exchange
    const claimed = await this.prisma.oAuthVerificationState.updateMany({
      where: {
        id: existing.id,
        status: 'PENDING',
        consumedAt: null,
        expiresAt: { gt: now },
      },
      data: {
        status: 'CONSUMED',
        consumedAt: now,
        codeVerifierEncrypted: null,
        statePayloadEncrypted: null,
      },
    });

    if (claimed.count !== 1) {
      throw new ConflictError(
        'This verification callback was already processed (concurrent replay blocked).',
        'OAUTH_STATE_REPLAY',
      );
    }

    return {
      id: existing.id,
      guildId: existing.guildId,
      discordId: existing.discordId,
      nonceHash: existing.nonceHash,
      codeVerifierEncrypted: existing.codeVerifierEncrypted,
    };
  }

  async findPlayerProfile(
    guildId: string,
    discordId: string,
  ): Promise<PlayerProfile | null> {
    return this.prisma.playerProfile.findUnique({
      where: { guildId_discordId: { guildId, discordId } },
    });
  }

  async bindRobloxAccountTx(
    input: BindVerifiedPlayerInput,
  ): Promise<
    | { ok: true; profile: PlayerProfile }
    | { ok: false; conflictDiscordId: string }
  > {
    return this.prisma.$transaction(async (tx) => {
      const conflict = await tx.playerProfile.findFirst({
        where: {
          guildId: input.guildId,
          robloxUserId: input.robloxUserId,
          NOT: { discordId: input.discordId },
        },
        select: { discordId: true },
      });

      if (conflict) {
        return { ok: false, conflictDiscordId: conflict.discordId };
      }

      const profile = await tx.playerProfile.upsert({
        where: {
          guildId_discordId: {
            guildId: input.guildId,
            discordId: input.discordId,
          },
        },
        create: {
          guildId: input.guildId,
          discordId: input.discordId,
          robloxUserId: input.robloxUserId,
          robloxUsername: input.robloxUsername,
          robloxDisplayName: input.robloxDisplayName,
          robloxAvatarUrl: input.robloxAvatarUrl ?? null,
          robloxAccountCreatedAt: input.robloxAccountCreatedAt,
          isVerified: !input.markUnderageBlocked,
          verifiedAt: input.markUnderageBlocked ? null : input.now,
          underageFlagged: input.markUnderageBlocked,
          relinkCooldownUntil: null,
        },
        update: {
          robloxUserId: input.robloxUserId,
          robloxUsername: input.robloxUsername,
          robloxDisplayName: input.robloxDisplayName,
          ...(input.robloxAvatarUrl !== undefined
            ? { robloxAvatarUrl: input.robloxAvatarUrl }
            : {}),
          robloxAccountCreatedAt: input.robloxAccountCreatedAt,
          isVerified: !input.markUnderageBlocked,
          verifiedAt: input.markUnderageBlocked ? null : input.now,
          underageFlagged: input.markUnderageBlocked,
          relinkCooldownUntil: null,
        },
      });

      return { ok: true, profile };
    });
  }

  async unlinkPlayerAccount(
    guildId: string,
    discordId: string,
    now: Date,
    relinkCooldownUntil: Date | null,
  ): Promise<PlayerProfile> {
    return this.prisma.playerProfile.update({
      where: { guildId_discordId: { guildId, discordId } },
      data: {
        robloxUserId: null,
        robloxUsername: null,
        robloxDisplayName: null,
        robloxAvatarUrl: null,
        robloxAccountCreatedAt: null,
        isVerified: false,
        verifiedAt: null,
        underageFlagged: false,
        unlinkedAt: now,
        relinkCooldownUntil,
        verificationOverriddenBy: null,
        verificationOverrideReason: null,
        verificationOverriddenAt: null,
      },
    });
  }

  async approveUnderageOverride(
    guildId: string,
    discordId: string,
    founderDiscordId: string,
    reason: string,
    now: Date,
  ): Promise<PlayerProfile> {
    return this.prisma.playerProfile.update({
      where: { guildId_discordId: { guildId, discordId } },
      data: {
        isVerified: true,
        underageFlagged: false,
        verifiedAt: now,
        verificationOverriddenBy: founderDiscordId,
        verificationOverrideReason: reason,
        verificationOverriddenAt: now,
      },
    });
  }

  async clearRelinkCooldown(
    guildId: string,
    discordId: string,
  ): Promise<PlayerProfile> {
    return this.prisma.playerProfile.update({
      where: { guildId_discordId: { guildId, discordId } },
      data: { relinkCooldownUntil: null },
    });
  }

  async recordSecurityFlag(input: RecordSecurityFlagInput): Promise<void> {
    await this.prisma.integrityFlag.create({
      data: {
        guildId: input.guildId,
        flagType: input.flagType,
        severity: input.severity,
        primaryDiscordId: input.primaryDiscordId,
        secondaryDiscordId: input.secondaryDiscordId ?? null,
        summary: input.summary,
        metadataJson: input.metadata as Prisma.InputJsonValue,
      },
    });
  }

  async upsertBioSession(
    input: BioVerificationSessionRecord,
  ): Promise<BioVerificationSessionRecord> {
    const row = await this.prisma.bioVerificationSession.upsert({
      where: {
        guildId_discordId: {
          guildId: input.guildId,
          discordId: input.discordId,
        },
      },
      create: {
        guildId: input.guildId,
        discordId: input.discordId,
        robloxUserId: input.robloxUserId,
        robloxUsername: input.robloxUsername,
        robloxDisplayName: input.robloxDisplayName,
        code: input.code,
        lastRegeneratedAt: input.lastRegeneratedAt,
        expiresAt: input.expiresAt,
      },
      update: {
        robloxUserId: input.robloxUserId,
        robloxUsername: input.robloxUsername,
        robloxDisplayName: input.robloxDisplayName,
        code: input.code,
        lastRegeneratedAt: input.lastRegeneratedAt,
        expiresAt: input.expiresAt,
      },
    });
    return {
      guildId: row.guildId,
      discordId: row.discordId,
      robloxUserId: row.robloxUserId,
      robloxUsername: row.robloxUsername,
      robloxDisplayName: row.robloxDisplayName,
      code: row.code,
      lastRegeneratedAt: row.lastRegeneratedAt,
      expiresAt: row.expiresAt,
    };
  }

  async findBioSession(
    guildId: string,
    discordId: string,
  ): Promise<BioVerificationSessionRecord | null> {
    const row = await this.prisma.bioVerificationSession.findUnique({
      where: { guildId_discordId: { guildId, discordId } },
    });
    if (!row) return null;
    return {
      guildId: row.guildId,
      discordId: row.discordId,
      robloxUserId: row.robloxUserId,
      robloxUsername: row.robloxUsername,
      robloxDisplayName: row.robloxDisplayName,
      code: row.code,
      lastRegeneratedAt: row.lastRegeneratedAt,
      expiresAt: row.expiresAt,
    };
  }

  async consumeBioSessionByCode(
    code: string,
    now: Date,
  ): Promise<
    | { status: 'CONSUMED'; session: BioVerificationSessionRecord }
    | { status: 'EXPIRED' }
    | { status: 'NOT_FOUND' }
  > {
    const normalized = code.trim().toUpperCase();
    return this.prisma.$transaction(async (tx) => {
      const found = await tx.bioVerificationSession.findFirst({
        where: { code: normalized },
      });
      if (!found) {
        return { status: 'NOT_FOUND' as const };
      }

      const deleted = await tx.bioVerificationSession.deleteMany({
        where: { id: found.id, code: normalized },
      });
      if (deleted.count !== 1) {
        return { status: 'NOT_FOUND' as const };
      }

      if (found.expiresAt <= now) {
        return { status: 'EXPIRED' as const };
      }

      return {
        status: 'CONSUMED' as const,
        session: {
          guildId: found.guildId,
          discordId: found.discordId,
          robloxUserId: found.robloxUserId,
          robloxUsername: found.robloxUsername,
          robloxDisplayName: found.robloxDisplayName,
          code: found.code,
          lastRegeneratedAt: found.lastRegeneratedAt,
          expiresAt: found.expiresAt,
        },
      };
    });
  }

  async deleteBioSession(guildId: string, discordId: string): Promise<void> {
    await this.prisma.bioVerificationSession
      .delete({
        where: { guildId_discordId: { guildId, discordId } },
      })
      .catch(() => undefined);
  }

  async upsertGameChallenge(
    input: GameChallengeRecord,
  ): Promise<GameChallengeRecord> {
    const row = await this.prisma.gameVerificationChallenge.upsert({
      where: {
        guildId_discordId: {
          guildId: input.guildId,
          discordId: input.discordId,
        },
      },
      create: {
        guildId: input.guildId,
        discordId: input.discordId,
        code: input.code.trim().toUpperCase(),
        lastRegeneratedAt: input.lastRegeneratedAt,
        expiresAt: input.expiresAt,
      },
      update: {
        code: input.code.trim().toUpperCase(),
        lastRegeneratedAt: input.lastRegeneratedAt,
        expiresAt: input.expiresAt,
      },
    });
    return {
      id: row.id,
      guildId: row.guildId,
      discordId: row.discordId,
      code: row.code,
      lastRegeneratedAt: row.lastRegeneratedAt,
      expiresAt: row.expiresAt,
    };
  }

  async findGameChallenge(
    guildId: string,
    discordId: string,
  ): Promise<GameChallengeRecord | null> {
    const row = await this.prisma.gameVerificationChallenge.findUnique({
      where: { guildId_discordId: { guildId, discordId } },
    });
    if (!row) return null;
    return {
      id: row.id,
      guildId: row.guildId,
      discordId: row.discordId,
      code: row.code,
      lastRegeneratedAt: row.lastRegeneratedAt,
      expiresAt: row.expiresAt,
    };
  }

  async findGameChallengeByCode(
    code: string,
    guildId?: string,
  ): Promise<GameChallengeRecord | null> {
    const normalized = code.trim().toUpperCase();
    const row = await this.prisma.gameVerificationChallenge.findFirst({
      where: {
        code: normalized,
        ...(guildId ? { guildId } : {}),
      },
    });
    if (!row) return null;
    return {
      id: row.id,
      guildId: row.guildId,
      discordId: row.discordId,
      code: row.code,
      lastRegeneratedAt: row.lastRegeneratedAt,
      expiresAt: row.expiresAt,
    };
  }

  async deleteGameChallengeById(id: string): Promise<boolean> {
    const res = await this.prisma.gameVerificationChallenge.deleteMany({
      where: { id },
    });
    return res.count === 1;
  }

  async consumeGameChallengeByCode(
    code: string,
    now: Date,
    guildId?: string,
  ): Promise<
    | { status: 'CONSUMED'; session: GameChallengeRecord }
    | { status: 'EXPIRED' }
    | { status: 'NOT_FOUND' }
  > {
    const normalized = code.trim().toUpperCase();
    return this.prisma.$transaction(async (tx) => {
      const found = await tx.gameVerificationChallenge.findFirst({
        where: {
          code: normalized,
          ...(guildId ? { guildId } : {}),
        },
      });
      if (!found) {
        return { status: 'NOT_FOUND' as const };
      }

      const deleted = await tx.gameVerificationChallenge.deleteMany({
        where: { id: found.id, code: normalized },
      });
      if (deleted.count !== 1) {
        return { status: 'NOT_FOUND' as const };
      }

      if (found.expiresAt <= now) {
        return { status: 'EXPIRED' as const };
      }

      return {
        status: 'CONSUMED' as const,
        session: {
          id: found.id,
          guildId: found.guildId,
          discordId: found.discordId,
          code: found.code,
          lastRegeneratedAt: found.lastRegeneratedAt,
          expiresAt: found.expiresAt,
        },
      };
    });
  }

  async findActiveRobloxBan(
    guildId: string,
    robloxUserId: string,
    now: Date,
  ): Promise<BannedRobloxAccount | null> {
    return this.prisma.bannedRobloxAccount.findFirst({
      where: {
        guildId,
        robloxUserId,
        OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
      },
    });
  }

  async banRobloxAccount(input: {
    guildId: string;
    robloxUserId: string;
    reason: string;
    bannedByDiscordId: string;
    expiresAt: Date | null;
  }): Promise<BannedRobloxAccount> {
    return this.prisma.bannedRobloxAccount.upsert({
      where: {
        guildId_robloxUserId: {
          guildId: input.guildId,
          robloxUserId: input.robloxUserId,
        },
      },
      create: {
        guildId: input.guildId,
        robloxUserId: input.robloxUserId,
        reason: input.reason,
        bannedByDiscordId: input.bannedByDiscordId,
        expiresAt: input.expiresAt,
      },
      update: {
        reason: input.reason,
        bannedByDiscordId: input.bannedByDiscordId,
        expiresAt: input.expiresAt,
      },
    });
  }

  async unbanRobloxAccount(
    guildId: string,
    robloxUserId: string,
  ): Promise<boolean> {
    const res = await this.prisma.bannedRobloxAccount.deleteMany({
      where: { guildId, robloxUserId },
    });
    return res.count > 0;
  }

  async listBannedRobloxAccounts(
    guildId: string,
    now: Date,
  ): Promise<BannedRobloxAccount[]> {
    return this.prisma.bannedRobloxAccount.findMany({
      where: {
        guildId,
        OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
      },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
  }

  async hasActiveQueueBan(
    guildId: string,
    discordId: string,
    now: Date,
  ): Promise<boolean> {
    const found = await this.prisma.queueBan.findFirst({
      where: {
        guildId,
        targetDiscordId: discordId,
        revokedAt: null,
        expiresAt: { gt: now },
      },
      select: { id: true },
    });
    return found !== null;
  }

  async hasActiveMatch(guildId: string, discordId: string): Promise<boolean> {
    const found = await this.prisma.match.findFirst({
      where: {
        guildId,
        status: {
          in: ['OPEN', 'IN_PROGRESS', 'PENDING_CONFIRMATION', 'DISPUTED'],
        },
        OR: [
          { playerADiscordId: discordId },
          { playerBDiscordId: discordId },
        ],
      },
      select: { id: true },
    });
    return found !== null;
  }

  async pruneExpiredVerificationRecords(
    now: Date,
  ): Promise<{ oauthDeleted: number; bioDeleted: number; gameDeleted: number }> {
    const oauthCutoff = new Date(now.getTime() - 24 * 60 * 60 * 1000);
    const [oauthRes, bioRes, gameRes] = await Promise.all([
      this.prisma.oAuthVerificationState.deleteMany({
        where: {
          OR: [
            { expiresAt: { lt: now } },
            { status: { in: ['CONSUMED', 'EXPIRED'] }, createdAt: { lt: oauthCutoff } },
          ],
        },
      }),
      this.prisma.bioVerificationSession.deleteMany({
        where: { expiresAt: { lt: now } },
      }),
      this.prisma.gameVerificationChallenge.deleteMany({
        where: { expiresAt: { lt: now } },
      }),
    ]);
    return {
      oauthDeleted: oauthRes.count,
      bioDeleted: bioRes.count,
      gameDeleted: gameRes.count,
    };
  }
}
