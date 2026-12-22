import { useEffect, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { api } from '../../data'
import type { Invoice } from '../../data/types'
import { Banners, TopBar } from '../../app/shell'
import { DishTile } from '../../components/art'
import { ErrorBox, Loading, Money, errorText } from '../../components/ui'
import { PayButton } from '../payments/PayButton'

/** Opened from the QR the waiter shows at the table: see the bill, pay on this phone, then join the club. */
export function BillPage() {
  const { id = '' } = useParams()
  const [params] = useSearchParams()
  const key = params.get('k') ?? ''
  const nav = useNavigate()
  const [inv, setInv] = useState<Invoice | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [joining, setJoining] = useState(false)

  // Open once with the key (this is what lets this phone pay), then follow the bill.
  useEffect(() => {
    let alive = true
    api.openTableBill(id, key).then((i) => alive && setInv(i)).catch((e) => alive && setError(errorText(e)))
    return () => { alive = false }
  }, [id, key])
  useEffect(() => {
    if (!inv || inv.claimed) return
    const t = window.setInterval(() => { api.getInvoice(id).then(setInv).catch(() => {}) }, inv.settlement === 'settled' ? 15000 : 4000)
    return () => window.clearInterval(t)
  }, [id, inv])

  async function join() {
    setJoining(true)
    try {
      const url = await api.billClaimLink(id)
      if (!url) { setInv(await api.getInvoice(id)); return }
      nav(`/membership/claim?t=${encodeURIComponent(url.split('t=')[1] ?? '')}`)
    } catch (e) { setError(errorText(e)) } finally { setJoining(false) }
  }

  if (error && !inv) return (<><TopBar title="Your bill" /><main className="page narrow stack"><ErrorBox text={error} /><Link className="btn" to="/">Back to home</Link></main></>)
  if (!inv) return (<><TopBar title="Your bill" /><main className="page narrow"><Loading label="Opening your bill…" /></main></>)

  const due = inv.totalPaise - inv.paidPaise
  const paid = inv.settlement === 'settled'
  return (
    <>
      <Banners />
      <TopBar title="Your bill" />
      <main className="page narrow stack">
        <div className="bill-hero stack" style={{ gap: '.35rem' }}>
          <span className="small muted">{inv.tableLabel ? `Table ${inv.tableLabel}` : 'Your order'} · token {inv.token}</span>
          <div className="big"><Money p={paid ? inv.totalPaise : due} /></div>
          <span className="small muted">{paid ? 'Paid in full' : inv.paidPaise > 0 ? <>Still to pay · <Money p={inv.paidPaise} /> already paid</> : 'To pay'} · bill {inv.number}</span>
        </div>

        {paid ? (
          <div className="bill-paid" role="status">
            <svg className="gw-tick" viewBox="0 0 52 52" aria-hidden="true"><circle cx="26" cy="26" r="24" /><path d="M15 27l7 7 15-16" /></svg>
            <h2>Thank you, it's paid</h2>
            <p className="small muted">Your receipt is saved with the restaurant. See you again soon.</p>
          </div>
        ) : (
          <div className="card stack">
            <PayButton invoiceId={inv.id} amountPaise={due} onPaid={() => api.getInvoice(id).then(setInv)} />
            <p className="tiny muted">Or pay your waiter by cash or card. This page updates on its own once payment is confirmed.</p>
          </div>
        )}

        {paid && !inv.claimed && (
          <div className="club-cta">
            <div className="grow">
              <h3>Collect today's stamp</h3>
              <p className="small">Join the Biryani Shiz club with your name and number. Four visits a month earns a free Chicken Dum Biryani.</p>
            </div>
            <button className="btn" disabled={joining} onClick={join}>{joining ? 'Opening…' : 'Join the club'}</button>
          </div>
        )}
        {paid && inv.claimed && (
          <div className="card gold row between">
            <span>★ Stamp collected{inv.memberName ? ` for ${inv.memberName}` : ''}</span>
            <Link className="btn btn-gold" to="/membership">Open my card</Link>
          </div>
        )}
        {error && <ErrorBox text={error} />}

        <div className="card stack">
          <h3 style={{ margin: 0 }}>What you had</h3>
          <div className="bill-lines">
            {inv.lines.map((l) => (
              <div key={l.orderItemId} className="row between nw small">
                <span className="row nw" style={{ gap: '.6rem' }}><DishTile item={{ name: l.name }} size={38} />{l.qty} × {l.name}</span>
                <Money p={l.qty * l.unitPricePaise} />
              </div>
            ))}
          </div>
          <div className="sep" />
          <div className="row between small"><span className="muted">Items</span><Money p={inv.subtotalPaise} /></div>
          {inv.discountPaise > 0 && <div className="row between small"><span className="muted">Discount</span><span>− <Money p={inv.discountPaise} /></span></div>}
          <div className="row between small"><span className="muted">Tax</span><Money p={inv.taxPaise} /></div>
          {inv.roundOffPaise !== 0 && <div className="row between small"><span className="muted">Rounding</span><Money p={inv.roundOffPaise} /></div>}
          <div className="row between"><b>Total</b><b><Money p={inv.totalPaise} /></b></div>
        </div>
      </main>
    </>
  )
}
