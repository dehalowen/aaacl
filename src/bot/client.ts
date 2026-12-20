import {
  Client,
  Events,
  GatewayIntentBits,
  Partials,
  type Interaction,
  type TextBasedChannel,
} from 'discord.js';
import type { Logger } from 'pino';
import type { HybridCommandRouter } from './commands/router.js';
import type { AntiNukeNotifier } from '../modules/security/anti-nuke.service.js';

export interface CreateDiscordClientOptions {
  router: HybridCommandRouter;
  logger: Logger;
  onComponentInteraction?: (interaction: Interaction) => Promise<void>;
}

export function createDiscordClient(options: CreateDiscordClientOptions): Client {
  const { router, logger, onComponentInteraction } = options;

  const client = new Client({
    intents: [
      GatewayIntentBits.Guilds,
      GatewayIntentBits.GuildMembers,
      GatewayIntentBits.GuildModeration,
      GatewayIntentBits.GuildMessages,
      GatewayIntentBits.MessageContent,
      GatewayIntentBits.GuildWebhooks,
    ],
    partials: [Partials.Channel, Partials.Message, Partials.GuildMember],
  });

  client.once(Events.ClientReady, (readyClient) => {
    logger.info(
      {
        botTag: readyClient.user.tag,
        botId: readyClient.user.id,
        guilds: readyClient.guilds.cache.size,
      },
      'Discord client connected and ready',
    );
  });

  client.on('interactionCreate', async (interaction) => {
    try {
      if (interaction.isAutocomplete()) {
        await router.handleAutocompleteInteraction(interaction);
        return;
      }

      if (interaction.isChatInputCommand()) {
        await router.handleSlashInteraction(interaction);
        return;
      }

      if (onComponentInteraction) {
        await onComponentInteraction(interaction);
      }
    } catch (err) {
      logger.error({ err }, 'Unhandled Discord interaction error');
    }
  });

  client.on('messageCreate', async (message) => {
    try {
      await router.handlePrefixMessage(message);
    } catch (err) {
      logger.error({ err, guildId: message.guildId }, 'Unhandled prefix command error');
    }
  });

  client.on('error', (err) => {
    logger.error({ err }, 'Discord client error event');
  });

  return client;
}

export function createDiscordAntiNukeNotifier(
  client: Client,
  logger: Logger,
  onTriggerLockdown?: (guildId: string, reason: string) => Promise<void>,
): AntiNukeNotifier {
  return {
    async notifySecurityChannel(_guildId, channelId, message) {
      if (!channelId) return;
      try {
        const channel = await client.channels.fetch(channelId);
        if (channel && channel.isTextBased() && 'send' in channel) {
          await (channel as TextBasedChannel & { send: (m: string) => Promise<unknown> }).send(
            message,
          );
        }
      } catch (err) {
        logger.error(
          { err, channelId },
          'Failed to send anti-nuke alert to #staff-security-alerts',
        );
      }
    },

    async dmFounders(founderIds, message) {
      for (const founderId of founderIds) {
        try {
          const user = await client.users.fetch(founderId);
          await user.send(message);
        } catch (err) {
          logger.error(
            { err, founderId },
            'Failed to DM Founder for anti-nuke security alert',
          );
        }
      }
    },

    async triggerLockdown(guildId, reason) {
      if (!onTriggerLockdown) return;
      try {
        await onTriggerLockdown(guildId, reason);
      } catch (err) {
        logger.error(
          { err, guildId, reason },
          'Failed to trigger anti-nuke lockdown',
        );
      }
    },
  };
}
