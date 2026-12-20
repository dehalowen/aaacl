-- Add quarantine isolation & ticket log channel fields to GuildConfig
ALTER TABLE "GuildConfig"
  ADD COLUMN IF NOT EXISTS "quarantinedRoleId" TEXT,
  ADD COLUMN IF NOT EXISTS "doNotTypeChannelId" TEXT,
  ADD COLUMN IF NOT EXISTS "ticketLogsChannelId" TEXT;

-- Create tamper-proof TicketMessageLog table for ticket & disputed 1v1 transcripts
CREATE TABLE IF NOT EXISTS "TicketMessageLog" (
  "id" TEXT NOT NULL,
  "guildId" TEXT NOT NULL,
  "channelId" TEXT NOT NULL,
  "ticketId" TEXT,
  "matchId" TEXT,
  "messageId" TEXT NOT NULL,
  "authorDiscordId" TEXT NOT NULL,
  "authorTag" TEXT NOT NULL,
  "content" TEXT NOT NULL,
  "attachmentsJson" JSONB,
  "editHistoryJson" JSONB,
  "isDeleted" BOOLEAN NOT NULL DEFAULT false,
  "deletedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "TicketMessageLog_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "TicketMessageLog_messageId_key" ON "TicketMessageLog"("messageId");
CREATE INDEX IF NOT EXISTS "TicketMessageLog_channelId_createdAt_idx" ON "TicketMessageLog"("channelId", "createdAt");
CREATE INDEX IF NOT EXISTS "TicketMessageLog_ticketId_idx" ON "TicketMessageLog"("ticketId");
CREATE INDEX IF NOT EXISTS "TicketMessageLog_matchId_idx" ON "TicketMessageLog"("matchId");
