-- Add designated direct duel channel ID to GuildConfig
ALTER TABLE "GuildConfig"
  ADD COLUMN IF NOT EXISTS "duelChannelId" TEXT;
