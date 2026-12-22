import { useState } from 'react'
import { api, demo, requestId } from '../../data'
import type { Invoice, Member, Order } from '../../data/types'
import { formatINR, rupeesToPaise } from '../../domain/money'
import { Banners, TopBar } from '../../app/shell'
import { PayButton } from '../payments/PayButton'
import { Empty, ErrorBox, LiveState, Loading, Modal, Money, QR, Status, Tabs, errorText, fmtDateTime, fmtTime, useAction, useLive } from '../../components/ui'
import { browserPrint, escpos, nativePrinter } from '../../lib/printer'

export function CashierPage() {
  const [tab, setTab] = useState<'tobill' | 'unpaid' | 'paid' | 'print'>('unpaid')
  const [billOrder, setBillOrder] = useState<Order | null>(null)
  const [invoiceId, setInvoiceId] = useState<string | null>(null)
  const toBill = useLive(() => api.listOrders({ statuses: ['accepted', 'preparing', 'ready', 'served', 'collected'] }).then((os) => os.filter((o) => !o.invoiceId)), [], 8000)
  const unpaid = useLive(() => api.listInvoices({ settlement: ['unpaid', 'partially_paid'] }), [], 8000)
  return (
    <>
      <Banners />
      <TopBar title="Cashier" />
      <main className="page stack lg">
        <CashBar />
        <Tabs value={tab} onChange={setTab} items={[
          { id: 'unpaid', label: `Unpaid bills${unpaid.data?.length ? ` (${unpaid.data.length})` : ''}` },
          { id: 'tobill', label: `Ready to bill${toBill.data?.length ? ` (${toBill.data.length})` : ''}` },
          { id: 'paid', label: 'Paid today' },
          { id: 'print', label: 'Print queue' },
        ]} />
        {tab === 'tobill' && (
          <LiveState live={toBill} isEmpty={(d) => d.length === 0} empty={<Empty title="No orders waiting for a bill" />}>
            {(os) => <div className="grid cols-3">{os.map((o) => (
              <button key={o.id} className="card click" style={{ textAlign: 'left', display: 'block' }} onClick={() => setBillOrder(o)}>
                <div className="row between"><b className="gold">#{o.token}</b><Status s={o.status} /></div>
                <div className="small">{o.tableLabel ? `Table ${o.tableLabel}` : o.source} · {o.items.filter((i) => !i.cancelled).length} item(s)</div>
                <div className="tiny muted">{fmtTime(o.createdAt)}</div>
              </button>
            ))}</div>}
          </LiveState>
        )}
        {tab === 'unpaid' && <InvoiceList live={unpaid} onOpen={setInvoiceId} />}
        {tab === 'paid' && <PaidToday onOpen={setInvoiceId} />}
        {tab === 'print' && <PrintQueue />}
      </main>
      {billOrder && <GenerateBill order={billOrder} onClose={() => setBillOrder(null)} onDone={(inv) => { setBillOrder(null); toBill.reload(); unpaid.reload(); setInvoiceId(inv.id) }} />}
      {invoiceId && <BillModal invoiceId={invoiceId} onClose={() => { setInvoiceId(null); unpaid.reload() }} />}
    </>
  )
}

function InvoiceList({ live, onOpen }: { live: { data: Invoice[] | undefined; error: string | null; loading: boolean; reload: () => void }; onOpen: (id: string) => void }) {
  return (
    <LiveState live={live} isEmpty={(d) => d.length === 0} empty={<Empty title="No bills here" />}>
      {(xs) => (
        <div className="scroll-x"><table className="t">
          <thead><tr><th>Bill</th><th>Token</th><th>Table</th><th>Member</th><th className="num">Total</th><th className="num">Paid</th><th>Status</th><th /></tr></thead>
          <tbody>{xs.map((i) => (
            <tr key={i.id}>
              <td className="mono small">{i.number}</td><td>#{i.token}</td><td>{i.tableLabel ?? '—'}</td><td>{i.memberName ?? '—'}</td>
              <td className="num"><Money p={i.totalPaise} /></td><td className="num"><Money p={i.paidPaise} /></td><td><Status s={i.settlement} /></td>
              <td><button className="btn-sm btn-gold" onClick={() => onOpen(i.id)}>Open</button></td>
            </tr>
          ))}</tbody>
        </table></div>
      )}
    </LiveState>
  )
}

function PaidToday({ onOpen }: { onOpen: (id: string) => void }) {
  const live = useLive(() => api.listInvoices({ settlement: ['settled'] }).then((xs) => xs.filter((i) => i.settledAt && new Date(i.settledAt).toDateString() === new Date().toDateString())), [], 15000)
  return <InvoiceList live={live} onOpen={onOpen} />
}

function CashBar() {
  const live = useLive(() => api.currentCashSession(), [], 20000)
  const [amount, setAmount] = useState('')
  const [closing, setClosing] = useState(false)
  const [result, setResult] = useState<string | null>(null)
  const { busy, run } = useAction()
  if (live.loading && live.data === undefined) return <Loading />
  const c = live.data
  if (!c) {
    return (
      <div className="card row between">
        <div><b>Cash drawer closed.</b> <span className="small muted">Open a session to accept cash.</span>{result && <div className="small gold">{result}</div>}</div>
        <div className="row nw"><input style={{ width: 140 }} placeholder="Opening ₹" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} aria-label="Opening cash in rupees" />
          <button className="btn-gold" disabled={busy || !amount} onClick={() => run(async () => { await api.openCashSession(rupeesToPaise(amount)); setAmount(''); live.reload() }, 'Cash session opened')}>Open drawer</button></div>
      </div>
    )
  }
  const expected = c.openingPaise + c.cashSalesPaise - c.refundsPaise - c.payoutsPaise
  return (
    <div className="card row between">
      <div className="row">
        <span className="badge ok">Drawer open</span>
        <span className="small">Opening <Money p={c.openingPaise} /> · Cash sales <Money p={c.cashSalesPaise} /> · Refunds <Money p={c.refundsPaise} /> · <b>Expected <Money p={expected} /></b></span>
      </div>
      {closing ? (
        <div className="row nw"><input style={{ width: 140 }} placeholder="Counted ₹" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} aria-label="Counted cash in rupees" />
          <button className="btn-danger" disabled={busy || !amount} onClick={() => run(async () => { const r = await api.closeCashSession(rupeesToPaise(amount)); setResult(`Closed. Variance ${formatINR(r.variancePaise ?? 0)}`); setAmount(''); setClosing(false); live.reload() })}>Close &amp; reconcile</button>
          <button onClick={() => setClosing(false)}>Cancel</button></div>
      ) : <button onClick={() => setClosing(true)}>Close drawer</button>}
    </div>
  )
}

function GenerateBill({ order, onClose, onDone }: { order: Order; onClose: () => void; onDone: (inv: Invoice) => void }) {
  const [code, setCode] = useState('')
  const [member, setMember] = useState<{ member: Member; vouchers: { id: string; itemName: string; expiresAt: string }[] } | null>(null)
  const [voucher, setVoucher] = useState<string>('')
  const [lookupErr, setLookupErr] = useState<string | null>(null)
  const { busy, run } = useAction()
  const lookup = async () => {
    setLookupErr(null)
    try {
      const c = code.trim().toUpperCase().replace(/^BSMEMBER:/, '')
      const r = await api.lookupMember(c)
      if (!r) setLookupErr('No member with that code'); else { setMember(r); setCode(c) }
    } catch (e) { setLookupErr(errorText(e)) }
  }
  return (
    <Modal title={`Bill for token #${order.token}`} onClose={onClose}>
      <div className="stack">
        {order.items.filter((i) => !i.cancelled).map((i) => <div key={i.id} className="row between small"><span>{i.qty} × {i.name}</span><Money p={i.qty * i.unitPricePaise} /></div>)}
        <div className="sep" />
        <h3>Club member (optional)</h3>
        {!member ? (
          <div className="row nw">
            <input placeholder="Member code e.g. BSABC123 (scan member QR)" value={code} onChange={(e) => setCode(e.target.value)} className="mono" aria-label="Member code" />
            <button disabled={!code.trim()} onClick={lookup}>Find</button>
          </div>
        ) : (
          <div className="card tight stack">
            <div className="row between"><b>{member.member.name}</b><span className="mono small gold">{member.member.memberCode}</span></div>
            <span className="small muted">{member.member.phoneMasked} · {member.member.stampsThisMonth}/{member.member.visitsRequired} visits this month · 5% member discount applies</span>
            {member.vouchers.length > 0 && (
              <label className="field">Redeem voucher
                <select value={voucher} onChange={(e) => setVoucher(e.target.value)}>
                  <option value="">Don't redeem</option>
                  {member.vouchers.map((v) => <option key={v.id} value={v.id}>Free {v.itemName} (expires {fmtDateTime(v.expiresAt)})</option>)}
                </select>
              </label>
            )}
            <button className="btn-sm btn-ghost" onClick={() => { setMember(null); setVoucher('') }}>Remove member</button>
          </div>
        )}
        {lookupErr && <ErrorBox text={lookupErr} />}
        <div className="alert info small">The bill is calculated and numbered by the server and cannot be edited after it is generated.</div>
        <button className="btn-gold btn-lg" disabled={busy} onClick={() => run(() => api.finalizeInvoice({ orderId: order.id, memberCode: member?.member.memberCode, voucherId: voucher || undefined, requestId: requestId() }), 'Bill generated').then((inv) => inv && onDone(inv))}>Generate bill</button>
      </div>
    </Modal>
  )
}

export function BillModal({ invoiceId, onClose }: { invoiceId: string; onClose: () => void }) {
  const live = useLive(() => api.getInvoice(invoiceId), [invoiceId], 6000)
  const payments = useLive(() => api.listPayments(invoiceId), [invoiceId], 6000)
  const [method, setMethod] = useState<'cash' | 'card_terminal' | 'upi_gateway'>('cash')
  const [amount, setAmount] = useState('')
  const [tendered, setTendered] = useState('')
  const [ref, setRef] = useState('')
  const { busy, run } = useAction()
  const [gw, setGw] = useState<{ paymentId: string; checkoutUrl: string | null; message: string } | null>(null)

  if (!live.data) return <Modal title="Bill" onClose={onClose}>{live.error ? <ErrorBox text={live.error} onRetry={live.reload} /> : <Loading />}</Modal>
  const inv = live.data
  const balance = inv.totalPaise - inv.paidPaise
  const amtPaise = (() => { try { return amount ? rupeesToPaise(amount) : balance } catch { return NaN } })()
  const change = (() => { try { return tendered ? rupeesToPaise(tendered) - amtPaise : null } catch { return null } })()
  const refresh = () => { live.reload(); payments.reload() }

  return (
    <Modal title={`Bill ${inv.number}`} onClose={onClose} wide>
      <div className="grid cols-2" style={{ alignItems: 'start' }}>
        <div className="stack">
          <Receipt inv={inv} />
          <div className="row">
            <button disabled={busy} onClick={() => run(async () => { await api.printJob(inv.settlement === 'settled' ? 'receipt' : 'invoice', inv.id); await printReceipt(inv); refresh() }, 'Sent to printer')}>{inv.settlement === 'settled' ? 'Print paid receipt' : 'Print bill'}</button>
          </div>
        </div>
        <div className="stack">
          <div className="row between"><span>Status</span><Status s={inv.settlement} /></div>
          <div className="row between"><span>Total</span><b><Money p={inv.totalPaise} /></b></div>
          <div className="row between"><span>Paid</span><Money p={inv.paidPaise} /></div>
          {inv.refundedPaise > 0 && <div className="row between"><span>Refunded</span><Money p={inv.refundedPaise} /></div>}
          <div className="row between"><b>Balance</b><b className="gold"><Money p={balance} /></b></div>
          {balance > 0 && inv.status === 'finalized' && (
            <div className="card tight stack">
              <h3>Take payment</h3>
              <Tabs value={method} onChange={setMethod} items={[{ id: 'cash', label: 'Cash' }, { id: 'card_terminal', label: 'Card terminal' }, { id: 'upi_gateway', label: 'UPI / online' }]} />
              {method !== 'upi_gateway' && (
                <>
                  <label className="field">Amount (₹) — leave empty for full balance / split tender
                    <input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder={(balance / 100).toFixed(2)} />
                  </label>
                  {method === 'cash' && (
                    <label className="field">Cash received (₹)
                      <input inputMode="decimal" value={tendered} onChange={(e) => setTendered(e.target.value)} />
                      {change !== null && !Number.isNaN(change) && <span className={change < 0 ? 'gold' : ''}>{change < 0 ? 'Short by ' : 'Change due '}<Money p={Math.abs(change)} /></span>}
                    </label>
                  )}
                  {method === 'card_terminal' && <label className="field">Terminal approval code<input value={ref} onChange={(e) => setRef(e.target.value)} className="mono" /></label>}
                  <button className="btn-gold btn-lg" disabled={busy || Number.isNaN(amtPaise) || amtPaise <= 0 || (method === 'card_terminal' && !ref.trim())}
                    onClick={() => run(() => api.recordPayment({ invoiceId: inv.id, method, amountPaise: amtPaise, reference: ref || undefined, requestId: requestId() }), 'Payment recorded').then((r) => { if (r) { setAmount(''); setTendered(''); setRef(''); refresh() } })}>
                    Confirm {method === 'cash' ? 'cash' : 'card'} <Money p={Number.isNaN(amtPaise) ? 0 : amtPaise} />
                  </button>
                </>
              )}
              {method === 'upi_gateway' && (
                <div className="stack">
                  <p className="small muted">Creates a gateway payment for the balance. It becomes “verified” only when the provider's signed webhook confirms it — never from a screenshot.</p>
                  {demo ? <PayButton className="btn-gold" invoiceId={inv.id} amountPaise={inv.totalPaise - inv.paidPaise} label={<>Open demo gateway · <Money p={inv.totalPaise - inv.paidPaise} /></>} onPaid={refresh} /> : <>
                    {!gw && <button className="btn-gold" disabled={busy} onClick={() => run(async () => setGw(await api.createGatewayPayment(inv.id, requestId())))}>Create payment request</button>}
                    {gw && <div className="alert info small">{gw.message}</div>}
                    {gw?.checkoutUrl && <QR value={gw.checkoutUrl} size={200} label="Payment link QR for the guest" />}
                  </>}
                </div>
              )}
            </div>
          )}
          <h3>Payments</h3>
          <LiveState live={payments} isEmpty={(d) => d.length === 0} empty={<p className="small muted">No payments yet.</p>}>
            {(ps) => <div className="stack">{ps.map((p) => (
              <div key={p.id} className="row between small"><span>{p.method.replace('_', ' ')} {p.externalRef && <span className="mono tiny muted">{p.externalRef}</span>}</span><span className="row nw"><Money p={p.amountPaise} /><Status s={p.status} /></span></div>
            ))}</div>}
          </LiveState>
          {inv.settlement === 'settled' && !inv.claimed && !inv.claimUrl && <p className="small muted">Reprint the paid receipt to issue a fresh “join the club” QR (the old one stops working).</p>}
        </div>
      </div>
    </Modal>
  )
}

export function Receipt({ inv }: { inv: Invoice }) {
  return (
    <div className="receipt print-area" aria-label="Receipt preview">
      <h4>BIRYANI SHIZ</h4>
      <div className="center">{inv.settlement === 'settled' ? 'PAID RECEIPT' : 'BILL'}</div>
      <hr />
      <div className="line"><span>{inv.number}</span><span>#{inv.token}</span></div>
      <div className="line"><span>{fmtDateTime(inv.finalizedAt ?? inv.createdAt)}</span><span>{inv.tableLabel ? `Tbl ${inv.tableLabel}` : ''}</span></div>
      {inv.memberName && <div>Member: {inv.memberName}</div>}
      <hr />
      {inv.lines.map((l) => <div key={l.orderItemId} className="line"><span>{l.qty} x {l.name}</span><span>{formatINR(l.qty * l.unitPricePaise)}</span></div>)}
      <hr />
      <div className="line"><span>Subtotal</span><span>{formatINR(inv.subtotalPaise)}</span></div>
      {inv.discountPaise > 0 && <div className="line"><span>Discount</span><span>-{formatINR(inv.discountPaise)}</span></div>}
      <div className="line"><span>GST*</span><span>{formatINR(inv.taxPaise)}</span></div>
      {inv.roundOffPaise !== 0 && <div className="line"><span>Round off</span><span>{formatINR(inv.roundOffPaise)}</span></div>}
      <div className="line" style={{ fontWeight: 700, fontSize: 14 }}><span>TOTAL</span><span>{formatINR(inv.totalPaise)}</span></div>
      {inv.paidPaise > 0 && <div className="line"><span>Paid</span><span>{formatINR(inv.paidPaise)}</span></div>}
      <hr />
      {inv.claimUrl && <><div className="center"><b>Join the club — scan to collect your stamp</b></div><QR value={inv.claimUrl} size={150} label="Join the club QR" /><div className="center" style={{ fontSize: 10 }}>Single use · expires in 3 days</div></>}
      {inv.claimed && inv.memberName && <div className="center">Stamp collected ★</div>}
      <div className="center" style={{ fontSize: 10, marginTop: 6 }}>*Tax format pending accountant approval</div>
      <div className="center">Thank you!</div>
    </div>
  )
}

async function printReceipt(inv: Invoice) {
  const native = nativePrinter()
  if (native) {
    const lines = ['BIRYANI SHIZ', inv.settlement === 'settled' ? 'PAID RECEIPT' : 'BILL', `${inv.number}  #${inv.token}`, '-'.repeat(32),
      ...inv.lines.map((l) => `${l.qty}x ${l.name}`.slice(0, 22).padEnd(22) + formatINR(l.qty * l.unitPricePaise).padStart(10)), '-'.repeat(32),
      `TOTAL ${formatINR(inv.totalPaise)}`]
    const r = await native.printEscPos({ payloadBase64: escpos(lines, inv.claimUrl ?? undefined), jobId: inv.id })
    if (!r.ok) throw new Error(`Printer: ${r.error ?? 'unknown error'} — check the print queue`)
  } else {
    setTimeout(browserPrint, 300)
  }
}

function PrintQueue() {
  const live = useLive(() => api.listPrintJobs(), [], 10000)
  const { busy, run } = useAction()
  return (
    <LiveState live={live} isEmpty={(d) => d.length === 0} empty={<Empty title="No print jobs" />}>
      {(js) => (
        <div className="scroll-x"><table className="t">
          <thead><tr><th>Time</th><th>Type</th><th>Copy</th><th>Status</th><th>Operator check</th></tr></thead>
          <tbody>{js.map((j) => (
            <tr key={j.id}><td>{fmtTime(j.at)}</td><td>{j.kind.toUpperCase()}</td><td>{j.copies > 0 ? `COPY ${j.copies}` : 'original'}</td><td><Status s={j.status} /></td>
              <td>{j.status === 'queued' || j.status === 'needs_review' ? <span className="row nw"><button className="btn-sm btn-ok" disabled={busy} onClick={() => run(() => api.resolvePrintJob(j.id, true)).then(live.reload)}>Paper OK</button><button className="btn-sm btn-danger" disabled={busy} onClick={() => run(() => api.resolvePrintJob(j.id, false)).then(live.reload)}>Failed</button></span> : '—'}</td></tr>
          ))}</tbody>
        </table></div>
      )}
    </LiveState>
  )
}
