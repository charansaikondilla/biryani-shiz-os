import { useEffect, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { api, demo, requestId } from '../../data'
import type { Menu, Order } from '../../data/types'
import { DomainError } from '../../domain/states'
import { Banners, TopBar } from '../../app/shell'
import { ErrorBox, Loading, LiveState, Modal, Money, Status, errorText, fmtTime, useAction, useLive } from '../../components/ui'
import { CartSummary, MenuPicker, cartCount, cartLines, cartTotal, type Cart } from '../menu/MenuPicker'

const MENU_CACHE = 'bsos-menu-cache'

/** Public menu with an offline cache (public data only). */
export function useMenu() {
  const live = useLive<Menu>(async () => {
    try {
      const m = await api.getMenu()
      try { localStorage.setItem(MENU_CACHE, JSON.stringify(m)) } catch { /* ignore */ }
      return m
    } catch (e) {
      const raw = (() => { try { return localStorage.getItem(MENU_CACHE) } catch { return null } })()
      if (raw) return JSON.parse(raw) as Menu
      throw e
    }
  }, [], 60000)
  return live
}

export function HomePage() {
  return (
    <>
      <Banners />
      <TopBar />
      <main className="page">
        <section className="hero stack lg">
          <span className="badge gold" style={{ alignSelf: 'flex-start' }}>Dum cooked · Hyderabad style</span>
          <h1 className="serif">Biryani worth<br /><span className="gold">coming back for.</span></h1>
          <p className="muted" style={{ maxWidth: 520 }}>Order for pickup, scan your table QR to order in, and join the club from any paid bill — 5% off every visit and a free Chicken Dum Biryani when you visit 4 times in a month.</p>
          <div className="row">
            <Link className="btn btn-gold btn-lg" to="/menu">Order now</Link>
            <Link className="btn btn-lg" to="/membership">My membership</Link>
          </div>
        </section>
        <div className="sep" />
        <h2>Screens</h2>
        <p className="muted small">Each role has its own screen. Staff screens require sign-in; permissions are enforced on the server.</p>
        <div className="grid cols-3">
          {[
            ['/menu', 'Customer menu', 'Browse, cart, pickup and dine-in ordering'],
            ['/membership', 'Membership', 'Card, stamps, vouchers, inbox'],
            ['/login', 'Staff sign-in', 'Owner, manager, waiter, orders, cashier, kitchen'],
            ['/kiosk', 'Kiosk', 'Self-order and prepay (device mode)'],
            ['/display/tokens', 'Token display (TV)', 'Preparing / ready tokens, no personal data'],
          ].map(([to, t, d]) => (
            <Link key={to} to={to} className="card click" style={{ textDecoration: 'none', color: 'inherit' }}>
              <h3>{t}</h3><p className="small muted">{d}</p><span className="tiny gold mono">#{to}</span>
            </Link>
          ))}
        </div>
        <p className="tiny muted" style={{ marginTop: '2rem' }}>Biryani Shiz OS v6.0 · <Link to="/privacy">Privacy &amp; membership terms</Link></p>
      </main>
    </>
  )
}

export function MenuPage() {
  const { code } = useParams()
  const [sp] = useSearchParams()
  const tableCode = code ?? sp.get('table') ?? undefined
  const menu = useMenu()
  const nav = useNavigate()
  const { busy, run } = useAction()
  const [cart, setCart] = useState<Cart>({})
  const [checkout, setCheckout] = useState(false)
  const [name, setName] = useState('')
  const [table, setTable] = useState<{ id: string; label: string; active: boolean; hasOpenSession: boolean } | null | undefined>(tableCode ? undefined : null)
  const [priceMsg, setPriceMsg] = useState<string | null>(null)

  useEffect(() => {
    if (!tableCode) return
    api.getTableByCode(tableCode).then(setTable).catch(() => setTable(null))
  }, [tableCode])

  const submit = async () => {
    if (!menu.data) return
    const rid = requestId()
    try {
      const o = await api.submitPublicOrder({ source: tableCode ? 'dine_in' : 'pickup', tableCode, items: cartLines(cart), menuVersion: menu.data.version, customerName: name, requestId: rid })
      nav(`/order/${o.id}`)
    } catch (e) {
      if (e instanceof DomainError && e.code === 'PRICE_CHANGED') {
        await menu.reload()
        setPriceMsg('The menu was just updated. Please check the prices below and confirm again.')
      } else {
        await run(async () => { throw e })
      }
    }
  }

  return (
    <>
      <Banners />
      <TopBar title={tableCode ? (table ? `Table ${table.label}` : 'Table') : 'Pickup order'} right={<Link className="btn btn-sm" to="/membership">Club</Link>} />
      <main className="page">
        {tableCode && table === null && <ErrorBox text="This table QR is not recognised. Please ask our staff." />}
        {table && !table.active && <ErrorBox text="This table is not taking orders right now." />}
        {table && table.active && !table.hasOpenSession && <div className="alert warn" style={{ marginBottom: '.8rem' }}>Please ask your waiter to open your table — then you can order from here. You can browse the menu meanwhile.</div>}
        <LiveState live={menu}>{(m) => <MenuPicker menu={m} cart={cart} setCart={setCart} />}</LiveState>
      </main>
      {cartCount(cart) > 0 && menu.data && (
        <div className="cart-bar"><div className="inner row between nw">
          <span><b>{cartCount(cart)} item(s)</b> · <Money p={cartTotal(cart, menu.data)} /></span>
          <button className="btn-gold btn-lg" onClick={() => setCheckout(true)}>View cart</button>
        </div></div>
      )}
      {checkout && menu.data && (
        <Modal title="Your order" onClose={() => setCheckout(false)}>
          <div className="stack">
            {priceMsg && <div className="alert warn">{priceMsg}</div>}
            <CartSummary menu={menu.data} cart={cart} setCart={setCart} />
            <label className="field">Your name (for the token call-out)
              <input value={name} onChange={(e) => setName(e.target.value)} maxLength={60} autoComplete="given-name" />
            </label>
            {!tableCode && <div className="alert info small">Pickup orders are prepaid. You'll pay on the next screen; the kitchen starts once payment is verified.</div>}
            {tableCode && <div className="alert info small">Your waiter confirms the order before it goes to the kitchen. Pay after your meal.</div>}
            <button className="btn-gold btn-lg" disabled={busy || !name.trim() || cartCount(cart) === 0 || (!!tableCode && !(table?.active && table.hasOpenSession))} onClick={() => { setPriceMsg(null); submit() }}>
              {tableCode ? 'Send to waiter' : 'Place order & pay'}
            </button>
          </div>
        </Modal>
      )}
    </>
  )
}

export function OrderStatusPage() {
  const { id = '' } = useParams()
  const live = useLive(() => api.getPublicOrder(id), [id], 8000)
  return (
    <>
      <Banners />
      <TopBar title="Order status" />
      <main className="page narrow">
        <LiveState live={live}>{(o) => o ? <OrderStatusCard o={o} /> : <ErrorBox text="Order not found" />}</LiveState>
      </main>
    </>
  )
}

function OrderStatusCard({ o }: { o: Order }) {
  const steps = ['submitted', 'accepted', 'preparing', 'ready', o.source === 'dine_in' ? 'served' : 'collected']
  const idx = o.status === 'closed' ? steps.length - 1 : steps.indexOf(o.status)
  return (
    <div className="stack lg">
      <div className="card gold center stack">
        <span className="muted small">Your token</span>
        <div style={{ fontSize: '4rem', fontWeight: 900 }} className="gold">{o.token}</div>
        <Status s={o.status} />
        {o.tableLabel && <span className="muted">Table {o.tableLabel}</span>}
      </div>
      {o.status !== 'cancelled' && (
        <ol className="stack" style={{ paddingLeft: '1.2rem' }} aria-label="Progress">
          {steps.map((s, i) => <li key={s} className={i <= idx ? 'gold' : 'muted'}>{s[0].toUpperCase() + s.slice(1)}{i === idx ? ' ←' : ''}</li>)}
        </ol>
      )}
      {o.prepaid && o.invoiceId && <PrepayPanel invoiceId={o.invoiceId} />}
      <div className="card">
        <h3>Items</h3>
        {o.items.map((i) => <div key={i.id} className="row between small" style={{ textDecoration: i.cancelled ? 'line-through' : undefined }}><span>{i.qty} × {i.name}</span><Money p={i.qty * i.unitPricePaise} /></div>)}
        <p className="tiny muted" style={{ marginTop: '.5rem' }}>Placed {fmtTime(o.createdAt)} IST</p>
      </div>
      <Link to="/menu" className="btn">Order more</Link>
    </div>
  )
}

export function PrepayPanel({ invoiceId }: { invoiceId: string }) {
  const inv = useLive(() => api.getInvoice(invoiceId), [invoiceId], 5000)
  const { busy, run } = useAction()
  const [pending, setPending] = useState<{ paymentId: string; message: string; checkoutUrl: string | null } | null>(null)
  if (!inv.data) return <Loading />
  const i = inv.data
  if (i.settlement === 'settled') return <div className="alert ok">Payment verified ✓ — the kitchen has your order. Watch the screen for token <b>{i.token}</b>.</div>
  return (
    <div className="card stack">
      <div className="row between"><h3 style={{ margin: 0 }}>Amount to pay</h3><b className="gold"><Money p={i.totalPaise - i.paidPaise} /></b></div>
      <p className="small muted">Bill {i.number}. Includes tax and rounding as calculated by the server.</p>
      {!pending && <button className="btn-gold btn-lg" disabled={busy} onClick={() => run(async () => setPending(await api.createGatewayPayment(i.id, requestId())))}>Pay online (UPI / card)</button>}
      {pending && (
        <div className="stack">
          <div className="alert info small">{pending.message}</div>
          {pending.checkoutUrl && <a className="btn btn-gold btn-lg" href={pending.checkoutUrl}>Continue to secure payment</a>}
          {demo && (
            <div className="row">
              <button className="btn-ok" disabled={busy} onClick={() => run(() => demo!.demoVerifyGateway(pending.paymentId, true), 'Sandbox payment verified')}>Sandbox: verify</button>
              <button className="btn-danger" disabled={busy} onClick={() => run(async () => { try { await demo!.demoVerifyGateway(pending.paymentId, false) } finally { setPending(null) } })}>Sandbox: fail</button>
            </div>
          )}
          <p className="tiny muted">We never accept payment screenshots. Status updates automatically once the provider confirms.</p>
        </div>
      )}
      <p className="tiny muted">Or pay at the counter — show token {i.token}.</p>
    </div>
  )
}

export function PrivacyPage() {
  return (
    <>
      <TopBar title="Privacy & terms" />
      <main className="page narrow stack">
        <h1>Privacy &amp; membership terms</h1>
        <div className="alert warn small">Draft for owner and legal review before launch — retention periods are pending approval.</div>
        <p>We collect your name and mobile number only to run your membership. Your phone number is contact information; it is never used as a login or to recover your account.</p>
        <p>Marketing messages are optional and separate from transactional notices (receipts, stamps, rewards). You can switch marketing off any time in the Membership screen.</p>
        <p>Kitchen and display screens never show your phone number. Financial records (bills, payments) are retained as required by law even if you ask us to delete your membership profile.</p>
        <p>Stamps are earned on paid bills of eligible value; refunded bills may reverse their stamp. Reward rules can change for the future but earned rewards are not reduced retroactively.</p>
        <p>To access, correct or delete your data, ask at the counter with your recovery code.</p>
      </main>
    </>
  )
}

export function friendlyError(e: unknown) { return errorText(e) }
