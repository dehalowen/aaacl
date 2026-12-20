import {
  SlashCommandBuilder,
  type SlashCommandSubcommandBuilder,
  type RESTPostAPIChatInputApplicationCommandsJSONBody,
} from 'discord.js';
import type { CommandOptionSpec, HybridCommandDefinition } from './types.js';

function applyOptionSpec(
  target: SlashCommandBuilder | SlashCommandSubcommandBuilder,
  spec: CommandOptionSpec,
): void {
  const required = spec.required ?? false;

  switch (spec.type) {
    case 'string':
      target.addStringOption((opt) => {
        opt.setName(spec.name).setDescription(spec.description).setRequired(required);
        if (spec.autocomplete) {
          opt.setAutocomplete(true);
        } else if (spec.choices && spec.choices.length > 0) {
          opt.addChoices(...spec.choices.map((c) => ({ name: c.name, value: c.value })));
        }
        return opt;
      });
      break;
    case 'integer':
      target.addIntegerOption((opt) => {
        opt.setName(spec.name).setDescription(spec.description).setRequired(required);
        if (spec.minValue !== undefined) opt.setMinValue(spec.minValue);
        if (spec.maxValue !== undefined) opt.setMaxValue(spec.maxValue);
        return opt;
      });
      break;
    case 'number':
      target.addNumberOption((opt) =>
        opt.setName(spec.name).setDescription(spec.description).setRequired(required),
      );
      break;
    case 'boolean':
      target.addBooleanOption((opt) =>
        opt.setName(spec.name).setDescription(spec.description).setRequired(required),
      );
      break;
    case 'user':
      target.addUserOption((opt) =>
        opt.setName(spec.name).setDescription(spec.description).setRequired(required),
      );
      break;
    case 'channel':
      target.addChannelOption((opt) =>
        opt.setName(spec.name).setDescription(spec.description).setRequired(required),
      );
      break;
    case 'role':
      target.addRoleOption((opt) =>
        opt.setName(spec.name).setDescription(spec.description).setRequired(required),
      );
      break;
  }
}

export class CommandRegistry {
  private readonly commands = new Map<string, HybridCommandDefinition>();
  private readonly aliasMap = new Map<string, string>();

  register(command: HybridCommandDefinition): void {
    const canonical = command.name.toLowerCase();
    if (this.commands.has(canonical)) {
      throw new Error(`Duplicate hybrid command registration: ${canonical}`);
    }
    this.commands.set(canonical, command);

    if (command.aliases) {
      for (const alias of command.aliases) {
        const key = alias.toLowerCase();
        if (this.aliasMap.has(key) || this.commands.has(key)) {
          throw new Error(`Duplicate command alias registration: ${key}`);
        }
        this.aliasMap.set(key, canonical);
      }
    }
  }

  registerMany(commands: readonly HybridCommandDefinition[]): void {
    for (const command of commands) {
      this.register(command);
    }
  }

  resolve(nameOrAlias: string): HybridCommandDefinition | undefined {
    const key = nameOrAlias.toLowerCase();
    const direct = this.commands.get(key);
    if (direct) return direct;
    const mapped = this.aliasMap.get(key);
    return mapped ? this.commands.get(mapped) : undefined;
  }

  listAll(): HybridCommandDefinition[] {
    return Array.from(this.commands.values());
  }

  buildSlashCommandPayloads(): RESTPostAPIChatInputApplicationCommandsJSONBody[] {
    return this.listAll().map((cmd) => {
      const builder = new SlashCommandBuilder()
        .setName(cmd.name)
        .setDescription(cmd.description)
        .setDMPermission(false);

      if (cmd.subcommands && cmd.subcommands.length > 0) {
        for (const sub of cmd.subcommands) {
          builder.addSubcommand((subBuilder) => {
            subBuilder.setName(sub.name).setDescription(sub.description);
            for (const opt of sub.options ?? []) {
              applyOptionSpec(subBuilder, opt);
            }
            return subBuilder;
          });
        }
      } else {
        for (const opt of cmd.options ?? []) {
          applyOptionSpec(builder, opt);
        }
      }

      return builder.toJSON();
    });
  }
}
