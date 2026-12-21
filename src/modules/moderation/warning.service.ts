import { EmbedBuilder } from 'discord.js';
import type { PlayerWarning, PrismaClient } from '@prisma/client';
import {
  AuthorizationError,
  NotFoundError,
  ValidationError,
} from '../../shared/errors.js';
import type { StaffAuditService } from '../security/audit.service.js';

export type WarningCategory =
  | 'TOXICITY'
  | 'GAMEPLAY'
  | 'RACISM'
  | 'SEVERE'
  | 'OTHER';

export const WARNING_CATEGORIES: readonly WarningCategory[] = [
  'TOXICITY',
  'GAMEPLAY',
  'RACISM',
  'SEVERE',
  'OTHER',
] as const;

export interface WarningStore {
  create(data: {
    guildId: string;
    targetDiscordId: string;
    moderatorDiscordId: string;
    reason: string;
    category: WarningCategory;
  }): Promise<PlayerWarning>;
  listActive(
    guildId: string,
    targetDiscordId: string,
    limit: number,
  ): Promise<{ items: PlayerWarning[]; totalActive: number; totalRevoked: number }>;
  findById(guildId: string, warningId: string): Promise<PlayerWarning | null>;
  revoke(params: {
    id: string;
    revokedByDiscordId: string;
    revokeReason: string;
    now: Date;
  }): Promise<PlayerWarning>;
}

export class PrismaWarningStore implements WarningStore {
  constructor(private readonly prisma: PrismaClient) {}

  async create(data: {
    guildId: string;
    targetDiscordId: string;
    moderatorDiscordId: string;
    reason: string;
    category: WarningCategory;
  }): Promise<PlayerWarning> {
    return this.prisma.playerWarning.create({ data });
  }

  async listActive(
    guildId: string,
    targetDiscordId: string,
    limit: number,
  ): Promise<{ items: PlayerWarning[]; totalActive: number; totalRevoked: number }> {
    const [items, totalActive, totalRevoked] = await Promise.all([
      this.prisma.playerWarning.findMany({
        where: { guildId, targetDiscordId, active: true },
        orderBy: { createdAt: 'desc' },
        take: limit,
      }),
      this.prisma.playerWarning.count({
        where: { guildId, targetDiscordId, active: true },
      }),
      this.prisma.playerWarning.count({
        where: { guildId, targetDiscordId, active: false },
      }),
    ]);
    return { items, totalActive, totalRevoked };
  }

  async findById(guildId: string, warningId: string): Promise<PlayerWarning | null> {
    return this.prisma.playerWarning.findFirst({
      where: { guildId, id: warningId },
    });
  }

  async revoke(params: {
    id: string;
    revokedByDiscordId: string;
    revokeReason: string;
    now: Date;
  }): Promise<PlayerWarning> {
    return this.prisma.playerWarning.update({
      where: { id: params.id },
      data: {
        active: false,
        revokedByDiscordId: params.revokedByDiscordId,
        revokedAt: params.now,
        revokeReason: params.revokeReason,
      },
    });
  }
}

export function getWarningPenaltyGuidance(activeCount: number): string {
  if (activeCount <= 1) return 'Warning #1 (Official Warning)';
  if (activeCount === 2) {
    return 'Warning #2 (Final Warning — 24h Timeout / Queue Ban recommended)';
  }
  return 'Threshold Reached (1 Season Ban+ recommended)';
}

export function buildWarningsEmbed(params: {
  targetDiscordId: string;
  items: PlayerWarning[];
  totalActive: number;
  totalRevoked: number;
}): EmbedBuilder {
  const { targetDiscordId, items, totalActive, totalRevoked } = params;
  const desc =
    totalActive === 0
      ? `<@${targetDiscordId}> has **0 active warnings**. Clean record.`
      : `<@${targetDiscordId}> has **${totalActive} active warning(s)**.\nGuidance: **${getWarningPenaltyGuidance(totalActive)}**`;

  const embed = new EmbedBuilder()
    .setTitle(`⚠️ Warning Record • ${totalActive} Active`)
    .setColor(totalActive === 0 ? 0x22c55e : totalActive === 1 ? 0xf59e0b : 0xef4444)
    .setDescription(desc.slice(0, 4096))
    .setTimestamp();

  const displayed = items.slice(0, 15);
  if (displayed.length > 0) {
    const lines: string[] = [];
    for (const w of displayed) {
      const unix = Math.floor(w.createdAt.getTime() / 1000);
      const shortId = w.id.slice(-8);
      const safeReason =
        w.reason.length > 160 ? `${w.reason.slice(0, 157)}...` : w.reason;
      lines.push(
        `• \`${shortId}\` [\`${w.category}\`] <t:${unix}:R> by <@${w.moderatorDiscordId}>\n  Reason: ${safeReason}`,
      );
    }
    // Chunk safely into <= 1000-char fields
    let chunk: string[] = [];
    let len = 0;
    let part = 1;
    for (const line of lines) {
      if (len + line.length + 1 > 980 && chunk.length > 0) {
        embed.addFields({
          name: part === 1 ? 'Active Warnings' : `Active Warnings (${part})`,
          value: chunk.join('\n'),
          inline: false,
        });
        chunk = [];
        len = 0;
        part += 1;
      }
      chunk.push(line);
      len += line.length + 1;
    }
    if (chunk.length > 0) {
      embed.addFields({
        name: part === 1 ? 'Active Warnings' : `Active Warnings (${part})`,
        value: chunk.join('\n'),
        inline: false,
      });
    }
  }

  const footerText =
    totalActive > 15
      ? `Showing 15 of ${totalActive} active warnings • ${totalRevoked} revoked`
      : `${totalActive} active • ${totalRevoked} revoked • Ability Arena League (AAL)`;
  embed.setFooter({ text: footerText });

  return embed;
}

export class WarningService {
  constructor(
    private readonly store: WarningStore,
    private readonly auditService: StaffAuditService,
  ) {}

  async issueWarning(params: {
    guildId: string;
    targetDiscordId: string;
    targetIsBot?: boolean;
    targetIsOwner?: boolean;
    targetIsFounder?: boolean;
    targetHighestRolePos?: number;
    moderatorDiscordId: string;
    moderatorIsOwner?: boolean;
    moderatorIsFounder?: boolean;
    moderatorHighestRolePos?: number;
    reason: string;
    category?: string;
  }): Promise<{ warning: PlayerWarning; activeCount: number; guidance: string }> {
    if (params.targetDiscordId === params.moderatorDiscordId) {
      throw new ValidationError('You cannot warn yourself.');
    }
    if (params.targetIsBot) {
      throw new ValidationError('You cannot warn a bot.');
    }
    if (params.targetIsOwner) {
      throw new AuthorizationError('You cannot warn the Server Owner.', 'IMMUNE_TARGET');
    }
    if (params.targetIsFounder && !params.moderatorIsOwner) {
      throw new AuthorizationError('You cannot warn a Founder.', 'IMMUNE_TARGET');
    }
    if (
      !params.moderatorIsOwner &&
      !params.moderatorIsFounder &&
      typeof params.targetHighestRolePos === 'number' &&
      typeof params.moderatorHighestRolePos === 'number' &&
      params.targetHighestRolePos >= params.moderatorHighestRolePos
    ) {
      throw new AuthorizationError(
        'Role hierarchy error: you cannot warn a member with an equal or higher role.',
        'ROLE_HIERARCHY_BLOCKED',
      );
    }

    const cleanedReason = params.reason.trim().slice(0, 500);
    if (!cleanedReason) {
      throw new ValidationError('Please provide a warning reason (1–500 characters).');
    }
    const rawCat = (params.category ?? 'OTHER').trim().toUpperCase();
    const category: WarningCategory = (WARNING_CATEGORIES as readonly string[]).includes(rawCat)
      ? (rawCat as WarningCategory)
      : 'OTHER';

    const warning = await this.store.create({
      guildId: params.guildId,
      targetDiscordId: params.targetDiscordId,
      moderatorDiscordId: params.moderatorDiscordId,
      reason: cleanedReason,
      category,
    });

    const { totalActive } = await this.store.listActive(
      params.guildId,
      params.targetDiscordId,
      1,
    );
    const guidance = getWarningPenaltyGuidance(totalActive);

    await this.auditService.record({
      guildId: params.guildId,
      actorDiscordId: params.moderatorDiscordId,
      actorRoleLevel: params.moderatorIsOwner || params.moderatorIsFounder ? 'FOUNDER' : 'MODERATOR',
      action: 'warn',
      targetDiscordId: params.targetDiscordId,
      targetEntityId: warning.id,
      reason: `[${category}] ${cleanedReason}`,
      allowed: true,
      metadata: { warningId: warning.id, category, activeCount: totalActive },
    });

    return { warning, activeCount: totalActive, guidance };
  }

  async getWarnings(params: {
    guildId: string;
    targetDiscordId: string;
  }): Promise<{ items: PlayerWarning[]; totalActive: number; totalRevoked: number }> {
    return this.store.listActive(params.guildId, params.targetDiscordId, 15);
  }

  async revokeWarning(params: {
    guildId: string;
    warningId: string;
    actorDiscordId: string;
    actorIsOwnerOrFounder: boolean;
    reason: string;
  }): Promise<PlayerWarning> {
    if (!params.actorIsOwnerOrFounder) {
      throw new AuthorizationError(
        'Only the Server Owner or Founders can remove/revoke warnings.',
        'OWNER_OR_FOUNDER_ONLY',
      );
    }
    const existing = await this.store.findById(params.guildId, params.warningId.trim());
    if (!existing) {
      throw new NotFoundError('Warning not found in this server.', 'WARNING_NOT_FOUND');
    }
    if (!existing.active) {
      throw new ValidationError('That warning has already been revoked.');
    }
    const cleanedReason = params.reason.trim().slice(0, 400) || 'Revoked by Owner/Founder';
    const updated = await this.store.revoke({
      id: existing.id,
      revokedByDiscordId: params.actorDiscordId,
      revokeReason: cleanedReason,
      now: new Date(),
    });
    await this.auditService.record({
      guildId: params.guildId,
      actorDiscordId: params.actorDiscordId,
      actorRoleLevel: 'FOUNDER',
      action: 'warn-remove',
      targetDiscordId: existing.targetDiscordId,
      targetEntityId: existing.id,
      reason: cleanedReason,
      allowed: true,
    });
    return updated;
  }
}
