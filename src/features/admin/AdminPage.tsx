import { useState } from 'react'
import { api } from '../../data'
import type { AdminMenuItem, Role, Station, Table } from '../../data/types'
import { formatINR, rupeesToPaise } from '../../domain/money'
import { ROLE_LABEL } from '../../domain/permissions'
import { istMonth, previousMonth } from '../../domain/time'
import { Workspace, useAuth, type NavItem } from '../../app/shell'
import { ScreenLinks } from '../customer/LinksPage'
import { DishTile } from '../../components/art'
import { ConfirmButton, Empty, ErrorBox, LiveState, Modal, Money, QR, Status, VegDot, errorText, fmtDateTime, useAction, useLive } from '../../components/ui'
import { useEffect } from 'react'
import type { Member } from '../../data/types'
import { ReportView } from './ReportView'

type Tab = 'dash' | 'menu' | 'tables' | 'staff' | 'rewards' | 'members' | 'campaigns' | 'devices' | 'audit' | 'security'

const NAV: NavItem<Tab>[] = [
  { id: 'dash', label: 'Sales', group: 'Business' },
  { id: 'menu', label: 'Menu and prices', group: 'Business' },
  { id: 'tables', label: 'Tables and QR codes', group: 'Business' },
  { id: 'staff', label: 'Staff and roles', group: 'People' },
  { id: 'members', label: 'Club members', group: 'People' },
  { id: 'rewards', label: 'Rewards', group: 'Club' },
  { id: 'campaigns', label: 'Messages', group: 'Club' },
  { id: 'devices', label: 'Screens and links', group: 'Setup' },
  { id: 'audit', label: 'Activity log', group: 'Setup' },
  { id: 'security', label: 'Security', group: 'Setup' },
]

export function AdminPage() {
  const [tab, setTab] = useState<Tab>('dash')
  return (
    <Workspace title="Owner" nav={NAV} value={tab} onChange={setTab}>
      <div className="stack lg">
        {tab === 'dash' && <ReportView />}
        {tab === 'menu' && <MenuAdmin />}
        {tab === 'tables' && <><h1>Tables and QR codes</h1><TablesAdmin /></>}
        {tab === 'staff' && <><h1>Staff and roles</h1><StaffAdmin /></>}
        {tab === 'rewards' && <><h1>Rewards</h1><RewardsAdmin /></>}
        {tab === 'members' && <><h1>Club members</h1><MembersAdmin /></>}
        {tab === 'campaigns' && <><h1>Messages to members</h1><CampaignsAdmin /></>}
        {tab === 'devices' && <><div><h1>Screens and links</h1><p className="muted">Scan a code with the device you're setting up. Each screen asks only for the sign-in it needs.</p></div><ScreenLinks /></>}
        {tab === 'audit' && <><h1>Activity log</h1><AuditLog /></>}
        {tab === 'security' && <SecurityAdmin />}
      </div>
    </Workspace>
  )
}

const STATIONS: Station[] = ['biryani', 'grill', 'beverages', 'desserts']

function MenuAdmin() {
  const live = useLive(() => api.getAdminMenu(), [], 30000)
  const history = useLive(() => api.priceHistory(), [], 60000)
  const [edit, setEdit] = useState<Partial<AdminMenuItem> | null>(null)
  const [cat, setCat] = useState('')
  const { busy, run } = useAction()
  return (
    <div className="stack lg">
      <div className="row between"><h1 style={{ margin: 0 }}>Menu and prices</h1><button className="btn-gold" onClick={() => setEdit({ categoryId: live.data?.categories[0]?.id, taxRateBp: 500, veg: true, station: 'biryani', emoji: '🍛', available: true, published: true, allergens: [] })}>+ New item</button></div>
      <LiveState live={live}>
        {(m) => (
          <>
            {m.categories.map((c) => (
              <section key={c.id} className="stack">
                <h3 className="gold">{c.name}</h3>
                <div className="scroll-x"><table className="t">
                  <thead><tr><th>Item</th><th className="num">Price</th><th className="num">Cost</th><th className="num">Margin</th><th>Station</th><th>Available</th><th /></tr></thead>
                  <tbody>{m.items.filter((i) => i.categoryId === c.id).map((i) => (
                    <tr key={i.id}>
                      <td><span className="row nw" style={{ gap: '.6rem' }}><DishTile item={i} size={40} /><VegDot veg={i.veg} />{i.name}{!i.published && <span className="badge">hidden</span>}</span></td>
                      <td className="num"><Money p={i.pricePaise} /></td><td className="num"><Money p={i.costPaise} /></td>
                      <td className="num">{i.pricePaise ? `${Math.round(((i.pricePaise - i.costPaise) / i.pricePaise) * 100)}%` : '—'}</td>
                      <td>{i.station}</td>
                      <td><label className="check"><input type="checkbox" checked={i.available} disabled={busy} onChange={(e) => run(() => api.setAvailability(i.id, e.target.checked)).then(live.reload)} /> {i.available ? 'Yes' : 'Sold out'}</label></td>
                      <td><button className="btn-sm" onClick={() => setEdit(i)}>Edit</button></td>
                    </tr>
                  ))}</tbody>
                </table></div>
              </section>
            ))}
            <div className="row nw" style={{ maxWidth: 420 }}><input placeholder="New category name" value={cat} onChange={(e) => setCat(e.target.value)} /><button disabled={busy || !cat.trim()} onClick={() => run(() => api.upsertCategory(cat), 'Category added').then(() => { setCat(''); live.reload() })}>Add</button></div>
          </>
        )}
      </LiveState>
      <section className="card">
        <h3>Price history</h3>
        <LiveState live={history} isEmpty={(d) => d.length === 0}>
          {(h) => <div className="scroll-x"><table className="t"><thead><tr><th>When</th><th>Item</th><th className="num">Old</th><th className="num">New</th><th>By</th></tr></thead>
            <tbody>{h.slice(0, 50).map((p, i) => <tr key={i}><td>{fmtDateTime(p.at)}</td><td>{p.itemName}</td><td className="num">{p.oldPaise === null ? '—' : formatINR(p.oldPaise)}</td><td className="num">{formatINR(p.newPaise)}</td><td>{p.by}</td></tr>)}</tbody></table></div>}
        </LiveState>
        <p className="tiny muted">Confirmed orders keep their original price snapshot; a price change affects only new orders.</p>
      </section>
      {edit && live.data && <ItemEditor item={edit} categories={live.data.categories} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); live.reload(); history.reload() }} />}
    </div>
  )
}

function ItemEditor({ item, categories, onClose, onSaved }: { item: Partial<AdminMenuItem>; categories: { id: string; name: string }[]; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({ ...item, price: item.pricePaise !== undefined ? (item.pricePaise / 100).toFixed(2) : '', cost: item.costPaise !== undefined ? (item.costPaise / 100).toFixed(2) : '', allergensText: (item.allergens ?? []).join(', ') })
  const { busy, run } = useAction()
  const set = (k: string, v: unknown) => setF((x) => ({ ...x, [k]: v }))
  const save = () => run(async () => {
    const { price, cost, allergensText, ...rest } = f
    return api.upsertMenuItem({ ...rest, name: f.name ?? '', categoryId: f.categoryId ?? '', pricePaise: rupeesToPaise(price), costPaise: rupeesToPaise(cost), allergens: allergensText.split(',').map((s) => s.trim()).filter(Boolean) })
  }, 'Menu published').then((r) => r && onSaved())
  return (
    <Modal title={item.id ? `Edit ${item.name}` : 'New menu item'} onClose={onClose}>
      <div className="stack">
        <div className="grid cols-2">
          <label className="field">Name<input value={f.name ?? ''} onChange={(e) => set('name', e.target.value)} /></label>
          <label className="field">Category<select value={f.categoryId} onChange={(e) => set('categoryId', e.target.value)}>{categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
          <label className="field">Selling price (₹)<input inputMode="decimal" value={f.price} onChange={(e) => set('price', e.target.value)} /></label>
          <label className="field">Ingredient cost (₹, owner only)<input inputMode="decimal" value={f.cost} onChange={(e) => set('cost', e.target.value)} /></label>
          <label className="field">Tax rate (basis points, 500 = 5%)<input inputMode="numeric" value={f.taxRateBp ?? 500} onChange={(e) => set('taxRateBp', Number(e.target.value.replace(/\D/g, '') || 0))} /></label>
          <label className="field">Kitchen station<select value={f.station} onChange={(e) => set('station', e.target.value)}>{STATIONS.map((s) => <option key={s}>{s}</option>)}</select></label>
          <div className="field">Illustration<span className="row nw" style={{ gap: '.6rem', color: 'var(--ink)' }}><DishTile item={{ name: f.name ?? '', station: f.station }} size={48} /><span className="small muted">Chosen automatically from the dish name and station.</span></span></div>
          <label className="field">Allergens (comma separated)<input value={f.allergensText} onChange={(e) => set('allergensText', e.target.value)} /></label>
        </div>
        <label className="field">Description<textarea value={f.description ?? ''} onChange={(e) => set('description', e.target.value)} /></label>
        <div className="row">
          <label className="check"><input type="checkbox" checked={!!f.veg} onChange={(e) => set('veg', e.target.checked)} /> Vegetarian</label>
          <label className="check"><input type="checkbox" checked={!!f.spicy} onChange={(e) => set('spicy', e.target.checked)} /> Spicy</label>
          <label className="check"><input type="checkbox" checked={f.published !== false} onChange={(e) => set('published', e.target.checked)} /> Published</label>
        </div>
        <div className="alert warn small">Tax rates must be confirmed by your accountant before live billing.</div>
        <button className="btn-gold btn-lg" disabled={busy || !f.name || !f.price || !f.cost} onClick={save}>Save &amp; publish</button>
      </div>
    </Modal>
  )
}

function tableUrl(code: string) {
  return `${location.origin}${location.pathname}#/t/${code}`
}

function TablesAdmin() {
  const live = useLive(() => api.listTables(), [], 30000)
  const staff = useLive(() => api.listStaff(), [], 60000)
  const [f, setF] = useState({ label: '', zone: 'Main Hall', capacity: '4' })
  const [qr, setQr] = useState<Table | null>(null)
  const { busy, run } = useAction()
  const waiters = (staff.data ?? []).filter((s) => s.role === 'waiter' && s.active)
  return (
    <div className="stack lg">
      <div className="card row">
        <h3 style={{ margin: 0 }}>Add table</h3>
        <input style={{ width: 120 }} placeholder="Label e.g. T25" value={f.label} onChange={(e) => setF({ ...f, label: e.target.value })} aria-label="Table label" />
        <input style={{ width: 160 }} placeholder="Zone" value={f.zone} onChange={(e) => setF({ ...f, zone: e.target.value })} aria-label="Zone" />
        <input style={{ width: 90 }} inputMode="numeric" value={f.capacity} onChange={(e) => setF({ ...f, capacity: e.target.value })} aria-label="Seats" />
        <button className="btn-gold" disabled={busy || !f.label.trim()} onClick={() => run(() => api.createTable({ label: f.label, zone: f.zone, capacity: Number(f.capacity) }), 'Table added — print its QR').then((t) => { if (t) { setF({ ...f, label: '' }); live.reload(); setQr(t) } })}>Add</button>
      </div>
      <LiveState live={live} isEmpty={(d) => d.length === 0}>
        {(ts) => (
          <div className="scroll-x"><table className="t">
            <thead><tr><th>Label</th><th>Zone</th><th>Seats</th><th>Waiter</th><th>Status</th><th /></tr></thead>
            <tbody>{ts.map((t) => (
              <tr key={t.id}>
                <td><input defaultValue={t.label} style={{ width: 90, minHeight: 34 }} onBlur={(e) => e.target.value !== t.label && run(() => api.updateTable(t.id, { label: e.target.value }), 'Renamed — existing QR still works').then(live.reload)} aria-label={`Label for ${t.label}`} /></td>
                <td>{t.zone}</td><td>{t.capacity}</td>
                <td><select value={t.assignedWaiterId ?? ''} style={{ minHeight: 34 }} onChange={(e) => run(() => api.updateTable(t.id, { assignedWaiterId: e.target.value || null })).then(live.reload)} aria-label={`Waiter for ${t.label}`}>
                  <option value="">Unassigned</option>{waiters.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}</select></td>
                <td><Status s={t.active ? 'available' : 'inactive'} /></td>
                <td><div className="row nw">
                  <button className="btn-sm" onClick={() => setQr(t)} disabled={!t.code}>QR</button>
                  <button className="btn-sm" onClick={() => run(() => api.updateTable(t.id, { active: !t.active }), t.active ? 'Deactivated' : 'Reactivated').then(live.reload)}>{t.active ? 'Deactivate' : 'Activate'}</button>
                </div></td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
      </LiveState>
      <p className="tiny muted">Tables are never deleted (history keeps references). Each QR holds an opaque, stable code — renaming a table doesn't change it. Scanning alone can't place an order: staff must open the table first.</p>
      {qr?.code && (
        <Modal title={`QR for ${qr.label}`} onClose={() => setQr(null)}>
          <div className="stack center print-area" style={{ background: '#fff', color: '#000', padding: '1rem', borderRadius: 12 }}>
            <b style={{ fontSize: 22 }}>BIRYANI SHIZ</b>
            <div style={{ alignSelf: 'center' }}><QR value={tableUrl(qr.code)} size={240} label={`Table ${qr.label} QR`} /></div>
            <b style={{ fontSize: 28 }}>Table {qr.label}</b>
            <span>Scan to view the menu &amp; order</span>
          </div>
          <div className="row" style={{ marginTop: '.8rem' }}><button className="btn-gold" onClick={() => window.print()}>Print sticker</button><span className="tiny muted mono">{tableUrl(qr.code)}</span></div>
        </Modal>
      )}
    </div>
  )
}

const ROLES: Role[] = ['manager', 'waiter', 'order_exec', 'cashier', 'kitchen', 'owner']

function StaffAdmin() {
  const { staff: me } = useAuth()
  const live = useLive(() => api.listStaff(), [], 30000)
  const [f, setF] = useState({ name: '', email: '', role: 'waiter' as Role })
  const [msg, setMsg] = useState<string | null>(null)
  const { busy, run } = useAction()
  return (
    <div className="stack lg">
      <div className="card stack">
        <h3>Add employee</h3>
        <div className="row">
          <input style={{ maxWidth: 220 }} placeholder="Full name" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} aria-label="Name" />
          <input style={{ maxWidth: 260 }} type="email" placeholder="Work email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} aria-label="Email" />
          <select style={{ maxWidth: 200 }} value={f.role} onChange={(e) => setF({ ...f, role: e.target.value as Role })} aria-label="Role">{ROLES.map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}</select>
          <button className="btn-gold" disabled={busy || !f.name || !f.email} onClick={() => run(() => api.createStaff(f), 'Employee added').then((r) => { if (r) { setMsg(r.message); setF({ name: '', email: '', role: 'waiter' }); live.reload() } })}>Add</button>
        </div>
        {msg && <div className="alert info small">{msg}</div>}
      </div>
      <LiveState live={live}>
        {(xs) => (
          <div className="scroll-x"><table className="t">
            <thead><tr><th>Name</th><th>Email</th><th>Role</th><th>Status</th><th /></tr></thead>
            <tbody>{xs.map((s) => (
              <tr key={s.id}>
                <td>{s.name}</td><td className="small">{s.email}</td>
                <td><select value={s.role} disabled={s.id === me?.id || busy} style={{ minHeight: 34 }} onChange={(e) => run(() => api.setStaffRole(s.id, e.target.value as Role), 'Role updated').then(live.reload)} aria-label={`Role for ${s.name}`}>{ROLES.map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}</select></td>
                <td>{s.active ? <span className="badge ok">active</span> : <span className="badge bad">suspended</span>}</td>
                <td>{s.id !== me?.id && <button className={`btn-sm ${s.active ? 'btn-danger' : ''}`} disabled={busy} onClick={() => run(() => api.setStaffActive(s.id, !s.active), s.active ? 'Suspended — sessions blocked' : 'Reactivated').then(live.reload)}>{s.active ? 'Suspend' : 'Reactivate'}</button>}</td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
      </LiveState>
      <p className="tiny muted">Only the owner grants roles. Suspension takes effect on the employee's next action (every sensitive call re-checks active status).</p>
    </div>
  )
}

function RewardsAdmin() {
  const live = useLive(() => api.getRewardRules(), [], 60000)
  const [month, setMonth] = useState(previousMonth(istMonth()))
  const [issued, setIssued] = useState<string | null>(null)
  const [f, setF] = useState<null | { discount: string; visits: string; min: string; item: string; days: string; effective: string }>(null)
  const { busy, run } = useAction()
  const cur = live.data?.[0]
  return (
    <div className="stack lg">
      <LiveState live={live}>
        {(rules) => (
          <div className="stack">
            <div className="card gold stack">
              <h3>Current rule (v{rules[0].version})</h3>
              <div className="grid cols-3 small">
                <span>Member discount: <b>{rules[0].memberDiscountBp / 100}%</b></span>
                <span>Visits for reward: <b>{rules[0].visitsRequired} / month</b></span>
                <span>Minimum bill: <b>{formatINR(rules[0].minBillPaise)}</b></span>
                <span>Reward: <b>{rules[0].rewardItemName}</b></span>
                <span>Voucher validity: <b>{rules[0].voucherValidDays} days</b></span>
                <span>Effective: <b>{fmtDateTime(rules[0].effectiveAt)}</b></span>
              </div>
              <span className="tiny muted">One stamp per paid bill, max one per member per day (IST). Pending owner sign-off.</span>
            </div>
            {rules.length > 1 && <details><summary className="small muted">Previous versions</summary>{rules.slice(1).map((r) => <div key={r.version} className="small muted">v{r.version}: {r.memberDiscountBp / 100}% · {r.visitsRequired} visits · min {formatINR(r.minBillPaise)} · from {fmtDateTime(r.effectiveAt)}</div>)}</details>}
          </div>
        )}
      </LiveState>
      {!f && cur && <button onClick={() => setF({ discount: String(cur.memberDiscountBp / 100), visits: String(cur.visitsRequired), min: String(cur.minBillPaise / 100), item: cur.rewardItemName, days: String(cur.voucherValidDays), effective: new Date(Date.now() + 86400000).toISOString().slice(0, 10) })}>Change rule for the future</button>}
      {f && (
        <div className="card stack">
          <h3>New rule version</h3>
          <div className="grid cols-3">
            <label className="field">Member discount %<input inputMode="decimal" value={f.discount} onChange={(e) => setF({ ...f, discount: e.target.value })} /></label>
            <label className="field">Visits per month<input inputMode="numeric" value={f.visits} onChange={(e) => setF({ ...f, visits: e.target.value })} /></label>
            <label className="field">Minimum bill ₹<input inputMode="decimal" value={f.min} onChange={(e) => setF({ ...f, min: e.target.value })} /></label>
            <label className="field">Reward item<input value={f.item} onChange={(e) => setF({ ...f, item: e.target.value })} /></label>
            <label className="field">Voucher validity (days)<input inputMode="numeric" value={f.days} onChange={(e) => setF({ ...f, days: e.target.value })} /></label>
            <label className="field">Effective from (IST date)<input type="date" value={f.effective} onChange={(e) => setF({ ...f, effective: e.target.value })} /></label>
          </div>
          <div className="row">
            <button className="btn-gold" disabled={busy} onClick={() => run(() => api.setRewardRule({
              memberDiscountBp: Math.round(Number(f.discount) * 100), visitsRequired: Number(f.visits), minBillPaise: rupeesToPaise(f.min), rewardItemName: f.item.trim(), voucherValidDays: Number(f.days),
              effectiveAt: f.effective === new Date().toISOString().slice(0, 10) ? new Date().toISOString() : `${f.effective}T00:00:00+05:30`,
            }), 'New rule version saved').then((r) => { if (r) { setF(null); live.reload() } })}>Save version</button>
            <button onClick={() => setF(null)}>Cancel</button>
          </div>
          <p className="tiny muted">Changes apply prospectively. Earned stamps and issued vouchers are never reduced.</p>
        </div>
      )}
      <div className="card stack">
        <h3>Month-end rewards</h3>
        <p className="small muted">Runs automatically on the 1st (IST) in production via a scheduled job; safe to re-run — each member gets at most one voucher per month and rule.</p>
        <div className="row nw" style={{ maxWidth: 400 }}><input type="month" value={month} onChange={(e) => setMonth(e.target.value)} aria-label="Month" /><button className="btn-gold" disabled={busy} onClick={() => run(() => api.issueMonthlyRewards(month)).then((r) => r && setIssued(`${r.issued} voucher(s) issued for ${month}`))}>Issue for {month}</button></div>
        {issued && <div className="alert ok small">{issued}</div>}
      </div>
    </div>
  )
}

function MembersAdmin() {
  const PAGE = 50
  const [q, setQ] = useState('')
  const [term, setTerm] = useState('')
  const [rows, setRows] = useState<Member[] | null>(null)
  const [more, setMore] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [erase, setErase] = useState<Member | null>(null)
  const [reason, setReason] = useState('')
  const { busy, run } = useAction()
  useEffect(() => { const t = setTimeout(() => setTerm(q.trim()), 300); return () => clearTimeout(t) }, [q]) // debounce server search
  const load = async (offset: number) => {
    try {
      const page = await api.listMembers({ search: term || undefined, limit: PAGE, offset })
      setRows((r) => (offset === 0 ? page : [...(r ?? []), ...page])); setMore(page.length === PAGE); setErr(null)
    } catch (e) { setErr(errorText(e)) }
  }
  useEffect(() => { load(0) }, [term]) // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="stack">
      <input type="search" placeholder="Search name or member code" value={q} onChange={(e) => setQ(e.target.value)} style={{ maxWidth: 360 }} aria-label="Search members" />
      {err && <ErrorBox text={err} onRetry={() => load(0)} />}
      {rows === null ? <div className="skeleton" /> : rows.length === 0 ? <Empty title={term ? 'No matching members' : 'No members yet'}>Members join by scanning the QR on a paid receipt.</Empty> : (
        <div className="scroll-x"><table className="t">
          <thead><tr><th>Name</th><th>Code</th><th>Phone</th><th className="num">This month</th><th className="num">Lifetime</th><th>Marketing</th><th>Joined</th><th /></tr></thead>
          <tbody>{rows.map((m) => (
            <tr key={m.id}><td>{m.name}</td><td className="mono small">{m.memberCode}</td><td>{m.phoneMasked}</td><td className="num">{m.stampsThisMonth}/{m.visitsRequired}</td><td className="num">{m.lifetimeStamps}</td><td>{m.marketingConsent ? 'opted in' : '—'}</td><td className="small">{fmtDateTime(m.createdAt)}</td>
              <td><button className="btn-sm btn-ghost" onClick={() => setErase(m)}>Erase…</button></td></tr>
          ))}</tbody>
        </table></div>
      )}
      {more && <button onClick={() => load(rows?.length ?? 0)}>Load more</button>}
      <p className="tiny muted">Phone numbers are masked in all staff views. Search and paging run on the server, so this stays fast with many thousands of members.</p>
      {erase && (
        <Modal title={`Erase ${erase.name}`} onClose={() => setErase(null)}>
          <div className="stack">
            <p className="small">Use only for a verified request from this person. Their name, phone, inbox and unused rewards are erased and the member code is retired. Paid bills stay for tax records. This is audited and cannot be undone.</p>
            <label className="field">Reason (audited)<input value={reason} onChange={(e) => setReason(e.target.value)} /></label>
            <ConfirmButton className="btn-danger" disabled={busy || !reason.trim()} confirmText="Tap again to erase permanently" onConfirm={() => run(() => api.staffEraseMember(erase.memberCode, reason), 'Member data erased').then(() => { setErase(null); setReason(''); load(0) })}>Erase member data</ConfirmButton>
          </div>
        </Modal>
      )}
    </div>
  )
}

function CampaignsAdmin() {
  const [title, setTitle] = useState('Weekend biryani feast 🍗')
  const [body, setBody] = useState('Come in this weekend — your club discount applies on every visit.')
  const [res, setRes] = useState<string | null>(null)
  const { busy, run } = useAction()
  return (
    <div className="grid cols-2" style={{ alignItems: 'start' }}>
      <div className="card stack">
        <h3>New campaign</h3>
        <label className="field">Title<input value={title} maxLength={60} onChange={(e) => setTitle(e.target.value)} /></label>
        <label className="field">Message<textarea value={body} maxLength={200} onChange={(e) => setBody(e.target.value)} /></label>
        <div className="alert info small">Sent only to members who opted in to marketing, within 11:30–19:00 IST, and at most 2 marketing messages per member per week. Goes to the in-app inbox and push (if enabled).</div>
        <ConfirmButton className="btn-gold" disabled={busy || !title.trim() || !body.trim()} confirmText="Tap again to send now" onConfirm={() => run(() => api.scheduleCampaign({ title, body })).then((r) => r && setRes(`${r.queued} queued · ${r.skipped} skipped (no consent, quiet hours or weekly cap)`))}>Send to opted-in members</ConfirmButton>
        {res && <div className="alert ok small">{res}</div>}
      </div>
      <div className="stack">
        <h3>Preview</h3>
        <div className="card"><div className="row between"><b>{title || 'Title'}</b><span className="badge gold">new</span></div><div className="small">{body || 'Message'}</div><div className="tiny muted">Biryani Shiz · now</div></div>
        <h3>Automatic journeys</h3>
        <ul className="small muted" style={{ paddingLeft: '1.2rem' }}>
          <li>Welcome after claim · stamp progress after each visit (transactional)</li>
          <li>Return invitation after 7 days · optional offer after 15 days (cancelled if they visit)</li>
          <li>Month-end reward · expiry reminder 3 days before</li>
        </ul>
      </div>
    </div>
  )
}

export function AuditLog() {
  const live = useLive(() => api.listAudit(), [], 15000)
  return (
    <LiveState live={live} isEmpty={(d) => d.length === 0} empty={<Empty title="No activity yet" />}>
      {(xs) => (
        <div className="scroll-x"><table className="t">
          <thead><tr><th>When</th><th>Who</th><th>Action</th><th>Detail</th></tr></thead>
          <tbody>{xs.map((a) => <tr key={a.id}><td className="nowrap small">{fmtDateTime(a.at)}</td><td>{a.actor}</td><td className="mono small">{a.action}</td><td className="small">{a.detail}</td></tr>)}</tbody>
        </table></div>
      )}
    </LiveState>
  )
}

function SecurityAdmin() {
  const [enroll, setEnroll] = useState<{ factorId: string; qrSvg: string; secret: string } | null>(null)
  const [code, setCode] = useState('')
  const status = useLive(async () => (api.mfaStatus ? api.mfaStatus() : null), [], 60000)
  const { busy, run } = useAction()
  if (api.mode === 'demo') return <div className="alert info">MFA is enforced in Supabase mode: the owner enrols an authenticator app here, and owner-only actions (prices, permissions, rewards) require a verified second factor.</div>
  return (
    <div className="card stack" style={{ maxWidth: 520 }}>
      <h3>Owner multi-factor authentication</h3>
      <LiveState live={status}>{(s) => s && <p>Status: {s.enrolled ? <span className="badge ok">enrolled</span> : <span className="badge warn">not enrolled</span>} · session level <b>{s.level}</b></p>}</LiveState>
      {!enroll && !status.data?.enrolled && <button className="btn-gold" disabled={busy} onClick={() => run(async () => setEnroll(await api.mfaEnroll!()))}>Set up authenticator</button>}
      {enroll && (
        <div className="stack">
          <img alt="Authenticator QR" src={enroll.qrSvg.startsWith('data:') ? enroll.qrSvg : `data:image/svg+xml;utf8,${encodeURIComponent(enroll.qrSvg)}`} width={200} height={200} style={{ background: '#fff', borderRadius: 8 }} />
          <span className="small mono">{enroll.secret}</span>
          <input inputMode="numeric" maxLength={6} placeholder="6-digit code" value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} />
          <button className="btn-gold" disabled={busy || code.length !== 6} onClick={() => run(() => api.mfaVerify!(enroll.factorId, code), 'MFA enabled').then(() => { setEnroll(null); status.reload() })}>Verify &amp; enable</button>
        </div>
      )}
    </div>
  )
}
