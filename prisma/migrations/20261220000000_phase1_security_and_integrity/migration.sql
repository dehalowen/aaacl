-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "ScheduledJobType" ADD VALUE 'STALE_MATCH_SWEEP';
ALTER TYPE "ScheduledJobType" ADD VALUE 'TTL_CLEANUP';

-- AlterTable
ALTER TABLE "GuildConfig" ADD COLUMN     "lockedRoleId" TEXT;

-- AlterTable
ALTER TABLE "PlayerProfile" ADD COLUMN     "robloxAvatarUrl" TEXT;

-- CreateTable
CREATE TABLE "GameVerificationChallenge" (
    "id" TEXT NOT NULL,
    "guildId" TEXT NOT NULL,
    "discordId" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "lastRegeneratedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "GameVerificationChallenge_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BannedRobloxAccount" (
    "id" TEXT NOT NULL,
    "guildId" TEXT NOT NULL,
    "robloxUserId" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "bannedByDiscordId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3),

    CONSTRAINT "BannedRobloxAccount_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "GameVerificationChallenge_code_key" ON "GameVerificationChallenge"("code");

-- CreateIndex
CREATE INDEX "GameVerificationChallenge_guildId_code_idx" ON "GameVerificationChallenge"("guildId", "code");

-- CreateIndex
CREATE INDEX "GameVerificationChallenge_expiresAt_idx" ON "GameVerificationChallenge"("expiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "GameVerificationChallenge_guildId_discordId_key" ON "GameVerificationChallenge"("guildId", "discordId");

-- CreateIndex
CREATE INDEX "BannedRobloxAccount_guildId_expiresAt_idx" ON "BannedRobloxAccount"("guildId", "expiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "BannedRobloxAccount_guildId_robloxUserId_key" ON "BannedRobloxAccount"("guildId", "robloxUserId");

-- CreateIndex
CREATE UNIQUE INDEX "BioVerificationSession_code_key" ON "BioVerificationSession"("code");

