-- AlterTable GuildConfig: add optional maxRoleId for uncapped MAX Lv.N (2200+ ELO) prestige tier
ALTER TABLE "GuildConfig" ADD COLUMN IF NOT EXISTS "maxRoleId" TEXT;
