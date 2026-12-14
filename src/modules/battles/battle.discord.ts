import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  EmbedBuilder,
  MessageFlags,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
  type ButtonInteraction,
  type Client,
  type MessageActionRowComponentBuilder,
  type ModalSubmitInteraction,
  type TextChannel,
} from 'discord.js';
import type { OrganizedBattle } from '@prisma/client';
import type { Logger } from 'pino';
import { DomainError } from '../../shared/errors.js';
import type { HybridCommandDefinition } from '../../bot/commands/types.js';
import {
  formatBattleModeLabel,
  getBattleTeamSize,
  type BattleService,
} from './battle.service.js';

export const BATTLE_JOIN_PREFIX = 'aacl:btl:join:';
export const BATTLE_LEAVE_PREFIX = 'aacl:btl:leave:';
export const BATTLE_START_PREFIX = 'aacl:btl:start:';
export const BATTLE_CANCEL_PREFIX = 'aacl:btl:cancel:';
export const BATTLE_DRAFT_PICK_PREFIX = 'aacl:btl:pick:';
export const BATTLE_WIN_A_PREFIX = 'aacl:btl:wina:';
export const BATTLE_WIN_B_PREFIX = 'aacl:btl:winb:';
export const BATTLE_WIN_MODAL_PREFIX = 'aacl:btl:winmodal:';
export const BATTLE_CLIP_INPUT_ID = 'battle_clip_url';

export function buildBattleLobbyEmbed(
  battle: OrganizedBattle,
  avgInfo?: { avgEloA: number; avgEloB: number },
): EmbedBuilder {
  const modeLabel = formatBattleModeLabel(battle.mode);
  const maxPlayers = getBattleTeamSize(battle.mode) * 2;
  const setupLabel =
    battle.teamSetup === 'CAPTAIN_DRAFT' ? 'Captain Draft' : 'Auto Balance (by 1v1 Elo)';
  const p2wLabel = battle.allowP2W ? 'P2W Allowed' : 'F2P Only';

  const embed = new EmbedBuilder()
    .setTitle(`⚔️ organized ${modeLabel} battle (${battle.battleCode})`)
    .setColor(
      battle.status === 'OPEN'
        ? 0x2ecc71
        : battle.status === 'DRAFTING'
          ? 0xf39c12
          : battle.status === 'IN_PROGRESS'
            ? 0x3498db
            : battle.status === 'COMPLETED'
              ? 0x9b59b6
              : 0x95a5a6,
    )
    .setDescription(
      [
        `**Host:** <@${battle.hostDiscordId}> | **Mode:** ${modeLabel} | **Setup:** ${setupLabel} | **Pool:** ${p2wLabel}`,
        battle.note ? `**Note:** ${battle.note}` : null,
        '',
        '• **Unique Ability per team:** no duplicate abilities on the same team',
        '• **Recording required:** record ur pov clip (youtube or medal.tv)',
        '• strictly separate from 1v1 elo and r1-r10 ranks',
      ]
        .filter((l): l is string => l !== null)
        .join('\n'),
    )
    .setTimestamp();

  if (battle.status === 'OPEN' || battle.status === 'CANCELLED') {
    const rosterLines =
      battle.rosterDiscordIds.length === 0
        ? 'no players joined yet'
        : battle.rosterDiscordIds.map((id, i) => `${i + 1}. <@${id}>`).join('\n');
    embed.addFields({
      name: `Roster (${battle.rosterDiscordIds.length}/${maxPlayers} joined)`,
      value: rosterLines,
      inline: false,
    });
  } else {
    const teamAList =
      battle.teamADiscordIds.map((id) => `• <@${id}>`).join('\n') || 'none';
    const teamBList =
      battle.teamBDiscordIds.map((id) => `• <@${id}>`).join('\n') || 'none';
    const avgAText = avgInfo ? ` (avg ${avgInfo.avgEloA} elo)` : '';
    const avgBText = avgInfo ? ` (avg ${avgInfo.avgEloB} elo)` : '';

    embed.addFields(
      { name: `Team A${avgAText}`, value: teamAList, inline: true },
      { name: `Team B${avgBText}`, value: teamBList, inline: true },
    );

    if (battle.status === 'DRAFTING' && battle.nextPickCaptain) {
      const remaining = battle.rosterDiscordIds.filter(
        (id) =>
          !battle.teamADiscordIds.includes(id) &&
          !battle.teamBDiscordIds.includes(id),
      );
      embed.addFields({
        name: 'Draft Turn',
        value: `<@${battle.nextPickCaptain}> pick a teammate below (${remaining.length} left)`,
        inline: false,
      });
    } else if (battle.status === 'COMPLETED' && battle.winnerTeam) {
      embed.addFields({
        name: 'Winner',
        value: `🏆 **Team ${battle.winnerTeam}** won${battle.videoUrl ? ` • [clip](${battle.videoUrl})` : ''}`,
        inline: false,
      });
    }
  }

  return embed;
}

export function buildBattleLobbyButtons(
  battle: OrganizedBattle,
): ActionRowBuilder<MessageActionRowComponentBuilder>[] {
  if (battle.status === 'OPEN') {
    return [
      new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(
        new ButtonBuilder()
          .setCustomId(`${BATTLE_JOIN_PREFIX}${battle.battleCode}`)
          .setLabel('Join Battle')
          .setStyle(ButtonStyle.Success),
        new ButtonBuilder()
          .setCustomId(`${BATTLE_LEAVE_PREFIX}${battle.battleCode}`)
          .setLabel('Leave')
          .setStyle(ButtonStyle.Secondary),
        new ButtonBuilder()
          .setCustomId(`${BATTLE_START_PREFIX}${battle.battleCode}`)
          .setLabel('Start & Split Teams')
          .setStyle(ButtonStyle.Primary),
        new ButtonBuilder()
          .setCustomId(`${BATTLE_CANCEL_PREFIX}${battle.battleCode}`)
          .setLabel('Cancel')
          .setStyle(ButtonStyle.Danger),
      ),
    ];
  }

  if (battle.status === 'DRAFTING') {
    const remaining = battle.rosterDiscordIds.filter(
      (id) =>
        !battle.teamADiscordIds.includes(id) &&
        !battle.teamBDiscordIds.includes(id),
    );
    const rows: ActionRowBuilder<MessageActionRowComponentBuilder>[] = [];
    for (let i = 0; i < remaining.length; i += 5) {
      const slice = remaining.slice(i, i + 5);
      const row = new ActionRowBuilder<MessageActionRowComponentBuilder>();
      for (const id of slice) {
        row.addComponents(
          new ButtonBuilder()
            .setCustomId(`${BATTLE_DRAFT_PICK_PREFIX}${battle.battleCode}:${id}`)
            .setLabel(`Pick ${id.slice(-4)}`)
            .setStyle(ButtonStyle.Primary),
        );
      }
      rows.push(row);
    }
    return rows.slice(0, 5);
  }

  if (battle.status === 'IN_PROGRESS') {
    return [
      new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(
        new ButtonBuilder()
          .setCustomId(`${BATTLE_WIN_A_PREFIX}${battle.battleCode}`)
          .setLabel('Team A Won')
          .setStyle(ButtonStyle.Success),
        new ButtonBuilder()
          .setCustomId(`${BATTLE_WIN_B_PREFIX}${battle.battleCode}`)
          .setLabel('Team B Won')
          .setStyle(ButtonStyle.Primary),
        new ButtonBuilder()
          .setCustomId(`${BATTLE_CANCEL_PREFIX}${battle.battleCode}`)
          .setLabel('Cancel')
          .setStyle(ButtonStyle.Danger),
      ),
    ];
  }

  return [];
}

export function createBattleCommands(deps: {
  battleService: BattleService;
  getClient: () => Client | null;
}): HybridCommandDefinition[] {
  const createCmd: HybridCommandDefinition = {
    name: 'battle-create',
    aliases: ['battle'],
    description: 'open an organized 2v2, 3v3, or 4v4 battle lobby',
    accessLevel: 'MODERATOR',
    sensitiveStaffOnly: true,
    options: [
      {
        name: 'mode',
        description: 'battle team size (2v2, 3v3, or 4v4)',
        type: 'string',
        required: true,
        choices: [
          { name: '2v2', value: '2v2' },
          { name: '3v3', value: '3v3' },
          { name: '4v4', value: '4v4' },
        ],
      },
      {
        name: 'team_setup',
        description: 'how teams are split (default auto_balance)',
        type: 'string',
        required: false,
        choices: [
          { name: 'Auto Balance (by 1v1 Elo)', value: 'auto_balance' },
          { name: 'Captain Draft', value: 'captain_draft' },
        ],
      },
      {
        name: 'allow_p2w',
        description: 'allow P2W abilities (default true)',
        type: 'boolean',
        required: false,
      },
      {
        name: 'note',
        description: 'optional short note for players',
        type: 'string',
        required: false,
        rest: true,
      },
    ],
    async execute(ctx) {
      const modeInput = String(ctx.args.mode ?? '2v2');
      const teamSetupInput =
        typeof ctx.args.team_setup === 'string' ? ctx.args.team_setup : undefined;
      const allowP2W =
        typeof ctx.args.allow_p2w === 'boolean' ? ctx.args.allow_p2w : true;
      const note = typeof ctx.args.note === 'string' ? ctx.args.note : undefined;

      const battle = await deps.battleService.createBattle({
        guildId: ctx.guildId,
        hostDiscordId: ctx.actorDiscordId,
        modeInput,
        teamSetupInput,
        allowP2W,
        note,
        channelId: ctx.channelId,
      });

      const client = deps.getClient();
      const embed = buildBattleLobbyEmbed(battle);
      const components = buildBattleLobbyButtons(battle);

      if (client && client.isReady()) {
        const ch = await client.channels.fetch(ctx.channelId).catch(() => null);
        if (ch && ch.isTextBased() && 'send' in ch) {
          const sent = await (ch as TextChannel).send({
            embeds: [embed],
            components,
          });
          await deps.battleService.attachLobbyMessage(battle.id, sent.id);
          await ctx.reply({
            content: `battle lobby \`${battle.battleCode}\` (${formatBattleModeLabel(battle.mode)}) posted!`,
            ephemeral: true,
          });
          return;
        }
      }

      await ctx.reply({ embeds: [embed], components });
    },
  };

  return [createCmd];
}

async function provisionBattleThread(params: {
  client: Client;
  battle: OrganizedBattle;
  avgEloA: number;
  avgEloB: number;
  fallbackChannelId: string;
  battleService: BattleService;
  logger: Logger;
}): Promise<string | null> {
  const { client, battle, avgEloA, avgEloB, fallbackChannelId, battleService, logger } =
    params;
  if (!client.isReady()) return null;

  const parentId = battle.channelId ?? fallbackChannelId;
  try {
    const ch = await client.channels.fetch(parentId);
    if (!ch || ch.type !== ChannelType.GuildText) return null;

    const thread = await (ch as TextChannel).threads.create({
      name: `${formatBattleModeLabel(battle.mode)}-${battle.battleCode}`,
      type: ChannelType.PrivateThread,
      invitable: false,
      autoArchiveDuration: 1440,
      reason: `AACL organized battle ${battle.battleCode}`,
    });

    const allIds = Array.from(
      new Set([battle.hostDiscordId, ...battle.teamADiscordIds, ...battle.teamBDiscordIds]),
    );
    await Promise.allSettled(allIds.map((id) => thread.members.add(id)));

    await thread.send({
      content: allIds.map((id) => `<@${id}>`).join(' '),
      embeds: [buildBattleLobbyEmbed(battle, { avgEloA, avgEloB })],
      components: buildBattleLobbyButtons(battle),
    });

    await battleService.attachThreadId(battle.id, thread.id);
    return thread.id;
  } catch (err) {
    logger.warn({ err, battleCode: battle.battleCode }, 'Failed to create battle thread');
    return null;
  }
}

export async function handleBattleButtonInteraction(params: {
  interaction: ButtonInteraction;
  client: Client;
  battleService: BattleService;
  logger: Logger;
}): Promise<boolean> {
  const { interaction, client, battleService, logger } = params;
  const id = interaction.customId;

  const isBattleBtn =
    id.startsWith(BATTLE_JOIN_PREFIX) ||
    id.startsWith(BATTLE_LEAVE_PREFIX) ||
    id.startsWith(BATTLE_START_PREFIX) ||
    id.startsWith(BATTLE_CANCEL_PREFIX) ||
    id.startsWith(BATTLE_DRAFT_PICK_PREFIX) ||
    id.startsWith(BATTLE_WIN_A_PREFIX) ||
    id.startsWith(BATTLE_WIN_B_PREFIX);

  if (!isBattleBtn) return false;
  if (!interaction.guildId) return true;

  const memberRoles = interaction.member?.roles;
  const roleIds = Array.isArray(memberRoles)
    ? memberRoles
    : memberRoles
      ? Array.from(memberRoles.cache.keys())
      : [];
  const actor = { discordId: interaction.user.id, roleIds };

  try {
    if (id.startsWith(BATTLE_WIN_A_PREFIX) || id.startsWith(BATTLE_WIN_B_PREFIX)) {
      const winnerTeam = id.startsWith(BATTLE_WIN_A_PREFIX) ? 'A' : 'B';
      const battleCode = id.slice(
        winnerTeam === 'A'
          ? BATTLE_WIN_A_PREFIX.length
          : BATTLE_WIN_B_PREFIX.length,
      );
      const modal = new ModalBuilder()
        .setCustomId(`${BATTLE_WIN_MODAL_PREFIX}${battleCode}:${winnerTeam}`)
        .setTitle(`Record Team ${winnerTeam} Win (${battleCode})`);
      const input = new TextInputBuilder()
        .setCustomId(BATTLE_CLIP_INPUT_ID)
        .setLabel('Optional YouTube / Medal.tv clip link')
        .setPlaceholder('https://medal.tv/... or leave blank')
        .setStyle(TextInputStyle.Short)
        .setRequired(false);
      modal.addComponents(
        new ActionRowBuilder<TextInputBuilder>().addComponents(input),
      );
      await interaction.showModal(modal);
      return true;
    }

    await interaction.deferUpdate();

    if (id.startsWith(BATTLE_JOIN_PREFIX)) {
      const battleCode = id.slice(BATTLE_JOIN_PREFIX.length);
      const updated = await battleService.joinBattle({
        guildId: interaction.guildId,
        battleCode,
        discordId: interaction.user.id,
      });
      await interaction.editReply({
        embeds: [buildBattleLobbyEmbed(updated)],
        components: buildBattleLobbyButtons(updated),
      });
      return true;
    }

    if (id.startsWith(BATTLE_LEAVE_PREFIX)) {
      const battleCode = id.slice(BATTLE_LEAVE_PREFIX.length);
      const updated = await battleService.leaveBattle({
        guildId: interaction.guildId,
        battleCode,
        discordId: interaction.user.id,
      });
      await interaction.editReply({
        embeds: [buildBattleLobbyEmbed(updated)],
        components: buildBattleLobbyButtons(updated),
      });
      return true;
    }

    if (id.startsWith(BATTLE_START_PREFIX)) {
      const battleCode = id.slice(BATTLE_START_PREFIX.length);
      const res = await battleService.startAndSplitTeams({
        guildId: interaction.guildId,
        battleCode,
        actor,
      });

      if (!res.drafting) {
        const threadId = await provisionBattleThread({
          client,
          battle: res.battle,
          avgEloA: res.avgEloA,
          avgEloB: res.avgEloB,
          fallbackChannelId: interaction.channelId,
          battleService,
          logger,
        });
        await interaction.editReply({
          content: threadId ? `teams split! head into <#${threadId}>` : undefined,
          embeds: [
            buildBattleLobbyEmbed(res.battle, {
              avgEloA: res.avgEloA,
              avgEloB: res.avgEloB,
            }),
          ],
          components: [],
        });
      } else {
        // Rename draft pick buttons with real usernames when available
        const embed = buildBattleLobbyEmbed(res.battle);
        const rows = buildBattleLobbyButtons(res.battle);
        await interaction.editReply({
          embeds: [embed],
          components: rows,
        });
      }
      return true;
    }

    if (id.startsWith(BATTLE_DRAFT_PICK_PREFIX)) {
      const [battleCode, pickedId] = id
        .slice(BATTLE_DRAFT_PICK_PREFIX.length)
        .split(':');
      if (!battleCode || !pickedId) return true;

      const res = await battleService.draftPickPlayer({
        guildId: interaction.guildId,
        battleCode,
        captainDiscordId: interaction.user.id,
        pickedDiscordId: pickedId,
      });

      if (res.draftComplete) {
        const threadId = await provisionBattleThread({
          client,
          battle: res.battle,
          avgEloA: res.avgEloA,
          avgEloB: res.avgEloB,
          fallbackChannelId: interaction.channelId,
          battleService,
          logger,
        });
        await interaction.editReply({
          content: threadId ? `draft complete! head into <#${threadId}>` : undefined,
          embeds: [
            buildBattleLobbyEmbed(res.battle, {
              avgEloA: res.avgEloA,
              avgEloB: res.avgEloB,
            }),
          ],
          components: [],
        });
      } else {
        await interaction.editReply({
          embeds: [buildBattleLobbyEmbed(res.battle)],
          components: buildBattleLobbyButtons(res.battle),
        });
      }
      return true;
    }

    if (id.startsWith(BATTLE_CANCEL_PREFIX)) {
      const battleCode = id.slice(BATTLE_CANCEL_PREFIX.length);
      const cancelled = await battleService.cancelBattle({
        guildId: interaction.guildId,
        battleCode,
        actor,
      });
      await interaction.editReply({
        content: `battle \`${cancelled.battleCode}\` cancelled`,
        embeds: [buildBattleLobbyEmbed(cancelled)],
        components: [],
      });
      return true;
    }

    return true;
  } catch (err) {
    const msg =
      err instanceof DomainError
        ? err.message
        : 'couldnt process that battle action right now';
    if (!(err instanceof DomainError)) {
      logger.error({ err, customId: id }, 'Unhandled battle button error');
    }
    if (interaction.replied || interaction.deferred) {
      await interaction.followUp({ content: msg, flags: MessageFlags.Ephemeral });
    } else {
      await interaction.reply({ content: msg, flags: MessageFlags.Ephemeral });
    }
    return true;
  }
}

export async function handleBattleWinModalSubmit(params: {
  interaction: ModalSubmitInteraction;
  battleService: BattleService;
  logger: Logger;
}): Promise<boolean> {
  const { interaction, battleService, logger } = params;
  if (!interaction.customId.startsWith(BATTLE_WIN_MODAL_PREFIX)) return false;
  if (!interaction.guildId) return true;

  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const [battleCode, teamRaw] = interaction.customId
    .slice(BATTLE_WIN_MODAL_PREFIX.length)
    .split(':');
  const winnerTeam = teamRaw === 'B' ? 'B' : 'A';
  const videoUrl = interaction.fields.getTextInputValue(BATTLE_CLIP_INPUT_ID);

  const memberRoles = interaction.member?.roles;
  const roleIds = Array.isArray(memberRoles)
    ? memberRoles
    : memberRoles
      ? Array.from(memberRoles.cache.keys())
      : [];

  try {
    const completed = await battleService.completeBattle({
      guildId: interaction.guildId,
      battleCode: battleCode ?? '',
      winnerTeam,
      actor: { discordId: interaction.user.id, roleIds },
      videoUrl,
    });

    if (interaction.channel && interaction.channel.isTextBased() && 'send' in interaction.channel) {
      await (interaction.channel as TextChannel).send({
        embeds: [buildBattleLobbyEmbed(completed)],
      });
    }

    await interaction.editReply({
      content: `recorded **Team ${winnerTeam}** win for \`${completed.battleCode}\` (battle wins/losses updated, 1v1 elo untouched)`,
    });
  } catch (err) {
    const msg =
      err instanceof DomainError
        ? err.message
        : 'couldnt record battle win right now';
    if (!(err instanceof DomainError)) {
      logger.error({ err, battleCode }, 'Unhandled battle win modal error');
    }
    await interaction.editReply({ content: msg });
  }
  return true;
}
