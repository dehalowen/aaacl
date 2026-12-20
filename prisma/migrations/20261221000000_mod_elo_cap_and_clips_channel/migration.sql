-- AlterTable GuildConfig: add dedicated #1v1-clips archive channel & optional mod approval mode
ALTER TABLE "GuildConfig" ADD COLUMN IF NOT EXISTS "clipsChannelId" TEXT;
ALTER TABLE "GuildConfig" ADD COLUMN IF NOT EXISTS "requireModClipApproval" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable Match: track #1v1-clips archive message & moderator clip review status
ALTER TABLE "Match" ADD COLUMN IF NOT EXISTS "clipArchiveMessageId" TEXT;
ALTER TABLE "Match" ADD COLUMN IF NOT EXISTS "clipReviewStatus" TEXT;
ALTER TABLE "Match" ADD COLUMN IF NOT EXISTS "clipVerifiedByDiscordId" TEXT;

-- AlterTable EloLedger: track actorRole for cumulative moderator ±100 ELO cap enforcement
ALTER TABLE "EloLedger" ADD COLUMN IF NOT EXISTS "actorRole" TEXT;

-- CreateIndex for fast cumulative moderator ELO adjustment queries
CREATE INDEX IF NOT EXISTS "EloLedger_guildId_discordId_reason_actorRole_idx"
  ON "EloLedger"("guildId", "discordId", "reason", "actorRole");
