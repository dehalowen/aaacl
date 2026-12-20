-- Track transcript delivery status on Ticket for safe delete guard
ALTER TABLE "Ticket"
  ADD COLUMN IF NOT EXISTS "transcriptPosted" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "transcriptMessageId" TEXT;
