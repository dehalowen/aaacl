# AACL / ACL Bot — Delivery & Test Report

## Phased Delivery Summary

| Phase | Scope | Key Modules |
| :--- | :--- | :--- |
| **Phase 1** | Project scaffold, normalized PostgreSQL 16 Prisma schema & SQL migration, Fastify v5 API (`/health` + rate limit), Discord client, unified `/` + `?` router, Zero-Trust RBAC, Anti-Nuke `AuditLog` watchdog, persistent `JobScheduler` | `prisma/schema.prisma`, `src/http/server.ts`, `src/bot/commands/router.ts`, `src/modules/security/*`, `src/modules/scheduler/*` |
| **Phase 2** | Roblox OAuth 2.0 + OIDC (`jose` RS256 JWKS) + PKCE (`S256`), atomic state consumption & replay defense (`409`), immediate token revocation, official Users API 30-day account age gate, strict 1:1 linking, `/verify` (`?verify` safe button), `/unlink`, `/roblox`, `/verification-override`, welcome embed | `src/modules/verification/*`, `src/http/routes/roblox-oauth.routes.ts`, `src/bot/commands/verification/*` |
| **Phase 3** | Pure multiplicative 3-round Elo calculator (`K=40/32`, `M=0.5+d/6`, guaranteed `+1` win, `1.5-1.5` draw, `>300` gap allowed, 24h decay, burned forfeit penalty), transactional `EloLedger`, `Elo Earned Today`, 10-rank auto promote/demote + safe role sync, `#streaks` milestones & streak breaker, 8 dual commands | `src/modules/elo/*`, `src/modules/streaks/*`, `src/bot/commands/elo/*` |
| **Phase 4** | 10-digit numeric Match IDs, `/1vs1-create` (`?1v1`) ability autocomplete & exact request embed, atomic `[Join Match]` / `[Leave Match]`, Private Match Threads with Elo preview & mutual cancel, `/1vs1-results` (`?results`) 2-column desktop/mobile embed, restart-safe 30m confirm timeout (`-25` burned + 2h ban), `/match-disconnect` single-round redo rule | `src/modules/matches/*`, `src/bot/commands/matches/*` |
| **Phase 5** | Speed anomaly (`<90s` freeze), repeated daily pair-farming + rank-aware 7-day `PairLock` (small Rank 9/10 pool exemption), one-sided win-trading detector, canonical YouTube/Medal.tv duplicate-proof rejection, private `#tickets` system + modal proof upload, Zero-Trust bot-only Mod tools & `/player-investigate` dossier | `src/modules/integrity/*`, `src/modules/tickets/*`, `src/modules/moderation/*`, `src/bot/commands/moderation/*` |
| **Phase 6** | Founder `/staff-setup` (default `dry_run: true`), `/guild-config`, `/rank-config`, `/ability-config`, `/season-rollover` soft-reset (`1000 + 0.5*(old-1000)` preserving `peakElo`), live `/rules-info` (`?help`), cross-module E2E, crash-restart recovery, 100% parity & security audit, `render.yaml`, PM2 & TR/EN docs | `src/modules/admin/*`, `src/bot/commands/admin/*`, `render.yaml`, `ecosystem.config.cjs`, `scripts/launch.ts`, `docs/*` |

## Security & Integrity Controls Verified

- **Zero-Trust RBAC:** Bot-only Founder/Moderator checks; Moderators cannot sanction Founders, equal/higher staff, or themselves; hourly per-mod penalty limit enforced; all actions + blocked attempts logged to `StaffAuditLog`.
- **Anti-Leak Prefix Guard:** `sensitiveStaffOnly: true` verified across 100% of Moderator and Founder commands via automated parity audit — blocks `?` execution in public channels and forces `ephemeral: true` on `/`.
- **OAuth Replay & Alt Protection:** PKCE verifier wiped atomically before token exchange; RS256 JWKS + `nonce` verified; tokens revoked immediately; `<30d` Roblox accounts blocked + flagged; duplicate Roblox IDs rejected `409`.
- **Mathematical Invariants:** Exhaustive matrix test across ratings `0..3000` verifying positive wins, strict monotonic score ordering, exact zero-sum when `K_A === K_B`, floor `0`, and burned forfeit penalties.
- **Restart Safety:** Stale `RUNNING` `MATCH_CONFIRM_TIMEOUT` jobs recovered and executed strictly once with idempotent `EloLedger` keys.

## Test Suites

- `tests/phase1/`: `http-server.test.ts`, `rbac.test.ts`, `anti-nuke.test.ts`, `job-scheduler.test.ts`, `hybrid-router.test.ts`
- `tests/phase2/`: `roblox-oauth-security.test.ts`, `account-age-and-linking.test.ts`, `verification-commands.test.ts`
- `tests/phase3/`: `elo-calculator.test.ts`, `elo-and-streaks.test.ts`
- `tests/phase4/`: `matchmaking-and-results.test.ts`
- `tests/phase5/`: `integrity-detector.test.ts`, `tickets-and-mod-tools.test.ts`
- `tests/phase6/`: `full-ecosystem.e2e.test.ts`, `restart-recovery.test.ts`, `parity-and-security-audit.test.ts`
