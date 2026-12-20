# Security design — Biryani Shiz OS v6.0

This document explains how the system protects money, customer data and staff access, what is enforced
automatically in CI, and what still needs real-world verification. It is a design and test record, not a
guarantee that no vulnerability exists.

## 1. Threat model (what we defend against)

| Threat | Example | Primary control |
|---|---|---|
| Customer tampers with prices or totals | Edits the cart request to pay ₹1 | Server recomputes every price from the menu; client totals are never trusted |
| Staff over-reach | Waiter changes a price, cashier edits a paid bill | Role permissions checked inside every server function; invoices immutable |
| Fake payment | Screenshot of a UPI success, forged webhook | Online payments verified only by a signature-checked provider webhook; amount + currency matched |
| Double processing | Double-tap "Pay", webhook delivered twice | Idempotency keys on every write; unique provider event id; unique external reference |
| Loyalty fraud | Re-using a receipt QR, splitting bills for extra stamps | Single-use hashed claim token; one stamp per bill and per member per IST day; refunds reverse stamps |
| Account takeover by phone number | "I lost my phone, my number is …" | Phone is never a login; recovery only with a 64-bit+ recovery code; staff-assisted erasure is audited |
| Data leakage | Kitchen/TV shows phone numbers; cost data seen by manager | Screens receive only the fields they need; phone always masked; cost/margin owner-only |
| Direct database access | Calling the REST API around the UI | Row-level security on every table, no direct write grants, deny-by-default function grants |
| Leaked secrets | Service key in the frontend bundle or git history | Only the publishable key is public; secrets live in Supabase secrets; CI secret scan |
| Script injection (XSS) | Malicious item name or note | React escapes output; strict Content-Security-Policy; no `dangerouslySetInnerHTML` |
| Abuse / brute force | Guessing claim tokens or recovery codes, order spam | Per-session rate limits in the database; high-entropy tokens |
| Ex-employee access | Suspended staff with a still-valid session | `active` re-checked on every call; suspension is immediate |

## 2. Identity and access

- **Staff** sign in with individual email + password accounts (Supabase Auth). There is no public staff sign-up:
  the owner invites employees through the `admin-create-staff` Edge Function, which re-checks that the caller is
  the active owner.
- **Owner MFA:** every owner action requires an authenticator-verified session (JWT `aal = aal2`). The owner enrols
  in *Admin → Security*. This is enforced in the database (`app.require`), not just in the UI.
- **Customers** get an anonymous, device-bound Supabase session (no SMS OTP). Membership is bound to that session;
  a new device is linked only with the recovery code shown once at sign-up (stored as a SHA-256 hash).
- **Permissions** live in `role_permissions` and are checked inside each function. The UI hides buttons for
  convenience only; the server is the authority. Manager cannot change prices, grant permissions or see costs.
- **Shared terminals:** owner, manager and cashier screens sign out after 30 minutes idle (waiter 120). Kitchen
  and order-desk displays stay signed in by design.

## 3. Database security (Supabase / Postgres)

- **Row-level security is enabled on every table** in `public` and `app` (CI gate). Client roles have **no direct
  INSERT/UPDATE/DELETE** on any table (CI gate). The only direct reads are four tables staff need for realtime
  hints, filtered by a branch policy.
- **All writes go through `SECURITY DEFINER` functions** with a pinned `search_path` (CI gate) that:
  authenticate → authorise (role + branch) → validate input → lock rows / check version → write → audit.
- **Function grants are deny-by-default.** Anonymous visitors may call exactly four read-only functions (menu,
  table lookup by QR code, token board, reward rules) — CI fails if that list changes. Service functions
  (`svc_*`) are callable only by the server key (CI gate).
- **Financial integrity:** money is integer paise; invoices are immutable after finalisation (trigger), corrections
  are refunds; the stamp ledger and audit log are append-only (triggers). Totals satisfy a CHECK constraint
  (`total = subtotal − discount + tax + round-off`).
- **Concurrency:** row locks and optimistic `version` checks; unique indexes enforce one open session per table,
  one live invoice per order, one stamp award per invoice, one voucher per member/rule/month, one redemption per
  voucher, unique invoice numbers and provider references.
- **Resource limits:** statement timeout 3 s for anonymous and 8 s for signed-in requests, so a slow query cannot
  exhaust the connection pool. Reports are limited to a 366-day range; lists are capped and paginated.

## 4. Payments

- The browser never marks anything paid. Cash and card-terminal payments are confirmed by an authorised cashier
  (with an open cash drawer, or a terminal approval code). Online payments become `verified` only through
  `payment-webhook`, which checks the HMAC-SHA256 signature over the **raw** body, rejects bodies over 64 KB,
  de-duplicates by provider event id, matches amount and currency exactly, refuses over-allocation and never moves
  a verified payment backwards. Mismatches are audited for manual reconciliation.
- Provider API keys and the webhook secret exist only as Edge Function secrets.

## 5. Customer data and privacy

- Collected: name and mobile number (for contact), consent flags, visit history. Nothing else.
- Phone numbers are masked (`••••••1234`) in every staff view and never sent to kitchen or TV screens.
- Marketing consent is separate from transactional notices and can be withdrawn in one tap; withdrawing cancels
  queued marketing messages.
- **Right to erasure:** customers can delete their data from *Membership → Settings* (type DELETE), and the owner
  can erase a verified counter request (audited). Erasure removes name, phone, inbox and unused rewards, revokes
  devices and retires the member code; paid bills are kept for tax law without personal details.
- **Retention job** (daily): removes expired idempotency keys, rate-limit windows, old notification and print jobs,
  read inbox messages after 180 days, unused expired claim tokens. Financial records and the audit log are never
  deleted by retention. Exact retention periods still need owner/legal sign-off.

## 6. Frontend and hosting

- Content-Security-Policy is injected at build time: scripts only from this site, network calls only to this site,
  the configured Supabase project and Firebase; no plugins; no base-URI or form-action hijacking.
- `Referrer-Policy: no-referrer`; claim tokens are read from the link and immediately removed from the address bar.
- The service worker caches only hashed static assets, never API responses.
- `public/_headers` adds HSTS, `X-Frame-Options: DENY`, `nosniff`, a restrictive Permissions-Policy and
  `frame-ancestors 'none'` on Cloudflare Pages. **GitHub Pages cannot send custom headers**, so there the CSP ships
  as a `<meta>` tag and clickjacking protection (`frame-ancestors`) is not available — use Cloudflare Pages (or put
  Cloudflare in front of the custom domain) for production.

## 7. Automated security checks (CI)

| Check | Where |
|---|---|
| RLS on every table; pinned `search_path` on every definer function; anon allow-list; no client write grants; `svc_*` not callable by users | `tests/db.test.ts` → "Security & scalability gates" |
| Wrong role / wrong branch / suspended staff denied; MFA required for owner; price, payment, claim, refund, webhook abuse cases | `tests/db.test.ts` |
| Dependency advisories (high/critical) in production dependencies | `npm audit --omit=dev --audit-level=high` in CI |
| Secrets committed to git history | gitleaks in CI |
| Edge Function type safety | `deno check` |

## 8. Operational security checklist (owner)

1. Enable MFA on the GitHub, Supabase, Firebase and payment-provider accounts; store recovery codes offline.
2. Enrol owner MFA in the app before go-live; keep `require_owner_mfa = true`.
3. Keep email sign-ups disabled and anonymous sign-ins enabled in Supabase Auth.
4. Set `ALLOWED_ORIGIN` for Edge Functions to the real site URL.
5. Rotate the payment webhook secret and service key if anyone with access leaves.
6. Review *Admin → Audit log* and staff list monthly; suspend leavers the same day.
7. Enable Supabase Point-in-Time Recovery (paid plan) and test a restore into staging.

## 9. Known gaps

- Not yet penetration-tested by an independent party.
- Public anonymous endpoints rely on Supabase/Cloudflare network-level rate limiting (no per-IP limit in SQL).
- Kiosk and TV run as anonymous sessions; a dedicated device identity (PRD) is not implemented yet.
- Payment provider, printer and device push are written but untested with real accounts/hardware.
