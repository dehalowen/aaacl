-- 1. Create persistent BioVerificationSession table for [New Code] regeneration & restart safety
CREATE TABLE IF NOT EXISTS "BioVerificationSession" (
    "id" TEXT NOT NULL,
    "guildId" TEXT NOT NULL,
    "discordId" TEXT NOT NULL,
    "robloxUserId" TEXT NOT NULL,
    "robloxUsername" TEXT NOT NULL,
    "robloxDisplayName" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "lastRegeneratedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BioVerificationSession_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "BioVerificationSession_guildId_discordId_key" ON "BioVerificationSession"("guildId", "discordId");
CREATE INDEX IF NOT EXISTS "BioVerificationSession_expiresAt_idx" ON "BioVerificationSession"("expiresAt");

-- 2. Idempotently bind Verified role ID on existing GuildConfig rows
UPDATE "GuildConfig"
SET "verifiedRoleId" = '1579634447362293880',
    "updatedAt" = CURRENT_TIMESTAMP;

-- 3. Idempotently rename existing EloRankDefinition tiers to r1..r10 and bind exact Discord Role IDs
UPDATE "EloRankDefinition" SET "name" = 'r1',  "discordRoleId" = '1579448108126048326', "updatedAt" = CURRENT_TIMESTAMP WHERE "rankNumber" = 1;
UPDATE "EloRankDefinition" SET "name" = 'r2',  "discordRoleId" = '1579448099351302144', "updatedAt" = CURRENT_TIMESTAMP WHERE "rankNumber" = 2;
UPDATE "EloRankDefinition" SET "name" = 'r3',  "discordRoleId" = '1579448086848077844', "updatedAt" = CURRENT_TIMESTAMP WHERE "rankNumber" = 3;
UPDATE "EloRankDefinition" SET "name" = 'r4',  "discordRoleId" = '1579448056057696347', "updatedAt" = CURRENT_TIMESTAMP WHERE "rankNumber" = 4;
UPDATE "EloRankDefinition" SET "name" = 'r5',  "discordRoleId" = '1579448112844509185', "updatedAt" = CURRENT_TIMESTAMP WHERE "rankNumber" = 5;
UPDATE "EloRankDefinition" SET "name" = 'r6',  "discordRoleId" = '1579448049468702772', "updatedAt" = CURRENT_TIMESTAMP WHERE "rankNumber" = 6;
UPDATE "EloRankDefinition" SET "name" = 'r7',  "discordRoleId" = '1579448104363630602', "updatedAt" = CURRENT_TIMESTAMP WHERE "rankNumber" = 7;
UPDATE "EloRankDefinition" SET "name" = 'r8',  "discordRoleId" = '1579448092485488711', "updatedAt" = CURRENT_TIMESTAMP WHERE "rankNumber" = 8;
UPDATE "EloRankDefinition" SET "name" = 'r9',  "discordRoleId" = '1579448061090988133', "updatedAt" = CURRENT_TIMESTAMP WHERE "rankNumber" = 9;
UPDATE "EloRankDefinition" SET "name" = 'r10', "discordRoleId" = '1579447216869740565', "updatedAt" = CURRENT_TIMESTAMP WHERE "rankNumber" = 10;

-- 4. Idempotently fix AbilityOption pool: merge Space+Outlaw -> Space Outlaw Ability, split Ascended Sorcerer -> Ascendent Ability + Sorcerer Ability, append ' Ability' to all 33 abilities
DELETE FROM "AbilityOption"
WHERE "code" IN ('SPACE', 'OUTLAW', 'ASCENDED_SORCERER');

INSERT INTO "AbilityOption" ("id", "guildId", "code", "name", "tier", "isEnabled", "createdAt", "updatedAt")
SELECT
    'ab_' || gc."guildId" || '_' || lower(v.code),
    gc."guildId",
    v.code,
    v.name,
    v.tier::"AbilityTier",
    true,
    CURRENT_TIMESTAMP,
    CURRENT_TIMESTAMP
FROM "GuildConfig" gc
CROSS JOIN (VALUES
    ('ARCHER',        'Archer Ability',        'F2P'),
    ('BEAM',          'Beam Ability',          'F2P'),
    ('BLUE_FIRE',     'Blue Fire Ability',     'F2P'),
    ('BRAWLER',       'Brawler Ability',       'F2P'),
    ('CURSED',        'Cursed Ability',        'F2P'),
    ('FIRE',          'Fire Ability',          'F2P'),
    ('FIREGOD',       'Firegod Ability',       'F2P'),
    ('ICE',           'Ice Ability',           'F2P'),
    ('INFERNO',       'Inferno Ability',       'F2P'),
    ('KINETIC',       'Kinetic Ability',       'F2P'),
    ('KNIGHT',        'Knight Ability',        'F2P'),
    ('LIGHTNING',     'Lightning Ability',     'F2P'),
    ('NECROMANCER',   'Necromancer Ability',   'F2P'),
    ('NINJA',         'Ninja Ability',         'F2P'),
    ('PIRATE',        'Pirate Ability',        'F2P'),
    ('PSYCHIC',       'Psychic Ability',       'F2P'),
    ('RED_LIGHTNING', 'Red Lightning Ability', 'F2P'),
    ('RETRO_FIGHTER', 'Retro Fighter Ability', 'F2P'),
    ('ROCK',          'Rock Ability',          'F2P'),
    ('SHADOW',        'Shadow Ability',        'F2P'),
    ('SLIME',         'Slime Ability',         'F2P'),
    ('THE_HERO',      'The Hero Ability',      'F2P'),
    ('VAMPIRE',       'Vampire Ability',       'F2P'),
    ('WATER',         'Water Ability',         'F2P'),
    ('WIND',          'Wind Ability',          'F2P'),
    ('ANGELIC',       'Angelic Ability',       'P2W'),
    ('ASCENDENT',     'Ascendent Ability',     'P2W'),
    ('HORSEMAN',      'Horseman Ability',      'P2W'),
    ('MONKEY_KING',   'Monkey King Ability',   'P2W'),
    ('ONE_PUNCH',     'One Punch Ability',     'P2W'),
    ('REAPER',        'Reaper Ability',        'P2W'),
    ('SORCERER',      'Sorcerer Ability',      'P2W'),
    ('SPACE_OUTLAW',  'Space Outlaw Ability',  'P2W')
) AS v(code, name, tier)
ON CONFLICT ("guildId", "code") DO UPDATE
SET "name" = EXCLUDED."name",
    "tier" = EXCLUDED."tier",
    "isEnabled" = true,
    "updatedAt" = CURRENT_TIMESTAMP;
