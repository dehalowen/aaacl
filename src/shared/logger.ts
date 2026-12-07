import pino, { type Logger } from 'pino';

export interface CreateLoggerOptions {
  level?: string;
  pretty?: boolean;
  service?: string;
}

export function createLogger(options: CreateLoggerOptions = {}): Logger {
  const { level = 'info', pretty = false, service = 'aacl-bot' } = options;

  return pino({
    level,
    base: { service },
    redact: {
      paths: [
        'req.headers.authorization',
        'req.headers.cookie',
        '*.token',
        '*.accessToken',
        '*.refreshToken',
        '*.idToken',
        '*.clientSecret',
        '*.codeVerifier',
        'DISCORD_BOT_TOKEN',
        'ROBLOX_CLIENT_SECRET',
        'OAUTH_STATE_SECRET',
        'DATABASE_URL',
      ],
      censor: '[REDACTED]',
    },
    ...(pretty
      ? {
          transport: {
            target: 'pino-pretty',
            options: { colorize: true, translateTime: 'SYS:standard' },
          },
        }
      : {}),
  });
}
