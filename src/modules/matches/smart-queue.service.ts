import { randomUUID } from 'node:crypto';
import type {
  AbilityOption,
  Match,
  MatchMode,
  PairLock,
  PlayerMatchPreference,
  PlayerProfile,
  PrismaClient,
  QueueBan,
  QueueModePreference,
} from '@prisma/client';
import type { Logger } from 'pino';
import {
  AuthorizationError,
  ConflictError,
  DomainError,
  NotFoundError,
  ValidationError,
} from '../../shared/errors.js';
import { MAX_DAILY_MATCHES_SAME_OPPONENT } from '../elo/aacl-elo-calculator.js';
import { canonicalPair } from './match-utils.js';
import {
  computeChessQueueWindow,
  getPingRing,
  scoreQueueCandidate,
  type RegionMatchMode,
} from './region.utils.js';

export const QUEUE_STAGE_1_MAX_SECONDS = 60;
export const QUEUE_STAGE_2_MAX_SECONDS = 150;
export const QUEUE_STAGE_1_ELO_RANGE = 150;
export const QUEUE_STAGE_2_ELO_RANGE = 300;
export const BLIND_ACCEPT_TIMEOUT_MS = 30_000;
export const DECLINE_COOLDOWN_MS = 2 * 60_000;
export const QUEUE_AFK_TIMEOUT_MS = 15 * 60_000;

export interface SmartQueueStore {
  getPreference(
    guildId: string,
    discordId: string,
  ): Promise<PlayerMatchPreference | null>;
  upsertPreference(
    guildId: string,
    discordId: string,
    input: {
      topAbilities: string[];
      wantedOpponentAbility: string | null;
      modePreference: QueueModePreference;
      allowP2W: boolean;
    },
  ): Promise<PlayerMatchPreference>;
  listEnabledAbilities(guildId: string): Promise<AbilityOption[]>;
  getPlayerProfile(
    guildId: string,
    discordId: string,
  ): Promise<PlayerProfile | null>;
  findActiveQueueBan(
    guildId: string,
    discordId: string,
    now: Date,
  ): Promise<QueueBan | null>;
  findActiveMatchForPlayer(
    guildId: string,
    discordId: string,
  ): Promise<Match | null>;
  findActivePairLock(
    guildId: string,
    discordIdA: string,
    discordIdB: string,
    now: Date,
  ): Promise<PairLock | null>;
  countCompletedMatchesBetweenSince(
    guildId: string,
    discordIdA: string,
    discordIdB: string,
    since: Date,
  ): Promise<number>;
  countActiveMatches(guildId: string): Promise<number>;
  getSearchPanelInfo(guildId: string): Promise<{
    searchChannelId: string | null;
    searchPanelMessageId: string | null;
  }>;
  saveSearchPanelMessage(
    guildId: string,
    searchChannelId: string,
    messageId: string,
  ): Promise<void>;
}

export class PrismaSmartQueueStore implements SmartQueueStore {
  constructor(private readonly prisma: PrismaClient) {}

  async getPreference(
    guildId: string,
    discordId: string,
  ): Promise<PlayerMatchPreference | null> {
    return this.prisma.playerMatchPreference.findUnique({
      where: { guildId_discordId: { guildId, discordId } },
    });
  }

  async upsertPreference(
    guildId: string,
    discordId: string,
    input: {
      topAbilities: string[];
      wantedOpponentAbility: string | null;
      modePreference: QueueModePreference;
      allowP2W: boolean;
    },
  ): Promise<PlayerMatchPreference> {
    return this.prisma.playerMatchPreference.upsert({
      where: { guildId_discordId: { guildId, discordId } },
      create: {
        guildId,
        discordId,
        topAbilities: input.topAbilities,
        wantedOpponentAbility: input.wantedOpponentAbility,
        modePreference: input.modePreference,
        allowP2W: input.allowP2W,
      },
      update: {
        topAbilities: input.topAbilities,
        wantedOpponentAbility: input.wantedOpponentAbility,
        modePreference: input.modePreference,
        allowP2W: input.allowP2W,
      },
    });
  }

  async listEnabledAbilities(guildId: string): Promise<AbilityOption[]> {
    return this.prisma.abilityOption.findMany({
      where: { guildId, isEnabled: true },
      orderBy: { name: 'asc' },
    });
  }

  async getPlayerProfile(
    guildId: string,
    discordId: string,
  ): Promise<PlayerProfile | null> {
    return this.prisma.playerProfile.findUnique({
      where: { guildId_discordId: { guildId, discordId } },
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
    });
  }

  async countCompletedMatchesBetweenSince(
    guildId: string,
    discordIdA: string,
    discordIdB: string,
    since: Date,
  ): Promise<number> {
    return this.prisma.match.count({
      where: {
        guildId,
        status: { in: ['COMPLETED', 'FORFEITED'] },
        completedAt: { gte: since },
        OR: [
          { playerADiscordId: discordIdA, playerBDiscordId: discordIdB },
          { playerADiscordId: discordIdB, playerBDiscordId: discordIdA },
        ],
      },
    });
  }

  async countActiveMatches(guildId: string): Promise<number> {
    return this.prisma.match.count({
      where: {
        guildId,
        status: { in: ['OPEN', 'IN_PROGRESS', 'PENDING_CONFIRMATION'] },
      },
    });
  }

  async getSearchPanelInfo(guildId: string): Promise<{
    searchChannelId: string | null;
    searchPanelMessageId: string | null;
  }> {
    const cfg = await this.prisma.guildConfig.findUnique({
      where: { guildId },
      select: { searchChannelId: true, searchPanelMessageId: true },
    });
    return {
      searchChannelId: cfg?.searchChannelId ?? null,
      searchPanelMessageId: cfg?.searchPanelMessageId ?? null,
    };
  }

  async saveSearchPanelMessage(
    guildId: string,
    searchChannelId: string,
    messageId: string,
  ): Promise<void> {
    await this.prisma.guildConfig.update({
      where: { guildId },
      data: {
        searchChannelId,
        searchPanelMessageId: messageId,
      },
    });
  }
}

export interface SmartQueueEntry {
  guildId: string;
  discordId: string;
  elo: number;
  preference: PlayerMatchPreference;
  enqueuedAt: Date;
  priorityFront: boolean;
  region?: string | null;
  regionMode?: RegionMatchMode;
  expandedGlobal?: boolean;
}

export type MatchStage = 'EXACT' | 'FLEXIBLE' | 'FAST';

export interface BlindMatchOffer {
  offerId: string;
  guildId: string;
  stage: MatchStage;
  playerA: SmartQueueEntry;
  playerB: SmartQueueEntry;
  abilityA: AbilityOption;
  abilityB: AbilityOption;
  matchMode: MatchMode;
  matchmakingNote: string;
  createdAt: Date;
  expiresAt: Date;
  acceptedA: boolean;
  acceptedB: boolean;
}

export interface SmartQueueCallbacks {
  onOfferCreated?: (offer: BlindMatchOffer) => Promise<void>;
  onOfferReady?: (offer: BlindMatchOffer) => Promise<void>;
  onOfferCancelled?: (params: {
    offer: BlindMatchOffer;
    declinerDiscordIds: string[];
    requeuedDiscordIds: string[];
    reason: 'DECLINED' | 'TIMEOUT';
  }) => Promise<void>;
  onAfkDequeued?: (entry: SmartQueueEntry) => Promise<void>;
  onQueueChanged?: (guildId: string) => Promise<void>;
}

function resolveMatchModeForAbilities(
  a: AbilityOption,
  b: AbilityOption,
): MatchMode {
  if (a.tier === 'P2W' && b.tier === 'P2W') return 'P2W_VS_P2W';
  if (a.tier === 'F2P' && b.tier === 'F2P') return 'F2P_VS_F2P';
  return 'P2W_VS_F2P';
}

const MAX_DECLINE_COOLDOWNS = 5_000;

export class SmartQueueService {
  private readonly queues = new Map<string, SmartQueueEntry[]>();
  private readonly offers = new Map<string, BlindMatchOffer>();
  private readonly declineCooldowns = new Map<string, Date>();
  private readonly guildLocks = new Map<string, Promise<unknown>>();
  private isTickRunning = false;
  private tickTimer: NodeJS.Timeout | null = null;

  constructor(
    private readonly store: SmartQueueStore,
    private readonly logger: Logger,
    private readonly callbacks: SmartQueueCallbacks = {},
  ) {}

  private withGuildLock<T>(guildId: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.guildLocks.get(guildId) ?? Promise.resolve();
    const run = prev.catch(() => undefined).then(fn);
    const tracked = run
      .catch(() => undefined)
      .finally(() => {
        if (this.guildLocks.get(guildId) === tracked) {
          this.guildLocks.delete(guildId);
        }
      });
    this.guildLocks.set(guildId, tracked);
    return run;
  }

  private setDeclineCooldown(key: string, until: Date, now: Date): void {
    this.pruneDeclineCooldowns(now);
    this.declineCooldowns.delete(key);
    this.declineCooldowns.set(key, until);
    while (this.declineCooldowns.size > MAX_DECLINE_COOLDOWNS) {
      const oldest = this.declineCooldowns.keys().next().value;
      if (!oldest) break;
      this.declineCooldowns.delete(oldest);
    }
  }

  pruneDeclineCooldowns(now = new Date()): void {
    for (const [k, exp] of this.declineCooldowns.entries()) {
      if (exp <= now) {
        this.declineCooldowns.delete(k);
      }
    }
  }

  requeueOfferPlayersToFront(offer: BlindMatchOffer): void {
    this.requeueToFront(offer.playerB);
    this.requeueToFront(offer.playerA);
  }

  startBackgroundLoop(intervalMs = 5_000): void {
    if (this.tickTimer) return;
    this.tickTimer = setInterval(() => {
      this.tick().catch((err) => {
        this.logger.warn({ err }, 'SmartQueue tick failed');
      });
    }, intervalMs);
    this.tickTimer.unref();
  }

  stopBackgroundLoop(): void {
    if (this.tickTimer) {
      clearInterval(this.tickTimer);
      this.tickTimer = null;
    }
  }

  async getPreference(
    guildId: string,
    discordId: string,
  ): Promise<PlayerMatchPreference | null> {
    return this.store.getPreference(guildId, discordId);
  }

  async listEnabledAbilities(guildId: string): Promise<AbilityOption[]> {
    return this.store.listEnabledAbilities(guildId);
  }

  async savePreference(params: {
    guildId: string;
    discordId: string;
    topAbilities?: string[];
    wantedOpponentAbility?: string | null;
    modePreference?: QueueModePreference;
    allowP2W?: boolean;
  }): Promise<PlayerMatchPreference> {
    const existing = await this.store.getPreference(
      params.guildId,
      params.discordId,
    );
    const enabled = await this.store.listEnabledAbilities(params.guildId);
    const byCode = new Map(enabled.map((a) => [a.code.toUpperCase(), a]));

    const resolveCode = (raw: string): AbilityOption | null => {
      const clean = raw.trim();
      if (!clean) return null;
      const direct = byCode.get(clean.toUpperCase());
      if (direct) return direct;
      const lower = clean.toLowerCase();
      const base = lower.replace(/\s+ability$/i, '').trim();
      return (
        enabled.find(
          (a) =>
            a.name.toLowerCase() === lower ||
            a.name.toLowerCase() === `${base} ability` ||
            a.code.toLowerCase() === base.replace(/[^a-z0-9]+/g, '_'),
        ) ?? null
      );
    };

    let topAbilities = existing?.topAbilities ?? [];
    if (params.topAbilities !== undefined) {
      const deduped: string[] = [];
      for (const raw of params.topAbilities) {
        const matched = resolveCode(raw);
        if (!matched) {
          throw new ValidationError(`unknown ability "${raw}"`);
        }
        if (!deduped.includes(matched.code)) {
          deduped.push(matched.code);
        }
      }
      if (deduped.length === 0 || deduped.length > 3) {
        throw new ValidationError('pick between 1 and 3 top abilities');
      }
      topAbilities = deduped;
    }

    let wantedOpponentAbility = existing?.wantedOpponentAbility ?? null;
    if (params.wantedOpponentAbility !== undefined) {
      if (
        params.wantedOpponentAbility === null ||
        params.wantedOpponentAbility.trim() === '' ||
        params.wantedOpponentAbility.trim().toLowerCase() === 'any'
      ) {
        wantedOpponentAbility = null;
      } else {
        const matched = resolveCode(params.wantedOpponentAbility);
        if (!matched) {
          throw new ValidationError(
            `unknown opponent ability "${params.wantedOpponentAbility}"`,
          );
        }
        wantedOpponentAbility = matched.code;
      }
    }

    const modePreference =
      params.modePreference ?? existing?.modePreference ?? 'ANY';
    const allowP2W = params.allowP2W ?? existing?.allowP2W ?? true;

    const saved = await this.store.upsertPreference(
      params.guildId,
      params.discordId,
      {
        topAbilities,
        wantedOpponentAbility,
        modePreference,
        allowP2W,
      },
    );

    // Update live queue entry if player is already queued
    const list = this.queues.get(params.guildId);
    if (list) {
      const entry = list.find((e) => e.discordId === params.discordId);
      if (entry) entry.preference = saved;
    }

    return saved;
  }

  getQueueCount(guildId: string): number {
    return (this.queues.get(guildId) ?? []).length;
  }

  isQueued(guildId: string, discordId: string): boolean {
    return (this.queues.get(guildId) ?? []).some(
      (e) => e.discordId === discordId,
    );
  }

  getPendingOffer(offerId: string): BlindMatchOffer | undefined {
    return this.offers.get(offerId);
  }

  findActiveOfferForPlayer(
    guildId: string,
    discordId: string,
  ): BlindMatchOffer | undefined {
    for (const offer of this.offers.values()) {
      if (
        offer.guildId === guildId &&
        (offer.playerA.discordId === discordId ||
          offer.playerB.discordId === discordId)
      ) {
        return offer;
      }
    }
    return undefined;
  }

  async getPanelCounts(guildId: string): Promise<{
    searching: number;
    activeMatches: number;
  }> {
    const activeMatches = await this.store.countActiveMatches(guildId);
    return {
      searching: this.getQueueCount(guildId),
      activeMatches,
    };
  }

  async getSearchPanelInfo(guildId: string) {
    return this.store.getSearchPanelInfo(guildId);
  }

  async saveSearchPanelMessage(
    guildId: string,
    searchChannelId: string,
    messageId: string,
  ): Promise<void> {
    await this.store.saveSearchPanelMessage(guildId, searchChannelId, messageId);
  }

  async joinQueue(params: {
    guildId: string;
    discordId: string;
    now?: Date;
  }): Promise<
    | { status: 'NEEDS_PREFERENCES' }
    | { status: 'QUEUED'; position: number; offer: BlindMatchOffer | null }
  > {
    return this.withGuildLock(params.guildId, () => this.joinQueueUnlocked(params));
  }

  private async joinQueueUnlocked(params: {
    guildId: string;
    discordId: string;
    now?: Date;
  }): Promise<
    | { status: 'NEEDS_PREFERENCES' }
    | { status: 'QUEUED'; position: number; offer: BlindMatchOffer | null }
  > {
    const now = params.now ?? new Date();
    const { guildId, discordId } = params;

    // 1. Verified check
    const profile = await this.store.getPlayerProfile(guildId, discordId);
    if (!profile || !profile.isVerified || profile.underageFlagged) {
      throw new AuthorizationError(
        'verify ur roblox account first with /verify',
        'VERIFICATION_REQUIRED',
      );
    }

    // 2. Active QueueBan check
    const activeBan = await this.store.findActiveQueueBan(guildId, discordId, now);
    if (activeBan) {
      const unix = Math.floor(activeBan.expiresAt.getTime() / 1000);
      throw new AuthorizationError(
        `ur queue banned until <t:${unix}:R> (${activeBan.reason})`,
        'QUEUE_BANNED',
      );
    }

    // 3. 2-min decline cooldown check
    const cdKey = `${guildId}:${discordId}`;
    const cdUntil = this.declineCooldowns.get(cdKey);
    if (cdUntil && cdUntil > now) {
      const secs = Math.max(1, Math.ceil((cdUntil.getTime() - now.getTime()) / 1000));
      throw new DomainError(
        'QUEUE_DECLINE_COOLDOWN',
        `u declined a ready check recently, wait ${secs}s before queueing again`,
        429,
      );
    }
    if (cdUntil && cdUntil <= now) {
      this.declineCooldowns.delete(cdKey);
    }

    // 4. Active match or active blind offer check
    const activeMatch = await this.store.findActiveMatchForPlayer(guildId, discordId);
    if (activeMatch) {
      throw new ConflictError(
        `u already have an active match (\`${activeMatch.matchCode}\`), finish or cancel it first`,
        'ALREADY_IN_MATCH',
      );
    }

    const activeOffer = this.findActiveOfferForPlayer(guildId, discordId);
    if (activeOffer) {
      throw new ConflictError(
        'u already have a pending match ready check, accept or decline it first',
        'PENDING_OFFER_EXISTS',
      );
    }

    // 5. Preferences required on first search
    const pref = await this.store.getPreference(guildId, discordId);
    if (!pref || pref.topAbilities.length === 0) {
      return { status: 'NEEDS_PREFERENCES' };
    }

    // Ensure F2P-only player has at least one F2P ability in Top 3
    const enabled = await this.store.listEnabledAbilities(guildId);
    const byCode = new Map(enabled.map((a) => [a.code, a]));
    if (!pref.allowP2W) {
      const hasF2p = pref.topAbilities.some(
        (code) => byCode.get(code)?.tier === 'F2P',
      );
      if (!hasF2p) {
        throw new ValidationError(
          'u have F2P Only enabled, add at least 1 F2P ability to ur Top 3 in My Preferences',
        );
      }
    }

    const queue = this.queues.get(guildId) ?? [];
    if (queue.some((e) => e.discordId === discordId)) {
      throw new ConflictError('ur already searching in the queue', 'ALREADY_QUEUED');
    }

    queue.push({
      guildId,
      discordId,
      elo: profile.elo,
      preference: pref,
      enqueuedAt: now,
      priorityFront: false,
    });
    this.queues.set(guildId, queue);

    const createdOffers = await this.tryMatchGuildUnlocked(guildId, now);
    const myOffer =
      createdOffers.find(
        (o) =>
          o.playerA.discordId === discordId || o.playerB.discordId === discordId,
      ) ?? null;

    if (this.callbacks.onQueueChanged) {
      await this.callbacks.onQueueChanged(guildId).catch(() => undefined);
    }

    const pos =
      (this.queues.get(guildId) ?? []).findIndex(
        (e) => e.discordId === discordId,
      ) + 1;

    return { status: 'QUEUED', position: pos, offer: myOffer };
  }

  async leaveQueue(guildId: string, discordId: string): Promise<boolean> {
    const queue = this.queues.get(guildId);
    if (!queue) return false;
    const idx = queue.findIndex((e) => e.discordId === discordId);
    if (idx < 0) return false;
    queue.splice(idx, 1);
    if (this.callbacks.onQueueChanged) {
      await this.callbacks.onQueueChanged(guildId).catch(() => undefined);
    }
    return true;
  }

  async tick(now = new Date()): Promise<{
    afkRemoved: SmartQueueEntry[];
    expiredOffers: BlindMatchOffer[];
    newOffers: BlindMatchOffer[];
  }> {
    if (this.isTickRunning) {
      return { afkRemoved: [], expiredOffers: [], newOffers: [] };
    }
    this.isTickRunning = true;
    try {
      this.pruneDeclineCooldowns(now);
      const afkRemoved: SmartQueueEntry[] = [];
      const expiredOffers: BlindMatchOffer[] = [];
      const newOffers: BlindMatchOffer[] = [];
      const touchedGuilds = new Set<string>();

      // 1. Expire timed-out blind accept offers (30s)
      for (const offer of Array.from(this.offers.values())) {
        if (offer.expiresAt <= now) {
          this.offers.delete(offer.offerId);
          expiredOffers.push(offer);
          touchedGuilds.add(offer.guildId);

          const declinerDiscordIds: string[] = [];
          const requeuedDiscordIds: string[] = [];

          if (!offer.acceptedA) {
            declinerDiscordIds.push(offer.playerA.discordId);
            this.setDeclineCooldown(
              `${offer.guildId}:${offer.playerA.discordId}`,
              new Date(now.getTime() + DECLINE_COOLDOWN_MS),
              now,
            );
          } else {
            requeuedDiscordIds.push(offer.playerA.discordId);
            this.requeueToFront(offer.playerA);
          }

          if (!offer.acceptedB) {
            declinerDiscordIds.push(offer.playerB.discordId);
            this.setDeclineCooldown(
              `${offer.guildId}:${offer.playerB.discordId}`,
              new Date(now.getTime() + DECLINE_COOLDOWN_MS),
              now,
            );
          } else {
            requeuedDiscordIds.push(offer.playerB.discordId);
            this.requeueToFront(offer.playerB);
          }

          if (this.callbacks.onOfferCancelled) {
            await this.callbacks
              .onOfferCancelled({
                offer,
                declinerDiscordIds,
                requeuedDiscordIds,
                reason: 'TIMEOUT',
              })
              .catch(() => undefined);
          }
        }
      }

      // 2. Remove >15 min AFK queue entries
      for (const [guildId, list] of this.queues.entries()) {
        const kept: SmartQueueEntry[] = [];
        for (const entry of list) {
          if (now.getTime() - entry.enqueuedAt.getTime() >= QUEUE_AFK_TIMEOUT_MS) {
            afkRemoved.push(entry);
            touchedGuilds.add(guildId);
            if (this.callbacks.onAfkDequeued) {
              await this.callbacks.onAfkDequeued(entry).catch(() => undefined);
            }
          } else {
            kept.push(entry);
          }
        }
        this.queues.set(guildId, kept);
      }

      // 3. Re-run expanding 3-stage matchmaker for every guild with >= 2 queued players
      for (const guildId of Array.from(this.queues.keys())) {
        const list = this.queues.get(guildId);
        if (list && list.length >= 2) {
          const created = await this.tryMatchGuild(guildId, now);
          if (created.length > 0) {
            newOffers.push(...created);
            touchedGuilds.add(guildId);
          }
        }
      }

      if (this.callbacks.onQueueChanged) {
        for (const guildId of touchedGuilds) {
          await this.callbacks.onQueueChanged(guildId).catch(() => undefined);
        }
      }

      return { afkRemoved, expiredOffers, newOffers };
    } finally {
      this.isTickRunning = false;
    }
  }

  private requeueToFront(entry: SmartQueueEntry): void {
    const queue = this.queues.get(entry.guildId) ?? [];
    if (queue.some((e) => e.discordId === entry.discordId)) return;
    queue.unshift({ ...entry, priorityFront: true });
    this.queues.set(entry.guildId, queue);
  }

  private evaluatePairMatch(
    a: SmartQueueEntry,
    b: SmartQueueEntry,
    byCode: Map<string, AbilityOption>,
    now: Date,
  ): {
    stage: MatchStage;
    abilityA: AbilityOption;
    abilityB: AbilityOption;
    matchMode: MatchMode;
    matchmakingNote: string;
  } | null {
    // HARD INVARIANT: if either player disallows P2W, ONLY F2P abilities may be used
    const f2pOnly = !a.preference.allowP2W || !b.preference.allowP2W;

    const eligibleA = a.preference.topAbilities
      .map((c) => byCode.get(c))
      .filter(
        (ab): ab is AbilityOption =>
          Boolean(ab && ab.isEnabled && (!f2pOnly || ab.tier === 'F2P')),
      );
    const eligibleB = b.preference.topAbilities
      .map((c) => byCode.get(c))
      .filter(
        (ab): ab is AbilityOption =>
          Boolean(ab && ab.isEnabled && (!f2pOnly || ab.tier === 'F2P')),
      );

    // If either player has NO eligible abilities under the F2P constraint, NEVER pair them
    if (eligibleA.length === 0 || eligibleB.length === 0) {
      return null;
    }

    const waitSecA = Math.max(0, (now.getTime() - a.enqueuedAt.getTime()) / 1000);
    const waitSecB = Math.max(0, (now.getTime() - b.enqueuedAt.getTime()) / 1000);
    const maxWaitSec = Math.max(waitSecA, waitSecB);
    const eloDiff = Math.abs(a.elo - b.elo);

    // Phase 17: Regional Ping-Ring hard gate (Ring 2 NEVER auto-matched without opt-in)
    const queueSize = this.queues.get(a.guildId)?.length ?? 2;
    const pingRing = getPingRing(a.region, b.region);
    const winA = computeChessQueueWindow({
      waitedSeconds: waitSecA,
      queueSize,
      regionMode: a.regionMode ?? 'BALANCED',
      expandedGlobal: a.expandedGlobal,
    });
    const winB = computeChessQueueWindow({
      waitedSeconds: waitSecB,
      queueSize,
      regionMode: b.regionMode ?? 'BALANCED',
      expandedGlobal: b.expandedGlobal,
    });
    const bothExpanded = Boolean(a.expandedGlobal && b.expandedGlobal);
    if (pingRing === 2 && !bothExpanded) {
      return null;
    }
    if (pingRing === 1 && !bothExpanded && (!winA.allowRing1 || !winB.allowRing1)) {
      return null;
    }

    const sharedMirror = eligibleA.filter((abA) =>
      eligibleB.some((abB) => abB.code === abA.code),
    );

    // STAGE 1: 0-60s Exact preference alignment within ±150 Elo
    if (eloDiff <= QUEUE_STAGE_1_ELO_RANGE) {
      const aMode = a.preference.modePreference;
      const bMode = b.preference.modePreference;
      const mirrorRequired =
        aMode === 'MIRROR' || bMode === 'MIRROR';
      const openOnlyConflict =
        (aMode === 'MIRROR' && bMode === 'OPEN') ||
        (aMode === 'OPEN' && bMode === 'MIRROR');

      if (!openOnlyConflict) {
        if (mirrorRequired) {
          const mirrorPick = sharedMirror.find((ab) => {
            const okA =
              !a.preference.wantedOpponentAbility ||
              a.preference.wantedOpponentAbility === ab.code;
            const okB =
              !b.preference.wantedOpponentAbility ||
              b.preference.wantedOpponentAbility === ab.code;
            return okA && okB;
          });
          if (mirrorPick) {
            return {
              stage: 'EXACT',
              abilityA: mirrorPick,
              abilityB: mirrorPick,
              matchMode: resolveMatchModeForAbilities(mirrorPick, mirrorPick),
              matchmakingNote: 'exact mirror match',
            };
          }
        } else {
          // Open / Any mode: respect wantedOpponentAbility if specified
          const pickForB = a.preference.wantedOpponentAbility
            ? eligibleB.find((ab) => ab.code === a.preference.wantedOpponentAbility)
            : sharedMirror[0] ?? eligibleB[0];
          const pickForA = b.preference.wantedOpponentAbility
            ? eligibleA.find((ab) => ab.code === b.preference.wantedOpponentAbility)
            : sharedMirror[0] ?? eligibleA[0];

          if (pickForA && pickForB) {
            const isMirror = pickForA.code === pickForB.code;
            if (aMode === 'OPEN' && bMode === 'OPEN' && isMirror && eligibleB.length > 1) {
              const altB = eligibleB.find((ab) => ab.code !== pickForA.code)!;
              return {
                stage: 'EXACT',
                abilityA: pickForA,
                abilityB: altB,
                matchMode: resolveMatchModeForAbilities(pickForA, altB),
                matchmakingNote: 'exact open match',
              };
            }
            return {
              stage: 'EXACT',
              abilityA: pickForA,
              abilityB: pickForB,
              matchMode: resolveMatchModeForAbilities(pickForA, pickForB),
              matchmakingNote: isMirror ? 'exact mirror match' : 'exact match',
            };
          }
        }
      }
    }

    // STAGE 2: 60-150s Flexible Top-3 match within ±300 Elo
    if (
      maxWaitSec >= QUEUE_STAGE_1_MAX_SECONDS &&
      eloDiff <= QUEUE_STAGE_2_ELO_RANGE
    ) {
      const mirrorPick = sharedMirror[0];
      if (mirrorPick) {
        return {
          stage: 'FLEXIBLE',
          abilityA: mirrorPick,
          abilityB: mirrorPick,
          matchMode: resolveMatchModeForAbilities(mirrorPick, mirrorPick),
          matchmakingNote: 'flexible mirror match (top 3)',
        };
      }
      const pickA = eligibleA[0]!;
      const pickB = eligibleB[0]!;
      return {
        stage: 'FLEXIBLE',
        abilityA: pickA,
        abilityB: pickB,
        matchMode: resolveMatchModeForAbilities(pickA, pickB),
        matchmakingNote: 'flexible match (top 3)',
      };
    }

    // STAGE 3: 150s+ Fast / Wildcard match (closest Elo, still strictly enforcing allowP2W: false)
    if (maxWaitSec >= QUEUE_STAGE_2_MAX_SECONDS) {
      const mirrorPick = sharedMirror[0];
      const pickA = mirrorPick ?? eligibleA[0]!;
      const pickB = mirrorPick ?? eligibleB[0]!;
      return {
        stage: 'FAST',
        abilityA: pickA,
        abilityB: pickB,
        matchMode: resolveMatchModeForAbilities(pickA, pickB),
        matchmakingNote: 'fast wildcard match',
      };
    }

    return null;
  }

  async tryMatchGuild(
    guildId: string,
    now = new Date(),
  ): Promise<BlindMatchOffer[]> {
    return this.withGuildLock(guildId, () => this.tryMatchGuildUnlocked(guildId, now));
  }

  private async tryMatchGuildUnlocked(
    guildId: string,
    now = new Date(),
  ): Promise<BlindMatchOffer[]> {
    const queue = this.queues.get(guildId);
    if (!queue || queue.length < 2) return [];

    const enabled = await this.store.listEnabledAbilities(guildId);
    const byCode = new Map(enabled.map((a) => [a.code, a]));

    // Priority front players first, then FIFO
    queue.sort((a, b) => {
      if (a.priorityFront !== b.priorityFront) {
        return a.priorityFront ? -1 : 1;
      }
      return a.enqueuedAt.getTime() - b.enqueuedAt.getTime();
    });

    const created: BlindMatchOffer[] = [];
    const matchedIds = new Set<string>();
    const since24h = new Date(now.getTime() - 24 * 60 * 60 * 1000);

    for (let i = 0; i < queue.length; i += 1) {
      const a = queue[i]!;
      if (matchedIds.has(a.discordId)) continue;

      let bestCandidate: {
        b: SmartQueueEntry;
        eloDiff: number;
        evalRes: NonNullable<ReturnType<SmartQueueService['evaluatePairMatch']>>;
      } | null = null;

      for (let j = i + 1; j < queue.length; j += 1) {
        const b = queue[j]!;
        if (matchedIds.has(b.discordId)) continue;

        const evalRes = this.evaluatePairMatch(a, b, byCode, now);
        if (!evalRes) continue;

        // Hard integrity gates: active PairLock & 4-match daily cap & QueueBans
        const [pairLock, prior24h, banA, banB] = await Promise.all([
          this.store.findActivePairLock(guildId, a.discordId, b.discordId, now),
          this.store.countCompletedMatchesBetweenSince(
            guildId,
            a.discordId,
            b.discordId,
            since24h,
          ),
          this.store.findActiveQueueBan(guildId, a.discordId, now),
          this.store.findActiveQueueBan(guildId, b.discordId, now),
        ]);

        if (pairLock || prior24h >= MAX_DAILY_MATCHES_SAME_OPPONENT || banA || banB) {
          continue;
        }

        const score = scoreQueueCandidate({
          eloA: a.elo,
          eloB: b.elo,
          regionA: a.region,
          regionB: b.region,
        });
        if (!bestCandidate || score < bestCandidate.eloDiff) {
          bestCandidate = { b, eloDiff: score, evalRes };
        }
      }

      if (bestCandidate) {
        const { b, evalRes } = bestCandidate;
        matchedIds.add(a.discordId);
        matchedIds.add(b.discordId);

        const offer: BlindMatchOffer = {
          offerId: randomUUID().slice(0, 12),
          guildId,
          stage: evalRes.stage,
          playerA: a,
          playerB: b,
          abilityA: evalRes.abilityA,
          abilityB: evalRes.abilityB,
          matchMode: evalRes.matchMode,
          matchmakingNote: evalRes.matchmakingNote,
          createdAt: now,
          expiresAt: new Date(now.getTime() + BLIND_ACCEPT_TIMEOUT_MS),
          acceptedA: false,
          acceptedB: false,
        };

        this.offers.set(offer.offerId, offer);
        created.push(offer);

        if (this.callbacks.onOfferCreated) {
          await this.callbacks.onOfferCreated(offer).catch((err) => {
            this.logger.warn({ err, offerId: offer.offerId }, 'onOfferCreated failed');
          });
        }
      }
    }

    if (matchedIds.size > 0) {
      this.queues.set(
        guildId,
        queue.filter((e) => !matchedIds.has(e.discordId)),
      );
    }

    return created;
  }

  async acceptOffer(
    offerId: string,
    discordId: string,
    now = new Date(),
  ): Promise<{
    bothAccepted: boolean;
    offer: BlindMatchOffer;
  }> {
    const initial = this.offers.get(offerId);
    if (!initial) {
      throw new NotFoundError(
        'that match ready check already expired or ended',
        'OFFER_NOT_FOUND',
      );
    }
    return this.withGuildLock(initial.guildId, async () => {
      const offer = this.offers.get(offerId);
      if (!offer) {
        throw new NotFoundError(
          'that match ready check already expired or ended',
          'OFFER_NOT_FOUND',
        );
      }
      if (offer.expiresAt <= now) {
        await this.tick(now);
        throw new DomainError(
          'OFFER_EXPIRED',
          'ready check timed out (30s)',
          410,
        );
      }

      if (offer.playerA.discordId === discordId) {
        offer.acceptedA = true;
      } else if (offer.playerB.discordId === discordId) {
        offer.acceptedB = true;
      } else {
        throw new AuthorizationError(
          'this ready check is not for u',
          'NOT_OFFER_PARTICIPANT',
        );
      }

      if (offer.acceptedA && offer.acceptedB) {
        this.offers.delete(offerId);
        if (this.callbacks.onOfferReady) {
          await this.callbacks.onOfferReady(offer);
        }
        return { bothAccepted: true, offer };
      }

      return { bothAccepted: false, offer };
    });
  }

  async declineOffer(
    offerId: string,
    discordId: string,
    now = new Date(),
  ): Promise<{
    offer: BlindMatchOffer;
    requeuedDiscordId: string;
  }> {
    const offer = this.offers.get(offerId);
    if (!offer) {
      throw new NotFoundError(
        'that match ready check already expired or ended',
        'OFFER_NOT_FOUND',
      );
    }

    const isA = offer.playerA.discordId === discordId;
    const isB = offer.playerB.discordId === discordId;
    if (!isA && !isB) {
      throw new AuthorizationError(
        'this ready check is not for u',
        'NOT_OFFER_PARTICIPANT',
      );
    }

    this.offers.delete(offerId);

    // 2 minute queue cooldown on decliner
    this.setDeclineCooldown(
      `${offer.guildId}:${discordId}`,
      new Date(now.getTime() + DECLINE_COOLDOWN_MS),
      now,
    );

    // Put the other player back at the FRONT of the queue
    const other = isA ? offer.playerB : offer.playerA;
    this.requeueToFront(other);

    if (this.callbacks.onOfferCancelled) {
      await this.callbacks
        .onOfferCancelled({
          offer,
          declinerDiscordIds: [discordId],
          requeuedDiscordIds: [other.discordId],
          reason: 'DECLINED',
        })
        .catch(() => undefined);
    }

    if (this.callbacks.onQueueChanged) {
      await this.callbacks.onQueueChanged(offer.guildId).catch(() => undefined);
    }

    return { offer, requeuedDiscordId: other.discordId };
  }
}
