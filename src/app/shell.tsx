import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom'
import { api, demo } from '../data'
import type { Role, StaffProfile } from '../data/types'
import { ROLE_HOME, ROLE_LABEL } from '../domain/permissions'
import { ConfirmButton, Denied, Loading, useOnline } from '../components/ui'

const IDLE_MINUTES: Record<Role, number> = { owner: 30, manager: 30, cashier: 30, waiter: 120, order_exec: 0, kitchen: 0 }

interface AuthState { staff: StaffProfile | null; loading: boolean; refresh: () => Promise<void> }
const AuthCtx = createContext<AuthState>({ staff: null, loading: true, refresh: async () => {} })
export const useAuth = () => useContext(AuthCtx)

export function AuthProvider({ children }: { children: ReactNode }) {
  const [staff, setStaff] = useState<StaffProfile | null>(null)
  const [loading, setLoading] = useState(true)
  const refresh = async () => {
    try { setStaff(await api.currentStaff()) } catch { setStaff(null) } finally { setLoading(false) }
  }
  useEffect(() => {
    refresh()
    return api.subscribe(() => { refresh() })
  }, [])
  // Shared terminals: sign staff out after inactivity. Kitchen and order-desk displays stay signed in.
  useEffect(() => {
    const minutes = staff ? IDLE_MINUTES[staff.role] : 0
    if (!minutes) return
    let last = Date.now()
    const bump = () => { last = Date.now() }
    const evs = ['pointerdown', 'keydown', 'touchstart']
    evs.forEach((e) => window.addEventListener(e, bump, { passive: true }))
    const t = setInterval(async () => {
      if (Date.now() - last > minutes * 60000) { await api.signOut(); setStaff(null) }
    }, 30000)
    return () => { clearInterval(t); evs.forEach((e) => window.removeEventListener(e, bump)) }
  }, [staff])
  return <AuthCtx.Provider value={{ staff, loading, refresh }}>{children}</AuthCtx.Provider>
}

export function Logo() {
  return (
    <svg className="logo" viewBox="0 0 64 64" aria-hidden="true">
      <rect width="64" height="64" rx="14" fill="#141414" stroke="#6b5620" />
      <path d="M12 34h40a20 20 0 0 1-40 0z" fill="#d4a63a" />
      <path d="M22 28c0-6 4-10 10-12 6 2 10 6 10 12" fill="none" stroke="#d4a63a" strokeWidth="3" strokeLinecap="round" />
    </svg>
  )
}

export function Banners() {
  const online = useOnline()
  return (
    <>
      {demo && (
        <div className="banner demo">
          <b>Demo mode</b> — data is stored only in this browser (fictional fixtures). Connect Supabase for the real shared backend.{' '}
          <ConfirmButton className="btn-sm btn-ghost" confirmText="Tap again to erase demo data" onConfirm={() => demo!.resetDemo()}>Reset demo</ConfirmButton>
        </div>
      )}
      {!online && <div className="banner offline" role="alert"><b>Offline.</b> You can browse the cached menu. Orders, payments and claims need a connection — use the manual contingency for cash service.</div>}
    </>
  )
}

export function TopBar({ title, wide, right }: { title?: string; wide?: boolean; right?: ReactNode }) {
  const { staff } = useAuth()
  const nav = useNavigate()
  return (
    <header className={`topbar ${wide ? 'wide' : ''}`}>
      <div className="inner">
        <Link to="/" className="brand"><Logo /><span>BIRYANI <b>SHIZ</b></span></Link>
        {title && <span className="muted small" style={{ borderLeft: '1px solid var(--line)', paddingLeft: '.8rem' }}>{title}</span>}
        <span className="grow" />
        {right}
        {staff && (
          <div className="row nw">
            <span className="small muted" title={staff.email}>{staff.name} · <span className="gold">{ROLE_LABEL[staff.role]}</span></span>
            <button className="btn-sm" onClick={async () => { await api.signOut(); nav('/login') }}>Sign out</button>
          </div>
        )}
      </div>
    </header>
  )
}

export function RequireRole({ roles, children }: { roles: Role[]; children: ReactNode }) {
  const { staff, loading } = useAuth()
  const loc = useLocation()
  if (loading) return <Loading />
  if (!staff) return <Navigate to={`/login?next=${encodeURIComponent(loc.pathname)}`} replace />
  if (!roles.includes(staff.role)) {
    return (
      <>
        <TopBar />
        <Denied text={`This screen is for ${roles.map((r) => ROLE_LABEL[r]).join(', ')}. Your home is ${ROLE_HOME[staff.role]}.`} />
        <div className="center"><Link className="btn" to={ROLE_HOME[staff.role]}>Go to my screen</Link></div>
      </>
    )
  }
  return <>{children}</>
}
