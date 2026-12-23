import {
  MessageFlags,
  type AutocompleteInteraction,
  type ChatInputCommandInteraction,
  type Message,
} from 'discord.js';
import type { Logger } from 'pino';
import {
  AuthorizationError,
  DomainError,
  ValidationError,
} from '../../shared/errors.js';
import type { RbacGuildPolicy, RbacService } from '../../modules/security/rbac.service.js';
import type { CommandRegistry } from './registry.js';
import {
  parsePrefixOptionTokens,
  tokenizePrefixInput,
} from './prefix-parser.js';
import type {
  CommandAccessLevel,
  CommandContext,
  CommandOptionSpec,
  CommandReplyPayload,
  CommandReplyResult,
  ParsedCommandArgs,
} from './types.js';

export interface RouterGuildContext {
  guildId: string;
  commandPrefix: string;
  rbacPolicy: RbacGuildPolicy;
  staffChannelIds: ReadonlySet<string>;
  quarantineRoleId?: string | null;
}

export interface HybridRouterDependencies {
  registry: CommandRegistry;
  rbacService: RbacService;
  logger: Logger;
  loadGuildContext: (guildId: string) => Promise<RouterGuildContext>;
  getFastPrefix?: (guildId: string) => string | undefined;
  defaultPrefix?: string;
  isPlayerVerified?: (guildId: string, discordId: string) => Promise<boolean>;
  /** Optional anti-hack hook: returns a blocking message if the actor/guild is locked or frozen. */
  isSecurityLocked?: (params: {
    guildId: string;
    actorDiscordId: string;
    isOwner: boolean;
    isFounder: boolean;
    accessLevel: CommandAccessLevel;
    commandName: string;
  }) => Promise<string | null>;
  /** Prefix commands handled by a dedicated hardened handler (prevents double replies). */
  externallyHandledPrefixCommands?: ReadonlySet<string>;
}

export interface RoutedExecutionInput {
  source: 'slash' | 'prefix';
  guildId: string;
  guildOwnerId?: string;
  channelId: string;
  actorDiscordId: string;
  actorRoleIds: readonly string[];
  commandName: string;
  subcommandName?: string;
  slashArgs?: ParsedCommandArgs;
  prefixTokens?: readonly string[];
  reply: (payload: CommandReplyPayload) => Promise<CommandReplyResult | void>;
}

export interface RoutedExecutionResult {
  executed: boolean;
  blockedReason?: string;
}

export class HybridCommandRouter {
  constructor(private readonly deps: HybridRouterDependencies) {}

  async route(input: RoutedExecutionInput): Promise<RoutedExecutionResult> {
    const command = this.deps.registry.resolve(input.commandName);
    if (!command) {
      return { executed: false, blockedReason: 'UNKNOWN_COMMAND' };
    }

    const guildCtx = await this.deps.loadGuildContext(input.guildId);

    // Resolve subcommand if the command defines subcommands
    let subcommandName = input.subcommandName;
    let remainingPrefixTokens = [...(input.prefixTokens ?? [])];
    let targetExecute = command.execute;
    let optionSpecs: readonly CommandOptionSpec[] = command.options ?? [];
    let effectiveAccess: CommandAccessLevel = command.accessLevel;
    let sensitiveStaffOnly = command.sensitiveStaffOnly ?? false;

    if (command.subcommands && command.subcommands.length > 0) {
      if (input.source === 'prefix' && !subcommandName) {
        subcommandName = remainingPrefixTokens.shift()?.toLowerCase();
      }
      const sub = command.subcommands.find(
        (s) => s.name.toLowerCase() === subcommandName?.toLowerCase(),
      );
      if (!sub) {
        const subNames = command.subcommands.map((s) => `\`${s.name}\``).join(', ');
        await input.reply({
          content: `pick a subcommand for \`${command.name}\`: ${subNames}`,
          ephemeral: true,
        });
        return { executed: false, blockedReason: 'INVALID_SUBCOMMAND' };
      }

      subcommandName = sub.name;
      targetExecute = sub.execute;
      optionSpecs = sub.options ?? [];
      effectiveAccess = sub.accessLevel ?? command.accessLevel;
      sensitiveStaffOnly = sub.sensitiveStaffOnly ?? sensitiveStaffOnly;
    }

    if (!targetExecute) {
      return { executed: false, blockedReason: 'NO_EXECUTOR' };
    }

    // CRITICAL SECURITY GUARD:
    // Block sensitive staff commands via `?` prefix in non-staff public channels
    if (
      sensitiveStaffOnly &&
      input.source === 'prefix' &&
      !guildCtx.staffChannelIds.has(input.channelId)
    ) {
      await input.reply({
        content:
          'cant run sensitive staff commands with `?` in public channels, use `/` instead or run it in a staff channel',
        ephemeral: true,
      });
      return {
        executed: false,
        blockedReason: 'SENSITIVE_STAFF_PREFIX_PUBLIC_CHANNEL_BLOCKED',
      };
    }

    // Central Quarantine hard block (Owner & Founder exempt)
    if (guildCtx.quarantineRoleId && input.actorRoleIds.includes(guildCtx.quarantineRoleId)) {
      const isOwner = Boolean(input.guildOwnerId && input.actorDiscordId === input.guildOwnerId);
      const lvl = this.deps.rbacService.resolveRoleLevel(guildCtx.rbacPolicy, {
        discordId: input.actorDiscordId,
        roleIds: input.actorRoleIds,
      });
      if (!isOwner && lvl !== 'FOUNDER') {
        await input.reply({
          content: 'You are quarantined and cannot use AAL commands or interactions.',
          ephemeral: true,
        });
        return { executed: false, blockedReason: 'QUARANTINED_MEMBER' };
      }
    }

    const actionName = subcommandName
      ? `${command.name}:${subcommandName}`
      : command.name;

    try {
      // Zero-Trust RBAC enforcement
      let actorLevel = this.deps.rbacService.resolveRoleLevel(
        guildCtx.rbacPolicy,
        { discordId: input.actorDiscordId, roleIds: input.actorRoleIds },
      );

      // Phase 20 Anti-Hack Fortress lock/freeze check (Owner exempt from freeze, Owner/Founder exempt from lockdown)
      if (this.deps.isSecurityLocked) {
        const isOwner = Boolean(input.guildOwnerId && input.actorDiscordId === input.guildOwnerId);
        const lockMsg = await this.deps.isSecurityLocked({
          guildId: input.guildId,
          actorDiscordId: input.actorDiscordId,
          isOwner,
          isFounder: isOwner || actorLevel === 'FOUNDER',
          accessLevel: effectiveAccess,
          commandName: actionName,
        });
        if (lockMsg) {
          await input.reply({ content: lockMsg, ephemeral: true });
          return { executed: false, blockedReason: 'SECURITY_LOCKED' };
        }
      }

      if (effectiveAccess === 'FOUNDER' || effectiveAccess === 'MODERATOR') {
        actorLevel = await this.deps.rbacService.assertAccessLevel(
          guildCtx.rbacPolicy,
          { discordId: input.actorDiscordId, roleIds: input.actorRoleIds },
          effectiveAccess,
          actionName,
        );
      } else if (effectiveAccess === 'VERIFIED_PLAYER') {
        const verified = this.deps.isPlayerVerified
          ? await this.deps.isPlayerVerified(input.guildId, input.actorDiscordId)
          : false;
        if (!verified) {
          throw new AuthorizationError(
            'verify ur roblox account first with /verify',
            'VERIFICATION_REQUIRED',
          );
        }
      }

      const args: ParsedCommandArgs =
        input.source === 'slash'
          ? { ...(input.slashArgs ?? {}) }
          : parsePrefixOptionTokens(optionSpecs, remainingPrefixTokens);

      // Force ephemeral on slash replies for sensitiveStaffOnly commands
      const safeReply = async (
        payload: CommandReplyPayload,
      ): Promise<CommandReplyResult | void> => {
        return input.reply({
          ...payload,
          ephemeral:
            sensitiveStaffOnly && input.source === 'slash'
              ? true
              : payload.ephemeral,
        });
      };

      const ctx: CommandContext = {
        source: input.source,
        guildId: input.guildId,
        guildOwnerId: input.guildOwnerId,
        channelId: input.channelId,
        actorDiscordId: input.actorDiscordId,
        actorRoleIds: input.actorRoleIds,
        actorLevel,
        commandName: command.name,
        subcommandName,
        args,
        rawPrefixArgs: remainingPrefixTokens,
        reply: safeReply,
      };

      await targetExecute(ctx);
      return { executed: true };
    } catch (err) {
      if (err instanceof DomainError) {
        await input.reply({
          content: err.message,
          ephemeral: true,
        });
        return { executed: false, blockedReason: err.code };
      }

      const anyErr = err as {
        name?: string;
        message?: string;
        code?: string | number;
        status?: number;
        rawError?: unknown;
        meta?: unknown;
        stack?: string;
      };
      this.deps.logger.error(
        {
          commandName: actionName,
          guildId: input.guildId,
          actorDiscordId: input.actorDiscordId,
          errName: anyErr?.name,
          errMessage: anyErr?.message ?? String(err),
          errCode: anyErr?.code,
          errStatus: anyErr?.status,
          errRawError: anyErr?.rawError,
          errMeta: anyErr?.meta,
          errStack: anyErr?.stack,
        },
        'Unhandled hybrid command error',
      );
      await input.reply({
        content: 'something went wrong running that command, try again in a sec',
        ephemeral: true,
      });
      return { executed: false, blockedReason: 'INTERNAL_ERROR' };
    }
  }

  async handleAutocompleteInteraction(
    interaction: AutocompleteInteraction,
  ): Promise<void> {
    if (!interaction.guildId) {
      await interaction.respond([]);
      return;
    }

    const command = this.deps.registry.resolve(interaction.commandName);
    if (!command?.autocomplete) {
      await interaction.respond([]);
      return;
    }

    const focused = interaction.options.getFocused(true);
    let subcommandName: string | undefined;
    try {
      subcommandName = interaction.options.getSubcommand(false) ?? undefined;
    } catch {
      subcommandName = undefined;
    }

    const memberRoles = interaction.member?.roles;
    const roleIds = Array.isArray(memberRoles)
      ? memberRoles
      : memberRoles
        ? Array.from(memberRoles.cache.keys())
        : [];

    try {
      const choices = await command.autocomplete({
        guildId: interaction.guildId,
        actorDiscordId: interaction.user.id,
        actorRoleIds: roleIds,
        commandName: command.name,
        subcommandName,
        focusedOptionName: focused.name,
        focusedValue: String(focused.value ?? ''),
      });
      await interaction.respond(choices.slice(0, 25));
    } catch (err) {
      this.deps.logger.warn(
        { err, commandName: command.name, option: focused.name },
        'Autocomplete handler failed',
      );
      await interaction.respond([]);
    }
  }

  async handleSlashInteraction(
    interaction: ChatInputCommandInteraction,
  ): Promise<RoutedExecutionResult> {
    if (!interaction.guildId || !interaction.channelId) {
      await interaction.reply({
        content: '❌ AAL commands can only be used inside a Discord server.',
        flags: MessageFlags.Ephemeral,
      });
      return { executed: false, blockedReason: 'DM_NOT_SUPPORTED' };
    }

    const command = this.deps.registry.resolve(interaction.commandName);
    if (!command) {
      return { executed: false, blockedReason: 'UNKNOWN_COMMAND' };
    }

    let subcommandName: string | undefined;
    let optionSpecs: readonly CommandOptionSpec[] = command.options ?? [];
    let shouldDeferEphemeral = Boolean(command.sensitiveStaffOnly);

    if (command.subcommands && command.subcommands.length > 0) {
      subcommandName = interaction.options.getSubcommand(false) ?? undefined;
      const sub = command.subcommands.find((s) => s.name === subcommandName);
      if (sub) {
        optionSpecs = sub.options ?? [];
        if (sub.sensitiveStaffOnly) shouldDeferEphemeral = true;
      }
    }

    // Ephemeral-by-default player commands (prevents errors or dispute details leaking into public chat)
    if (
      [
        'verify',
        'unlink',
        'verification-status',
        '1vs1-cancel',
        '1vs1-report',
        'ticket-create',
      ].includes(command.name)
    ) {
      shouldDeferEphemeral = true;
    }

    // Defer immediately BEFORE any DB/Supabase queries so Discord's 3-second interaction limit is never hit
    if (!interaction.deferred && !interaction.replied) {
      await interaction.deferReply(
        shouldDeferEphemeral ? { flags: MessageFlags.Ephemeral } : undefined,
      );
    }

    const slashArgs: ParsedCommandArgs = {};
    for (const spec of optionSpecs) {
      switch (spec.type) {
        case 'string':
          slashArgs[spec.name] = interaction.options.getString(spec.name) ?? undefined;
          break;
        case 'integer':
          slashArgs[spec.name] = interaction.options.getInteger(spec.name) ?? undefined;
          break;
        case 'number':
          slashArgs[spec.name] = interaction.options.getNumber(spec.name) ?? undefined;
          break;
        case 'boolean':
          slashArgs[spec.name] = interaction.options.getBoolean(spec.name) ?? undefined;
          break;
        case 'user':
          slashArgs[spec.name] = interaction.options.getUser(spec.name)?.id ?? undefined;
          break;
        case 'channel':
          slashArgs[spec.name] = interaction.options.getChannel(spec.name)?.id ?? undefined;
          break;
        case 'role':
          slashArgs[spec.name] = interaction.options.getRole(spec.name)?.id ?? undefined;
          break;
      }
    }

    const memberRoles = interaction.member?.roles;
    const roleIds = Array.isArray(memberRoles)
      ? memberRoles
      : memberRoles
        ? Array.from(memberRoles.cache.keys())
        : [];

    let hasEditedDeferred = false;

    return this.route({
      source: 'slash',
      guildId: interaction.guildId,
      guildOwnerId: interaction.guild?.ownerId,
      channelId: interaction.channelId,
      actorDiscordId: interaction.user.id,
      actorRoleIds: roleIds,
      commandName: interaction.commandName,
      subcommandName,
      slashArgs,
      reply: async (payload) => {
        if (interaction.deferred && !hasEditedDeferred) {
          hasEditedDeferred = true;
          // If deferred non-ephemerally but an error/ephemeral response is returned,
          // remove the public placeholder and follow up strictly ephemerally so public channels stay clean.
          if (!shouldDeferEphemeral && payload.ephemeral) {
            await interaction.deleteReply().catch(() => undefined);
            const msg = await interaction.followUp({
              content: payload.content,
              embeds: payload.embeds,
              components: payload.components,
              flags: MessageFlags.Ephemeral,
            });
            return { messageId: msg?.id };
          }
          const msg = await interaction.editReply({
            content: payload.content ?? null,
            embeds: payload.embeds ?? [],
            components: payload.components ?? [],
          });
          return { messageId: msg?.id };
        }

        const followUpOptions = {
          content: payload.content,
          embeds: payload.embeds,
          components: payload.components,
          ...(payload.ephemeral ? { flags: MessageFlags.Ephemeral as const } : {}),
        };
        if (interaction.replied || interaction.deferred) {
          const msg = await interaction.followUp(followUpOptions);
          return { messageId: msg?.id };
        }
        const msg = await interaction.reply({
          ...followUpOptions,
          withResponse: false,
        });
        return { messageId: (msg as { id?: string } | undefined)?.id };
      },
    });
  }

  async handlePrefixMessage(message: Message): Promise<RoutedExecutionResult> {
    if (message.author.bot || !message.guildId) {
      return { executed: false, blockedReason: 'IGNORED_MESSAGE' };
    }

    // Fast-path: check cached or default prefix BEFORE hitting the DB so ordinary chat triggers zero DB queries
    const fastPrefix =
      this.deps.getFastPrefix?.(message.guildId) ?? this.deps.defaultPrefix;
    if (fastPrefix && !message.content.startsWith(fastPrefix)) {
      return { executed: false, blockedReason: 'NO_PREFIX' };
    }

    const guildCtx = await this.deps.loadGuildContext(message.guildId);
    const prefix = guildCtx.commandPrefix;

    if (!message.content.startsWith(prefix)) {
      return { executed: false, blockedReason: 'NO_PREFIX' };
    }

    const rawBody = message.content.slice(prefix.length).trim();
    if (!rawBody) {
      return { executed: false, blockedReason: 'EMPTY_PREFIX_BODY' };
    }

    let tokens: string[];
    try {
      tokens = tokenizePrefixInput(rawBody);
    } catch (err) {
      if (err instanceof ValidationError) {
        await message.reply(`❌ ${err.message}`);
        return { executed: false, blockedReason: err.code };
      }
      throw err;
    }

    const commandName = tokens.shift();
    if (!commandName) {
      return { executed: false, blockedReason: 'EMPTY_COMMAND' };
    }
    if (this.deps.externallyHandledPrefixCommands?.has(commandName.toLowerCase())) {
      return { executed: false, blockedReason: 'EXTERNALLY_HANDLED_PREFIX' };
    }

    const roleIds = message.member
      ? Array.from(message.member.roles.cache.keys())
      : [];

    return this.route({
      source: 'prefix',
      guildId: message.guildId,
      guildOwnerId: message.guild?.ownerId,
      channelId: message.channelId,
      actorDiscordId: message.author.id,
      actorRoleIds: roleIds,
      commandName,
      prefixTokens: tokens,
      reply: async (payload) => {
        const sent = await message.reply({
          content: payload.content,
          embeds: payload.embeds,
          components: payload.components,
          allowedMentions: { repliedUser: false },
        });
        return { messageId: sent?.id };
      },
    });
  }
}
