import { EmbedBuilder } from 'discord.js';
import type { HealthCheckProvider } from '../../../http/server.js';
import type { HybridCommandDefinition } from '../types.js';

export function createStaffHealthCommand(
  healthProvider: HealthCheckProvider,
): HybridCommandDefinition {
  return {
    name: 'staff-health',
    description: 'check bot, db, and memory status',
    accessLevel: 'FOUNDER',
    sensitiveStaffOnly: true,
    async execute(ctx) {
      const dbStatus = await healthProvider
        .checkDatabase()
        .catch(() => 'unavailable' as const);
      const discord = healthProvider.getDiscordStatus();
      const scheduler = healthProvider.getSchedulerStatus();
      const memMb = Math.round(process.memoryUsage().rss / (1024 * 1024));

      const embed = new EmbedBuilder()
        .setTitle('🛡️ AACL System Health (Founder Diagnostics)')
        .setColor(dbStatus === 'ok' ? 0x2ecc71 : 0xe74c3c)
        .addFields(
          { name: 'Database', value: `\`${dbStatus}\``, inline: true },
          {
            name: 'Discord Gateway',
            value: discord.ready
              ? `\`ready\` (${discord.pingMs ?? 'N/A'}ms, ${discord.guilds} guilds)`
              : '`offline`',
            inline: true,
          },
          {
            name: 'Job Scheduler',
            value: scheduler.running
              ? `\`running\` (${scheduler.pendingJobs ?? 0} pending)`
              : '`stopped`',
            inline: true,
          },
          {
            name: 'Memory RSS',
            value: `\`${memMb} MB\``,
            inline: true,
          },
          {
            name: 'Uptime',
            value: `\`${Math.floor(process.uptime())}s\``,
            inline: true,
          },
        )
        .setTimestamp();

      await ctx.reply({ embeds: [embed], ephemeral: true });
    },
  };
}
