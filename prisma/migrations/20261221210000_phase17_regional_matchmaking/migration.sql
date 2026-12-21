-- Phase 17: Regional Matchmaking (Chess.com-style expanding ELO + ping-ring)
ALTER TABLE "PlayerProfile"
  ADD COLUMN IF NOT EXISTS "region" TEXT,
  ADD COLUMN IF NOT EXISTS "regionMode" TEXT NOT NULL DEFAULT 'BALANCED',
  ADD COLUMN IF NOT EXISTS "regionUpdatedAt" TIMESTAMP(3);

CREATE INDEX IF NOT EXISTS "PlayerProfile_guildId_region_idx"
  ON "PlayerProfile"("guildId", "region");
