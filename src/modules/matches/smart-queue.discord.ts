import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  EmbedBuilder,
  MessageFlags,
  ModalBuilder,
  StringSelectMenuBuilder,
  TextInputBuilder,
  TextInputStyle,
  type ButtonInteraction,
  type Client,
  type MessageActionRowComponentBuilder,
  type ModalSubmitInteraction,
  type StringSelectMenuInteraction,
  type TextChannel,
} from 'discord.js';
import type {
  AbilityOption,
  PlayerMatchPreference,
  QueueModePreference,
} from '@prisma/client';
import type { Logger } from 'pino';
import { DomainError } from '../../shared/errors.js';
import type { HybridCommandDefinition } from '../../bot/commands/types.js';
import type {
  BlindMatchOffer,
  SmartQueueService,
} from './smart-queue.service.js';
import type {
  MatchGuildPolicy,
  MatchmakingService,
} from './matchmaking.service.js';
import { provisionPrivateMatchThread } from './match-discord.handlers.js';

export const QUEUE_SEARCH_BUTTON_ID = 'aacl:q:search';
export const QUEUE_PREFS_BUTTON_ID = 'aacl:q:prefs';
export const QUEUE_LEAVE_BUTTON_ID = 'aacl:q:leave';
export const QUEUE_PREFS_F2P_SELECT_ID = 'aacl:q:sel:f2p';
export const QUEUE_PREFS_F2P2_SELECT_ID = 'aacl:q:sel:f2p2';
export const QUEUE_PREFS_P2W_SELECT_ID = 'aacl:q:sel:p2w';

// Track auto-delete timers for blind ready-check messages so accepted messages containing <#threadId> are preserved
const offerDeleteTimers = new Map<string, NodeJS.Timeout>();
const offerMessages = new Map<string, { channelId: string; messageId: string }>();

export function cancelOfferAutoDelete(offerId: string): void {
  const timer = offerDeleteTimers.get(offerId);
  if (timer) {
    clearTimeout(timer);
    offerDeleteTimers.delete(offerId);
  }
  offerMessages.delete(offerId);
}
export const QUEUE_PREFS_MODE_SELECT_ID = 'aacl:q:sel:mode';
export const QUEUE_PREFS_TOGGLE_P2W_ID = 'aacl:q:btn:p2w';
export const QUEUE_PREFS_WANTED_OPEN_ID = 'aacl:q:btn:wanted';
export const QUEUE_PREFS_WANTED_MODAL_ID = 'aacl:q:modal:wanted';
export const QUEUE_PREFS_WANTED_INPUT_ID = 'wanted_ability';
export const QUEUE_PREFS_SAVE_SEARCH_ID = 'aacl:q:btn:savesearch';
export const QUEUE_OFFER_ACCEPT_PREFIX = 'aacl:q:acc:';
export const QUEUE_OFFER_DECLINE_PREFIX = 'aacl:q:dec:';

export function buildSearchPanelPayload(counts: {
  searching: number;
  activeMatches: number;
}): {
  embeds: EmbedBuilder[];
  components: ActionRowBuilder<MessageActionRowComponentBuilder>[];
} {
  const embed = new EmbedBuilder()
    .setTitle('⚔️ Ability Arena League (AAL) • 1v1 Matchmaking')
    .setColor(0x7c3aed)
    .setDescription(
      [
        `searching: **${counts.searching}** | active matches: **${counts.activeMatches}**`,
        '',
        '• hit **Search 1v1** to jump in with ur saved ability picks',
        '• hit **My Preferences** to pick ur Top 3 abilities, wanted opponent, mode, and P2W filter',
        '• blind ready check (30s) hides opponent name/elo until both accept',
        '• video clip (youtube or medal.tv) is required on every ranked 1v1',
      ].join('\n'),
    )
    .setFooter({ text: 'Ability Arena League (AAL) • manual challenge still works via /1vs1-create' })
    .setTimestamp();

  const row = new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId(QUEUE_SEARCH_BUTTON_ID)
      .setLabel('Search 1v1')
      .setStyle(ButtonStyle.Success)
      .setEmoji('⚔️'),
    new ButtonBuilder()
      .setCustomId(QUEUE_PREFS_BUTTON_ID)
      .setLabel('My Preferences')
      .setStyle(ButtonStyle.Primary)
      .setEmoji('⚙️'),
    new ButtonBuilder()
      .setCustomId(QUEUE_LEAVE_BUTTON_ID)
      .setLabel('Leave Queue')
      .setStyle(ButtonStyle.Danger)
      .setEmoji('❌'),
  );

  return { embeds: [embed], components: [row] };
}

export function buildPreferencesPayload(params: {
  pref: PlayerMatchPreference | null;
  abilities: AbilityOption[];
  note?: string;
}): {
  embeds: EmbedBuilder[];
  components: ActionRowBuilder<MessageActionRowComponentBuilder>[];
} {
  const { pref, abilities, note } = params;
  const byCode = new Map(abilities.map((a) => [a.code, a]));
  const topNames =
    pref && pref.topAbilities.length > 0
      ? pref.topAbilities
          .map((c) => byCode.get(c)?.name ?? c)
          .join(', ')
      : '`none picked yet`';
  const wantedName = pref?.wantedOpponentAbility
    ? (byCode.get(pref.wantedOpponentAbility)?.name ?? pref.wantedOpponentAbility)
    : 'Any';
  const modeLabel =
    pref?.modePreference === 'MIRROR'
      ? 'Mirror'
      : pref?.modePreference === 'OPEN'
        ? 'Open'
        : 'Any';
  const allowP2W = pref?.allowP2W ?? true;

  const embed = new EmbedBuilder()
    .setTitle('⚙️ my 1v1 preferences')
    .setColor(0x3498db)
    .setDescription(
      [
        note ? `> ${note}\n` : '',
        `**Top 3 Abilities:** ${topNames}`,
        `**Wanted Opponent:** ${wantedName}`,
        `**Mode:** ${modeLabel}`,
        `**P2W Filter:** ${allowP2W ? 'P2W OK' : 'F2P Only'}`,
      ]
        .filter(Boolean)
        .join('\n'),
    )
    .setFooter({ text: 'pick up to 3 abilities below then hit Save & Search' });

  const allF2p = abilities.filter((a) => a.tier === 'F2P');
  const f2pPage1 = allF2p.slice(0, 25);
  const f2pPage2 = allF2p.slice(25, 50);
  const p2w = abilities.filter((a) => a.tier === 'P2W').slice(0, 25);

  const rows: ActionRowBuilder<MessageActionRowComponentBuilder>[] = [];

  if (f2pPage1.length > 0) {
    rows.push(
      new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(
        new StringSelectMenuBuilder()
          .setCustomId(QUEUE_PREFS_F2P_SELECT_ID)
          .setPlaceholder(
            f2pPage2.length > 0
              ? 'Pick up to 3 F2P abilities (A-M / Page 1)'
              : 'Pick up to 3 F2P abilities',
          )
          .setMinValues(1)
          .setMaxValues(Math.min(3, f2pPage1.length))
          .addOptions(
            f2pPage1.map((a) => ({
              label: a.name.slice(0, 100),
              value: a.code,
              default: pref?.topAbilities.includes(a.code) ?? false,
            })),
          ),
      ),
    );
  }

  if (f2pPage2.length > 0) {
    rows.push(
      new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(
        new StringSelectMenuBuilder()
          .setCustomId(QUEUE_PREFS_F2P2_SELECT_ID)
          .setPlaceholder('Or pick up to 3 more F2P abilities (Page 2)')
          .setMinValues(1)
          .setMaxValues(Math.min(3, f2pPage2.length))
          .addOptions(
            f2pPage2.map((a) => ({
              label: a.name.slice(0, 100),
              value: a.code,
              default: pref?.topAbilities.includes(a.code) ?? false,
            })),
          ),
      ),
    );
  }

  if (p2w.length > 0) {
    rows.push(
      new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(
        new StringSelectMenuBuilder()
          .setCustomId(QUEUE_PREFS_P2W_SELECT_ID)
          .setPlaceholder('Or pick up to 3 P2W abilities')
          .setMinValues(1)
          .setMaxValues(Math.min(3, p2w.length))
          .addOptions(
            p2w.map((a) => ({
              label: a.name.slice(0, 100),
              value: a.code,
              default: pref?.topAbilities.includes(a.code) ?? false,
            })),
          ),
      ),
    );
  }

  rows.push(
    new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(
      new StringSelectMenuBuilder()
        .setCustomId(QUEUE_PREFS_MODE_SELECT_ID)
        .setPlaceholder('Match mode (Mirror / Open / Any)')
        .addOptions(
          {
            label: 'Any Mode (fastest)',
            value: 'ANY',
            default: (pref?.modePreference ?? 'ANY') === 'ANY',
          },
          {
            label: 'Mirror Only (same ability)',
            value: 'MIRROR',
            default: pref?.modePreference === 'MIRROR',
          },
          {
            label: 'Open Only (different abilities)',
            value: 'OPEN',
            default: pref?.modePreference === 'OPEN',
          },
        ),
    ),
  );

  rows.push(
    new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(
      new ButtonBuilder()
        .setCustomId(QUEUE_PREFS_TOGGLE_P2W_ID)
        .setLabel(allowP2W ? 'P2W: ON' : 'F2P Only')
        .setStyle(allowP2W ? ButtonStyle.Secondary : ButtonStyle.Primary),
      new ButtonBuilder()
        .setCustomId(QUEUE_PREFS_WANTED_OPEN_ID)
        .setLabel('Wanted Opponent')
        .setStyle(ButtonStyle.Secondary)
        .setEmoji('🎯'),
      new ButtonBuilder()
        .setCustomId(QUEUE_PREFS_SAVE_SEARCH_ID)
        .setLabel('Search 1v1 Now')
        .setStyle(ButtonStyle.Success)
        .setEmoji('⚔️'),
    ),
  );

  return { embeds: [embed], components: rows };
}

function formatOfferModePref(mode: QueueModePreference): string {
  switch (mode) {
    case 'MIRROR':
      return 'Mirror Only';
    case 'OPEN':
      return 'Open (Different Abilities)';
    case 'ANY':
    default:
      return 'Any Mode';
  }
}

export function buildBlindOfferPayload(offer: BlindMatchOffer): {
  embeds: EmbedBuilder[];
  components: ActionRowBuilder<MessageActionRowComponentBuilder>[];
} {
  const expUnix = Math.floor(offer.expiresAt.getTime() / 1000);
  const modeLabel =
    offer.matchMode === 'P2W_VS_P2W'
      ? 'P2W vs P2W'
      : offer.matchMode === 'P2W_VS_F2P'
        ? 'P2W vs F2P'
        : 'F2P vs F2P';

  const ruleLine =
    offer.abilityA.code === offer.abilityB.code
      ? `**Mirror Match:** Both use **${offer.abilityA.name}** (${offer.abilityA.tier})`
      : `**Open Match:** **${offer.abilityA.name}** (${offer.abilityA.tier}) vs **${offer.abilityB.name}** (${offer.abilityB.tier})`;

  const prefLine = (
    label: string,
    ability: AbilityOption,
    pref: PlayerMatchPreference,
  ) =>
    [
      `**Ability:** ${ability.name} (${ability.tier})`,
      `**Mode:** ${formatOfferModePref(pref.modePreference)}`,
      `**Pool:** ${pref.allowP2W ? 'F2P + P2W Allowed' : 'F2P Only'}`,
      pref.wantedOpponentAbility
        ? `**Wanted Opp:** ${pref.wantedOpponentAbility}`
        : null,
    ]
      .filter((x): x is string => Boolean(x))
      .join('\n') || label;

  const embed = new EmbedBuilder()
    .setTitle('⚔️ match found — ready check!')
    .setColor(0xf1c40f)
    .setDescription(
      [
        `match found! click accept within 30s (expires <t:${expUnix}:R>)`,
        `**Format:** \`${modeLabel}\` • ${ruleLine}`,
        '',
        `ready: ${offer.acceptedA ? '✅' : '⏳'} Player 1 | ${offer.acceptedB ? '✅' : '⏳'} Player 2`,
        '🔒 *opponent username, mention, and ELO stay hidden until both players accept (anti-dodge)*',
      ].join('\n'),
    )
    .addFields(
      {
        name: 'Player 1 Preferences',
        value: prefLine('Player 1', offer.abilityA, offer.playerA.preference),
        inline: true,
      },
      {
        name: 'Player 2 Preferences',
        value: prefLine('Player 2', offer.abilityB, offer.playerB.preference),
        inline: true,
      },
    );

  const row = new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId(`${QUEUE_OFFER_ACCEPT_PREFIX}${offer.offerId}`)
      .setLabel('Accept Match')
      .setStyle(ButtonStyle.Success)
      .setEmoji('✅'),
    new ButtonBuilder()
      .setCustomId(`${QUEUE_OFFER_DECLINE_PREFIX}${offer.offerId}`)
      .setLabel('Decline')
      .setStyle(ButtonStyle.Danger)
      .setEmoji('❌'),
  );

  return { embeds: [embed], components: [row] };
}

export async function refreshSearchPanelInGuild(params: {
  client: Client;
  guildId: string;
  smartQueue: SmartQueueService;
  fallbackChannelId?: string;
  logger: Logger;
  forceCreateIfMissing?: boolean;
}): Promise<{ channelId: string; messageId: string } | null> {
  const { client, guildId, smartQueue, fallbackChannelId, logger, forceCreateIfMissing } =
    params;
  if (!client.isReady()) return null;

  const info = await smartQueue.getSearchPanelInfo(guildId);
  const channelId = info.searchChannelId ?? fallbackChannelId;
  if (!channelId) return null;

  const ch = await client.channels.fetch(channelId).catch(() => null);
  if (!ch || ch.type !== ChannelType.GuildText) return null;
  const textCh = ch as TextChannel;

  const counts = await smartQueue.getPanelCounts(guildId);
  const payload = buildSearchPanelPayload(counts);

  if (info.searchPanelMessageId) {
    const existing = await textCh.messages
      .fetch(info.searchPanelMessageId)
      .catch(() => null);
    if (existing) {
      await existing.edit(payload);
      return { channelId, messageId: existing.id };
    }
  }

  if (!forceCreateIfMissing) return null;

  const sent = await textCh.send(payload);
  await sent.pin().catch(() => undefined);
  await smartQueue.saveSearchPanelMessage(guildId, channelId, sent.id);
  logger.info({ guildId, channelId, messageId: sent.id }, 'Posted pinned #1v1-search panel');
  return { channelId, messageId: sent.id };
}

export async function sendBlindOfferAnnouncement(params: {
  client: Client;
  offer: BlindMatchOffer;
  smartQueue: SmartQueueService;
  logger: Logger;
}): Promise<void> {
  const { client, offer, smartQueue, logger } = params;
  if (!client.isReady()) return;

  const info = await smartQueue.getSearchPanelInfo(offer.guildId);
  if (!info.searchChannelId) return;

  try {
    const ch = await client.channels.fetch(info.searchChannelId);
    if (!ch || !ch.isTextBased() || !('send' in ch)) return;

    const payload = buildBlindOfferPayload(offer);
    const msg = await (ch as TextChannel).send({
      content: `<@${offer.playerA.discordId}> <@${offer.playerB.discordId}>`,
      ...payload,
    });

    offerMessages.set(offer.offerId, {
      channelId: info.searchChannelId,
      messageId: msg.id,
    });

    // Clean up unaccepted blind ready check message automatically after 45s (cancelled if both accept)
    const timer = setTimeout(() => {
      offerDeleteTimers.delete(offer.offerId);
      offerMessages.delete(offer.offerId);
      msg.delete().catch(() => undefined);
    }, 45_000);
    timer.unref();
    offerDeleteTimers.set(offer.offerId, timer);
  } catch (err) {
    logger.warn({ err, offerId: offer.offerId }, 'Failed to post blind ready check');
  }
}

export async function notifyBlindOfferCancelled(params: {
  client: Client;
  offer: BlindMatchOffer;
  declinerDiscordIds: string[];
  requeuedDiscordIds: string[];
  reason: 'DECLINED' | 'TIMEOUT';
  logger: Logger;
}): Promise<void> {
  const { client, offer, requeuedDiscordIds, reason, logger } = params;
  const tracked = offerMessages.get(offer.offerId);
  cancelOfferAutoDelete(offer.offerId);

  if (!client.isReady()) return;

  const text =
    reason === 'TIMEOUT'
      ? `ready check timed out (30s). ${requeuedDiscordIds.length > 0 ? `${requeuedDiscordIds.map((id) => `<@${id}>`).join(', ')} returned to the front of the queue.` : 'non-accepting players received a 2m queue cooldown.'}`
      : `ready check declined. ${requeuedDiscordIds.map((id) => `<@${id}>`).join(', ')} returned to the front of the queue.`;

  if (tracked) {
    try {
      const ch = await client.channels.fetch(tracked.channelId).catch(() => null);
      if (ch && ch.isTextBased() && 'messages' in ch) {
        const msg = await ch.messages.fetch(tracked.messageId).catch(() => null);
        if (msg) {
          await msg.edit({ content: text, embeds: [], components: [] }).catch(() => undefined);
          setTimeout(() => {
            msg.delete().catch(() => undefined);
          }, 15_000).unref();
        }
      }
    } catch (err) {
      logger.warn({ err, offerId: offer.offerId }, 'Failed to update cancelled offer message');
    }
  }
}

export function createSearchPanelCommand(deps: {
  smartQueue: SmartQueueService;
  getClient: () => Client | null;
  logger: Logger;
}): HybridCommandDefinition {
  return {
    name: 'search-panel',
    description: 'post or refresh the pinned 1v1 matchmaking panel',
    accessLevel: 'FOUNDER',
    sensitiveStaffOnly: true,
    async execute(ctx) {
      const client = deps.getClient();
      if (!client || !client.isReady()) {
        await ctx.reply({
          content: 'discord client isnt ready yet',
          ephemeral: true,
        });
        return;
      }
      const res = await refreshSearchPanelInGuild({
        client,
        guildId: ctx.guildId,
        smartQueue: deps.smartQueue,
        fallbackChannelId: ctx.channelId,
        logger: deps.logger,
        forceCreateIfMissing: true,
      });
      if (!res) {
        await ctx.reply({
          content: 'couldnt find the #1v1-search channel, set it with /guild-config channels',
          ephemeral: true,
        });
        return;
      }
      await ctx.reply({
        content: `search panel posted & pinned in <#${res.channelId}>`,
        ephemeral: true,
      });
    },
  };
}

export async function handleSmartQueueButtonInteraction(params: {
  interaction: ButtonInteraction;
  client: Client;
  smartQueue: SmartQueueService;
  matchmakingService: MatchmakingService;
  loadGuildPolicy: (guildId: string) => Promise<MatchGuildPolicy>;
  logger: Logger;
}): Promise<boolean> {
  const { interaction, client, smartQueue, matchmakingService, loadGuildPolicy, logger } =
    params;
  const id = interaction.customId;

  const isQueueBtn =
    id === QUEUE_SEARCH_BUTTON_ID ||
    id === QUEUE_PREFS_BUTTON_ID ||
    id === QUEUE_LEAVE_BUTTON_ID ||
    id === QUEUE_PREFS_TOGGLE_P2W_ID ||
    id === QUEUE_PREFS_WANTED_OPEN_ID ||
    id === QUEUE_PREFS_SAVE_SEARCH_ID ||
    id.startsWith(QUEUE_OFFER_ACCEPT_PREFIX) ||
    id.startsWith(QUEUE_OFFER_DECLINE_PREFIX);

  if (!isQueueBtn) return false;
  if (!interaction.guildId) return true;

  try {
    if (id === QUEUE_PREFS_WANTED_OPEN_ID) {
      const modal = new ModalBuilder()
        .setCustomId(QUEUE_PREFS_WANTED_MODAL_ID)
        .setTitle('Wanted Opponent Ability');
      const input = new TextInputBuilder()
        .setCustomId(QUEUE_PREFS_WANTED_INPUT_ID)
        .setLabel('Ability name (or type "any")')
        .setPlaceholder('e.g. Fire Ability, Space Outlaw Ability, or any')
        .setStyle(TextInputStyle.Short)
        .setRequired(true);
      modal.addComponents(
        new ActionRowBuilder<TextInputBuilder>().addComponents(input),
      );
      await interaction.showModal(modal);
      return true;
    }

    if (id === QUEUE_PREFS_BUTTON_ID) {
      await interaction.deferReply({ flags: MessageFlags.Ephemeral });
      const [pref, abilities] = await Promise.all([
        smartQueue.getPreference(interaction.guildId, interaction.user.id),
        smartQueue.listEnabledAbilities(interaction.guildId),
      ]);
      await interaction.editReply(buildPreferencesPayload({ pref, abilities }));
      return true;
    }

    if (id === QUEUE_PREFS_TOGGLE_P2W_ID) {
      await interaction.deferUpdate();
      const [existing, abilities] = await Promise.all([
        smartQueue.getPreference(interaction.guildId, interaction.user.id),
        smartQueue.listEnabledAbilities(interaction.guildId),
      ]);
      const nextAllow = !(existing?.allowP2W ?? true);
      const saved = await smartQueue.savePreference({
        guildId: interaction.guildId,
        discordId: interaction.user.id,
        allowP2W: nextAllow,
      });
      await interaction.editReply(
        buildPreferencesPayload({
          pref: saved,
          abilities,
          note: nextAllow ? 'p2w filter set to P2W OK' : 'p2w filter set to F2P Only',
        }),
      );
      return true;
    }

    if (id === QUEUE_SEARCH_BUTTON_ID || id === QUEUE_PREFS_SAVE_SEARCH_ID) {
      await interaction.deferReply({ flags: MessageFlags.Ephemeral });
      const joined = await smartQueue.joinQueue({
        guildId: interaction.guildId,
        discordId: interaction.user.id,
      });

      if (joined.status === 'NEEDS_PREFERENCES') {
        const abilities = await smartQueue.listEnabledAbilities(interaction.guildId);
        await interaction.editReply(
          buildPreferencesPayload({
            pref: null,
            abilities,
            note: 'first time searching! pick ur Top 3 abilities below then hit Search 1v1 Now',
          }),
        );
        return true;
      }

      await interaction.editReply({
        content: joined.offer
          ? 'match found right away! check the blind ready check in #1v1-search and hit Accept within 30s'
          : `ur in the 1v1 queue (position #${joined.position}). expands automatically if no exact match in 60s (15m afk timeout)`,
      });
      return true;
    }

    if (id === QUEUE_LEAVE_BUTTON_ID) {
      await interaction.deferReply({ flags: MessageFlags.Ephemeral });
      const removed = await smartQueue.leaveQueue(
        interaction.guildId,
        interaction.user.id,
      );
      await interaction.editReply({
        content: removed
          ? 'left the 1v1 matchmaking queue'
          : 'ur not in the queue right now',
      });
      return true;
    }

    if (id.startsWith(QUEUE_OFFER_ACCEPT_PREFIX)) {
      const offerId = id.slice(QUEUE_OFFER_ACCEPT_PREFIX.length);
      await interaction.deferUpdate();
      const res = await smartQueue.acceptOffer(offerId, interaction.user.id);

      if (res.bothAccepted) {
        cancelOfferAutoDelete(offerId);
        const offer = res.offer;
        const isSameAbility = offer.abilityA.code === offer.abilityB.code;
        let matched;
        try {
          matched = await matchmakingService.createMatchedPairFromQueue({
            guildId: offer.guildId,
            playerADiscordId: offer.playerA.discordId,
            playerBDiscordId: offer.playerB.discordId,
            matchMode: offer.matchMode,
            abilityCode: offer.abilityA.code,
            abilityName: offer.abilityA.name,
            opponentAbilityCode: isSameAbility ? null : offer.abilityB.code,
            opponentAbilityName: isSameAbility ? null : offer.abilityB.name,
            matchmakingNote: offer.matchmakingNote,
          });
        } catch (err) {
          // Restore both players to the front of the queue on transient DB errors instead of dropping them
          if (!(err instanceof DomainError)) {
            smartQueue.requeueOfferPlayersToFront(offer);
            await refreshSearchPanelInGuild({
              client,
              guildId: offer.guildId,
              smartQueue,
              logger,
            }).catch(() => undefined);
          }
          throw err;
        }

        const policy = await loadGuildPolicy(offer.guildId);
        const threadId = await provisionPrivateMatchThread({
          client,
          joined: matched,
          policy,
          fallbackChannelId: interaction.channelId,
          matchmakingService,
          logger,
        });

        await refreshSearchPanelInGuild({
          client,
          guildId: offer.guildId,
          smartQueue,
          logger,
        });

        await interaction.editReply({
          content: threadId
            ? `both accepted! match \`${matched.match.matchCode}\` created in <#${threadId}>`
            : `both accepted! match \`${matched.match.matchCode}\` started`,
          embeds: [],
          components: [],
        });
      } else {
        await interaction.editReply(buildBlindOfferPayload(res.offer));
      }
      return true;
    }

    if (id.startsWith(QUEUE_OFFER_DECLINE_PREFIX)) {
      const offerId = id.slice(QUEUE_OFFER_DECLINE_PREFIX.length);
      cancelOfferAutoDelete(offerId);
      await interaction.deferUpdate();
      const res = await smartQueue.declineOffer(offerId, interaction.user.id);
      await interaction.editReply({
        content: `ready check declined (2m cooldown applied). <@${res.requeuedDiscordId}> was put back at the front of the queue`,
        embeds: [],
        components: [],
      });
      return true;
    }

    return true;
  } catch (err) {
    const msg =
      err instanceof DomainError
        ? err.message
        : 'couldnt process that queue action right now';
    if (!(err instanceof DomainError)) {
      logger.error({ err, customId: id }, 'Unhandled SmartQueue button error');
    }
    if (interaction.replied || interaction.deferred) {
      await interaction.followUp({ content: msg, flags: MessageFlags.Ephemeral });
    } else {
      await interaction.reply({ content: msg, flags: MessageFlags.Ephemeral });
    }
    return true;
  }
}

export async function handleSmartQueueSelectInteraction(params: {
  interaction: StringSelectMenuInteraction;
  smartQueue: SmartQueueService;
  logger: Logger;
}): Promise<boolean> {
  const { interaction, smartQueue, logger } = params;
  const id = interaction.customId;
  if (
    id !== QUEUE_PREFS_F2P_SELECT_ID &&
    id !== QUEUE_PREFS_F2P2_SELECT_ID &&
    id !== QUEUE_PREFS_P2W_SELECT_ID &&
    id !== QUEUE_PREFS_MODE_SELECT_ID
  ) {
    return false;
  }
  if (!interaction.guildId) return true;

  await interaction.deferUpdate();
  try {
    const abilities = await smartQueue.listEnabledAbilities(interaction.guildId);
    let saved: PlayerMatchPreference;

    if (id === QUEUE_PREFS_MODE_SELECT_ID) {
      const mode = (interaction.values[0] ?? 'ANY') as QueueModePreference;
      saved = await smartQueue.savePreference({
        guildId: interaction.guildId,
        discordId: interaction.user.id,
        modePreference: mode,
      });
    } else {
      const picked = interaction.values.slice(0, 3);
      saved = await smartQueue.savePreference({
        guildId: interaction.guildId,
        discordId: interaction.user.id,
        topAbilities: picked,
      });
    }

    await interaction.editReply(
      buildPreferencesPayload({
        pref: saved,
        abilities,
        note: 'preferences saved',
      }),
    );
  } catch (err) {
    const msg =
      err instanceof DomainError ? err.message : 'couldnt save preference';
    if (!(err instanceof DomainError)) {
      logger.error({ err, customId: id }, 'Unhandled SmartQueue select error');
    }
    await interaction.followUp({ content: msg, flags: MessageFlags.Ephemeral });
  }
  return true;
}

export async function handleSmartQueueModalSubmit(params: {
  interaction: ModalSubmitInteraction;
  smartQueue: SmartQueueService;
  logger: Logger;
}): Promise<boolean> {
  const { interaction, smartQueue, logger } = params;
  if (interaction.customId !== QUEUE_PREFS_WANTED_MODAL_ID) return false;
  if (!interaction.guildId) return true;

  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  try {
    const raw = interaction.fields.getTextInputValue(QUEUE_PREFS_WANTED_INPUT_ID);
    const [saved, abilities] = await Promise.all([
      smartQueue.savePreference({
        guildId: interaction.guildId,
        discordId: interaction.user.id,
        wantedOpponentAbility: raw,
      }),
      smartQueue.listEnabledAbilities(interaction.guildId),
    ]);
    await interaction.editReply(
      buildPreferencesPayload({
        pref: saved,
        abilities,
        note: 'wanted opponent updated',
      }),
    );
  } catch (err) {
    const msg =
      err instanceof DomainError ? err.message : 'couldnt update wanted opponent';
    if (!(err instanceof DomainError)) {
      logger.error({ err }, 'Unhandled SmartQueue modal error');
    }
    await interaction.editReply({ content: msg });
  }
  return true;
}
