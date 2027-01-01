# AACL / ACL Bot (Ability Arena Competitive League)

Standalone competitive 1v1 Elo Discord bot and PostgreSQL backend for **AACL / ACL (Ability Arena Competitive League)** on Roblox.

## Highlights

- **Zero-Trust Anti-Raid Security:** Only the 2 Founders hold native Discord admin permissions. Moderators and Referees operate exclusively through bot-only RBAC commands with per-mod hourly penalty limits, Founder/equal-rank protection, mandatory reasons, immutable `StaffAuditLog`, and an `AuditLog` Anti-Nuke Watchdog.
- **Roblox OAuth 2.0 + OIDC + PKCE (`S256`) & Account Age Gate:** Strict 1:1 `discordId <-> robloxUserId` binding inside `prisma.$transaction`, immediate token revocation (zero stored tokens), concurrent replay defense (`409 Conflict`), and configurable minimum Roblox account age check (default `30 days`).
- **Pure Multiplicative 3-Round Elo Engine:** `1000` start, `0` floor, independent dynamic `K=40` (first 10 matches) / `K=32` (`10+`), mandatory 3 rounds (`3-0`, `2.5-0.5`, `2-1`, `1.5-1.5`), guaranteed positive wins (`>= +1`) at any Elo gap (`>300` allowed), 24h same-opponent decay (`100% / 100% / 50% / 25% / blocked`), and 10 auto-synced ranks (`Starter` to `Elite`).
- **10-Digit Numeric Match IDs & Private Match Threads:** `/1vs1-create` mirror ability picker with autocomplete, atomic `[Join Match]` race guard, Private Match Threads with Roblox links and Pre-Match Elo Stakes Preview, 2-column side-by-side `/1vs1-results` embed, restart-safe 30-min confirm timer (`-25` burned Elo + `2h` queue ban), and single-round `/match-disconnect` redo rule.
- **Integrity Detector, Rank-Aware 7-Day Pair Lock & Mod Tickets:** `<90s` speed-anomaly freeze, repeated daily pair-farming detector with active-rank-pool protection for small Rank 9/10 brackets, one-sided win-trading detector, canonical YouTube/Medal.tv duplicate-proof rejection, and private `#tickets` dispute workflow.
- **100% Dual `/` Slash & `?` Prefix Parity:** Every command supports both `/` and `?` through one hybrid router, with `sensitiveStaffOnly: true` blocking `?` staff commands in public channels.
- **Free 24/7 Cloud Ready:** Configured for Render Free Web Service (512 MB RAM, `NODE_OPTIONS=--max-old-space-size=384`) + Supabase Free PostgreSQL + keep-alive `GET`/`HEAD /health`.

## Tech Stack

- Node.js `>=22.0.0` (ESM, strict TypeScript)
- `discord.js` v14, `Fastify` v5 (`@fastify/rate-limit`), `Prisma` + `PostgreSQL 16`, `Zod`, `Pino`, `jose`, `Vitest`

## Quick Start (Local)

```bash
cp .env.example .env
# Fill in DATABASE_URL, DISCORD_BOT_TOKEN, DISCORD_CLIENT_ID, FOUNDER_IDS, ROBLOX_* in .env
npm install
npx prisma generate
npx prisma migrate deploy
npm run commands:deploy
npm run dev
```

Or run the all-in-one preflight launcher:

```bash
npm run launch
```

## Verification Scripts

```bash
npx prisma validate
npx prisma generate
npm run typecheck
npm run typecheck:tests
npm run build
npm test
```

## Documentation

- [Command Reference (`/` + `?`)](docs/COMMANDS.md)
- [Staff & Zero-Trust Operations Manual](docs/STAFF_MANUAL.md)
- [Free 24/7 Hosting Guide (TR + EN — Render + Supabase)](docs/FREE_24_7_HOSTING.md)
- [Delivery & Test Report](docs/DELIVERY_AND_TEST_REPORT.md)

.
