import { useEffect, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { api } from '../../data'
import { DEMO_PINS } from '../../data/seed'
import type { StaffProfile } from '../../data/types'
import { ROLE_HOME, ROLE_LABEL } from '../../domain/permissions'
import { DomainError } from '../../domain/states'
import { Banners, TopBar, useAuth } from '../../app/shell'
import { ErrorBox, errorText } from '../../components/ui'
import { HandiArt } from '../customer/CustomerPages'

export function LoginPage() {
  const nav = useNavigate()
  const [sp] = useSearchParams()
  const { staff, refresh } = useAuth()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [profiles, setProfiles] = useState<StaffProfile[]>([])
  const [mfa, setMfa] = useState<{ factorId: string } | null>(null)
  const [code, setCode] = useState('')
  const demo = api.mode === 'demo'

  useEffect(() => { api.demoStaff?.().then(setProfiles) }, [])
  useEffect(() => { if (staff && !mfa) nav(sp.get('next') || ROLE_HOME[staff.role], { replace: true }) }, [staff, mfa, nav, sp])

  const go = async (fn: () => Promise<unknown>) => {
    setBusy(true); setErr(null)
    try { await fn(); await refresh() }
    catch (e) {
      if (e instanceof DomainError && e.message === 'MFA_REQUIRED' && api.mfaStatus) {
        const st = await api.mfaStatus()
        if (st.enrolled && st.factorId) setMfa({ factorId: st.factorId })
        else setErr('Owner MFA is not set up. Sign in once to enrol an authenticator in Owner → Security.')
      } else setErr(errorText(e))
    } finally { setBusy(false) }
  }

  if (mfa) {
    return (
      <>
        <Banners /><TopBar title="Staff sign-in" />
        <main className="page narrow"><div className="card stack">
          <h1>Owner verification</h1>
          <p className="muted">Enter the 6-digit code from your authenticator app.</p>
          <input inputMode="numeric" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} className="mono" aria-label="Authenticator code" autoComplete="one-time-code" />
          {err && <ErrorBox text={err} />}
          <button className="btn-gold btn-lg" disabled={busy || code.length !== 6} onClick={() => go(async () => { await api.mfaVerify!(mfa.factorId, code); setMfa(null) })}>Verify</button>
        </div></main>
      </>
    )
  }

  return (
    <>
      <Banners />
      <TopBar title="Staff sign-in" />
      <main className="page" style={{ maxWidth: 1180 }}>
        <div className="login-split">
          <aside className="login-brand" aria-label="About the staff system">
            <div style={{ width: 'min(100%, 240px)' }}><HandiArt /></div>
            <h2>One system for the whole restaurant.</h2>
            <p>Waiters take orders, the kitchen sees them at once, the cashier bills from the same order and the owner sees every rupee.</p>
            <ul>
              <li>Each person signs in with their own account</li>
              <li>Every screen shows only what that role needs</li>
              <li>Every price change, refund and cancellation is logged</li>
            </ul>
          </aside>
          <div className="stack lg">
          <form className="card stack" onSubmit={(e) => { e.preventDefault(); go(() => api.signInStaff(email, password)) }}>
            <h1>Staff sign-in</h1>
            <p className="muted">Each person signs in with their own account. The screen you see depends on your role.</p>
            <label className="field">Work email<input type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="username" required /></label>
            <label className="field">{demo ? 'Demo PIN' : 'Password'}<input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" inputMode={demo ? 'numeric' : undefined} required /></label>
            {err && <ErrorBox text={err} />}
            <button className="btn-gold btn-lg" disabled={busy}>Sign in</button>
            <p className="small muted">{demo ? 'Demo accounts are listed alongside. Real accounts are created by the owner, who also uses an authenticator app.' : 'Forgot your password? Ask the owner to send a new invite.'}</p>
          </form>
          {demo && (
            <div className="stack">
              <h2>Demo accounts</h2>
              <p className="small muted">For trying the system. Tap a row to sign in, or type the email and PIN. These work only in Demo mode, on sample data.</p>
              <div className="scroll-x"><table className="t">
                <thead><tr><th>Role</th><th>Email</th><th>PIN</th><th /></tr></thead>
                <tbody>{profiles.map((p) => (
                  <tr key={p.id}>
                    <td><b>{ROLE_LABEL[p.role]}</b><div className="tiny muted">{p.name}</div></td>
                    <td className="small">{p.email}</td>
                    <td className="mono">{DEMO_PINS[p.id] ?? '—'}</td>
                    <td><button type="button" className="btn-sm" disabled={busy} onClick={() => go(() => api.demoSignIn!(p.id))}>Sign in</button></td>
                  </tr>
                ))}</tbody>
              </table></div>
            </div>
          )}
          </div>
        </div>
      </main>
    </>
  )
}
