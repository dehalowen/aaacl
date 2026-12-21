-- Phase 20: Persistent Warning System & Anti-Hack Staff Security Locks (idempotent)

CREATE TABLE IF NOT EXISTS "PlayerWarning" (
  "id" TEXT NOT NULL,
  "guildId" TEXT NOT NULL,
  "targetDiscordId" TEXT NOT NULL,
  "moderatorDiscordId" TEXT NOT NULL,
  "reason" TEXT NOT NULL,
  "category" TEXT NOT NULL DEFAULT 'OTHER',
  "active" BOOLEAN NOT NULL DEFAULT true,
  "revokedByDiscordId" TEXT,
  "revokedAt" TIMESTAMP(3),
  "revokeReason" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "PlayerWarning_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "PlayerWarning_guildId_targetDiscordId_active_createdAt_idx"
  ON "PlayerWarning"("guildId", "targetDiscordId", "active", "createdAt");

CREATE TABLE IF NOT EXISTS "StaffSecurityLock" (
  "id" TEXT NOT NULL,
  "guildId" TEXT NOT NULL,
  "targetDiscordId" TEXT NOT NULL,
  "reason" TEXT NOT NULL,
  "triggeredBy" TEXT NOT NULL,
  "active" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "unlockedByDiscordId" TEXT,
  "unlockedAt" TIMESTAMP(3),
  CONSTRAINT "StaffSecurityLock_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "StaffSecurityLock_guildId_targetDiscordId_active_idx"
  ON "StaffSecurityLock"("guildId", "targetDiscordId", "active");
