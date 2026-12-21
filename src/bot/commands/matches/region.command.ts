import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  type MessageActionRowComponentBuilder,
} from 'discord.js';
import type { HybridCommandDefinition } from '../types.js';
import {
  AAL_REGIONS,
  canChangeRegion,
  formatRegionLabel,
  normalizeRegionInput,
  type AalRegion,
  type RegionMatchMode,
} from '../../../modules/matches/region.utils.js';

export const REGION_PICK_BUTTON_PREFIX = 'aal:region:pick:';

export function buildRegionPickerButtons(): ActionRowBuilder<MessageActionRowComponentBuilder>[] {
  const row1 = new ActionRowBuilder<MessageActionRowComponentBuilder>();
  const row2 = new ActionRowBuilder<MessageActionRowComponentBuilder>();
  for (const [idx, region] of AAL_REGIONS.entries()) {
    const btn = new ButtonBuilder()
      .setCustomId(`${REGION_PICK_BUTTON_PREFIX}${region}`)
      .setLabel(formatRegionLabel(region))
      .setStyle(ButtonStyle.Secondary);
    if (idx < 3) row1.addComponents(btn);
    else row2.addComponents(btn);
  }
  return [row1, row2];
}

export interface RegionCommandDeps {
  getProfileRegion: (
    guildId: string,
    discordId: string,
  ) => Promise<{
    region: string | null;
    regionMode: string;
    regionUpdatedAt: Date | null;
  } | null>;
  saveProfileRegion: (params: {
    guildId: string;
    discordId: string;
    region?: AalRegion;
    regionMode?: RegionMatchMode;
    updateTimestamp?: boolean;
  }) => Promise<void>;
}

export function createRegionCommand(deps: RegionCommandDeps): HybridCommandDefinition {
  return {
    name: 'region',
    description: 'Set your matchmaking region (EU/NA-E/NA-W/SA/ASIA/OCE) and ping mode',
    accessLevel: 'PUBLIC',
    options: [
      {
        name: 'region',
        description: 'Your primary server region (7-day cooldown after initial pick)',
        type: 'string',
        required: true,
        choices: AAL_REGIONS.map((r) => ({ name: formatRegionLabel(r), value: r })),
      },
      {
        name: 'mode',
        description: 'BALANCED allows playable neighbor regions; STRICT is same-region only',
        type: 'string',
        required: false,
        choices: [
          { name: 'BALANCED (recommended — Ring 0 + Ring 1)', value: 'BALANCED' },
          { name: 'STRICT (same region only)', value: 'STRICT' },
        ],
      },
    ],
    async execute(ctx) {
      const targetRegion = normalizeRegionInput(String(ctx.args.region ?? ''));
      if (!targetRegion) {
        await ctx.reply({
          content: 'Please choose a valid region: `EU`, `NA-E`, `NA-W`, `SA`, `ASIA`, or `OCE`.',
          ephemeral: true,
        });
        return;
      }
      const modeRaw = typeof ctx.args.mode === 'string' ? ctx.args.mode.toUpperCase() : undefined;
      const targetMode: RegionMatchMode | undefined =
        modeRaw === 'STRICT' || modeRaw === 'BALANCED' ? modeRaw : undefined;

      const existing = await deps.getProfileRegion(ctx.guildId, ctx.actorDiscordId);
      const isOwnerOrFounder =
        Boolean(ctx.guildOwnerId && ctx.actorDiscordId === ctx.guildOwnerId) ||
        ctx.actorLevel === 'FOUNDER';

      const isChangingRegion = !existing?.region || existing.region !== targetRegion;
      if (isChangingRegion && existing?.region) {
        const check = canChangeRegion({
          existingRegion: existing.region,
          regionUpdatedAt: existing.regionUpdatedAt,
          bypassCooldown: isOwnerOrFounder,
        });
        if (!check.allowed) {
          // Allow toggling mode even while region is on 7-day cooldown
          if (targetMode && targetMode !== existing.regionMode) {
            await deps.saveProfileRegion({
              guildId: ctx.guildId,
              discordId: ctx.actorDiscordId,
              regionMode: targetMode,
              updateTimestamp: false,
            });
          }
          const daysLeft = Math.ceil(check.remainingMs / (24 * 60 * 60 * 1000));
          await ctx.reply({
            content: `⏳ You can change your region again in **${daysLeft} day(s)** (7-day cooldown).${targetMode ? ` Your mode was updated to **${targetMode}**.` : ''}`,
            ephemeral: true,
          });
          return;
        }
      }

      await deps.saveProfileRegion({
        guildId: ctx.guildId,
        discordId: ctx.actorDiscordId,
        region: targetRegion,
        regionMode: targetMode ?? ((existing?.regionMode === 'STRICT' ? 'STRICT' : 'BALANCED') as RegionMatchMode),
        updateTimestamp: isChangingRegion,
      });

      const finalMode = targetMode ?? (existing?.regionMode === 'STRICT' ? 'STRICT' : 'BALANCED');
      await ctx.reply({
        content: `🌍 Region set to **${formatRegionLabel(targetRegion)}** (mode: **${finalMode}**).${isChangingRegion ? ' Next region change available in 7 days.' : ''}`,
        ephemeral: true,
      });
    },
  };
}
