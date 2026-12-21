import { Link } from 'react-router-dom'
import { Banners, TopBar } from '../../app/shell'
import { QR } from '../../components/ui'

export interface ScreenLink { path: string; title: string; who: string; device: string; signIn: string }

export const SCREENS: { group: string; items: ScreenLink[] }[] = [
  { group: 'Customers', items: [
    { path: '/', title: 'Restaurant home', who: 'Anyone', device: 'Phone or laptop', signIn: 'None' },
    { path: '/menu', title: 'Menu and pickup order', who: 'Customers ordering ahead', device: 'Phone', signIn: 'None' },
    { path: '/membership', title: 'Club card, stamps and rewards', who: 'Members', device: 'Phone', signIn: 'Automatic on this phone' },
  ] },
  { group: 'Devices in the restaurant', items: [
    { path: '/kiosk', title: 'Self-order kiosk', who: 'Walk-in customers', device: 'Tablet at the counter', signIn: 'None' },
    { path: '/display/tokens', title: 'Token screen (TV)', who: 'Waiting customers', device: 'TV or monitor', signIn: 'None' },
    { path: '/staff/kitchen', title: 'Kitchen display', who: 'Kitchen', device: 'Tablet or monitor in the kitchen', signIn: 'Kitchen' },
  ] },
  { group: 'Staff', items: [
    { path: '/login', title: 'Staff sign-in', who: 'All staff', device: 'Any', signIn: '—' },
    { path: '/staff/waiter', title: 'Waiter floor', who: 'Waiters', device: 'Phone', signIn: 'Waiter' },
    { path: '/staff/orders', title: 'Takeaway and online orders', who: 'Order desk', device: 'Tablet', signIn: 'Order executive' },
    { path: '/staff/cashier', title: 'Cashier and billing', who: 'Cashier', device: 'Counter laptop or tablet', signIn: 'Cashier' },
    { path: '/manager', title: 'Manager', who: 'Shift manager', device: 'Laptop or phone', signIn: 'Manager' },
    { path: '/admin', title: 'Owner admin', who: 'Owner', device: 'Laptop', signIn: 'Owner' },
  ] },
]

export const siteBase = () => location.href.split('#')[0]
export const fullLink = (path: string) => `${siteBase()}#${path}`

export function ScreenLinks({ compact }: { compact?: boolean }) {
  return (
    <div className="stack lg">
      {SCREENS.map((g) => (
        <section key={g.group} className="stack">
          <h2>{g.group}</h2>
          <div className="grid cols-2">
            {g.items.map((s) => (
              <div key={s.path} className="card link-card">
                {!compact && <QR value={fullLink(s.path)} size={96} label={`QR for ${s.title}`} />}
                <div className="stack" style={{ gap: '.25rem' }}>
                  <Link to={s.path} style={{ fontWeight: 700, fontSize: '1.05rem' }}>{s.title}</Link>
                  <span className="small muted">{s.who} · {s.device}{s.signIn !== 'None' && s.signIn !== '—' ? ` · sign in as ${s.signIn}` : ''}</span>
                  <span className="link-url">{fullLink(s.path)}</span>
                  <button className="btn-sm" style={{ alignSelf: 'flex-start' }} onClick={() => navigator.clipboard?.writeText(fullLink(s.path)).catch(() => {})}>Copy link</button>
                </div>
              </div>
            ))}
          </div>
        </section>
      ))}
      <p className="small muted">Table QR codes are printed per table from Owner admin → Tables. Scan a QR above with the device you want to set up, then bookmark the page or add it to the home screen.</p>
    </div>
  )
}

export function LinksPage() {
  return (
    <>
      <Banners />
      <TopBar title="Screens and links" />
      <main className="page stack lg">
        <div>
          <h1>Every screen, one place</h1>
          <p className="muted" style={{ maxWidth: '60ch' }}>Open each screen on the device it's made for. Staff screens ask for sign-in; customer screens and the TV don't.</p>
        </div>
        <ScreenLinks />
      </main>
    </>
  )
}
