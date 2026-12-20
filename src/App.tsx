import { HashRouter, Navigate, Route, Routes } from 'react-router-dom'
import { Component, type ReactNode } from 'react'
import { AuthProvider, RequireRole } from './app/shell'
import { ToastProvider } from './components/ui'
import { HomePage, MenuPage, OrderStatusPage, PrivacyPage } from './features/customer/CustomerPages'
import { ClaimPage, MembershipPage } from './features/loyalty/MembershipPages'
import { LoginPage } from './features/staff/LoginPage'
import { WaiterPage } from './features/staff/FloorPages'
import { KioskPage, KitchenPage, OrdersExecPage, TokenDisplayPage } from './features/staff/OpsPages'
import { CashierPage } from './features/billing/CashierPage'
import { AdminPage } from './features/admin/AdminPage'
import { ManagerPage } from './features/admin/ManagerPage'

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

// HashRouter: works on GitHub Pages / any static host with no server rewrites.
export default function App() {
  return (
    <ErrorBoundary>
      <ToastProvider>
        <AuthProvider>
          <HashRouter>
            <Routes>
              <Route path="/" element={<HomePage />} />
              <Route path="/menu" element={<MenuPage />} />
              <Route path="/t/:code" element={<MenuPage />} />
              <Route path="/order/:id" element={<OrderStatusPage />} />
              <Route path="/membership" element={<MembershipPage />} />
              <Route path="/membership/claim" element={<ClaimPage />} />
              <Route path="/privacy" element={<PrivacyPage />} />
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
          </HashRouter>
        </AuthProvider>
      </ToastProvider>
    </ErrorBoundary>
  )
}
