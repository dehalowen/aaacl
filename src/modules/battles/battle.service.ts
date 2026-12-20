import { randomInt } from 'node:crypto';
import type {
  BattleMode,
  BattleStatus,
  BattleTeamSetup,
  OrganizedBattle,
  PrismaClient,
} from '@prisma/client';
import {
  AuthorizationError,
  ConflictError,
  NotFoundError,
  ValidationError,
} from '../../shared/errors.js';
import type {
  ActorIdentity,
  RbacGuildPolicy,
  RbacService,
} from '../security/rbac.service.js';
import { validateAndNormalizeVideoUrl } from '../matches/match-utils.js';

export function getBattleTeamSize(mode: BattleMode): number {
  switch (mode) {
    case 'TWO_VS_TWO':
      return 2;
    case 'THREE_VS_THREE':
      return 3;
    case 'FOUR_VS_FOUR':
      return 4;
  }
}

export function formatBattleModeLabel(mode: BattleMode): string {
  switch (mode) {
    case 'TWO_VS_TWO':
      return '2v2';
    case 'THREE_VS_THREE':
      return '3v3';
    case 'FOUR_VS_FOUR':
      return '4v4';
  }
}

export function parseBattleMode(raw: string): BattleMode {
  const clean = raw.trim().toLowerCase();
  if (clean === '2v2' || clean === 'two_vs_two') return 'TWO_VS_TWO';
  if (clean === '3v3' || clean === 'three_vs_three') return 'THREE_VS_THREE';
  if (clean === '4v4' || clean === 'four_vs_four') return 'FOUR_VS_FOUR';
  throw new ValidationError('mode must be 2v2, 3v3, or 4v4');
}

export function parseBattleTeamSetup(raw?: string): BattleTeamSetup {
  if (!raw || raw.trim() === '') return 'AUTO_BALANCE';
  const clean = raw.trim().toLowerCase();
  if (clean === 'auto_balance' || clean === 'auto') return 'AUTO_BALANCE';
  if (clean === 'captain_draft' || clean === 'draft') return 'CAPTAIN_DRAFT';
  throw new ValidationError('team_setup must be auto_balance or captain_draft');
}

export interface BalancedTeamsResult {
  teamA: string[];
  teamB: string[];
  avgEloA: number;
  avgEloB: number;
  eloDiff: number;
}

/**
 * Finds the exact optimal split of 2*teamSize players into Team A & Team B
 * minimizing |sum(Elo A) - sum(Elo B)|.
 */
export function autoBalanceTeamsByElo(
  players: ReadonlyArray<{ discordId: string; elo: number }>,
): BalancedTeamsResult {
  const n = players.length;
  if (n < 2 || n % 2 !== 0) {
    throw new ValidationError('need an even number of players to split teams');
  }
  const half = n / 2;
  const totalElo = players.reduce((acc, p) => acc + p.elo, 0);

  let bestDiff = Number.POSITIVE_INFINITY;
  let bestIndices: number[] = [];

  // Fix player 0 into Team A to cut symmetric partitions in half
  const current: number[] = [0];
  const dfs = (startIdx: number, sumA: number): void => {
    if (current.length === half) {
      const sumB = totalElo - sumA;
      const diff = Math.abs(sumA - sumB);
      if (diff < bestDiff) {
        bestDiff = diff;
        bestIndices = [...current];
      }
      return;
    }
    const needed = half - current.length;
    for (let i = startIdx; i <= n - needed; i += 1) {
      current.push(i);
      dfs(i + 1, sumA + players[i]!.elo);
      current.pop();
    }
  };

  dfs(1, players[0]!.elo);

  const inA = new Set(bestIndices);
  const teamA: string[] = [];
  const teamB: string[] = [];
  let sumA = 0;
  let sumB = 0;

  for (let i = 0; i < n; i += 1) {
    const p = players[i]!;
    if (inA.has(i)) {
      teamA.push(p.discordId);
      sumA += p.elo;
    } else {
      teamB.push(p.discordId);
      sumB += p.elo;
    }
  }

  return {
    teamA,
    teamB,
    avgEloA: Math.round(sumA / half),
    avgEloB: Math.round(sumB / half),
    eloDiff: Math.abs(sumA - sumB),
  };
}

export interface BattleStore {
  createBattle(input: {
    battleCode: string;
    guildId: string;
    hostDiscordId: string;
    mode: BattleMode;
    teamSetup: BattleTeamSetup;
    allowP2W: boolean;
    note: string | null;
    channelId: string | null;
  }): Promise<OrganizedBattle>;
  findBattleByCode(
    guildId: string,
    battleCode: string,
  ): Promise<OrganizedBattle | null>;
  updateBattle(
    id: string,
    data: Partial<{
      status: BattleStatus;
      lobbyMessageId: string | null;
      threadId: string | null;
      rosterDiscordIds: string[];
      teamADiscordIds: string[];
      teamBDiscordIds: string[];
      captainADiscordId: string | null;
      captainBDiscordId: string | null;
      nextPickCaptain: string | null;
      startedAt: Date | null;
      completedAt: Date | null;
    }>,
  ): Promise<OrganizedBattle>;
  getPlayersInfo(
    guildId: string,
    discordIds: readonly string[],
  ): Promise<Map<string, { elo: number; isVerified: boolean }>>;
  findActiveQueueBan?(
    guildId: string,
    discordId: string,
    now: Date,
  ): Promise<{ expiresAt: Date; reason: string } | null>;
  joinBattleTx?(params: {
    battleId: string;
    discordId: string;
    maxPlayers: number;
  }): Promise<OrganizedBattle>;
  leaveBattleTx?(params: {
    battleId: string;
    discordId: string;
  }): Promise<OrganizedBattle>;
  startBattleTx?(params: {
    battleId: string;
    requiredPlayers: number;
    expectedTeamSetup: BattleTeamSetup;
    buildTransition: (
      rosterDiscordIds: string[],
    ) => Promise<{
      status: 'DRAFTING' | 'IN_PROGRESS';
      teamADiscordIds: string[];
      teamBDiscordIds: string[];
      captainADiscordId?: string | null;
      captainBDiscordId?: string | null;
      nextPickCaptain?: string | null;
      startedAt?: Date | null;
      avgEloA: number;
      avgEloB: number;
      drafting: boolean;
    }>;
  }): Promise<{
    battle: OrganizedBattle;
    avgEloA: number;
    avgEloB: number;
    drafting: boolean;
  }>;
  draftPickTx?(params: {
    battleId: string;
    captainDiscordId: string;
    pickedDiscordId: string;
    teamSize: number;
    now: Date;
  }): Promise<{ battle: OrganizedBattle; draftComplete: boolean }>;
  cancelBattleTx?(battleId: string): Promise<OrganizedBattle>;
  completeBattleTx(params: {
    battleId: string;
    guildId: string;
    winnerTeam: 'A' | 'B';
    winnerDiscordIds: readonly string[];
    loserDiscordIds: readonly string[];
    videoUrl: string | null;
    now: Date;
  }): Promise<{ completed: true; battle: OrganizedBattle } | { completed: false }>;
}

export class PrismaBattleStore implements BattleStore {
  constructor(private readonly prisma: PrismaClient) {}

  async createBattle(input: {
    battleCode: string;
    guildId: string;
    hostDiscordId: string;
    mode: BattleMode;
    teamSetup: BattleTeamSetup;
    allowP2W: boolean;
    note: string | null;
    channelId: string | null;
  }): Promise<OrganizedBattle> {
    return this.prisma.organizedBattle.create({
      data: {
        battleCode: input.battleCode,
        guildId: input.guildId,
        hostDiscordId: input.hostDiscordId,
        mode: input.mode,
        teamSetup: input.teamSetup,
        allowP2W: input.allowP2W,
        note: input.note,
        channelId: input.channelId,
        status: 'OPEN',
        rosterDiscordIds: [],
        teamADiscordIds: [],
        teamBDiscordIds: [],
      },
    });
  }

  async findBattleByCode(
    guildId: string,
    battleCode: string,
  ): Promise<OrganizedBattle | null> {
    return this.prisma.organizedBattle.findFirst({
      where: { guildId, battleCode: battleCode.trim() },
    });
  }

  async updateBattle(
    id: string,
    data: Partial<{
      status: BattleStatus;
      lobbyMessageId: string | null;
      threadId: string | null;
      rosterDiscordIds: string[];
      teamADiscordIds: string[];
      teamBDiscordIds: string[];
      captainADiscordId: string | null;
      captainBDiscordId: string | null;
      nextPickCaptain: string | null;
      startedAt: Date | null;
      completedAt: Date | null;
    }>,
  ): Promise<OrganizedBattle> {
    return this.prisma.organizedBattle.update({
      where: { id },
      data,
    });
  }

  async getPlayersInfo(
    guildId: string,
    discordIds: readonly string[],
  ): Promise<Map<string, { elo: number; isVerified: boolean }>> {
    const rows = await this.prisma.playerProfile.findMany({
      where: { guildId, discordId: { in: [...discordIds] } },
      select: { discordId: true, elo: true, isVerified: true, underageFlagged: true },
    });
    const map = new Map<string, { elo: number; isVerified: boolean }>();
    for (const r of rows) {
      map.set(r.discordId, {
        elo: r.elo,
        isVerified: r.isVerified && !r.underageFlagged,
      });
    }
    return map;
  }

  async findActiveQueueBan(
    guildId: string,
    discordId: string,
    now: Date,
  ): Promise<{ expiresAt: Date; reason: string } | null> {
    const ban = await this.prisma.queueBan.findFirst({
      where: {
        guildId,
        targetDiscordId: discordId,
        revokedAt: null,
        expiresAt: { gt: now },
      },
      orderBy: { expiresAt: 'desc' },
      select: { expiresAt: true, reason: true },
    });
    return ban;
  }

  async joinBattleTx(params: {
    battleId: string;
    discordId: string;
    maxPlayers: number;
  }): Promise<OrganizedBattle> {
    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT id FROM "OrganizedBattle" WHERE id = ${params.battleId} FOR UPDATE`;
      const battle = await tx.organizedBattle.findUnique({
        where: { id: params.battleId },
      });
      if (!battle) {
        throw new NotFoundError('couldnt find that battle', 'BATTLE_NOT_FOUND');
      }
      if (battle.status !== 'OPEN') {
        throw new ConflictError(
          'this battle lobby is no longer open',
          'BATTLE_NOT_OPEN',
        );
      }
      if (battle.rosterDiscordIds.includes(params.discordId)) {
        throw new ConflictError(
          'ur already in this battle lobby',
          'ALREADY_IN_BATTLE',
        );
      }
      if (battle.rosterDiscordIds.length >= params.maxPlayers) {
        throw new ConflictError(
          'this battle lobby is already full',
          'BATTLE_FULL',
        );
      }
      return tx.organizedBattle.update({
        where: { id: params.battleId },
        data: {
          rosterDiscordIds: [...battle.rosterDiscordIds, params.discordId],
        },
      });
    });
  }

  async leaveBattleTx(params: {
    battleId: string;
    discordId: string;
  }): Promise<OrganizedBattle> {
    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT id FROM "OrganizedBattle" WHERE id = ${params.battleId} FOR UPDATE`;
      const battle = await tx.organizedBattle.findUnique({
        where: { id: params.battleId },
      });
      if (!battle) {
        throw new NotFoundError('couldnt find that battle', 'BATTLE_NOT_FOUND');
      }
      if (battle.status !== 'OPEN') {
        throw new ConflictError(
          'cant leave once teams are already being split',
          'BATTLE_NOT_OPEN',
        );
      }
      if (!battle.rosterDiscordIds.includes(params.discordId)) {
        throw new ValidationError('ur not in this battle lobby');
      }
      return tx.organizedBattle.update({
        where: { id: params.battleId },
        data: {
          rosterDiscordIds: battle.rosterDiscordIds.filter(
            (id) => id !== params.discordId,
          ),
        },
      });
    });
  }

  async startBattleTx(params: {
    battleId: string;
    requiredPlayers: number;
    expectedTeamSetup: BattleTeamSetup;
    buildTransition: (
      rosterDiscordIds: string[],
    ) => Promise<{
      status: 'DRAFTING' | 'IN_PROGRESS';
      teamADiscordIds: string[];
      teamBDiscordIds: string[];
      captainADiscordId?: string | null;
      captainBDiscordId?: string | null;
      nextPickCaptain?: string | null;
      startedAt?: Date | null;
      avgEloA: number;
      avgEloB: number;
      drafting: boolean;
    }>;
  }): Promise<{
    battle: OrganizedBattle;
    avgEloA: number;
    avgEloB: number;
    drafting: boolean;
  }> {
    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT id FROM "OrganizedBattle" WHERE id = ${params.battleId} FOR UPDATE`;
      const battle = await tx.organizedBattle.findUnique({
        where: { id: params.battleId },
      });
      if (!battle) {
        throw new NotFoundError('couldnt find that battle', 'BATTLE_NOT_FOUND');
      }
      if (battle.status !== 'OPEN') {
        throw new ConflictError(
          'battle already started or closed',
          'BATTLE_NOT_OPEN',
        );
      }
      if (battle.rosterDiscordIds.length !== params.requiredPlayers) {
        throw new ValidationError(
          `need exactly ${params.requiredPlayers} players for ${formatBattleModeLabel(battle.mode)} (currently ${battle.rosterDiscordIds.length}/${params.requiredPlayers})`,
        );
      }
      const next = await params.buildTransition(battle.rosterDiscordIds);
      const updated = await tx.organizedBattle.update({
        where: { id: params.battleId },
        data: {
          status: next.status,
          teamADiscordIds: next.teamADiscordIds,
          teamBDiscordIds: next.teamBDiscordIds,
          ...(next.captainADiscordId !== undefined
            ? { captainADiscordId: next.captainADiscordId }
            : {}),
          ...(next.captainBDiscordId !== undefined
            ? { captainBDiscordId: next.captainBDiscordId }
            : {}),
          ...(next.nextPickCaptain !== undefined
            ? { nextPickCaptain: next.nextPickCaptain }
            : {}),
          ...(next.startedAt !== undefined ? { startedAt: next.startedAt } : {}),
        },
      });
      return {
        battle: updated,
        avgEloA: next.avgEloA,
        avgEloB: next.avgEloB,
        drafting: next.drafting,
      };
    });
  }

  async draftPickTx(params: {
    battleId: string;
    captainDiscordId: string;
    pickedDiscordId: string;
    teamSize: number;
    now: Date;
  }): Promise<{ battle: OrganizedBattle; draftComplete: boolean }> {
    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT id FROM "OrganizedBattle" WHERE id = ${params.battleId} FOR UPDATE`;
      const battle = await tx.organizedBattle.findUnique({
        where: { id: params.battleId },
      });
      if (!battle) {
        throw new NotFoundError('couldnt find that battle', 'BATTLE_NOT_FOUND');
      }
      if (battle.status !== 'DRAFTING') {
        throw new ConflictError(
          'this battle is not currently drafting',
          'NOT_DRAFTING',
        );
      }
      if (battle.nextPickCaptain !== params.captainDiscordId) {
        throw new AuthorizationError('its not ur turn to pick', 'NOT_YOUR_PICK');
      }
      const alreadyPicked = new Set([
        ...battle.teamADiscordIds,
        ...battle.teamBDiscordIds,
      ]);
      if (
        !battle.rosterDiscordIds.includes(params.pickedDiscordId) ||
        alreadyPicked.has(params.pickedDiscordId)
      ) {
        throw new ValidationError('that player is not available to pick');
      }

      const isCapA = params.captainDiscordId === battle.captainADiscordId;
      const teamA = isCapA
        ? [...battle.teamADiscordIds, params.pickedDiscordId]
        : [...battle.teamADiscordIds];
      const teamB = !isCapA
        ? [...battle.teamBDiscordIds, params.pickedDiscordId]
        : [...battle.teamBDiscordIds];

      const remaining = battle.rosterDiscordIds.filter(
        (id) => !teamA.includes(id) && !teamB.includes(id),
      );
      if (remaining.length === 1) {
        if (teamA.length <= teamB.length) {
          teamA.push(remaining[0]!);
        } else {
          teamB.push(remaining[0]!);
        }
      }

      const draftComplete =
        teamA.length >= params.teamSize && teamB.length >= params.teamSize;
      const nextCaptain = draftComplete
        ? null
        : isCapA
          ? battle.captainBDiscordId
          : battle.captainADiscordId;

      const updated = await tx.organizedBattle.update({
        where: { id: params.battleId },
        data: {
          status: draftComplete ? 'IN_PROGRESS' : 'DRAFTING',
          teamADiscordIds: teamA,
          teamBDiscordIds: teamB,
          nextPickCaptain: nextCaptain,
          ...(draftComplete ? { startedAt: params.now } : {}),
        },
      });
      return { battle: updated, draftComplete };
    });
  }

  async cancelBattleTx(battleId: string): Promise<OrganizedBattle> {
    const res = await this.prisma.organizedBattle.updateMany({
      where: {
        id: battleId,
        status: { in: ['OPEN', 'DRAFTING', 'IN_PROGRESS'] },
      },
      data: { status: 'CANCELLED' },
    });
    if (res.count === 0) {
      throw new ConflictError('battle is already finished', 'BATTLE_CLOSED');
    }
    return this.prisma.organizedBattle.findUniqueOrThrow({ where: { id: battleId } });
  }

  async completeBattleTx(params: {
    battleId: string;
    guildId: string;
    winnerTeam: 'A' | 'B';
    winnerDiscordIds: readonly string[];
    loserDiscordIds: readonly string[];
    videoUrl: string | null;
    now: Date;
  }): Promise<{ completed: true; battle: OrganizedBattle } | { completed: false }> {
    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.organizedBattle.updateMany({
        where: { id: params.battleId, status: 'IN_PROGRESS' },
        data: {
          status: 'COMPLETED',
          winnerTeam: params.winnerTeam,
          videoUrl: params.videoUrl,
          completedAt: params.now,
        },
      });
      if (updated.count !== 1) return { completed: false };

      // ONLY touch battleWins / battleLosses — NEVER touch 1v1 Elo or r1..r10 ranks
      for (const id of params.winnerDiscordIds) {
        await tx.playerProfile.upsert({
          where: { guildId_discordId: { guildId: params.guildId, discordId: id } },
          create: {
            guildId: params.guildId,
            discordId: id,
            battleWins: 1,
          },
          update: {
            battleWins: { increment: 1 },
          },
        });
      }
      for (const id of params.loserDiscordIds) {
        await tx.playerProfile.upsert({
          where: { guildId_discordId: { guildId: params.guildId, discordId: id } },
          create: {
            guildId: params.guildId,
            discordId: id,
            battleLosses: 1,
          },
          update: {
            battleLosses: { increment: 1 },
          },
        });
      }

      const battle = await tx.organizedBattle.findUniqueOrThrow({
        where: { id: params.battleId },
      });
      return { completed: true, battle };
    });
  }
}

export class BattleService {
  constructor(
    private readonly store: BattleStore,
    private readonly rbacService: RbacService,
    private readonly loadRbacPolicy: (guildId: string) => Promise<RbacGuildPolicy>,
    private readonly allowedVideoHosts: readonly string[] = [
      'medal.tv',
      'youtube.com',
      'youtu.be',
    ],
  ) {}

  private generateBattleCode(): string {
    return `BTL-${randomInt(100000, 999999)}`;
  }

  private async assertHostOrStaff(
    battle: OrganizedBattle,
    actor: ActorIdentity,
  ): Promise<void> {
    if (actor.discordId === battle.hostDiscordId) return;
    const policy = await this.loadRbacPolicy(battle.guildId);
    const level = this.rbacService.resolveRoleLevel(policy, actor);
    if (level === 'FOUNDER' || level === 'MODERATOR') return;
    throw new AuthorizationError(
      'only the battle host or staff can do that',
      'BATTLE_HOST_REQUIRED',
    );
  }

  async createBattle(params: {
    guildId: string;
    hostDiscordId: string;
    modeInput: string;
    teamSetupInput?: string;
    allowP2W?: boolean;
    note?: string;
    channelId?: string | null;
  }): Promise<OrganizedBattle> {
    const mode = parseBattleMode(params.modeInput);
    const teamSetup = parseBattleTeamSetup(params.teamSetupInput);
    const note = params.note?.trim() ? params.note.trim().slice(0, 200) : null;

    for (let attempt = 0; attempt < 5; attempt += 1) {
      try {
        return await this.store.createBattle({
          battleCode: this.generateBattleCode(),
          guildId: params.guildId,
          hostDiscordId: params.hostDiscordId,
          mode,
          teamSetup,
          allowP2W: params.allowP2W ?? true,
          note,
          channelId: params.channelId ?? null,
        });
      } catch (err: unknown) {
        const code =
          typeof err === 'object' && err !== null && 'code' in err
            ? (err as { code?: string }).code
            : undefined;
        if (code !== 'P2002' || attempt === 4) {
          throw err;
        }
      }
    }
    throw new ConflictError('couldnt allocate unique battle code', 'BATTLE_CODE_COLLISION');
  }

  async attachLobbyMessage(
    battleId: string,
    messageId: string,
  ): Promise<OrganizedBattle> {
    return this.store.updateBattle(battleId, { lobbyMessageId: messageId });
  }

  async attachThreadId(
    battleId: string,
    threadId: string,
  ): Promise<OrganizedBattle> {
    return this.store.updateBattle(battleId, { threadId });
  }

  async joinBattle(params: {
    guildId: string;
    battleCode: string;
    discordId: string;
    now?: Date;
  }): Promise<OrganizedBattle> {
    const now = params.now ?? new Date();
    const battle = await this.store.findBattleByCode(
      params.guildId,
      params.battleCode,
    );
    if (!battle) {
      throw new NotFoundError('couldnt find that battle', 'BATTLE_NOT_FOUND');
    }
    if (battle.status !== 'OPEN') {
      throw new ConflictError('this battle lobby is no longer open', 'BATTLE_NOT_OPEN');
    }

    if (this.store.findActiveQueueBan) {
      const ban = await this.store.findActiveQueueBan(
        params.guildId,
        params.discordId,
        now,
      );
      if (ban) {
        throw new AuthorizationError(
          `you are currently queue banned until <t:${Math.floor(ban.expiresAt.getTime() / 1000)}:R> (${ban.reason})`,
          'QUEUE_BANNED',
        );
      }
    }

    const infoMap = await this.store.getPlayersInfo(params.guildId, [params.discordId]);
    const info = infoMap.get(params.discordId);
    if (!info?.isVerified) {
      throw new AuthorizationError(
        'verify ur roblox account first with /verify',
        'VERIFICATION_REQUIRED',
      );
    }

    const maxPlayers = getBattleTeamSize(battle.mode) * 2;
    if (this.store.joinBattleTx) {
      return this.store.joinBattleTx({
        battleId: battle.id,
        discordId: params.discordId,
        maxPlayers,
      });
    }

    if (battle.rosterDiscordIds.includes(params.discordId)) {
      throw new ConflictError('ur already in this battle lobby', 'ALREADY_IN_BATTLE');
    }

    if (battle.rosterDiscordIds.length >= maxPlayers) {
      throw new ConflictError('this battle lobby is already full', 'BATTLE_FULL');
    }

    return this.store.updateBattle(battle.id, {
      rosterDiscordIds: [...battle.rosterDiscordIds, params.discordId],
    });
  }

  async leaveBattle(params: {
    guildId: string;
    battleCode: string;
    discordId: string;
  }): Promise<OrganizedBattle> {
    const battle = await this.store.findBattleByCode(
      params.guildId,
      params.battleCode,
    );
    if (!battle) {
      throw new NotFoundError('couldnt find that battle', 'BATTLE_NOT_FOUND');
    }
    if (this.store.leaveBattleTx) {
      return this.store.leaveBattleTx({
        battleId: battle.id,
        discordId: params.discordId,
      });
    }
    if (battle.status !== 'OPEN') {
      throw new ConflictError('cant leave once teams are already being split', 'BATTLE_NOT_OPEN');
    }
    if (!battle.rosterDiscordIds.includes(params.discordId)) {
      throw new ValidationError('ur not in this battle lobby');
    }

    return this.store.updateBattle(battle.id, {
      rosterDiscordIds: battle.rosterDiscordIds.filter((id) => id !== params.discordId),
    });
  }

  async startAndSplitTeams(params: {
    guildId: string;
    battleCode: string;
    actor: ActorIdentity;
    now?: Date;
  }): Promise<{
    battle: OrganizedBattle;
    avgEloA: number;
    avgEloB: number;
    drafting: boolean;
  }> {
    const now = params.now ?? new Date();
    const battle = await this.store.findBattleByCode(
      params.guildId,
      params.battleCode,
    );
    if (!battle) {
      throw new NotFoundError('couldnt find that battle', 'BATTLE_NOT_FOUND');
    }
    await this.assertHostOrStaff(battle, params.actor);

    const requiredPlayers = getBattleTeamSize(battle.mode) * 2;
    const buildTransition = async (rosterDiscordIds: string[]) => {
      const infoMap = await this.store.getPlayersInfo(
        params.guildId,
        rosterDiscordIds,
      );
      const playersWithElo = rosterDiscordIds.map((discordId) => ({
        discordId,
        elo: infoMap.get(discordId)?.elo ?? 1000,
      }));

      if (battle.teamSetup === 'CAPTAIN_DRAFT') {
        const sorted = [...playersWithElo].sort((a, b) => b.elo - a.elo);
        const capA = sorted[0]!;
        const capB = sorted[1]!;
        return {
          status: 'DRAFTING' as const,
          captainADiscordId: capA.discordId,
          captainBDiscordId: capB.discordId,
          teamADiscordIds: [capA.discordId],
          teamBDiscordIds: [capB.discordId],
          nextPickCaptain: capA.discordId,
          avgEloA: capA.elo,
          avgEloB: capB.elo,
          drafting: true,
        };
      }

      const split = autoBalanceTeamsByElo(playersWithElo);
      return {
        status: 'IN_PROGRESS' as const,
        teamADiscordIds: split.teamA,
        teamBDiscordIds: split.teamB,
        startedAt: now,
        avgEloA: split.avgEloA,
        avgEloB: split.avgEloB,
        drafting: false,
      };
    };

    if (this.store.startBattleTx) {
      return this.store.startBattleTx({
        battleId: battle.id,
        requiredPlayers,
        expectedTeamSetup: battle.teamSetup,
        buildTransition,
      });
    }

    if (battle.status !== 'OPEN') {
      throw new ConflictError('battle already started or closed', 'BATTLE_NOT_OPEN');
    }
    if (battle.rosterDiscordIds.length !== requiredPlayers) {
      throw new ValidationError(
        `need exactly ${requiredPlayers} players for ${formatBattleModeLabel(battle.mode)} (currently ${battle.rosterDiscordIds.length}/${requiredPlayers})`,
      );
    }

    const next = await buildTransition(battle.rosterDiscordIds);
    const updated = await this.store.updateBattle(battle.id, {
      status: next.status,
      teamADiscordIds: next.teamADiscordIds,
      teamBDiscordIds: next.teamBDiscordIds,
      ...(next.captainADiscordId !== undefined
        ? { captainADiscordId: next.captainADiscordId }
        : {}),
      ...(next.captainBDiscordId !== undefined
        ? { captainBDiscordId: next.captainBDiscordId }
        : {}),
      ...(next.nextPickCaptain !== undefined
        ? { nextPickCaptain: next.nextPickCaptain }
        : {}),
      ...(next.startedAt !== undefined ? { startedAt: next.startedAt } : {}),
    });

    return {
      battle: updated,
      avgEloA: next.avgEloA,
      avgEloB: next.avgEloB,
      drafting: next.drafting,
    };
  }

  async draftPickPlayer(params: {
    guildId: string;
    battleCode: string;
    captainDiscordId: string;
    pickedDiscordId: string;
    now?: Date;
  }): Promise<{
    battle: OrganizedBattle;
    avgEloA: number;
    avgEloB: number;
    draftComplete: boolean;
  }> {
    const now = params.now ?? new Date();
    const battle = await this.store.findBattleByCode(
      params.guildId,
      params.battleCode,
    );
    if (!battle) {
      throw new NotFoundError('couldnt find that battle', 'BATTLE_NOT_FOUND');
    }

    const teamSize = getBattleTeamSize(battle.mode);
    let updated: OrganizedBattle;
    let draftComplete: boolean;

    if (this.store.draftPickTx) {
      const txRes = await this.store.draftPickTx({
        battleId: battle.id,
        captainDiscordId: params.captainDiscordId,
        pickedDiscordId: params.pickedDiscordId,
        teamSize,
        now,
      });
      updated = txRes.battle;
      draftComplete = txRes.draftComplete;
    } else {
      if (battle.status !== 'DRAFTING') {
        throw new ConflictError('this battle is not currently drafting', 'NOT_DRAFTING');
      }
      if (battle.nextPickCaptain !== params.captainDiscordId) {
        throw new AuthorizationError('its not ur turn to pick', 'NOT_YOUR_PICK');
      }

      const alreadyPicked = new Set([
        ...battle.teamADiscordIds,
        ...battle.teamBDiscordIds,
      ]);
      if (
        !battle.rosterDiscordIds.includes(params.pickedDiscordId) ||
        alreadyPicked.has(params.pickedDiscordId)
      ) {
        throw new ValidationError('that player is not available to pick');
      }

      const isCapA = params.captainDiscordId === battle.captainADiscordId;
      const teamA = isCapA
        ? [...battle.teamADiscordIds, params.pickedDiscordId]
        : [...battle.teamADiscordIds];
      const teamB = !isCapA
        ? [...battle.teamBDiscordIds, params.pickedDiscordId]
        : [...battle.teamBDiscordIds];

      const remaining = battle.rosterDiscordIds.filter(
        (id) => !teamA.includes(id) && !teamB.includes(id),
      );

      if (remaining.length === 1) {
        if (teamA.length <= teamB.length) {
          teamA.push(remaining[0]!);
        } else {
          teamB.push(remaining[0]!);
        }
      }

      draftComplete = teamA.length >= teamSize && teamB.length >= teamSize;
      const nextCaptain = draftComplete
        ? null
        : isCapA
          ? battle.captainBDiscordId
          : battle.captainADiscordId;

      updated = await this.store.updateBattle(battle.id, {
        status: draftComplete ? 'IN_PROGRESS' : 'DRAFTING',
        teamADiscordIds: teamA,
        teamBDiscordIds: teamB,
        nextPickCaptain: nextCaptain,
        ...(draftComplete ? { startedAt: now } : {}),
      });
    }

    const infoMap = await this.store.getPlayersInfo(
      params.guildId,
      updated.rosterDiscordIds,
    );
    const avg = (ids: string[]) =>
      ids.length === 0
        ? 1000
        : Math.round(
            ids.reduce((acc, id) => acc + (infoMap.get(id)?.elo ?? 1000), 0) /
              ids.length,
          );

    return {
      battle: updated,
      avgEloA: avg(updated.teamADiscordIds),
      avgEloB: avg(updated.teamBDiscordIds),
      draftComplete,
    };
  }

  async cancelBattle(params: {
    guildId: string;
    battleCode: string;
    actor: ActorIdentity;
  }): Promise<OrganizedBattle> {
    const battle = await this.store.findBattleByCode(
      params.guildId,
      params.battleCode,
    );
    if (!battle) {
      throw new NotFoundError('couldnt find that battle', 'BATTLE_NOT_FOUND');
    }
    await this.assertHostOrStaff(battle, params.actor);
    if (this.store.cancelBattleTx) {
      return this.store.cancelBattleTx(battle.id);
    }
    if (battle.status === 'COMPLETED' || battle.status === 'CANCELLED') {
      throw new ConflictError('battle is already finished', 'BATTLE_CLOSED');
    }
    return this.store.updateBattle(battle.id, { status: 'CANCELLED' });
  }

  async completeBattle(params: {
    guildId: string;
    battleCode: string;
    winnerTeam: 'A' | 'B';
    actor: ActorIdentity;
    videoUrl?: string;
    now?: Date;
  }): Promise<OrganizedBattle> {
    const now = params.now ?? new Date();
    const battle = await this.store.findBattleByCode(
      params.guildId,
      params.battleCode,
    );
    if (!battle) {
      throw new NotFoundError('couldnt find that battle', 'BATTLE_NOT_FOUND');
    }
    await this.assertHostOrStaff(battle, params.actor);
    if (battle.status !== 'IN_PROGRESS') {
      throw new ConflictError('battle is not in progress', 'BATTLE_NOT_ACTIVE');
    }

    let cleanVideoUrl: string | null = null;
    if (params.videoUrl && params.videoUrl.trim().length > 0) {
      cleanVideoUrl = validateAndNormalizeVideoUrl(
        params.videoUrl,
        this.allowedVideoHosts,
      ).rawUrl;
    }

    const winners =
      params.winnerTeam === 'A' ? battle.teamADiscordIds : battle.teamBDiscordIds;
    const losers =
      params.winnerTeam === 'A' ? battle.teamBDiscordIds : battle.teamADiscordIds;

    const res = await this.store.completeBattleTx({
      battleId: battle.id,
      guildId: params.guildId,
      winnerTeam: params.winnerTeam,
      winnerDiscordIds: winners,
      loserDiscordIds: losers,
      videoUrl: cleanVideoUrl,
      now,
    });
    if (!res.completed) {
      throw new ConflictError('battle was already recorded', 'ALREADY_COMPLETED');
    }
    return res.battle;
  }
}
