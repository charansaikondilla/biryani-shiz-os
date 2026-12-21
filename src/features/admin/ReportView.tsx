import { useState } from 'react'
import { api } from '../../data'
import { formatINR } from '../../domain/money'
import { istDate, addDays } from '../../domain/time'
import { LiveState, Money, useLive } from '../../components/ui'

export function ReportView({ defaultDays = 7, showCost = true }: { defaultDays?: number; showCost?: boolean }) {
  const [days, setDays] = useState(defaultDays)
  const to = istDate()
  const from = istDate(addDays(Date.now(), -(days - 1)))
  const live = useLive(() => api.getReport(from, to), [from, to], 30000)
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
              {r.orders === 0 && <div className="alert info">No settled bills in this period yet. Figures appear as bills are paid — nothing here is estimated or sample data.</div>}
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
                  <h3>Daily sales</h3>
                  <div role="img" aria-label="Daily sales bar chart" style={{ display: 'flex', alignItems: 'flex-end', gap: 2, height: 160, borderBottom: '1px solid var(--line)' }}>
                    {r.daily.map((d) => (
                      <div key={d.date} title={`${d.date}: ${formatINR(d.salesPaise)} · ${d.orders} bills`} style={{ flex: 1, maxWidth: 48, height: `${(d.salesPaise / max) * 100}%`, minHeight: 2, background: 'var(--gold)', borderRadius: '4px 4px 0 0' }} />
                    ))}
                  </div>
                  <table className="t" style={{ marginTop: '.6rem' }}><thead><tr><th>Date</th><th className="num">Bills</th><th className="num">Sales</th></tr></thead>
                    <tbody>{r.daily.map((d) => <tr key={d.date}><td>{d.date}</td><td className="num">{d.orders}</td><td className="num"><Money p={d.salesPaise} /></td></tr>)}</tbody></table>
                </div>
              )}
              <div className="grid cols-2">
                <div className="card">
                  <h3>Payment mix</h3>
                  {Object.keys(r.paymentMix).length === 0 ? <p className="muted small">—</p> : Object.entries(r.paymentMix).map(([k, v]) => <div key={k} className="row between small"><span>{k.replace('_', ' ')}</span><Money p={v} /></div>)}
                </div>
                <div className="card">
                  <h3>Top items</h3>
                  {r.topItems.length === 0 ? <p className="muted small">—</p> : (
                    <table className="t"><thead><tr><th>Item</th><th className="num">Qty</th><th className="num">Revenue</th>{showCost && <th className="num">Cost</th>}</tr></thead>
                      <tbody>{r.topItems.map((i) => <tr key={i.name}><td>{i.name}</td><td className="num">{i.qty}</td><td className="num"><Money p={i.revenuePaise} /></td>{showCost && <td className="num"><Money p={i.costPaise} /></td>}</tr>)}</tbody></table>
                  )}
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
