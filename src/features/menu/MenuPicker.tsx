import { useMemo, useState } from 'react'
import type { Menu, NewOrderLine, PublicMenuItem } from '../../data/types'
import { Money, VegDot } from '../../components/ui'
import { DishTile } from '../../components/art'

export type Cart = Record<string, { qty: number; note: string }>

export function cartLines(cart: Cart): NewOrderLine[] {
  return Object.entries(cart).filter(([, v]) => v.qty > 0).map(([itemId, v]) => ({ itemId, qty: v.qty, note: v.note || undefined }))
}
export function cartTotal(cart: Cart, menu: Menu): number {
  return Object.entries(cart).reduce((a, [id, v]) => a + (menu.items.find((i) => i.id === id)?.pricePaise ?? 0) * v.qty, 0)
}
export function cartCount(cart: Cart) {
  return Object.values(cart).reduce((a, v) => a + v.qty, 0)
}

export function QtyControl({ qty, onChange, label }: { qty: number; onChange: (q: number) => void; label: string }) {
  if (qty === 0) return <button className="btn-sm btn-gold" onClick={() => onChange(1)} aria-label={`Add ${label}`}>Add</button>
  return (
    <span className="qty">
      <button onClick={() => onChange(qty - 1)} aria-label={`Remove one ${label}`}>−</button>
      <span aria-live="polite">{qty}</span>
      <button onClick={() => onChange(Math.min(50, qty + 1))} aria-label={`Add one ${label}`}>+</button>
    </span>
  )
}

export function MenuPicker({ menu, cart, setCart, compact, large }: { menu: Menu; cart: Cart; setCart: (c: Cart) => void; compact?: boolean; large?: boolean }) {
  const [q, setQ] = useState('')
  const [cat, setCat] = useState<string>('all')
  const [vegOnly, setVegOnly] = useState(false)
  const items = useMemo(() => menu.items.filter((i) =>
    (cat === 'all' || i.categoryId === cat) && (!vegOnly || i.veg) && (!q || `${i.name} ${i.description}`.toLowerCase().includes(q.toLowerCase())),
  ), [menu, q, cat, vegOnly])
  const setQty = (it: PublicMenuItem, qty: number) => setCart({ ...cart, [it.id]: { qty, note: cart[it.id]?.note ?? '' } })

  return (
    <div className="stack">
      <div className="cat-strip stack" style={compact ? { position: 'static' } : undefined}>
        <div className="row nw">
          <input type="search" placeholder="Search the menu" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search menu" />
          <label className="check nowrap"><input type="checkbox" checked={vegOnly} onChange={(e) => setVegOnly(e.target.checked)} /> Veg</label>
        </div>
        <div className="tabs">
          <button className={cat === 'all' ? 'active' : ''} onClick={() => setCat('all')}>All</button>
          {menu.categories.map((c) => <button key={c.id} className={cat === c.id ? 'active' : ''} onClick={() => setCat(c.id)}>{c.name}</button>)}
        </div>
      </div>
      {items.length === 0 && <div className="empty"><h3>Nothing matches</h3><p className="small">Try another word, or clear the veg filter.</p></div>}
      {(cat === 'all' && !q ? menu.categories.filter((c) => items.some((i) => i.categoryId === c.id)) : [null]).map((c) => {
        const list = c ? items.filter((i) => i.categoryId === c.id) : items
        return (
          <section key={c?.id ?? 'flat'} className="stack" style={{ gap: '.7rem' }}>
            {c && <h2 className="menu-cat">{c.name}<span className="muted small">{list.length} dishes</span></h2>}
            <div className={`grid ${compact ? 'cols-3' : 'cols-2'}`} style={compact ? undefined : { gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, 330px), 1fr))' }}>
              {list.map((it) => {
                const qty = cart[it.id]?.qty ?? 0
                return (
                  <div key={it.id} className={`menu-card ${qty ? 'in-cart' : ''} ${it.available ? '' : 'sold'}`}>
                    <DishTile item={it} size={large ? 96 : compact ? 60 : 84} />
                    <div className="grow stack" style={{ gap: '.25rem' }}>
                      <div className="row nw" style={{ gap: '.45rem', alignItems: 'flex-start' }}><VegDot veg={it.veg} /><b className="menu-name">{it.name}</b></div>
                      {!compact && <span className="small muted">{it.description}</span>}
                      {!compact && (it.spicy || it.allergens.length > 0) && (
                        <span className="tiny muted">{it.spicy ? 'Spicy' : ''}{it.spicy && it.allergens.length ? ' · ' : ''}{it.allergens.length ? `Contains ${it.allergens.join(', ')}` : ''}</span>
                      )}
                      <div className="row between" style={{ marginTop: 'auto' }}>
                        <Money p={it.pricePaise} className="menu-price" compact />
                        {it.available ? <QtyControl qty={qty} onChange={(n) => setQty(it, n)} label={it.name} /> : <span className="small muted">Sold out today</span>}
                      </div>
                    </div>
                  </div>
                )
              })}
            </div>
          </section>
        )
      })}
    </div>
  )
}

export function CartSummary({ menu, cart, setCart, allowNotes = true }: { menu: Menu; cart: Cart; setCart: (c: Cart) => void; allowNotes?: boolean }) {
  const lines = Object.entries(cart).filter(([, v]) => v.qty > 0)
  if (!lines.length) return <p className="muted">Add dishes from the menu and they'll show here.</p>
  return (
    <div className="stack">
      {lines.map(([id, v]) => {
        const it = menu.items.find((i) => i.id === id)
        if (!it) return <div key={id} className="alert warn">An item in your cart is no longer available.</div>
        return (
          <div key={id} className="stack" style={{ gap: '.3rem', borderBottom: '1px solid var(--line)', paddingBottom: '.5rem' }}>
            <span className="row nw" style={{ gap: '.6rem', fontWeight: 600 }}><DishTile item={it} size={40} /><VegDot veg={it.veg} /> {it.name}</span>
            <div className="row between nw">
              <QtyControl qty={v.qty} onChange={(n) => setCart({ ...cart, [id]: { ...v, qty: n } })} label={it.name} />
              <Money p={it.pricePaise * v.qty} />
            </div>
            {allowNotes && <input className="btn-sm" style={{ minHeight: 34 }} placeholder="Note for kitchen (optional)" value={v.note} maxLength={140} onChange={(e) => setCart({ ...cart, [id]: { ...v, note: e.target.value } })} />}
          </div>
        )
      })}
      <div className="row between"><b>Item total</b><b><Money p={cartTotal(cart, menu)} /></b></div>
      <p className="tiny muted">Final bill (tax, member discount, rounding) is calculated by the server.</p>
    </div>
  )
}
