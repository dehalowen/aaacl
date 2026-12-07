-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateEnum
CREATE TYPE "StaffRoleLevel" AS ENUM ('FOUNDER', 'MODERATOR');

-- CreateEnum
CREATE TYPE "VerificationStateStatus" AS ENUM ('PENDING', 'CONSUMED', 'EXPIRED');

-- CreateEnum
CREATE TYPE "MatchStatus" AS ENUM ('OPEN', 'IN_PROGRESS', 'PENDING_CONFIRMATION', 'DISPUTED', 'UNDER_REVIEW', 'COMPLETED', 'CANCELLED', 'FORFEITED');

-- CreateEnum
CREATE TYPE "MatchResultSource" AS ENUM ('PLAYER_CONFIRMED', 'CONFIRM_TIMEOUT_FORFEIT', 'REFEREE_RESOLVED', 'DISCONNECT_FORFEIT');

-- CreateEnum
CREATE TYPE "EloLedgerReason" AS ENUM ('MATCH_RESULT', 'LEAVER_PENALTY_BURN', 'STAFF_ADJUSTMENT', 'SEASON_SOFT_RESET', 'MATCH_VOID_REVERSAL');

-- CreateEnum
CREATE TYPE "TicketCategory" AS ENUM ('MATCH_DISPUTE', 'LEAVER_REPORT', 'WRONG_ABILITY', 'DISCONNECT_PROOF', 'EXPLOIT_REPORT', 'WIN_TRADING', 'OTHER');

-- CreateEnum
CREATE TYPE "TicketStatus" AS ENUM ('OPEN', 'CLAIMED', 'RESOLVED', 'CLOSED');

-- CreateEnum
CREATE TYPE "IntegrityFlagType" AS ENUM ('TOO_FAST_MATCH', 'CONSTANT_DAILY_PAIR_FARMING', 'LOW_POPULATION_POOL_EXEMPTION', 'ONE_SIDED_BOOST_SUSPECT', 'DUPLICATE_VIDEO_PROOF', 'UNDERAGE_ROBLOX_ACCOUNT');

-- CreateEnum
CREATE TYPE "IntegritySeverity" AS ENUM ('INFO', 'WARNING', 'HIGH', 'CRITICAL');

-- CreateEnum
CREATE TYPE "IntegrityFlagStatus" AS ENUM ('OPEN', 'REVIEWED', 'DISMISSED', 'ACTIONED');

-- CreateEnum
CREATE TYPE "ScheduledJobType" AS ENUM ('MATCH_CONFIRM_TIMEOUT', 'MATCH_THREAD_ARCHIVE', 'QUEUE_BAN_EXPIRE', 'PAIR_LOCK_EXPIRE', 'ANTI_NUKE_UNLOCK');

-- CreateEnum
CREATE TYPE "ScheduledJobStatus" AS ENUM ('PENDING', 'RUNNING', 'COMPLETED', 'CANCELLED', 'FAILED');

-- CreateEnum
CREATE TYPE "AntiNukeEventType" AS ENUM ('CHANNEL_DELETE', 'ROLE_DELETE', 'WEBHOOK_CREATE', 'MEMBER_BAN', 'MEMBER_KICK', 'MASS_ACTION_THRESHOLD');

-- CreateTable
CREATE TABLE "GuildConfig" (
    "id" TEXT NOT NULL,
    "guildId" TEXT NOT NULL,
    "commandPrefix" TEXT NOT NULL DEFAULT '?',
    "founderIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "moderatorRoleIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "verifiedRoleId" TEXT,
    "welcomeChannelId" TEXT,
    "verificationChannelId" TEXT,
    "rulesChannelId" TEXT,
    "searchChannelId" TEXT,
    "resultsChannelId" TEXT,
    "streaksChannelId" TEXT,
    "leaderboardChannelId" TEXT,
    "botCommandsChannelId" TEXT,
    "ticketsChannelId" TEXT,
    "staffAlertsChannelId" TEXT,
    "staffAuditLogChannelId" TEXT,
    "staffSecurityAlertsChannelId" TEXT,
    "staffModChatChannelId" TEXT,
    "minRobloxAccountAgeDays" INTEGER NOT NULL DEFAULT 30,
    "blockUnderageRobloxAccounts" BOOLEAN NOT NULL DEFAULT true,
    "confirmTimeoutMinutes" INTEGER NOT NULL DEFAULT 30,
    "leaverPenaltyTotalElo" INTEGER NOT NULL DEFAULT 25,
    "leaverQueueBanMinutes" INTEGER NOT NULL DEFAULT 120,
    "randomAuditPercent" INTEGER NOT NULL DEFAULT 10,
    "requireVideoOnEveryMatch" BOOLEAN NOT NULL DEFAULT false,
    "allowedVideoHosts" TEXT[] DEFAULT ARRAY['medal.tv', 'youtube.com', 'youtu.be']::TEXT[],
    "streakMilestones" INTEGER[] DEFAULT ARRAY[3, 5, 7, 10, 15, 20, 25]::INTEGER[],
    "streakBreakerThreshold" INTEGER NOT NULL DEFAULT 5,
    "drawResetsStreak" BOOLEAN NOT NULL DEFAULT false,
    "minMatchDurationSeconds" INTEGER NOT NULL DEFAULT 90,
    "pairFarmingDailyThreshold" INTEGER NOT NULL DEFAULT 3,
    "pairFarmingConsecutiveDays" INTEGER NOT NULL DEFAULT 3,
    "pairFarmingWindowDays" INTEGER NOT NULL DEFAULT 7,
    "pairFarmingWindowMinDays" INTEGER NOT NULL DEFAULT 4,
    "pairLockDurationDays" INTEGER NOT NULL DEFAULT 7,
    "smallPoolActiveThreshold" INTEGER NOT NULL DEFAULT 8,
    "activePlayerWindowDays" INTEGER NOT NULL DEFAULT 14,
    "autoApplyPairLock" BOOLEAN NOT NULL DEFAULT true,
    "modMaxPenaltiesPerHour" INTEGER NOT NULL DEFAULT 5,
    "antiNukeEnabled" BOOLEAN NOT NULL DEFAULT true,
    "antiNukeLockdownEnabled" BOOLEAN NOT NULL DEFAULT false,
    "antiNukeWindowSeconds" INTEGER NOT NULL DEFAULT 60,
    "antiNukeDeleteThreshold" INTEGER NOT NULL DEFAULT 3,
    "antiNukeBanKickThreshold" INTEGER NOT NULL DEFAULT 3,
    "antiNukeWebhookThreshold" INTEGER NOT NULL DEFAULT 2,
    "currentSeasonNumber" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "GuildConfig_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EloRankDefinition" (
    "id" TEXT NOT NULL,
    "guildId" TEXT NOT NULL,
    "rankNumber" INTEGER NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "minElo" INTEGER NOT NULL,
    "maxElo" INTEGER,
    "discordRoleId" TEXT,
    "colorHex" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "EloRankDefinition_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AbilityOption" (
    "id" TEXT NOT NULL,
    "guildId" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "isEnabled" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AbilityOption_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PlayerProfile" (
    "id" TEXT NOT NULL,
    "guildId" TEXT NOT NULL,
    "discordId" TEXT NOT NULL,
    "robloxUserId" TEXT,
    "robloxUsername" TEXT,
    "robloxDisplayName" TEXT,
    "robloxCreatedAt" TIMESTAMP(3),
    "isVerified" BOOLEAN NOT NULL DEFAULT false,
    "verifiedAt" TIMESTAMP(3),
    "underageFlagged" BOOLEAN NOT NULL DEFAULT false,
    "elo" INTEGER NOT NULL DEFAULT 1000,
    "peakElo" INTEGER NOT NULL DEFAULT 1000,
    "currentRankCode" TEXT NOT NULL DEFAULT 'RANK_4_IMPROVING',
    "peakRankCode" TEXT NOT NULL DEFAULT 'RANK_4_IMPROVING',
    "rankedMatchesPlayed" INTEGER NOT NULL DEFAULT 0,
    "wins" INTEGER NOT NULL DEFAULT 0,
    "losses" INTEGER NOT NULL DEFAULT 0,
    "draws" INTEGER NOT NULL DEFAULT 0,
    "currentWinStreak" INTEGER NOT NULL DEFAULT 0,
    "bestWinStreak" INTEGER NOT NULL DEFAULT 0,
    "streakStartedAt" TIMESTAMP(3),
    "lastStreakBrokenByDiscordId" TEXT,
    "lastMatchAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PlayerProfile_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OAuthVerificationState" (
    "id" TEXT NOT NULL,
    "stateHash" TEXT NOT NULL,
    "nonceHash" TEXT NOT NULL,
    "codeVerifierEncrypted" TEXT NOT NULL,
    "guildId" TEXT NOT NULL,
    "discordId" TEXT NOT NULL,
    "status" "VerificationStateStatus" NOT NULL DEFAULT 'PENDING',
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "consumedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "OAuthVerificationState_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Match" (
    "id" TEXT NOT NULL,
    "matchCode" TEXT NOT NULL,
    "guildId" TEXT NOT NULL,
    "seasonNumber" INTEGER NOT NULL DEFAULT 1,
    "status" "MatchStatus" NOT NULL DEFAULT 'OPEN',
    "abilityCode" TEXT NOT NULL,
    "abilityName" TEXT NOT NULL,
    "creatorDiscordId" TEXT NOT NULL,
    "playerADiscordId" TEXT NOT NULL,
    "playerBDiscordId" TEXT,
    "playerAEloBefore" INTEGER,
    "playerBEloBefore" INTEGER,
    "playerAEloAfter" INTEGER,
    "playerBEloAfter" INTEGER,
    "playerAEloDelta" INTEGER,
    "playerBEloDelta" INTEGER,
    "sameOpponentMultiplier" DOUBLE PRECISION NOT NULL DEFAULT 1.0,
    "priorMatches24h" INTEGER NOT NULL DEFAULT 0,
    "searchChannelId" TEXT,
    "searchMessageId" TEXT,
    "threadId" TEXT,
    "resultMessageId" TEXT,
    "submittedByDiscordId" TEXT,
    "confirmedByDiscordId" TEXT,
    "pointsA" DOUBLE PRECISION,
    "pointsB" DOUBLE PRECISION,
    "winnerDiscordId" TEXT,
    "resultSource" "MatchResultSource",
    "requiresVideoAudit" BOOLEAN NOT NULL DEFAULT false,
    "playerAVideoUrl" TEXT,
    "playerBVideoUrl" TEXT,
    "playerADisconnectRedos" INTEGER NOT NULL DEFAULT 0,
    "playerBDisconnectRedos" INTEGER NOT NULL DEFAULT 0,
    "confirmDeadlineAt" TIMESTAMP(3),
    "confirmTimerPaused" BOOLEAN NOT NULL DEFAULT false,
    "startedAt" TIMESTAMP(3),
    "submittedAt" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Match_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MatchDisconnectRedo" (
    "id" TEXT NOT NULL,
    "matchId" TEXT NOT NULL,
    "guildId" TEXT NOT NULL,
    "claimedByDiscordId" TEXT NOT NULL,
    "roundNumber" INTEGER NOT NULL,
    "videoUrl" TEXT NOT NULL,
    "videoUrlNormalized" TEXT NOT NULL,
    "countedAsForfeit" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MatchDisconnectRedo_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MatchProofSubmission" (
    "id" TEXT NOT NULL,
    "matchId" TEXT NOT NULL,
    "guildId" TEXT NOT NULL,
    "submittedByDiscordId" TEXT NOT NULL,
    "videoUrl" TEXT NOT NULL,
    "videoUrlNormalized" TEXT NOT NULL,
    "host" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MatchProofSubmission_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EloLedger" (
    "id" TEXT NOT NULL,
    "idempotencyKey" TEXT NOT NULL,
    "guildId" TEXT NOT NULL,
    "seasonNumber" INTEGER NOT NULL DEFAULT 1,
    "discordId" TEXT NOT NULL,
    "matchId" TEXT,
    "reason" "EloLedgerReason" NOT NULL,
    "eloBefore" INTEGER NOT NULL,
    "delta" INTEGER NOT NULL,
    "eloAfter" INTEGER NOT NULL,
    "burnedPenaltyDelta" INTEGER NOT NULL DEFAULT 0,
    "rankBefore" TEXT NOT NULL,
    "rankAfter" TEXT NOT NULL,
    "actorDiscordId" TEXT,
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "EloLedger_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "QueueBan" (
    "id" TEXT NOT NULL,
    "guildId" TEXT NOT NULL,
    "targetDiscordId" TEXT NOT NULL,
    "issuedByDiscordId" TEXT,
    "isSystemAuto" BOOLEAN NOT NULL DEFAULT false,
    "reason" TEXT NOT NULL,
    "matchId" TEXT,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "revokedAt" TIMESTAMP(3),
    "revokedByDiscordId" TEXT,
    "revokeReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "QueueBan_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PairMatchHistory" (
    "id" TEXT NOT NULL,
    "guildId" TEXT NOT NULL,
    "playerLowDiscordId" TEXT NOT NULL,
    "playerHighDiscordId" TEXT NOT NULL,
    "utcDate" TEXT NOT NULL,
    "matchCount" INTEGER NOT NULL DEFAULT 0,
    "lowWins" INTEGER NOT NULL DEFAULT 0,
    "highWins" INTEGER NOT NULL DEFAULT 0,
    "draws" INTEGER NOT NULL DEFAULT 0,
    "lastMatchAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PairMatchHistory_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PairLock" (
    "id" TEXT NOT NULL,
    "guildId" TEXT NOT NULL,
    "playerLowDiscordId" TEXT NOT NULL,
    "playerHighDiscordId" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "isAutoApplied" BOOLEAN NOT NULL DEFAULT false,
    "issuedByDiscordId" TEXT,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "revokedAt" TIMESTAMP(3),
    "revokedByDiscordId" TEXT,
    "revokeReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PairLock_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Ticket" (
    "id" TEXT NOT NULL,
    "ticketCode" TEXT NOT NULL,
    "guildId" TEXT NOT NULL,
    "matchId" TEXT,
    "openerDiscordId" TEXT NOT NULL,
    "againstDiscordId" TEXT,
    "category" "TicketCategory" NOT NULL,
    "status" "TicketStatus" NOT NULL DEFAULT 'OPEN',
    "threadId" TEXT,
    "claimedByDiscordId" TEXT,
    "description" TEXT NOT NULL,
    "resolutionSummary" TEXT,
    "resolvedByDiscordId" TEXT,
    "resolvedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Ticket_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "IntegrityFlag" (
    "id" TEXT NOT NULL,
    "guildId" TEXT NOT NULL,
    "matchId" TEXT,
    "flagType" "IntegrityFlagType" NOT NULL,
    "severity" "IntegritySeverity" NOT NULL,
    "status" "IntegrityFlagStatus" NOT NULL DEFAULT 'OPEN',
    "primaryDiscordId" TEXT NOT NULL,
    "secondaryDiscordId" TEXT,
    "summary" TEXT NOT NULL,
    "metadataJson" JSONB NOT NULL,
    "reviewedByDiscordId" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "IntegrityFlag_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StaffAuditLog" (
    "id" TEXT NOT NULL,
    "guildId" TEXT NOT NULL,
    "actorDiscordId" TEXT NOT NULL,
    "actorRoleLevel" "StaffRoleLevel",
    "action" TEXT NOT NULL,
    "isPenaltyAction" BOOLEAN NOT NULL DEFAULT false,
    "targetDiscordId" TEXT,
    "targetEntityId" TEXT,
    "reason" TEXT NOT NULL,
    "allowed" BOOLEAN NOT NULL DEFAULT true,
    "metadataJson" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "StaffAuditLog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SecurityAlertEvent" (
    "id" TEXT NOT NULL,
    "guildId" TEXT NOT NULL,
    "eventType" "AntiNukeEventType" NOT NULL,
    "executorDiscordId" TEXT,
    "targetId" TEXT,
    "details" TEXT NOT NULL,
    "countInWindow" INTEGER NOT NULL DEFAULT 1,
    "lockdownTriggered" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SecurityAlertEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ScheduledJob" (
    "id" TEXT NOT NULL,
    "dedupeKey" TEXT NOT NULL,
    "guildId" TEXT NOT NULL,
    "jobType" "ScheduledJobType" NOT NULL,
    "status" "ScheduledJobStatus" NOT NULL DEFAULT 'PENDING',
    "runAt" TIMESTAMP(3) NOT NULL,
    "payloadJson" JSONB NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "maxAttempts" INTEGER NOT NULL DEFAULT 5,
    "lastError" TEXT,
    "lockedAt" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ScheduledJob_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SeasonSnapshot" (
    "id" TEXT NOT NULL,
    "guildId" TEXT NOT NULL,
    "seasonNumber" INTEGER NOT NULL,
    "discordId" TEXT NOT NULL,
    "finalElo" INTEGER NOT NULL,
    "peakElo" INTEGER NOT NULL,
    "finalRankCode" TEXT NOT NULL,
    "peakRankCode" TEXT NOT NULL,
    "rankedMatchesPlayed" INTEGER NOT NULL,
    "wins" INTEGER NOT NULL,
    "losses" INTEGER NOT NULL,
    "draws" INTEGER NOT NULL,
    "bestWinStreak" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SeasonSnapshot_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "GuildConfig_guildId_key" ON "GuildConfig"("guildId");

-- CreateIndex
CREATE INDEX "EloRankDefinition_guildId_minElo_idx" ON "EloRankDefinition"("guildId", "minElo");

-- CreateIndex
CREATE UNIQUE INDEX "EloRankDefinition_guildId_rankNumber_key" ON "EloRankDefinition"("guildId", "rankNumber");

-- CreateIndex
CREATE UNIQUE INDEX "EloRankDefinition_guildId_code_key" ON "EloRankDefinition"("guildId", "code");

-- CreateIndex
CREATE INDEX "AbilityOption_guildId_isEnabled_idx" ON "AbilityOption"("guildId", "isEnabled");

-- CreateIndex
CREATE UNIQUE INDEX "AbilityOption_guildId_code_key" ON "AbilityOption"("guildId", "code");

-- CreateIndex
CREATE UNIQUE INDEX "AbilityOption_guildId_name_key" ON "AbilityOption"("guildId", "name");

-- CreateIndex
CREATE INDEX "PlayerProfile_guildId_elo_idx" ON "PlayerProfile"("guildId", "elo");

-- CreateIndex
CREATE INDEX "PlayerProfile_guildId_currentWinStreak_idx" ON "PlayerProfile"("guildId", "currentWinStreak");

-- CreateIndex
CREATE INDEX "PlayerProfile_guildId_bestWinStreak_idx" ON "PlayerProfile"("guildId", "bestWinStreak");

-- CreateIndex
CREATE INDEX "PlayerProfile_guildId_lastMatchAt_idx" ON "PlayerProfile"("guildId", "lastMatchAt");

-- CreateIndex
CREATE UNIQUE INDEX "PlayerProfile_guildId_discordId_key" ON "PlayerProfile"("guildId", "discordId");

-- CreateIndex
CREATE UNIQUE INDEX "PlayerProfile_guildId_robloxUserId_key" ON "PlayerProfile"("guildId", "robloxUserId");

-- CreateIndex
CREATE UNIQUE INDEX "OAuthVerificationState_stateHash_key" ON "OAuthVerificationState"("stateHash");

-- CreateIndex
CREATE UNIQUE INDEX "OAuthVerificationState_nonceHash_key" ON "OAuthVerificationState"("nonceHash");

-- CreateIndex
CREATE INDEX "OAuthVerificationState_guildId_discordId_status_idx" ON "OAuthVerificationState"("guildId", "discordId", "status");

-- CreateIndex
CREATE INDEX "OAuthVerificationState_expiresAt_idx" ON "OAuthVerificationState"("expiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "Match_matchCode_key" ON "Match"("matchCode");

-- CreateIndex
CREATE INDEX "Match_guildId_status_idx" ON "Match"("guildId", "status");

-- CreateIndex
CREATE INDEX "Match_guildId_playerADiscordId_completedAt_idx" ON "Match"("guildId", "playerADiscordId", "completedAt");

-- CreateIndex
CREATE INDEX "Match_guildId_playerBDiscordId_completedAt_idx" ON "Match"("guildId", "playerBDiscordId", "completedAt");

-- CreateIndex
CREATE INDEX "Match_guildId_creatorDiscordId_status_idx" ON "Match"("guildId", "creatorDiscordId", "status");

-- CreateIndex
CREATE INDEX "MatchDisconnectRedo_matchId_idx" ON "MatchDisconnectRedo"("matchId");

-- CreateIndex
CREATE INDEX "MatchDisconnectRedo_guildId_videoUrlNormalized_idx" ON "MatchDisconnectRedo"("guildId", "videoUrlNormalized");

-- CreateIndex
CREATE INDEX "MatchProofSubmission_matchId_idx" ON "MatchProofSubmission"("matchId");

-- CreateIndex
CREATE INDEX "MatchProofSubmission_guildId_videoUrlNormalized_idx" ON "MatchProofSubmission"("guildId", "videoUrlNormalized");

-- CreateIndex
CREATE UNIQUE INDEX "EloLedger_idempotencyKey_key" ON "EloLedger"("idempotencyKey");

-- CreateIndex
CREATE INDEX "EloLedger_guildId_discordId_createdAt_idx" ON "EloLedger"("guildId", "discordId", "createdAt");

-- CreateIndex
CREATE INDEX "EloLedger_matchId_idx" ON "EloLedger"("matchId");

-- CreateIndex
CREATE INDEX "QueueBan_guildId_targetDiscordId_expiresAt_idx" ON "QueueBan"("guildId", "targetDiscordId", "expiresAt");

-- CreateIndex
CREATE INDEX "QueueBan_guildId_revokedAt_expiresAt_idx" ON "QueueBan"("guildId", "revokedAt", "expiresAt");

-- CreateIndex
CREATE INDEX "PairMatchHistory_guildId_playerLowDiscordId_playerHighDisco_idx" ON "PairMatchHistory"("guildId", "playerLowDiscordId", "playerHighDiscordId");

-- CreateIndex
CREATE UNIQUE INDEX "PairMatchHistory_guildId_playerLowDiscordId_playerHighDisco_key" ON "PairMatchHistory"("guildId", "playerLowDiscordId", "playerHighDiscordId", "utcDate");

-- CreateIndex
CREATE INDEX "PairLock_guildId_playerLowDiscordId_playerHighDiscordId_exp_idx" ON "PairLock"("guildId", "playerLowDiscordId", "playerHighDiscordId", "expiresAt");

-- CreateIndex
CREATE INDEX "PairLock_guildId_revokedAt_expiresAt_idx" ON "PairLock"("guildId", "revokedAt", "expiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "Ticket_ticketCode_key" ON "Ticket"("ticketCode");

-- CreateIndex
CREATE INDEX "Ticket_guildId_status_idx" ON "Ticket"("guildId", "status");

-- CreateIndex
CREATE INDEX "Ticket_matchId_idx" ON "Ticket"("matchId");

-- CreateIndex
CREATE INDEX "IntegrityFlag_guildId_status_createdAt_idx" ON "IntegrityFlag"("guildId", "status", "createdAt");

-- CreateIndex
CREATE INDEX "IntegrityFlag_matchId_idx" ON "IntegrityFlag"("matchId");

-- CreateIndex
CREATE INDEX "StaffAuditLog_guildId_actorDiscordId_createdAt_idx" ON "StaffAuditLog"("guildId", "actorDiscordId", "createdAt");

-- CreateIndex
CREATE INDEX "StaffAuditLog_guildId_actorDiscordId_isPenaltyAction_create_idx" ON "StaffAuditLog"("guildId", "actorDiscordId", "isPenaltyAction", "createdAt");

-- CreateIndex
CREATE INDEX "StaffAuditLog_guildId_action_createdAt_idx" ON "StaffAuditLog"("guildId", "action", "createdAt");

-- CreateIndex
CREATE INDEX "SecurityAlertEvent_guildId_eventType_createdAt_idx" ON "SecurityAlertEvent"("guildId", "eventType", "createdAt");

-- CreateIndex
CREATE INDEX "SecurityAlertEvent_guildId_executorDiscordId_createdAt_idx" ON "SecurityAlertEvent"("guildId", "executorDiscordId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "ScheduledJob_dedupeKey_key" ON "ScheduledJob"("dedupeKey");

-- CreateIndex
CREATE INDEX "ScheduledJob_status_runAt_idx" ON "ScheduledJob"("status", "runAt");

-- CreateIndex
CREATE INDEX "ScheduledJob_guildId_jobType_status_idx" ON "ScheduledJob"("guildId", "jobType", "status");

-- CreateIndex
CREATE INDEX "SeasonSnapshot_guildId_seasonNumber_finalElo_idx" ON "SeasonSnapshot"("guildId", "seasonNumber", "finalElo");

-- CreateIndex
CREATE UNIQUE INDEX "SeasonSnapshot_guildId_seasonNumber_discordId_key" ON "SeasonSnapshot"("guildId", "seasonNumber", "discordId");

-- AddForeignKey
ALTER TABLE "EloRankDefinition" ADD CONSTRAINT "EloRankDefinition_guildId_fkey" FOREIGN KEY ("guildId") REFERENCES "GuildConfig"("guildId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AbilityOption" ADD CONSTRAINT "AbilityOption_guildId_fkey" FOREIGN KEY ("guildId") REFERENCES "GuildConfig"("guildId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MatchDisconnectRedo" ADD CONSTRAINT "MatchDisconnectRedo_matchId_fkey" FOREIGN KEY ("matchId") REFERENCES "Match"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MatchProofSubmission" ADD CONSTRAINT "MatchProofSubmission_matchId_fkey" FOREIGN KEY ("matchId") REFERENCES "Match"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EloLedger" ADD CONSTRAINT "EloLedger_matchId_fkey" FOREIGN KEY ("matchId") REFERENCES "Match"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Ticket" ADD CONSTRAINT "Ticket_matchId_fkey" FOREIGN KEY ("matchId") REFERENCES "Match"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "IntegrityFlag" ADD CONSTRAINT "IntegrityFlag_matchId_fkey" FOREIGN KEY ("matchId") REFERENCES "Match"("id") ON DELETE SET NULL ON UPDATE CASCADE;

