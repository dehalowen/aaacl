import type { HybridCommandDefinition } from '../types.js';

export function createPingCommand(
  getLatencyMs: () => number | null,
): HybridCommandDefinition {
  return {
    name: 'ping',
    description: 'check bot latency',
    accessLevel: 'PUBLIC',
    async execute(ctx) {
      const ping = getLatencyMs();
      const pingLabel = ping !== null && ping >= 0 ? `${ping}ms` : 'n/a';
      await ctx.reply({
        content: `pong | ${pingLabel} (${ctx.source})`,
      });
    },
  };
}
