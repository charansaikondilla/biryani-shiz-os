# Scalability design — Biryani Shiz OS v6.0

How the system behaves as orders, members and branches grow, what was changed to make it scale, and how to
verify capacity before launch. Numbers below are design estimates; real capacity must be measured with the load
test on a staging project.

## 1. Expected load (from the PRD)

| Quantity | Pilot | 10× growth |
|---|---|---|
| Orders | 200/day ≈ 6,000/month | 2,000/day ≈ 60,000/month |
| Peak ordering rate | ~1 order/min | ~10–20 orders/min across branches |
| Members | a few thousand | 100,000+ |
| Push attempts | ~80,000/month | ~1,000,000/month |
| Live screens per branch | ~6–10 (kitchen, cashier, waiters, TV) | same per branch |

At these volumes a single Postgres database is far from its limits **if** every hot query uses an index and no job
loops row-by-row. The work in migration 008 is aimed exactly at that.

## 2. Architecture choices that scale

- **Stateless static frontend** (GitHub/Cloudflare Pages CDN): no app servers to scale; assets are content-hashed
  and cached for a year.
- **One authoritative Postgres**, accessed through short RPCs. Each customer or staff action is one round trip
  running one transaction of a few milliseconds of indexed work.
- **Realtime as a hint, not a data stream:** screens subscribe to four tables and re-fetch the authoritative view.
  Bursts of events are coalesced (300 ms debounce) into one fetch.
- **Polling is a safety net only:** with realtime available, polling slows to ≥ 20 s and **stops while a tab is
  hidden**; screens refresh immediately when shown again or when the network returns.
- **Code splitting:** customers download only the customer screens (≈ 115 KB gzip for the first load); owner,
  manager, cashier, kitchen and kiosk bundles (3–29 KB each) load only when opened. Firebase is bundled only when
  push is configured.
- **Outbox pattern for notifications:** business transactions only insert a job row; the push worker leases
  bounded batches with `FOR UPDATE SKIP LOCKED`, so multiple workers can run in parallel without double-sending.
- **Branch-scoped schema:** every operational row carries `branch_id`; staff queries filter by branch, so adding
  branches adds data, not contention.

## 3. Database changes for scale (migration 008)

| Change | Why it matters at scale |
|---|---|
| **61 foreign-key indexes** (CI fails if any FK is unindexed) | Joins and per-parent lookups (e.g. invoice → items, KOT → items) stay O(log n) instead of full scans as tables grow to millions of rows |
| Composite indexes: orders `(branch, business_date, status)`, KOT `(branch, created_at)`, invoices `(branch, settled_at)`, vouchers `(member, status, expiry)`, stamp ledger `(paid_date, member)`, notification jobs, print jobs | Every screen's polling query and every report becomes an index range scan |
| **Reports use a time range on `settled_at`** instead of a function on the column | Lets Postgres use the index; a 30-day report reads only those rows |
| **Kitchen history** uses a range on `created_at`, capped at 500 tickets | Constant-time board loads regardless of history size |
| **Month-end rewards rewritten as one set-based statement** (was a loop calling a query per member) | 100,000 members ≈ one aggregation pass instead of 100,000 queries; idempotent and advisory-locked so a re-run can't double-issue |
| **Campaigns rewritten as one set-based insert** with the weekly cap computed by aggregation | Same: one statement regardless of member count; rate-limited to 10 per branch per day |
| **Member list paginated and searched on the server** (50 per page, prefix search on name/code with an index) | The owner screen no longer pulls 1,000 members with sub-queries each |
| **Statement timeouts** (3 s anonymous, 8 s signed-in) | One pathological request cannot hold connections and starve everyone else |
| **Retention job** for operational tables (jobs, print jobs, read inbox, idempotency keys, rate limits, unused claim tokens, old order events) | Keeps hot tables small; financial tables are never pruned |

Other built-in properties: per-day token counters and per-series invoice counters are single-row upserts (no
table scans), idempotency checks are primary-key lookups, and rate limits are one upsert per request.

## 4. Known scaling limits and the next step for each

| Limit | When it starts to matter | Next step |
|---|---|---|
| Token and invoice counters serialise per branch | Hundreds of orders per second per branch (far beyond a restaurant) | Pre-allocate ranges per device if ever needed |
| Supabase free tier: connection, egress and realtime quotas; project pauses when idle | Production use | Move to a paid plan (no pausing, daily backups, PITR); monitor usage dashboards |
| Realtime fan-out: every staff screen receives events for its branch | Many branches × many screens | Filter channels by `branch_id` (supported by Supabase Realtime) |
| Audit log grows forever | Years of data, millions of rows | Monthly partitioning or archiving to cold storage (keep, don't delete) |
| Reports aggregate on the fly | Many branches with years of history | Nightly materialised daily-sales table |
| Kiosk/pickup use the default branch | Second branch with its own kiosk | Device identity with a branch (PRD item) |
| Single-region database | Multi-city expansion with latency needs | Read replicas for reports; stay single-writer for money |

## 5. How to verify capacity before launch

1. Create a **staging** Supabase project on the same plan as production; apply all migrations and seed data.
2. Run the load test: `k6 run -e SUPABASE_URL=… -e ANON_KEY=… tests/load/k6-smoke.js`.
   It ramps to 50 virtual users on the public menu and token board and fails if p95 latency exceeds 400/300 ms or
   errors exceed 1%. Raise the target to **2× the busiest hour you measure in the pilot** (PRD requirement).
3. Run a staff flow at the same time (orders → kitchen → payment) from 2–3 devices and watch for timeouts.
4. In the Supabase dashboard check: CPU, connections, slow queries (`pg_stat_statements`), egress, realtime
   messages and Edge Function invocations. Set usage alerts before quotas.
5. Record results in `BUILD_STATUS.md`. Do not launch if payment, RLS, printer or recovery tests fail.

## 6. What is automated

- CI fails if any foreign key lacks an index, if RLS is missing on any table, or if grants drift (see
  `tests/db.test.ts`).
- Tests prove the set-based month-end job issues exactly one voucher per eligible member and is safe to re-run,
  that member search/paging works server-side, and that retention never touches financial tables.
