import { HashRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom'
import { Component, Suspense, lazy, useEffect, type ReactNode } from 'react'
import { AuthProvider, RequireRole } from './app/shell'
import { Loading, ToastProvider } from './components/ui'
import { HomePage, MenuPage, OrderStatusPage, PrivacyPage } from './features/customer/CustomerPages'
import { LinksPage } from './features/customer/LinksPage'

// Code splitting: customers download only the customer screens; staff/admin bundles load on demand.
const named = <K extends string>(load: () => Promise<Record<K, React.ComponentType>>, key: K) => lazy(() => load().then((m) => ({ default: m[key] })))
const MembershipPage = named(() => import('./features/loyalty/MembershipPages'), 'MembershipPage')
const ClaimPage = named(() => import('./features/loyalty/MembershipPages'), 'ClaimPage')
const BillPage = named(() => import('./features/customer/BillPage'), 'BillPage')
const LoginPage = named(() => import('./features/staff/LoginPage'), 'LoginPage')
const WaiterPage = named(() => import('./features/staff/FloorPages'), 'WaiterPage')
const KioskPage = named(() => import('./features/staff/OpsPages'), 'KioskPage')
const KitchenPage = named(() => import('./features/staff/OpsPages'), 'KitchenPage')
const OrdersExecPage = named(() => import('./features/staff/OpsPages'), 'OrdersExecPage')
const TokenDisplayPage = named(() => import('./features/staff/OpsPages'), 'TokenDisplayPage')
const CashierPage = named(() => import('./features/billing/CashierPage'), 'CashierPage')
const AdminPage = named(() => import('./features/admin/AdminPage'), 'AdminPage')
const ManagerPage = named(() => import('./features/admin/ManagerPage'), 'ManagerPage')

class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null }
  static getDerivedStateFromError(error: Error) { return { error } }
  render() {
    if (this.state.error) {
      return (
        <div className="page narrow stack" role="alert">
          <h1>Something went wrong</h1>
          <p className="muted">{this.state.error.message}</p>
          <button className="btn-gold" onClick={() => location.reload()}>Reload</button>
        </div>
      )
    }
    return this.props.children
  }
}

/** Colour ground per screen: guest (customers), work (staff), kds (kitchen + TV). */
function RouteTheme() {
  const { pathname } = useLocation()
  useEffect(() => {
    const t = /^\/(staff\/kitchen|display)/.test(pathname) ? 'kds' : /^\/(admin|manager|staff|login)/.test(pathname) ? 'work' : 'guest'
    document.documentElement.dataset.theme = t
  }, [pathname])
  return null
}

// HashRouter: works on GitHub Pages / any static host with no server rewrites.
export default function App() {
  return (
    <ErrorBoundary>
      <ToastProvider>
        <AuthProvider>
          <HashRouter>
            <RouteTheme />
            <Suspense fallback={<Loading />}>
            <Routes>
              <Route path="/" element={<HomePage />} />
              <Route path="/menu" element={<MenuPage />} />
              <Route path="/t/:code" element={<MenuPage />} />
              <Route path="/order/:id" element={<OrderStatusPage />} />
              <Route path="/bill/:id" element={<BillPage />} />
              <Route path="/membership" element={<MembershipPage />} />
              <Route path="/membership/claim" element={<ClaimPage />} />
              <Route path="/privacy" element={<PrivacyPage />} />
              <Route path="/links" element={<LinksPage />} />
              <Route path="/login" element={<LoginPage />} />
              <Route path="/kiosk" element={<KioskPage />} />
              <Route path="/display/tokens" element={<TokenDisplayPage />} />
              <Route path="/admin" element={<RequireRole roles={['owner']}><AdminPage /></RequireRole>} />
              <Route path="/manager" element={<RequireRole roles={['owner', 'manager']}><ManagerPage /></RequireRole>} />
              <Route path="/staff/waiter" element={<RequireRole roles={['owner', 'manager', 'waiter']}><WaiterPage /></RequireRole>} />
              <Route path="/staff/orders" element={<RequireRole roles={['owner', 'manager', 'order_exec']}><OrdersExecPage /></RequireRole>} />
              <Route path="/staff/cashier" element={<RequireRole roles={['owner', 'cashier']}><CashierPage /></RequireRole>} />
              <Route path="/staff/kitchen" element={<RequireRole roles={['owner', 'kitchen']}><KitchenPage /></RequireRole>} />
              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
            </Suspense>
          </HashRouter>
        </AuthProvider>
      </ToastProvider>
    </ErrorBoundary>
  )
}
