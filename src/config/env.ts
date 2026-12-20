import { z } from 'zod';

export const DEFAULT_INSECURE_OAUTH_STATE_SECRET =
  'dev-insecure-oauth-state-secret-change-in-production';

const trimString = (v: unknown): unknown => (typeof v === 'string' ? v.trim() : v);

const trimmedOptionalString = z.preprocess(
  trimString,
  z.string().optional().default(''),
);

const trimmedOptionalUrl = z.preprocess(
  trimString,
  z.union([z.string().url(), z.literal('')]).optional().default(''),
);

const degradedOptionalUrl = (varName: string) =>
  z.preprocess((raw) => {
    if (typeof raw !== 'string') return '';
    const trimmed = raw.trim();
    if (!trimmed) return '';
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        return trimmed;
      }
    } catch {
      // fall through to safe degradation
    }
    console.warn(
      `[env] Ignoring invalid ${varName} value (expected valid http/https URL); falling back to empty string.`,
    );
    return '';
  }, z.string().default(''));

const booleanFromEnv = z
  .union([z.boolean(), z.string()])
  .optional()
  .transform((val) => {
    if (typeof val === 'boolean') return val;
    if (typeof val === 'string') {
      return ['true', '1', 'yes', 'on'].includes(val.trim().toLowerCase());
    }
    return false;
  });

const commaListFromEnv = z
  .string()
  .optional()
  .default('')
  .transform((val) =>
    val
      .split(',')
      .map((item) => item.trim())
      .filter((item) => item.length > 0),
  );

export const envSchema = z
  .object({
    NODE_ENV: z.preprocess(
      trimString,
      z.enum(['development', 'test', 'production']).default('development'),
    ),
    LOG_LEVEL: z.preprocess(
      trimString,
      z
        .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
        .default('info'),
    ),

    HOST: z.preprocess(trimString, z.string().min(1).default('0.0.0.0')),
    PORT: z.coerce.number().int().min(1).max(65535).optional(),
    API_PORT: z.coerce.number().int().min(1).max(65535).default(3000),
    PUBLIC_BASE_URL: z.preprocess(
      trimString,
      z.string().url().default('http://localhost:3000'),
    ),

    DATABASE_URL: z.preprocess(
      trimString,
      z
        .string()
        .min(1, 'DATABASE_URL is required')
        .default('postgresql://postgres:postgres@localhost:5432/aacl_bot?schema=public'),
    ),

    DISCORD_BOT_TOKEN: trimmedOptionalString,
    DISCORD_CLIENT_ID: trimmedOptionalString,
    DISCORD_GUILD_ID: trimmedOptionalString,
    AUTO_DEPLOY_COMMANDS_ON_BOOT: booleanFromEnv.default(false),

    FOUNDER_IDS: commaListFromEnv,
    DEFAULT_PREFIX: z.preprocess(trimString, z.string().min(1).max(5).default('?')),

    VERIFY_MODE: z.preprocess(
      (v) => (typeof v === 'string' ? v.trim().toLowerCase() : v),
      z.enum(['oauth', 'game']).default('oauth'),
    ),
    ROBLOX_CLIENT_ID: trimmedOptionalString,
    ROBLOX_CLIENT_SECRET: trimmedOptionalString,
    ROBLOX_REDIRECT_URI: trimmedOptionalUrl,
    VERIFY_GAME_SECRET: trimmedOptionalString,
    VERIFY_GAME_URL: degradedOptionalUrl('VERIFY_GAME_URL'),
    OAUTH_STATE_SECRET: z.preprocess(
      trimString,
      z.string().min(16).default(DEFAULT_INSECURE_OAUTH_STATE_SECRET),
    ),

    HTTP_RATE_LIMIT_MAX: z.coerce.number().int().min(1).default(100),
    HTTP_RATE_LIMIT_WINDOW_MS: z.coerce.number().int().min(1000).default(60_000),

    SCHEDULER_POLL_INTERVAL_MS: z.coerce.number().int().min(500).default(15_000),
    SCHEDULER_STALE_LOCK_MS: z.coerce.number().int().min(5_000).default(60_000),

    KEEP_ALIVE_ENABLED: booleanFromEnv.default(false),
    KEEP_ALIVE_INTERVAL_MS: z.coerce.number().int().min(10_000).default(240_000),
  })
  .superRefine((data, ctx) => {
    if (
      data.NODE_ENV === 'production' &&
      data.OAUTH_STATE_SECRET === DEFAULT_INSECURE_OAUTH_STATE_SECRET
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['OAUTH_STATE_SECRET'],
        message:
          'OAUTH_STATE_SECRET must be explicitly set to a strong random value (>=32 chars) in production.',
      });
    }
  });

export type AppEnv = z.infer<typeof envSchema>;

export function resolveRobloxRedirectUri(
  env: Pick<AppEnv, 'ROBLOX_REDIRECT_URI' | 'PUBLIC_BASE_URL'>,
): string {
  const explicit = env.ROBLOX_REDIRECT_URI.trim();
  if (explicit.length > 0) {
    return explicit;
  }
  return `${env.PUBLIC_BASE_URL.replace(/\/+$/, '')}/auth/roblox/callback`;
}

export function parseEnv(raw: NodeJS.ProcessEnv = process.env): AppEnv {
  return envSchema.parse(raw);
}
