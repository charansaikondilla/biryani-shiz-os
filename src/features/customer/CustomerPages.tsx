import { useEffect, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { api, demo, requestId } from '../../data'
import type { Menu, Order } from '../../data/types'
import { DomainError } from '../../domain/states'
import { Banners, TopBar } from '../../app/shell'
import { ErrorBox, Loading, LiveState, Modal, Money, Status, VegDot, errorText, fmtTime, useAction, useLive } from '../../components/ui'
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

/** Original illustration: a sealed dum handi with steam — the one subject of the opening. */
export function HandiArt() {
  return (
    <svg viewBox="0 0 520 520" role="img" aria-label="A copper dum handi sealed with dough, steam rising">
      <defs>
        <radialGradient id="glow" cx="50%" cy="50%" r="50%"><stop offset="0" stopColor="#f0a830" stopOpacity=".35" /><stop offset="1" stopColor="#f0a830" stopOpacity="0" /></radialGradient>
        <linearGradient id="pot" x1="0" x2="1"><stop offset="0" stopColor="#7a3f16" /><stop offset=".45" stopColor="#c8742c" /><stop offset=".7" stopColor="#a65a20" /><stop offset="1" stopColor="#5e2f10" /></linearGradient>
        <linearGradient id="lid" x1="0" x2="1"><stop offset="0" stopColor="#6b3814" /><stop offset=".5" stopColor="#b8692a" /><stop offset="1" stopColor="#5a2c0e" /></linearGradient>
        <linearGradient id="dough" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stopColor="#f5e3c0" /><stop offset="1" stopColor="#d9bb86" /></linearGradient>
      </defs>
      <circle cx="260" cy="300" r="215" fill="url(#glow)" />
      <g className="steam" fill="none" stroke="#f3ecdf" strokeWidth="7" strokeLinecap="round">
        <path d="M200 150c-18-26 18-40 0-70" /><path d="M260 140c-18-26 18-40 0-76" /><path d="M320 150c-18-26 18-40 0-70" />
      </g>
      <ellipse cx="260" cy="452" rx="170" ry="22" fill="#000" opacity=".35" />
      <path d="M92 300c0 92 76 152 168 152s168-60 168-152z" fill="url(#pot)" />
      <path d="M118 330c26 54 78 86 142 86" stroke="#f0c27a" strokeOpacity=".35" strokeWidth="6" fill="none" strokeLinecap="round" />
      <rect x="78" y="282" width="364" height="30" rx="15" fill="url(#dough)" />
      <path d="M100 282c20-6 40 6 60 0s40 6 60 0 40 6 60 0 40 6 60 0 40 6 60 0 30 4 40 0" stroke="#c9a46a" strokeWidth="3" fill="none" />
      <path d="M118 282c0-52 64-86 142-86s142 34 142 86z" fill="url(#lid)" />
      <ellipse cx="260" cy="196" rx="26" ry="12" fill="#4a250c" />
      <rect x="248" y="170" width="24" height="28" rx="10" fill="#8a4a1c" />
      <g fill="#4cb873"><path d="M392 404c30-10 52 4 62 22-28 6-50-2-62-22z" /><path d="M120 418c-26-14-50-4-62 12 26 10 48 6 62-12z" /></g>
      <g fill="#f5e7c8"><ellipse cx="420" cy="440" rx="9" ry="4" transform="rotate(-20 420 440)" /><ellipse cx="438" cy="452" rx="9" ry="4" /><ellipse cx="86" cy="446" rx="9" ry="4" transform="rotate(25 86 446)" /><ellipse cx="104" cy="456" rx="9" ry="4" /></g>
      <g fill="#f0a830"><ellipse cx="402" cy="456" rx="9" ry="4" transform="rotate(10 402 456)" /><ellipse cx="70" cy="458" rx="9" ry="4" /></g>
    </svg>
  )
}

export function HomePage() {
  const menu = useMenu()
  const featured = (menu.data?.items ?? []).filter((i) => i.available).slice(0, 4)
  return (
    <>
      <Banners />
      <TopBar right={<><Link className="btn btn-sm btn-ghost" to="/membership">Club card</Link><Link className="btn btn-sm btn-gold" to="/menu">Order</Link></>} />
      <main className="page" style={{ paddingBottom: '2rem' }}>
        <section className="hero">
          <div className="stack lg">
            <h1>Dum biryani, <span>sealed and slow&#8209;cooked.</span></h1>
            <p className="lede">Order ahead for pickup or scan the code on your table. Club members save 5% on every visit.</p>
            <div className="row">
              <Link className="btn btn-gold btn-lg" to="/menu">Order for pickup</Link>
              <Link className="btn btn-lg" to="/membership">Join the club</Link>
            </div>
          </div>
          <div className="art"><HandiArt /></div>
        </section>

        <section className="section">
          <h2>Three ways to order</h2>
          <div className="steps">
            <div className="stack"><span className="n">1</span><h3>Pickup</h3><p className="muted">Pick dishes on your phone, pay online and collect when your token shows on the screen.</p><Link to="/menu">Open the menu</Link></div>
            <div className="stack"><span className="n">2</span><h3>At your table</h3><p className="muted">Scan the code on the table. Your waiter confirms the order and it goes straight to the kitchen.</p></div>
            <div className="stack"><span className="n">3</span><h3>At the kiosk</h3><p className="muted">Order and pay at the counter screen, then watch for your token number.</p></div>
          </div>
        </section>

        <section className="section">
          <div className="row between"><h2 style={{ margin: 0 }}>From the pot today</h2><Link to="/menu">Full menu</Link></div>
          {menu.loading && !menu.data ? <div className="dish-row"><div className="skeleton" /><div className="skeleton" /></div> : featured.length === 0 ? <p className="muted">The menu will appear here once the kitchen publishes it.</p> : (
            <div className="dish-row">
              {featured.map((d) => (
                <Link key={d.id} to="/menu" className="dish" style={{ color: 'inherit', textDecoration: 'none' }}>
                  <span className="emoji" aria-hidden="true">{d.emoji}</span>
                  <span className="stack grow" style={{ gap: '.1rem' }}>
                    <span className="row nw" style={{ gap: '.4rem' }}><VegDot veg={d.veg} /><b>{d.name}</b></span>
                    <span className="small muted">{d.description}</span>
                  </span>
                  <Money p={d.pricePaise} className="gold" compact />
                </Link>
              ))}
            </div>
          )}
        </section>

        <section className="section">
          <div className="club-band">
            <div className="stack">
              <h2>Four visits in a month, one biryani on us.</h2>
              <p>Scan the code on any paid bill, add your name and number, and you're in. No OTP. Show your card for 5% off, and a free Chicken Dum Biryani lands after a month with four visits.</p>
              <div><Link className="btn btn-lg" to="/membership">See my card</Link></div>
            </div>
            <div className="stamps" aria-label="Example: three of four stamps collected">
              {[1, 2, 3, 4].map((n) => <div key={n} className={`stamp ${n <= 3 ? 'on' : ''}`} style={{ width: 64, height: 64, fontSize: '1.3rem' }}>{n <= 3 ? '★' : n}</div>)}
            </div>
          </div>
        </section>

        <footer className="footer">
          <span>Biryani Shiz</span>
          <span className="row" style={{ gap: '1.2rem' }}>
            <Link to="/privacy">Privacy and club terms</Link>
            <Link to="/links">Screens and links</Link>
            <Link to="/login">Staff sign-in</Link>
          </span>
        </footer>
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

  const checkoutBody = !menu.data ? null : (
    <div className="stack">
      {priceMsg && <div className="alert warn">{priceMsg}</div>}
      <CartSummary menu={menu.data} cart={cart} setCart={setCart} />
      {cartCount(cart) > 0 && (
        <>
          <label className="field">Your name, for the pickup call
            <input value={name} onChange={(e) => setName(e.target.value)} maxLength={60} autoComplete="given-name" />
          </label>
          <p className="small muted">{tableCode ? 'Your waiter confirms the order before it goes to the kitchen. You pay after your meal.' : 'Pickup orders are paid in advance. The kitchen starts as soon as the payment is confirmed.'}</p>
          <button className="btn-gold btn-lg" disabled={busy || !name.trim() || (!!tableCode && !(table?.active && table.hasOpenSession))} onClick={() => { setPriceMsg(null); submit() }}>
            {tableCode ? 'Send to waiter' : 'Place order and pay'}
          </button>
        </>
      )}
    </div>
  )

  return (
    <>
      <Banners />
      <TopBar title={tableCode ? (table ? `Table ${table.label}` : 'Table') : 'Pickup'} right={<Link className="btn btn-sm btn-ghost" to="/membership">Club card</Link>} />
      <main className="page">
        {tableCode && table === null && <ErrorBox text="This table code isn't recognised. Please ask a member of staff." />}
        {table && !table.active && <ErrorBox text="This table isn't taking orders right now." />}
        {table && table.active && !table.hasOpenSession && <div className="alert warn" style={{ marginBottom: '.8rem' }}>Ask your waiter to open table {table.label}. You can browse the menu while you wait.</div>}
        <div className="menu-layout">
          <div className="stack">
            <h1 style={{ margin: '.2rem 0 0' }}>{tableCode && table ? `Table ${table.label}` : 'Order for pickup'}</h1>
            <LiveState live={menu}>{(m) => <MenuPicker menu={m} cart={cart} setCart={setCart} />}</LiveState>
          </div>
          <aside className="side-cart card stack" aria-label="Your order">
            <h2 style={{ margin: 0 }}>Your order</h2>
            {checkoutBody}
          </aside>
        </div>
      </main>
      {cartCount(cart) > 0 && menu.data && (
        <div className="cart-bar desktop-hide"><div className="inner row between nw">
          <span><b>{cartCount(cart)} item{cartCount(cart) > 1 ? 's' : ''}</b> · <Money p={cartTotal(cart, menu.data)} /></span>
          <button className="btn-gold btn-lg" onClick={() => setCheckout(true)}>View order</button>
        </div></div>
      )}
      {checkout && menu.data && <Modal title="Your order" onClose={() => setCheckout(false)}>{checkoutBody}</Modal>}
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
