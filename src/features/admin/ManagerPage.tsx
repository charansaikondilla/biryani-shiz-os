import { useState } from 'react'
import { api, requestId } from '../../data'
import type { Payment } from '../../data/types'
import { rupeesToPaise } from '../../domain/money'
import { istDate } from '../../domain/time'
import { Banners, TopBar } from '../../app/shell'
import { Empty, LiveState, Modal, Money, Status, Tabs, useAction, useLive } from '../../components/ui'
import { FloorGrid, OrderCard, TablePanel } from '../staff/FloorPages'
import { ReportView } from './ReportView'
import { AuditLog } from './AdminPage'

export function ManagerPage() {
  const [tab, setTab] = useState<'floor' | 'orders' | 'refunds' | 'reports' | 'audit'>('floor')
  return (
    <>
      <Banners />
      <TopBar title="Manager" />
      <main className="page stack lg">
        <Tabs value={tab} onChange={setTab} items={[{ id: 'floor', label: 'Live floor' }, { id: 'orders', label: 'Orders & delays' }, { id: 'refunds', label: 'Refunds' }, { id: 'reports', label: 'Reports' }, { id: 'audit', label: 'Activity' }]} />
        {tab === 'floor' && <ManagerFloor />}
        {tab === 'orders' && <ManagerOrders />}
        {tab === 'refunds' && <Refunds />}
        {tab === 'reports' && <ReportView defaultDays={1} showCost={false} />}
        {tab === 'audit' && <AuditLog />}
      </main>
    </>
  )
}

function ManagerFloor() {
  const floor = useLive(() => api.getFloor(), [], 10000)
  const [sel, setSel] = useState<string | null>(null)
  const table = floor.data?.find((t) => t.id === sel) ?? null
  const counts = (floor.data ?? []).reduce<Record<string, number>>((a, t) => ({ ...a, [t.state]: (a[t.state] ?? 0) + 1 }), {})
  return (
    <div className="stack lg">
      <div className="row">{Object.entries(counts).map(([k, v]) => <span key={k} className="row nw" style={{ gap: '.3rem' }}><Status s={k} /> {v}</span>)}</div>
      <LiveState live={floor}>{(ts) => <FloorGrid tables={ts} selected={sel} onSelect={(t) => setSel(t.id)} />}</LiveState>
      {table && <TablePanel table={table} onClose={() => { setSel(null); floor.reload() }} />}
    </div>
  )
}

function ManagerOrders() {
  const live = useLive(() => api.listOrders({ statuses: ['submitted', 'accepted', 'preparing', 'ready', 'served', 'collected'] }), [], 8000)
  return (
    <LiveState live={live} isEmpty={(d) => d.length === 0} empty={<Empty title="No open orders" />}>
      {(os) => {
        const late = os.filter((o) => ['accepted', 'preparing'].includes(o.status) && Date.now() - new Date(o.createdAt).getTime() > 20 * 60000)
        return (
          <div className="stack">
            {late.length > 0 && <div className="alert warn">Delayed (&gt;20 min in kitchen): {late.map((o) => `#${o.token}`).join(', ')}</div>}
            <div className="grid cols-2">{os.map((o) => <OrderCard key={o.id} o={o} onChange={live.reload} />)}</div>
          </div>
        )
      }}
    </LiveState>
  )
}

function Refunds() {
  const invs = useLive(() => api.listInvoices({ settlement: ['settled', 'partially_paid'], date: istDate() }), [], 20000)
  const [open, setOpen] = useState<string | null>(null)
  return (
    <div className="stack">
      <p className="small muted">Refunds reference the original payment and invoice; the invoice itself is never edited. Loyalty stamps are reversed automatically if the bill drops below the minimum.</p>
      <LiveState live={invs} isEmpty={(d) => d.length === 0} empty={<Empty title="No paid bills today" />}>
        {(xs) => (
          <div className="scroll-x"><table className="t">
            <thead><tr><th>Bill</th><th>Token</th><th className="num">Total</th><th className="num">Refunded</th><th /></tr></thead>
            <tbody>{xs.map((i) => <tr key={i.id}><td className="mono small">{i.number}</td><td>#{i.token}</td><td className="num"><Money p={i.totalPaise} /></td><td className="num"><Money p={i.refundedPaise} /></td><td><button className="btn-sm" onClick={() => setOpen(i.id)}>Refund…</button></td></tr>)}</tbody>
          </table></div>
        )}
      </LiveState>
      {open && <RefundModal invoiceId={open} onClose={() => { setOpen(null); invs.reload() }} />}
    </div>
  )
}

function RefundModal({ invoiceId, onClose }: { invoiceId: string; onClose: () => void }) {
  const live = useLive(() => api.listPayments(invoiceId), [invoiceId])
  const [sel, setSel] = useState<Payment | null>(null)
  const [amount, setAmount] = useState('')
  const [reason, setReason] = useState('')
  const { busy, run } = useAction()
  return (
    <Modal title="Approve refund" onClose={onClose}>
      <LiveState live={live} isEmpty={(d) => d.length === 0}>
        {(ps) => (
          <div className="stack">
            {ps.filter((p) => ['verified', 'partially_refunded'].includes(p.status)).map((p) => (
              <label key={p.id} className="check card tight"><input type="radio" name="pay" checked={sel?.id === p.id} onChange={() => setSel(p)} />
                <span>{p.method.replace('_', ' ')} · <Money p={p.amountPaise} /> · refundable <Money p={p.amountPaise - p.refundedPaise} /> <Status s={p.status} /></span></label>
            ))}
            {sel && (
              <>
                <label className="field">Refund amount (₹)<input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder={((sel.amountPaise - sel.refundedPaise) / 100).toFixed(2)} /></label>
                <label className="field">Reason (audited)<input value={reason} onChange={(e) => setReason(e.target.value)} /></label>
                <button className="btn-danger btn-lg" disabled={busy || !reason.trim()} onClick={() => run(() => api.approveRefund({ paymentId: sel.id, amountPaise: amount ? rupeesToPaise(amount) : sel.amountPaise - sel.refundedPaise, reason, requestId: requestId() }), 'Refund approved').then((r) => r && onClose())}>Approve refund</button>
                {sel.method !== 'cash' && <p className="tiny muted">For card/UPI, also issue the refund on the provider dashboard — or via the gateway refund API once configured.</p>}
              </>
            )}
          </div>
        )}
      </LiveState>
    </Modal>
  )
}
