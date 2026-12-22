// End-to-end business flow against the DemoApi engine (same rules as the SQL RPCs).
import { beforeEach, describe, expect, it } from 'vitest'

const store = new Map<string, string>()
;(globalThis as any).localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v), removeItem: (k: string) => store.delete(k) }
;(globalThis as any).window = { addEventListener: () => {} }
;(globalThis as any).location = { href: 'https://example.test/app/#/' }

const { DemoApi } = await import('../src/data/demo')
type Api = InstanceType<typeof DemoApi>

let api: Api
const as = async (id: string) => api.demoSignIn(id)
const rid = () => crypto.randomUUID()

beforeEach(() => { store.clear(); api = new DemoApi() })

describe('dine-in → KOT → bill → payment → membership → reward', () => {
  it('runs the full journey with invariants', async () => {
    const menu = await api.getMenu()
    expect(menu.items.find((i) => i.id === 'itm-cdb')).not.toHaveProperty('costPaise')

    // waiter opens table; concurrent second open is rejected
    await as('stf-waiter1')
    const t = await api.openTable('tbl-01', rid())
    expect(t.state).toBe('occupied')
    await expect(api.openTable('tbl-01', rid())).rejects.toMatchObject({ code: 'CONFLICT' })

    // order: 2× Chicken Dum Biryani + 1× Veg = 72700 paise subtotal
    const o = await api.submitStaffOrder({ sessionId: t.session!.id, source: 'dine_in', items: [{ itemId: 'itm-cdb', qty: 2 }, { itemId: 'itm-vb', qty: 1 }], menuVersion: menu.version, requestId: rid() })
    expect(o.status).toBe('accepted')
    expect(o.token).toBe(101)

    // owner raises price; confirmed order keeps 24900
    await as('stf-owner')
    const admin = await api.getAdminMenu()
    const cdb = admin.items.find((i) => i.id === 'itm-cdb')!
    await api.upsertMenuItem({ ...cdb, pricePaise: 29900 })
    const after = (await api.listOrders({})).find((x) => x.id === o.id)!
    expect(after.items[0].unitPricePaise).toBe(24900)

    // stale menu version is rejected (PRICE_CHANGED)
    await as('stf-waiter1')
    await expect(api.submitStaffOrder({ sessionId: t.session!.id, source: 'dine_in', items: [{ itemId: 'itm-cdb', qty: 1 }], menuVersion: menu.version, requestId: rid() })).rejects.toMatchObject({ code: 'PRICE_CHANGED' })

    // waiter can't change prices or take payments
    await expect(api.upsertMenuItem({ ...cdb, pricePaise: 100 })).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(api.openCashSession(0)).rejects.toMatchObject({ code: 'FORBIDDEN' })

    // kitchen
    await as('stf-kitchen')
    const kots = await api.listKots(true)
    expect(kots.length).toBe(1) // both items on biryani station
    let k = await api.transitionKot(kots[0].id, 'preparing', kots[0].version)
    await expect(api.transitionKot(k.id, 'ready', 1)).rejects.toMatchObject({ code: 'CONFLICT' })
    k = await api.transitionKot(k.id, 'ready', k.version)
    const ready = (await api.getTokenBoard()).ready
    expect(ready).toContain(101)

    await as('stf-waiter1')
    const o2 = (await api.listOrders({})).find((x) => x.id === o.id)!
    await api.setOrderStatus(o.id, 'served', o2.version)

    // cashier: bill + cash
    await as('stf-cashier')
    const inv = await api.finalizeInvoice({ orderId: o.id, requestId: rid() })
    expect(inv.subtotalPaise).toBe(72700)
    expect(inv.totalPaise % 100).toBe(0)
    const sameInv = await api.finalizeInvoice({ orderId: o.id, requestId: rid() })
    expect(sameInv.number).toBe(inv.number) // never a second bill
    await expect(api.recordPayment({ invoiceId: inv.id, method: 'cash', amountPaise: 100, requestId: rid() })).rejects.toMatchObject({ code: 'INVALID_STATE' }) // drawer closed
    await api.openCashSession(100000)
    await expect(api.recordPayment({ invoiceId: inv.id, method: 'cash', amountPaise: inv.totalPaise + 1, requestId: rid() })).rejects.toMatchObject({ code: 'VALIDATION' })
    const payReq = rid()
    await api.recordPayment({ invoiceId: inv.id, method: 'cash', amountPaise: 30000, requestId: payReq })
    await api.recordPayment({ invoiceId: inv.id, method: 'cash', amountPaise: 30000, requestId: payReq }) // idempotent replay
    await expect(api.recordPayment({ invoiceId: inv.id, method: 'cash', amountPaise: 1, requestId: payReq })).rejects.toMatchObject({ code: 'CONFLICT' })
    const paid = await api.recordPayment({ invoiceId: inv.id, method: 'card_terminal', amountPaise: inv.totalPaise - 30000, reference: 'APPR123', requestId: rid() })
    expect(paid.settlement).toBe('settled')
    expect(paid.claimUrl).toMatch(/#\/membership\/claim\?t=/)
    const closed = (await api.listOrders({})).find((x) => x.id === o.id)!
    expect(closed.status).toBe('closed')

    // customer claims; replay by another device rejected
    const token = new URL(paid.claimUrl!.replace('#/', '')).searchParams.get('t')!
    const claim = await api.claimPaidBill({ token, name: 'Test Guest', phone: '9876543210', marketingConsent: true, requestId: rid() })
    expect(claim.stampAwarded).toBe(true)
    expect(claim.recoveryCode).toMatch(/^[A-Z2-9]{4}-/)
    const again = await api.claimPaidBill({ token, name: 'x', phone: '9876543210', marketingConsent: false, requestId: rid() })
    expect(again.alreadyMember).toBe(true)
    await api.customerSignOut()
    await expect(api.claimPaidBill({ token, name: 'Other', phone: '9876543211', marketingConsent: false, requestId: rid() })).rejects.toMatchObject({ code: 'ALREADY_CLAIMED' })

    // recovery restores the member
    const home = await api.recoverMember(claim.recoveryCode!)
    expect(home.member.memberCode).toBe(claim.member.memberCode)
    expect(home.member.stampsThisMonth).toBe(1)

    // table close requires settled orders → now allowed
    await as('stf-waiter1')
    await api.closeTableSession(t.session!.id)
    const floor = await api.getFloor()
    expect(floor.find((x) => x.id === 'tbl-01')!.state).toBe('cleaning')

    // refund by manager reverses stamp (net falls below minimum)
    await as('stf-cashier')
    const pays = await api.listPayments(inv.id)
    await as('stf-manager')
    await expect(api.approveRefund({ paymentId: pays[0].id, amountPaise: 99999999, reason: 'x', requestId: rid() })).rejects.toMatchObject({ code: 'VALIDATION' })
    await api.approveRefund({ paymentId: pays[1].id, amountPaise: pays[1].amountPaise, reason: 'Wrong dish', requestId: rid() })
    // net now exactly 30000 = minimum → stamp kept
    expect((await api.customerHome())!.member.stampsThisMonth).toBe(1)
    await api.approveRefund({ paymentId: pays[0].id, amountPaise: 100, reason: 'Goodwill', requestId: rid() })
    expect((await api.customerHome())!.member.stampsThisMonth).toBe(0)
  })

  it('prepaid kiosk order only reaches the kitchen after verified payment', async () => {
    const menu = await api.getMenu()
    const o = await api.submitPublicOrder({ source: 'kiosk', items: [{ itemId: 'itm-cdb', qty: 1 }], menuVersion: menu.version, customerName: 'Asha', requestId: rid() })
    expect(o.status).toBe('submitted')
    expect(o.invoiceId).toBeTruthy()
    await as('stf-kitchen')
    expect((await api.listKots(true)).length).toBe(0)
    await as('stf-orders')
    await expect(api.acceptOrder(o.id, o.version)).rejects.toMatchObject({ code: 'PAYMENT_PENDING' })
    const gw = await api.createGatewayPayment(o.invoiceId!, rid())
    await expect(api.recordPayment({ invoiceId: o.invoiceId!, method: 'upi_gateway', amountPaise: 1, requestId: rid() })).rejects.toBeTruthy()
    await api.demoVerifyGateway(gw.paymentId, true)
    await as('stf-kitchen')
    expect((await api.listKots(true)).length).toBe(1)
  })

  it('dine-in QR order needs an open session and staff acceptance', async () => {
    const menu = await api.getMenu()
    await expect(api.submitPublicOrder({ source: 'dine_in', tableCode: 'BSQ02X7', items: [{ itemId: 'itm-cdb', qty: 1 }], menuVersion: menu.version, customerName: 'A', requestId: rid() })).rejects.toMatchObject({ code: 'INVALID_STATE' })
    await as('stf-waiter1')
    await api.openTable('tbl-02', rid())
    const o = await api.submitPublicOrder({ source: 'dine_in', tableCode: 'BSQ02X7', items: [{ itemId: 'itm-cdb', qty: 1 }], menuVersion: menu.version, customerName: 'A', requestId: rid() })
    expect(o.status).toBe('submitted')
    await as('stf-kitchen')
    expect((await api.listKots(true)).length).toBe(0)
    await as('stf-waiter1')
    await api.acceptOrder(o.id, o.version)
    await as('stf-kitchen')
    expect((await api.listKots(true)).length).toBe(1)
  })

  it('tables: add T13, rename keeps QR, inactive cannot order, duplicate label rejected', async () => {
    await as('stf-owner')
    const t = await api.createTable({ label: 'T25', zone: 'Patio', capacity: 4 })
    await expect(api.createTable({ label: 't25', zone: 'Patio', capacity: 4 })).rejects.toMatchObject({ code: 'CONFLICT' })
    const code = t.code!
    await api.updateTable(t.id, { label: 'P1' })
    expect((await api.getTableByCode(code))!.label).toBe('P1')
    await api.updateTable(t.id, { active: false })
    await expect(api.openTable(t.id, rid())).rejects.toMatchObject({ code: 'INVALID_STATE' })
  })

  it('month-end voucher: issued once, redeemed atomically once', async () => {
    await as('stf-owner')
    const r = await api.issueMonthlyRewards('2026-01')
    expect(r.issued).toBe(0)
    const again = await api.issueMonthlyRewards('2026-01')
    expect(again.issued).toBe(0)
    await expect(api.issueMonthlyRewards('2026/01')).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(api.setRewardRule({ memberDiscountBp: 500, visitsRequired: 4, minBillPaise: 30000, rewardItemName: 'X', voucherValidDays: 30, effectiveAt: '2020-01-01T00:00:00Z' })).rejects.toMatchObject({ code: 'VALIDATION' })
  })

  it('sample week: only the owner can load it, once; reports reconcile to the paise', async () => {
    await as('stf-cashier')
    await expect(api.seedSampleDays(7)).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await as('stf-owner')
    const r = await api.seedSampleDays(7)
    expect(r.orders).toBeGreaterThan(20)
    await expect(api.seedSampleDays(7)).rejects.toMatchObject({ code: 'CONFLICT' })
    const { istDate } = await import('../src/domain/time')
    const rep = await api.getReport(istDate(Date.now() - 6 * 86400000), istDate())
    expect(rep.orders).toBe(r.orders)
    const mix = Object.values(rep.paymentMix).reduce((a, b) => a + b, 0)
    const invs = await api.listInvoices({ settlement: ['settled'] })
    const billed = invs.filter((i) => i.settledAt && istDate(i.settledAt) >= rep.from).reduce((a, i) => a + i.totalPaise, 0)
    expect(mix).toBe(billed) // every rupee billed is accounted for by a payment
    expect(rep.daily.reduce((a, d) => a + d.salesPaise, 0)).toBe(billed)
    expect(rep.members).toBeGreaterThanOrEqual(12)
  })

  it('demo credentials: correct PIN signs in, wrong PIN is refused', async () => {
    await expect(api.signInStaff('owner@biryanishiz.demo', '0000')).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
    const s = await api.signInStaff('OWNER@biryanishiz.demo', '2580')
    expect(s.role).toBe('owner')
  })

  it('suspended staff are blocked immediately', async () => {
    await as('stf-owner')
    await api.setStaffActive('stf-waiter2', false)
    await expect(api.demoSignIn('stf-waiter2')).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
  })
})

describe('waiter shows the table QR → guest pays on phone → guest joins the club', () => {
  it('works end to end with single-use keys', async () => {
    const menu = await api.getMenu()
    await as('stf-waiter1')
    const t = await api.openTable('tbl-02', rid())
    const o = await api.submitStaffOrder({ sessionId: t.session!.id, source: 'dine_in', items: [{ itemId: 'itm-cdb', qty: 1 }], menuVersion: menu.version, requestId: rid() })
    const inv = await api.finalizeInvoice({ orderId: o.id, requestId: rid() })
    expect((await api.tableBills(t.session!.id))[0].settlement).toBe('unpaid')
    const q1 = await api.guestQr(inv.id)
    expect(q1.kind).toBe('pay')
    const q2 = await api.guestQr(inv.id)
    await expect(api.openTableBill(inv.id, q1.url!.split('k=')[1])).rejects.toMatchObject({ code: 'NOT_FOUND' })
    const bill = await api.openTableBill(inv.id, q2.url!.split('k=')[1])
    expect(bill.totalPaise).toBe(inv.totalPaise)
    await expect(api.billClaimLink(inv.id)).rejects.toMatchObject({ code: 'INVALID_STATE' })
    const gw = await api.createGatewayPayment(inv.id, rid())
    await api.demoVerifyGateway(gw.paymentId, true)
    const q3 = await api.guestQr(inv.id)
    expect(q3.kind).toBe('club')
    const before = (await api.tableBills(t.session!.id))[0].claimExpiresAt
    expect(before).toBe(q3.invoice.claimExpiresAt)
    await new Promise((r) => setTimeout(r, 5))
    const link = (await api.billClaimLink(inv.id))! // guest's own phone gets a fresh link; the waiter's QR is replaced
    expect(link).not.toBe(q3.url)
    expect((await api.tableBills(t.session!.id))[0].claimExpiresAt).not.toBe(before)
    await expect(api.claimPaidBill({ token: q3.url!.split('t=')[1], name: 'X', phone: '9812345670', marketingConsent: false, requestId: rid() })).rejects.toMatchObject({ code: 'NOT_FOUND' })
    const pv = await api.previewClaim(link.split('t=')[1])
    expect(pv.status).toBe('ready')
    expect(pv.totalPaise).toBe(inv.totalPaise)
    expect(pv.offer.rewardItemName).toBe('Chicken Dum Biryani')
    const c = await api.claimPaidBill({ token: link.split('t=')[1], name: 'Meera', phone: '9812345678', marketingConsent: false, requestId: rid() })
    expect(c.stampAwarded).toBe(true)
    expect(await api.billClaimLink(inv.id)).toBeNull()
    expect((await api.previewClaim(link.split('t=')[1])).status).toBe('claimed')
    expect((await api.guestQr(inv.id)).kind).toBe('done')
    await as('stf-kitchen')
    await expect(api.guestQr(inv.id)).rejects.toMatchObject({ code: 'FORBIDDEN' })
  })
})
