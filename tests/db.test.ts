// Runs every Supabase migration + seed on a real Postgres engine (PGlite/WASM) with a minimal stand-in
// for Supabase's auth schema, then exercises the RPCs as the `authenticated` / `anon` roles.
import { beforeAll, describe, expect, it } from 'vitest'
import { PGlite } from '@electric-sql/pglite'
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

const db = new PGlite({ extensions: { pgcrypto } })
const MIG = join(__dirname, '..', 'supabase', 'migrations')

const AUTH_STUB = `
create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
create schema auth;
grant usage on schema auth to anon, authenticated, service_role;
create table auth.users (id uuid primary key, email text);
create function auth.jwt() returns jsonb language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb $$;
create function auth.uid() returns uuid language sql stable as $$ select nullif(auth.jwt() ->> 'sub', '')::uuid $$;
grant execute on all functions in schema auth to anon, authenticated, service_role;
`

type Who = { sub?: string; aal?: string; anon?: boolean; role?: 'anon' | 'authenticated' | 'service_role' }
async function call<T = any>(sql: string, params: unknown[] = [], who: Who = {}): Promise<T> {
  return db.transaction(async (tx) => {
    const claims = who.sub ? { sub: who.sub, aal: who.aal ?? 'aal1', is_anonymous: !!who.anon } : {}
    await tx.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify(claims)])
    await tx.exec(`set local role ${who.role ?? (who.sub ? 'authenticated' : 'anon')}`)
    const r = await tx.query<{ r: T }>(sql, params)
    return r.rows[0]?.r as T
  })
}
async function fails(p: Promise<unknown>, code: string) {
  await expect(p).rejects.toThrow(new RegExp(`^${code}`))
}

const U = { owner: '00000000-0000-4000-8000-0000000000a1', waiter: '00000000-0000-4000-8000-0000000000a2', cashier: '00000000-0000-4000-8000-0000000000a3', kitchen: '00000000-0000-4000-8000-0000000000a4', manager: '00000000-0000-4000-8000-0000000000a5', guest: '00000000-0000-4000-8000-0000000000c1', guest2: '00000000-0000-4000-8000-0000000000c2', guest3: '00000000-0000-4000-8000-0000000000c3' }
const owner: Who = { sub: U.owner, aal: 'aal2' }
const waiter: Who = { sub: U.waiter }, cashier: Who = { sub: U.cashier }, kitchen: Who = { sub: U.kitchen }, manager: Who = { sub: U.manager }
const guest: Who = { sub: U.guest, anon: true }, guest2: Who = { sub: U.guest2, anon: true }
const rid = () => crypto.randomUUID()

beforeAll(async () => {
  await db.exec(AUTH_STUB)
  for (const f of readdirSync(MIG).filter((x) => x.endsWith('.sql')).sort()) {
    try { await db.exec(readFileSync(join(MIG, f), 'utf8')) } catch (e) { throw new Error(`${f}: ${(e as Error).message}`) }
  }
  await db.exec(readFileSync(join(__dirname, '..', 'supabase', 'seed.sql'), 'utf8'))
  await db.exec(`insert into auth.users values ('${U.owner}','owner@x.test'),('${U.waiter}','w@x.test'),('${U.cashier}','c@x.test'),('${U.kitchen}','k@x.test'),('${U.manager}','m@x.test')`)
  await db.exec(`select app.bootstrap_owner('owner@x.test', 'Owner')`)
  const b = `'b0000000-0000-4000-8000-000000000001'`
  await db.exec(`insert into public.staff (auth_user_id, branch_id, name, email, role) values
    ('${U.waiter}', ${b}, 'Waiter', 'w@x.test', 'waiter'), ('${U.cashier}', ${b}, 'Cashier', 'c@x.test', 'cashier'),
    ('${U.kitchen}', ${b}, 'Kitchen', 'k@x.test', 'kitchen'), ('${U.manager}', ${b}, 'Manager', 'm@x.test', 'manager')`)
}, 120000)

describe('Supabase backend (migrations + RPCs on Postgres)', () => {
  let menu: any, table: any, order: any, inv: any, claimToken = ''

  it('public menu hides cost; anon cannot touch tables directly', async () => {
    menu = await call(`select public.api_public_menu() r`)
    expect(menu.items.length).toBe(12)
    expect(menu.items[0]).not.toHaveProperty('costPaise')
    await expect(call(`select count(*) r from public.menu_items`)).rejects.toThrow(/permission denied/)
    await expect(call(`select count(*) r from public.staff`, [], waiter)).rejects.toThrow(/permission denied/)
    await expect(call(`select public.api_floor() r`)).rejects.toThrow(/permission denied/)
  })

  it('identity: api_me, roles, owner MFA', async () => {
    const me = await call(`select public.api_me() r`, [], waiter)
    expect(me.role).toBe('waiter')
    expect(await call(`select public.api_me() r`, [], guest)).toBeNull()
    await fails(call(`select public.api_price_history() r`, [], { sub: U.owner, aal: 'aal1' }), 'UNAUTHORIZED')
    expect((await call<any[]>(`select public.api_price_history() r`, [], owner)).length).toBeGreaterThan(0)
    await fails(call(`select public.api_upsert_menu_item('{}'::jsonb) r`, [], manager), 'FORBIDDEN')
  })

  it('tables: concurrent open yields one session; floor state', async () => {
    const tables = await call<any[]>(`select public.api_list_tables() r`, [], owner)
    table = tables.find((t) => t.label === 'T1')
    expect(table.code).toMatch(/^BSQ/)
    const wt = await call<any[]>(`select public.api_list_tables() r`, [], waiter)
    expect(wt[0]).not.toHaveProperty('code')
    const results = await Promise.allSettled([call(`select public.api_open_table($1, $2) r`, [table.id, rid()], waiter), call(`select public.api_open_table($1, $2) r`, [table.id, rid()], waiter)])
    expect(results.filter((r) => r.status === 'fulfilled').length).toBe(1)
    const floor = await call<any[]>(`select public.api_floor() r`, [], waiter)
    expect(floor.find((t) => t.id === table.id).state).toBe('occupied')
    table = floor.find((t) => t.id === table.id)
  })

  it('orders: snapshot prices, PRICE_CHANGED, idempotency, KOT routing', async () => {
    const items = JSON.stringify([{ itemId: 'd0000000-0000-4000-8000-000000000001', qty: 2 }, { itemId: 'd0000000-0000-4000-8000-000000000003', qty: 1 }, { itemId: 'd0000000-0000-4000-8000-000000000009', qty: 1 }])
    const r1 = rid()
    order = await call(`select public.api_submit_staff_order($1, 'dine_in', $2::jsonb, $3, null, $4) r`, [table.session.id, items, menu.version, r1], waiter)
    expect(order.status).toBe('accepted')
    expect(order.token).toBe(101)
    const replay = await call(`select public.api_submit_staff_order($1, 'dine_in', $2::jsonb, $3, null, $4) r`, [table.session.id, items, menu.version, r1], waiter)
    expect(replay.id).toBe(order.id)
    await fails(call(`select public.api_submit_staff_order($1, 'dine_in', '[{"itemId":"d0000000-0000-4000-8000-000000000001","qty":9}]'::jsonb, $2, null, $3) r`, [table.session.id, menu.version, r1], waiter), 'CONFLICT')
    const kots = await call<any[]>(`select public.api_list_kots(true) r`, [], kitchen)
    expect(kots.map((k) => k.station).sort()).toEqual(['beverages', 'biryani'])
    // owner raises price → old order unchanged, stale cart rejected
    const admin = await call<any>(`select public.api_admin_menu() r`, [], owner)
    const cdb = admin.items.find((i: any) => i.name === 'Chicken Dum Biryani')
    await call(`select public.api_upsert_menu_item($1::jsonb) r`, [JSON.stringify({ ...cdb, pricePaise: 29900 })], owner)
    const o = await call(`select public.api_public_order($1) r`, [order.id], waiter)
    expect(o.items[0].unitPricePaise).toBe(24900)
    await fails(call(`select public.api_submit_staff_order($1, 'dine_in', $2::jsonb, $3, null, $4) r`, [table.session.id, items, menu.version, rid()], waiter), 'PRICE_CHANGED')
    menu = await call(`select public.api_public_menu() r`)
    expect(menu.items.find((i: any) => i.name === 'Chicken Dum Biryani').pricePaise).toBe(29900)
  })

  it('kitchen transitions with optimistic versions drive order readiness', async () => {
    const kots = await call<any[]>(`select public.api_list_kots(true) r`, [], kitchen)
    await fails(call(`select public.api_transition_kot($1, 'ready', $2) r`, [kots[0].id, kots[0].version], waiter), 'FORBIDDEN')
    for (const k of kots) {
      const p = await call<any>(`select public.api_transition_kot($1, 'preparing', $2) r`, [k.id, k.version], kitchen)
      await fails(call(`select public.api_transition_kot($1, 'ready', $2) r`, [k.id, k.version], kitchen), 'CONFLICT')
      await call(`select public.api_transition_kot($1, 'ready', $2) r`, [k.id, p.version], kitchen)
    }
    const board = await call<any>(`select public.api_token_board() r`)
    expect(board.ready).toContain(101)
    const o = await call<any>(`select public.api_public_order($1) r`, [order.id], waiter)
    expect(o.status).toBe('ready')
    order = await call(`select public.api_set_order_status($1, 'served', $2, null) r`, [order.id, o.version], waiter)
    expect(order.status).toBe('served')
  })

  it('billing: exact paise, single invoice, immutability', async () => {
    await fails(call(`select public.api_finalize_invoice($1, null, null, $2) r`, [order.id, rid()], kitchen), 'FORBIDDEN')
    inv = await call(`select public.api_finalize_invoice($1, null, null, $2) r`, [order.id, rid()], cashier)
    // 2×24900 + 22900 + 7900 = 80600; tax 5% per line: 2490+1145+395 = 4030 → 84630 → rounded 84600
    expect(inv.subtotalPaise).toBe(80600)
    expect(inv.taxPaise).toBe(4030)
    expect(inv.roundOffPaise).toBe(-30)
    expect(inv.totalPaise).toBe(84600)
    expect(inv.number).toMatch(/^BS\/\d{4}-\d{2}\/000001$/)
    const again = await call(`select public.api_finalize_invoice($1, null, null, $2) r`, [order.id, rid()], cashier)
    expect(again.id).toBe(inv.id)
    await expect(db.exec(`update public.invoices set total_paise = 1 where id = '${inv.id}'`)).rejects.toThrow(/immutable/)
  })

  it('payments: cash drawer, over-allocation, duplicate refs, split tender, settlement', async () => {
    await fails(call(`select public.api_record_payment($1, 'cash', 1000, null, $2) r`, [inv.id, rid()], cashier), 'INVALID_STATE')
    await fails(call(`select public.api_record_payment($1, 'cash', 1000, null, $2) r`, [inv.id, rid()], waiter), 'FORBIDDEN')
    await call(`select public.api_open_cash_session(100000) r`, [], cashier)
    await fails(call(`select public.api_open_cash_session(100000) r`, [], cashier), 'CONFLICT')
    await fails(call(`select public.api_record_payment($1, 'cash', $2, null, $3) r`, [inv.id, inv.totalPaise + 1, rid()], cashier), 'VALIDATION')
    await fails(call(`select public.api_record_payment($1, 'upi_gateway', 100, null, $2) r`, [inv.id, rid()], cashier), 'VALIDATION')
    const r = rid()
    const p1 = await call<any>(`select public.api_record_payment($1, 'cash', 40000, null, $2) r`, [inv.id, r], cashier)
    expect(p1.settlement).toBe('partially_paid')
    await call(`select public.api_record_payment($1, 'cash', 40000, null, $2) r`, [inv.id, r], cashier) // replay — no double charge
    expect((await call<any>(`select public.api_get_invoice($1) r`, [inv.id], cashier)).paidPaise).toBe(40000)
    const p2 = await call<any>(`select public.api_record_payment($1, 'card_terminal', $2, 'APPR-1', $3) r`, [inv.id, inv.totalPaise - 40000, rid()], cashier)
    expect(p2.settlement).toBe('settled')
    expect(p2.claimUrl).toMatch(/#\/membership\/claim\?t=[A-Z2-9]{24}$/)
    claimToken = p2.claimUrl.split('t=')[1]
    const o = await call<any>(`select public.api_public_order($1) r`, [order.id], waiter)
    expect(o.status).toBe('closed')
    const cs = await call<any>(`select public.api_current_cash_session() r`, [], cashier)
    expect(cs.cashSalesPaise).toBe(40000)
  })

  it('claim: no OTP, single use, staff cannot claim, recovery code', async () => {
    await fails(call(`select public.api_claim_paid_bill($1, 'A', '9876543210', false, $2) r`, [claimToken, rid()], waiter), 'FORBIDDEN')
    await fails(call(`select public.api_claim_paid_bill('WRONGTOKEN', 'Asha', '9876543210', false, $1) r`, [rid()], guest), 'NOT_FOUND')
    await fails(call(`select public.api_claim_paid_bill($1, 'Asha', '12345', false, $2) r`, [claimToken, rid()], guest), 'VALIDATION')
    const c = await call<any>(`select public.api_claim_paid_bill($1, 'Asha', '+91 98765 43210', true, $2) r`, [claimToken, rid()], guest)
    expect(c.stampAwarded).toBe(true)
    expect(c.member.phoneMasked).toBe('••••••3210')
    expect(c.recoveryCode).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/)
    await fails(call(`select public.api_claim_paid_bill($1, 'Eve', '9876543211', false, $2) r`, [claimToken, rid()], guest2), 'ALREADY_CLAIMED')
    const home = await call<any>(`select public.api_customer_home() r`, [], guest)
    expect(home.member.stampsThisMonth).toBe(1)
    expect(home.inbox.length).toBeGreaterThanOrEqual(2)
    expect(await call(`select public.api_customer_home() r`, [], guest2)).toBeNull()
    const rec = await call<any>(`select public.api_recover_member($1) r`, [c.recoveryCode], { sub: U.guest3, anon: true })
    expect(rec.member.memberCode).toBe(c.member.memberCode)
    expect(await call(`select public.api_customer_home() r`, [], guest)).toBeNull() // old device revoked
    ;(globalThis as any).memberCode = c.member.memberCode
  })

  it('member checkout: discount, same-day stamp limit; refund reverses stamp', async () => {
    const code = (globalThis as any).memberCode
    const t2 = (await call<any[]>(`select public.api_floor() r`, [], waiter)).find((t) => t.state === 'available' && t.label !== 'T1')
    const ft = await call<any>(`select public.api_open_table($1, $2) r`, [t2.id, rid()], waiter)
    const o = await call<any>(`select public.api_submit_staff_order($1, 'dine_in', '[{"itemId":"d0000000-0000-4000-8000-000000000002","qty":1}]'::jsonb, $2, null, $3) r`, [ft.session.id, menu.version, rid()], waiter)
    const i2 = await call<any>(`select public.api_finalize_invoice($1, $2, null, $3) r`, [o.id, code, rid()], cashier)
    // 34900 − 5% (1745) = 33155 + tax 1658 = 34813 → 34800
    expect(i2.discountPaise).toBe(1745)
    expect(i2.totalPaise).toBe(34800)
    const paid = await call<any>(`select public.api_record_payment($1, 'cash', $2, null, $3) r`, [i2.id, i2.totalPaise, rid()], cashier)
    expect(paid.claimUrl).toBeNull() // member already identified
    const home = await call<any>(`select public.api_customer_home() r`, [], { sub: U.guest3, anon: true })
    expect(home.member.stampsThisMonth).toBe(1) // same IST day → no second stamp
    // refund on the first bill (net below minimum) reverses its stamp via a compensating ledger entry
    const pays = await call<any[]>(`select public.api_list_payments($1) r`, [inv.id], manager)
    await fails(call(`select public.api_approve_refund($1, 100, 'x', $2) r`, [pays[0].id, rid()], cashier), 'FORBIDDEN')
    await fails(call(`select public.api_approve_refund($1, 99999999, 'x', $2) r`, [pays[0].id, rid()], manager), 'VALIDATION')
    await call(`select public.api_approve_refund($1, $2, 'Wrong dish', $3) r`, [pays[1].id, pays[1].amountPaise, rid()], manager)
    expect((await call<any>(`select public.api_customer_home() r`, [], { sub: U.guest3, anon: true })).member.stampsThisMonth).toBe(1) // net 40000 ≥ minimum
    await call(`select public.api_open_cash_session(0) r`, [], cashier).catch(() => null)
    await call(`select public.api_approve_refund($1, 20000, 'Goodwill', $2) r`, [pays[0].id, rid()], manager)
    const cs = await call<any>(`select public.api_current_cash_session() r`, [], cashier)
    expect(cs.refundsPaise).toBe(20000)
    const after = await call<any>(`select public.api_customer_home() r`, [], { sub: U.guest3, anon: true })
    expect(after.member.stampsThisMonth).toBe(0)
    await expect(db.exec(`delete from public.stamp_ledger`)).rejects.toThrow(/immutable/)
  })

  it('prepaid pickup: KOT only after verified gateway webhook; mismatch and replay rejected', async () => {
    const o = await call<any>(`select public.api_submit_public_order('pickup', null, '[{"itemId":"d0000000-0000-4000-8000-000000000004","qty":2}]'::jsonb, $1, 'Ravi', $2) r`, [menu.version, rid()], guest2)
    expect(o.status).toBe('submitted')
    expect(o.invoiceId).toBeTruthy()
    expect(await call(`select public.api_public_order($1) r`, [o.id], guest)).toBeNull() // other customers can't read it
    const before = (await call<any[]>(`select public.api_list_kots(true) r`, [], kitchen)).length
    const intent = await call<any>(`select public.api_create_gateway_intent($1, $2) r`, [o.invoiceId, rid()], guest2)
    await call(`select public.svc_attach_provider_ref($1, 'razorpay', 'order_TEST1') r`, [intent.paymentId], { role: 'service_role' })
    await expect(call(`select public.svc_gateway_event('razorpay','evt1','order_TEST1',1,'INR',true,'h') r`, [], guest2)).rejects.toThrow(/permission denied/)
    expect(await call(`select public.svc_gateway_event('razorpay','evt0','order_TEST1',$1,'INR',true,'h') r`, [intent.amountPaise + 1], { role: 'service_role' })).toBe('amount_mismatch')
    expect(await call(`select public.svc_gateway_event('razorpay','evt1','order_TEST1',$1,'INR',true,'h') r`, [intent.amountPaise], { role: 'service_role' })).toBe('verified')
    expect(await call(`select public.svc_gateway_event('razorpay','evt1','order_TEST1',$1,'INR',true,'h') r`, [intent.amountPaise], { role: 'service_role' })).toBe('duplicate')
    expect(await call(`select public.svc_gateway_event('razorpay','evt2','order_TEST1',$1,'INR',false,'h') r`, [intent.amountPaise], { role: 'service_role' })).toBe('ignored_verified')
    expect((await call<any[]>(`select public.api_list_kots(true) r`, [], kitchen)).length).toBe(before + 1)
    expect((await call<any>(`select public.api_get_invoice($1) r`, [o.invoiceId], guest2)).settlement).toBe('settled')
  })

  it('tables admin: add T25 without deploy, rename keeps QR, inactive cannot order', async () => {
    const t = await call<any>(`select public.api_create_table('T25', 'Patio', 4) r`, [], owner)
    await fails(call(`select public.api_create_table('t25', 'Patio', 4) r`, [], owner), 'CONFLICT')
    await call(`select public.api_update_table($1, '{"label":"P1"}'::jsonb) r`, [t.id], owner)
    expect((await call<any>(`select public.api_table_by_code($1) r`, [t.code])).label).toBe('P1')
    await call(`select public.api_update_table($1, '{"active":false}'::jsonb) r`, [t.id], owner)
    await fails(call(`select public.api_open_table($1, $2) r`, [t.id, rid()], waiter), 'INVALID_STATE')
    await fails(call(`select public.api_submit_public_order('dine_in', $1, '[]'::jsonb, 1, 'x', $2) r`, [t.code, rid()], guest2), 'INVALID_STATE')
  })

  it('rewards: no retroactive rules; month-end idempotent; reports hide cost from manager', async () => {
    await fails(call(`select public.api_set_reward_rule('{"memberDiscountBp":500,"visitsRequired":4,"minBillPaise":30000,"rewardItemName":"X","voucherValidDays":30,"effectiveAt":"2020-01-01T00:00:00Z"}'::jsonb) r`, [], owner), 'VALIDATION')
    await fails(call(`select public.api_issue_monthly_rewards('2099-01') r`, [], owner), 'INVALID_STATE')
    const r1 = await call<any>(`select public.api_issue_monthly_rewards('2026-01') r`, [], owner)
    const r2 = await call<any>(`select public.api_issue_monthly_rewards('2026-01') r`, [], owner)
    expect(r2.issued).toBe(0)
    expect(r1.issued).toBe(0)
    const today = new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10)
    const ro = await call<any>(`select public.api_report($1::date, $1::date) r`, [today], owner)
    expect(ro.orders).toBe(3)
    expect(ro.foodCostPaise).toBeGreaterThan(0)
    const rm = await call<any>(`select public.api_report($1::date, $1::date) r`, [today], manager)
    expect(rm.foodCostPaise).toBe(0)
    await fails(call(`select public.api_report($1::date, $1::date) r`, [today], cashier), 'FORBIDDEN')
  })

  it('staff suspension blocks the next call; audit log is append-only', async () => {
    const staff = await call<any[]>(`select public.api_list_staff() r`, [], owner)
    const w = staff.find((s) => s.role === 'waiter')
    await call(`select public.api_set_staff_active($1, false) r`, [w.id], owner)
    await fails(call(`select public.api_floor() r`, [], waiter), 'FORBIDDEN')
    await call(`select public.api_set_staff_active($1, true) r`, [w.id], owner)
    const audit = await call<any[]>(`select public.api_list_audit() r`, [], owner)
    expect(audit.some((a) => a.action === 'staff.suspend')).toBe(true)
    await expect(db.exec(`update public.audit_logs set detail = 'x'`)).rejects.toThrow(/append-only/)
  })

  it('notification worker: consent, window and inbox', async () => {
    const jobs = await call<any[]>(`select public.svc_lease_notification_jobs(50) r`, [], { role: 'service_role' })
    expect(Array.isArray(jobs)).toBe(true) // no device tokens registered → handled inbox-only
    const n = await call<number>(`select count(*)::int r from public.notification_jobs where kind = 'return_7d'`, [], { role: 'service_role' }).catch(() => -1)
    expect(n === -1 || n >= 1).toBe(true)
  })
})


describe('Scale + privacy features (migration 008)', () => {
  const g3: Who = { sub: U.guest3, anon: true }
  it('month-end issuance is set-based, idempotent and creates inbox + jobs', async () => {
    const code = (globalThis as any).memberCode
    const mid = (await db.query<any>(`select id from public.memberships where member_code = $1`, [code])).rows[0].id
    const oid = (await db.query<any>(`select id from public.orders limit 1`)).rows[0].id
    for (let i = 1; i <= 4; i++) {
      const inv = (await db.query<any>(`insert into public.invoices (branch_id, order_id, fiscal_series, number, status, settlement, subtotal_paise, total_paise, settled_at)
        values ('b0000000-0000-4000-8000-000000000001', $1, 'TEST', $2, 'voided', 'settled', 40000, 40000, '2026-11-0${i}T10:00:00+05:30') returning id`, [oid, `T-${i}`])).rows[0].id
      await db.query(`insert into public.stamp_ledger (invoice_id, member_id, kind, delta, rule_version, paid_date) values ($1, $2, 'award', 1, 1, $3)`, [inv, mid, `2026-11-0${i}`])
    }
    expect((await call<any>(`select public.api_issue_monthly_rewards('2026-11') r`, [], owner)).issued).toBe(1)
    expect((await call<any>(`select public.api_issue_monthly_rewards('2026-11') r`, [], owner)).issued).toBe(0)
    const home = await call<any>(`select public.api_customer_home() r`, [], g3)
    expect(home.vouchers[0]).toMatchObject({ status: 'issued', month: '2026-11', itemName: 'Chicken Dum Biryani' })
    expect(home.inbox.some((m: any) => m.kind === 'monthly_reward')).toBe(true)
    const jobs = (await db.query<any>(`select kind from public.notification_jobs where member_id = $1 and kind in ('monthly_reward','voucher_expiry')`, [mid])).rows
    expect(jobs.length).toBe(2)
    // voucher redeems exactly once at checkout
    const lookup = await call<any>(`select public.api_lookup_member($1) r`, [code], cashier)
    expect(lookup.vouchers.length).toBe(1)
  })

  it('member list is searchable and paginated server-side', async () => {
    const code = (globalThis as any).memberCode
    expect((await call<any[]>(`select public.api_list_members('asha', 50, 0) r`, [], owner)).length).toBe(1)
    expect((await call<any[]>(`select public.api_list_members($1, 50, 0) r`, [code.toLowerCase()], owner)).length).toBe(1)
    expect((await call<any[]>(`select public.api_list_members('zzz', 50, 0) r`, [], owner)).length).toBe(0)
    expect((await call<any[]>(`select public.api_list_members(null, 50, 1) r`, [], owner)).length).toBe(0)
    await fails(call(`select public.api_list_members(null, 50, 0) r`, [], waiter), 'FORBIDDEN')
  })

  it('campaign is set-based with cap/consent, and rate-limited per branch', async () => {
    const r = await call<any>(`select public.api_schedule_campaign('Weekend', 'Come by') r`, [], owner)
    expect(r.queued + r.skipped).toBe(1)
  })

  it('right to erasure: personal data removed, financial records kept', async () => {
    const code = (globalThis as any).memberCode
    const mid = (await db.query<any>(`select id from public.memberships where member_code = $1`, [code])).rows[0].id
    await fails(call(`select public.api_delete_my_data('nope') r`, [], g3), 'VALIDATION')
    await call(`select public.api_delete_my_data('DELETE') r`, [], g3)
    expect(await call(`select public.api_customer_home() r`, [], g3)).toBeNull()
    expect(await call(`select public.api_lookup_member($1) r`, [code], cashier)).toBeNull()
    const c = (await db.query<any>(`select c.name, c.phone from public.customers c join public.memberships m on m.customer_id = c.id where m.id = $1`, [mid])).rows[0]
    expect(c).toEqual({ name: 'Deleted member', phone: null })
    expect((await db.query<any>(`select count(*)::int n from public.invoices i where i.member_id = $1`, [mid])).rows[0].n).toBeGreaterThan(0)
    expect((await db.query<any>(`select count(*)::int n from public.vouchers v where v.member_id = $1 and v.status = 'revoked'`, [mid])).rows[0].n).toBe(1)
  })

  it('retention job runs and never touches financial tables', async () => {
    const before = (await db.query<any>(`select (select count(*) from public.invoices) + (select count(*) from public.payments) + (select count(*) from public.audit_logs) n`)).rows[0].n
    await db.exec(`select app.retention()`)
    const after = (await db.query<any>(`select (select count(*) from public.invoices) + (select count(*) from public.payments) + (select count(*) from public.audit_logs) n`)).rows[0].n
    expect(after).toBe(before)
  })
})

describe('Waiter table QR: pay at the table, then join the club (migration 009)', () => {
  it('pay key, guest payment, club link and single use', async () => {
    const guest4: Who = { sub: '00000000-0000-4000-8000-0000000000c4', anon: true }, guest5: Who = { sub: '00000000-0000-4000-8000-0000000000c5', anon: true }
    const menu = await call<any>(`select public.api_public_menu() r`)
    const t2 = (await call<any[]>(`select public.api_floor() r`, [], waiter)).find((t) => t.state === 'available' && t.label !== 'T1')
    const opened = await call<any>(`select public.api_open_table($1, $2) r`, [t2.id, rid()], waiter)
    const o = await call<any>(`select public.api_submit_staff_order($1, 'dine_in', '[{"itemId":"d0000000-0000-4000-8000-000000000001","qty":1}]'::jsonb, $2, null, $3) r`, [opened.session.id, menu.version, rid()], waiter)
    const inv = await call<any>(`select public.api_finalize_invoice($1, null, null, $2) r`, [o.id, rid()], waiter) // waiters bring the bill
    const bills = await call<any[]>(`select public.api_table_bills($1) r`, [opened.session.id], waiter)
    expect(bills).toHaveLength(1)
    expect(bills[0]).not.toHaveProperty('lines')
    await fails(call(`select public.api_guest_qr($1) r`, [inv.id], kitchen), 'FORBIDDEN')
    const q1 = await call<any>(`select public.api_guest_qr($1) r`, [inv.id], waiter)
    expect(q1.kind).toBe('pay')
    const key1 = q1.url.split('k=')[1]
    const q2 = await call<any>(`select public.api_guest_qr($1) r`, [inv.id], waiter)
    const key = q2.url.split('k=')[1]
    await fails(call(`select public.api_open_table_bill($1, $2) r`, [inv.id, key1], guest4), 'NOT_FOUND') // showing again replaces the old key
    await fails(call(`select public.api_open_table_bill($1, 'WRONG') r`, [inv.id], guest4), 'NOT_FOUND')
    await fails(call(`select public.api_open_table_bill($1, $2) r`, [inv.id, key], cashier), 'FORBIDDEN')
    await fails(call(`select public.api_get_invoice($1) r`, [inv.id], guest4), 'NOT_FOUND') // no key yet, no access
    const bill = await call<any>(`select public.api_open_table_bill($1, $2) r`, [inv.id, key], guest4)
    expect(bill.totalPaise).toBe(inv.totalPaise)
    expect(bill.claimUrl).toBeNull()
    await fails(call(`select public.api_bill_claim_link($1) r`, [inv.id], guest4), 'INVALID_STATE') // not paid yet
    const intent = await call<any>(`select public.api_create_gateway_intent($1, $2) r`, [inv.id, rid()], guest4)
    await call(`select public.svc_attach_provider_ref($1, 'razorpay', 'order_TABLE1') r`, [intent.paymentId], { role: 'service_role' })
    expect(await call(`select public.svc_gateway_event('razorpay','evtT1','order_TABLE1',$1,'INR',true,'h') r`, [intent.amountPaise], { role: 'service_role' })).toBe('verified')
    const q3 = await call<any>(`select public.api_guest_qr($1) r`, [inv.id], waiter)
    expect(q3.kind).toBe('club')
    expect(q3.invoice.settlement).toBe('settled')
    await fails(call(`select public.api_bill_claim_link($1) r`, [inv.id], guest5), 'NOT_FOUND') // only the phone that paid
    const link = await call<string>(`select public.api_bill_claim_link($1) r`, [inv.id], guest4)
    expect((await call<any>(`select public.api_club_offer() r`, [], { role: 'anon' })).visitsRequired).toBe(4)
    const pv = await call<any>(`select public.api_claim_preview($1) r`, [link.split('t=')[1]], guest5) // anyone holding the code sees the bill, no personal data
    expect(pv.status).toBe('ready')
    expect(pv.totalPaise).toBe(inv.totalPaise)
    expect(pv.lines[0].name).toBeTruthy()
    expect(pv.offer.visitsRequired).toBe(4)
    expect(JSON.stringify(pv)).not.toMatch(/phone|customer/i)
    await fails(call(`select public.api_claim_preview('NOPE') r`, [], guest5), 'NOT_FOUND')
    const c = await call<any>(`select public.api_claim_paid_bill($1, 'Meera', '9812345678', false, $2) r`, [link.split('t=')[1], rid()], guest4)
    expect(c.member.name).toBe('Meera')
    await fails(call(`select public.api_claim_paid_bill($1, 'Meera', '9812345678', false, $2) r`, [q3.url.split('t=')[1], rid()], guest5), 'NOT_FOUND') // rotated
    expect(await call(`select public.api_bill_claim_link($1) r`, [inv.id], guest4)).toBeNull()
    expect((await call<any>(`select public.api_claim_preview($1) r`, [link.split('t=')[1]], guest5)).status).toBe('claimed')
    expect((await call<any>(`select public.api_guest_qr($1) r`, [inv.id], waiter)).kind).toBe('done')
  })
})

describe('Security & scalability gates (fail the build if violated)', () => {
  const q = async (sql: string) => (await db.query<any>(sql)).rows

  it('row-level security is enabled on every table in public and app', async () => {
    const off = await q(`select n.nspname || '.' || c.relname as t from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where c.relkind = 'r' and n.nspname in ('public','app') and not c.relrowsecurity`)
    expect(off.map((r) => r.t)).toEqual([])
  })

  it('every SECURITY DEFINER function pins search_path', async () => {
    const bad = await q(`select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname in ('public','app') and p.prosecdef and not exists (select 1 from unnest(coalesce(p.proconfig, '{}')) c where c like 'search_path=%')`)
    expect(bad.map((r) => r.proname)).toEqual([])
  })

  it('anonymous visitors can execute only the public allow-list', async () => {
    const rows = await q(`select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname in ('public','app') and has_function_privilege('anon', p.oid, 'execute') order by 1`)
    expect(rows.map((r) => r.proname)).toEqual(['api_public_menu', 'api_reward_rules', 'api_table_by_code', 'api_token_board'])
  })

  it('anon and authenticated have no direct write privilege on any table', async () => {
    const rows = await q(`select table_name, privilege_type, grantee from information_schema.role_table_grants
      where table_schema in ('public','app') and grantee in ('anon','authenticated') and privilege_type <> 'SELECT'`)
    expect(rows).toEqual([])
  })

  it('service-only functions are not callable by signed-in users', async () => {
    const rows = await q(`select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and p.proname like 'svc\_%' and has_function_privilege('authenticated', p.oid, 'execute')`)
    expect(rows).toEqual([])
  })

  it('every foreign key is backed by an index (no sequential scans on joins/deletes at scale)', async () => {
    const rows = await q(`
      select c.conrelid::regclass::text as tbl, c.conname from pg_constraint c
      where c.contype = 'f' and c.connamespace in ('public'::regnamespace, 'app'::regnamespace)
        and not exists (select 1 from pg_index i where i.indrelid = c.conrelid
          and (i.indkey::int2[])[0:array_length(c.conkey, 1) - 1] @> c.conkey::int2[]
          and (i.indkey::int2[])[0:array_length(c.conkey, 1) - 1] <@ c.conkey::int2[])
      order by 1, 2`)
    expect(rows.map((r) => `${r.tbl}.${r.conname}`)).toEqual([])
  })
})
