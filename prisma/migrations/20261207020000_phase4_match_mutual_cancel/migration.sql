-- Phase 4: Persist mutual cancel flags on Match for restart-safe thread cancel flow

ALTER TABLE "Match"
  ADD COLUMN "cancelRequestedByA" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "cancelRequestedByB" BOOLEAN NOT NULL DEFAULT false;
