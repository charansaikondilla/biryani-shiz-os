import { useState } from 'react'
import { Link } from 'react-router-dom'
import { api, requestId } from '../../data'
import type { Kot, Station } from '../../data/types'
import { Banners, Logo, TopBar } from '../../app/shell'
import { Empty, LiveState, Modal, Status, Tabs, fmtTime, useAction, useLive, useNow } from '../../components/ui'
import { minutesSince } from '../../domain/time'
import { OrderCard, OrderPad } from './FloorPages'
import { useMenu, PrepayPanel } from '../customer/CustomerPages'
import { CartSummary, MenuPicker, cartCount, cartLines, cartTotal, type Cart } from '../menu/MenuPicker'
import { Money } from '../../components/ui'

export function OrdersExecPage() {
  const [tab, setTab] = useState<'incoming' | 'active' | 'ready' | 'done'>('incoming')
  const [newOrder, setNewOrder] = useState(false)
  const statuses = { incoming: ['submitted'], active: ['accepted', 'preparing'], ready: ['ready'], done: ['collected', 'closed', 'cancelled'] } as const
  const live = useLive(() => api.listOrders({ sources: ['takeaway', 'pickup', 'kiosk'], statuses: [...statuses[tab]] }), [tab], 8000)
  return (
    <>
      <Banners />
      <TopBar title="Order executive" />
      <main className="page stack lg">
        <div className="row between"><h1 style={{ margin: 0 }}>Takeaway &amp; online</h1><button className="btn-gold" onClick={() => setNewOrder(true)}>+ New takeaway</button></div>
        <Tabs value={tab} onChange={setTab} items={[{ id: 'incoming', label: 'Incoming' }, { id: 'active', label: 'In kitchen' }, { id: 'ready', label: 'Ready for pickup' }, { id: 'done', label: 'Done' }]} />
        {tab === 'incoming' && <p className="small muted">Prepaid pickup/kiosk orders go to the kitchen automatically once the payment is verified; unpaid ones wait here.</p>}
        <LiveState live={live} isEmpty={(d) => d.length === 0} empty={<Empty title="No orders here" />}>
          {(os) => <div className="grid cols-2">{os.map((o) => (
            <div key={o.id} className="stack">
              <OrderCard o={o} onChange={live.reload} />
              {o.prepaid && o.status === 'submitted' && <span className="badge warn">Awaiting payment · cashier can take cash/card for token {o.token}</span>}
            </div>
          ))}</div>}
        </LiveState>
      </main>
      {newOrder && <Modal title="New takeaway order" onClose={() => setNewOrder(false)} wide><OrderPad source="takeaway" onDone={() => { setNewOrder(false); live.reload() }} /></Modal>}
    </>
  )
}

const STATIONS: (Station | 'all')[] = ['all', 'biryani', 'grill', 'beverages', 'desserts']
const LATE_MIN = 15

export function KitchenPage() {
  const [station, setStation] = useState<Station | 'all'>('all')
  const live = useLive(() => api.listKots(true), [], 6000)
  const now = useNow(15000)
  const { busy, run } = useAction()
  const kots = (live.data ?? []).filter((k) => station === 'all' || k.station === station)
  const move = (k: Kot, target: Kot['status']) => run(() => api.transitionKot(k.id, target, k.version)).then(live.reload)
  return (
    <>
      <Banners />
      <TopBar title="Kitchen display" wide right={<span className="small muted">{kots.length} open {kots.length === 1 ? 'ticket' : 'tickets'}</span>} />
      <main className="page wide stack">
        <Tabs value={station} onChange={setStation} items={STATIONS.map((s) => ({ id: s, label: s === 'all' ? 'All stations' : s[0].toUpperCase() + s.slice(1) }))} />
        <LiveState live={live} isEmpty={() => kots.length === 0} empty={<Empty title="All caught up 👨‍🍳">New tickets appear here automatically.</Empty>}>
          {() => (
            <div className="grid cols-3">
              {kots.map((k) => {
                const age = minutesSince(k.createdAt, now)
                return (
                  <article key={k.id} className={`kot ${k.status} ${age >= LATE_MIN ? 'late' : ''}`} aria-label={`Ticket token ${k.token}`}>
                    <div className="row between nw">
                      <b style={{ fontSize: '1.6rem' }}>#{k.token}</b>
                      <span className="row nw">{k.revision > 1 && <span className="badge warn">REV {k.revision}</span>}<Status s={k.status} /></span>
                    </div>
                    <div className="row between small"><span>{k.tableLabel ? `Table ${k.tableLabel}` : k.source === 'dine_in' ? 'Dine in' : k.source[0].toUpperCase() + k.source.slice(1)} · {k.station}</span><span className="muted">{fmtTime(k.createdAt)}</span></div>
                    <div className="kot-timer" role="img" aria-label={`${age} minutes of ${LATE_MIN}`}>
                      <i style={{ width: `${Math.min(100, (age / LATE_MIN) * 100)}%`, background: age >= LATE_MIN ? 'var(--bad)' : age >= LATE_MIN * 0.6 ? 'var(--warn)' : 'var(--ok)' }} />
                    </div>
                    <span className="small" style={{ color: age >= LATE_MIN ? 'var(--bad)' : 'var(--muted)', fontWeight: age >= LATE_MIN ? 700 : 400 }}>{age >= LATE_MIN ? `Late · ${age >= 60 ? `${Math.floor(age / 60)} h ${age % 60} min` : `${age} min`}` : `${age} of ${LATE_MIN} min`}</span>
                    <div className="items">
                      {k.items.map((i, idx) => <div key={idx} className={i.cancelled ? 'cx' : ''}>{i.qty} × {i.name}{i.note && !i.cancelled ? <div className="small gold">↳ {i.note}</div> : null}{i.cancelled ? ' (CANCEL)' : ''}</div>)}
                    </div>
                    <div className="row">
                      {k.status === 'queued' && <button className="btn-lg grow" disabled={busy} onClick={() => move(k, 'preparing')}>Start</button>}
                      {(k.status === 'preparing' || k.status === 'accepted') && <button className="btn-ok btn-lg grow" disabled={busy} onClick={() => move(k, 'ready')}>Ready</button>}
                      {k.items.every((i) => i.cancelled) && <button className="btn-lg grow" disabled={busy} onClick={() => move(k, 'cancelled')}>Acknowledge cancel</button>}
                    </div>
                  </article>
                )
              })}
            </div>
          )}
        </LiveState>
        <p className="tiny muted">Tickets older than {LATE_MIN} min are highlighted. After a reconnect the board reloads all pending tickets from the server.</p>
      </main>
    </>
  )
}

export function TokenDisplayPage() {
  const live = useLive(() => api.getTokenBoard(), [], 5000)
  const now = useNow(15000)
  return (
    <main className="page wide tv" style={{ padding: '1.2rem 1.6rem' }}>
      <div className="row between" style={{ marginBottom: '1.2rem' }}>
        <span className="brand" style={{ fontSize: '1.6rem' }}><Logo /><span>BIRYANI <b>SHIZ</b></span></span>
        <span className="tv-clock">{new Date(now).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata' })}</span>
      </div>
      <LiveState live={live}>
        {(b) => {
          const newest = b.ready.length ? b.ready[b.ready.length - 1] : null
          return (
            <div className="tokens">
              <section className="col"><h2 className="muted">Cooking</h2><div>{b.preparing.length ? b.preparing.map((t) => <span key={t} className="num">{t}</span>) : <p className="muted">No orders cooking right now</p>}</div></section>
              <section className="col ready">
                <h2 style={{ color: 'var(--accent)' }}>Ready to collect</h2>
                {newest !== null && <div className="now-serving" key={newest}><span className="muted">Now serving</span><span className="now-num">{newest}</span></div>}
                <div aria-live="polite">{b.ready.length > 1 ? b.ready.slice(0, -1).map((t) => <span key={t} className="num">{t}</span>) : b.ready.length === 0 ? <p className="muted">Ready orders appear here</p> : null}</div>
              </section>
            </div>
          )
        }}
      </LiveState>
      <p className="muted center" style={{ marginTop: '1rem', fontSize: '1.1rem' }}>Please collect at the counter when your number shows. Thank you for waiting.</p>
    </main>
  )
}

export function KioskPage() {
  const menu = useMenu()
  const [cart, setCart] = useState<Cart>({})
  const [step, setStep] = useState<'menu' | 'review' | 'pay'>('menu')
  const [name, setName] = useState('')
  const [order, setOrder] = useState<{ id: string; token: number; invoiceId: string | null } | null>(null)
  const { busy, run } = useAction()
  const reset = () => { setCart({}); setStep('menu'); setName(''); setOrder(null) }
  const place = () => run(async () => {
    try {
      const o = await api.submitPublicOrder({ source: 'kiosk', items: cartLines(cart), menuVersion: menu.data!.version, customerName: name, requestId: requestId() })
      setOrder({ id: o.id, token: o.token, invoiceId: o.invoiceId }); setStep('pay')
    } catch (e) { await menu.reload(); throw e }
  })
  return (
    <div style={{ minHeight: '100vh' }}>
      <header className="topbar wide"><div className="inner"><span className="brand"><span>BIRYANI <b>SHIZ</b></span></span><span className="grow" /><span className="small muted">Self-order kiosk</span>{step !== 'menu' && <button className="btn-sm" onClick={reset}>Start over</button>}</div></header>
      <main className="page wide">
        {step === 'menu' && <LiveState live={menu}>{(m) => <MenuPicker menu={m} cart={cart} setCart={setCart} large />}</LiveState>}
        {step === 'review' && menu.data && (
          <div className="page narrow stack lg">
            <h1>Review your order</h1>
            <CartSummary menu={menu.data} cart={cart} setCart={setCart} />
            <label className="field">Your first name<input value={name} onChange={(e) => setName(e.target.value)} maxLength={40} /></label>
            <button className="btn-gold btn-lg" disabled={busy || !name.trim() || cartCount(cart) === 0} onClick={place}>Confirm &amp; pay</button>
            <button onClick={() => setStep('menu')}>Back to menu</button>
          </div>
        )}
        {step === 'pay' && order && (
          <div className="page narrow stack lg center">
            <h1>Token <span className="gold">{order.token}</span></h1>
            {order.invoiceId && <PrepayPanel invoiceId={order.invoiceId} />}
            <p className="muted">Watch the screen for your token. Thank you!</p>
            <button className="btn-lg" onClick={reset}>New order</button>
          </div>
        )}
      </main>
      {step === 'menu' && cartCount(cart) > 0 && menu.data && (
        <div className="cart-bar"><div className="inner row between nw"><span className="btn-lg"><b>{cartCount(cart)} item(s) · <Money p={cartTotal(cart, menu.data)} /></b></span><button className="btn-gold btn-lg" onClick={() => setStep('review')}>Review order →</button></div></div>
      )}
      <p className="tiny muted center" style={{ paddingBottom: '5rem' }}>Kiosk mode has no access to staff or customer history. <Link to="/">Exit</Link></p>
    </div>
  )
}
