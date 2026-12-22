# BUILD_STATUS — Biryani Shiz OS v6.0

Last updated: 2026-12-20 (v6.0.1 — security & scalability hardening, migration 008). Total automated tests: **48 passing**. v6.1 (2026-12-22): redesign (taste-skill direction, colour-psychology palette, self-hosted Figtree + Gabarito), staff sidebar workspace, screens-and-links page with QR codes, demo sign-in credentials, GUIDE.md. This is an honest status: "done" means implemented **and** covered by an automated test
listed below. Nothing here claims zero defects; hardware, payment-provider and device-push items need real-world testing.

## Test evidence (automated, run with `npm test`)

| Suite | What it proves | Result |
|---|---|---|
| `tests/domain.test.ts` (16) | Paise maths, half-up tax, exact discount allocation, PRD example 72700, rupee rounding, state machines, IST date/month boundary, stamp rules, month-end eligibility, rule versioning, phone validation, notification consent/quiet-hours/cap/staleness, backoff | ✅ pass |
| `tests/demo-flow.test.ts` (6) | Full journey on the Demo engine: table → KOT → kitchen → serve → bill → split tender → settle → claim → recovery → refund reverses stamp; prepaid kiosk waits for verified payment; QR dine-in needs session + acceptance; tables admin; suspension | ✅ pass |
| `tests/db.test.ts` (25, incl. gates) | **All 7 migrations + seed applied to real Postgres (PGlite)**, RPCs called as `anon` / `authenticated` / `service_role`: direct table access denied; owner MFA (AAL2) enforced; manager can't change prices; concurrent table open → one session; price snapshot survives price change; `PRICE_CHANGED`; idempotent replays and same-ID/different-body `CONFLICT`; KOT station routing + optimistic versions; exact invoice totals (80600 → 84600); single invoice per order; invoice immutability trigger; cash drawer required; over-allocation rejected; split tender; claim token single-use, staff can't claim, recovery revokes old device; member discount (34900 → 34800); same-day stamp limit; refund → compensating stamp entry; gateway webhook: amount mismatch, duplicate event, no regression; cost hidden from manager reports; suspension blocks next call; append-only audit/stamp ledger | ✅ pass |
| `tests/db.test.ts` → Security & scalability gates (6) | RLS on every table; pinned search_path on all definer functions; anon may call only 4 read functions; no client write grants; `svc_*` not callable by users; **every foreign key indexed** | ✅ pass |
| `tests/db.test.ts` → Scale + privacy (5) | Set-based month-end vouchers (issued once, inbox + 2 jobs), paginated/searchable members, set-based campaign, right-to-erasure keeps financial records, retention never touches money tables | ✅ pass |
| `deno check` on Edge Functions | Type-check of payment-create, payment-webhook, push-worker, admin-create-staff | ✅ pass |
| `npm run build`, `npm run typecheck`, `npm run lint` | Production bundle; TS strict; oxlint (warnings only, no errors) | ✅ pass |

## Requirements implemented

- Roles & permissions (owner, manager, waiter, order executive, cashier, kitchen) enforced **server-side** in every RPC; UI routes gated by role.
- Menu: categories, items, price/cost (owner only), tax rate, station, allergens, availability, publish with version bump, price history, cart price re-confirmation.
- Tables: add/rename/deactivate without deploy, stable opaque QR code, printable QR sticker, waiter assignment, one open session per table, cleaning state, close requires settled orders.
- Orders: dine-in (staff or customer QR + staff acceptance), takeaway, pickup and kiosk (prepaid), daily tokens, incremental KOT revisions, item cancellation with reason → cancel KOT, kitchen board with timers/late highlight/reconnect reload, TV token board without personal data.
- Billing: server-calculated paise totals, member discount, voucher redemption, per-line tax, round-off, fiscal-series numbering, immutable invoices, cash/card-terminal split tender, cash drawer open/close with variance, refunds by manager with loyalty compensation, durable print jobs with operator confirmation and COPY marking.
- Membership: paid-bill claim QR (hash at rest, single use, 72h expiry, stripped from URL), name + phone without OTP, recovery code, member QR, stamps (1 per bill, 1 per IST day, minimum bill), month-end vouchers (unique per member/rule/month), inbox, marketing consent.
- Notifications: outbox with dedupe keys, SKIP LOCKED leasing, consent + 11:30–19:00 IST window + 2/week cap + stale-reminder cancellation, retry with jittered backoff, dead-letter, FCM HTTP v1 sender, service worker.
- Owner: dashboard (gross/net/tax/refunds/payment mix/top items/estimated food cost & margin/repeat members/voucher liability), staff management, reward rule versions (no retroactive changes), campaigns, audit log, MFA enrolment.

## v6.0.1 hardening (see SECURITY.md and SCALABILITY.md)

- Migration 008: 61 FK indexes + hot-path composite indexes, sargable report/kitchen queries, set-based month-end and campaign jobs, server-side member paging/search, statement timeouts, extended retention, customer self-erasure and owner-assisted erasure, member-code retirement.
- Frontend: route-level code splitting (customer first load ≈ 115 KB gzip), realtime debounce, polling paused when hidden and slowed when realtime is live, build-time Content-Security-Policy, no-referrer, `_headers` for Cloudflare Pages, idle sign-out on shared terminals, in-page two-step confirmations instead of browser dialogs.
- CI: `npm audit` (high/critical), gitleaks secret scan, k6 load-test script for staging.

## v6.3 table QR, guest payment and club card
- Waiter's table panel: **Show QR to guest**. Waiters may now make the bill (prices/tax still server-side).
- Guest bill page `#/bill/:id?k=…`: bill lines, demo checkout (UPI / card / netbanking, processing, success, failure),
  then "Join the club" → claim → membership card and stamp.
- Migration 009: `bill_links` (hashed, 6-hour, replaced on every show), `api_table_bills`, `api_guest_qr`,
  `api_open_table_bill`, `api_bill_claim_link`; rate-limited and audited. Tested on Postgres (db.test.ts) and in the
  demo engine (demo-flow.test.ts).
- Production payments still need the owner's Razorpay keys; the demo gateway exists only in Demo mode.

## Not done / launch blockers (owner decisions or real-world verification required)

1. **Payment gateway** — Razorpay Payment Links adapter written but **not sandbox-tested**; gateway choice unconfirmed. Until configured, online payment shows "pay at the counter" and nothing is marked paid.
2. **Printer** — Android Capacitor Bluetooth ESC/POS plugin written (`android-bridge/`) but **not hardware-tested**; printer model unknown. Browser printing works today.
3. **GST / invoice format** — 5% per-line tax and rupee rounding are placeholders pending accountant approval.
4. **Push on real devices** — FCM web push needs Firebase project config and testing on Android Chrome and iPhone home-screen PWA.
5. **Reward economics, same-day/split-bill policy, privacy retention, Ownly** — defaults implemented as configurable; owner sign-off pending.
6. **Inventory / recipes / expenses / attendance** — tables and RLS exist (migration 007); screens not built yet (PRD marks them optional, step 19).
7. **Multi-branch** — schema is branch-scoped; public endpoints currently use the default branch.
8. **Offline POS** — offline menu cache and banner only; full offline billing is out of scope per PRD.
9. **Load test, backup/restore drill, pilot** — script ready (`tests/load/k6-smoke.js`); needs a staging Supabase project.
10. **Independent penetration test** and per-IP rate limiting at the network edge (Cloudflare) — recommended before public launch.
11. **GitHub Pages cannot send security headers** (no `frame-ancestors`); use Cloudflare Pages or Cloudflare in front of the domain for production.
