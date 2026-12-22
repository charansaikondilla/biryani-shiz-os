import { useEffect, useMemo, useState, type CSSProperties } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { api, requestId } from '../../data'
import type { ClaimPreview, ClaimResult, CustomerHome } from '../../data/types'
import { Banners, TopBar } from '../../app/shell'
import { DishArt, DishTile, Spice } from '../../components/art'
import { ErrorBox, Money, errorText } from '../../components/ui'

/**
 * The page a guest lands on after scanning the club QR (waiter's tablet, receipt, or "Join the club" after paying).
 * One screen: the free-biryani offer, their bill, name + phone, then an animated card activation.
 */
export function ClaimPage() {
  const [sp, setSp] = useSearchParams()
  const [token] = useState(() => sp.get('t') ?? '')
  const [preview, setPreview] = useState<ClaimPreview | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [existing, setExisting] = useState<CustomerHome | null | undefined>(undefined)
  const [name, setName] = useState('')
  const [phone, setPhone] = useState('')
  const [touched, setTouched] = useState(false)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [result, setResult] = useState<ClaimResult | null>(null)
  const nav = useNavigate()

  // Read the code once, then remove it from the address bar (no leaking through screenshots or history).
  useEffect(() => { if (sp.get('t')) setSp({}, { replace: true }) }, [sp, setSp])
  useEffect(() => {
    if (!token) return
    let alive = true
    api.previewClaim(token).then((p) => alive && setPreview(p)).catch((e) => alive && setLoadError(errorText(e)))
    api.customerHome().then((h) => alive && setExisting(h)).catch(() => alive && setExisting(null))
    return () => { alive = false }
  }, [token])

  const digits = phone.replace(/\D/g, '').replace(/^91(?=\d{10}$)/, '')
  const nameOk = name.trim().length >= 2
  const phoneOk = /^[6-9]\d{9}$/.test(digits)

  async function activate() {
    setTouched(true)
    if (!existing && (!nameOk || !phoneOk)) return
    setBusy(true); setErr(null)
    try { setResult(await api.claimPaidBill({ token, name: name.trim(), phone: digits, marketingConsent: false, requestId: requestId() })) }
    catch (e) { setErr(errorText(e)) }
    finally { setBusy(false) }
  }

  const offer = preview?.offer ?? { visitsRequired: 4, rewardItemName: 'Chicken Dum Biryani', memberDiscountBp: 500, minBillPaise: 0 }

  return (
    <>
      <Banners />
      <TopBar title="Biryani Shiz club" />
      <main className="page narrow join">
        {result ? (
          <Activated result={result} rewardItemName={offer.rewardItemName} onOpen={() => nav('/membership')} />
        ) : !token ? (
          <Problem title="This link has no club code" text="Scan the QR your waiter shows you, or the one on your paid receipt." />
        ) : loadError ? (
          <Problem title="This club code doesn't work" text={loadError} />
        ) : !preview ? (
          <div className="join-skeleton" aria-busy="true"><div className="skeleton" /><div className="skeleton" /><div className="skeleton" /></div>
        ) : (
          <>
            <OfferHero visits={offer.visitsRequired} reward={offer.rewardItemName} discountBp={offer.memberDiscountBp} />

            <BillCard p={preview} />

            {preview.status === 'ready' && (
              <section className="join-form" aria-labelledby="join-h">
                {existing ? (
                  <>
                    <h2 id="join-h">Welcome back, {existing.member.name.split(' ')[0]}</h2>
                    <p className="muted">Add this visit to your card · {existing.member.stampsThisMonth} of {existing.member.visitsRequired} so far this month.</p>
                    {err && <ErrorBox text={err} />}
                    <button className="join-cta" disabled={busy} onClick={activate}>{busy ? 'Adding…' : 'Add today\u2019s stamp'}</button>
                  </>
                ) : (
                  <form onSubmit={(e) => { e.preventDefault(); activate() }} noValidate>
                    <h2 id="join-h">Activate your free card</h2>
                    <p className="muted small">Takes 10 seconds. No OTP, no password.</p>
                    <label className="join-field">
                      <span>Your name</span>
                      <input value={name} onChange={(e) => setName(e.target.value)} maxLength={60} autoComplete="name" autoCapitalize="words" placeholder="e.g. Meera" aria-invalid={touched && !nameOk} />
                      {touched && !nameOk && <em>Please enter your name</em>}
                    </label>
                    <label className="join-field">
                      <span>Phone number</span>
                      <div className="join-phone">
                        <b aria-hidden="true">+91</b>
                        <input value={phone} onChange={(e) => setPhone(e.target.value.replace(/[^\d\s+-]/g, ''))} inputMode="numeric" autoComplete="tel-national" placeholder="98765 43210" maxLength={16} aria-invalid={touched && !phoneOk} aria-describedby="phone-help" />
                      </div>
                      {touched && !phoneOk ? <em>Enter a 10-digit mobile number</em> : <small id="phone-help">Only to send your rewards. Never shown to staff screens.</small>}
                    </label>
                    {err && <ErrorBox text={err} />}
                    <button type="submit" className="join-cta" disabled={busy}>
                      {busy ? 'Activating…' : <>Activate card and collect stamp <span aria-hidden="true">→</span></>}
                    </button>
                    <p className="tiny muted center">By joining you agree to the <Link to="/privacy">club terms and privacy notice</Link>.</p>
                  </form>
                )}
              </section>
            )}
            {preview.status === 'unpaid' && <Problem title="This bill isn't paid yet" text="Once it's paid, this page will let you join. Ask your waiter if you've already paid." />}
            {preview.status === 'expired' && <Problem title="This club code has expired" text="Codes work for 3 days. Ask your waiter or the counter to show a new one." />}
            {preview.status === 'claimed' && (
              existing
                ? <div className="join-form center stack"><h2>Already on your card ★</h2><p className="muted">This bill is stamped for {existing.member.name}.</p><button className="join-cta" onClick={() => nav('/membership')}>Open my card</button></div>
                : <Problem title="This bill already has its stamp" text="Each bill can be claimed once. If that wasn't you, please tell the counter." />
            )}
          </>
        )}
      </main>
    </>
  )
}

export function OfferHero({ visits, reward, discountBp }: { visits: number; reward: string; discountBp: number }) {
  const slots = Math.min(Math.max(visits, 1), 8)
  return (
    <section className="join-hero" aria-label="Club offer">
      <Spice kind="anise" size={34} style={{ position: 'absolute', top: 14, right: 18, opacity: 0.8 }} />
      <Spice kind="cardamom" size={24} style={{ position: 'absolute', top: 58, right: 26, opacity: 0.6 }} />
      <span className="join-chip">Free to join</span>
      <h1>Your {ordinal(visits)} visit<br /><span>is a free biryani</span></h1>
      <p>Visit {visits} times in a month and we bring you a {reward} on the house. Plus {discountBp / 100}% off every bill as a member.</p>
      <ol className="join-stamps" aria-label={`Visit 1 is today; visit ${visits} earns a free ${reward}`}>
        {Array.from({ length: slots }, (_, i) => (
          <li key={i} className={i === 0 ? 'today' : i === slots - 1 ? 'free' : ''} style={{ '--i': i } as CSSProperties}>
            {i === 0 ? <><span className="join-star">★</span><small>Today</small></> : i === slots - 1 ? <><DishArt kind="handi" tint="#c8692c" size={40} /><small>Free</small></> : <><span>{i + 1}</span><small>Visit</small></>}
          </li>
        ))}
      </ol>
    </section>
  )
}

function BillCard({ p }: { p: ClaimPreview }) {
  const [open, setOpen] = useState(p.lines.length <= 3)
  return (
    <section className="join-bill" aria-label="Your bill">
      <div className="row between nw">
        <div>
          <div className="small muted">{p.tableLabel ? `Table ${p.tableLabel} · ` : ''}Token {p.token}</div>
          <b>Your bill</b>
        </div>
        <div className="right">
          <div className="join-total"><Money p={p.totalPaise} /></div>
          {p.status !== 'unpaid' ? <span className="join-paid">✓ Paid</span> : <span className="join-unpaid">Not paid yet</span>}
        </div>
      </div>
      {open ? (
        <div className="join-lines">
          {p.lines.map((l, i) => (
            <div key={i} className="row between nw small">
              <span className="row nw" style={{ gap: '.55rem' }}><DishTile item={{ name: l.name }} size={34} />{l.qty} × {l.name}</span>
              <Money p={l.amountPaise} />
            </div>
          ))}
          <div className="join-sums small">
            <span>Items <Money p={p.subtotalPaise} /></span>
            {p.discountPaise > 0 && <span>Discount − <Money p={p.discountPaise} /></span>}
            <span>Tax <Money p={p.taxPaise} /></span>
            {p.roundOffPaise !== 0 && <span>Rounding <Money p={p.roundOffPaise} /></span>}
          </div>
        </div>
      ) : (
        <button className="join-more" onClick={() => setOpen(true)}>{p.lines.length} items · show details</button>
      )}
      {p.status === 'ready' && !p.eligibleForStamp && <p className="tiny muted" style={{ margin: 0 }}>This bill is below the minimum for a stamp, but you can still join and get member prices next time.</p>}
      {p.number && <div className="tiny muted">Bill {p.number}</div>}
    </section>
  )
}

export function Activated({ result, rewardItemName, onOpen }: { result: ClaimResult; rewardItemName: string; onOpen: () => void }) {
  const m = result.member
  const left = Math.max(0, m.visitsRequired - m.stampsThisMonth)
  const [copied, setCopied] = useState(false)
  const confetti = useMemo(() => Array.from({ length: 28 }, (_, i) => ({
    '--x': `${Math.round(Math.cos((i / 28) * Math.PI * 2) * (90 + (i % 4) * 30))}px`,
    '--y': `${Math.round(Math.sin((i / 28) * Math.PI * 2) * (70 + (i % 3) * 30) - 40)}px`,
    '--r': `${(i * 47) % 360}deg`, '--d': `${(i % 7) * 40}ms`,
    background: ['#f0a830', '#e07b24', '#7cc46b', '#f3ecdf', '#c8692c'][i % 5],
  }) as CSSProperties), [])

  return (
    <div className="activate" role="status" aria-live="polite">
      <div className="activate-stage">
        <div className="activate-burst" aria-hidden="true">{confetti.map((s, i) => <i key={i} style={s} />)}</div>
        <div className="club-card">
          <div className="club-card-shine" aria-hidden="true" />
          <div className="row between nw">
            <span className="club-card-brand">BIRYANI <b>SHIZ</b> CLUB</span>
            <span className="mono small">{m.memberCode}</span>
          </div>
          <div className="club-card-name">{m.name}</div>
          <div className="club-card-stamps" aria-label={`${m.stampsThisMonth} of ${m.visitsRequired} stamps this month`}>
            {Array.from({ length: Math.min(m.visitsRequired, 8) }, (_, i) => (
              <span key={i} className={i < m.stampsThisMonth ? (i === m.stampsThisMonth - 1 && result.stampAwarded ? 'on new' : 'on') : ''}>{i < m.stampsThisMonth ? '★' : i + 1}</span>
            ))}
          </div>
          <div className="row between nw tiny club-card-foot"><span>Member since {new Date(m.createdAt).toLocaleDateString('en-IN', { month: 'short', year: 'numeric' })}</span><span>{m.phoneMasked}</span></div>
        </div>
      </div>

      <FreeBiryaniMeter stamps={m.stampsThisMonth} required={m.visitsRequired} reward={rewardItemName} />

      <div className="activate-text">
        <h1>{result.alreadyMember ? 'Stamp added' : 'Card activated'} <span aria-hidden="true">✓</span></h1>
        <p>
          {result.stampAwarded
            ? left === 0 ? <>That's {m.visitsRequired} visits — your free {rewardItemName} is on its way to your card.</> : <>{left} more {left === 1 ? 'visit' : 'visits'} this month for a free {rewardItemName}.</>
            : <>Your card is ready. This bill didn't earn a stamp ({(result.stampReason ?? '').replace(/_/g, ' ').toLowerCase()}).</>}
        </p>
      </div>

      {result.recoveryCode && (
        <div className="activate-recovery">
          <b>Save this code to keep your card on a new phone</b>
          <span className="mono">{result.recoveryCode}</span>
          <button className="btn btn-sm" onClick={() => navigator.clipboard?.writeText(result.recoveryCode!).then(() => setCopied(true)).catch(() => {})}>{copied ? 'Copied ✓' : 'Copy code'}</button>
          <span className="tiny">We show it only once. Take a screenshot.</span>
        </div>
      )}

      <button className="join-cta" onClick={onOpen}>Open my card</button>
      <p className="tiny muted center">Show the card QR at your next visit for member prices.</p>
    </div>
  )
}

/** The "free biryani" screen: a ring that fills with this month's visits around the reward pot. */
export function FreeBiryaniMeter({ stamps, required, reward }: { stamps: number; required: number; reward: string }) {
  const done = Math.min(stamps, required)
  const left = Math.max(0, required - stamps)
  const r = 84, c = 2 * Math.PI * r
  return (
    <section className={`free-meter${left === 0 ? ' won' : ''}`} aria-label={left === 0 ? `Free ${reward} unlocked` : `${done} of ${required} visits towards a free ${reward}`}>
      <div className="free-ring">
        <svg viewBox="0 0 200 200" aria-hidden="true">
          <circle cx="100" cy="100" r={r} className="free-ring-track" />
          <circle cx="100" cy="100" r={r} className="free-ring-fill" style={{ strokeDasharray: c, '--to': c * (1 - done / required) } as CSSProperties} transform="rotate(-90 100 100)" />
          {Array.from({ length: required }, (_, i) => {
            const a = (i / required) * Math.PI * 2 - Math.PI / 2
            return <circle key={i} cx={100 + Math.cos(a) * r} cy={100 + Math.sin(a) * r} r="7" className={i < done ? 'free-dot on' : 'free-dot'} />
          })}
        </svg>
        <div className="free-pot"><DishArt kind="handi" tint="#c8692c" size={104} /></div>
        <span className="free-steam" aria-hidden="true"><i /><i /><i /></span>
      </div>
      <div className="free-copy">
        <span className="free-tag">{left === 0 ? 'Unlocked' : 'Free biryani'}</span>
        <h2>{left === 0 ? <>Your free {reward} is unlocked!</> : <><b>{left}</b> {left === 1 ? 'visit' : 'visits'} to a free {reward}</>}</h2>
        <p className="muted small">{left === 0 ? 'It arrives on your card as a voucher at month-end. Show it at the counter.' : `${done} of ${required} visits this month. Every paid bill adds a stamp, one per day.`}</p>
      </div>
    </section>
  )
}

function Problem({ title, text }: { title: string; text: string }) {
  return (
    <div className="join-problem">
      <DishArt kind="handi" tint="#8a6a4a" size={88} />
      <h2>{title}</h2>
      <p className="muted">{text}</p>
      <Link className="btn" to="/">Go to the home page</Link>
    </div>
  )
}

function ordinal(n: number) {
  const s = ['th', 'st', 'nd', 'rd'], v = n % 100
  return n + (s[(v - 20) % 10] || s[v] || s[0])
}
