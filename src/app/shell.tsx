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
      <rect width="64" height="64" rx="16" fill="#2a1d14" />
      <path d="M14 30h36c0 11-8 19-18 19S14 41 14 30z" fill="#f0a830" />
      <path d="M11 30h42" stroke="#f3ecdf" strokeWidth="3.5" strokeLinecap="round" />
      <path d="M25 22c0-3 2-4 2-7M32 22c0-3 2-4 2-7M39 22c0-3 2-4 2-7" stroke="#f3ecdf" strokeWidth="2.5" strokeLinecap="round" fill="none" opacity=".75" />
    </svg>
  )
}

/** Sets the colour ground for the current screen: guest (customers), work (staff), kds (kitchen/TV). */
export function useTheme(theme: 'guest' | 'work' | 'kds') {
  useEffect(() => { document.documentElement.dataset.theme = theme }, [theme])
}

export interface NavItem<T extends string> { id: T; label: string; group?: string }
/** Staff workspace: sidebar on laptops, scrollable top strip on phones. */
export function Workspace<T extends string>({ title, nav, value, onChange, children }: { title: string; nav: NavItem<T>[]; value: T; onChange: (v: T) => void; children: ReactNode }) {
  useTheme('work')
  let lastGroup: string | undefined
  return (
    <>
      <Banners />
      <TopBar title={title} wide />
      <div className="ws">
        <nav className="ws-side" aria-label={`${title} sections`}>
          {nav.map((n) => {
            const head = n.group && n.group !== lastGroup ? <div className="grp" key={`g-${n.group}`}>{n.group}</div> : null
            lastGroup = n.group ?? lastGroup
            return [head, <button key={n.id} className={value === n.id ? 'active' : ''} aria-current={value === n.id ? 'page' : undefined} onClick={() => { onChange(n.id); window.scrollTo({ top: 0 }) }}>{n.label}</button>]
          })}
        </nav>
        <main className="ws-main">{children}</main>
      </div>
    </>
  )
}

export function Banners() {
  const online = useOnline()
  return (
    <>
      {demo && (
        <div className="banner demo">
          <span><b>Demo mode.</b> <span className="hide-sm">Sample data lives in this browser only; screens in other tabs of this browser stay in sync. Connect Supabase to sync every device.</span><span className="show-sm">Sample data on this device only.</span></span>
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
        {title && <span className="crumb">{title}</span>}
        <span className="grow" />
        {right}
        {staff && (
          <div className="row nw">
            <span className="small muted hide-sm" title={staff.email}>{staff.name} · {ROLE_LABEL[staff.role]}</span>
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
