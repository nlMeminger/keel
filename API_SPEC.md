# API Spec v1

Scope: endpoint design only, no implementation. Builds on [SPEC.md](SPEC.md) — FastAPI backend, React SPA consumer, JWT bearer auth.

## Conventions

- **Base path:** `/api/v1`
- **Auth:** `Authorization: Bearer <token>` on every endpoint except `/auth/register`, `/auth/login`, `/auth/refresh`, and `/webhooks/plaid`. The bearer token is either a user's JWT access token (SPA/mobile) or an admin-issued API token (external integrations, see §18) — either way it resolves server-side to an acting `user_id` (+ `scopes`, for API tokens). No endpoint ever accepts a `user_id` from the request body or query string.
- **Response envelope:**
  - Single resource: `{ "data": { ... } }`
  - Collection: `{ "data": [ ... ], "pagination": { "page", "page_size", "total_count", "total_pages" } }`
  - Error: `{ "error": { "code": "string", "message": "string" } }` with an appropriate 4xx/5xx status — never a raw stack trace or `str(e)` to the client.
- **Pagination:** `page` (default 1), `page_size` (default 25, max 200) query params on every list endpoint — no unbounded collections. Rows that tie on a list's own order are ordered by `id`, so paging through a list returns each row exactly once. The frontend loads every page of lists that stay short (`fetchAllPages`) and shows page buttons on those that keep growing: transactions, notifications, admin users and the audit log.
- **Reads are GET, writes are POST/PATCH/DELETE.**
- **IDs:** UUIDs in the path, never in the request body, for identifying which record a request addresses.

---

## 1. Auth
| Method | Path | Description |
|---|---|---|
| POST | `/auth/register` | Create account (email, password, name, optional `username`). 409 `username_taken` on a duplicate username |
| POST | `/auth/login` | `{ identifier, password }`, where `identifier` is an email or a username. Creates a new `Session` row (new `family_id`), sets refresh cookie, returns access token |
| POST | `/auth/refresh` | Validates the refresh cookie against an active `Session` row, **rotates** it (revoke old row, issue new row in the same `family_id`), returns a new access token + refresh cookie |
| POST | `/auth/logout` | Revokes the current session only |
| GET | `/auth/sessions` | List the current user's own active sessions (`created_at`, `last_used_at`, `user_agent`, which one is "this session") |
| DELETE | `/auth/sessions/{session_id}` | Revoke one of your own sessions (e.g. a lost phone) |
| DELETE | `/auth/sessions` | Revoke every session except the current one ("log out everywhere else") |
| GET | `/auth/me` | Current user profile, including `username` (`null` if not set) |
| PATCH | `/auth/me` | Update own profile/settings (timezone, name, username); always acts on the token's identity. 409 `username_taken` on a duplicate username |
| POST | `/auth/change-password` | Self-service password change: `{ current_password, new_password }`. Requires the current password (not just a valid access token) and clears `must_change_password`. Revokes every other session, same as an admin-initiated reset |

**Usernames:** optional, so email is always required and always works for login. 3 to 30 characters: letters, numbers, `.`, `_`, `-`, starting with a letter or number. They are stored in lowercase, which makes them case-insensitive, and are unique across all users. A username can be changed at any time but not removed: as with the other profile fields, `null` or leaving it out means "no change".

**Login identifiers:** surrounding spaces are trimmed. An `identifier` containing `@` is looked up as an email, anything else as a username, and the two can't collide because usernames can't contain `@`. An unknown or malformed identifier and a wrong password all return the same 401. Failed and successful attempts count toward one limit per IP and user, whichever identifier was used; an identifier that matches nobody is counted under its own lowercased text.

**Refresh-token theft detection:** if a *revoked* session's token is presented again more than 10 seconds after it was rotated (a replayed/stolen token), or at any time after a logout or revocation, the entire `family_id` is revoked immediately, not just that one row, forcing a real re-login. Access tokens are short-lived (~15 min, stateless JWT); refresh tokens are opaque values with only their hash stored (same pattern as passwords and API tokens below), sliding ~30-day expiry capped at 90 days absolute.

**Simultaneous refreshes:** tabs share one refresh cookie, so two can send the same token at the same moment. Within 10 seconds of a token's rotation, presenting it again returns a new access token and the *same* replacement refresh token the first request got, without rotating again or counting toward the refresh limit. A stolen token used in that window therefore joins the legitimate chain rather than starting its own, and is still caught at the next reuse outside the window. To make this possible without storing raw tokens, a replacement token is an HMAC of the token it replaces, keyed with the JWT signing key; only the first token of a family is random.

This `Session` table is also what the admin `revoke-sessions` endpoint (§18) and an admin-initiated password reset revoke.

## 2. Plaid Link
| Method | Path | Description |
|---|---|---|
| POST | `/plaid/link-token` | Create a Link token for adding a new bank |
| POST | `/plaid/link-token/update` | Create a Link token in update mode for a reauth-needed bank |
| POST | `/plaid/exchange-token` | Exchange `public_token` for access token, create the bank connection |

Update-mode (`/plaid/link-token/update`) additionally requires a Plaid-side `user_id`, obtained via the idempotent `/user/create` (same `client_user_id` always returns the same `user_id`, so this is never a duplicate-creation risk) — Plaid began enforcing this on every update-mode request regardless of product usage, not just consumer-report-style products. `exchange-token` also triggers the initial accounts/holdings pull synchronously (see §3/§4) rather than waiting for the first sync job. Once the bank is saved it succeeds even if that pull fails, since an error would invite linking the same bank twice. It then starts the bank's first full sync (§16), which imports transactions and retries whatever the pull missed, and returns the bank plus `sync_job_id` to poll. That is `null` while the bank has `needs_account_match` (answering starts the sync instead, §3), or if the job could not be started.

## 3. Banks (linked connections, Plaid or manual)
| Method | Path | Description |
|---|---|---|
| GET | `/banks` | List every bank for the current user, Plaid-linked and manual together: `is_plaid_linked`, institution (`institution_id`/`institution_name`, Plaid-linked only) or `name` (manual only), `health`, `last_synced_at`, `account_count`, and `needs_account_match` (its transactions wait until the user answers `/account-matches` below) |
| GET | `/banks/{bank_id}` | Same shape as one row above — its accounts themselves come from `GET /accounts?bank_id=`, not nested here |
| POST | `/banks` | Create a manual (non-Plaid) bank — `{ name }`. Linking a real bank still goes through Plaid Link + `POST /plaid/exchange-token` (§2), not this route |
| POST | `/banks/{bank_id}/health-check` | Ask Plaid for the bank's status and update `health`. Called after the user logs in again through an update-mode Link token (§2), so a repaired bank shows as healthy without a webhook. There is no token to exchange, since the connection stays the same. Returns the bank. `400` (`not_plaid_linked`) for a manual bank |
| GET | `/banks/{bank_id}/account-matches` | After relinking: the bank's Plaid `accounts`, and the user's `previous_accounts` from unlinked banks (with `inactive_since` and `transaction_count`) that one of the same `account_type` can continue |
| POST | `/banks/{bank_id}/account-matches` | `{ matches: [{ account_id, previous_account_id }] }`, `previous_account_id: null` meaning it's a new account. Merges each pair into the previous account ([SPEC.md §5](SPEC.md#5-data-model-notes)), all or nothing, and can't be undone. Returns the bank. Transactions come with the next sync, which the frontend starts. `404` for an account that isn't the user's or isn't in the right state, `422` for one used twice or of another type |
| DELETE | `/banks/{bank_id}` | Unlink a bank. Plaid-linked: calls Plaid's `item/remove`, then soft-deletes the `Plaid_item` (`removed_at` set, row retained rather than dropped, so a later ghost-item check has something to verify against, see §17/§18). If Plaid no longer has the item (`ITEM_NOT_FOUND`), that counts as removed; any other Plaid error leaves the bank linked. Manual: nothing to clean up on Plaid's side, so this is just the `Bank` row. Either way its accounts are deactivated and lose their `bank_id` |
| POST | `/banks/{bank_id}/sync` | Force an immediate sync for this bank — returns `202` + job id (see §16). `400` (`not_plaid_linked`) for a manual bank — there's nothing for Plaid to sync |

**Frontend**: `/banks` sits in the Accounts group of the nav, next to Accounts and Assets. It lists every bank the user has, Plaid-linked and manual together: institution/bank name, a `health` badge (`healthy`/`needs_reauth`/`needs_relink`/`error`, Plaid-linked only — see [SPEC.md §5](SPEC.md#5-data-model-notes)) or a "Manual" badge, `last_synced_at`, and its number of accounts, plus a trailing "No bank" card for any account with no `bank_id` at all. Every bank starts closed; tapping its name opens it in place, several can be open at once, and which are open is kept for the browser tab's session. An open bank lists its accounts (from one `GET /accounts?active=true`, every page of it) as compact links with type and balance only — editing, deactivating and holdings stay on `/accounts` and `/banks/{bank_id}`. Health, sync errors and the per-bank actions stay visible while a bank is closed. Two ways to add a bank: "Link a bank" (Plaid Link, unchanged) or "Add bank manually" (`POST /banks` above). Per-bank actions are gated on `is_plaid_linked`: "Sync now" (→ the `POST .../sync` route, polled via the existing job contract, [§16](#16-sync--background-jobs) — not a new polling mechanism) only shows for a Plaid-linked bank. "Reconnect" shows for one whose `health` is `needs_reauth`, here and on its own page: it opens Plaid Link in update mode (§2), then checks the health and syncs. One whose `health` is `needs_relink` says instead to unlink it and link it again, here, on its own page and on its accounts' pages. A bank with `needs_account_match` shows a notice that opens the matching dialog, which also opens by itself right after linking. Without that question, the page follows the import that linking started the same way as "Sync now"; any other bank with an account that could continue a previous one offers the same dialog as a button on its own page. "Unlink" shows for both. An open bank ends with a "Bank details" link to `/banks/{bank_id}`, its own page. Clicking an account forwards to `/accounts/{account_id}`. Each account's create flow also requires picking or creating a bank (not enforced at the API layer — see [SPEC.md §5](SPEC.md#5-data-model-notes) for why).

## 4. Accounts
| Method | Path | Description |
|---|---|---|
| GET | `/accounts` | List accounts (filter: `type`, `bank_id`, `active`) |
| GET | `/accounts/{account_id}` | Account detail |
| POST | `/accounts` | Create a manual (non-Plaid) account. Writes its first `Metrics` row (`type=account_balance`), dated today. Optional `bank_id` to group it under an existing bank (manual or Plaid-linked, must belong to the caller) — optional at the API layer since plenty of callers (bulk import, test fixtures) have nothing to do with bank bookkeeping, but the account-creation UI always requires picking or creating one (see [SPEC.md §5](SPEC.md#5-data-model-notes)) |
| PATCH | `/accounts/{account_id}` | Update account (name, balance, type-specific fields). `detail`, when sent, replaces the stored one and is checked against the account type, as the stored one is when `account_type` changes; a mismatch is `422` (`invalid_account_detail`). Any other update leaves `detail` exactly as it is, even if it is incomplete or has fields the app doesn't know. A `balance` change writes a `Metrics` row (`type=account_balance`). 403 (`plaid_linked_account`) on a `balance` change if the account is Plaid-linked — it is sync-populated, not user-editable |
| DELETE | `/accounts/{account_id}` | Delete/deactivate an account |
| POST | `/accounts/{account_id}/reactivate` | Turn a deactivated account back on. Returns the account, unchanged if it is already active. A linked account gets its current balance and holdings with the bank's next sync. `409` (`bank_unlinked`) for a Plaid-linked account whose bank was unlinked: that one comes back by relinking the bank and matching it (§3) |

Type-specific detail (loan terms, mortgage schedule, student loan servicer, investment holdings) is returned as a nested object on the account detail response rather than requiring the client to know which concrete account type to query — see [SPEC.md §5](SPEC.md#5-data-model-notes).

**Holdings** (investment accounts only)
| Method | Path | Description |
|---|---|---|
| GET | `/accounts/{account_id}/holdings` | List holdings for one investment account (Plaid-sourced and manually-entered alike) |
| POST | `/accounts/{account_id}/holdings` | Add a manual holding (`symbol`, `name`, `quantity`, `cost_basis`). 403 if the account is Plaid-linked — those are sync-populated, not user-editable |
| PATCH | `/accounts/{account_id}/holdings/{holding_id}` | Update a manual holding. 403 on a Plaid-sourced holding |
| DELETE | `/accounts/{account_id}/holdings/{holding_id}` | Remove a manual holding. 403 on a Plaid-sourced holding |

## 5. Transactions
| Method | Path | Description |
|---|---|---|
| GET | `/transactions` | List/filter/search (query params: `account_id`, `category_id`, `merchant` (free-text substring match against the linked merchant's name — not a `merchant_id` exact match), `description`, `amount_min/max`, `date_from/to`, `pending`, `transfer_status` (`none`\|`suggested`\|`confirmed`\|`rejected`), `sort`) |
| GET | `/transactions/{transaction_id}` | Transaction detail |
| POST | `/transactions` | Manually add a transaction to a manual account. 403 (`plaid_linked_account`) if the account is Plaid-linked, even after its bank was unlinked: those transactions come only from the bank |
| POST | `/transactions/bulk/preview` | Parse an import file, return detected rows + likely duplicates/conflicts. Commits nothing |
| POST | `/transactions/bulk` | Commit a bulk import (e.g. CSV) — same payload shape as the preview response, no server-side preview state to track or expire. Must refuse Plaid-linked accounts like `POST /transactions` does. Returns `202` + job id (see §16) instead of blocking — import size isn't bounded |
| PATCH | `/transactions/{transaction_id}` | Update category, notes, or merchant; also where a `suggested` transfer pairing is resolved — `{ "transfer_status": "confirmed" }` or `{ "transfer_status": "rejected" }`. `rejected` also undoes a `confirmed` transfer. `409` if there is nothing to confirm (`no_transfer_suggestion`) or to reject (`no_transfer`). Works the same on Plaid-linked accounts |
| DELETE | `/transactions/{transaction_id}` | Delete a transaction from a manual account. 403 (`plaid_linked_account`) under the same rule as `POST` |

**Not yet implemented as of Phase 4**: `/transactions/bulk/preview` and `/transactions/bulk` — deferred because the import file payload shape (column mapping, header detection) was never pinned down, and Phase 4's roadmap success criteria for Transactions didn't require them. "Split" transactions (mentioned in earlier drafts of the PATCH row) are also not implemented — no `Split`/line-item entity exists anywhere in this doc, so it's being treated as dropped rather than deferred; revisit explicitly if splitting is still wanted. Revisit both before Phase 5's `CategoryRule.apply` or Phase 7's Plaid sync assume bulk-import plumbing already exists.

**Transfer-pair detection**: runs automatically (any account creation/sync, manual or Plaid) looking for a same-owner, different-account, opposite-sign amount within ±1-2 business days. A match sets `paired_transaction_id` on both sides and `transfer_status=suggested` — it does **not** by itself exclude them from reports or budgets. Only once the user confirms via the `PATCH` above does `is_transfer` flip to `true` on both sides, both get assigned the seeded system "Transfer" category, and they drop out of `/reports/cash-flow`, `/reports/spending-by-category`, and budget spend-so-far. Rejecting a suggested pair clears `paired_transaction_id` on both sides and sets `transfer_status=rejected` so the same two transactions aren't re-suggested. Rejecting a *confirmed* pair undoes it the same way, and also sets `is_transfer` back to `false` and clears the "Transfer" category on both sides, so they count in reports and budgets again, uncategorized. Execution: inline on `POST /transactions` (a single bounded, indexed query against the user's other accounts); for `POST /transactions/bulk` and Plaid sync it runs as a step inside that same job rather than a separate job type — see [§16](#16-sync--background-jobs).

## 6. Categories
| Method | Path | Description |
|---|---|---|
| GET | `/categories` | List categories visible to the user: system (seeded) + their own custom ones. Query param `scope=system\|custom\|all` (default `all`) |
| POST | `/categories` | Create a custom category (`primary_category`, optional `detailed_category`, optional `icon`/`color`) |
| PATCH | `/categories/{category_id}` | Update a custom category. 403 if the target is a system category |
| DELETE | `/categories/{category_id}` | Delete a custom category. 409 if transactions/rules/budgets still reference it unless `reassign_to=<category_id>` is supplied. As of Phase 4 the reference check covers `Transaction` and `Budget` — extend it for `CategoryRule` once Phase 5.1 adds that table |

Category seeding happens via a migration/CLI command, not a public endpoint. `owner_id` is nullable on `Category` — `null` = system/seeded (read-only via the API), set = user's custom category. Rules, budgets, and transactions reference categories by id either way, so nothing downstream needs to know which kind it is except the edit/delete permission check above. One seeded system category, "Transfer," is applied automatically when a transfer pairing is confirmed (see §5), and can also be assigned directly or by a category rule. Either way, a transaction in it is excluded from reports and budgets.

## 7. Category Rules
| Method | Path | Description |
|---|---|---|
| GET | `/category-rules` | List user's auto-categorization rules |
| POST | `/category-rules` | Create a rule: `{ merchant_contains?, amount_min?, amount_max?, account_id?, category_id, priority, active }` — all provided conditions are AND-ed; `category_id` is what gets assigned on a match |
| PATCH | `/category-rules/{rule_id}` | Update a rule |
| DELETE | `/category-rules/{rule_id}` | Delete a rule |
| POST | `/category-rules/test` | Dry-run against the user's existing uncategorized transactions: `{ merchant_contains?, amount_min?, amount_max?, account_id? }` (the same matching conditions a saved rule has, without `category_id`/`priority`/`active`). Returns matches, writes nothing |
| POST | `/category-rules/apply` | Apply all active rules to existing uncategorized transactions, ascending `priority` order (lower value wins first). Returns `202` + job id (see §16) rather than blocking — can touch a large transaction set |

## 8. Merchants
| Method | Path | Description |
|---|---|---|
| GET | `/merchants` | List merchants |
| POST | `/merchants` | Create merchant: `{ name, aliases: string[] }` — a pure grouping/display construct; merchant-based auto-categorization goes through Category Rules (§7), not a default-category field here |
| PATCH | `/merchants/{merchant_id}` | Update merchant |
| DELETE | `/merchants/{merchant_id}` | Delete merchant |

## 9. Budgets
| Method | Path | Description |
|---|---|---|
| GET | `/budgets` | List budgets with current period spend-vs-limit, computed live from transactions (never stored) and never counting a transfer (`is_transfer=true`, or in the system "Transfer" category). "Current period" = the calendar month containing today, clipped so it never starts before the budget's own `start_date` |
| POST | `/budgets` | Create a budget: `{ category_id?, amount_limit, start_date }` — `category_id` omitted means an overall budget across all non-transfer spending. `period` is `monthly` only for v1, no custom/rolling windows, no rollover of unspent amounts between periods |
| PATCH | `/budgets/{budget_id}` | Update a budget |
| DELETE | `/budgets/{budget_id}` | Delete a budget |

Crossing a usage threshold (e.g. 90%/100% of `amount_limit`) creates a `Notification` (§13) — checked inline, as part of whichever transaction write (create/update/bulk/sync) changed that budget's spend-so-far, not a scheduled job.

## 10. Savings Goals
| Method | Path | Description |
|---|---|---|
| GET | `/goals` | List savings goals with progress (sum of `GoalContribution` rows, not a stored running total) |
| POST | `/goals` | Create a goal: `{ name, target_amount, target_date? }`. Manual contributions only for v1 — no mode tying progress to a linked account's live balance |
| PATCH | `/goals/{goal_id}` | Update a goal |
| DELETE | `/goals/{goal_id}` | Delete a goal |
| POST | `/goals/{goal_id}/contributions` | Add a contribution: `{ amount, date, note? }`. Returns the updated parent goal (fresh `progress_amount`), not the raw contribution — the caller never needs a second fetch to see new progress |

Crossing a progress milestone (e.g. 50%/100% of `target_amount`) on this route creates a `Notification` (§13) — checked inline, not a scheduled job.

## 11. Recurring Transactions / Bills
| Method | Path | Description |
|---|---|---|
| GET | `/recurring-transactions` | List detected/manual recurring transactions (bills + subscriptions) |
| POST | `/recurring-transactions` | Create one by hand: `{ name, amount_expected, frequency, account_id?, category_id?, merchant_id?, next_due_date?, is_bill? }` |
| PATCH | `/recurring-transactions/{id}` | Update (e.g. mark as a bill, adjust expected amount) |
| POST | `/recurring-transactions/{id}/payments` | Record a payment against it: `{ amount, date }`. Returns the updated parent (fresh `last_paid_date`), not the raw payment |
| DELETE | `/recurring-transactions/{id}` | Remove/ignore |

Manual create/edit/payment-tracking ships in v1. Scheduled auto-detection (`process_recurring_bills`, matching occurrences by merchant/amount/date pattern) is **deferred post-v1** — see [ROADMAP.md](ROADMAP.md) Deferred section; the matching heuristic needs its own design pass before it's built, so it's not in §16's active scheduled-job list below.

## 12. Assets
| Method | Path | Description |
|---|---|---|
| GET | `/assets` | List non-Plaid-linked net worth items (property, vehicles, etc.) |
| POST | `/assets` | Create an asset: `{ name, asset_type, current_value }`. Writes its first `Metrics` row (`type=asset_value`), dated today. `asset_type` is a free-form string, same style as `Metrics.type` |
| PATCH | `/assets/{asset_id}` | Update an asset. A `current_value` change writes a `Metrics` row (`type=asset_value`, `asset_id=...`) automatically, the same way a manual account's balance change does — without this, `/reports/net-worth-history` would never include assets |
| DELETE | `/assets/{asset_id}` | Delete an asset |

## 13. Notifications
| Method | Path | Description |
|---|---|---|
| GET | `/notifications` | List notifications (filter: `unread_only`). Each has `type` (free-form string), `title`, `body`, `related_type`/`related_id` (nullable — points back at whatever triggered it, e.g. a `Bank`), `read_at` (nullable timestamp) |
| PATCH | `/notifications/{id}` | `{ read: bool }` — sets or clears `read_at` |
| DELETE | `/notifications/{id}` | Dismiss |

No `POST` — notifications are only ever created server-side. v1 triggers: a budget crossing a usage threshold (§9), a savings goal crossing a progress milestone (§10), and a bank needing reauth (from Plaid webhook/sync handling, §17). Amounts in a `body` are written as display text (`$1,234.50`), since it is shown as is; every other amount in the API is a plain decimal string. Recurring-bill reminders are deferred post-v1 along with auto-detection (§11, [ROADMAP.md](ROADMAP.md) Deferred section). Threshold/milestone notifications use a dedicated `type` per threshold (e.g. `budget_threshold_90`, `goal_milestone_50`) so the write path that creates them can check for a prior notification of that same type against the same `related_id` before creating a duplicate — a budget's dedup window is scoped to its current period (so next month's crossing still notifies), a goal's is unscoped (it has no period, so each milestone notifies at most once ever). `bank_needs_reauth` is created only when a bank's `health` changes to `needs_reauth`, so a bank that keeps failing notifies once, not on every sync. `bank_needs_relink` does the same for `needs_relink`.

## 14. Metrics (manual history entries)
Needed because the app must run fully without any Plaid connection — manual accounts and transactions already cover that, but there's no way to log a point-in-time value that isn't an account balance (e.g. credit score), or to backfill history for a manual account at all.

| Method | Path | Description |
|---|---|---|
| GET | `/metrics` | List manual history entries (query: `type`, `account_id`, `asset_id`, `date_from/to`) — powers trend charts |
| POST | `/metrics` | Add an entry: `{ type, value, date, note, account_id?, asset_id? }`. `account_id`/`asset_id` are mutually exclusive — at most one is set. `type` is a free-form key + plain numeric value — no units/display-name/chart-type registry for v1, kept simple over rich on purpose |
| POST | `/metrics/bulk` | Bulk-add entries (e.g. backfill a year of past credit-score checks at once) |
| PATCH | `/metrics/{id}` | Correct a past entry |
| DELETE | `/metrics/{id}` | Remove an entry |

`type=account_balance`/`type=asset_value` entries are usually written implicitly, not posted directly: creating an account or asset writes its first one, dated that day, `PATCH /accounts/{account_id}` on a manual account and `PATCH /assets/{asset_id}` both write one automatically on every value change, and every balance sync of a Plaid-linked account (linking, "Sync now", or the scheduled job, §16) writes one when the balance changes, or when the account has no entry yet. When one account or asset has several entries on the same date, the most recently created one counts as that day's value. Either way, every account *and* every asset ends up with a real value history in the same table — which is what makes `/reports/net-worth-history` below possible without Plaid, and inclusive of assets.

## 15. Dashboard & Reports
| Method | Path | Description |
|---|---|---|
| GET | `/dashboard/summary` | Net worth (+ delta vs. last period), this-month inflow/outflow, recent transactions (capped, e.g. 10), budget status, latest credit score + trend — all at a glance. Must return something sensible with zero Plaid connections (manual-only data). "Delta vs. last period" compares against net worth at the end of last calendar month (via `/reports/net-worth-history` logic). An account from back then that was deactivated or unlinked since counts on both sides, at its last balance, so unlinking a bank doesn't show as a loss; an account/asset added since then counts as 0 for that prior point, because its history starts the day it was added |
| GET | `/accounts/{account_id}/balance-history` | Convenience read over `/metrics?type=account_balance&account_id=...` for charting one account. Optional `date_from`/`date_to`, unbounded if omitted |
| GET | `/reports/net-worth-history` | Net worth over time, reconstructed from every account's *and* every asset's value-history entries (manual or Plaid-sourced — same `Metrics` table either way). `granularity=day\|week\|month` (default `day`) rolls up server-side to the last value per period. An account stops counting from the day it is deactivated or unlinked. Optional `date_from`/`date_to`; `date_to` defaults to today, `date_from` defaults to the earliest relevant `Metrics` entry the user has, and an earlier one is moved up to it, so the time before any history isn't shown as a net worth of 0. Empty when there is no entry yet |
| GET | `/reports/cash-flow` | Inflow/outflow over time, by period (`granularity` as above, default `day`). Excludes transfers (`is_transfer=true`, or in the system "Transfer" category). Optional `date_from`/`date_to`; both default to the current calendar month. A `date_from` before the user's first transaction is moved up to it. Empty when the user has no transactions |
| GET | `/reports/spending-by-category` | Category breakdown over any date range. Excludes transfers (`is_transfer=true`, or in the system "Transfer" category). Optional `date_from`/`date_to`; both default to the current calendar month |
| GET | `/reports/credit-health` | Credit utilization (computed from credit accounts) **and** credit-score history (from `/metrics?type=credit_score`) together, since they're normally read as one picture. Same `granularity`/`date_from`/`date_to` defaults as net-worth-history. A card with no credit limit, or a limit of 0, is listed with `credit_limit` and `utilization` both `null`, and is left out of `overall_utilization`. `overall_utilization` is `null` (not `0`) when the user has no credit_card account with a limit, so the frontend can tell "no data" apart from "no usage" |
| GET | `/reports/investments` | Per-holding performance (quantity, cost basis, current value, gain/loss — cost basis is `null` when unknown, and gain/loss is `null` whenever cost basis or current value is), aggregated across Plaid-sourced and manually-entered holdings of active accounts alike — see `Holding` in §4 |

## 16. Sync & Background Jobs
| Method | Path | Description |
|---|---|---|
| POST | `/sync/transactions` | Force-trigger transaction sync for all Plaid-linked banks (or one, via `{bank_id}` body; `400` `not_plaid_linked` for a manual one), returns job id |
| POST | `/sync/balances` | Force-trigger balance/holdings refresh, same scope and errors as `/sync/transactions`, returns job id |
| GET | `/sync/jobs/{job_id}` | Poll job status (`pending`/`running`/`succeeded`/`failed`, progress, error message) — this is what the frontend polls for live sync feedback ([SPEC.md §3](SPEC.md#3-architecture)) |

`POST /banks/{bank_id}/sync` (§3) is the one-button "sync this bank now" action — it runs *both* a balance/holdings refresh and a transaction sync for that bank, still under the `transaction_sync` job type (there's no separate "full sync" entry in the type list below), rather than making the UI fire two jobs for one button. If Plaid refuses only the holdings request, balances and transactions are still saved and the stored holdings kept; the job then ends as `failed` with an error saying the holdings could not be updated, and the bank's `health` follows from the error as usual.

Plaid starts collecting a bank's history only when it is linked. So a bank's first full sync (no stored cursor yet) repeats the transaction part while Plaid's `transactions_update_status` is `NOT_READY` or `INITIAL_UPDATE_COMPLETE`, for about two minutes at most, saving each time. Anything still missing comes with a later sync. Of two overlapping transaction syncs of one bank, only the first to finish saves.

Scheduled sync (Celery beat calling these same code paths automatically) runs `sync_transactions` and `update_balances` on a schedule — every bank in the system, not one user's, skipping (not erroring on) any bank whose owner has Plaid access disabled so one admin-disabled user never blocks the run for everyone else. Any sync over several banks carries on past one that fails (Plaid error, or its owner's call limit reached): the job still succeeds and its stored `result` lists `failed_banks` as `{bank_id, code}`, and a Plaid error also shows in that bank's `health`. A sync of a single bank fails its job instead. Default intervals: balances hourly (cheap — one `/accounts/get` call per bank), transactions every 6 hours (heavier, and already backstopped by the `SYNC_UPDATES_AVAILABLE` webhook, §17/§8, for the common real-time case). These endpoints expose a manual trigger over the same logic. A third scheduled job, `reconcile_removed_plaid_items`, periodically re-verifies that every soft-deleted `Plaid_item` (`removed_at` set) is actually gone on Plaid's side — see §18. `process_recurring_bills` is **deferred post-v1** (see §11, [ROADMAP.md](ROADMAP.md) Deferred section) and isn't part of the active schedule.

**Job polling contract:** `{ "id", "type": "transaction_sync|balance_sync|bulk_import|category_rule_apply|plaid_item_reconciliation", "status", "progress": { "current", "total" }, "started_at", "finished_at", "error" }`. Frontend polls every 2s while `pending`/`running`, backs off to every 10s past 30s elapsed, and stops once the status is terminal or the status request itself fails (shown as an error) — no open-ended polling loop. `recurring_detection` isn't in the active type list — it's added back when that job ships (see §11). Transfer-pair detection (§5) and budget/goal threshold notifications (§9/§10) are not job types either — both run inline at their respective write paths (or, for transfer-pairing, as a step inside `bulk_import`/`transaction_sync`), never as a standalone pollable job.

This same job/polling contract backs any write whose latency isn't bounded, not just scheduled syncs — `/transactions/bulk` (§5) and `/category-rules/apply` (§7) go through it too, for the same reason: a request that could run long shouldn't block.

## 17. Webhooks (inbound)
| Method | Path | Description |
|---|---|---|
| POST | `/webhooks/plaid` | Inbound Plaid webhook (transactions updated, item error, etc.). Verifies the `Plaid-Verification` header JWT before processing anything; not user-authenticated, verified by signature instead |

**Verification (7.8):** the JWT's header names an `alg` (must be `ES256`, rejected otherwise) and a `kid`; the matching public key comes from `/webhook_verification_key/get`, cached in-process by `kid` so a steady stream of webhooks doesn't re-fetch it every time (only a new `kid` — i.e. key rotation — triggers a re-fetch). After the signature itself verifies, two more checks run against the JWT's payload: `request_body_sha256` must match a SHA-256 of the exact raw request body bytes received (constant-time compared), and `iat` must be within 5 minutes of now (replay protection; a small forward-skew allowance covers minor clock drift). Any failure — missing header, wrong alg, bad signature, hash mismatch, stale `iat` — is a 401 before `handle_webhook` (the actual side-effect dispatch) ever runs. A `TRANSACTIONS`/`SYNC_UPDATES_AVAILABLE` webhook enqueues the same `transaction_sync` job `POST /banks/{bank_id}/sync` (§3) does; an `ITEM`/`ERROR` webhook flips `Bank.health` to `needs_reauth` (if the error is `ITEM_LOGIN_REQUIRED`) or `error` (anything else); `PENDING_EXPIRATION`/`PENDING_DISCONNECT` also sets `needs_reauth`; `LOGIN_REPAIRED` restores `healthy`.

**Ghost-item check:** after verification, the webhook's `item_id` is looked up against `Plaid_item`. If it matches a row with `removed_at` already set, Plaid is still sending webhooks — and likely still billing — for an item the app explicitly removed; this logs an ERROR-level entry (visible via `/admin/logs`, §18) immediately. This only catches items Plaid still has *active data changes* for — a fully dormant ghost item generates no webhook at all, which is what the scheduled reconciliation job in §18 is for.

## 18. Admin
All `/admin/*` routes require `role=admin`, checked by a separate dependency from normal per-user auth. Regular endpoints never let a client set or read anyone's role but their own (read-only on `/auth/me`).

**Users**
| Method | Path | Description |
|---|---|---|
| GET | `/admin/users` | List all users (filter: `role`, `status`) |
| POST | `/admin/users` | Admin-provision a new user (email, name, role, optional username; initial password set via the same flow as reset below) |
| GET | `/admin/users/{user_id}` | Account metadata — status, created_at, last_login, linked-bank count, Plaid access settings + this month's call count. **Not** their transactions/balances; full financial-data access isn't part of this surface (see note below) |
| PATCH | `/admin/users/{user_id}` | Edit profile fields (name, email, username, timezone), role, or status (active/suspended). Rejects demoting the last remaining admin, and rejects an admin suspending their own account |
| POST | `/admin/users/{user_id}/reset-password` | Admin sets a new password directly (or omit the value to auto-generate one). Forces `must_change_password` on next login and revokes all of that user's sessions (§1) |
| DELETE | `/admin/users/{user_id}` | Hard-delete a user and their data. Requires `{ "confirm": true }`; irreversible. First calls Plaid's `item/remove` for every one of the user's linked banks (same as `DELETE /banks/{bank_id}`, §3) so nothing keeps accruing Plaid API cost after the user is gone |
| POST | `/admin/users/{user_id}/revoke-sessions` | Force logout everywhere (invalidate all refresh tokens) |
| PATCH | `/admin/users/{user_id}/plaid-access` | `{ enabled: bool, monthly_call_limit: int \| null }`. Defaults for every user are `enabled=true`, `monthly_call_limit=null` (unlimited) — this is an opt-in *restriction*, not an opt-in grant |

When `enabled=false`, any route that would call Plaid on that user's behalf returns 403 instead of calling out. When the user's call count for the current calendar month (counted live from `PlaidAPICall`, no separate counter to keep in sync) reaches `monthly_call_limit`, the same routes return 429 until the month rolls over or an admin raises/clears the limit. Either way, existing synced accounts/transactions stay fully readable — disabling Plaid access freezes future API calls, it never unlinks or hides already-synced data. If the user wants the bank gone entirely, that's a separate explicit unlink (`DELETE /banks/{bank_id}`).

**Operations**
| Method | Path | Description |
|---|---|---|
| GET | `/admin/jobs` | Celery worker/queue/task inspection across all users |
| GET | `/admin/logs` | Tail application logs, paginated/filtered — still subject to the never-log-secrets rule in [SPEC.md §6](SPEC.md#6-security-baseline-non-negotiable-from-day-one) |
| POST | `/admin/sync/transactions` | Force-trigger transaction sync for **all** users/banks — distinct from the per-user `/sync/transactions` in §16 |
| POST | `/admin/sync/balances` | Force-trigger balance refresh for all users |
| POST | `/admin/banks/{bank_id}/health-check` | Check any bank's Plaid item health regardless of owner |
| POST | `/admin/plaid/reconcile-items` | Manual trigger for the scheduled `reconcile_removed_plaid_items` job (§16) — calls Plaid's `item/get` for every soft-deleted `Plaid_item` and logs an ERROR (via `/admin/logs`) for any that Plaid still reports as active, catching a dormant ghost item that never generated a webhook (§17) |
| GET | `/admin/config` | Non-secret operational config (feature flags, Celery beat schedule). Infra secrets (DB password, Plaid secret, JWT signing key) are never served over any API response, admin included; rotate those via deployment config only, not through this endpoint |

**Plaid usage & cost tracking**
| Method | Path | Description |
|---|---|---|
| GET | `/admin/plaid/api-stats` | Aggregated usage: query params `group_by=user\|endpoint\|month`, `user_id`, `date_from/to`. Call counts only — maps to whatever Plaid pricing tier applies, not a hardcoded dollar estimate since Plaid's per-endpoint pricing varies and changes |
| GET | `/admin/plaid/calls` | Raw call log for drill-down (filter: `user_id`, `endpoint`, `status`, date range) — same `PlaidAPICall` rows the stats above aggregate; stats answer "how much," this answers "which calls exactly" |

**API tokens** (external API access)
| Method | Path | Description |
|---|---|---|
| GET | `/admin/api-tokens` | List issued tokens (label, owner user, scopes, created_at, last_used_at, expires_at, revoked). Never returns the secret after creation |
| POST | `/admin/api-tokens` | Issue a token bound to one user: `{ user_id, label, scopes: ["read"] \| ["read","write"], expires_at? }`. Response includes the full secret **once** — only a hash is stored, same as a password |
| PATCH | `/admin/api-tokens/{token_id}` | Rename the label or change `expires_at`. Not secret rotation — revoke and reissue for that |
| DELETE | `/admin/api-tokens/{token_id}` | Revoke a token immediately |

There's no separate "external API" endpoint tree — issued tokens authenticate against the same `/api/v1/*` resource endpoints documented in §1–17, via `Authorization: Bearer <api_token>` instead of a user's JWT (see Conventions above). The auth layer resolves a token to its bound `user_id` and `scopes`; requests act as that user, scoped to `read` vs `read`+`write`, and never get admin-level access regardless of who issued the token.

Token creation stays admin-only for v1 — self-service tokens scoped to one's own data are a reasonable later addition, not needed now. Token-authenticated requests get their own rate limit (starting point: 60 req/min per token) independent of the Plaid monthly-call cap — one throttles external API usage, the other throttles Plaid cost, and they shouldn't be conflated.

**Reference data**
| Method | Path | Description |
|---|---|---|
| POST | `/admin/categories/seed` | (Re)seed system categories, idempotent |
| POST | `/admin/banks/seed` | (Re)seed institution reference list, idempotent |

**Audit**
| Method | Path | Description |
|---|---|---|
| GET | `/admin/audit-log` | List admin actions (filter: `admin_user_id`, `action`, date range) — every admin write endpoint above logs one entry here automatically |

Deliberately **not** included: a "view as user" / impersonation endpoint that would give an admin direct read access to another user's transactions and balances. That's a meaningfully bigger trust boundary than the operational/account-metadata access above — worth revisiting only if there's an actual support need for it, as its own explicitly-audited feature.

Bootstrapping the first admin happens via a one-time CLI/seed command at deploy time, not a self-service endpoint — a "first user to register becomes admin" rule is racy and exploitable.

---

## Open questions for this layer
None currently open. Next candidates to interrogate, if anything needs revisiting: Auth, Plaid Link, Banks, Accounts (the nested type-specific detail shape in particular), Category Rules, Merchants, Budgets, Goals, Recurring Transactions, Assets, Notifications.
