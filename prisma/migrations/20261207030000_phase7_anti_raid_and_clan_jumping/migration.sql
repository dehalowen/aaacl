-- Phase 7: Honeypot trap, join-raid shield, lockdown state, and CLAN_JUMPING neutrality rules

-- AlterEnum
ALTER TYPE "TicketCategory" ADD VALUE 'CLAN_JUMPING';
ALTER TYPE "IntegrityFlagType" ADD VALUE 'CLAN_JUMPING';
ALTER TYPE "AntiNukeEventType" ADD VALUE 'HONEYPOT_TRIGGERED';
ALTER TYPE "AntiNukeEventType" ADD VALUE 'FRESH_DISCORD_ACCOUNT';
ALTER TYPE "AntiNukeEventType" ADD VALUE 'JOIN_RAID_BURST';
ALTER TYPE "AntiNukeEventType" ADD VALUE 'SPAM_BURST';
ALTER TYPE "AntiNukeEventType" ADD VALUE 'LOCKDOWN_TOGGLED';

-- AlterTable: GuildConfig
ALTER TABLE "GuildConfig"
  ADD COLUMN "quarantineRoleId" TEXT,
  ADD COLUMN "honeypotChannelId" TEXT,
  ADD COLUMN "minDiscordAccountAgeDays" INTEGER NOT NULL DEFAULT 7,
  ADD COLUMN "raidJoinThreshold" INTEGER NOT NULL DEFAULT 6,
  ADD COLUMN "raidJoinWindowSeconds" INTEGER NOT NULL DEFAULT 15,
  ADD COLUMN "lockdownActive" BOOLEAN NOT NULL DEFAULT false;
