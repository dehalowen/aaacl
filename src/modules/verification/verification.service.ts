import { createHash, randomInt, timingSafeEqual } from 'node:crypto';
import type { BannedRobloxAccount, PlayerProfile } from '@prisma/client';
import type { Logger } from 'pino';
import {
  AuthorizationError,
  ConflictError,
  DomainError,
  NotFoundError,
  ValidationError,
} from '../../shared/errors.js';
import type { StaffAuditService } from '../security/audit.service.js';
import type {
  ActorIdentity,
  RbacGuildPolicy,
  RbacService,
} from '../security/rbac.service.js';
import {
  decryptSecretString,
  encryptSecretString,
  randomUrlSafeToken,
  sha256Hex,
} from './pkce-crypto.js';
import type { RobloxOAuthClient } from './roblox-oidc.client.js';
import type {
  BioVerificationSessionRecord,
  GameChallengeRecord,
  VerificationStore,
} from './verification.store.js';

export interface VerificationGuildPolicy {
  guildId: string;
  verifiedRoleId: string | null;
  lockedRoleId?: string | null;
  minRobloxAccountAgeDays: number;
  blockUnderageRobloxAccounts: boolean;
  relinkCooldownHours: number;
  staffSecurityAlertsChannelId: string | null;
  rbacPolicy: RbacGuildPolicy;
}

export interface VerificationRoleSyncResult {
  verifiedRoleApplied?: boolean;
  lockedRoleUpdated?: boolean;
  warning?: string;
}

export interface VerificationRoleSync {
  grantVerifiedRole(
    guildId: string,
    discordId: string,
    verifiedRoleId: string | null,
    lockedRoleId?: string | null,
  ): Promise<VerificationRoleSyncResult | void>;
  revokeVerifiedRole(
    guildId: string,
    discordId: string,
    verifiedRoleId: string | null,
    lockedRoleId?: string | null,
  ): Promise<void>;
  revokeRankRoles?(guildId: string, discordId: string): Promise<void>;
  notifySecurityAlert?(
    guildId: string,
    channelId: string | null,
    message: string,
  ): Promise<void>;
}

export interface VerificationSessionCreated {
  startUrl: string;
  sessionToken: string;
  expiresAt: Date;
}

export interface VerificationCompletedResult {
  guildId: string;
  discordId: string;
  robloxUserId: string;
  robloxUsername: string;
  robloxDisplayName: string;
  robloxAvatarUrl?: string | null;
  robloxAccountCreatedAt: Date;
  accountAgeDays: number;
  profileUrl: string;
  underageFlagged: boolean;
  roleSyncWarning?: string;
}

export interface VerificationStatusView {
  isVerified: boolean;
  underageFlagged: boolean;
  robloxUserId: string | null;
  robloxUsername: string | null;
  robloxDisplayName: string | null;
  robloxAccountCreatedAt: Date | null;
  accountAgeDays: number | null;
  profileUrl: string | null;
  verifiedAt: Date | null;
  relinkCooldownUntil: Date | null;
  verificationOverriddenBy: string | null;
}

export interface RobloxVerificationServiceOptions {
  publicBaseUrl: string;
  oauthStateSecret: string;
  sessionTtlMs?: number;
  verifyMode?: 'oauth' | 'game';
  oauthConfigured?: boolean;
  /** @deprecated Prefer explicit verifyMode + oauthConfigured */
  oauthWebEnabled?: boolean;
  verifyGameSecret?: string;
  verifyGameUrl?: string;
}

export interface GameVerificationChallenge {
  code: string;
  expiresAt: Date;
  gameUrl: string;
}

const GAME_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // Excludes ambiguous 0/O/1/I

export function generateGameVerifyCode(): string {
  let out = '';
  for (let i = 0; i < 6; i += 1) {
    out += GAME_CODE_ALPHABET[randomInt(0, GAME_CODE_ALPHABET.length)]!;
  }
  return out;
}

export interface BioVerificationChallenge {
  code: string;
  robloxUserId: string;
  robloxUsername: string;
  robloxDisplayName: string;
  profileUrl: string;
  expiresAt: Date;
}

interface PendingBioVerification extends BioVerificationChallenge {
  guildId: string;
  discordId: string;
  lastRegeneratedAt: Date;
}

const BIO_REGEN_COOLDOWN_MS = 5_000;

const ROBLOX_SAFE_BIO_WORDS = [
  'apple', 'banana', 'berry', 'blue', 'bridge', 'breeze', 'castle', 'cedar',
  'cloud', 'comet', 'coral', 'crystal', 'daisy', 'dolphin', 'eagle', 'ember',
  'falcon', 'forest', 'garden', 'glacier', 'golden', 'green', 'harbor', 'island',
  'jungle', 'lantern', 'lemon', 'maple', 'meadow', 'meteor', 'moon', 'mountain',
  'ocean', 'olive', 'orange', 'orchid', 'panda', 'pebble', 'penguin', 'planet',
  'purple', 'quartz', 'rainbow', 'river', 'robin', 'rocket', 'saffron', 'silver',
  'sky', 'spark', 'star', 'stone', 'summer', 'sun', 'sunset', 'tiger',
  'timber', 'tulip', 'valley', 'violet', 'wave', 'willow', 'winter', 'zebra',
] as const;

function generateBioVerifyCode(): string {
  const bytes = Buffer.from(randomUrlSafeToken(8), 'utf8');
  const picked: string[] = [];
  for (let i = 0; i < 4; i += 1) {
    const idx = bytes[i % bytes.length]! % ROBLOX_SAFE_BIO_WORDS.length;
    picked.push(ROBLOX_SAFE_BIO_WORDS[idx]!);
  }
  return picked.join(' ');
}

const DEFAULT_SESSION_TTL_MS = 10 * 60 * 1000; // 10 minutes
const MS_PER_DAY = 24 * 60 * 60 * 1000;

export function calculateAccountAgeDays(createdAt: Date, now: Date): number {
  const diffMs = now.getTime() - createdAt.getTime();
  return Math.max(0, Math.floor(diffMs / MS_PER_DAY));
}

export function buildRobloxProfileUrl(robloxUserId: string): string {
  return `https://www.roblox.com/users/${robloxUserId}/profile`;
}

export class RobloxVerificationService {
  private readonly publicBaseUrl: string;
  private readonly oauthStateSecret: string;
  private readonly sessionTtlMs: number;
  private readonly verifyMode: 'oauth' | 'game';
  private readonly oauthConfigured: boolean;
  private readonly verifyGameSecret: string;
  private readonly verifyGameUrl: string;
  private readonly pendingBioChallenges = new Map<string, PendingBioVerification>();

  constructor(
    private readonly store: VerificationStore,
    private readonly robloxClient: RobloxOAuthClient,
    private readonly loadGuildPolicy: (
      guildId: string,
    ) => Promise<VerificationGuildPolicy>,
    private readonly rbacService: RbacService,
    private readonly auditService: StaffAuditService,
    private readonly roleSync: VerificationRoleSync,
    private readonly logger: Logger,
    options: RobloxVerificationServiceOptions,
  ) {
    this.publicBaseUrl = options.publicBaseUrl.replace(/\/+$/, '');
    this.oauthStateSecret = options.oauthStateSecret;
    this.sessionTtlMs = options.sessionTtlMs ?? DEFAULT_SESSION_TTL_MS;
    this.verifyMode =
      options.verifyMode ?? (options.oauthWebEnabled === false ? 'game' : 'oauth');
    this.oauthConfigured =
      options.oauthConfigured ?? (options.oauthWebEnabled !== false);
    this.verifyGameSecret = (options.verifyGameSecret ?? '').trim();
    this.verifyGameUrl = (options.verifyGameUrl ?? '').trim();
  }

  getVerifyMode(): 'oauth' | 'game' {
    return this.verifyMode;
  }

  isOAuthConfigured(): boolean {
    return this.oauthConfigured;
  }

  isOAuthWebEnabled(): boolean {
    return this.verifyMode === 'oauth';
  }

  getVerifyGameUrl(): string {
    return this.verifyGameUrl;
  }

  isGameVerifyConfigured(): boolean {
    return this.verifyGameSecret.length > 0;
  }

  verifyGameSecretHeader(provided: string | undefined): boolean {
    if (!this.verifyGameSecret || !provided) return false;
    // Constant-time comparison on fixed-length SHA-256 digests avoids any length-branch timing leak
    const expectedDigest = createHash('sha256')
      .update(this.verifyGameSecret, 'utf8')
      .digest();
    const providedDigest = createHash('sha256')
      .update(provided, 'utf8')
      .digest();
    return timingSafeEqual(expectedDigest, providedDigest);
  }

  async startGameVerification(
    guildId: string,
    discordId: string,
    now = new Date(),
  ): Promise<GameVerificationChallenge> {
    const existing = await this.store.findPlayerProfile(guildId, discordId);
    if (existing?.isVerified && existing.robloxUserId && !existing.underageFlagged) {
      throw new ConflictError(
        `ur already verified as **@${existing.robloxUsername ?? existing.robloxUserId}**. run \`/unlink\` first if u want to switch accounts`,
        'ALREADY_VERIFIED',
      );
    }
    if (existing?.relinkCooldownUntil && existing.relinkCooldownUntil > now) {
      const remainingMinutes = Math.ceil(
        (existing.relinkCooldownUntil.getTime() - now.getTime()) / 60_000,
      );
      throw new ValidationError(
        `u recently unlinked ur roblox account, wait ${remainingMinutes}m before linking again`,
        { relinkCooldownUntil: existing.relinkCooldownUntil.toISOString() },
      );
    }

    const expiresAt = new Date(now.getTime() + this.sessionTtlMs);
    let code = generateGameVerifyCode();
    for (let attempt = 0; attempt < 6; attempt += 1) {
      try {
        await this.saveGameChallenge({
          guildId,
          discordId,
          code,
          lastRegeneratedAt: now,
          expiresAt,
        });
        break;
      } catch (err) {
        if ((err as { code?: string }).code === 'P2002' && attempt < 5) {
          code = generateGameVerifyCode();
          continue;
        }
        throw err;
      }
    }

    return {
      code,
      expiresAt,
      gameUrl: this.verifyGameUrl,
    };
  }

  async regenerateGameVerification(
    guildId: string,
    discordId: string,
    now = new Date(),
  ): Promise<GameVerificationChallenge> {
    const pending = await this.loadGameChallenge(guildId, discordId);
    if (!pending) {
      return this.startGameVerification(guildId, discordId, now);
    }

    const elapsedMs = now.getTime() - pending.lastRegeneratedAt.getTime();
    if (pending.expiresAt > now && elapsedMs < BIO_REGEN_COOLDOWN_MS) {
      const waitSec = Math.max(
        1,
        Math.ceil((BIO_REGEN_COOLDOWN_MS - elapsedMs) / 1000),
      );
      throw new DomainError(
        'GAME_REGEN_COOLDOWN',
        `wait ${waitSec}s before generating a new code`,
        429,
      );
    }

    let nextCode = generateGameVerifyCode();
    for (let i = 0; i < 8 && nextCode === pending.code; i += 1) {
      nextCode = generateGameVerifyCode();
    }

    const expiresAt = new Date(now.getTime() + this.sessionTtlMs);
    for (let attempt = 0; attempt < 6; attempt += 1) {
      try {
        await this.saveGameChallenge({
          guildId,
          discordId,
          code: nextCode,
          lastRegeneratedAt: now,
          expiresAt,
        });
        break;
      } catch (err) {
        if ((err as { code?: string }).code === 'P2002' && attempt < 5) {
          nextCode = generateGameVerifyCode();
          continue;
        }
        throw err;
      }
    }

    return {
      code: nextCode,
      expiresAt,
      gameUrl: this.verifyGameUrl,
    };
  }

  private async saveGameChallenge(record: GameChallengeRecord): Promise<void> {
    if (this.store.upsertGameChallenge) {
      await this.store.upsertGameChallenge(record);
      return;
    }
    await this.saveBioSession({
      guildId: record.guildId,
      discordId: record.discordId,
      robloxUserId: '',
      robloxUsername: '',
      robloxDisplayName: '',
      code: record.code,
      lastRegeneratedAt: record.lastRegeneratedAt,
      expiresAt: record.expiresAt,
    });
  }

  private async loadGameChallenge(
    guildId: string,
    discordId: string,
  ): Promise<GameChallengeRecord | null> {
    if (this.store.findGameChallenge) {
      return this.store.findGameChallenge(guildId, discordId);
    }
    const bio = await this.loadBioSession(guildId, discordId);
    if (!bio) return null;
    return {
      guildId: bio.guildId,
      discordId: bio.discordId,
      code: bio.code,
      lastRegeneratedAt: bio.lastRegeneratedAt,
      expiresAt: bio.expiresAt,
    };
  }

  private async consumeSessionByCode(
    code: string,
    now: Date,
    guildId?: string,
  ): Promise<
    | { status: 'CONSUMED'; session: GameChallengeRecord }
    | { status: 'EXPIRED' }
    | { status: 'NOT_FOUND' }
  > {
    const normalized = code.trim().toUpperCase();
    if (this.store.consumeGameChallengeByCode) {
      return this.store.consumeGameChallengeByCode(normalized, now, guildId);
    }
    if (this.store.consumeBioSessionByCode) {
      const res = await this.store.consumeBioSessionByCode(normalized, now);
      if (res.status !== 'CONSUMED') return res;
      if (guildId && res.session.guildId !== guildId) {
        return { status: 'NOT_FOUND' };
      }
      return {
        status: 'CONSUMED',
        session: {
          guildId: res.session.guildId,
          discordId: res.session.discordId,
          code: res.session.code,
          lastRegeneratedAt: res.session.lastRegeneratedAt,
          expiresAt: res.session.expiresAt,
        },
      };
    }
    for (const [key, val] of this.pendingBioChallenges.entries()) {
      if (val.code.toUpperCase() === normalized) {
        if (guildId && val.guildId !== guildId) continue;
        this.pendingBioChallenges.delete(key);
        if (val.expiresAt <= now) {
          return { status: 'EXPIRED' };
        }
        return {
          status: 'CONSUMED',
          session: {
            guildId: val.guildId,
            discordId: val.discordId,
            code: val.code,
            lastRegeneratedAt: val.lastRegeneratedAt,
            expiresAt: val.expiresAt,
          },
        };
      }
    }
    return { status: 'NOT_FOUND' };
  }

  async confirmGameVerification(params: {
    code: string;
    robloxUserId: number | string;
    robloxUsername: string;
    guildId?: string;
    now?: Date;
  }): Promise<VerificationCompletedResult> {
    const now = params.now ?? new Date();
    const normalizedCode = String(params.code ?? '').trim().toUpperCase();
    if (!/^[A-Z0-9]{4,12}$/.test(normalizedCode)) {
      throw new ValidationError('Invalid verification code format.');
    }

    const robloxIdStr = String(params.robloxUserId ?? '').trim();
    if (!/^\d{1,20}$/.test(robloxIdStr) || Number(robloxIdStr) <= 0) {
      throw new ValidationError('Invalid robloxUserId.');
    }

    const scopedGuildId = params.guildId?.trim() || undefined;

    // 1. Pre-check challenge without burning it so transient Roblox API 5xx/network errors allow retry
    let pendingChallenge: GameChallengeRecord | null = null;
    if (this.store.findGameChallengeByCode) {
      pendingChallenge = await this.store.findGameChallengeByCode(
        normalizedCode,
        scopedGuildId,
      );
      if (!pendingChallenge) {
        throw new NotFoundError(
          'Verification code is invalid or has already been used.',
          'GAME_CODE_INVALID',
        );
      }
      if (pendingChallenge.expiresAt <= now) {
        if (this.store.deleteGameChallengeById && pendingChallenge.id) {
          await this.store
            .deleteGameChallengeById(pendingChallenge.id)
            .catch(() => undefined);
        }
        throw new DomainError(
          'GAME_CODE_EXPIRED',
          'Verification code expired. Run /verify in Discord for a new code.',
          410,
        );
      }
    }

    // 2. Authoritatively fetch official Roblox Users API BEFORE permanently consuming the challenge
    const userProfile = await this.robloxClient.fetchUserProfile(robloxIdStr);
    if (userProfile.isBanned) {
      throw new DomainError(
        'ROBLOX_ACCOUNT_BANNED',
        'This Roblox account is banned on Roblox.',
        403,
      );
    }

    // 3. Atomically consume single-use code (prevents concurrent replay)
    const consumed = await this.consumeSessionByCode(
      normalizedCode,
      now,
      scopedGuildId,
    );
    if (consumed.status === 'NOT_FOUND') {
      throw new NotFoundError(
        'Verification code is invalid or has already been used.',
        'GAME_CODE_INVALID',
      );
    }
    if (consumed.status === 'EXPIRED') {
      throw new DomainError(
        'GAME_CODE_EXPIRED',
        'Verification code expired. Run /verify in Discord for a new code.',
        410,
      );
    }

    const { guildId, discordId } = consumed.session;

    // 4. Enforce 1 Roblox account per Discord user
    const existingDiscordProfile = await this.store.findPlayerProfile(
      guildId,
      discordId,
    );
    if (
      existingDiscordProfile?.isVerified &&
      existingDiscordProfile.robloxUserId &&
      existingDiscordProfile.robloxUserId !== robloxIdStr
    ) {
      throw new ConflictError(
        'This Discord account is already linked to another Roblox account. Run /unlink in Discord first.',
        'DISCORD_ALREADY_LINKED',
      );
    }

    // 5. Finalize: blacklist check + 30d age gate + 1:1 Roblox->Discord uniqueness + Verified role + remove Locked role
    return this.finalizeVerifiedRobloxIdentity({
      guildId,
      discordId,
      robloxUserId: robloxIdStr,
      robloxUsername: userProfile.name || params.robloxUsername.trim(),
      robloxDisplayName: userProfile.displayName || userProfile.name || params.robloxUsername.trim(),
      robloxAccountCreatedAt: userProfile.createdAt,
      now,
    });
  }

  async startBioVerification(
    guildId: string,
    discordId: string,
    rawUsername: string,
    now = new Date(),
  ): Promise<BioVerificationChallenge> {
    const username = rawUsername.trim().replace(/^@+/, '');
    if (!/^[A-Za-z0-9_]{3,20}$/.test(username)) {
      throw new ValidationError(
        'enter a valid roblox username (3-20 letters, numbers, or _)',
      );
    }

    const existing = await this.store.findPlayerProfile(guildId, discordId);
    if (
      existing?.relinkCooldownUntil &&
      existing.relinkCooldownUntil > now
    ) {
      const remainingMinutes = Math.ceil(
        (existing.relinkCooldownUntil.getTime() - now.getTime()) / 60_000,
      );
      throw new ValidationError(
        `u recently unlinked ur roblox account, wait ${remainingMinutes}m before linking again`,
        { relinkCooldownUntil: existing.relinkCooldownUntil.toISOString() },
      );
    }

    if (!this.robloxClient.lookupUserByUsername) {
      throw new DomainError(
        'BIO_VERIFICATION_UNAVAILABLE',
        'roblox username lookup is not configured',
        503,
      );
    }

    const found = await this.robloxClient.lookupUserByUsername(username);
    if (!found) {
      throw new NotFoundError(
        `couldnt find a roblox user named \`${username}\`, double check the spelling`,
        'ROBLOX_USER_NOT_FOUND',
      );
    }

    const robloxUserId = String(found.id);
    const profile = await this.robloxClient.fetchUserProfile(robloxUserId);
    if (profile.isBanned) {
      throw new ValidationError('that roblox account is banned on roblox');
    }

    const code = generateBioVerifyCode();
    const expiresAt = new Date(now.getTime() + this.sessionTtlMs);
    const record: BioVerificationSessionRecord = {
      guildId,
      discordId,
      robloxUserId,
      robloxUsername: profile.name || found.name,
      robloxDisplayName: profile.displayName || found.displayName,
      code,
      lastRegeneratedAt: now,
      expiresAt,
    };

    await this.saveBioSession(record);
    return {
      code: record.code,
      robloxUserId: record.robloxUserId,
      robloxUsername: record.robloxUsername,
      robloxDisplayName: record.robloxDisplayName,
      profileUrl: buildRobloxProfileUrl(record.robloxUserId),
      expiresAt: record.expiresAt,
    };
  }

  private async saveBioSession(record: BioVerificationSessionRecord): Promise<void> {
    if (this.store.upsertBioSession) {
      await this.store.upsertBioSession(record);
    } else {
      this.pendingBioChallenges.set(`${record.guildId}:${record.discordId}`, {
        ...record,
        profileUrl: buildRobloxProfileUrl(record.robloxUserId),
      });
    }
  }

  private async loadBioSession(
    guildId: string,
    discordId: string,
  ): Promise<BioVerificationSessionRecord | null> {
    if (this.store.findBioSession) {
      return this.store.findBioSession(guildId, discordId);
    }
    const local = this.pendingBioChallenges.get(`${guildId}:${discordId}`);
    if (!local) return null;
    return {
      guildId: local.guildId,
      discordId: local.discordId,
      robloxUserId: local.robloxUserId,
      robloxUsername: local.robloxUsername,
      robloxDisplayName: local.robloxDisplayName,
      code: local.code,
      lastRegeneratedAt: local.lastRegeneratedAt,
      expiresAt: local.expiresAt,
    };
  }

  private async clearBioSession(guildId: string, discordId: string): Promise<void> {
    if (this.store.deleteBioSession) {
      await this.store.deleteBioSession(guildId, discordId);
    }
    this.pendingBioChallenges.delete(`${guildId}:${discordId}`);
  }

  async regenerateBioVerification(
    guildId: string,
    discordId: string,
    now = new Date(),
  ): Promise<BioVerificationChallenge> {
    const pending = await this.loadBioSession(guildId, discordId);
    if (!pending) {
      throw new NotFoundError(
        'no active verify session found, run `/verify` first',
        'BIO_CHALLENGE_NOT_FOUND',
      );
    }
    if (pending.expiresAt <= now) {
      await this.clearBioSession(guildId, discordId);
      throw new DomainError(
        'BIO_CHALLENGE_EXPIRED',
        'ur verify session expired, run `/verify` to start again',
        410,
      );
    }

    const elapsedMs = now.getTime() - pending.lastRegeneratedAt.getTime();
    if (elapsedMs < BIO_REGEN_COOLDOWN_MS) {
      const waitSec = Math.max(1, Math.ceil((BIO_REGEN_COOLDOWN_MS - elapsedMs) / 1000));
      throw new DomainError(
        'BIO_REGEN_COOLDOWN',
        `wait ${waitSec}s before generating a new code`,
        429,
      );
    }

    let nextCode = generateBioVerifyCode();
    for (let i = 0; i < 8 && nextCode === pending.code; i += 1) {
      nextCode = generateBioVerifyCode();
    }
    if (nextCode === pending.code) {
      // Guaranteed different fallback
      const words = pending.code.split(' ');
      const firstIdx = ROBLOX_SAFE_BIO_WORDS.indexOf(
        words[0] as (typeof ROBLOX_SAFE_BIO_WORDS)[number],
      );
      words[0] =
        ROBLOX_SAFE_BIO_WORDS[(Math.max(0, firstIdx) + 1) % ROBLOX_SAFE_BIO_WORDS.length]!;
      nextCode = words.join(' ');
    }

    const expiresAt = new Date(now.getTime() + this.sessionTtlMs);
    const updated: BioVerificationSessionRecord = {
      ...pending,
      code: nextCode,
      lastRegeneratedAt: now,
      expiresAt,
    };

    await this.saveBioSession(updated);
    return {
      code: updated.code,
      robloxUserId: updated.robloxUserId,
      robloxUsername: updated.robloxUsername,
      robloxDisplayName: updated.robloxDisplayName,
      profileUrl: buildRobloxProfileUrl(updated.robloxUserId),
      expiresAt: updated.expiresAt,
    };
  }

  async completeBioVerification(
    guildId: string,
    discordId: string,
    now = new Date(),
  ): Promise<VerificationCompletedResult> {
    const pending = await this.loadBioSession(guildId, discordId);
    if (!pending) {
      throw new NotFoundError(
        'no active verify code found, run `/verify` first',
        'BIO_CHALLENGE_NOT_FOUND',
      );
    }
    if (pending.expiresAt <= now) {
      await this.clearBioSession(guildId, discordId);
      throw new DomainError(
        'BIO_CHALLENGE_EXPIRED',
        'ur verify code expired, run `/verify` to get a fresh one',
        410,
      );
    }

    const userProfile = await this.robloxClient.fetchUserProfile(
      pending.robloxUserId,
    );
    const bio = (userProfile.description ?? '')
      .toLowerCase()
      .replace(/\s+/g, ' ');
    if (!bio.includes(pending.code.toLowerCase())) {
      throw new ValidationError(
        `didnt see \`${pending.code}\` in **@${pending.robloxUsername}**'s roblox bio yet. save it in ur roblox About section, wait a couple seconds, and click **Check Bio & Verify** again (or hit **New Code** if roblox tagged it)`,
      );
    }

    await this.clearBioSession(guildId, discordId);

    return this.finalizeVerifiedRobloxIdentity({
      guildId,
      discordId,
      robloxUserId: pending.robloxUserId,
      robloxUsername: userProfile.name || pending.robloxUsername,
      robloxDisplayName: userProfile.displayName || pending.robloxDisplayName,
      robloxAccountCreatedAt: userProfile.createdAt,
      now,
    });
  }

  async createVerificationSession(
    guildId: string,
    discordId: string,
    now = new Date(),
  ): Promise<VerificationSessionCreated> {
    if (!this.oauthConfigured) {
      throw new DomainError(
        'OAUTH_NOT_CONFIGURED',
        'Roblox OAuth 2.0 verification is not configured yet (missing ROBLOX_CLIENT_ID / ROBLOX_CLIENT_SECRET). Please contact staff.',
        503,
      );
    }

    const existing = await this.store.findPlayerProfile(guildId, discordId);
    if (
      existing?.relinkCooldownUntil &&
      existing.relinkCooldownUntil > now
    ) {
      const remainingMinutes = Math.ceil(
        (existing.relinkCooldownUntil.getTime() - now.getTime()) / 60_000,
      );
      throw new ValidationError(
        `You recently unlinked your Roblox account. Please wait ${remainingMinutes} minute(s) before re-verifying (or ask a Founder for an override).`,
        { relinkCooldownUntil: existing.relinkCooldownUntil.toISOString() },
      );
    }

    const sessionToken = randomUrlSafeToken(32);
    const state = randomUrlSafeToken(32);
    const nonce = randomUrlSafeToken(32);
    const codeVerifier = randomUrlSafeToken(48);

    const expiresAt = new Date(now.getTime() + this.sessionTtlMs);

    await this.store.createOAuthState({
      sessionTokenHash: sha256Hex(sessionToken),
      stateHash: sha256Hex(state),
      nonceHash: sha256Hex(nonce),
      codeVerifierEncrypted: encryptSecretString(
        codeVerifier,
        this.oauthStateSecret,
      ),
      statePayloadEncrypted: encryptSecretString(
        JSON.stringify({ state, nonce }),
        this.oauthStateSecret,
      ),
      guildId,
      discordId,
      expiresAt,
    });

    const startUrl = `${this.publicBaseUrl}/auth/roblox/start?state=${encodeURIComponent(sessionToken)}`;
    return { startUrl, sessionToken, expiresAt };
  }

  async resolveStartRedirectUrl(
    rawSessionToken: string,
    now = new Date(),
  ): Promise<string> {
    if (!rawSessionToken || rawSessionToken.trim().length < 16) {
      throw new ValidationError('Missing or invalid verification session token.');
    }

    const record = await this.store.findOAuthStateBySessionHash(
      sha256Hex(rawSessionToken.trim()),
    );

    if (!record) {
      throw new NotFoundError(
        'Verification session not found. Please run /verify in Discord to generate a fresh link.',
        'OAUTH_SESSION_NOT_FOUND',
      );
    }

    if (record.status === 'CONSUMED' || record.consumedAt !== null) {
      throw new ConflictError(
        'This verification link has already been used.',
        'OAUTH_STATE_REPLAY',
      );
    }

    if (record.status === 'EXPIRED' || record.expiresAt <= now) {
      throw new DomainError(
        'OAUTH_STATE_EXPIRED',
        'This verification link has expired. Please run /verify again.',
        410,
      );
    }

    if (!record.codeVerifierEncrypted || !record.statePayloadEncrypted) {
      throw new ConflictError(
        'Verification session is no longer active.',
        'OAUTH_STATE_REPLAY',
      );
    }

    const codeVerifier = decryptSecretString(
      record.codeVerifierEncrypted,
      this.oauthStateSecret,
    );
    const parsedStatePayload = JSON.parse(
      decryptSecretString(record.statePayloadEncrypted, this.oauthStateSecret),
    ) as { state: string; nonce: string };

    return this.robloxClient.buildAuthorizeUrl({
      state: parsedStatePayload.state,
      nonce: parsedStatePayload.nonce,
      codeVerifier,
    });
  }

  async handleOAuthCallback(params: {
    code: string;
    state: string;
    now?: Date;
  }): Promise<VerificationCompletedResult> {
    const now = params.now ?? new Date();
    const code = params.code.trim();
    const state = params.state.trim();

    if (!code || !state) {
      throw new ValidationError(
        'Missing required OAuth authorization code or state parameter.',
      );
    }

    // 1. Atomically consume OAuthVerificationState & wipe PKCE verifier BEFORE token exchange
    const consumed = await this.store.consumeOAuthStateByStateHash(
      sha256Hex(state),
      now,
    );
    const codeVerifier = decryptSecretString(
      consumed.codeVerifierEncrypted,
      this.oauthStateSecret,
    );

    // 2. Exchange authorization code for tokens (NEVER persisted; always revoked in finally)
    const tokens = await this.robloxClient.exchangeCodeForTokens({
      code,
      codeVerifier,
    });

    let identity: {
      robloxUserId: string;
      robloxUsername: string;
      robloxDisplayName: string;
      profileUrl: string;
      avatarUrl?: string | null;
    };

    try {
      // 3. Verify OIDC id_token signature & claims (iss, aud, exp, nonce, sub) via JWKS
      const verifiedToken = await this.robloxClient.verifyIdToken({
        idToken: tokens.idToken,
        expectedNonceHash: consumed.nonceHash,
      });

      // 4. Fetch official userinfo & cross-check sub === id_token.sub
      const userInfo = await this.robloxClient.fetchUserInfo(tokens.accessToken);
      if (userInfo.robloxUserId !== verifiedToken.sub) {
        throw new DomainError(
          'ROBLOX_SUBJECT_MISMATCH',
          'Roblox userinfo subject did not match verified ID token subject.',
          401,
        );
      }

      identity = userInfo;
    } finally {
      // Immediately revoke & discard Roblox tokens
      await Promise.allSettled([
        this.robloxClient.revokeToken(tokens.accessToken),
        ...(tokens.refreshToken
          ? [this.robloxClient.revokeToken(tokens.refreshToken)]
          : []),
      ]);
    }

    // 5. Fetch official Roblox public Users API for ban status & 30-day account age gate
    const userProfile = await this.robloxClient.fetchUserProfile(
      identity.robloxUserId,
    );
    if (userProfile.isBanned) {
      throw new DomainError(
        'ROBLOX_ACCOUNT_BANNED',
        'This Roblox account is currently banned on Roblox and cannot verify.',
        403,
      );
    }

    return this.finalizeVerifiedRobloxIdentity({
      guildId: consumed.guildId,
      discordId: consumed.discordId,
      robloxUserId: identity.robloxUserId,
      robloxUsername: userProfile.name || identity.robloxUsername,
      robloxDisplayName: userProfile.displayName || identity.robloxDisplayName,
      robloxAvatarUrl: identity.avatarUrl ?? null,
      robloxAccountCreatedAt: userProfile.createdAt,
      now,
    });
  }

  private async finalizeVerifiedRobloxIdentity(params: {
    guildId: string;
    discordId: string;
    robloxUserId: string;
    robloxUsername: string;
    robloxDisplayName: string;
    robloxAvatarUrl?: string | null;
    robloxAccountCreatedAt: Date;
    now: Date;
  }): Promise<VerificationCompletedResult> {
    const {
      guildId,
      discordId,
      robloxUserId,
      robloxUsername,
      robloxDisplayName,
      robloxAvatarUrl,
      robloxAccountCreatedAt,
      now,
    } = params;

    const accountAgeDays = calculateAccountAgeDays(robloxAccountCreatedAt, now);

    const policy = await this.loadGuildPolicy(guildId);

    // Check BannedRobloxAccount blacklist (anti-alt / ban evasion protection)
    if (this.store.findActiveRobloxBan) {
      const robloxBan = await this.store.findActiveRobloxBan(
        guildId,
        robloxUserId,
        now,
      );
      if (robloxBan) {
        await this.auditService.record({
          guildId,
          actorDiscordId: discordId,
          actorRoleLevel: null,
          action: 'ROBLOX_BLACKLIST_BLOCKED',
          targetEntityId: robloxUserId,
          reason: `Blocked verification for blacklisted Roblox ID ${robloxUserId}: ${robloxBan.reason}`,
          allowed: false,
          metadata: {
            robloxUserId,
            robloxUsername,
            banId: robloxBan.id,
            expiresAt: robloxBan.expiresAt?.toISOString() ?? null,
          },
        });
        if (this.roleSync.notifySecurityAlert) {
          await this.roleSync
            .notifySecurityAlert(
              guildId,
              policy.staffSecurityAlertsChannelId,
              `🚫 **ROBLOX_BLACKLIST_BLOCKED**: <@${discordId}> attempted to verify with league-banned Roblox account **@${robloxUsername}** (\`${robloxUserId}\`). Ban reason: ${robloxBan.reason}`,
            )
            .catch(() => undefined);
        }
        throw new DomainError(
          'ROBLOX_ACCOUNT_BLACKLISTED',
          `This Roblox account (@${robloxUsername}) is banned from the league (${robloxBan.reason}).`,
          403,
        );
      }
    }

    const existingProfile = await this.store.findPlayerProfile(
      guildId,
      discordId,
    );

    // Check relink cooldown again defensively at completion
    if (
      existingProfile?.relinkCooldownUntil &&
      existingProfile.relinkCooldownUntil > now
    ) {
      throw new ValidationError(
        'Relink cooldown is still active for this Discord account.',
      );
    }

    const isUnderage = accountAgeDays < policy.minRobloxAccountAgeDays;
    const shouldBlockUnderage =
      isUnderage && policy.blockUnderageRobloxAccounts;

    // 6. Strict 1:1 discordId <-> robloxUserId binding inside transaction
    const bindResult = await this.store.bindRobloxAccountTx({
      guildId,
      discordId,
      robloxUserId,
      robloxUsername,
      robloxDisplayName,
      robloxAvatarUrl: robloxAvatarUrl ?? null,
      robloxAccountCreatedAt,
      markUnderageBlocked: shouldBlockUnderage,
      now,
    });

    if (!bindResult.ok) {
      await this.store.recordSecurityFlag({
        guildId,
        flagType: 'ROBLOX_LINK_CONFLICT',
        severity: 'HIGH',
        primaryDiscordId: discordId,
        secondaryDiscordId: bindResult.conflictDiscordId,
        summary: `Duplicate Roblox link blocked: Roblox ID ${robloxUserId} (@${robloxUsername}) is already linked to <@${bindResult.conflictDiscordId}>.`,
        metadata: {
          robloxUserId,
          robloxUsername,
          existingDiscordId: bindResult.conflictDiscordId,
          attemptingDiscordId: discordId,
        },
      });

      await this.auditService.record({
        guildId,
        actorDiscordId: discordId,
        actorRoleLevel: null,
        action: 'ROBLOX_LINK_CONFLICT',
        targetDiscordId: bindResult.conflictDiscordId,
        targetEntityId: robloxUserId,
        reason: `Duplicate 1:1 Roblox link attempt for Roblox ID ${robloxUserId}`,
        allowed: false,
        metadata: {
          robloxUserId,
          robloxUsername,
        },
      });

      if (this.roleSync.notifySecurityAlert) {
        await this.roleSync
          .notifySecurityAlert(
            guildId,
            policy.staffSecurityAlertsChannelId,
            `⚠️ **ROBLOX_LINK_CONFLICT**: <@${discordId}> attempted to link Roblox account **@${robloxUsername}** (\`${robloxUserId}\`), which is already bound to <@${bindResult.conflictDiscordId}>.`,
          )
          .catch((err) =>
            this.logger.warn({ err }, 'Failed to send link conflict security alert'),
          );
      }

      throw new ConflictError(
        'This Roblox account is already linked to another Discord member in this league. Each Roblox account may only be linked to one Discord account.',
        'ROBLOX_LINK_CONFLICT',
      );
    }

    if (isUnderage) {
      await this.store.recordSecurityFlag({
        guildId,
        flagType: 'UNDERAGE_ROBLOX_ACCOUNT',
        severity: shouldBlockUnderage ? 'HIGH' : 'WARNING',
        primaryDiscordId: discordId,
        summary: `Roblox account @${robloxUsername} (${robloxUserId}) is ${accountAgeDays} day(s) old (minimum required: ${policy.minRobloxAccountAgeDays} days).`,
        metadata: {
          robloxUserId,
          robloxUsername,
          robloxAccountCreatedAt: robloxAccountCreatedAt.toISOString(),
          accountAgeDays,
          minRequiredDays: policy.minRobloxAccountAgeDays,
          blocked: shouldBlockUnderage,
        },
      });

      if (this.roleSync.notifySecurityAlert) {
        await this.roleSync
          .notifySecurityAlert(
            guildId,
            policy.staffSecurityAlertsChannelId,
            `🛡️ **UNDERAGE_ROBLOX_ACCOUNT**: <@${discordId}> attempted verification with **@${robloxUsername}** (\`${robloxUserId}\`), account age **${accountAgeDays}d** (minimum: **${policy.minRobloxAccountAgeDays}d**). Status: ${shouldBlockUnderage ? 'BLOCKED from ranked' : 'FLAGGED only'}.`,
          )
          .catch((err) =>
            this.logger.warn({ err }, 'Failed to send underage security alert'),
          );
      }

      if (shouldBlockUnderage) {
        await this.roleSync
          .revokeVerifiedRole(
            guildId,
            discordId,
            policy.verifiedRoleId,
            policy.lockedRoleId,
          )
          .catch(() => undefined);

        throw new DomainError(
          'UNDERAGE_ROBLOX_ACCOUNT',
          `Your Roblox account (@${robloxUsername}) is only ${accountAgeDays} day(s) old. Ability Arena League (AAL) requires Roblox accounts to be at least ${policy.minRobloxAccountAgeDays} days old to prevent raid/alt boosting. If this is an error, contact a Founder for manual review.`,
          403,
          {
            accountAgeDays,
            minRobloxAccountAgeDays: policy.minRobloxAccountAgeDays,
          },
        );
      }
    }

    // 7. Assign Verified role & remove Locked role in Discord
    let roleSyncWarning: string | undefined;
    try {
      const syncRes = await this.roleSync.grantVerifiedRole(
        guildId,
        discordId,
        policy.verifiedRoleId,
        policy.lockedRoleId,
      );
      if (syncRes && syncRes.warning) {
        roleSyncWarning = syncRes.warning;
      }
    } catch (err) {
      this.logger.error(
        { err, guildId, discordId },
        'Failed to assign Discord Verified role after verification',
      );
      roleSyncWarning =
        'Your Roblox account was linked, but the bot could not assign your Verified role in Discord (check bot role hierarchy/permissions). Contact staff to sync your role.';
      if (this.roleSync.notifySecurityAlert) {
        await this.roleSync
          .notifySecurityAlert(
            guildId,
            policy.staffSecurityAlertsChannelId,
            `⚠️ **ROLE_SYNC_FAILED**: <@${discordId}> linked **@${robloxUsername}** (\`${robloxUserId}\`), but assigning the Verified role failed. Check bot role hierarchy & ManageRoles permission.`,
          )
          .catch(() => undefined);
      }
    }

    return {
      guildId,
      discordId,
      robloxUserId,
      robloxUsername,
      robloxDisplayName,
      robloxAvatarUrl: robloxAvatarUrl ?? null,
      robloxAccountCreatedAt,
      accountAgeDays,
      profileUrl: buildRobloxProfileUrl(robloxUserId),
      underageFlagged: false,
      ...(roleSyncWarning ? { roleSyncWarning } : {}),
    };
  }

  async unlinkOwnAccount(
    guildId: string,
    discordId: string,
    now = new Date(),
  ): Promise<{
    previousRobloxUsername: string | null;
    relinkCooldownUntil: Date;
    cooldownHours: number;
  }> {
    const profile = await this.store.findPlayerProfile(guildId, discordId);
    if (!profile || (!profile.isVerified && !profile.robloxUserId)) {
      throw new ValidationError(
        'You do not currently have a linked Roblox account.',
      );
    }

    // Anti ban-evasion & match integrity: block /unlink during active QueueBan or active Match
    if (this.store.hasActiveQueueBan) {
      const banned = await this.store.hasActiveQueueBan(guildId, discordId, now);
      if (banned) {
        throw new AuthorizationError(
          'You cannot unlink your Roblox account while you have an active queue ban.',
          'UNLINK_BLOCKED_ACTIVE_BAN',
        );
      }
    }
    if (this.store.hasActiveMatch) {
      const inMatch = await this.store.hasActiveMatch(guildId, discordId);
      if (inMatch) {
        throw new ConflictError(
          'You cannot unlink your Roblox account while you have an active or disputed match. Finish or resolve it first.',
          'UNLINK_BLOCKED_ACTIVE_MATCH',
        );
      }
    }

    const policy = await this.loadGuildPolicy(guildId);
    const relinkCooldownUntil = new Date(
      now.getTime() + policy.relinkCooldownHours * 60 * 60 * 1000,
    );

    const previousRobloxUsername = profile.robloxUsername;
    await this.store.unlinkPlayerAccount(
      guildId,
      discordId,
      now,
      relinkCooldownUntil,
    );

    await this.roleSync
      .revokeVerifiedRole(
        guildId,
        discordId,
        policy.verifiedRoleId,
        policy.lockedRoleId,
      )
      .catch((err) => {
        this.logger.warn(
          { err, guildId, discordId },
          'Failed to remove Verified role during unlink',
        );
      });

    if (this.roleSync.revokeRankRoles) {
      await this.roleSync.revokeRankRoles(guildId, discordId).catch((err) => {
        this.logger.warn(
          { err, guildId, discordId },
          'Failed to remove Elo rank roles during unlink',
        );
      });
    }

    return {
      previousRobloxUsername,
      relinkCooldownUntil,
      cooldownHours: policy.relinkCooldownHours,
    };
  }

  async banRobloxAccount(params: {
    guildId: string;
    actor: ActorIdentity;
    robloxUserId: string;
    reason: string;
    days?: number | null;
    now?: Date;
  }): Promise<BannedRobloxAccount> {
    if (!this.store.banRobloxAccount) {
      throw new DomainError(
        'ROBLOX_BAN_UNSUPPORTED',
        'Roblox blacklist store is not configured.',
        501,
      );
    }
    const now = params.now ?? new Date();
    const cleanedId = params.robloxUserId.trim();
    if (!/^\d{1,20}$/.test(cleanedId) || Number(cleanedId) <= 0) {
      throw new ValidationError('Provide a valid numeric Roblox User ID.');
    }
    if (
      params.days !== undefined &&
      params.days !== null &&
      (!Number.isInteger(params.days) || params.days < 1 || params.days > 3650)
    ) {
      throw new ValidationError('days must be a whole number between 1 and 3650.');
    }

    const policy = await this.loadGuildPolicy(params.guildId);
    const level = await this.rbacService.assertAccessLevel(
      policy.rbacPolicy,
      params.actor,
      'MODERATOR',
      'roblox-ban:add',
    );
    const sanitizedReason = this.rbacService.assertMandatoryReason(params.reason);

    const expiresAt =
      params.days && params.days > 0
        ? new Date(now.getTime() + params.days * MS_PER_DAY)
        : null;

    const record = await this.store.banRobloxAccount({
      guildId: params.guildId,
      robloxUserId: cleanedId,
      reason: sanitizedReason,
      bannedByDiscordId: params.actor.discordId,
      expiresAt,
    });

    await this.auditService.record({
      guildId: params.guildId,
      actorDiscordId: params.actor.discordId,
      actorRoleLevel: this.rbacService.toStaffRoleLevel(level),
      action: 'roblox-ban:add',
      isPenaltyAction: true,
      targetEntityId: cleanedId,
      reason: sanitizedReason,
      allowed: true,
      metadata: {
        robloxUserId: cleanedId,
        days: params.days ?? null,
        expiresAt: expiresAt?.toISOString() ?? null,
      },
    });

    return record;
  }

  async unbanRobloxAccount(params: {
    guildId: string;
    actor: ActorIdentity;
    robloxUserId: string;
    reason: string;
  }): Promise<boolean> {
    if (!this.store.unbanRobloxAccount) {
      throw new DomainError(
        'ROBLOX_BAN_UNSUPPORTED',
        'Roblox blacklist store is not configured.',
        501,
      );
    }
    const cleanedId = params.robloxUserId.trim();
    if (!/^\d{1,20}$/.test(cleanedId)) {
      throw new ValidationError('Provide a valid numeric Roblox User ID.');
    }

    const policy = await this.loadGuildPolicy(params.guildId);
    const level = await this.rbacService.assertAccessLevel(
      policy.rbacPolicy,
      params.actor,
      'MODERATOR',
      'roblox-ban:remove',
    );
    const sanitizedReason = this.rbacService.assertMandatoryReason(params.reason);

    const removed = await this.store.unbanRobloxAccount(params.guildId, cleanedId);

    await this.auditService.record({
      guildId: params.guildId,
      actorDiscordId: params.actor.discordId,
      actorRoleLevel: this.rbacService.toStaffRoleLevel(level),
      action: 'roblox-ban:remove',
      targetEntityId: cleanedId,
      reason: sanitizedReason,
      allowed: true,
      metadata: { robloxUserId: cleanedId, removed },
    });

    return removed;
  }

  async listBannedRobloxAccounts(params: {
    guildId: string;
    actor: ActorIdentity;
    now?: Date;
  }): Promise<BannedRobloxAccount[]> {
    if (!this.store.listBannedRobloxAccounts) {
      return [];
    }
    const now = params.now ?? new Date();
    const policy = await this.loadGuildPolicy(params.guildId);
    await this.rbacService.assertAccessLevel(
      policy.rbacPolicy,
      params.actor,
      'MODERATOR',
      'roblox-ban:list',
    );
    return this.store.listBannedRobloxAccounts(params.guildId, now);
  }

  async getVerificationStatus(
    guildId: string,
    discordId: string,
    now = new Date(),
  ): Promise<VerificationStatusView> {
    const profile = await this.store.findPlayerProfile(guildId, discordId);
    if (!profile) {
      return {
        isVerified: false,
        underageFlagged: false,
        robloxUserId: null,
        robloxUsername: null,
        robloxDisplayName: null,
        robloxAccountCreatedAt: null,
        accountAgeDays: null,
        profileUrl: null,
        verifiedAt: null,
        relinkCooldownUntil: null,
        verificationOverriddenBy: null,
      };
    }

    return {
      isVerified: profile.isVerified,
      underageFlagged: profile.underageFlagged,
      robloxUserId: profile.robloxUserId,
      robloxUsername: profile.robloxUsername,
      robloxDisplayName: profile.robloxDisplayName,
      robloxAccountCreatedAt: profile.robloxAccountCreatedAt,
      accountAgeDays: profile.robloxAccountCreatedAt
        ? calculateAccountAgeDays(profile.robloxAccountCreatedAt, now)
        : null,
      profileUrl: profile.robloxUserId
        ? buildRobloxProfileUrl(profile.robloxUserId)
        : null,
      verifiedAt: profile.verifiedAt,
      relinkCooldownUntil: profile.relinkCooldownUntil,
      verificationOverriddenBy: profile.verificationOverriddenBy,
    };
  }

  async founderOverride(params: {
    guildId: string;
    actor: ActorIdentity;
    targetDiscordId: string;
    action: 'approve_underage' | 'force_unlink' | 'clear_cooldown';
    reason: string;
    now?: Date;
  }): Promise<PlayerProfile> {
    const now = params.now ?? new Date();
    const policy = await this.loadGuildPolicy(params.guildId);

    await this.rbacService.assertAccessLevel(
      policy.rbacPolicy,
      params.actor,
      'FOUNDER',
      `verification-override:${params.action}`,
    );
    const sanitizedReason = this.rbacService.assertMandatoryReason(params.reason);

    const targetProfile = await this.store.findPlayerProfile(
      params.guildId,
      params.targetDiscordId,
    );
    if (!targetProfile) {
      throw new NotFoundError(
        'Target member does not have a player profile in this guild yet.',
        'PLAYER_PROFILE_NOT_FOUND',
      );
    }

    let updated: PlayerProfile;
    if (params.action === 'approve_underage') {
      if (!targetProfile.robloxUserId) {
        throw new ValidationError(
          'Target member has not completed Roblox OAuth yet; no pending Roblox account to approve.',
        );
      }
      updated = await this.store.approveUnderageOverride(
        params.guildId,
        params.targetDiscordId,
        params.actor.discordId,
        sanitizedReason,
        now,
      );
      await this.roleSync
        .grantVerifiedRole(
          params.guildId,
          params.targetDiscordId,
          policy.verifiedRoleId,
          policy.lockedRoleId,
        )
        .catch(() => undefined);
    } else if (params.action === 'force_unlink') {
      updated = await this.store.unlinkPlayerAccount(
        params.guildId,
        params.targetDiscordId,
        now,
        null, // Founder force-unlink clears cooldown so legitimate relink is immediate
      );
      await this.roleSync
        .revokeVerifiedRole(
          params.guildId,
          params.targetDiscordId,
          policy.verifiedRoleId,
          policy.lockedRoleId,
        )
        .catch(() => undefined);
      if (this.roleSync.revokeRankRoles) {
        await this.roleSync
          .revokeRankRoles(params.guildId, params.targetDiscordId)
          .catch(() => undefined);
      }
    } else {
      updated = await this.store.clearRelinkCooldown(
        params.guildId,
        params.targetDiscordId,
      );
    }

    await this.auditService.record({
      guildId: params.guildId,
      actorDiscordId: params.actor.discordId,
      actorRoleLevel: 'FOUNDER',
      action: `verification-override:${params.action}`,
      targetDiscordId: params.targetDiscordId,
      targetEntityId: targetProfile.robloxUserId,
      reason: sanitizedReason,
      allowed: true,
      metadata: {
        previousRobloxUserId: targetProfile.robloxUserId,
        previousRobloxUsername: targetProfile.robloxUsername,
      },
    });

    return updated;
  }
}
