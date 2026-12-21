# Biryani Shiz OS v6.0

One restaurant operating system: customer PWA (menu, pickup, dine-in QR ordering, membership), owner admin,
manager, waiter, order executive, cashier, kitchen display, kiosk and TV token board — on one Postgres database.

- **Frontend:** React 19 + TypeScript + Vite PWA (HashRouter → runs on GitHub Pages / any static host).
- **Backend:** Supabase (Postgres + Auth + Realtime + Edge Functions). All business rules live in SQL RPCs
  (`supabase/migrations`) with row-level security, deny-by-default grants, idempotency keys, optimistic versions,
  integer-paise money and an append-only audit log.
- **Demo mode:** with no Supabase configured, the app runs on a browser-local fixture engine that applies the same
  rules (clearly labelled; data never leaves that browser). Use it to click through every role.

## Run locally

```sh
npm ci
npm run dev          # http://localhost:5173 — Demo mode
npm test             # unit + business-flow + database tests (all migrations on real Postgres via PGlite)
npm run build
```

## Connect the real backend (Supabase)

1. Create a Supabase project. In **Authentication → Providers** enable **Anonymous sign-ins** (customer devices)
   and keep email sign-up **disabled** (staff are invited by the owner). Enable **MFA (TOTP)**.
2. Apply the schema: `npx supabase link --project-ref <ref>` then `npx supabase db push`
   (or paste each file in `supabase/migrations/` into the SQL editor, in order). Optionally run `supabase/seed.sql`
   for the starter menu/tables, then replace with real data.
3. Create the owner user in **Authentication → Users**, then in the SQL editor run:
   `select app.bootstrap_owner('owner@yourdomain.com', 'Owner Name');`
4. Deploy Edge Functions: `npx supabase functions deploy payment-create payment-webhook push-worker admin-create-staff`
   and set secrets with `npx supabase secrets set ...` (see `.env.example` and below). Never put these in `VITE_` vars.
5. Frontend env (browser-safe only): `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY` — locally in `.env`,
   on GitHub as **repository variables** (Settings → Secrets and variables → Actions → Variables).
6. Owner: sign in, open **Admin → Security**, enrol an authenticator, sign out and back in (owner actions require AAL2).
7. In **app_settings**, set `public_base_url` to your site URL (e.g. `https://<user>.github.io/biryani-shiz-os/`) so printed claim QRs point to it.

Server-side secrets (Edge Functions): `PAYMENT_PROVIDER=razorpay`, `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`,
`RAZORPAY_WEBHOOK_SECRET`, `PAYMENT_RETURN_URL`, `FCM_PROJECT_ID`, `FCM_SERVICE_ACCOUNT_JSON`, `WORKER_SECRET`,
`STAFF_INVITE_REDIRECT`, `ALLOWED_ORIGIN`.

## Hosting on GitHub Pages

`.github/workflows/ci-deploy.yml` lints, typechecks, runs all tests, builds and deploys `dist/` to Pages on every
push to `main`. Enable it once: **Settings → Pages → Source: GitHub Actions**. Routes are hash-based
(`/#/admin`, `/#/staff/kitchen`, `/#/t/<table-code>`), so no server rewrites are needed.

## Screens

| Route | Who |
|---|---|
| `#/menu`, `#/t/:code`, `#/order/:id` | Customers (pickup prepay, dine-in via table QR) |
| `#/membership`, `#/membership/claim` | Members (card, stamps, vouchers, inbox, recovery) |
| `#/admin` | Owner (dashboard, menu & prices, tables & QR, staff, rewards, members, campaigns, audit, MFA) |
| `#/manager` | Manager (live floor, delays, refunds, reports without cost data, activity) |
| `#/staff/waiter`, `#/staff/orders`, `#/staff/cashier`, `#/staff/kitchen` | Staff roles |
| `#/kiosk`, `#/display/tokens` | Device modes |

See `BUILD_STATUS.md` for verified requirements, test evidence and open launch blockers,
`GUIDE.md` for every link, demo sign-in and role workflow, `SECURITY.md` for the security design and `SCALABILITY.md` for capacity and scaling.
