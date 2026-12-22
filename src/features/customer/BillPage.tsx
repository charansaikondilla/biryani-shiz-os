import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import { api, requestId } from '../../data'
import type { ClaimResult, ClubOffer, CustomerHome, Invoice } from '../../data/types'
import { Banners, TopBar } from '../../app/shell'
import { DishTile } from '../../components/art'
import { ErrorBox, Loading, Money, errorText } from '../../components/ui'
import { PayButton } from '../payments/PayButton'
import { Activated, OfferHero } from '../loyalty/JoinClubPage'

type Pending = { name: string; phone: string }
const pendingKey = (id: string) => `bs.pendingJoin.${id}`
const readPending = (id: string): Pending | null => { try { return JSON.parse(sessionStorage.getItem(pendingKey(id)) ?? 'null') } catch { return null } }
const writePending = (id: string, p: Pending | null) => { try { if (p) sessionStorage.setItem(pendingKey(id), JSON.stringify(p)); else sessionStorage.removeItem(pendingKey(id)) } catch { /* private mode */ } }

/**
 * Opened from the QR the waiter shows at the table.
 * 1. Join first: name + phone (free biryani offer). Can be skipped.
 * 2. See the bill and pay on this phone.
 * 3. As soon as the payment is confirmed, the card activates by itself and shows the free-biryani progress.
 */
export function BillPage() {
  const { id = '' } = useParams()
  const [params] = useSearchParams()
  const key = params.get('k') ?? ''
  const [inv, setInv] = useState<Invoice | null>(null)
  const [offer, setOffer] = useState<ClubOffer | null>(null)
  const [home, setHome] = useState<CustomerHome | null | undefined>(undefined)
  const [pending, setPending] = useState<Pending | null>(() => readPending(id))
  const [skipped, setSkipped] = useState(false)
  const [result, setResult] = useState<ClaimResult | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [claimError, setClaimError] = useState<string | null>(null)
  const claiming = useRef(false)

  useEffect(() => {
    let alive = true
    api.openTableBill(id, key).then((i) => alive && setInv(i)).catch((e) => alive && setError(errorText(e)))
    api.clubOffer().then((o) => alive && setOffer(o)).catch(() => {})
    api.customerHome().then((h) => alive && setHome(h)).catch(() => alive && setHome(null))
    return () => { alive = false }
  }, [id, key])

  // Follow the bill until it is paid and claimed.
  useEffect(() => {
    if (!inv || result || inv.claimed) return
    const t = window.setInterval(() => { api.getInvoice(id).then(setInv).catch(() => {}) }, inv.settlement === 'settled' ? 15000 : 4000)
    return () => window.clearInterval(t)
  }, [id, inv, result])

  const claim = useCallback(async (details: Pending | null) => {
    if (claiming.current) return
    claiming.current = true; setClaimError(null)
    try {
      const url = await api.billClaimLink(id)
      if (!url) { setInv(await api.getInvoice(id)); return }
      const token = url.split('t=')[1] ?? ''
      const r = await api.claimPaidBill({ token, name: details?.name ?? '', phone: details?.phone ?? '', marketingConsent: false, requestId: requestId() })
      writePending(id, null)
      setResult(r)
    } catch (e) { setClaimError(errorText(e)) } finally { claiming.current = false }
  }, [id])

  // Paid + we know who they are (details given, or already a member on this phone) → activate automatically, once.
  const paid = inv?.settlement === 'settled'
  const autoTried = useRef(false)
  useEffect(() => {
    if (paid && !inv?.claimed && !result && home !== undefined && (pending || home) && !autoTried.current) { autoTried.current = true; claim(pending) }
  }, [paid, inv?.claimed, result, home, pending, claim])

  const rewardName = offer?.rewardItemName ?? 'Chicken Dum Biryani'

  if (error && !inv) return (<><Banners /><TopBar title="Your bill" /><main className="page narrow stack"><ErrorBox text={error} /><Link className="btn" to="/">Back to home</Link></main></>)
  if (!inv || home === undefined) return (<><Banners /><TopBar title="Your bill" /><main className="page narrow"><Loading label="Opening your bill…" /></main></>)

  if (result) return (<><Banners /><TopBar title="Biryani Shiz club" /><main className="page narrow join"><Activated result={result} rewardItemName={rewardName} onOpen={() => { location.hash = '#/membership' }} /></main></>)

  const showJoin = !home && !pending && !skipped && !inv.claimed
  if (showJoin) {
    return (
      <>
        <Banners />
        <TopBar title="Welcome" />
        <main className="page narrow join">
          {offer && <OfferHero visits={offer.visitsRequired} reward={offer.rewardItemName} discountBp={offer.memberDiscountBp} />}
          <JoinForm
            heading={paid ? 'Activate your free card' : 'Get your free biryani card'}
            sub={paid ? 'Your bill is paid. Add your name and number to collect today\u2019s stamp.' : 'Add your name and number now. Your card switches on the moment you pay.'}
            cta={paid ? 'Activate card' : 'Continue to my bill'}
            onSubmit={(p) => { writePending(id, p); setPending(p); if (paid) { autoTried.current = true; claim(p) } }}
          />
          <button className="join-skip" onClick={() => setSkipped(true)}>Skip, just show my bill</button>
          <MiniBill inv={inv} />
        </main>
      </>
    )
  }

  const due = inv.totalPaise - inv.paidPaise
  return (
    <>
      <Banners />
      <TopBar title="Your bill" />
      <main className="page narrow stack">
        {(pending || home) && !inv.claimed && (
          <div className="join-pending" role="status">
            <span className="join-pending-star" aria-hidden="true">★</span>
            <div>
              <b>{pending ? `${pending.name.split(' ')[0]}, your card is ready to activate` : `Welcome back, ${home!.member.name.split(' ')[0]}`}</b>
              <div className="small muted">{paid ? (claimError ? 'We couldn\u2019t activate it yet.' : 'Activating your card…') : `Pay below and today's stamp lands on your card automatically.`}</div>
            </div>
          </div>
        )}

        <div className="bill-hero stack" style={{ gap: '.35rem' }}>
          <span className="small muted">{inv.tableLabel ? `Table ${inv.tableLabel}` : 'Your order'} · token {inv.token}</span>
          <div className="big"><Money p={paid ? inv.totalPaise : due} /></div>
          <span className="small muted">{paid ? 'Paid in full' : inv.paidPaise > 0 ? <>Still to pay · <Money p={inv.paidPaise} /> already paid</> : 'To pay'} · bill {inv.number}</span>
        </div>

        {paid ? (
          <div className="bill-paid" role="status">
            <svg className="gw-tick" viewBox="0 0 52 52" aria-hidden="true"><circle cx="26" cy="26" r="24" /><path d="M15 27l7 7 15-16" /></svg>
            <h2>Thank you, it's paid</h2>
            <p className="small muted">Your receipt is saved with the restaurant.</p>
          </div>
        ) : (
          <div className="card stack">
            <PayButton invoiceId={inv.id} amountPaise={due} onPaid={() => api.getInvoice(id).then(setInv)} />
            <p className="tiny muted">Or pay your waiter by cash or card. This page updates on its own once payment is confirmed.</p>
          </div>
        )}

        {claimError && <ErrorBox text={claimError} />}
        {paid && !inv.claimed && !pending && !home && (
          <JoinForm heading="Collect today's stamp" sub={`Name and number only. ${offer?.visitsRequired ?? 4} visits a month = a free ${rewardName}.`} cta="Activate card" onSubmit={(p) => { setPending(p); autoTried.current = true; claim(p) }} />
        )}
        {paid && claimError && (pending || home) && <button className="btn" onClick={() => claim(pending)}>Try activating again</button>}
        {paid && inv.claimed && (
          <div className="card gold row between">
            <span>★ Stamp collected{inv.memberName ? ` for ${inv.memberName}` : ''}</span>
            <Link className="btn btn-gold" to="/membership">Open my card</Link>
          </div>
        )}

        <MiniBill inv={inv} open />
      </main>
    </>
  )
}

function JoinForm({ heading, sub, cta, onSubmit }: { heading: string; sub: string; cta: string; onSubmit: (p: Pending) => void }) {
  const [name, setName] = useState('')
  const [phone, setPhone] = useState('')
  const [touched, setTouched] = useState(false)
  const digits = phone.replace(/\D/g, '').replace(/^91(?=\d{10}$)/, '')
  const nameOk = name.trim().length >= 2
  const phoneOk = /^[6-9]\d{9}$/.test(digits)
  return (
    <section className="join-form">
      <form noValidate onSubmit={(e) => { e.preventDefault(); setTouched(true); if (nameOk && phoneOk) onSubmit({ name: name.trim(), phone: digits }) }}>
        <h2>{heading}</h2>
        <p className="muted small">{sub}</p>
        <label className="join-field">
          <span>Your name</span>
          <input value={name} onChange={(e) => setName(e.target.value)} maxLength={60} autoComplete="name" autoCapitalize="words" placeholder="e.g. Meera" aria-invalid={touched && !nameOk} />
          {touched && !nameOk && <em>Please enter your name</em>}
        </label>
        <label className="join-field">
          <span>Phone number</span>
          <div className="join-phone">
            <b aria-hidden="true">+91</b>
            <input value={phone} onChange={(e) => setPhone(e.target.value.replace(/[^\d\s+-]/g, ''))} inputMode="numeric" autoComplete="tel-national" placeholder="98765 43210" maxLength={16} aria-invalid={touched && !phoneOk} />
          </div>
          {touched && !phoneOk ? <em>Enter a 10-digit mobile number</em> : <small>No OTP. Only used to send your rewards.</small>}
        </label>
        <button type="submit" className="join-cta">{cta} <span aria-hidden="true">→</span></button>
        <p className="tiny muted center">By joining you agree to the <Link to="/privacy">club terms and privacy notice</Link>.</p>
      </form>
    </section>
  )
}

function MiniBill({ inv, open = false }: { inv: Invoice; open?: boolean }) {
  const [show, setShow] = useState(open)
  return (
    <section className="join-bill">
      <div className="row between nw">
        <div><div className="small muted">{inv.tableLabel ? `Table ${inv.tableLabel} · ` : ''}Token {inv.token}</div><b>What you had</b></div>
        <div className="right"><div className="join-total"><Money p={inv.totalPaise} /></div>{inv.settlement === 'settled' ? <span className="join-paid">✓ Paid</span> : <span className="join-unpaid">To pay</span>}</div>
      </div>
      {show ? (
        <div className="join-lines">
          {inv.lines.map((l) => (
            <div key={l.orderItemId} className="row between nw small">
              <span className="row nw" style={{ gap: '.55rem' }}><DishTile item={{ name: l.name }} size={34} />{l.qty} × {l.name}</span>
              <Money p={l.qty * l.unitPricePaise} />
            </div>
          ))}
          <div className="join-sums small">
            <span>Items <Money p={inv.subtotalPaise} /></span>
            {inv.discountPaise > 0 && <span>Discount − <Money p={inv.discountPaise} /></span>}
            <span>Tax <Money p={inv.taxPaise} /></span>
            {inv.roundOffPaise !== 0 && <span>Rounding <Money p={inv.roundOffPaise} /></span>}
          </div>
        </div>
      ) : <button className="join-more" onClick={() => setShow(true)}>{inv.lines.length} {inv.lines.length === 1 ? 'item' : 'items'} · show details</button>}
    </section>
  )
}
