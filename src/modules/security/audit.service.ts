import type { Prisma, PrismaClient, StaffAuditLog, StaffRoleLevel } from '@prisma/client';
import type { Logger } from 'pino';

export interface RecordAuditInput {
  guildId: string;
  actorDiscordId: string;
  actorRoleLevel: StaffRoleLevel | null;
  action: string;
  isPenaltyAction?: boolean;
  targetDiscordId?: string | null;
  targetEntityId?: string | null;
  reason: string;
  allowed: boolean;
  metadata?: Record<string, unknown>;
}

export interface AuditLogStore {
  create(entry: RecordAuditInput): Promise<StaffAuditLog>;
  countRecentAllowedPenalties(
    guildId: string,
    actorDiscordId: string,
    since: Date,
  ): Promise<number>;
}

export class PrismaAuditLogStore implements AuditLogStore {
  constructor(private readonly prisma: PrismaClient) {}

  async create(entry: RecordAuditInput): Promise<StaffAuditLog> {
    return this.prisma.staffAuditLog.create({
      data: {
        guildId: entry.guildId,
        actorDiscordId: entry.actorDiscordId,
        actorRoleLevel: entry.actorRoleLevel,
        action: entry.action,
        isPenaltyAction: entry.isPenaltyAction ?? false,
        targetDiscordId: entry.targetDiscordId ?? null,
        targetEntityId: entry.targetEntityId ?? null,
        reason: entry.reason,
        allowed: entry.allowed,
        metadataJson: entry.metadata
          ? (entry.metadata as Prisma.InputJsonValue)
          : undefined,
      },
    });
  }

  async countRecentAllowedPenalties(
    guildId: string,
    actorDiscordId: string,
    since: Date,
  ): Promise<number> {
    return this.prisma.staffAuditLog.count({
      where: {
        guildId,
        actorDiscordId,
        isPenaltyAction: true,
        allowed: true,
        createdAt: { gte: since },
      },
    });
  }
}

export type AuditSink = (entry: StaffAuditLog) => Promise<void> | void;

export class StaffAuditService {
  private readonly sinks: AuditSink[] = [];

  constructor(
    private readonly store: AuditLogStore,
    private readonly logger: Logger,
  ) {}

  addSink(sink: AuditSink): void {
    this.sinks.push(sink);
  }

  async record(input: RecordAuditInput): Promise<StaffAuditLog> {
    const saved = await this.store.create(input);

    for (const sink of this.sinks) {
      try {
        await sink(saved);
      } catch (err) {
        this.logger.error(
          { err, auditId: saved.id, action: saved.action },
          'Failed to dispatch staff audit log sink',
        );
      }
    }

    return saved;
  }

  async countRecentAllowedPenalties(
    guildId: string,
    actorDiscordId: string,
    windowMs = 60 * 60 * 1000,
    now = new Date(),
  ): Promise<number> {
    const since = new Date(now.getTime() - windowMs);
    return this.store.countRecentAllowedPenalties(guildId, actorDiscordId, since);
  }
}
