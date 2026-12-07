# AACL Bot Command Reference (`/` + `?`)

Every command works with both **Slash (`/`)** and **Prefix (`?`)** through the same hybrid router and backend RBAC guards.

> **Security Rule (`sensitiveStaffOnly`):** All Moderator and Founder commands are blocked from running with `?` in public channels so private staff data never leaks. Use `/` (ephemeral reply) or run `?` inside a locked staff channel (`#staff-alerts`, `#staff-audit-log`, `#staff-security-alerts`, `#staff-mod-chat`).

---

## Player Commands

| Slash Command | Prefix / Aliases | Access | Description |
| :--- | :--- | :--- | :--- |
| `/ping` | `?ping` | Public | Bot responsiveness & gateway latency |
| `/help` | `?help` | Public | Simple grouped guide to all commands (`1v1`, `stats`, `help & reports`) |
| `/rules-info` | `?rules-info`, `?rules` | Public | Live 1v1 rules, neutrality & no-clan-jumping rules, Elo, recording & penalties |
| `/verify` | `?verify` | Public | Link Roblox account via OAuth 2.0 + OIDC + PKCE (`?verify` uses safe interactive button) |
| `/unlink` | `?unlink` | Public | Unlink verified Roblox account (starts relink cooldown, default 24h) |
| `/verification-status` | `?verification-status`, `?vstatus` | Public | Check verification state, Roblox link, underage flag, or cooldown |
| `/roblox [member]` | `?roblox [@user]` | Public | View verified Roblox `@username`, ID, account age & profile link |
| `/elo [member]` | `?elo`, `?rank` | Public | Elo, rank progress, peak Elo, W/L ratio, Elo earned today, K-factor, last 5 ledger rows |
| `/elo-history [member] [page]` | `?elo-history`, `?ehistory`, `?history` | Public | Paginated immutable `EloLedger` history |
| `/elo-preview <opponent>` | `?elo-preview`, `?epreview`, `?stakes` | Public | Pre-match 3-round Elo stakes & 24h same-opponent multiplier preview |
| `/ranks` | `?ranks` | Public | All 10 competitive ranks (`Starter` to `Elite`), Elo bands, roles & progress |
| `/streaks` | `?streaks`, `?streak` | Public | Active hot win streaks & all-time best streaks leaderboard |
| `/leaderboard [page]` | `?leaderboard`, `?lb`, `?top` | Public | Paginated Elo leaderboard with `[Previous]` / `[Next]` buttons |
| `/profile [member]` | `?profile`, `?p` | Public | Combined Roblox + competitive stats card |
| `/1vs1-create <ability>` | `?1vs1-create`, `?1v1`, `?play` | Verified | Post open 1v1 request with 10-digit Match ID, stats & `[Join Match]`/`[Leave Match]` |
| `/1vs1-join <match_id>` | `?1vs1-join`, `?join` | Verified | Join an open 1v1 by 10-digit Match ID (opens Private Match Thread) |
| `/1vs1-cancel [match_id]` | `?1vs1-cancel`, `?cancel` | Verified | Cancel your own open request before anyone joins |
| `/1vs1-results <match_id> <score> [winner] [video_url]` | `?1vs1-results`, `?results`, `?res`, `?score` | Verified | Post 3-round results (2-column Win/Lost or Draw embed + 30m confirm timer) |
| `/1vs1-confirm <match_id> [video_url]` | `?1vs1-confirm`, `?confirm` | Verified | Confirm opponent's submitted result and finalize Elo |
| `/1vs1-report <match_id> [reason]` | `?1vs1-report` | Verified | Freeze match as `DISPUTED`, pause 30m timer, and open dispute ticket |
| `/match-disconnect <match_id> <round> <video_url>` | `?match-disconnect`, `?dc` | Verified | Claim 1-round disconnect redo with Medal/YouTube proof (2nd dc = auto forfeit) |
| `/ticket-create <category> <description> [match_id] [member]` | `?ticket-create`, `?ticket`, `?report` | Public | Open a private mod ticket (includes `CLAN_JUMPING`; freezes linked match & pauses 30m timer) |
| `/ticket-proof <ticket_id> <video_url>` | `?ticket-proof` | Public | Attach a Medal.tv / YouTube clip to a ticket (duplicate-checked) |

---

## Moderator / Referee Commands (`MODERATOR+`, `sensitiveStaffOnly: true`)

| Slash Command | Prefix / Aliases | Description |
| :--- | :--- | :--- |
| `/match-resolve <match_id> <action> <reason> [score] [winner] [queue_ban_hours]` | `?match-resolve` | Resolve `DISPUTED` / `UNDER_REVIEW` match (`enforce_score`, `void`, `forfeit_a`, `forfeit_b`) |
| `/queue-ban <member> <duration_hours> <reason>` | `?queue-ban` | Queue ban a player (rate-limited per mod/hour, cannot target Founders/Mods/self) |
| `/queue-unban <member> <reason>` | `?queue-unban` | Revoke active queue bans for a player |
| `/jumping-penalty <member> <reason> [permanent]` | `?jumping-penalty` | Apply `CLAN_JUMPING` penalty (`-50` Elo + 7d ban, or permanent league ban) |
| `/pair-lock <player_a> <player_b> <days> <reason>` | `?pair-lock` | Block two players from matching each other for N days |
| `/pair-unlock <player_a> <player_b> <reason>` | `?pair-unlock` | Remove active pair lock between two players |
| `/alerts [status]` | `?alerts` | List integrity flags (`OPEN`, `REVIEWED`, `DISMISSED`, `ACTIONED`) |
| `/alert-resolve <alert_id> <status> <note>` | `?alert-resolve` | Mark an integrity flag reviewed/dismissed/actioned |
| `/ticket-claim <ticket_id>` | `?ticket-claim` | Claim an open ticket |
| `/ticket-close <ticket_id> <reason>` | `?ticket-close` | Close & archive a ticket with a summary reason |
| `/player-investigate <member>` | `?player-investigate`, `?investigate` | Private dossier: Roblox age, Elo, frequent opponents (24h/7d), bans, locks, flags, tickets |

---

## Founder-Only Commands (`FOUNDER`, `sensitiveStaffOnly: true`)

| Slash Command | Prefix | Description |
| :--- | :--- | :--- |
| `/staff-health` | `?staff-health` | Database, Discord gateway, scheduler, memory RSS & uptime diagnostics |
| `/staff-setup [dry_run] [setup_rank_roles]` | `?staff-setup` | Preview (`dry_run: true` default) or provision all AACL channels + locked staff channels + 10 rank roles |
| `/guild-config view \| set <key> <value>` | `?guild-config` | View or live-edit league settings without redeploying |
| `/rank-config list \| set \| sync-all` | `?rank-config` | Manage the 10 `EloRankDefinition` tiers and bulk-sync Discord rank roles |
| `/ability-config list \| add \| remove \| toggle` | `?ability-config` | Manage the active Mirror Ability pool for `/1vs1-create` autocomplete |
| `/elo-adjust <member> <delta> <reason>` | `?elo-adjust` | Manual compensating `EloLedger` adjustment + rank sync + `StaffAuditLog` |
| `/verification-override <action> <member> <reason>` | `?verification-override` | Approve underage Roblox account, force-unlink, or clear relink cooldown |
| `/season-rollover [dry_run] [season_name] [reason]` | `?season-rollover` | Preview (`dry_run: true` default) or apply soft-reset `1000 + 0.5*(old - 1000)` preserving `peakElo` & `SeasonSnapshot` |
| `/lockdown <on\|off> [reason]` | `?lockdown` | Instantly lock or unlock public channels during an active raid (audited in `StaffAuditLog`) |
