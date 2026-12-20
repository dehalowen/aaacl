import { z } from 'zod';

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

export const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  LOG_LEVEL: z
    .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
    .default('info'),

  HOST: z.string().min(1).default('0.0.0.0'),
  PORT: z.coerce.number().int().min(1).max(65535).optional(),
  API_PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  PUBLIC_BASE_URL: z.string().url().default('http://localhost:3000'),

  DATABASE_URL: z
    .string()
    .min(1, 'DATABASE_URL is required')
    .default('postgresql://postgres:postgres@localhost:5432/aacl_bot?schema=public'),

  DISCORD_BOT_TOKEN: z.string().optional().default(''),
  DISCORD_CLIENT_ID: z.string().optional().default(''),
  DISCORD_GUILD_ID: z.string().optional().default(''),
  AUTO_DEPLOY_COMMANDS_ON_BOOT: booleanFromEnv.default(false),

  FOUNDER_IDS: commaListFromEnv,
  DEFAULT_PREFIX: z.string().min(1).max(5).default('?'),

  ROBLOX_CLIENT_ID: z.string().optional().default(''),
  ROBLOX_CLIENT_SECRET: z.string().optional().default(''),
  ROBLOX_REDIRECT_URI: z.union([z.string().url(), z.literal('')]).optional().default(''),
  VERIFY_GAME_SECRET: z.string().optional().default(''),
  VERIFY_GAME_URL: z.union([z.string().url(), z.literal('')]).optional().default(''),
  OAUTH_STATE_SECRET: z
    .string()
    .min(16)
    .default('dev-insecure-oauth-state-secret-change-in-production'),

  HTTP_RATE_LIMIT_MAX: z.coerce.number().int().min(1).default(100),
  HTTP_RATE_LIMIT_WINDOW_MS: z.coerce.number().int().min(1000).default(60_000),

  SCHEDULER_POLL_INTERVAL_MS: z.coerce.number().int().min(500).default(15_000),
  SCHEDULER_STALE_LOCK_MS: z.coerce.number().int().min(5_000).default(60_000),

  KEEP_ALIVE_ENABLED: booleanFromEnv.default(false),
  KEEP_ALIVE_INTERVAL_MS: z.coerce.number().int().min(10_000).default(240_000),
});

export type AppEnv = z.infer<typeof envSchema>;

export function parseEnv(raw: NodeJS.ProcessEnv = process.env): AppEnv {
  return envSchema.parse(raw);
}
