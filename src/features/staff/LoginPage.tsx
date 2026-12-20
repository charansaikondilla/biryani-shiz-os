import { useEffect, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { api } from '../../data'
import type { StaffProfile } from '../../data/types'
import { ROLE_HOME, ROLE_LABEL } from '../../domain/permissions'
import { DomainError } from '../../domain/states'
import { Banners, TopBar, useAuth } from '../../app/shell'
import { ErrorBox, errorText } from '../../components/ui'

export function LoginPage() {
  const nav = useNavigate()
  const [sp] = useSearchParams()
  const { staff, refresh } = useAuth()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [profiles, setProfiles] = useState<StaffProfile[]>([])
  const [mfa, setMfa] = useState<{ factorId: string; qrSvg?: string; secret?: string } | null>(null)
  const [code, setCode] = useState('')

  useEffect(() => { api.demoStaff?.().then(setProfiles) }, [])
  useEffect(() => { if (staff && !mfa) nav(sp.get('next') || ROLE_HOME[staff.role], { replace: true }) }, [staff, mfa, nav, sp])

  const go = async (fn: () => Promise<unknown>) => {
    setBusy(true); setErr(null)
    try { await fn(); await refresh() }
    catch (e) {
      if (e instanceof DomainError && e.message === 'MFA_REQUIRED' && api.mfaStatus) {
        const st = await api.mfaStatus()
        if (st.enrolled && st.factorId) setMfa({ factorId: st.factorId })
        else setErr('Owner MFA is not set up. Sign in once to enrol an authenticator in Admin → Security.')
      } else setErr(errorText(e))
    } finally { setBusy(false) }
  }

  return (
    <>
      <Banners />
      <TopBar title="Staff sign-in" />
      <main className="page narrow stack lg">
        {mfa ? (
          <div className="card stack">
            <h2>Owner verification</h2>
            <p className="small muted">Enter the 6-digit code from your authenticator app.</p>
            <input inputMode="numeric" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} className="mono" aria-label="Authenticator code" />
            {err && <ErrorBox text={err} />}
            <button className="btn-gold" disabled={busy || code.length !== 6} onClick={() => go(async () => { await api.mfaVerify!(mfa.factorId, code); setMfa(null) })}>Verify</button>
          </div>
        ) : api.mode === 'demo' ? (
          <div className="stack">
            <h1>Choose a staff profile</h1>
            <p className="muted small">Demo mode uses fictional staff. In production each employee has an individual email + password account; the owner also uses an authenticator app (MFA). There is no public staff sign-up.</p>
            {err && <ErrorBox text={err} />}
            <div className="grid cols-2">
              {profiles.map((p) => (
                <button key={p.id} className="card click" style={{ textAlign: 'left', display: 'block' }} disabled={busy} onClick={() => go(() => api.demoSignIn!(p.id))}>
                  <b>{p.name}</b><div className="small gold">{ROLE_LABEL[p.role]}</div><div className="tiny muted">opens {ROLE_HOME[p.role]}</div>
                </button>
              ))}
            </div>
          </div>
        ) : (
          <form className="card stack" onSubmit={(e) => { e.preventDefault(); go(() => api.signInStaff(email, password)) }}>
            <h1>Staff sign-in</h1>
            <label className="field">Work email<input type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="username" required /></label>
            <label className="field">Password<input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required /></label>
            {err && <ErrorBox text={err} />}
            <button className="btn-gold btn-lg" disabled={busy}>Sign in</button>
            <p className="tiny muted">Accounts are created by the owner. Forgot your password? Ask the owner to reset it.</p>
          </form>
        )}
      </main>
    </>
  )
}
