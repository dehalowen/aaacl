import { ValidationError } from '../../shared/errors.js';
import type { CommandOptionSpec, ParsedCommandArgs } from './types.js';

/**
 * Tokenizes prefix command arguments while honoring double and single quotes.
 */
export function tokenizePrefixInput(input: string): string[] {
  const tokens: string[] = [];
  let current = '';
  let quote: '"' | "'" | null = null;
  let escaping = false;

  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i]!;

    if (escaping) {
      current += ch;
      escaping = false;
      continue;
    }

    if (ch === '\\' && quote !== null) {
      escaping = true;
      continue;
    }

    if (quote !== null) {
      if (ch === quote) {
        quote = null;
      } else {
        current += ch;
      }
      continue;
    }

    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }

    if (/\s/.test(ch)) {
      if (current.length > 0) {
        tokens.push(current);
        current = '';
      }
      continue;
    }

    current += ch;
  }

  if (quote !== null) {
    throw new ValidationError('Unclosed quote in command arguments.');
  }

  if (current.length > 0) {
    tokens.push(current);
  }

  return tokens;
}

export function extractDiscordUserId(raw: string): string | null {
  const trimmed = raw.trim();
  const mentionMatch = /^<@!?(\d{17,22})>$/.exec(trimmed);
  if (mentionMatch?.[1]) {
    return mentionMatch[1];
  }
  if (/^\d{17,22}$/.test(trimmed)) {
    return trimmed;
  }
  return null;
}

export function extractDiscordChannelId(raw: string): string | null {
  const trimmed = raw.trim();
  const mentionMatch = /^<#(\d{17,22})>$/.exec(trimmed);
  if (mentionMatch?.[1]) {
    return mentionMatch[1];
  }
  if (/^\d{17,22}$/.test(trimmed)) {
    return trimmed;
  }
  return null;
}

export function extractDiscordRoleId(raw: string): string | null {
  const trimmed = raw.trim();
  const mentionMatch = /^<@&(\d{17,22})>$/.exec(trimmed);
  if (mentionMatch?.[1]) {
    return mentionMatch[1];
  }
  if (/^\d{17,22}$/.test(trimmed)) {
    return trimmed;
  }
  return null;
}

export function parsePrefixOptionTokens(
  options: readonly CommandOptionSpec[],
  tokens: readonly string[],
): ParsedCommandArgs {
  const parsed: ParsedCommandArgs = {};
  let cursor = 0;

  for (let i = 0; i < options.length; i += 1) {
    const spec = options[i]!;
    const isLast = i === options.length - 1;

    if (cursor >= tokens.length) {
      if (spec.required) {
        throw new ValidationError(
          `Missing required argument \`${spec.name}\` (${spec.description}).`,
        );
      }
      parsed[spec.name] = undefined;
      continue;
    }

    let rawValue: string;
    if (spec.type === 'string' && spec.rest && isLast) {
      rawValue = tokens.slice(cursor).join(' ');
      cursor = tokens.length;
    } else {
      rawValue = tokens[cursor]!;
      cursor += 1;
    }

    switch (spec.type) {
      case 'string': {
        if (spec.choices && spec.choices.length > 0) {
          const matched = spec.choices.find(
            (c) =>
              c.value.toLowerCase() === rawValue.toLowerCase() ||
              c.name.toLowerCase() === rawValue.toLowerCase(),
          );
          if (!matched) {
            throw new ValidationError(
              `Invalid value for \`${spec.name}\`. Allowed: ${spec.choices.map((c) => c.value).join(', ')}`,
            );
          }
          parsed[spec.name] = matched.value;
        } else {
          parsed[spec.name] = rawValue;
        }
        break;
      }

      case 'integer': {
        const num = Number(rawValue);
        if (!Number.isInteger(num)) {
          throw new ValidationError(
            `Argument \`${spec.name}\` must be a whole integer.`,
          );
        }
        parsed[spec.name] = num;
        break;
      }

      case 'number': {
        const num = Number(rawValue);
        if (!Number.isFinite(num)) {
          throw new ValidationError(
            `Argument \`${spec.name}\` must be a valid number.`,
          );
        }
        parsed[spec.name] = num;
        break;
      }

      case 'boolean': {
        const normalized = rawValue.toLowerCase();
        if (['true', 'yes', '1', 'on'].includes(normalized)) {
          parsed[spec.name] = true;
        } else if (['false', 'no', '0', 'off'].includes(normalized)) {
          parsed[spec.name] = false;
        } else {
          throw new ValidationError(
            `Argument \`${spec.name}\` must be a boolean (true/false).`,
          );
        }
        break;
      }

      case 'user': {
        const userId = extractDiscordUserId(rawValue);
        if (!userId) {
          throw new ValidationError(
            `Argument \`${spec.name}\` must be a Discord @mention or user ID.`,
          );
        }
        parsed[spec.name] = userId;
        break;
      }

      case 'channel': {
        const channelId = extractDiscordChannelId(rawValue);
        if (!channelId) {
          throw new ValidationError(
            `Argument \`${spec.name}\` must be a Discord #channel mention or channel ID.`,
          );
        }
        parsed[spec.name] = channelId;
        break;
      }

      case 'role': {
        const roleId = extractDiscordRoleId(rawValue);
        if (!roleId) {
          throw new ValidationError(
            `Argument \`${spec.name}\` must be a Discord @role mention or role ID.`,
          );
        }
        parsed[spec.name] = roleId;
        break;
      }
    }
  }

  return parsed;
}
