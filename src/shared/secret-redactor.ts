/**
 * Central secret redaction sanitizer for logs, HTTP error handlers & Discord replies.
 * Never leaks bot tokens, DB credentials, OAuth secrets, or Bearer tokens.
 */
const SECRET_ENV_KEYS = [
  'DISCORD_BOT_TOKEN',
  'DISCORD_TOKEN',
  'DATABASE_URL',
  'DIRECT_URL',
  'ROBLOX_CLIENT_SECRET',
  'VERIFY_GAME_SECRET',
  'GAME_VERIFY_SECRET',
  'OAUTH_STATE_SECRET',
] as const;

export function redactSecrets(
  input: string,
  extraSecrets: readonly string[] = [],
): string {
  if (!input) return input;
  let out = input;

  // Replace configured environment secrets (minimum length 8 to avoid corrupting short words)
  for (const key of SECRET_ENV_KEYS) {
    const val = process.env[key];
    if (val && val.length >= 8) {
      out = out.split(val).join('[REDACTED]');
    }
  }
  for (const val of extraSecrets) {
    if (val && val.length >= 8) {
      out = out.split(val).join('[REDACTED]');
    }
  }

  // Generic patterns: Postgres URLs, Bearer tokens, Discord bot tokens
  out = out.replace(/postgres(?:ql)?:\/\/[^@\s]+@/gi, 'postgresql://[REDACTED]@');
  out = out.replace(/Bearer\s+[A-Za-z0-9._\-~+/]+=*/gi, 'Bearer [REDACTED]');
  out = out.replace(/\b[MN][A-Za-z\d]{23,28}\.[A-Za-z\d_-]{6}\.[A-Za-z\d_-]{27,45}\b/g, '[REDACTED_TOKEN]');

  return out;
}
