/**
 * DemoApi — a browser-local fixture engine used ONLY when Supabase is not configured.
 * It implements the same rules as the Postgres RPCs (permissions, state machines, paise billing,
 * idempotency, loyalty) so every screen can be exercised. It is not a production backend:
 * data lives in this browser's localStorage and is never shared between devices.
 */
import type { Api } from './api'
import type {
  AdminMenuItem, AuditEntry, CashSession, Category, ClaimResult, CustomerHome, FloorTable, InboxMessage, Invoice, Kot, KotItem,
  Member, Menu, NewOrderLine, Order, OrderItem, OrderSource, Payment, PaymentMethod, PriceVersion, PrintJob, Report, RewardRule,
  Role, StaffProfile, Station, Table, TableSession, TableState, Voucher, TableBill, GuestQr, ClaimPreview, ClubOffer,
} from './types'
import { BRANCH_ID, DEMO_PINS, SEED_CATEGORIES, SEED_ITEMS, SEED_STAFF, SEED_TABLES } from './seed'
import { DomainError, assertTransition, canKot, canOrder, type KotStatus, type OrderStatus } from '../domain/states'
import { can, type Permission } from '../domain/permissions'
import { calculateBill, settlementOf } from '../domain/billing'
import { DEFAULT_RULE, decideStamp, maskPhone, monthlyRewardEligible, normalisePhone, qualifyingVisits, randomCode, ruleAt, sha256Hex, type StampRecord } from '../domain/loyalty'
import { addDays, istDate, istMonth } from '../domain/time'
import { checkSend } from '../domain/notifications'

const KEY = 'bsos-demo-v1'
const CUSTOMER_KEY = 'bsos-demo-customer'
const STAFF_KEY = 'bsos-demo-staff'

interface DbMember { id: string; name: string; phone: string | null; deletedAt?: string | null; memberCode: string; createdAt: string; marketingConsent: boolean; recoveryHash: string; deviceSecretHash: string }
interface DbInvoice extends Omit<Invoice, 'claimUrl' | 'memberName' | 'claimed' | 'paidPaise' | 'refundedPaise' | 'settlement'> { claimTokenHash: string | null; claimExpiresAt: string | null; claimUsedAt: string | null; settlement: Invoice['settlement']; billKeyHash?: string | null; billKeyExpiresAt?: string | null }
interface DbInbox extends InboxMessage { memberId: string }

interface DB {
  menuVersion: number
  categories: Category[]
  items: AdminMenuItem[]
  priceHistory: PriceVersion[]
  tables: (Table & { needsCleaning: boolean; code: string })[]
  sessions: TableSession[]
  orders: Order[]
  kots: Kot[]
  invoices: DbInvoice[]
  payments: Payment[]
  members: DbMember[]
  stamps: StampRecord[]
  vouchers: Voucher[]
  inbox: DbInbox[]
  rules: RewardRule[]
  staff: StaffProfile[]
  audit: AuditEntry[]
  printJobs: PrintJob[]
  cash: CashSession[]
  tokenCounter: Record<string, number>
  invoiceCounter: Record<string, number>
  idem: Record<string, { hash: string; result: unknown }>
  campaignsSent: { memberId: string; at: string }[]
}

function fresh(): DB {
  return {
    menuVersion: 1,
    categories: SEED_CATEGORIES,
    items: SEED_ITEMS,
    priceHistory: SEED_ITEMS.map((i) => ({ itemId: i.id, itemName: i.name, oldPaise: null, newPaise: i.pricePaise, at: '2026-01-01T00:00:00Z', by: 'seed' })),
    tables: SEED_TABLES.map((t) => ({ ...t, needsCleaning: false, code: t.id.replace('tbl-', 'BSQ') + 'X7' })),
    sessions: [], orders: [], kots: [], invoices: [], payments: [], members: [], stamps: [], vouchers: [], inbox: [],
    rules: [DEFAULT_RULE], staff: SEED_STAFF, audit: [], printJobs: [], cash: [], tokenCounter: {}, invoiceCounter: {}, idem: {}, campaignsSent: [],
  }
}

const uid = () => crypto.randomUUID()
const now = () => new Date().toISOString()
const clone = <T,>(x: T): T => JSON.parse(JSON.stringify(x))

function safeGet(key: string): string | null {
  try { return localStorage.getItem(key) } catch { return null }
}
function safeSet(key: string, v: string | null) {
  try { if (v === null) localStorage.removeItem(key); else localStorage.setItem(key, v) } catch { /* storage unavailable */ }
}

function fiscalSeries(at: string): string {
  const d = istDate(at)
  const y = Number(d.slice(0, 4))
  const m = Number(d.slice(5, 7))
  const start = m >= 4 ? y : y - 1
  return `BS/${start}-${String((start + 1) % 100).padStart(2, '0')}`
}

export class DemoApi implements Api {
  mode = 'demo' as const
  private db: DB
  private listeners = new Set<() => void>()
  private channel: BroadcastChannel | null = null

  constructor() {
    const raw = safeGet(KEY)
    this.db = raw ? { ...fresh(), ...JSON.parse(raw) } : fresh()
    for (const st of this.db.staff) if (st.email?.endsWith('@example.test')) st.email = st.email.replace('@example.test', '@biryanishiz.demo')
    try {
      this.channel = new BroadcastChannel('bsos-demo')
      this.channel.onmessage = () => this.reload()
    } catch { this.channel = null }
    window.addEventListener('storage', (e) => { if (e.key === KEY) this.reload() })
  }

  private reload() {
    const raw = safeGet(KEY)
    if (raw) this.db = { ...fresh(), ...JSON.parse(raw) }
    this.listeners.forEach((l) => l())
  }

  private save() {
    safeSet(KEY, JSON.stringify(this.db))
    this.channel?.postMessage('changed')
    this.listeners.forEach((l) => l())
  }

  resetDemo() {
    this.db = fresh()
    safeSet(CUSTOMER_KEY, null)
    this.save()
  }

  subscribe(cb: () => void) {
    this.listeners.add(cb)
    return () => { this.listeners.delete(cb) }
  }

  // ---------- identity ----------
  private actor(): StaffProfile | null {
    const id = safeGet(STAFF_KEY)
    const s = this.db.staff.find((x) => x.id === id)
    return s && s.active ? s : null
  }
  private require(p: Permission): StaffProfile {
    const a = this.actor()
    if (!a) throw new DomainError('UNAUTHORIZED', 'Please sign in')
    if (!a.active) throw new DomainError('FORBIDDEN', 'Account suspended')
    if (!can(a.role, p)) throw new DomainError('FORBIDDEN', `Your role (${a.role}) cannot do this`)
    return a
  }
  private audit(actor: string, action: string, detail: string) {
    this.db.audit.unshift({ id: uid(), at: now(), actor, action, detail })
    if (this.db.audit.length > 500) this.db.audit.length = 500
  }
  private idem<T>(key: string, body: unknown, fn: () => T): T {
    const hash = JSON.stringify(body)
    const hit = this.db.idem[key]
    if (hit) {
      if (hit.hash !== hash) throw new DomainError('CONFLICT', 'Request ID reused with a different payload')
      return clone(hit.result) as T
    }
    const result = fn()
    this.db.idem[key] = { hash, result: clone(result) }
    return result
  }

  async currentStaff() { return this.actor() }
  async demoStaff() { return this.db.staff.filter((s) => s.active) }
  async demoSignIn(staffId: string) {
    const s = this.db.staff.find((x) => x.id === staffId && x.active)
    if (!s) throw new DomainError('UNAUTHORIZED', 'Unknown or suspended staff account')
    safeSet(STAFF_KEY, s.id)
    this.audit(s.name, 'auth.sign_in', 'Demo sign-in')
    this.save()
    return s
  }
  async signInStaff(email: string, password: string) {
    const s = this.db.staff.find((x) => x.email?.toLowerCase() === email.trim().toLowerCase())
    if (!s || DEMO_PINS[s.id] === undefined || DEMO_PINS[s.id] !== password.trim()) throw new DomainError('UNAUTHORIZED', 'Email or PIN is not right')
    if (!s.active) throw new DomainError('FORBIDDEN', 'This account is suspended')
    return this.demoSignIn(s.id)
  }
  async signOut() { safeSet(STAFF_KEY, null); this.listeners.forEach((l) => l()) }

  // ---------- public ----------
  async getMenu(): Promise<Menu> {
    return {
      version: this.db.menuVersion,
      categories: clone(this.db.categories).sort((a, b) => a.sort - b.sort),
      items: this.db.items.filter((i) => i.published).map(({ costPaise: _c, published: _p, ...pub }) => clone(pub)),
    }
  }
  async getTableByCode(code: string) {
    const t = this.db.tables.find((x) => x.code === code || x.id === code)
    if (!t) return null
    return { id: t.id, label: t.label, active: t.active, hasOpenSession: this.db.sessions.some((s) => s.tableId === t.id && s.status === 'open') }
  }
  async getTokenBoard() {
    const today = istDate()
    const os = this.db.orders.filter((o) => o.businessDate === today)
    return {
      preparing: os.filter((o) => ['accepted', 'preparing'].includes(o.status)).map((o) => o.token),
      ready: os.filter((o) => o.status === 'ready').map((o) => o.token),
    }
  }

  // ---------- orders core ----------
  private nextToken(): number {
    const d = istDate()
    this.db.tokenCounter[d] = (this.db.tokenCounter[d] ?? 100) + 1
    return this.db.tokenCounter[d]
  }
  private buildItems(lines: NewOrderLine[], menuVersion: number): OrderItem[] {
    if (!lines.length) throw new DomainError('VALIDATION', 'Add at least one item')
    if (menuVersion !== this.db.menuVersion) throw new DomainError('PRICE_CHANGED', 'The menu was updated. Please review prices and confirm again.')
    return lines.map((l) => {
      const m = this.db.items.find((i) => i.id === l.itemId && i.published)
      if (!m) throw new DomainError('VALIDATION', 'Item no longer on the menu')
      if (!m.available) throw new DomainError('VALIDATION', `${m.name} is sold out`)
      if (!Number.isInteger(l.qty) || l.qty < 1 || l.qty > 50) throw new DomainError('VALIDATION', 'Quantity must be 1–50')
      return { id: uid(), itemId: m.id, name: m.name, qty: l.qty, unitPricePaise: m.pricePaise, taxRateBp: m.taxRateBp, station: m.station, note: (l.note ?? '').slice(0, 140), cancelled: false }
    })
  }
  private createKots(order: Order, items: OrderItem[], cancelledItems: OrderItem[] = []) {
    const byStation = new Map<Station, KotItem[]>()
    for (const i of items) byStation.set(i.station, [...(byStation.get(i.station) ?? []), { name: i.name, qty: i.qty, note: i.note, cancelled: false }])
    for (const i of cancelledItems) byStation.set(i.station, [...(byStation.get(i.station) ?? []), { name: i.name, qty: i.qty, note: 'CANCELLED', cancelled: true }])
    for (const [station, kitems] of byStation) {
      const revision = this.db.kots.filter((k) => k.orderId === order.id && k.station === station).length + 1
      this.db.kots.push({ id: uid(), orderId: order.id, token: order.token, tableLabel: order.tableLabel, source: order.source, revision, station, status: 'queued', version: 1, items: kitems, createdAt: now() })
      this.queuePrint('kot', order.id)
    }
  }
  private queuePrint(kind: PrintJob['kind'], refId: string) {
    const copies = this.db.printJobs.filter((p) => p.kind === kind && p.refId === refId).length
    const job: PrintJob = { id: uid(), kind, refId, status: 'queued', copies, at: now() }
    this.db.printJobs.unshift(job)
    if (this.db.printJobs.length > 200) this.db.printJobs.length = 200
    return job
  }
  private setOrder(o: Order, target: OrderStatus) {
    assertTransition(canOrder(o.status, target), 'Order', o.status, target)
    o.status = target
    o.version += 1
  }
  private recomputeOrderFromKots(o: Order) {
    const ks = this.db.kots.filter((k) => k.orderId === o.id && k.status !== 'cancelled' && k.items.some((i) => !i.cancelled))
    if (!ks.length) return
    if (ks.every((k) => k.status === 'ready')) { if (canOrder(o.status, 'ready')) this.setOrder(o, 'ready') }
    else if (ks.some((k) => k.status === 'preparing' || k.status === 'ready')) { if (o.status === 'accepted') this.setOrder(o, 'preparing') }
  }
  private acceptInternal(o: Order, actor: string) {
    this.setOrder(o, 'accepted')
    this.createKots(o, o.items.filter((i) => !i.cancelled))
    this.audit(actor, 'order.accept', `Token ${o.token}`)
  }

  async submitPublicOrder(args: { source: OrderSource; tableCode?: string; items: NewOrderLine[]; menuVersion: number; customerName: string; requestId: string }) {
    const res = this.idem(`public:${args.requestId}`, args, () => {
      const name = args.customerName.trim().slice(0, 60)
      if (!name) throw new DomainError('VALIDATION', 'Please enter your name')
      let sessionId: string | null = null
      let table: DB['tables'][number] | undefined
      if (args.source === 'dine_in') {
        table = this.db.tables.find((t) => t.code === args.tableCode || t.id === args.tableCode)
        if (!table || !table.active) throw new DomainError('INVALID_STATE', 'This table is not taking orders')
        const s = this.db.sessions.find((x) => x.tableId === table!.id && x.status === 'open')
        if (!s) throw new DomainError('INVALID_STATE', 'Please ask a waiter to open your table first')
        sessionId = s.id
      } else if (args.source !== 'kiosk' && args.source !== 'pickup') {
        throw new DomainError('VALIDATION', 'Unsupported order type')
      }
      const items = this.buildItems(args.items, args.menuVersion)
      const order: Order = {
        id: uid(), token: this.nextToken(), businessDate: istDate(), source: args.source, status: 'submitted', version: 1,
        sessionId, tableId: table?.id ?? null, tableLabel: table?.label ?? null, customerName: name, createdBy: null, createdAt: now(),
        items, invoiceId: null, prepaid: args.source !== 'dine_in',
      }
      this.db.orders.push(order)
      if (order.prepaid) this.finalizeCore(order, undefined, undefined, 'customer')
      this.audit('customer', 'order.submit', `Token ${order.token} (${order.source})`)
      return order
    })
    this.save()
    return clone(res)
  }
  async getPublicOrder(orderId: string) {
    const o = this.db.orders.find((x) => x.id === orderId)
    return o ? clone(o) : null
  }

  // ---------- floor ----------
  private tableState(t: DB['tables'][number]): { state: TableState; session: TableSession | null; count: number; pending: number } {
    if (!t.active) return { state: 'inactive', session: null, count: 0, pending: 0 }
    const session = this.db.sessions.find((s) => s.tableId === t.id && s.status === 'open') ?? null
    if (!session) return { state: t.needsCleaning ? 'cleaning' : 'available', session: null, count: 0, pending: 0 }
    const os = this.db.orders.filter((o) => o.sessionId === session.id && o.status !== 'cancelled')
    const invs = os.map((o) => this.db.invoices.find((i) => i.id === o.invoiceId)).filter(Boolean) as DbInvoice[]
    const pending = invs.filter((i) => i.settlement !== 'settled').reduce((a, i) => a + i.totalPaise - this.paidFor(i.id), 0)
    let state: TableState = 'occupied'
    if (invs.some((i) => i.settlement !== 'settled')) state = 'billing'
    else if (os.some((o) => o.status === 'ready')) state = 'ready'
    else if (os.some((o) => ['accepted', 'preparing', 'submitted'].includes(o.status))) state = 'preparing'
    return { state, session, count: os.filter((o) => o.status !== 'closed').length, pending }
  }
  async getFloor(): Promise<FloorTable[]> {
    this.require('floor.view')
    return this.db.tables.map((t) => {
      const st = this.tableState(t)
      const { needsCleaning: _n, code: _c, ...rest } = t
      return clone({ ...rest, session: st.session, state: st.state, openOrderCount: st.count, pendingTotalPaise: st.pending })
    })
  }
  async openTable(tableId: string, requestId: string) {
    const a = this.require('table.open')
    this.idem(`open:${a.id}:${requestId}`, { tableId }, () => {
      const t = this.db.tables.find((x) => x.id === tableId)
      if (!t) throw new DomainError('NOT_FOUND', 'Table not found')
      if (!t.active) throw new DomainError('INVALID_STATE', 'Table is inactive')
      if (this.db.sessions.some((s) => s.tableId === tableId && s.status === 'open')) throw new DomainError('CONFLICT', `${t.label} already has an open session`)
      t.needsCleaning = false
      const s: TableSession = { id: uid(), tableId, status: 'open', openedAt: now(), openedBy: a.name }
      this.db.sessions.push(s)
      this.audit(a.name, 'table.open', t.label)
      return s.id
    })
    this.save()
    return (await this.getFloor()).find((f) => f.id === tableId)!
  }
  async closeTableSession(sessionId: string) {
    const a = this.require('table.close')
    const s = this.db.sessions.find((x) => x.id === sessionId && x.status === 'open')
    if (!s) throw new DomainError('NOT_FOUND', 'Session not open')
    const os = this.db.orders.filter((o) => o.sessionId === s.id)
    const blocking = os.filter((o) => !['closed', 'cancelled'].includes(o.status))
    if (blocking.length) throw new DomainError('INVALID_STATE', 'Settle or cancel all orders before closing the table')
    s.status = 'closed'
    const t = this.db.tables.find((x) => x.id === s.tableId)!
    t.needsCleaning = true
    this.audit(a.name, 'table.close', t.label)
    this.save()
  }
  async markTableClean(tableId: string) {
    const a = this.require('table.open')
    const t = this.db.tables.find((x) => x.id === tableId)
    if (!t) throw new DomainError('NOT_FOUND', 'Table not found')
    t.needsCleaning = false
    this.audit(a.name, 'table.cleaned', t.label)
    this.save()
  }

  async submitStaffOrder(args: { sessionId?: string; source: OrderSource; items: NewOrderLine[]; menuVersion: number; customerName?: string; requestId: string }) {
    const a = this.require('order.create')
    if (args.source === 'dine_in' && !['owner', 'manager', 'waiter'].includes(a.role)) throw new DomainError('FORBIDDEN', 'Only floor staff take dine-in orders')
    const res = this.idem(`order:${a.id}:${args.requestId}`, args, () => {
      const items = this.buildItems(args.items, args.menuVersion)
      if (args.source === 'dine_in') {
        const s = this.db.sessions.find((x) => x.id === args.sessionId && x.status === 'open')
        if (!s) throw new DomainError('INVALID_STATE', 'Open the table first')
        const t = this.db.tables.find((x) => x.id === s.tableId)!
        const existing = this.db.orders.find((o) => o.sessionId === s.id && !o.invoiceId && !['closed', 'cancelled', 'submitted'].includes(o.status))
        if (existing) {
          existing.items.push(...items)
          if (existing.status === 'ready' || existing.status === 'served') this.setOrder(existing, 'preparing')
          else existing.version += 1
          this.createKots(existing, items)
          this.audit(a.name, 'order.add_items', `Token ${existing.token}: +${items.length} line(s)`)
          return existing
        }
        const order: Order = { id: uid(), token: this.nextToken(), businessDate: istDate(), source: 'dine_in', status: 'submitted', version: 1, sessionId: s.id, tableId: t.id, tableLabel: t.label, customerName: null, createdBy: a.name, createdAt: now(), items, invoiceId: null, prepaid: false }
        this.db.orders.push(order)
        this.acceptInternal(order, a.name)
        return order
      }
      const order: Order = { id: uid(), token: this.nextToken(), businessDate: istDate(), source: args.source, status: 'submitted', version: 1, sessionId: null, tableId: null, tableLabel: null, customerName: args.customerName?.trim() || null, createdBy: a.name, createdAt: now(), items, invoiceId: null, prepaid: false }
      this.db.orders.push(order)
      this.acceptInternal(order, a.name)
      return order
    })
    this.save()
    return clone(res)
  }
  async listOrders(filter?: { statuses?: OrderStatus[]; sources?: OrderSource[]; date?: string }) {
    const a = this.actor()
    if (!a) throw new DomainError('UNAUTHORIZED', 'Please sign in')
    let os = this.db.orders
    if (filter?.statuses) os = os.filter((o) => filter.statuses!.includes(o.status))
    if (filter?.sources) os = os.filter((o) => filter.sources!.includes(o.source))
    if (filter?.date) os = os.filter((o) => o.businessDate === filter.date)
    return clone(os).sort((x, y) => y.createdAt.localeCompare(x.createdAt))
  }
  async acceptOrder(orderId: string, expectedVersion: number) {
    const a = this.require('order.accept')
    const o = this.db.orders.find((x) => x.id === orderId)
    if (!o) throw new DomainError('NOT_FOUND', 'Order not found')
    if (o.version !== expectedVersion) throw new DomainError('CONFLICT', 'Order changed — refresh and try again')
    if (o.prepaid && !this.isSettled(o.invoiceId)) throw new DomainError('PAYMENT_PENDING', 'Prepaid order is awaiting verified payment')
    this.acceptInternal(o, a.name)
    this.save()
    return clone(o)
  }
  async setOrderStatus(orderId: string, target: OrderStatus, expectedVersion: number, reason?: string) {
    const need: Partial<Record<OrderStatus, Permission>> = { served: 'order.serve', collected: 'order.collect', cancelled: 'order.cancel_item' }
    const p = need[target]
    if (!p) throw new DomainError('INVALID_STATE', 'This status is set automatically')
    const a = this.require(p)
    const o = this.db.orders.find((x) => x.id === orderId)
    if (!o) throw new DomainError('NOT_FOUND', 'Order not found')
    if (o.version !== expectedVersion) throw new DomainError('CONFLICT', 'Order changed — refresh and try again')
    if (target === 'cancelled') {
      if (!reason?.trim()) throw new DomainError('VALIDATION', 'A reason is required')
      if (o.invoiceId && this.paidFor(o.invoiceId) > 0) throw new DomainError('INVALID_STATE', 'Refund payments before cancelling')
      this.setOrder(o, 'cancelled')
      for (const k of this.db.kots.filter((k) => k.orderId === o.id && canKot(k.status, 'cancelled'))) { k.status = 'cancelled'; k.version++ }
      const inv = this.db.invoices.find((i) => i.id === o.invoiceId)
      if (inv && inv.status === 'finalized') inv.status = 'voided'
      if (inv?.voucherId) { const v = this.db.vouchers.find((x) => x.id === inv.voucherId); if (v?.status === 'reserved') v.status = 'issued' }
      this.audit(a.name, 'order.cancel', `Token ${o.token}: ${reason}`)
    } else {
      this.setOrder(o, target)
      this.audit(a.name, `order.${target}`, `Token ${o.token}`)
      this.maybeClose(o)
    }
    this.save()
    return clone(o)
  }
  async cancelOrderItem(orderId: string, orderItemId: string, reason: string) {
    const a = this.require('order.cancel_item')
    if (!reason.trim()) throw new DomainError('VALIDATION', 'A reason is required')
    const o = this.db.orders.find((x) => x.id === orderId)
    if (!o) throw new DomainError('NOT_FOUND', 'Order not found')
    if (o.invoiceId) throw new DomainError('INVALID_STATE', 'Bill already finalized — use a refund instead')
    const it = o.items.find((i) => i.id === orderItemId)
    if (!it || it.cancelled) throw new DomainError('INVALID_STATE', 'Item already cancelled')
    it.cancelled = true
    o.version += 1
    if (o.status !== 'submitted') this.createKots(o, [], [it])
    if (o.items.every((i) => i.cancelled)) this.setOrder(o, 'cancelled')
    else this.recomputeOrderFromKots(o)
    this.audit(a.name, 'order.cancel_item', `Token ${o.token}: ${it.name} — ${reason}`)
    this.save()
    return clone(o)
  }

  // ---------- kitchen ----------
  async listKots(active: boolean) {
    this.require('kot.view')
    const today = istDate()
    const ks = this.db.kots.filter((k) => (active ? ['queued', 'accepted', 'preparing'].includes(k.status) : k.createdAt.startsWith(today) || istDate(k.createdAt) === today))
    return clone(ks).sort((x, y) => x.createdAt.localeCompare(y.createdAt))
  }
  async transitionKot(kotId: string, target: KotStatus, expectedVersion: number) {
    const a = this.require('kot.transition')
    const k = this.db.kots.find((x) => x.id === kotId)
    if (!k) throw new DomainError('NOT_FOUND', 'Ticket not found')
    if (k.version !== expectedVersion) throw new DomainError('CONFLICT', 'Ticket changed — refreshed')
    assertTransition(canKot(k.status, target), 'Ticket', k.status, target)
    k.status = target
    k.version += 1
    const o = this.db.orders.find((x) => x.id === k.orderId)
    if (o) this.recomputeOrderFromKots(o)
    this.audit(a.name, `kot.${target}`, `Token ${k.token} ${k.station} r${k.revision}`)
    this.save()
    return clone(k)
  }

  // ---------- billing ----------
  private paidFor(invoiceId: string) {
    return this.db.payments.filter((p) => p.invoiceId === invoiceId && ['verified', 'partially_refunded', 'refunded'].includes(p.status)).reduce((a, p) => a + p.amountPaise, 0)
  }
  private refundedFor(invoiceId: string) {
    return this.db.payments.filter((p) => p.invoiceId === invoiceId).reduce((a, p) => a + p.refundedPaise, 0)
  }
  private isSettled(invoiceId: string | null) {
    return !!invoiceId && this.db.invoices.find((i) => i.id === invoiceId)?.settlement === 'settled'
  }
  private memberByCode(code?: string) {
    if (!code) return undefined
    const m = this.db.members.find((x) => x.memberCode === code.trim().toUpperCase() && !x.deletedAt)
    if (!m) throw new DomainError('NOT_FOUND', 'Member not found')
    return m
  }
  private finalizeCore(o: Order, memberCode: string | undefined, voucherId: string | undefined, actor: string): DbInvoice {
    if (o.invoiceId) {
      const inv = this.db.invoices.find((i) => i.id === o.invoiceId)!
      if (inv.status !== 'voided') return inv
    }
    if (o.status === 'cancelled') throw new DomainError('INVALID_STATE', 'Order is cancelled')
    const member = this.memberByCode(memberCode)
    const at = now()
    const rule = ruleAt(this.db.rules, at)
    let voucherItemId: string | null = null
    if (voucherId) {
      const v = this.db.vouchers.find((x) => x.id === voucherId)
      if (!v || !member || v.memberId !== member.id) throw new DomainError('VALIDATION', 'Voucher does not belong to this member')
      if (v.status !== 'issued') throw new DomainError('ALREADY_CLAIMED', `Voucher is ${v.status}`)
      if (v.expiresAt < at) { v.status = 'expired'; throw new DomainError('TOKEN_EXPIRED', 'Voucher expired') }
      const line = o.items.find((i) => !i.cancelled && i.name === v.itemName)
      if (!line) throw new DomainError('VALIDATION', `Add ${v.itemName} to the order to redeem the voucher`)
      voucherItemId = line.id
      v.status = 'reserved'
    }
    const bill = calculateBill(
      o.items.filter((i) => !i.cancelled).map((i) => ({ orderItemId: i.id, name: i.name, qty: i.qty, unitPricePaise: i.unitPricePaise, taxRateBp: i.taxRateBp })),
      { memberDiscountBp: member ? rule.memberDiscountBp : 0, voucherOrderItemId: voucherItemId, roundToRupee: true },
    )
    const series = fiscalSeries(at)
    this.db.invoiceCounter[series] = (this.db.invoiceCounter[series] ?? 0) + 1
    const inv: DbInvoice = {
      id: uid(), orderId: o.id, number: `${series}/${String(this.db.invoiceCounter[series]).padStart(6, '0')}`, status: 'finalized', settlement: 'unpaid',
      lines: bill.lines.map((l) => ({ orderItemId: l.orderItemId, name: l.name, qty: l.qty, unitPricePaise: l.unitPricePaise, discountPaise: l.discountPaise, taxPaise: l.taxPaise, totalPaise: l.totalPaise })),
      subtotalPaise: bill.subtotalPaise, discountPaise: bill.discountPaise, taxPaise: bill.taxPaise, roundOffPaise: bill.roundOffPaise, totalPaise: bill.totalPaise,
      memberId: member?.id ?? null, voucherId: voucherId ?? null, token: o.token, tableLabel: o.tableLabel, createdAt: at, finalizedAt: at, settledAt: null,
      claimTokenHash: null, claimExpiresAt: null, claimUsedAt: null,
    }
    this.db.invoices.push(inv)
    o.invoiceId = inv.id
    o.version += 1
    this.audit(actor, 'invoice.finalize', `${inv.number} ${inv.totalPaise}p`)
    return inv
  }
  private claimTokens = new Map<string, string>() // invoiceId -> raw token (memory only, for printing)

  private async onSettled(inv: DbInvoice, actor: string) {
    inv.settlement = 'settled'
    inv.settledAt = now()
    const o = this.db.orders.find((x) => x.id === inv.orderId)!
    if (inv.voucherId) { const v = this.db.vouchers.find((x) => x.id === inv.voucherId); if (v) v.status = 'redeemed' }
    if (o.prepaid && o.status === 'submitted') this.acceptInternal(o, 'system (prepaid verified)')
    this.maybeClose(o)
    if (inv.memberId) this.awardStamp(inv, inv.memberId)
    else {
      const raw = randomCode(24)
      inv.claimTokenHash = await sha256Hex(raw)
      inv.claimExpiresAt = addDays(inv.settledAt, 3)
      this.claimTokens.set(inv.id, raw)
    }
    this.queuePrint('receipt', inv.id)
    this.audit(actor, 'invoice.settled', inv.number ?? inv.id)
  }
  private maybeClose(o: Order) {
    if ((o.status === 'served' || o.status === 'collected') && this.isSettled(o.invoiceId)) this.setOrder(o, 'closed')
  }
  private awardStamp(inv: DbInvoice, memberId: string): { awarded: boolean; reason: string | null } {
    const rule = ruleAt(this.db.rules, inv.settledAt!)
    const d = decideStamp({ invoiceId: inv.id, memberId, invoiceTotalPaise: inv.totalPaise, settled: inv.settlement === 'settled', paidAt: inv.settledAt!, rule, existing: this.db.stamps })
    if (!d.award) return { awarded: false, reason: d.reason }
    this.db.stamps.push({ invoiceId: inv.id, memberId, paidDate: d.paidDate, ruleVersion: rule.version, reversed: false })
    const count = qualifyingVisits(this.db.stamps, memberId, d.paidDate.slice(0, 7))
    this.inbox(memberId, 'stamp', 'Stamp added ⭐', `Visit ${count} of ${rule.visitsRequired} this month. ${count >= rule.visitsRequired ? 'Your free ' + rule.rewardItemName + ' unlocks at month-end!' : 'Keep going!'}`)
    return { awarded: true, reason: null }
  }
  private inbox(memberId: string, kind: InboxMessage['kind'], title: string, body: string) {
    this.db.inbox.unshift({ id: uid(), memberId, kind, title, body, at: now(), read: false })
  }
  private invoiceView(inv: DbInvoice): Invoice {
    const m = this.db.members.find((x) => x.id === inv.memberId)
    const raw = this.claimTokens.get(inv.id)
    const base = typeof location !== 'undefined' ? location.href.split('#')[0] : ''
    const { claimTokenHash: _h, claimExpiresAt: _e, claimUsedAt, billKeyHash: _k, billKeyExpiresAt: _ke, ...rest } = inv
    return clone({
      ...rest, paidPaise: this.paidFor(inv.id), refundedPaise: this.refundedFor(inv.id), memberName: m?.name ?? null,
      claimUrl: raw && !claimUsedAt ? `${base}#/membership/claim?t=${raw}` : null, claimed: !!claimUsedAt || !!inv.memberId,
    })
  }

  async finalizeInvoice(args: { orderId: string; memberCode?: string; voucherId?: string; requestId: string }) {
    const a = this.require('invoice.finalize')
    const inv = this.idem(`fin:${a.id}:${args.requestId}`, args, () => {
      const o = this.db.orders.find((x) => x.id === args.orderId)
      if (!o) throw new DomainError('NOT_FOUND', 'Order not found')
      if (o.status === 'submitted') throw new DomainError('INVALID_STATE', 'Accept the order first')
      return this.finalizeCore(o, args.memberCode, args.voucherId, a.name).id
    })
    this.save()
    return this.invoiceView(this.db.invoices.find((i) => i.id === inv)!)
  }
  async listInvoices(filter?: { settlement?: ('unpaid' | 'partially_paid' | 'settled')[]; date?: string }) {
    const a = this.actor()
    if (!a || !(can(a.role, 'invoice.view') || can(a.role, 'invoice.finalize'))) throw new DomainError('FORBIDDEN', 'Not allowed')
    let xs = this.db.invoices.filter((i) => i.status !== 'voided')
    if (filter?.settlement) xs = xs.filter((i) => filter.settlement!.includes(i.settlement))
    if (filter?.date) xs = xs.filter((i) => istDate(i.createdAt) === filter.date)
    return xs.map((i) => this.invoiceView(i)).sort((x, y) => y.createdAt.localeCompare(x.createdAt))
  }
  async getInvoice(id: string) {
    const inv = this.db.invoices.find((i) => i.id === id)
    if (!inv) throw new DomainError('NOT_FOUND', 'Invoice not found')
    return this.invoiceView(inv)
  }
  async listPayments(invoiceId: string) {
    this.require('invoice.view')
    return clone(this.db.payments.filter((p) => p.invoiceId === invoiceId))
  }
  async recordPayment(args: { invoiceId: string; method: PaymentMethod; amountPaise: number; reference?: string; requestId: string }) {
    const a = this.require('payment.record')
    if (args.method === 'upi_gateway') throw new DomainError('VALIDATION', 'Gateway payments are verified by the provider webhook, not entered manually')
    const id = this.idem(`pay:${a.id}:${args.requestId}`, args, () => {
      const inv = this.db.invoices.find((i) => i.id === args.invoiceId)
      if (!inv || inv.status !== 'finalized') throw new DomainError('INVALID_STATE', 'Invoice is not payable')
      if (!Number.isSafeInteger(args.amountPaise) || args.amountPaise <= 0) throw new DomainError('VALIDATION', 'Enter a positive amount')
      const paid = this.paidFor(inv.id)
      if (paid + args.amountPaise > inv.totalPaise) throw new DomainError('VALIDATION', `Exceeds balance of ${inv.totalPaise - paid} paise`)
      if (args.method === 'cash' && !this.openCash()) throw new DomainError('INVALID_STATE', 'Open a cash session first')
      if (args.method === 'card_terminal' && !args.reference?.trim()) throw new DomainError('VALIDATION', 'Enter the card terminal approval code')
      if (args.reference && this.db.payments.some((p) => p.method === args.method && p.externalRef === args.reference!.trim())) throw new DomainError('CONFLICT', 'This reference was already used')
      this.db.payments.push({ id: uid(), invoiceId: inv.id, method: args.method, amountPaise: args.amountPaise, refundedPaise: 0, status: 'verified', externalRef: args.reference?.trim() || null, createdAt: now(), createdBy: a.name })
      if (args.method === 'cash') this.openCash()!.cashSalesPaise += args.amountPaise
      this.audit(a.name, 'payment.record', `${inv.number} ${args.method} ${args.amountPaise}p`)
      return inv.id
    })
    const inv = this.db.invoices.find((i) => i.id === id)!
    if (inv.settlement !== 'settled') {
      const s = settlementOf(inv.totalPaise, this.paidFor(inv.id))
      if (s === 'settled') await this.onSettled(inv, a.name)
      else inv.settlement = s
    }
    this.save()
    return this.invoiceView(inv)
  }
  async createGatewayPayment(invoiceId: string, requestId: string) {
    const inv = this.db.invoices.find((i) => i.id === invoiceId)
    if (!inv || inv.status !== 'finalized') throw new DomainError('INVALID_STATE', 'Invoice is not payable')
    const remaining = inv.totalPaise - this.paidFor(inv.id)
    if (remaining <= 0) throw new DomainError('INVALID_STATE', 'Already paid')
    const pid = this.idem(`gw:${requestId}`, { invoiceId }, () => {
      const p: Payment = { id: uid(), invoiceId, method: 'upi_gateway', amountPaise: remaining, refundedPaise: 0, status: 'pending', externalRef: `sandbox_${randomCode(10)}`, createdAt: now(), createdBy: null }
      this.db.payments.push(p)
      return p.id
    })
    this.save()
    return { paymentId: pid, checkoutUrl: null, message: 'Demo mode: no real gateway. Use “Sandbox: verify” to simulate the provider webhook. Production uses signed webhooks only.' }
  }
  /** Demo-only stand-in for a signed provider webhook. Never present in production builds' Supabase mode. */
  async demoVerifyGateway(paymentId: string, success: boolean) {
    const p = this.db.payments.find((x) => x.id === paymentId)
    if (!p || p.status !== 'pending') throw new DomainError('INVALID_STATE', 'Payment not pending')
    const inv = this.db.invoices.find((i) => i.id === p.invoiceId)!
    if (success && this.paidFor(inv.id) + p.amountPaise > inv.totalPaise) { p.status = 'failed'; this.save(); throw new DomainError('VALIDATION', 'Amount mismatch — rejected') }
    p.status = success ? 'verified' : 'failed'
    this.audit('gateway-sandbox', success ? 'payment.verified' : 'payment.failed', `${inv.number} ${p.amountPaise}p`)
    if (success && settlementOf(inv.totalPaise, this.paidFor(inv.id)) === 'settled') await this.onSettled(inv, 'gateway-sandbox')
    else if (success) inv.settlement = 'partially_paid'
    this.save()
    return this.invoiceView(inv)
  }
  async lookupMember(memberCode: string) {
    this.require('members.view')
    const m = this.db.members.find((x) => x.memberCode === memberCode.trim().toUpperCase().replace(/^BSMEMBER:/, '') && !x.deletedAt)
    if (!m) return null
    const vs = this.db.vouchers.filter((v) => v.memberId === m.id && v.status === 'issued' && v.expiresAt > now())
    return { member: this.memberView(m), vouchers: vs.map((v) => ({ id: v.id, itemName: v.itemName, expiresAt: v.expiresAt })) }
  }
  async printJob(kind: PrintJob['kind'], refId: string) {
    const a = this.require('print')
    if (kind === 'receipt') {
      // Reprinting a receipt re-issues the claim QR (the previous token stops working). Invoice number is unchanged.
      const inv = this.db.invoices.find((i) => i.id === refId)
      if (inv && inv.settlement === 'settled' && !inv.memberId && !inv.claimUsedAt) {
        const raw = randomCode(24)
        inv.claimTokenHash = await sha256Hex(raw)
        inv.claimExpiresAt = addDays(now(), 3)
        this.claimTokens.set(inv.id, raw)
      }
    }
    const job = this.queuePrint(kind, refId)
    this.audit(a.name, 'print.queue', `${kind} ${job.copies > 0 ? '(COPY)' : ''}`)
    this.save()
    return clone(job)
  }
  async listPrintJobs() { this.require('print'); return clone(this.db.printJobs.slice(0, 50)) }
  async resolvePrintJob(id: string, printed: boolean) {
    const a = this.require('print')
    const j = this.db.printJobs.find((x) => x.id === id)
    if (!j) throw new DomainError('NOT_FOUND', 'Print job not found')
    j.status = printed ? 'printed' : 'needs_review'
    this.audit(a.name, 'print.resolve', `${j.kind} → ${j.status}`)
    this.save()
    return clone(j)
  }
  private openCash() { return this.db.cash.find((c) => !c.closedAt) }
  async currentCashSession() { this.require('cash.manage'); return clone(this.openCash() ?? null) }
  async openCashSession(openingPaise: number) {
    const a = this.require('cash.manage')
    if (this.openCash()) throw new DomainError('CONFLICT', 'A cash session is already open')
    if (!Number.isSafeInteger(openingPaise) || openingPaise < 0) throw new DomainError('VALIDATION', 'Invalid opening cash')
    const c: CashSession = { id: uid(), openedBy: a.name, openedAt: now(), openingPaise, cashSalesPaise: 0, refundsPaise: 0, payoutsPaise: 0, closedAt: null, countedPaise: null, variancePaise: null }
    this.db.cash.push(c)
    this.audit(a.name, 'cash.open', `${openingPaise}p`)
    this.save()
    return clone(c)
  }
  async closeCashSession(countedPaise: number) {
    const a = this.require('cash.manage')
    const c = this.openCash()
    if (!c) throw new DomainError('INVALID_STATE', 'No open cash session')
    const expected = c.openingPaise + c.cashSalesPaise - c.refundsPaise - c.payoutsPaise
    c.closedAt = now(); c.countedPaise = countedPaise; c.variancePaise = countedPaise - expected
    this.audit(a.name, 'cash.close', `expected ${expected}p counted ${countedPaise}p variance ${c.variancePaise}p`)
    this.save()
    return clone(c)
  }
  async approveRefund(args: { paymentId: string; amountPaise: number; reason: string; requestId: string }) {
    const a = this.require('refund.approve')
    const pid = this.idem(`refund:${a.id}:${args.requestId}`, args, () => {
      const p = this.db.payments.find((x) => x.id === args.paymentId)
      if (!p || !['verified', 'partially_refunded'].includes(p.status)) throw new DomainError('INVALID_STATE', 'Payment cannot be refunded')
      if (!args.reason.trim()) throw new DomainError('VALIDATION', 'Reason required')
      if (!Number.isSafeInteger(args.amountPaise) || args.amountPaise <= 0 || p.refundedPaise + args.amountPaise > p.amountPaise) throw new DomainError('VALIDATION', 'Refund exceeds refundable amount')
      p.refundedPaise += args.amountPaise
      p.status = p.refundedPaise === p.amountPaise ? 'refunded' : 'partially_refunded'
      if (p.method === 'cash') { const c = this.openCash(); if (c) c.refundsPaise += args.amountPaise }
      const inv = this.db.invoices.find((i) => i.id === p.invoiceId)!
      const net = inv.totalPaise - this.refundedFor(inv.id)
      const stamp = this.db.stamps.find((s) => s.invoiceId === inv.id && !s.reversed)
      if (stamp) {
        const rule = this.db.rules.find((r) => r.version === stamp.ruleVersion) ?? DEFAULT_RULE
        if (net < rule.minBillPaise) {
          stamp.reversed = true
          this.inbox(stamp.memberId, 'stamp', 'Stamp reversed', `A refund on bill ${inv.number} removed its visit stamp.`)
          this.audit(a.name, 'loyalty.stamp_reversed', inv.number ?? '')
        }
      }
      this.audit(a.name, 'refund.approve', `${inv.number} ${args.amountPaise}p — ${args.reason}`)
      return p.id
    })
    this.save()
    return clone(this.db.payments.find((p) => p.id === pid)!)
  }


  /** Demo only: fills the last `days` days with realistic paid orders and a few members, through the same billing rules. */
  async seedSampleDays(days = 7): Promise<{ orders: number }> {
    const a = this.require('menu.manage')
    if (this.db.orders.some((o) => o.createdBy === 'sample')) throw new DomainError('CONFLICT', 'Sample data is already loaded. Use Reset demo to start over.')
    const rnd = (n: number) => Math.floor(Math.random() * n)
    const pick = <T,>(xs: T[]) => xs[rnd(xs.length)]
    const names = ['Aarav S', 'Diya R', 'Kabir M', 'Meher K', 'Ishaan P', 'Zoya A', 'Vihaan T', 'Anaya G', 'Reyansh B', 'Sara N', 'Arjun D', 'Noor F']
    const members: DbMember[] = []
    for (let i = 0; i < names.length; i++) {
      const m: DbMember = { id: uid(), name: names[i], phone: `98000000${String(10 + i)}`, memberCode: `BS${randomCode(6)}`, createdAt: addDays(Date.now(), -days - 2), marketingConsent: i % 3 !== 0, recoveryHash: await sha256Hex(randomCode(16)), deviceSecretHash: await sha256Hex(randomCode(16)) }
      this.db.members.push(m); members.push(m)
    }
    const menu = this.db.items.filter((i) => i.published)
    const biryanis = menu.filter((i) => i.categoryId === 'cat-biryani')
    const rule = ruleAt(this.db.rules, now())
    let count = 0
    for (let d = days - 1; d >= 0; d--) {
      const dayStart = new Date(`${istDate(addDays(Date.now(), -d))}T12:00:00+05:30`).getTime()
      const n = 14 + rnd(12)
      let token = d === 0 ? (this.db.tokenCounter[istDate()] ?? 100) : 100
      const times = Array.from({ length: n }, () => dayStart + rnd(10 * 60) * 60000).sort((x, y) => x - y)
      for (const t of times) {
        if (t > Date.now() - 30 * 60000) continue
        token++
        const lines = [pick(biryanis), ...Array.from({ length: rnd(3) }, () => pick(menu))]
        const items: OrderItem[] = lines.map((m) => ({ id: uid(), itemId: m.id, name: m.name, qty: 1 + (Math.random() < 0.25 ? 1 : 0), unitPricePaise: m.pricePaise, taxRateBp: m.taxRateBp, station: m.station, note: '', cancelled: false }))
        const source: OrderSource = pick(['dine_in', 'dine_in', 'takeaway', 'pickup', 'kiosk'])
        const member = Math.random() < 0.35 ? pick(members) : null
        const at = new Date(t).toISOString(), paidAt = new Date(t + (25 + rnd(30)) * 60000).toISOString()
        const order: Order = { id: uid(), token, businessDate: istDate(at), source, status: 'closed', version: 6, sessionId: null, tableId: null, tableLabel: source === 'dine_in' ? `T${1 + rnd(12)}` : null, customerName: null, createdBy: 'sample', createdAt: at, items, invoiceId: null, prepaid: source === 'pickup' || source === 'kiosk' }
        const bill = calculateBill(items.map((i) => ({ orderItemId: i.id, name: i.name, qty: i.qty, unitPricePaise: i.unitPricePaise, taxRateBp: i.taxRateBp })), { memberDiscountBp: member ? rule.memberDiscountBp : 0, roundToRupee: true })
        const series = fiscalSeries(at)
        this.db.invoiceCounter[series] = (this.db.invoiceCounter[series] ?? 0) + 1
        const inv: DbInvoice = {
          id: uid(), orderId: order.id, number: `${series}/${String(this.db.invoiceCounter[series]).padStart(6, '0')}`, status: 'finalized', settlement: 'settled',
          lines: bill.lines.map((l) => ({ orderItemId: l.orderItemId, name: l.name, qty: l.qty, unitPricePaise: l.unitPricePaise, discountPaise: l.discountPaise, taxPaise: l.taxPaise, totalPaise: l.totalPaise })),
          subtotalPaise: bill.subtotalPaise, discountPaise: bill.discountPaise, taxPaise: bill.taxPaise, roundOffPaise: bill.roundOffPaise, totalPaise: bill.totalPaise,
          memberId: member?.id ?? null, voucherId: null, token, tableLabel: order.tableLabel, createdAt: at, finalizedAt: at, settledAt: paidAt, claimTokenHash: null, claimExpiresAt: null, claimUsedAt: member ? paidAt : null,
        }
        order.invoiceId = inv.id
        this.db.orders.push(order); this.db.invoices.push(inv)
        const method: PaymentMethod = order.prepaid ? 'upi_gateway' : pick(['cash', 'cash', 'card_terminal', 'upi_gateway'])
        this.db.payments.push({ id: uid(), invoiceId: inv.id, method, amountPaise: inv.totalPaise, refundedPaise: 0, status: 'verified', externalRef: method === 'cash' ? null : `sample_${randomCode(8)}`, createdAt: paidAt, createdBy: 'sample' })
        if (member && inv.totalPaise >= rule.minBillPaise && !this.db.stamps.some((x) => x.memberId === member.id && x.paidDate === istDate(paidAt)))
          this.db.stamps.push({ invoiceId: inv.id, memberId: member.id, paidDate: istDate(paidAt), ruleVersion: rule.version, reversed: false })
        count++
      }
      if (d === 0) this.db.tokenCounter[istDate()] = token
    }
    this.audit(a.name, 'demo.sample_data', `${count} sample orders over ${days} days`)
    this.save()
    return { orders: count }
  }

  // ---------- customer / loyalty ----------
  private memberView(m: DbMember): Member {
    const rule = ruleAt(this.db.rules, now())
    return {
      id: m.id, name: m.name, phoneMasked: m.phone ? maskPhone(m.phone) : '—', memberCode: m.memberCode, createdAt: m.createdAt, marketingConsent: m.marketingConsent,
      stampsThisMonth: qualifyingVisits(this.db.stamps, m.id, istMonth()), visitsRequired: rule.visitsRequired,
      lifetimeStamps: this.db.stamps.filter((s) => s.memberId === m.id && !s.reversed).length,
    }
  }
  private async currentMember(): Promise<DbMember | null> {
    const raw = safeGet(CUSTOMER_KEY)
    if (!raw) return null
    try {
      const { memberId, secret } = JSON.parse(raw)
      const m = this.db.members.find((x) => x.id === memberId)
      if (!m) return null
      return m.deviceSecretHash === (await sha256Hex(secret)) ? m : null
    } catch { return null }
  }
  async clubOffer(): Promise<ClubOffer> {
    const r = ruleAt(this.db.rules, now())
    return { visitsRequired: r.visitsRequired, rewardItemName: r.rewardItemName, memberDiscountBp: r.memberDiscountBp, minBillPaise: r.minBillPaise }
  }
  async previewClaim(token: string): Promise<ClaimPreview> {
    const hash = await sha256Hex(String(token ?? '').trim())
    const inv = this.db.invoices.find((i) => i.claimTokenHash === hash)
    if (!inv) throw new DomainError('NOT_FOUND', 'This club code is not valid. Ask your waiter to show it again.')
    const rule = ruleAt(this.db.rules, now())
    const status: ClaimPreview['status'] = inv.claimUsedAt || inv.memberId ? 'claimed' : inv.settlement !== 'settled' ? 'unpaid' : inv.claimExpiresAt && inv.claimExpiresAt < now() ? 'expired' : 'ready'
    return {
      status, number: inv.number, token: inv.token, tableLabel: inv.tableLabel, settledAt: inv.settledAt,
      lines: inv.lines.map((l) => ({ name: l.name, qty: l.qty, amountPaise: l.qty * l.unitPricePaise })),
      subtotalPaise: inv.subtotalPaise, discountPaise: inv.discountPaise, taxPaise: inv.taxPaise, roundOffPaise: inv.roundOffPaise, totalPaise: inv.totalPaise,
      eligibleForStamp: inv.totalPaise - this.refundedFor(inv.id) >= rule.minBillPaise,
      offer: { visitsRequired: rule.visitsRequired, rewardItemName: rule.rewardItemName, memberDiscountBp: rule.memberDiscountBp, minBillPaise: rule.minBillPaise },
    }
  }
  async claimPaidBill(args: { token: string; name: string; phone: string; marketingConsent: boolean; requestId: string }): Promise<ClaimResult> {
    const hash = await sha256Hex(args.token.trim())
    const inv = this.db.invoices.find((i) => i.claimTokenHash === hash)
    if (!inv) throw new DomainError('NOT_FOUND', 'This bill QR is not valid')
    if (inv.settlement !== 'settled') throw new DomainError('PAYMENT_PENDING', 'Bill is not fully paid yet')
    const existingMember = await this.currentMember()
    if (inv.claimUsedAt) {
      if (existingMember && inv.memberId === existingMember.id) return { member: this.memberView(existingMember), recoveryCode: null, alreadyMember: true, stampAwarded: false, stampReason: 'ALREADY_STAMPED' }
      throw new DomainError('ALREADY_CLAIMED', 'This bill was already claimed')
    }
    if (inv.claimExpiresAt && inv.claimExpiresAt < now()) throw new DomainError('TOKEN_EXPIRED', 'This bill QR has expired')
    let member = existingMember
    let recoveryCode: string | null = null
    if (!member) {
      const name = args.name.trim().slice(0, 60)
      if (name.length < 2) throw new DomainError('VALIDATION', 'Please enter your name')
      const phone = normalisePhone(args.phone)
      const secret = randomCode(32)
      recoveryCode = `${randomCode(4)}-${randomCode(4)}-${randomCode(4)}-${randomCode(4)}`
      member = { id: uid(), name, phone, memberCode: `BS${randomCode(6)}`, createdAt: now(), marketingConsent: args.marketingConsent, recoveryHash: await sha256Hex(recoveryCode), deviceSecretHash: await sha256Hex(secret) }
      this.db.members.push(member)
      safeSet(CUSTOMER_KEY, JSON.stringify({ memberId: member.id, secret }))
      this.inbox(member.id, 'welcome', 'Welcome to Biryani Shiz Club 🖤', 'Show your member card at checkout for 5% off and collect a stamp every visit.')
    }
    inv.claimUsedAt = now()
    inv.memberId = member.id
    this.claimTokens.delete(inv.id)
    const st = this.awardStamp(inv, member.id)
    this.audit('customer', 'loyalty.claim', `${inv.number} → ${member.memberCode}`)
    this.save()
    return { member: this.memberView(member), recoveryCode, alreadyMember: !recoveryCode, stampAwarded: st.awarded, stampReason: st.reason }
  }
  // ---------- table QR shown by the waiter: pay at the table, then join the club ----------
  private tableBillView(inv: DbInvoice): TableBill {
    const m = this.db.members.find((x) => x.id === inv.memberId)
    return { invoiceId: inv.id, number: inv.number, token: inv.token, totalPaise: inv.totalPaise, paidPaise: this.paidFor(inv.id), settlement: inv.settlement, claimed: !!inv.claimUsedAt || !!inv.memberId, memberName: m?.name ?? null, claimExpiresAt: inv.claimUsedAt ? null : inv.claimExpiresAt }
  }
  private async rotateClaim(inv: DbInvoice): Promise<string> {
    const raw = randomCode(24)
    inv.claimTokenHash = await sha256Hex(raw)
    inv.claimExpiresAt = addDays(now(), 3)
    this.claimTokens.set(inv.id, raw)
    return raw
  }
  private siteBase() { return typeof location === 'undefined' ? '' : location.origin ? location.origin + location.pathname : location.href.split('#')[0] }
  async tableBills(sessionId: string) {
    this.require('order.serve')
    const orderIds = new Set(this.db.orders.filter((o) => o.sessionId === sessionId).map((o) => o.id))
    return this.db.invoices.filter((i) => orderIds.has(i.orderId) && i.status !== 'voided')
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt)).map((i) => this.tableBillView(i))
  }
  async guestQr(invoiceId: string): Promise<GuestQr> {
    const a = this.require('order.serve')
    const inv = this.db.invoices.find((i) => i.id === invoiceId)
    if (!inv || inv.status === 'voided') throw new DomainError('NOT_FOUND', 'Bill not found')
    let result: GuestQr
    if (inv.settlement !== 'settled') {
      // A fresh pay key each time the waiter shows the QR; the previous one stops working. Valid 6 hours.
      const raw = randomCode(20)
      inv.billKeyHash = await sha256Hex(raw)
      inv.billKeyExpiresAt = new Date(Date.now() + 6 * 3600_000).toISOString()
      result = { kind: 'pay', url: `${this.siteBase()}#/bill/${inv.id}?k=${raw}`, invoice: this.tableBillView(inv) }
    } else if (!inv.memberId && !inv.claimUsedAt) {
      const raw = await this.rotateClaim(inv)
      result = { kind: 'club', url: `${this.siteBase()}#/membership/claim?t=${raw}`, invoice: this.tableBillView(inv) }
    } else {
      result = { kind: 'done', url: null, invoice: this.tableBillView(inv) }
    }
    this.audit(a.name, 'guest.qr', `${inv.number} ${result.kind}`)
    this.save()
    return result
  }
  async openTableBill(invoiceId: string, key: string) {
    const inv = this.db.invoices.find((i) => i.id === invoiceId)
    const ok = inv && inv.billKeyHash && inv.billKeyExpiresAt && inv.billKeyExpiresAt > now() && (await sha256Hex(String(key ?? '').trim())) === inv.billKeyHash
    if (!inv || !ok) throw new DomainError('NOT_FOUND', 'This bill link has expired. Ask your waiter to show the QR again.')
    return this.invoiceView(inv)
  }
  async billClaimLink(invoiceId: string) {
    const inv = this.db.invoices.find((i) => i.id === invoiceId)
    if (!inv) throw new DomainError('NOT_FOUND', 'Bill not found')
    if (inv.settlement !== 'settled') throw new DomainError('INVALID_STATE', 'Pay the bill first')
    if (inv.memberId || inv.claimUsedAt) return null
    const raw = await this.rotateClaim(inv) // always fresh: another device may have rotated it
    this.save()
    return `${this.siteBase()}#/membership/claim?t=${raw}`
  }

  async customerHome(): Promise<CustomerHome | null> {
    const m = await this.currentMember()
    if (!m) return null
    for (const v of this.db.vouchers) if (v.status === 'issued' && v.expiresAt < now()) v.status = 'expired'
    return {
      member: this.memberView(m),
      vouchers: clone(this.db.vouchers.filter((v) => v.memberId === m.id)),
      inbox: clone(this.db.inbox.filter((i) => i.memberId === m.id)).map(({ memberId: _m, ...x }) => x),
      recentBills: this.db.invoices.filter((i) => i.memberId === m.id).slice(-10).reverse().map((i) => ({ invoiceNumber: i.number ?? '', totalPaise: i.totalPaise, at: i.settledAt ?? i.createdAt, stamped: this.db.stamps.some((s) => s.invoiceId === i.id && !s.reversed) })),
    }
  }
  async recoverMember(code: string) {
    const hash = await sha256Hex(code.trim().toUpperCase())
    const m = this.db.members.find((x) => x.recoveryHash === hash)
    if (!m) throw new DomainError('UNAUTHORIZED', 'Recovery code not recognised')
    const secret = randomCode(32)
    m.deviceSecretHash = await sha256Hex(secret) // revokes the old device session
    safeSet(CUSTOMER_KEY, JSON.stringify({ memberId: m.id, secret }))
    this.audit('customer', 'loyalty.recover', m.memberCode)
    this.save()
    return (await this.customerHome())!
  }
  async markInboxRead(id: string) {
    const m = await this.currentMember()
    const msg = this.db.inbox.find((x) => x.id === id && x.memberId === m?.id)
    if (msg) { msg.read = true; this.save() }
  }
  async setMarketingConsent(v: boolean) {
    const m = await this.currentMember()
    if (!m) throw new DomainError('UNAUTHORIZED', 'Not signed in')
    m.marketingConsent = v
    this.save()
  }
  async customerSignOut() { safeSet(CUSTOMER_KEY, null); this.listeners.forEach((l) => l()) }

  // ---------- owner ----------
  async getAdminMenu() {
    this.require('menu.availability')
    return { categories: clone(this.db.categories), items: clone(this.db.items) }
  }
  async upsertMenuItem(item: Partial<AdminMenuItem> & { name: string; categoryId: string; pricePaise: number; costPaise: number }) {
    const a = this.require('menu.manage')
    if (!item.name.trim()) throw new DomainError('VALIDATION', 'Name required')
    if (!Number.isSafeInteger(item.pricePaise) || item.pricePaise < 0 || !Number.isSafeInteger(item.costPaise) || item.costPaise < 0) throw new DomainError('VALIDATION', 'Invalid price or cost')
    if (!this.db.categories.some((c) => c.id === item.categoryId)) throw new DomainError('VALIDATION', 'Unknown category')
    let existing = item.id ? this.db.items.find((i) => i.id === item.id) : undefined
    if (existing) {
      if (existing.pricePaise !== item.pricePaise) {
        this.db.priceHistory.unshift({ itemId: existing.id, itemName: existing.name, oldPaise: existing.pricePaise, newPaise: item.pricePaise, at: now(), by: a.name })
        this.audit(a.name, 'menu.price', `${existing.name}: ${existing.pricePaise}p → ${item.pricePaise}p`)
      }
      Object.assign(existing, item, { name: item.name.trim() })
    } else {
      existing = { id: uid(), description: '', taxRateBp: 500, veg: true, spicy: false, allergens: [], available: true, published: true, station: 'biryani', emoji: '🍛', ...item, name: item.name.trim() } as AdminMenuItem
      this.db.items.push(existing)
      this.db.priceHistory.unshift({ itemId: existing.id, itemName: existing.name, oldPaise: null, newPaise: existing.pricePaise, at: now(), by: a.name })
    }
    this.db.menuVersion += 1
    this.audit(a.name, 'menu.publish', `${existing.name} (menu v${this.db.menuVersion})`)
    this.save()
    return clone(existing)
  }
  async setAvailability(itemId: string, available: boolean) {
    const a = this.require('menu.availability')
    const it = this.db.items.find((i) => i.id === itemId)
    if (!it) throw new DomainError('NOT_FOUND', 'Item not found')
    it.available = available
    this.audit(a.name, 'menu.availability', `${it.name}: ${available ? 'available' : 'sold out'}`)
    this.save()
  }
  async upsertCategory(name: string, id?: string) {
    const a = this.require('menu.manage')
    if (!name.trim()) throw new DomainError('VALIDATION', 'Name required')
    const c = id ? this.db.categories.find((x) => x.id === id) : undefined
    if (c) c.name = name.trim()
    else this.db.categories.push({ id: uid(), name: name.trim(), sort: this.db.categories.length + 1 })
    this.db.menuVersion += 1
    this.audit(a.name, 'menu.category', name)
    this.save()
  }
  async priceHistory() { this.require('menu.price'); return clone(this.db.priceHistory) }
  async listTables() {
    const a = this.actor()
    if (!a) throw new DomainError('UNAUTHORIZED', 'Please sign in')
    return this.db.tables.map(({ needsCleaning: _n, code, ...t }) => clone(a.role === 'owner' ? { ...t, code } : t)) as Table[]
  }
  /** Owner-only: stable QR code for a table (opaque; contains no credentials). */
  tableCode(tableId: string) { return this.db.tables.find((t) => t.id === tableId)?.code ?? null }
  async createTable(args: { label: string; zone: string; capacity: number }) {
    const a = this.require('tables.manage')
    const label = args.label.trim()
    if (!label) throw new DomainError('VALIDATION', 'Label required')
    if (this.db.tables.some((t) => t.active && t.label.toLowerCase() === label.toLowerCase())) throw new DomainError('CONFLICT', `An active table is already labelled ${label}`)
    if (!Number.isInteger(args.capacity) || args.capacity < 1 || args.capacity > 40) throw new DomainError('VALIDATION', 'Capacity 1–40')
    const t = { id: uid(), label, zone: args.zone.trim() || 'Main Hall', capacity: args.capacity, active: true, assignedWaiterId: null, needsCleaning: false, code: `BSQ${randomCode(8)}` }
    this.db.tables.push(t)
    this.audit(a.name, 'table.create', label)
    this.save()
    const { needsCleaning: _n, ...rest } = t
    return clone(rest)
  }
  async updateTable(id: string, patch: Partial<Pick<Table, 'label' | 'zone' | 'capacity' | 'active' | 'assignedWaiterId'>>) {
    const a = this.require('tables.manage')
    const t = this.db.tables.find((x) => x.id === id)
    if (!t) throw new DomainError('NOT_FOUND', 'Table not found')
    const label = patch.label?.trim() ?? t.label
    const active = patch.active ?? t.active
    if (active && this.db.tables.some((x) => x.id !== id && x.active && x.label.toLowerCase() === label.toLowerCase())) throw new DomainError('CONFLICT', `An active table is already labelled ${label}`)
    if (patch.active === false && this.db.sessions.some((s) => s.tableId === id && s.status === 'open')) throw new DomainError('INVALID_STATE', 'Close the open session first')
    Object.assign(t, patch, { label })
    this.audit(a.name, 'table.update', `${t.label} ${JSON.stringify(patch)}`)
    this.save()
    const { needsCleaning: _n, ...rest } = t
    return clone(rest)
  }
  async listStaff() {
    const a = this.actor()
    if (!a || !(a.role === 'owner' || a.role === 'manager')) throw new DomainError('FORBIDDEN', 'Not allowed')
    return clone(this.db.staff)
  }
  async createStaff(args: { name: string; email: string; role: Role }) {
    const a = this.require('staff.manage')
    if (!args.name.trim() || !/^\S+@\S+\.\S+$/.test(args.email)) throw new DomainError('VALIDATION', 'Name and valid email required')
    if (this.db.staff.some((s) => s.email?.toLowerCase() === args.email.toLowerCase())) throw new DomainError('CONFLICT', 'Email already used')
    const s: StaffProfile = { id: uid(), name: args.name.trim(), role: args.role, branchId: BRANCH_ID, active: true, email: args.email.trim() }
    this.db.staff.push(s)
    this.audit(a.name, 'staff.create', `${s.name} as ${s.role}`)
    this.save()
    return { staff: clone(s), tempPassword: null, message: 'Demo mode: the new profile appears on the sign-in screen. In production an invite email is sent.' }
  }
  async setStaffActive(id: string, active: boolean) {
    const a = this.require('staff.manage')
    const s = this.db.staff.find((x) => x.id === id)
    if (!s) throw new DomainError('NOT_FOUND', 'Staff not found')
    if (s.id === a.id) throw new DomainError('INVALID_STATE', 'You cannot suspend yourself')
    s.active = active
    this.audit(a.name, active ? 'staff.reactivate' : 'staff.suspend', s.name)
    this.save()
  }
  async setStaffRole(id: string, role: Role) {
    const a = this.require('staff.manage')
    const s = this.db.staff.find((x) => x.id === id)
    if (!s) throw new DomainError('NOT_FOUND', 'Staff not found')
    if (s.id === a.id) throw new DomainError('INVALID_STATE', 'You cannot change your own role')
    s.role = role
    this.audit(a.name, 'staff.role', `${s.name} → ${role}`)
    this.save()
  }
  async getRewardRules() { return clone(this.db.rules).sort((a, b) => b.version - a.version) }
  async setRewardRule(rule: Omit<RewardRule, 'version'>) {
    const a = this.require('rewards.manage')
    if (new Date(rule.effectiveAt).getTime() < Date.now() - 60000) throw new DomainError('VALIDATION', 'Rule changes apply from now or a future date (no retroactive changes)')
    if (rule.visitsRequired < 1 || rule.memberDiscountBp < 0 || rule.memberDiscountBp > 5000 || rule.voucherValidDays < 1 || rule.minBillPaise < 0) throw new DomainError('VALIDATION', 'Invalid rule values')
    const r: RewardRule = { ...rule, version: Math.max(...this.db.rules.map((x) => x.version)) + 1 }
    this.db.rules.push(r)
    this.audit(a.name, 'rewards.rule', `v${r.version} effective ${r.effectiveAt}`)
    this.save()
    return clone(r)
  }
  async issueMonthlyRewards(month: string) {
    const a = this.require('rewards.manage')
    if (!/^\d{4}-\d{2}$/.test(month)) throw new DomainError('VALIDATION', 'Month must be YYYY-MM')
    let issued = 0
    for (const m of this.db.members.filter((x) => !x.deletedAt)) {
      const monthEnd = new Date(`${month}-28T00:00:00+05:30`).toISOString()
      const rule = ruleAt(this.db.rules, monthEnd)
      const already = this.db.vouchers.some((v) => v.memberId === m.id && v.month === month && v.ruleVersion === rule.version)
      if (monthlyRewardEligible({ stamps: this.db.stamps, memberId: m.id, month, rule, now: now(), alreadyIssued: already })) {
        this.db.vouchers.push({ id: uid(), memberId: m.id, month, status: 'issued', itemName: rule.rewardItemName, expiresAt: addDays(now(), rule.voucherValidDays), ruleVersion: rule.version })
        this.inbox(m.id, 'monthly_reward', 'Your free biryani is here 🎉', `You earned a free ${rule.rewardItemName} for ${month}. Valid ${rule.voucherValidDays} days — show your card at checkout.`)
        issued++
      }
    }
    this.audit(a.name, 'rewards.issue_monthly', `${month}: ${issued} voucher(s)`)
    this.save()
    return { issued }
  }
  async listMembers(opts?: { search?: string; limit?: number; offset?: number }) {
    this.require('members.view')
    const term = opts?.search?.trim().toLowerCase()
    const limit = Math.min(Math.max(opts?.limit ?? 50, 1), 200), offset = Math.max(opts?.offset ?? 0, 0)
    return this.db.members
      .filter((m) => !m.deletedAt && (!term || m.name.toLowerCase().startsWith(term) || m.memberCode.toLowerCase().startsWith(term)))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(offset, offset + limit).map((m) => this.memberView(m))
  }
  private erase(m: DbMember) {
    m.name = 'Deleted member'; m.phone = null; m.marketingConsent = false; m.deletedAt = now()
    m.memberCode = `ERASED-${randomCode(10)}`; m.deviceSecretHash = `erased-${randomCode(16)}`; m.recoveryHash = `erased-${randomCode(16)}`
    for (const v of this.db.vouchers) if (v.memberId === m.id && (v.status === 'issued' || v.status === 'reserved')) v.status = 'revoked'
    this.db.inbox = this.db.inbox.filter((i) => i.memberId !== m.id)
  }
  async deleteMyData(confirm: string) {
    const m = await this.currentMember()
    if (!m) throw new DomainError('UNAUTHORIZED', 'Not signed in')
    if (confirm !== 'DELETE') throw new DomainError('VALIDATION', 'Type DELETE to confirm')
    this.audit('customer', 'privacy.erase_self', m.memberCode)
    this.erase(m)
    safeSet(CUSTOMER_KEY, null)
    this.save()
  }
  async staffEraseMember(memberCode: string, reason: string) {
    const a = this.require('staff.manage')
    if (!reason.trim()) throw new DomainError('VALIDATION', 'Reason required')
    const m = this.db.members.find((x) => x.memberCode === memberCode.trim().toUpperCase() && !x.deletedAt)
    if (!m) throw new DomainError('NOT_FOUND', 'Member not found')
    this.audit(a.name, 'privacy.erase_member', `${m.memberCode} — ${reason}`)
    this.erase(m)
    this.save()
  }
  async listAudit() { this.require('audit.view'); return clone(this.db.audit.slice(0, 200)) }
  async getReport(from: string, to: string): Promise<Report> {
    this.require('reports.view')
    const invs = this.db.invoices.filter((i) => i.settlement === 'settled' && i.status === 'finalized' && istDate(i.settledAt!) >= from && istDate(i.settledAt!) <= to)
    const mix: Record<string, number> = {}
    for (const p of this.db.payments) if (invs.some((i) => i.id === p.invoiceId) && p.status !== 'failed' && p.status !== 'pending') mix[p.method] = (mix[p.method] ?? 0) + p.amountPaise
    const items = new Map<string, { name: string; qty: number; revenuePaise: number; costPaise: number }>()
    for (const inv of invs) {
      const o = this.db.orders.find((x) => x.id === inv.orderId)
      for (const l of inv.lines) {
        const oi = o?.items.find((i) => i.id === l.orderItemId)
        const cost = this.db.items.find((m) => m.id === oi?.itemId)?.costPaise ?? 0
        const cur = items.get(l.name) ?? { name: l.name, qty: 0, revenuePaise: 0, costPaise: 0 }
        cur.qty += l.qty; cur.revenuePaise += l.totalPaise - l.taxPaise; cur.costPaise += cost * l.qty
        items.set(l.name, cur)
      }
    }
    const daily = new Map<string, { date: string; salesPaise: number; orders: number }>()
    for (const inv of invs) {
      const d = istDate(inv.settledAt!)
      const cur = daily.get(d) ?? { date: d, salesPaise: 0, orders: 0 }
      cur.salesPaise += inv.totalPaise; cur.orders++
      daily.set(d, cur)
    }
    const refunds = invs.reduce((a, i) => a + this.refundedFor(i.id), 0)
    const gross = invs.reduce((a, i) => a + i.subtotalPaise, 0)
    const disc = invs.reduce((a, i) => a + i.discountPaise, 0)
    const tax = invs.reduce((a, i) => a + i.taxPaise, 0)
    const memberVisits = new Map<string, number>()
    for (const s of this.db.stamps) if (!s.reversed) memberVisits.set(s.memberId, (memberVisits.get(s.memberId) ?? 0) + 1)
    const top = [...items.values()].sort((x, y) => y.revenuePaise - x.revenuePaise)
    return {
      from, to, grossSalesPaise: gross, discountsPaise: disc, taxPaise: tax, netSalesPaise: gross - disc - refunds, refundsPaise: refunds, orders: invs.length,
      paymentMix: mix, topItems: top.slice(0, 10), foodCostPaise: top.reduce((a, i) => a + i.costPaise, 0), members: this.db.members.length,
      repeatMembers: [...memberVisits.values()].filter((v) => v >= 2).length,
      vouchersOutstanding: this.db.vouchers.filter((v) => v.status === 'issued' && v.expiresAt > now()).length,
      vouchersRedeemed: this.db.vouchers.filter((v) => v.status === 'redeemed').length,
      daily: [...daily.values()].sort((x, y) => x.date.localeCompare(y.date)),
    }
  }
  async scheduleCampaign(args: { title: string; body: string }) {
    const a = this.require('campaigns.manage')
    if (!args.title.trim() || !args.body.trim()) throw new DomainError('VALIDATION', 'Title and message required')
    let queued = 0, skipped = 0
    const weekAgo = addDays(now(), -7)
    for (const m of this.db.members.filter((x) => !x.deletedAt)) {
      const lastVisit = this.db.invoices.filter((i) => i.memberId === m.id && i.settledAt).map((i) => i.settledAt!).sort().pop() ?? null
      const check = checkSend({ kind: 'campaign', marketingConsent: m.marketingConsent, now: now(), marketingSentLast7d: this.db.campaignsSent.filter((c) => c.memberId === m.id && c.at > weekAgo).length, lastVisitAt: lastVisit, eventCreatedAt: now() })
      if (!check.send) { skipped++; continue }
      this.inbox(m.id, 'campaign', args.title.trim(), args.body.trim())
      this.db.campaignsSent.push({ memberId: m.id, at: now() })
      queued++
    }
    this.audit(a.name, 'campaign.send', `${args.title}: ${queued} sent, ${skipped} skipped`)
    this.save()
    return { queued, skipped }
  }
}
