# AACL Staff & Zero-Trust Operations Manual

## 1. Zero-Trust Anti-Raid Model

- **Only the 2 Founders** hold native Discord `Administrator`, `Manage Roles`, `Manage Channels`, `Manage Webhooks`, or `Ban Members` permissions.
- **Moderators & Referees** hold a standard Discord role listed in `GuildConfig.moderatorRoleIds` with **zero destructive Discord permissions**.
- All league moderation happens exclusively through bot commands with:
  - **Hierarchy protection:** Moderators cannot sanction Founders, other Moderators, or themselves.
  - **Hourly penalty rate limits:** Moderators are capped at `modMaxPenaltiesPerHour` (default `5/hour`) penalty actions. If a mod account is compromised, blast radius is tightly contained.
  - **Mandatory reason & immutable audit trail:** Every authorized action AND every blocked unauthorized attempt is written to `StaffAuditLog` and forwarded to `#staff-audit-log`.
  - **Anti-Nuke Watchdog:** Monitors channel deletions, role deletions, unexpected webhook creations, and mass kicks/bans. Threshold breaches alert `#staff-security-alerts` and DM both Founders immediately.

---

## 2. Handling Match Disputes & Tickets

1. When a player clicks `[Report]` or runs `/ticket-create` with a 10-digit Match ID:
   - Any active 30-minute confirmation timer is **immediately paused/cancelled**.
   - The match freezes as `DISPUTED` with `0` Elo issued.
   - A private thread opens in `#tickets` visible only to the two players and Staff.
2. Claim the ticket using `[Claim Ticket]` or `/ticket-claim <ticket_id>`.
3. Have both players submit their clips via `[Submit Clip]` or `/ticket-proof <ticket_id> <url>`:
   - Only `medal.tv`, `youtube.com`, and `youtu.be` links are accepted.
   - The bot automatically rejects duplicate or reused clips (`DUPLICATE_VIDEO_PROOF`).
4. Verify in the clip:
   - Both Roblox `@usernames` match their verified AACL profiles (`/roblox @user`).
   - Both players used the exact required **Mirror Ability** for all 3 rounds.
   - Confirm round outcomes across all 3 rounds (`3-0`, `2.5-0.5`, `2-1`, or `1.5-1.5`).
5. Resolve with `/match-resolve`:
   - `enforce_score`: Applies the true 3-round score, updates Elo/ranks/streaks, and resolves linked tickets.
   - `void`: Cancels with `0` Elo change (e.g., Roblox server crash affecting both players).
   - `forfeit_a` / `forfeit_b`: Use for confirmed leavers, wrong ability abusers, or intentional fake-score reporters. Innocent player receives normal `3-0` gain; offender loses at least `-25` Elo (extra burned) + queue ban (default `2h`, or e.g. `24h` for fake reporting).
6. Close and archive the ticket with `[Close Ticket]` or `/ticket-close <ticket_id> <reason>`.

---

## 3. Reviewing Integrity Alerts (`#staff-alerts`)

| Alert Type | Meaning | Recommended Mod Action |
| :--- | :--- | :--- |
| `TOO_FAST_MATCH` | Submitted `< 90s` after match start (auto-frozen as `UNDER_REVIEW`) | Request both clips; use `/match-resolve` (`enforce_score`, `void`, or `forfeit`) |
| `CONSTANT_DAILY_PAIR_FARMING` | Same pair played `>=3` games/day for `>=3` consecutive days (or `>=4` days in 7d) in a populated rank (`>=8` active players within ±1 rank) | Bot auto-applies 7-day `PairLock`; inspect with `/player-investigate` if win-trading suspected |
| `LOW_POPULATION_POOL_EXEMPTION` | Same heavy pattern occurred in a small top-rank bracket (`<8` active players, e.g., Rank 9/10) | **No auto-lock applied** so top players aren't stranded; spot-check clips only if suspicious |
| `ONE_SIDED_BOOST_SUSPECT` | Player A beat Player B `>=5` times in a row while losing `>=65%` vs others | Check clips and `/player-investigate`; apply `/pair-lock` or `/queue-ban` if boosting confirmed |
| `DUPLICATE_VIDEO_PROOF` | Same clip submitted by both players or reused from a previous match | Investigate for fake proof; apply forfeit + longer `/queue-ban` |
| `UNDERAGE_ROBLOX_ACCOUNT` | Roblox account `< 30` days old attempted verification | Blocked from ranked automatically; only Founders can override via `/verification-override` |
| `ROBLOX_LINK_CONFLICT` | Discord user tried linking a Roblox ID already bound to another member | Investigate alt evasion; check both Discord IDs |
