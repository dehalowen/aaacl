-- Phase 2: Roblox OAuth 2.0 + OIDC + PKCE, Account Age Gate & Relink Cooldown

-- AlterEnum
ALTER TYPE "IntegrityFlagType" ADD VALUE 'ROBLOX_LINK_CONFLICT';

-- AlterTable: GuildConfig
ALTER TABLE "GuildConfig"
  ADD COLUMN "relinkCooldownHours" INTEGER NOT NULL DEFAULT 24;

-- AlterTable: PlayerProfile
ALTER TABLE "PlayerProfile"
  RENAME COLUMN "robloxCreatedAt" TO "robloxAccountCreatedAt";

ALTER TABLE "PlayerProfile"
  ADD COLUMN "unlinkedAt" TIMESTAMP(3),
  ADD COLUMN "relinkCooldownUntil" TIMESTAMP(3),
  ADD COLUMN "verificationOverriddenBy" TEXT,
  ADD COLUMN "verificationOverrideReason" TEXT,
  ADD COLUMN "verificationOverriddenAt" TIMESTAMP(3);

-- AlterTable: OAuthVerificationState
ALTER TABLE "OAuthVerificationState"
  ADD COLUMN "sessionTokenHash" TEXT NOT NULL,
  ADD COLUMN "statePayloadEncrypted" TEXT,
  ALTER COLUMN "codeVerifierEncrypted" DROP NOT NULL;

-- CreateIndex
CREATE UNIQUE INDEX "OAuthVerificationState_sessionTokenHash_key"
  ON "OAuthVerificationState"("sessionTokenHash");
