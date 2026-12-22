import { useEffect, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { api, demo, requestId } from '../../data'
import type { Menu, Order } from '../../data/types'
import { DomainError } from '../../domain/states'
import { Banners, Logo, TopBar } from '../../app/shell'
import { DishArt, DishTile, Spice, StepArt, artFor } from '../../components/art'
import { ErrorBox, Loading, LiveState, Modal, Money, VegDot, errorText, fmtTime, useAction, useLive } from '../../components/ui'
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

function KitchenNow() {
  const board = useLive(() => api.getTokenBoard(), [], 15000)
  const p = board.data?.preparing.length ?? 0, r = board.data?.ready.length ?? 0
  if (!board.data) return null
  return (
    <Link to="/display/tokens" className="live-pill" aria-live="polite">
      <span className="pulse" aria-hidden="true" />
      {p + r === 0 ? 'Kitchen open, the pots are on' : `In the kitchen now: ${p} cooking${r ? ` · ${r} ready for pickup` : ''}`}
    </Link>
  )
}

const STEPS: { step: 'marinate' | 'layer' | 'seal' | 'dum'; title: string; text: string }[] = [
  { step: 'marinate', title: 'Marinate', text: 'Meat rests overnight in yoghurt, ginger, garlic and whole spices.' },
  { step: 'layer', title: 'Layer', text: 'Par-cooked basmati goes over it in layers, with saffron milk and fried onions.' },
  { step: 'seal', title: 'Seal', text: 'The handi lid is sealed with dough so no steam escapes.' },
  { step: 'dum', title: 'Dum', text: 'It cooks slowly in its own steam until every grain carries the flavour.' },
]

export function HomePage() {
  const menu = useMenu()
  const featured = (menu.data?.items ?? []).filter((i) => i.available).slice(0, 6)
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
            <KitchenNow />
          </div>
          <div className="art">
            <HandiArt />
            <Spice kind="anise" size={54} style={{ position: 'absolute', left: '6%', top: '18%' }} />
            <Spice kind="cardamom" size={46} style={{ position: 'absolute', right: '4%', top: '30%' }} />
            <Spice kind="chilli" size={56} style={{ position: 'absolute', left: '2%', bottom: '24%' }} />
            <Spice kind="bay" size={50} style={{ position: 'absolute', right: '8%', bottom: '14%' }} />
            <Spice kind="clove" size={34} style={{ position: 'absolute', left: '22%', top: '6%' }} />
          </div>
        </section>

        <section className="section">
          <div className="split-head">
            <h2>Four steps, about four hours, one pot.</h2>
            <p className="muted">Dum means breath. The rice and meat cook together in a sealed pot, so the steam and flavour stay inside.</p>
          </div>
          <ol className="process">
            {STEPS.map((s, i) => (
              <li key={s.step}>
                <StepArt step={s.step} />
                <span className="process-n">{i + 1}</span>
                <h3>{s.title}</h3>
                <p className="muted">{s.text}</p>
              </li>
            ))}
          </ol>
        </section>

        <section className="section">
          <div className="row between"><h2 style={{ margin: 0 }}>From the pot today</h2><Link to="/menu" className="btn btn-sm">Full menu</Link></div>
          {menu.loading && !menu.data ? <div className="dish-grid"><div className="skeleton" style={{ minHeight: 220 }} /><div className="skeleton" style={{ minHeight: 220 }} /></div> : featured.length === 0 ? <p className="muted">The menu appears here once the kitchen publishes it.</p> : (
            <div className="dish-grid">
              {featured.map((d) => {
                const a = artFor(d)
                return (
                  <Link key={d.id} to="/menu" className="dish-card">
                    <span className="dish-card-art"><DishArt kind={a.kind} tint={a.tint} size={132} /></span>
                    <span className="row between nw" style={{ alignItems: 'flex-start' }}>
                      <span className="stack" style={{ gap: '.25rem' }}>
                        <span className="row nw" style={{ gap: '.45rem' }}><VegDot veg={d.veg} /><b>{d.name}</b></span>
                        <span className="small muted">{d.description}</span>
                      </span>
                      <Money p={d.pricePaise} className="gold dish-price" compact />
                    </span>
                  </Link>
                )
              })}
            </div>
          )}
        </section>

        <section className="section">
          <h2>Three ways to order</h2>
          <div className="steps">
            <div className="way"><span className="n">1</span><div><h3>Pickup</h3><p className="muted">Choose on your phone, pay online and collect when your number lights up on the screen.</p><Link to="/menu">Start a pickup order</Link></div></div>
            <div className="way"><span className="n">2</span><div><h3>At your table</h3><p className="muted">Scan the code on the table. Your waiter confirms the order and it goes straight to the kitchen.</p></div></div>
            <div className="way"><span className="n">3</span><div><h3>At the kiosk</h3><p className="muted">Order and pay on the counter screen, then watch for your token.</p></div></div>
          </div>
        </section>

        <section className="section">
          <div className="club-band">
            <div className="stack">
              <h2>Four visits in a month, one biryani on us.</h2>
              <p>Scan the code on any paid bill and add your name and number. No OTP. Show your card for 5% off every time, and a free Chicken Dum Biryani arrives after a month with four visits.</p>
              <div><Link className="btn btn-lg" to="/membership">See my card</Link></div>
            </div>
            <div className="member-mock" aria-label="Example club card with three of four stamps">
              <div className="row between"><span className="brand-mini">Biryani Shiz Club</span><span className="mono">BS7K2Q9P</span></div>
              <div className="member-mock-name">Your name here</div>
              <div className="stamps">{[1, 2, 3, 4].map((n) => <div key={n} className={`stamp ${n <= 3 ? 'on' : ''}`}>{n <= 3 ? '★' : n}</div>)}</div>
              <div className="small">3 of 4 visits this month</div>
            </div>
          </div>
        </section>

        <footer className="footer">
          <span className="brand" style={{ fontSize: '1rem' }}><Logo /><span>BIRYANI <b>SHIZ</b></span></span>
          <span className="row" style={{ gap: '1.2rem' }}>
            <Link to="/menu">Menu</Link>
            <Link to="/membership">Club</Link>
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

const TRACK: { key: string; label: string; hint: string }[] = [
  { key: 'submitted', label: 'Received', hint: 'We have your order' },
  { key: 'accepted', label: 'Confirmed', hint: 'Sent to the kitchen' },
  { key: 'preparing', label: 'Cooking', hint: 'On the flame now' },
  { key: 'ready', label: 'Ready', hint: 'Come to the counter' },
]

function OrderStatusCard({ o }: { o: Order }) {
  const done = o.status === 'served' || o.status === 'collected' || o.status === 'closed'
  const idx = done ? TRACK.length : Math.max(0, TRACK.findIndex((t) => t.key === o.status))
  const total = o.items.filter((i) => !i.cancelled).reduce((a, i) => a + i.qty * i.unitPricePaise, 0)
  return (
    <div className="stack lg">
      <div className="token-hero">
        <div className="stack" style={{ gap: '.2rem' }}>
          <span className="muted">Your token</span>
          <span className="token-big">{o.token}</span>
          <span className="small muted">{o.tableLabel ? `Table ${o.tableLabel}` : o.source === 'dine_in' ? 'Dine in' : 'Pickup'} · placed {fmtTime(o.createdAt)}</span>
        </div>
        <div className={`token-pot ${o.status === 'preparing' || o.status === 'accepted' ? 'cooking' : ''}`}><DishArt kind="handi" tint="#e89a4b" size={120} /></div>
      </div>
      {o.status === 'cancelled' ? <div className="alert bad">This order was cancelled. Please speak to our staff.</div> : (
        <ol className="tracker" aria-label="Order progress">
          {TRACK.map((t, i) => (
            <li key={t.key} className={i < idx || done ? 'done' : i === idx ? 'now' : ''}>
              <span className="dot" aria-hidden="true">{i < idx || done ? '✓' : i + 1}</span>
              <span className="stack" style={{ gap: 0 }}><b>{t.label}</b><span className="tiny muted">{t.hint}</span></span>
            </li>
          ))}
        </ol>
      )}
      {done && <div className="alert ok">Enjoy your biryani. Scan the code on your paid receipt to collect a club stamp.</div>}
      {o.prepaid && o.invoiceId && <PrepayPanel invoiceId={o.invoiceId} />}
      <div className="card stack">
        <h3>Your order</h3>
        {o.items.map((i) => (
          <div key={i.id} className="row between nw small" style={{ textDecoration: i.cancelled ? 'line-through' : undefined, opacity: i.cancelled ? 0.55 : 1 }}>
            <span className="row nw" style={{ gap: '.6rem' }}><DishTile item={i} size={40} />{i.qty} × {i.name}</span><Money p={i.qty * i.unitPricePaise} />
          </div>
        ))}
        <div className="sep" />
        <div className="row between"><b>Item total</b><b><Money p={total} /></b></div>
      </div>
      <Link to="/menu" className="btn">Order something else</Link>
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
