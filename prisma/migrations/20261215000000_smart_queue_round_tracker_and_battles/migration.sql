-- Additive migration for Smart #1v1-search Matchmaking, Mandatory Video + Round Tracker, and Organized Battles (2v2/3v3/4v4)
-- Zero data loss on live Supabase

-- 1. Create new enums
CREATE TYPE "QueueModePreference" AS ENUM ('MIRROR', 'OPEN', 'ANY');
CREATE TYPE "RoundOutcome" AS ENUM ('A', 'B', 'DRAW');
CREATE TYPE "BattleMode" AS ENUM ('TWO_VS_TWO', 'THREE_VS_THREE', 'FOUR_VS_FOUR');
CREATE TYPE "BattleTeamSetup" AS ENUM ('AUTO_BALANCE', 'CAPTAIN_DRAFT');
CREATE TYPE "BattleStatus" AS ENUM ('OPEN', 'DRAFTING', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED');

-- 2. Alter GuildConfig (add searchPanelMessageId, set requireVideoOnEveryMatch default true)
ALTER TABLE "GuildConfig" ADD COLUMN IF NOT EXISTS "searchPanelMessageId" TEXT;
ALTER TABLE "GuildConfig" ALTER COLUMN "requireVideoOnEveryMatch" SET DEFAULT true;

-- Enable mandatory video proof for all guilds & bind live #1v1-search and #1v1-results channels for AACL guild
UPDATE "GuildConfig"
SET "requireVideoOnEveryMatch" = true,
    "updatedAt" = CURRENT_TIMESTAMP;

UPDATE "GuildConfig"
SET "searchChannelId" = '1579441895891935365',
    "resultsChannelId" = '1579632054956466237',
    "requireVideoOnEveryMatch" = true,
    "updatedAt" = CURRENT_TIMESTAMP
WHERE "guildId" = '1579440202265530410';

-- 3. Alter PlayerProfile (separate Organized Battle win/loss counters - zero effect on 1v1 Elo)
ALTER TABLE "PlayerProfile" ADD COLUMN IF NOT EXISTS "battleWins" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "PlayerProfile" ADD COLUMN IF NOT EXISTS "battleLosses" INTEGER NOT NULL DEFAULT 0;

-- 4. Alter Match (live round-by-round tracking & matchmaking metadata)
ALTER TABLE "Match" ADD COLUMN IF NOT EXISTS "roundTrackerMessageId" TEXT;
ALTER TABLE "Match" ADD COLUMN IF NOT EXISTS "matchmakingNote" TEXT;
ALTER TABLE "Match" ADD COLUMN IF NOT EXISTS "round1Result" "RoundOutcome";
ALTER TABLE "Match" ADD COLUMN IF NOT EXISTS "round2Result" "RoundOutcome";
ALTER TABLE "Match" ADD COLUMN IF NOT EXISTS "round3Result" "RoundOutcome";
ALTER TABLE "Match" ADD COLUMN IF NOT EXISTS "pendingRoundNumber" INTEGER;
ALTER TABLE "Match" ADD COLUMN IF NOT EXISTS "pendingRoundClaim" "RoundOutcome";
ALTER TABLE "Match" ADD COLUMN IF NOT EXISTS "pendingRoundClaimedBy" TEXT;

-- 5. Create PlayerMatchPreference table
CREATE TABLE IF NOT EXISTS "PlayerMatchPreference" (
    "id" TEXT NOT NULL,
    "guildId" TEXT NOT NULL,
    "discordId" TEXT NOT NULL,
    "topAbilities" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "wantedOpponentAbility" TEXT,
    "modePreference" "QueueModePreference" NOT NULL DEFAULT 'ANY',
    "allowP2W" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PlayerMatchPreference_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "PlayerMatchPreference_guildId_discordId_key" ON "PlayerMatchPreference"("guildId", "discordId");
CREATE INDEX IF NOT EXISTS "PlayerMatchPreference_guildId_idx" ON "PlayerMatchPreference"("guildId");

-- 6. Create OrganizedBattle table
CREATE TABLE IF NOT EXISTS "OrganizedBattle" (
    "id" TEXT NOT NULL,
    "battleCode" TEXT NOT NULL,
    "guildId" TEXT NOT NULL,
    "hostDiscordId" TEXT NOT NULL,
    "mode" "BattleMode" NOT NULL,
    "teamSetup" "BattleTeamSetup" NOT NULL DEFAULT 'AUTO_BALANCE',
    "allowP2W" BOOLEAN NOT NULL DEFAULT true,
    "status" "BattleStatus" NOT NULL DEFAULT 'OPEN',
    "note" TEXT,
    "channelId" TEXT,
    "lobbyMessageId" TEXT,
    "threadId" TEXT,
    "rosterDiscordIds" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "teamADiscordIds" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "teamBDiscordIds" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "captainADiscordId" TEXT,
    "captainBDiscordId" TEXT,
    "nextPickCaptain" TEXT,
    "winnerTeam" TEXT,
    "videoUrl" TEXT,
    "startedAt" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "OrganizedBattle_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "OrganizedBattle_battleCode_key" ON "OrganizedBattle"("battleCode");
CREATE INDEX IF NOT EXISTS "OrganizedBattle_guildId_status_idx" ON "OrganizedBattle"("guildId", "status");
