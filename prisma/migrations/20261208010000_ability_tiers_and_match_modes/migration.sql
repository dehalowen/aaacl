-- CreateEnum
CREATE TYPE "AbilityTier" AS ENUM ('F2P', 'P2W');

-- CreateEnum
CREATE TYPE "MatchMode" AS ENUM ('F2P_VS_F2P', 'P2W_VS_P2W', 'P2W_VS_F2P');

-- AlterTable
ALTER TABLE "AbilityOption" ADD COLUMN "tier" "AbilityTier" NOT NULL DEFAULT 'F2P';

-- AlterTable
ALTER TABLE "Match" ADD COLUMN "matchMode" "MatchMode" NOT NULL DEFAULT 'F2P_VS_F2P';
ALTER TABLE "Match" ADD COLUMN "opponentAbilityCode" TEXT;
ALTER TABLE "Match" ADD COLUMN "opponentAbilityName" TEXT;

-- CreateIndex
CREATE INDEX "AbilityOption_guildId_tier_isEnabled_idx" ON "AbilityOption"("guildId", "tier", "isEnabled");
