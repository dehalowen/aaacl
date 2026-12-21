import { randomUUID } from 'node:crypto';
import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  MessageFlags,
  type ButtonInteraction,
  type Client,
  type MessageActionRowComponentBuilder,
  type TextChannel,
} from 'discord.js';
import type { AbilityOption, MatchMode } from '@prisma/client';
import type { Logger } from 'pino';
import { DomainError } from '../../shared/errors.js';
import type { HybridCommandDefinition } from '../../bot/commands/types.js';
import { AAL_BRAND } from '../../http/portal/aal-brand.js';
import {
  ANTI_STALLING_RULE_SHORT,
  CROSS_REGION_HOST_RULE,
  LARGE_ELO_GAP_THRESHOLD,
  formatRegionBadge,
  getPingTierBadge,
} from './region.utils.js';
import {
  formatSignedElo,
  previewMatchStakes,
  type MatchStakesPreview,
} from '../elo/aacl-elo-calculator.js';
import type { MatchGuildPolicy, MatchmakingService } from './matchmaking.service.js';
import { provisionPrivateMatchThread } from './match-discord.handlers.js';

export const DUEL_ACCEPT_PREFIX = 'aal:duel:acc:';
export const DUEL_DECLINE_PREFIX = 'aal:duel:dec:';
export const DUEL_CANCEL_PREFIX = 'aal:duel:can:';
export const DUEL_EXPIRE_MS = 60_000;
export const DUEL_COOLDOWN_MS = 15_000;
const MAX_PENDING_DUELS = 500;
const MAX_COOLDOWN_ENTRIES = 2_000;

export interface PendingDuel {
  id: string;
  guildId: string;
  channelId: string;
  messageId: string | null;
  challengerDiscordId: string;
  opponentDiscordId: string;
  abilityA: AbilityOption;
  abilityB: AbilityOption;
  matchMode: MatchMode;
  stakes: MatchStakesPreview;
  regionA?: string | null;
  regionB?: string | null;
  eloGap?: number;
  createdAtMs: number;
  expiresAtMs: number;
  state: 'PENDING' | 'CLAIMED' | 'DECLINED' | 'CANCELLED' | 'EXPIRED';
  expireTimer?: NodeJS.Timeout;
}

export class DuelChallengeManager {
  private readonly pending = new Map<string, PendingDuel>();
  private readonly cooldowns = new Map<string, number>();

  pruneExpired(nowMs = Date.now()): void {
    for (const [id, d] of this.pending.entries()) {
      if (d.expiresAtMs <= nowMs - 60_000 || d.state !== 'PENDING') {
        if (d.expireTimer) clearTimeout(d.expireTimer);
        if (d.expiresAtMs <= nowMs - 60_000) this.pending.delete(id);
      }
    }
    for (const [key, until] of this.cooldowns.entries()) {
      if (until <= nowMs) this.cooldowns.delete(key);
    }
  }

  checkAndSetCooldown(guildId: string, userId: string, nowMs = Date.now()): number {
    this.pruneExpired(nowMs);
    const key = `${guildId}:${userId}`;
    const until = this.cooldowns.get(key) ?? 0;
    if (until > nowMs) {
      return Math.ceil((until - nowMs) / 1000);
    }
    if (this.cooldowns.size >= MAX_COOLDOWN_ENTRIES) {
      const oldest = this.cooldowns.keys().next().value;
      if (oldest) this.cooldowns.delete(oldest);
    }
    this.cooldowns.set(key, nowMs + DUEL_COOLDOWN_MS);
    return 0;
  }

  create(params: Omit<PendingDuel, 'id' | 'messageId' | 'createdAtMs' | 'expiresAtMs' | 'state'>): PendingDuel {
    const nowMs = Date.now();
    this.pruneExpired(nowMs);
    if (this.pending.size >= MAX_PENDING_DUELS) {
      const oldest = this.pending.keys().next().value;
      if (oldest) this.pending.delete(oldest);
    }
    const duel: PendingDuel = {
      ...params,
      id: randomUUID().slice(0, 8),
      messageId: null,
      createdAtMs: nowMs,
      expiresAtMs: nowMs + DUEL_EXPIRE_MS,
      state: 'PENDING',
    };
    this.pending.set(duel.id, duel);
    return duel;
  }

  get(id: string): PendingDuel | undefined {
    return this.pending.get(id);
  }

  claim(id: string, nowMs = Date.now()): { ok: true; duel: PendingDuel } | { ok: false; reason: string } {
    const duel = this.pending.get(id);
    if (!duel) return { ok: false, reason: 'This duel challenge has expired or no longer exists.' };
    if (duel.state !== 'PENDING') return { ok: false, reason: `This duel is already ${duel.state.toLowerCase()}.` };
    if (duel.expiresAtMs <= nowMs) {
      duel.state = 'EXPIRED';
      if (duel.expireTimer) clearTimeout(duel.expireTimer);
      return { ok: false, reason: 'This duel challenge expired (60s window).' };
    }
    duel.state = 'CLAIMED';
    if (duel.expireTimer) clearTimeout(duel.expireTimer);
    return { ok: true, duel };
  }

  releaseToPending(id: string): void {
    const duel = this.pending.get(id);
    if (duel && duel.state === 'CLAIMED') {
      duel.state = 'PENDING';
    }
  }

  markTerminal(id: string, state: 'DECLINED' | 'CANCELLED' | 'EXPIRED'): PendingDuel | null {
    const duel = this.pending.get(id);
    if (!duel || duel.state !== 'PENDING') return null;
    duel.state = state;
    if (duel.expireTimer) clearTimeout(duel.expireTimer);
    return duel;
  }
}

export function resolveDuelMatchMode(a: AbilityOption, b: AbilityOption): MatchMode {
  if (a.tier === 'P2W' && b.tier === 'P2W') return 'P2W_VS_P2W';
  if (a.tier === 'F2P' && b.tier === 'F2P') return 'F2P_VS_F2P';
  return 'P2W_VS_F2P';
}

export function buildDuelChallengePayload(params: {
  duel: PendingDuel;
  disabled?: boolean;
  statusBanner?: string;
  threadId?: string | null;
  matchCode?: string | null;
  publicBaseUrl?: string | null;
}): {
  content: string;
  embeds: EmbedBuilder[];
  components: ActionRowBuilder<MessageActionRowComponentBuilder>[];
} {
  const { duel, disabled = false, statusBanner, threadId, matchCode, publicBaseUrl } = params;
  const isMirror = duel.abilityA.code.toLowerCase() === duel.abilityB.code.toLowerCase();
  const modeLabel =
    duel.matchMode === 'P2W_VS_P2W'
      ? 'P2W vs P2W'
      : duel.matchMode === 'P2W_VS_F2P'
        ? 'P2W vs F2P'
        : 'F2P vs F2P';
  const expUnix = Math.floor(duel.expiresAtMs / 1000);
  const o = duel.stakes.outcomes;

  const title = statusBanner
    ? statusBanner
    : `⚔️ ${AAL_BRAND.shortName} • 1v1 Duel Challenge`;

  const color = statusBanner?.includes('LIVE')
    ? 0x22c55e
    : statusBanner?.includes('DECLINED') ||
        statusBanner?.includes('CANCELLED') ||
        statusBanner?.includes('EXPIRED')
      ? 0x64748b
      : AAL_BRAND.colorPrimaryInt;

  const pingTier = getPingTierBadge(duel.regionA, duel.regionB);
  const gapWarn =
    typeof duel.eloGap === 'number' && duel.eloGap > LARGE_ELO_GAP_THRESHOLD
      ? ` • ⚠️ **Large ELO Gap (${duel.eloGap})**`
      : '';
  const regionLine =
    duel.regionA || duel.regionB
      ? `**Regions:** ${formatRegionBadge(duel.regionA)} vs ${formatRegionBadge(duel.regionB)} • ${pingTier.label}${gapWarn}`
      : gapWarn
        ? `⚠️ **Large ELO Gap (${duel.eloGap})**`
        : '';

  const embed = new EmbedBuilder()
    .setTitle(title)
    .setColor(color)
    .setDescription(
      [
        `**Matchup:** <@${duel.challengerDiscordId}> (**${duel.abilityA.name}**) **VS** <@${duel.opponentDiscordId}> (**${duel.abilityB.name}**)`,
        `**Mode:** \`${modeLabel}\`${isMirror ? ' • **Mirror Match**' : ''}`,
        regionLine,
        pingTier.isCrossRegion ? `*${CROSS_REGION_HOST_RULE}*` : '',
        threadId ? `**Match Thread:** <#${threadId}>` : `**Expires:** <t:${expUnix}:R>`,
      ]
        .filter(Boolean)
        .join('\n'),
    )
    .addFields(
      {
        name: 'Ranked ELO Preview (Challenger / Opponent)',
        value: [
          `3-0: \`${formatSignedElo(o.win3_0.deltaA)}\` / \`${formatSignedElo(o.win3_0.deltaB)}\``,
          `2-1: \`${formatSignedElo(o.win2_1.deltaA)}\` / \`${formatSignedElo(o.win2_1.deltaB)}\``,
          `1.5-1.5: \`${formatSignedElo(o.draw1_5.deltaA)}\` / \`${formatSignedElo(o.draw1_5.deltaB)}\``,
          `1-2: \`${formatSignedElo(o.loss1_2.deltaA)}\` / \`${formatSignedElo(o.loss1_2.deltaB)}\``,
          `0-3: \`${formatSignedElo(o.loss0_3.deltaA)}\` / \`${formatSignedElo(o.loss0_3.deltaB)}\``,
        ].join('\n'),
        inline: false,
      },
      {
        name: 'Anti-Stalling Rule',
        value: `🚫 ${ANTI_STALLING_RULE_SHORT}`,
        inline: false,
      },
    )
    .setFooter({ text: `${AAL_BRAND.fullName} (${AAL_BRAND.shortName}) • Ranked 1v1 Duel` })
    .setTimestamp();

  const row = new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId(`${DUEL_ACCEPT_PREFIX}${duel.id}`)
      .setLabel('Accept Duel')
      .setEmoji('⚔️')
      .setStyle(ButtonStyle.Success)
      .setDisabled(disabled),
    new ButtonBuilder()
      .setCustomId(`${DUEL_DECLINE_PREFIX}${duel.id}`)
      .setLabel('Decline')
      .setEmoji('✖️')
      .setStyle(ButtonStyle.Danger)
      .setDisabled(disabled),
    new ButtonBuilder()
      .setCustomId(`${DUEL_CANCEL_PREFIX}${duel.id}`)
      .setLabel('Cancel')
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(disabled),
  );

  const cleanBase = publicBaseUrl?.trim().replace(/\/+$/, '');
  if (
    matchCode &&
    cleanBase &&
    /^https?:\/\/.+/i.test(cleanBase) &&
    !/^https?:\/\/(localhost|127\.0\.0\.1)(:|\/|$)/i.test(cleanBase)
  ) {
    row.addComponents(
      new ButtonBuilder()
        .setLabel('Match Card')
        .setStyle(ButtonStyle.Link)
        .setURL(`${cleanBase}/match/${encodeURIComponent(matchCode)}`)
        .setEmoji('📊'),
    );
  }

  return {
    content: statusBanner
      ? statusBanner
      : `<@${duel.opponentDiscordId}>, you have been challenged to a ranked 1v1 duel by <@${duel.challengerDiscordId}>!`,
    embeds: [embed],
    components: [row],
  };
}

export function createDirectDuelCommand(deps: {
  matchmakingService: MatchmakingService;
  duelManager: DuelChallengeManager;
  getClient: () => Client | null;
  getHoneypotChannelId?: (guildId: string) => Promise<string | null>;
  validateDuelPair: (params: {
    guildId: string;
    challengerDiscordId: string;
    opponentDiscordId: string;
  }) => Promise<{
    abilityList: AbilityOption[];
    eloA: number;
    matchesPlayedA: number;
    eloB: number;
    matchesPlayedB: number;
    priorMatches24h: number;
  }>;
  logger: Logger;
  publicBaseUrl?: string;
}): HybridCommandDefinition {
  return {
    name: '1v1',
    description: 'directly challenge a player to a ranked 1v1 duel with chosen abilities',
    accessLevel: 'VERIFIED_PLAYER',
    options: [
      {
        name: 'player',
        description: 'opponent to challenge',
        type: 'user',
        required: true,
      },
      {
        name: 'my_ability',
        description: 'your ability (F2P or P2W)',
        type: 'string',
        required: true,
        autocomplete: true,
      },
      {
        name: 'opponent_ability',
        description: 'opponent ability (F2P or P2W)',
        type: 'string',
        required: true,
        autocomplete: true,
      },
    ],
    async autocomplete(ctx) {
      if (
        ctx.focusedOptionName === 'my_ability' ||
        ctx.focusedOptionName === 'opponent_ability'
      ) {
        return deps.matchmakingService.autocompleteAbilities(
          ctx.guildId,
          ctx.focusedValue,
        );
      }
      return [];
    },
    async execute(ctx) {
      if (deps.getHoneypotChannelId) {
        const honeypotId = await deps.getHoneypotChannelId(ctx.guildId);
        if (honeypotId && ctx.channelId === honeypotId) {
          await ctx.reply({
            content: 'You cannot run `/1v1` inside the honeypot channel.',
            ephemeral: true,
          });
          return;
        }
      }

      const opponentId = String(ctx.args.player ?? '').trim();
      const myAbilityInput = String(ctx.args.my_ability ?? '').trim();
      const oppAbilityInput = String(ctx.args.opponent_ability ?? '').trim();

      if (!opponentId) {
        await ctx.reply({ content: 'Please select an opponent.', ephemeral: true });
        return;
      }
      if (opponentId === ctx.actorDiscordId) {
        await ctx.reply({ content: 'You cannot duel yourself.', ephemeral: true });
        return;
      }

      const client = deps.getClient();
      if (client?.isReady()) {
        const oppUser = await client.users.fetch(opponentId).catch(() => null);
        if (oppUser?.bot) {
          await ctx.reply({ content: 'You cannot duel a bot.', ephemeral: true });
          return;
        }
      }

      const waitSec = deps.duelManager.checkAndSetCooldown(
        ctx.guildId,
        ctx.actorDiscordId,
      );
      if (waitSec > 0) {
        await ctx.reply({
          content: `Please wait **${waitSec}s** before sending another duel challenge.`,
          ephemeral: true,
        });
        return;
      }

      const info = await deps.validateDuelPair({
        guildId: ctx.guildId,
        challengerDiscordId: ctx.actorDiscordId,
        opponentDiscordId: opponentId,
      });

      const findAbility = (raw: string): AbilityOption | undefined => {
        const low = raw.toLowerCase();
        return info.abilityList.find(
          (a) => a.code.toLowerCase() === low || a.name.toLowerCase() === low,
        );
      };

      const abilityA = findAbility(myAbilityInput);
      const abilityB = findAbility(oppAbilityInput);
      if (!abilityA) {
        await ctx.reply({
          content: `Unknown ability \`${myAbilityInput}\`. Use the autocomplete menu.`,
          ephemeral: true,
        });
        return;
      }
      if (!abilityB) {
        await ctx.reply({
          content: `Unknown opponent ability \`${oppAbilityInput}\`. Use the autocomplete menu.`,
          ephemeral: true,
        });
        return;
      }

      const matchMode = resolveDuelMatchMode(abilityA, abilityB);
      const stakes = previewMatchStakes(
        { elo: info.eloA, rankedMatchesPlayed: info.matchesPlayedA },
        { elo: info.eloB, rankedMatchesPlayed: info.matchesPlayedB },
        info.priorMatches24h,
      );

      const duel = deps.duelManager.create({
        guildId: ctx.guildId,
        channelId: ctx.channelId,
        challengerDiscordId: ctx.actorDiscordId,
        opponentDiscordId: opponentId,
        abilityA,
        abilityB,
        matchMode,
        stakes,
      });

      const payload = buildDuelChallengePayload({
        duel,
        publicBaseUrl: deps.publicBaseUrl,
      });

      // Post public duel card in the designated duel channel
      if (client?.isReady()) {
        const ch = await client.channels.fetch(ctx.channelId).catch(() => null);
        if (ch && ch.isTextBased() && 'send' in ch) {
          const sent = await (ch as TextChannel).send(payload);
          duel.messageId = sent.id;

          duel.expireTimer = setTimeout(() => {
            const expired = deps.duelManager.markTerminal(duel.id, 'EXPIRED');
            if (!expired || !duel.messageId) return;
            void sent
              .edit(
                buildDuelChallengePayload({
                  duel: expired,
                  disabled: true,
                  statusBanner: '⌛ Duel Challenge Expired (60s)',
                }),
              )
              .catch(() => undefined);
          }, DUEL_EXPIRE_MS);
          duel.expireTimer.unref?.();

          await ctx.reply({
            content: `Duel challenge sent to <@${opponentId}>!`,
            ephemeral: true,
          });
          return;
        }
      }

      await ctx.reply(payload);
    },
  };
}

export async function handleDuelButtonInteraction(params: {
  interaction: ButtonInteraction;
  client: Client;
  duelManager: DuelChallengeManager;
  matchmakingService: MatchmakingService;
  loadGuildPolicy: (guildId: string) => Promise<MatchGuildPolicy>;
  onMatchThreadCreated?: (matchId: string, guildId: string, threadId: string) => void;
  logger: Logger;
  publicBaseUrl?: string;
}): Promise<boolean> {
  const {
    interaction,
    client,
    duelManager,
    matchmakingService,
    loadGuildPolicy,
    onMatchThreadCreated,
    logger,
    publicBaseUrl,
  } = params;
  const id = interaction.customId;
  const isAccept = id.startsWith(DUEL_ACCEPT_PREFIX);
  const isDecline = id.startsWith(DUEL_DECLINE_PREFIX);
  const isCancel = id.startsWith(DUEL_CANCEL_PREFIX);
  if (!isAccept && !isDecline && !isCancel) return false;
  if (!interaction.guildId) return true;

  const duelId = isAccept
    ? id.slice(DUEL_ACCEPT_PREFIX.length)
    : isDecline
      ? id.slice(DUEL_DECLINE_PREFIX.length)
      : id.slice(DUEL_CANCEL_PREFIX.length);

  const duel = duelManager.get(duelId);
  if (!duel) {
    // P2.3: Cleanly disable buttons on stale/restarted duel cards before replying
    if (interaction.message?.components?.length) {
      const disabledRows = interaction.message.components.map((row) => {
        const json = row.toJSON() as { type: number; components?: Array<Record<string, unknown>> };
        return {
          ...json,
          components: (json.components ?? []).map((c) => ({ ...c, disabled: true })),
        };
      });
      await interaction.message
        .edit({ components: disabledRows as never })
        .catch(() => undefined);
    }
    await interaction.reply({
      content: 'This duel offer has expired. Run /1v1 again.',
      flags: MessageFlags.Ephemeral,
    });
    return true;
  }

  // Strict permission checks
  if ((isAccept || isDecline) && interaction.user.id !== duel.opponentDiscordId) {
    await interaction.reply({
      content: 'Only the challenged player can respond to this duel.',
      flags: MessageFlags.Ephemeral,
    });
    return true;
  }
  if (isCancel && interaction.user.id !== duel.challengerDiscordId) {
    await interaction.reply({
      content: 'Only the challenger can cancel this duel.',
      flags: MessageFlags.Ephemeral,
    });
    return true;
  }

  try {
    if (isDecline) {
      const done = duelManager.markTerminal(duelId, 'DECLINED');
      if (!done) {
        await interaction.reply({
          content: 'This duel is no longer pending.',
          flags: MessageFlags.Ephemeral,
        });
        return true;
      }
      await interaction.deferUpdate();
      await interaction.editReply(
        buildDuelChallengePayload({
          duel: done,
          disabled: true,
          statusBanner: `✖️ Duel Declined by <@${duel.opponentDiscordId}>`,
        }),
      );
      return true;
    }

    if (isCancel) {
      const done = duelManager.markTerminal(duelId, 'CANCELLED');
      if (!done) {
        await interaction.reply({
          content: 'This duel is no longer pending.',
          flags: MessageFlags.Ephemeral,
        });
        return true;
      }
      await interaction.deferUpdate();
      await interaction.editReply(
        buildDuelChallengePayload({
          duel: done,
          disabled: true,
          statusBanner: `🚫 Duel Cancelled by <@${duel.challengerDiscordId}>`,
        }),
      );
      return true;
    }

    // Accept flow — atomic claim
    const claimed = duelManager.claim(duelId);
    if (!claimed.ok) {
      await interaction.reply({
        content: claimed.reason,
        flags: MessageFlags.Ephemeral,
      });
      return true;
    }

    await interaction.deferUpdate();

    const isMirror =
      duel.abilityA.code.toLowerCase() === duel.abilityB.code.toLowerCase();
    const joined = await matchmakingService.createMatchedPairFromQueue({
      guildId: duel.guildId,
      playerADiscordId: duel.challengerDiscordId,
      playerBDiscordId: duel.opponentDiscordId,
      abilityCode: duel.abilityA.code,
      abilityName: duel.abilityA.name,
      opponentAbilityCode: isMirror ? undefined : duel.abilityB.code,
      opponentAbilityName: isMirror ? undefined : duel.abilityB.name,
      matchMode: duel.matchMode,
      matchmakingNote: 'Direct /1v1 Duel',
    });

    const policy = await loadGuildPolicy(duel.guildId);
    let threadId = policy.searchChannelId
      ? await provisionPrivateMatchThread({
          client,
          joined,
          policy,
          fallbackChannelId: policy.searchChannelId,
          matchmakingService,
          logger,
        })
      : null;

    // Fallback to the duel channel only if searchChannelId is unset or thread creation there failed
    if (!threadId) {
      threadId = await provisionPrivateMatchThread({
        client,
        joined,
        policy: { ...policy, searchChannelId: duel.channelId },
        fallbackChannelId: duel.channelId,
        matchmakingService,
        logger,
      });
    }

    if (!threadId) {
      await matchmakingService.rollbackJoinedMatch(joined.match.id).catch(() => undefined);
      duelManager.releaseToPending(duelId);
      await interaction.followUp({
        content: 'Could not create the private 1v1 match thread. Please check bot permissions and try again.',
        flags: MessageFlags.Ephemeral,
      });
      return true;
    }

    if (onMatchThreadCreated) {
      onMatchThreadCreated(joined.match.id, duel.guildId, threadId);
    }

    await interaction.editReply(
      buildDuelChallengePayload({
        duel,
        disabled: true,
        statusBanner: `🔥 DUEL ACCEPTED — Match ${joined.match.matchCode} LIVE`,
        threadId,
        matchCode: joined.match.matchCode,
        publicBaseUrl,
      }),
    );
    return true;
  } catch (err) {
    duelManager.releaseToPending(duelId);
    const msg =
      err instanceof DomainError
        ? err.message
        : 'Could not process that duel action right now.';
    if (!(err instanceof DomainError)) {
      logger.error({ err, duelId }, 'Unhandled /1v1 duel button error');
    }
    if (interaction.replied || interaction.deferred) {
      await interaction.followUp({ content: msg, flags: MessageFlags.Ephemeral }).catch(() => undefined);
    } else {
      await interaction.reply({ content: msg, flags: MessageFlags.Ephemeral }).catch(() => undefined);
    }
    return true;
  }
}
