-- Add Tickety-style panel categories to TicketCategory enum
ALTER TYPE "TicketCategory" ADD VALUE IF NOT EXISTS 'PLAYER_REPORT';
ALTER TYPE "TicketCategory" ADD VALUE IF NOT EXISTS 'APPEAL';
ALTER TYPE "TicketCategory" ADD VALUE IF NOT EXISTS 'STAFF_REPORT';
