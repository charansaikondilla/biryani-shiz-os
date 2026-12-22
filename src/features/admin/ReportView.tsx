import { useState } from 'react'
import { api, demo } from '../../data'
import { DishTile } from '../../components/art'
import { useAction } from '../../components/ui'
import { formatINR } from '../../domain/money'
import { istDate, addDays } from '../../domain/time'
import { LiveState, Money, useLive } from '../../components/ui'

export function ReportView({ defaultDays = 7, showCost = true }: { defaultDays?: number; showCost?: boolean }) {
  const [days, setDays] = useState(defaultDays)
  const to = istDate()
  const from = istDate(addDays(Date.now(), -(days - 1)))
  const live = useLive(() => api.getReport(from, to), [from, to], 30000)
  const { busy, run } = useAction()
  return (
    <div className="stack lg">
      <div className="row between">
        <div><h1 style={{ margin: 0 }}>{days === 1 ? 'Sales today' : `Sales, last ${days} days`}</h1><span className="small muted">{from} to {to}, paid bills only</span></div>
        <div className="tabs">{[1, 7, 30].map((d) => <button key={d} className={days === d ? 'active' : ''} onClick={() => setDays(d)}>{d === 1 ? 'Today' : `${d} days`}</button>)}</div>
      </div>
      <LiveState live={live}>
        {(r) => {
          const max = Math.max(1, ...r.daily.map((d) => d.salesPaise))
          const margin = r.netSalesPaise - r.foodCostPaise
          return (
            <div className="stack lg">
              {r.orders === 0 && (
                <div className="alert info row between">
                  <span>No paid bills in this period yet. Figures appear as bills are paid.</span>
                  {demo && showCost && <button className="btn-sm btn-gold" disabled={busy} onClick={() => run(() => demo!.seedSampleDays(7), 'Sample week loaded').then(() => live.reload())}>Fill with a sample week (demo)</button>}
                </div>
              )}
              <div className="grid cols-4">
                <Kpi l="Gross sales" v={formatINR(r.grossSalesPaise)} />
                <Kpi l="Discounts" v={formatINR(r.discountsPaise)} />
                <Kpi l="Refunds" v={formatINR(r.refundsPaise)} />
                <Kpi l="Net sales (ex-tax)" v={formatINR(r.netSalesPaise)} />
                <Kpi l="Tax collected" v={formatINR(r.taxPaise)} />
                <Kpi l="Paid bills" v={String(r.orders)} />
                {showCost && <Kpi l="Recipe food cost (est.)" v={formatINR(r.foodCostPaise)} />}
                {showCost && <Kpi l="Gross margin (est.)" v={r.netSalesPaise ? `${formatINR(margin)} · ${Math.round((margin / r.netSalesPaise) * 100)}%` : '—'} />}
                <Kpi l="Members" v={String(r.members)} />
                <Kpi l="Repeat members (2+ visits)" v={String(r.repeatMembers)} />
                <Kpi l="Vouchers outstanding" v={String(r.vouchersOutstanding)} />
                <Kpi l="Vouchers redeemed" v={String(r.vouchersRedeemed)} />
              </div>
              {r.daily.length > 0 && (
                <div className="card">
                  <div className="row between"><h3 style={{ margin: 0 }}>Daily sales</h3><span className="small muted">Best day <Money p={max} /></span></div>
                  <div className="day-bars" role="img" aria-label="Daily sales bar chart">
                    {r.daily.map((d) => (
                      <div key={d.date} className="day-bar" title={`${d.date}: ${formatINR(d.salesPaise)} · ${d.orders} bills`}>
                        <span className="tiny muted">{formatINR(d.salesPaise).replace(/\.00$/, '').replace('₹', '₹')}</span>
                        <i style={{ height: `${Math.max(3, (d.salesPaise / max) * 100)}%` }} />
                        <span className="tiny muted">{new Date(`${d.date}T12:00:00+05:30`).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric' })}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
              <div className="grid cols-2">
                <div className="card stack">
                  <h3 style={{ margin: 0 }}>How customers paid</h3>
                  {Object.keys(r.paymentMix).length === 0 ? <p className="muted small">No payments yet.</p> : (() => {
                    const total = Object.values(r.paymentMix).reduce((x, y) => x + y, 0)
                    const label: Record<string, string> = { cash: 'Cash', card_terminal: 'Card', upi_gateway: 'UPI / online' }
                    return Object.entries(r.paymentMix).sort((x, y) => y[1] - x[1]).map(([k, v]) => (
                      <div key={k} className="stack" style={{ gap: '.25rem' }}>
                        <div className="row between small"><span>{label[k] ?? k}</span><span><Money p={v} /> · {Math.round((v / total) * 100)}%</span></div>
                        <div className="bar"><i style={{ width: `${(v / total) * 100}%` }} /></div>
                      </div>
                    ))
                  })()}
                </div>
                <div className="card stack">
                  <h3 style={{ margin: 0 }}>Best sellers</h3>
                  {r.topItems.length === 0 ? <p className="muted small">No dishes sold yet.</p> : r.topItems.slice(0, 6).map((i) => (
                    <div key={i.name} className="row nw" style={{ gap: '.7rem' }}>
                      <DishTile item={{ name: i.name }} size={40} />
                      <div className="grow stack" style={{ gap: '.2rem' }}>
                        <div className="row between small nw"><span className="nowrap" style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{i.name}</span><span className="nowrap">{i.qty} sold · <Money p={i.revenuePaise} /></span></div>
                        <div className="bar"><i style={{ width: `${(i.revenuePaise / r.topItems[0].revenuePaise) * 100}%` }} /></div>
                      </div>
                    </div>
                  ))}
                  {showCost && r.topItems.length > 0 && <p className="tiny muted">Cost uses each dish's recipe cost set in Menu and prices (an estimate, not stock usage).</p>}
                </div>
              </div>
            </div>
          )
        }}
      </LiveState>
    </div>
  )
}

function Kpi({ l, v }: { l: string; v: string }) {
  return <div className="card tight kpi"><span className="l">{l}</span><span className="v">{v}</span></div>
}
