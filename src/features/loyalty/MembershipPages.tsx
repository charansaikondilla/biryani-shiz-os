import { useEffect, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { api, requestId } from '../../data'
import type { ClaimResult, CustomerHome } from '../../data/types'
import { Banners, TopBar } from '../../app/shell'
import { ConfirmButton, ErrorBox, LiveState, Money, QR, Status, Tabs, errorText, fmtDateTime, useAction, useLive } from '../../components/ui'
import { pushSupported, requestPush } from '../notifications/push'

export function MembershipPage() {
  const live = useLive<CustomerHome | null>(() => api.customerHome(), [], 20000)
  return (
    <>
      <Banners />
      <TopBar title="Membership" right={<Link className="btn btn-sm" to="/menu">Menu</Link>} />
      <main className="page narrow">
        <LiveState live={live}>{(h) => (h ? <MemberHome h={h} reload={live.reload} /> : <NotMember onRecovered={live.reload} />)}</LiveState>
      </main>
    </>
  )
}

function NotMember({ onRecovered }: { onRecovered: () => void }) {
  const [code, setCode] = useState('')
  const { busy, run } = useAction()
  return (
    <div className="stack lg">
      <div className="member-card stack">
        <span className="badge gold" style={{ alignSelf: 'flex-start' }}>Biryani Shiz Club</span>
        <h1 className="serif" style={{ margin: 0 }}>5% off every visit.<br /><span className="gold">Free biryani monthly.</span></h1>
        <p className="muted small">Pay your bill, scan the QR on your receipt, enter your name and phone — that's it. No OTP.</p>
      </div>
      <div className="card stack">
        <h3>How to join</h3>
        <ol className="small" style={{ paddingLeft: '1.2rem', margin: 0 }}>
          <li>Order and pay at Biryani Shiz.</li>
          <li>Scan the “Join the club” QR printed on your paid receipt.</li>
          <li>Enter your name and mobile number. Save the recovery code we show you.</li>
        </ol>
      </div>
      <div className="card stack">
        <h3>New phone? Restore your membership</h3>
        <label className="field">Recovery code
          <input value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} placeholder="XXXX-XXXX-XXXX-XXXX" autoComplete="off" className="mono" />
        </label>
        <button disabled={busy || code.length < 10} onClick={() => run(async () => { await api.recoverMember(code); onRecovered() }, 'Membership restored on this device')}>Restore</button>
        <p className="tiny muted">For your security we never restore an account by phone number alone. Lost your code? Visit the counter — staff will verify and help.</p>
      </div>
    </div>
  )
}

function MemberHome({ h, reload }: { h: CustomerHome; reload: () => void }) {
  const [tab, setTab] = useState<'card' | 'vouchers' | 'inbox' | 'settings'>('card')
  const { busy, run } = useAction()
  const unread = h.inbox.filter((i) => !i.read).length
  const m = h.member
  const liveVouchers = h.vouchers.filter((v) => v.status === 'issued')
  return (
    <div className="stack lg">
      <Tabs value={tab} onChange={setTab} items={[{ id: 'card', label: 'Card' }, { id: 'vouchers', label: `Rewards${liveVouchers.length ? ` (${liveVouchers.length})` : ''}` }, { id: 'inbox', label: `Inbox${unread ? ` (${unread})` : ''}` }, { id: 'settings', label: 'Settings' }]} />
      {tab === 'card' && (
        <>
          <div className="member-card stack">
            <div className="row between"><span className="badge gold">Club member</span><span className="mono small gold">{m.memberCode}</span></div>
            <h2 className="serif" style={{ margin: '.3rem 0 0' }}>{m.name}</h2>
            <span className="small muted">{m.phoneMasked} · since {new Date(m.createdAt).toLocaleDateString('en-IN')}</span>
            <div className="sep" />
            <span className="small">This month: <b className="gold">{Math.min(m.stampsThisMonth, m.visitsRequired)} / {m.visitsRequired}</b> visits</span>
            <div className="stamps" aria-label={`${m.stampsThisMonth} of ${m.visitsRequired} stamps`}>
              {Array.from({ length: m.visitsRequired }, (_, i) => <div key={i} className={`stamp ${i < m.stampsThisMonth ? 'on' : ''}`}>{i < m.stampsThisMonth ? '★' : i + 1}</div>)}
            </div>
            <span className="tiny muted">{m.stampsThisMonth >= m.visitsRequired ? 'Goal reached! Your free biryani voucher arrives after month-end.' : `${m.visitsRequired - m.stampsThisMonth} more visit(s) this month for a free biryani.`}</span>
          </div>
          <div className="card center stack">
            <span className="small muted">Show at checkout for your 5% member discount</span>
            <div style={{ alignSelf: 'center' }}><QR value={`BSMEMBER:${m.memberCode}`} size={190} label="Member QR" /></div>
            <span className="tiny muted">This QR identifies you; it does not give access to your account.</span>
          </div>
          {h.recentBills.length > 0 && (
            <div className="card">
              <h3>Recent bills</h3>
              {h.recentBills.map((b) => <div key={b.invoiceNumber} className="row between small"><span className="mono">{b.invoiceNumber}</span><span>{b.stamped ? '★' : ''}</span><Money p={b.totalPaise} /></div>)}
            </div>
          )}
        </>
      )}
      {tab === 'vouchers' && (
        <div className="stack">
          {h.vouchers.length === 0 && <div className="empty">No rewards yet. Visit {m.visitsRequired} times in a month to earn a free biryani.</div>}
          {h.vouchers.map((v) => (
            <div key={v.id} className={`card ${v.status === 'issued' ? 'gold' : ''} row between`}>
              <div><b>Free {v.itemName}</b><div className="tiny muted">For {v.month} · expires {fmtDateTime(v.expiresAt)}</div></div>
              <Status s={v.status} />
            </div>
          ))}
          <p className="tiny muted">To redeem, show your member QR to the cashier with the item in your order. One voucher per bill.</p>
        </div>
      )}
      {tab === 'inbox' && (
        <div className="stack">
          {h.inbox.length === 0 && <div className="empty">No messages yet.</div>}
          {h.inbox.map((i) => (
            <button key={i.id} className="card" style={{ textAlign: 'left', display: 'block', opacity: i.read ? 0.7 : 1 }} onClick={() => !i.read && api.markInboxRead(i.id).then(reload)}>
              <div className="row between"><b>{i.title}</b>{!i.read && <span className="badge gold">new</span>}</div>
              <div className="small">{i.body}</div>
              <div className="tiny muted">{fmtDateTime(i.at)}</div>
            </button>
          ))}
        </div>
      )}
      {tab === 'settings' && (
        <div className="stack">
          <div className="card stack">
            <h3>Notifications</h3>
            <label className="check"><input type="checkbox" checked={m.marketingConsent} disabled={busy} onChange={(e) => run(async () => { await api.setMarketingConsent(e.target.checked); reload() }, 'Preference saved')} />
              <span>Send me offers and return reminders (max 2 per week, 11:30–19:00 IST). Receipts and reward notices are always in your inbox.</span></label>
            <PushOptIn />
          </div>
          <div className="card stack">
            <h3>This device</h3>
            <p className="small muted">Your membership is stored securely on this device. Keep your recovery code safe to restore it on another phone.</p>
            <ConfirmButton className="btn-danger" confirmText="Tap again — you'll need your recovery code to return" onConfirm={() => run(async () => { await api.customerSignOut(); reload() })}>Sign out on this device</ConfirmButton>
          </div>
          <DeleteMyData onDone={reload} />
          <Link to="/privacy" className="small">Privacy & membership terms</Link>
        </div>
      )}
    </div>
  )
}

function PushOptIn() {
  const [state, setState] = useState<string>(typeof Notification !== 'undefined' ? Notification.permission : 'unsupported')
  if (!pushSupported()) return <p className="tiny muted">Push notifications aren't available in this browser. On iPhone, add this site to your Home Screen first. Your inbox works without push.</p>
  if (state === 'granted') return <p className="small">Push notifications are on for this device ✓</p>
  if (state === 'denied') return <p className="small muted">Push is blocked in browser settings. Your inbox still works.</p>
  return (
    <div className="stack">
      <p className="small">Get a ping when your stamp lands or your free biryani is ready.</p>
      <button onClick={async () => setState(await requestPush())}>Turn on push notifications</button>
    </div>
  )
}

export function ClaimPage() {
  const [sp, setSp] = useSearchParams()
  const [token] = useState(() => sp.get('t') ?? '')
  const [name, setName] = useState('')
  const [phone, setPhone] = useState('')
  const [consent, setConsent] = useState(false)
  const [terms, setTerms] = useState(false)
  const [result, setResult] = useState<ClaimResult | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [existing, setExisting] = useState<CustomerHome | null | undefined>(undefined)
  const nav = useNavigate()

  // Strip the token from the visible URL after reading it (no referrer/analytics leakage).
  useEffect(() => { if (sp.get('t')) setSp({}, { replace: true }) }, [sp, setSp])
  useEffect(() => { api.customerHome().then(setExisting).catch(() => setExisting(null)) }, [])

  const claim = async () => {
    setBusy(true); setErr(null)
    try { setResult(await api.claimPaidBill({ token, name, phone, marketingConsent: consent, requestId: requestId() })) }
    catch (e) { setErr(errorText(e)) }
    finally { setBusy(false) }
  }

  return (
    <>
      <Banners />
      <TopBar title="Join the club" />
      <main className="page narrow stack lg">
        {!token && <ErrorBox text="This link has no bill code. Please scan the QR on your paid receipt." />}
        {result ? (
          <div className="stack lg">
            <div className="member-card stack">
              <span className="badge gold" style={{ alignSelf: 'flex-start' }}>{result.alreadyMember ? 'Visit added' : 'Welcome to the club'}</span>
              <h2 className="serif">{result.member.name}</h2>
              <span className="mono gold">{result.member.memberCode}</span>
              <span className="small">{result.stampAwarded ? `Stamp added — ${result.member.stampsThisMonth} of ${result.member.visitsRequired} this month ★` : `No stamp for this bill (${(result.stampReason ?? '').replace(/_/g, ' ').toLowerCase()}).`}</span>
            </div>
            {result.recoveryCode && (
              <div className="alert warn stack">
                <b>Save your recovery code</b>
                <span className="mono" style={{ fontSize: '1.3rem', letterSpacing: '.05em' }}>{result.recoveryCode}</span>
                <span className="small">This is the only way to restore your membership on a new phone. We won't show it again. Take a screenshot or write it down.</span>
                <button className="btn-sm" onClick={() => navigator.clipboard?.writeText(result.recoveryCode!).catch(() => {})}>Copy code</button>
              </div>
            )}
            <button className="btn-gold btn-lg" onClick={() => nav('/membership')}>Open my membership card</button>
          </div>
        ) : token && (
          <div className="card stack">
            <h2 className="serif">Claim this bill</h2>
            {existing ? (
              <>
                <p>Signed in as <b>{existing.member.name}</b> ({existing.member.memberCode}). Add this bill to your card?</p>
                {err && <ErrorBox text={err} />}
                <button className="btn-gold btn-lg" disabled={busy} onClick={claim}>Add stamp to my card</button>
              </>
            ) : (
              <>
                <p className="small muted">No OTP needed. Your phone number is used only to contact you, not to log in.</p>
                <label className="field">Name<input value={name} onChange={(e) => setName(e.target.value)} maxLength={60} autoComplete="name" /></label>
                <label className="field">Mobile number<input value={phone} onChange={(e) => setPhone(e.target.value)} inputMode="tel" autoComplete="tel" placeholder="98765 43210" /></label>
                <label className="check"><input type="checkbox" checked={terms} onChange={(e) => setTerms(e.target.checked)} /> <span>I accept the <Link to="/privacy" target="_blank">membership terms &amp; privacy notice</Link>.</span></label>
                <label className="check"><input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} /> <span>Send me offers &amp; return reminders (optional).</span></label>
                {err && <ErrorBox text={err} />}
                <button className="btn-gold btn-lg" disabled={busy || !terms || name.trim().length < 2 || phone.replace(/\D/g, '').length < 10} onClick={claim}>Join &amp; collect stamp</button>
              </>
            )}
          </div>
        )}
      </main>
    </>
  )
}

function DeleteMyData({ onDone }: { onDone: () => void }) {
  const [text, setText] = useState('')
  const { busy, run } = useAction()
  return (
    <div className="card stack">
      <h3>Delete my data</h3>
      <p className="small muted">Erases your name, phone number, inbox and unused rewards, and retires your member code. Bills already paid are kept for tax records without your personal details. This cannot be undone.</p>
      <label className="field">Type DELETE to confirm<input value={text} onChange={(e) => setText(e.target.value)} autoComplete="off" /></label>
      <button className="btn-danger" disabled={busy || text !== 'DELETE'} onClick={() => run(async () => { await api.deleteMyData(text); onDone() }, 'Your membership data was deleted')}>Delete permanently</button>
    </div>
  )
}
