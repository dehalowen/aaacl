-- Phase 14 Audit Hardening (idempotent)
-- 1. P0.1: Update legacy EloRankDefinition rows to new r1..r10 thresholds while preserving discordRoleId
UPDATE "EloRankDefinition"
SET
  "minElo" = CASE "rankNumber"
    WHEN 1 THEN 0
    WHEN 2 THEN 1100
    WHEN 3 THEN 1200
    WHEN 4 THEN 1300
    WHEN 5 THEN 1400
    WHEN 6 THEN 1500
    WHEN 7 THEN 1620
    WHEN 8 THEN 1740
    WHEN 9 THEN 1890
    WHEN 10 THEN 2050
    ELSE "minElo"
  END,
  "maxElo" = CASE "rankNumber"
    WHEN 1 THEN 1099
    WHEN 2 THEN 1199
    WHEN 3 THEN 1299
    WHEN 4 THEN 1399
    WHEN 5 THEN 1499
    WHEN 6 THEN 1619
    WHEN 7 THEN 1739
    WHEN 8 THEN 1889
    WHEN 9 THEN 2049
    WHEN 10 THEN 2199
    ELSE "maxElo"
  END,
  "updatedAt" = NOW()
WHERE "rankNumber" BETWEEN 1 AND 10;

-- 2. P0.3: Backfill & unify GuildConfig quarantineRoleId / quarantinedRoleId
UPDATE "GuildConfig"
SET
  "quarantinedRoleId" = COALESCE("quarantinedRoleId", "quarantineRoleId"),
  "quarantineRoleId" = COALESCE("quarantineRoleId", "quarantinedRoleId")
WHERE
  ("quarantinedRoleId" IS NULL AND "quarantineRoleId" IS NOT NULL)
  OR ("quarantineRoleId" IS NULL AND "quarantinedRoleId" IS NOT NULL);

-- 3. P1.7: Browser-bound CSRF token hash for Roblox OAuth 2.0
ALTER TABLE "OAuthVerificationState"
ADD COLUMN IF NOT EXISTS "csrfTokenHash" TEXT;
