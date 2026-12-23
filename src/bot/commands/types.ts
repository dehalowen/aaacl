import type {
  ActionRowBuilder,
  EmbedBuilder,
  MessageActionRowComponentBuilder,
} from 'discord.js';
import type { ResolvedActorLevel } from '../../modules/security/rbac.service.js';

export type CommandAccessLevel =
  | 'PUBLIC'
  | 'VERIFIED_PLAYER'
  | 'MODERATOR'
  | 'FOUNDER';

export type CommandOptionType =
  | 'string'
  | 'integer'
  | 'number'
  | 'boolean'
  | 'user'
  | 'channel'
  | 'role';

export interface CommandOptionSpec {
  name: string;
  description: string;
  type: CommandOptionType;
  required?: boolean;
  /**
   * When true on the final string option of a prefix command,
   * consumes all remaining tokens joined by spaces (ideal for reasons/notes).
   */
  rest?: boolean;
  autocomplete?: boolean;
  minValue?: number;
  maxValue?: number;
  choices?: ReadonlyArray<{ name: string; value: string }>;
}

export interface AutocompleteOptionChoice {
  name: string;
  value: string;
}

export interface AutocompleteContext {
  guildId: string;
  actorDiscordId: string;
  actorRoleIds?: readonly string[];
  commandName: string;
  subcommandName?: string;
  focusedOptionName: string;
  focusedValue: string;
}

export interface CommandReplyPayload {
  content?: string;
  embeds?: EmbedBuilder[];
  components?: ActionRowBuilder<MessageActionRowComponentBuilder>[];
  ephemeral?: boolean;
}

export interface CommandReplyResult {
  messageId?: string;
}

export type ParsedCommandArgs = Record<string, string | number | boolean | undefined>;

export interface CommandContext {
  source: 'slash' | 'prefix';
  guildId: string;
  guildOwnerId?: string;
  channelId: string;
  actorDiscordId: string;
  actorRoleIds: readonly string[];
  actorLevel: ResolvedActorLevel;
  commandName: string;
  subcommandName?: string;
  args: ParsedCommandArgs;
  rawPrefixArgs: readonly string[];
  reply(payload: CommandReplyPayload): Promise<CommandReplyResult | void>;
}

export interface HybridSubcommandDefinition {
  name: string;
  description: string;
  accessLevel?: CommandAccessLevel;
  sensitiveStaffOnly?: boolean;
  options?: readonly CommandOptionSpec[];
  execute(ctx: CommandContext): Promise<void>;
}

export interface HybridCommandDefinition {
  name: string;
  aliases?: readonly string[];
  description: string;
  accessLevel: CommandAccessLevel;
  sensitiveStaffOnly?: boolean;
  options?: readonly CommandOptionSpec[];
  subcommands?: readonly HybridSubcommandDefinition[];
  execute?: (ctx: CommandContext) => Promise<void>;
  autocomplete?: (ctx: AutocompleteContext) => Promise<AutocompleteOptionChoice[]>;
}
