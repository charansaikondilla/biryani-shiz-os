import { useEffect, useState } from 'react'
import { api, demo, requestId } from '../../data'
import type { FloorTable, GuestQr, Order } from '../../data/types'
import { can } from '../../domain/permissions'
import { Banners, TopBar, useAuth } from '../../app/shell'
import { LiveState, Modal, Money, QR, Status, errorText, fmtTime, useAction, useLive, useNow } from '../../components/ui'
import { useMenu } from '../customer/CustomerPages'
import { DishArt, DishTile, TableArt } from '../../components/art'
import { CartSummary, MenuPicker, cartCount, cartLines, cartTotal, type Cart } from '../menu/MenuPicker'
import { minutesSince } from '../../domain/time'

export function FloorGrid({ tables, selected, onSelect, mineOnly, staffId }: { tables: FloorTable[]; selected?: string | null; onSelect: (t: FloorTable) => void; mineOnly?: boolean; staffId?: string }) {
  const shown = tables.filter((t) => t.active || t.session).filter((t) => !mineOnly || !staffId || t.assignedWaiterId === staffId || t.session)
  const zones = [...new Set(shown.map((t) => t.zone))]
  if (shown.length === 0) return <div className="empty"><h3>{mineOnly ? 'No tables are assigned to you' : 'No tables yet'}</h3><p className="small">{mineOnly ? 'Untick “My tables” to see the whole floor, or ask the owner to assign tables to you.' : 'The owner adds tables in Owner → Tables and QR codes.'}</p></div>
  return (
    <div className="stack lg">
      {zones.map((z) => (
        <section key={z} className="stack">
          <h3 className="muted">{z}</h3>
          <div className="grid cols-4">
            {shown.filter((t) => t.zone === z).map((t) => (
              <button key={t.id} className={`table-tile ${t.state} ${selected === t.id ? 'selected' : ''}`} onClick={() => onSelect(t)} aria-label={`Table ${t.label}, ${t.state}`}>
                <div className="row between nw"><span className="label">{t.label}</span><Status s={t.state} /></div>
                <span className="table-art"><TableArt seats={t.capacity} color="currentColor" size={84} /></span>
                <span className="tiny muted">{t.capacity} seats{t.session ? ` · since ${fmtTime(t.session.openedAt)}` : ''}</span>
                {t.pendingTotalPaise > 0 && <span className="small" style={{ color: 'var(--accent)', fontWeight: 600 }}>Due <Money p={t.pendingTotalPaise} /></span>}
              </button>
            ))}
          </div>
        </section>
      ))}
      <div className="row tiny muted">{['available', 'occupied', 'preparing', 'ready', 'billing', 'cleaning'].map((s) => <span key={s} className="row nw" style={{ gap: '.3rem' }}><Status s={s} /></span>)}</div>
    </div>
  )
}

export function TablePanel({ table, onClose }: { table: FloorTable; onClose: () => void }) {
  const { staff } = useAuth()
  const { busy, run } = useAction()
  const [ordering, setOrdering] = useState(false)
  const [showQr, setShowQr] = useState(false)
  const orders = useLive(() => api.listOrders({}).then((os) => os.filter((o) => table.session && o.sessionId === table.session.id)), [table.session?.id], 10000)
  const now = useNow(30000)

  if (!table.session) {
    return (
      <Modal title={`Table ${table.label}`} onClose={onClose}>
        <div className="stack">
          <p className="muted">{table.zone} · {table.capacity} seats · <Status s={table.state} /></p>
          {table.state === 'cleaning' && <button className="btn-lg" disabled={busy} onClick={() => run(() => api.markTableClean(table.id), 'Table marked clean').then(onClose)}>Mark cleaned</button>}
          {table.active && <button className="btn-gold btn-lg" disabled={busy} onClick={() => run(() => api.openTable(table.id, requestId()), `Table ${table.label} opened`).then(onClose)}>Open table</button>}
          {!table.active && <p className="alert warn">Inactive table — the owner can reactivate it.</p>}
        </div>
      </Modal>
    )
  }

  return (
    <Modal title={`Table ${table.label}`} onClose={onClose} wide>
      {showQr ? <GuestQrView table={table} orders={orders.data ?? []} onBack={() => { setShowQr(false); orders.reload() }} /> :
       ordering ? <OrderPad sessionId={table.session.id} title={`Table ${table.label} · new round`} onDone={() => { setOrdering(false); orders.reload() }} /> : (
        <div className="stack">
          <div className="row between"><span className="muted small">Opened {fmtTime(table.session.openedAt)} by {table.session.openedBy} · {(() => { const m = minutesSince(table.session.openedAt, now); return m >= 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m} min` })()}</span><Status s={table.state} /></div>
          <LiveState live={orders} isEmpty={(d) => d.length === 0} empty={<div className="empty">No orders yet for this table.</div>}>
            {(os) => <div className="stack">{os.map((o) => <OrderCard key={o.id} o={o} onChange={orders.reload} />)}</div>}
          </LiveState>
          <button className="btn-lg guest-qr-btn" onClick={() => setShowQr(true)}>
            <span aria-hidden="true">▦</span> Show QR to guest <span className="small muted">· pay and join the club</span>
          </button>
          <div className="row">
            {can(staff?.role, 'order.create') && <button className="btn-gold btn-lg grow" onClick={() => setOrdering(true)}>+ Add items</button>}
            {can(staff?.role, 'table.close') && <button className="btn-lg" disabled={busy} onClick={() => run(() => api.closeTableSession(table.session!.id), 'Table closed — mark it clean when ready').then((r) => r !== undefined && onClose())}>Close table</button>}
          </div>
        </div>
      )}
    </Modal>
  )
}

/**
 * The waiter turns the tablet to the guest. One QR that changes by itself:
 * no bill yet -> make the bill; unpaid -> "see your bill and pay"; paid -> "join the club"; claimed -> done.
 */
function GuestQrView({ table, orders, onBack }: { table: FloorTable; orders: Order[]; onBack: () => void }) {
  const { staff } = useAuth()
  const { busy, run } = useAction()
  const bills = useLive(() => api.tableBills(table.session!.id), [table.session?.id], 4000)
  const [tab, setTab] = useState<'bill' | 'order'>('bill')
  const [qr, setQr] = useState<GuestQr | null>(null)
  const [qrError, setQrError] = useState<string | null>(null)
  const [nonce, setNonce] = useState(0)
  const list = bills.data ?? []
  const active = list.find((b) => !(b.settlement === 'settled' && b.claimed)) ?? list[0]
  const stateKey = active ? `${active.invoiceId}:${active.settlement}:${active.claimed}:${nonce}` : ''
  const unbilled = orders.filter((o) => !o.invoiceId && o.status !== 'cancelled' && o.status !== 'submitted')

  useEffect(() => {
    if (!active) { setQr(null); return }
    let alive = true
    setQrError(null)
    api.guestQr(active.invoiceId).then((r) => alive && setQr(r)).catch((e) => alive && setQrError(errorText(e)))
    return () => { alive = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stateKey])

  const step = !active ? 0 : active.settlement !== 'settled' ? 1 : !active.claimed ? 2 : 3
  const orderUrl = table.code ? `${location.origin}${location.pathname}#/t/${table.code}` : null

  return (
    <div className="stack">
      <div className="row between nw">
        <button className="btn-ghost btn-sm" onClick={onBack}>← Back to table</button>
        {orderUrl && (
          <div className="seg" role="tablist" aria-label="Which QR">
            <button role="tab" aria-selected={tab === 'bill'} className={tab === 'bill' ? 'on' : ''} onClick={() => setTab('bill')}>Bill and club</button>
            <button role="tab" aria-selected={tab === 'order'} className={tab === 'order' ? 'on' : ''} onClick={() => setTab('order')}>Order from phone</button>
          </div>
        )}
      </div>

      {tab === 'order' && orderUrl ? (
        <div className="guest-qr">
          <div className="guest-qr-frame"><QR value={orderUrl} size={600} label={`Order QR for table ${table.label}`} /></div>
          <h3>Order from your phone</h3>
          <p className="muted">Scan to see the menu and send your order. Your waiter confirms it before it goes to the kitchen.</p>
        </div>
      ) : (
        <div className="guest-qr">
          <div className="guest-steps" aria-label="Progress">
            <div className={step === 1 ? 'on' : step > 1 ? 'done' : ''}>{step > 1 ? '✓ ' : '1 · '}Pay the bill</div>
            <div className={step === 2 ? 'on' : step > 2 ? 'done' : ''}>{step > 2 ? '✓ ' : '2 · '}Join the club</div>
            <div className={step === 3 ? 'on done' : ''}>{step === 3 ? '✓ ' : '3 · '}Card ready</div>
          </div>

          {bills.loading && !bills.data && <p className="muted">Loading bill…</p>}
          {bills.error && <div className="alert bad small">{bills.error}</div>}

          {!active && bills.data && (
            <div className="stack" style={{ alignItems: 'center' }}>
              <h3>No bill yet for table {table.label}</h3>
              {unbilled.length === 0 && <p className="muted">Add items first. Orders still waiting for acceptance can't be billed.</p>}
              {unbilled.length > 0 && (can(staff?.role, 'invoice.finalize')
                ? <button className="btn-gold btn-lg" disabled={busy} onClick={() => run(async () => { for (const o of unbilled) await api.finalizeInvoice({ orderId: o.id, requestId: requestId() }) }, 'Bill ready — show the code to the guest').then(() => bills.reload())}>Make the bill ({unbilled.length === 1 ? 'token ' + unbilled[0].token : unbilled.length + ' orders'})</button>
                : <p className="muted">Ask the cashier to make the bill. The code appears here as soon as it's ready.</p>)}
            </div>
          )}

          {active && qrError && <div className="alert bad small">{qrError}</div>}

          {active && qr && qr.kind === 'club' && qr.invoice.invoiceId === active.invoiceId && !active.claimed && active.claimExpiresAt !== qr.invoice.claimExpiresAt && (
            <div className="stack" style={{ alignItems: 'center' }}>
              <div className="guest-done" aria-hidden="true">📱</div>
              <h3>The guest is joining on their own phone</h3>
              <p className="muted">They tapped "Join the club" after paying, so this code was replaced. Need it again? Show a new one.</p>
              <button className="btn" onClick={() => setNonce((n) => n + 1)}>Show a new code</button>
            </div>
          )}

          {active && qr && qr.invoice.invoiceId === active.invoiceId && qr.kind !== 'done' && qr.url && !(qr.kind === 'club' && active.claimExpiresAt !== qr.invoice.claimExpiresAt) && (
            <>
              <div className="guest-qr-frame"><QR value={qr.url} size={600} label={qr.kind === 'pay' ? 'Scan to see the bill and pay' : 'Scan to join the club'} /></div>
              {qr.kind === 'pay' ? (
                <>
                  <h3>Scan to see your bill and pay</h3>
                  <p className="muted">Table {table.label} · bill {active.number} · <b><Money p={active.totalPaise - active.paidPaise} /></b> to pay</p>
                  <p className="tiny muted">Paying by cash or card instead? Once it's recorded, this code turns into the club card code by itself.</p>
                </>
              ) : (
                <>
                  <h3>Paid ✓ Scan to get your club card</h3>
                  <p className="muted">Name and number only, no OTP. Today's visit is stamped straight away.</p>
                  <p className="tiny muted">Single use · works for 3 days.</p>
                </>
              )}
              <div className="row" style={{ justifyContent: 'center' }}>
                <button className="btn-ghost btn-sm" onClick={() => setNonce((n) => n + 1)}>Show a new code</button>
                {demo && <a className="btn btn-sm" href={qr.url} target="_blank" rel="noopener">Demo: open the guest's screen in a new tab ↗</a>}
              </div>
            </>
          )}

          {active && active.settlement === 'settled' && active.claimed && (
            <div className="stack" style={{ alignItems: 'center' }}>
              <div className="guest-done" aria-hidden="true">★</div>
              <h3>{active.memberName ? `${active.memberName} is in the club` : 'Stamp collected'}</h3>
              <p className="muted">Bill {active.number} is paid and stamped. You can close the table when the guests leave.</p>
            </div>
          )}

          {list.length > 1 && <p className="tiny muted">{list.length} bills on this table · showing token {active?.token}</p>}
        </div>
      )}
    </div>
  )
}

export function OrderCard({ o, onChange, compact }: { o: Order; onChange: () => void; compact?: boolean }) {
  const { staff } = useAuth()
  const { busy, run } = useAction()
  const [cancelling, setCancelling] = useState<string | null>(null)
  const [reason, setReason] = useState('')
  const role = staff?.role
  return (
    <div className="card tight stack" style={{ gap: '.4rem' }}>
      <div className="row between">
        <span><b className="gold">#{o.token}</b> · {o.source.replace('_', ' ')}{o.tableLabel ? ` · ${o.tableLabel}` : ''}{o.customerName ? ` · ${o.customerName}` : ''}</span>
        <span className="row nw"><span className="tiny muted">{fmtTime(o.createdAt)}</span><Status s={o.status} /></span>
      </div>
      {!compact && o.items.map((i) => (
        <div key={i.id} className="row between small nw" style={{ textDecoration: i.cancelled ? 'line-through' : undefined, opacity: i.cancelled ? 0.6 : 1 }}>
          <span>{i.qty} × {i.name}{i.note ? <em className="muted"> — {i.note}</em> : null}</span>
          <span className="row nw"><Money p={i.qty * i.unitPricePaise} />{!i.cancelled && !o.invoiceId && can(role, 'order.cancel_item') && !['closed', 'cancelled'].includes(o.status) && <button className="btn-sm btn-ghost" aria-label={`Cancel ${i.name}`} onClick={() => setCancelling(i.id)}>✕</button>}</span>
        </div>
      ))}
      {cancelling && (
        <div className="row nw">
          <input placeholder="Reason (required, audited)" value={reason} onChange={(e) => setReason(e.target.value)} />
          <button className="btn-danger btn-sm" disabled={busy || !reason.trim()} onClick={() => run(() => api.cancelOrderItem(o.id, cancelling, reason), 'Item cancelled — kitchen notified').then(() => { setCancelling(null); setReason(''); onChange() })}>Cancel item</button>
          <button className="btn-sm" onClick={() => setCancelling(null)}>Keep</button>
        </div>
      )}
      <div className="row">
        {o.status === 'submitted' && !o.prepaid && can(role, 'order.accept') && <button className="btn-gold btn-sm" disabled={busy} onClick={() => run(() => api.acceptOrder(o.id, o.version), `Token ${o.token} sent to kitchen`).then(onChange)}>Accept & send KOT</button>}
        {o.status === 'ready' && o.source === 'dine_in' && can(role, 'order.serve') && <button className="btn-ok btn-sm" disabled={busy} onClick={() => run(() => api.setOrderStatus(o.id, 'served', o.version), 'Marked served').then(onChange)}>Mark served</button>}
        {o.status === 'ready' && o.source !== 'dine_in' && can(role, 'order.collect') && <button className="btn-ok btn-sm" disabled={busy} onClick={() => run(() => api.setOrderStatus(o.id, 'collected', o.version), 'Marked collected').then(onChange)}>Mark collected</button>}
        {!o.invoiceId && ['accepted', 'preparing', 'ready', 'served', 'collected'].includes(o.status) && can(role, 'invoice.finalize') && (
          <button className="btn-sm" disabled={busy} onClick={() => run(() => api.finalizeInvoice({ orderId: o.id, requestId: requestId() }), 'Bill generated').then(onChange)}>Generate bill (no member)</button>
        )}
        {!o.invoiceId && role === 'waiter' && ['served'].includes(o.status) && <span className="tiny muted">Guest ready to pay? Send them to the cashier with token #{o.token} (member discount is applied there).</span>}
        {o.invoiceId && <span className="badge gold">Bill raised</span>}
      </div>
    </div>
  )
}

export function OrderPad({ sessionId, source = 'dine_in', onDone, title }: { sessionId?: string; source?: 'dine_in' | 'takeaway'; onDone: () => void; title?: string }) {
  const menu = useMenu()
  const [cart, setCart] = useState<Cart>({})
  const [name, setName] = useState('')
  const [review, setReview] = useState(false)
  const { busy, run } = useAction()
  const n = cartCount(cart)
  const total = menu.data ? cartTotal(cart, menu.data) : 0
  const picked = menu.data ? Object.entries(cart).filter(([, v]) => v.qty > 0).map(([id, v]) => ({ it: menu.data!.items.find((i) => i.id === id), qty: v.qty })).filter((x) => x.it) : []
  const send = () => run(async () => {
    try {
      return await api.submitStaffOrder({ sessionId, source, items: cartLines(cart), menuVersion: menu.data!.version, customerName: name || undefined, requestId: requestId() })
    } catch (e) { await menu.reload(); throw e }
  }, 'Order sent to kitchen').then((r) => { if (r) { setReview(false); onDone() } })
  const items = (k: number) => `${k} ${k === 1 ? 'item' : 'items'}`

  const panel = (inSheet: boolean) => (
    <>
      <div className="pad-cart-head">
        <div>
          <b>{title ?? (source === 'takeaway' ? 'Takeaway order' : 'New round')}</b>
          <div className="small muted">{n ? `${items(n)} · not sent yet` : 'Nothing added yet'}</div>
        </div>
        {n > 0 && <button className="btn-ghost btn-sm" onClick={() => { setCart({}); if (inSheet) setReview(false) }}>Clear</button>}
      </div>
      {n === 0 ? (
        <div className="pad-empty">
          <DishArt kind="handi" tint="#c8692c" size={72} />
          <p className="small muted">Tap <b>Add</b> on a dish. It appears here so you can check it with the guest before it goes to the kitchen.</p>
        </div>
      ) : menu.data && <CartSummary menu={menu.data} cart={cart} setCart={setCart} />}
      {source === 'takeaway' && <label className="field">Customer name<input value={name} onChange={(e) => setName(e.target.value)} maxLength={60} /></label>}
      <button className="btn-gold btn-lg" disabled={busy || n === 0} onClick={send}>{busy ? 'Sending…' : n ? `Send ${items(n)} to kitchen` : 'Send to kitchen'}</button>
      <button className="btn-ghost" onClick={inSheet ? () => setReview(false) : onDone}>{inSheet ? 'Keep adding' : 'Back'}</button>
    </>
  )

  return (
    <div className="pad">
      <div className="pad-menu"><LiveState live={menu}>{(m) => <MenuPicker menu={m} cart={cart} setCart={setCart} compact />}</LiveState></div>
      <aside className="pad-cart" aria-label="Order preview">{panel(false)}</aside>

      <div className={`pad-bar${n ? ' has' : ''}`}>
        {n === 0 ? (
          <div className="row between nw" style={{ width: '100%' }}>
            <button className="btn-ghost btn-sm" onClick={onDone}>← Back</button>
            <span className="small muted">Add dishes to start the order</span>
          </div>
        ) : (
          <button className="pad-bar-btn" onClick={() => setReview(true)} aria-label={`Review order: ${items(n)}, total`}>
            <span className="pad-thumbs" aria-hidden="true">
              {picked.slice(0, 3).map(({ it, qty }) => <span key={it!.id}><DishTile item={it!} size={36} />{qty > 1 && <i>{qty}</i>}</span>)}
              {picked.length > 3 && <span className="pad-more">+{picked.length - 3}</span>}
            </span>
            <span className="pad-bar-text"><b key={n} className="pad-bump">{items(n)}</b><small><Money p={total} /> · tap to preview</small></span>
            <span className="pad-bar-cta">Preview →</span>
          </button>
        )}
      </div>

      {review && (
        <div className="pad-sheet-back" onClick={() => setReview(false)}>
          <div className="pad-sheet" role="dialog" aria-modal="true" aria-label="Order preview" onClick={(e) => e.stopPropagation()}>
            <span className="pad-handle" aria-hidden="true" />
            {panel(true)}
          </div>
        </div>
      )}
    </div>
  )
}

export function WaiterPage() {
  const { staff } = useAuth()
  const floor = useLive(() => api.getFloor(), [], 10000)
  const [sel, setSel] = useState<string | null>(null)
  const [mine, setMine] = useState(staff?.role === 'waiter')
  const table = floor.data?.find((t) => t.id === sel) ?? null
  const ready = floor.data?.filter((t) => t.state === 'ready') ?? []
  return (
    <>
      <Banners />
      <TopBar title="Waiter" />
      <main className="page stack lg">
        <div className="row between">
          <h1 style={{ margin: 0 }}>Floor</h1>
          <label className="check"><input type="checkbox" checked={mine} onChange={(e) => setMine(e.target.checked)} /> My tables</label>
        </div>
        {ready.length > 0 && <div className="alert ok">Food ready for: {ready.map((t) => t.label).join(', ')}</div>}
        <LiveState live={floor}>{(ts) => <FloorGrid tables={ts} selected={sel} onSelect={(t) => setSel(t.id)} mineOnly={mine} staffId={staff?.id} />}</LiveState>
        <IncomingDineIn onChange={floor.reload} />
      </main>
      {table && <TablePanel table={table} onClose={() => { setSel(null); floor.reload() }} />}
    </>
  )
}

function IncomingDineIn({ onChange }: { onChange: () => void }) {
  const live = useLive(() => api.listOrders({ statuses: ['submitted'], sources: ['dine_in'] }), [], 8000)
  if (!live.data?.length) return null
  return (
    <section className="stack">
      <h2>Customer QR orders awaiting acceptance</h2>
      {live.data.map((o) => <OrderCard key={o.id} o={o} onChange={() => { live.reload(); onChange() }} />)}
    </section>
  )
}
