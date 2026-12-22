/**
 * Original illustration set for Biryani Shiz (no third-party artwork).
 * One visual language: flat shapes, warm copper/saffron palette, soft plate shadow.
 */
import type { CSSProperties } from 'react'

const C = { copper: '#c8742c', copperDark: '#7a3f16', saffron: '#f0a830', cream: '#f5e3c0', rice: '#fff4dc', leaf: '#4cb873', chilli: '#e2574c', brown: '#5e2f10', plate: '#f3ecdf' }

export type DishKind = 'handi' | 'bowl' | 'skewer' | 'bread' | 'katori' | 'glass' | 'cup' | 'dessert'

/** Picks an illustration and tint from the dish name and kitchen station. */
export function artFor(item: { name: string; station?: string }): { kind: DishKind; tint: string } {
  const n = item.name.toLowerCase()
  if (n.includes('family')) return { kind: 'handi', tint: '#e89a4b' }
  if (n.includes('biryani')) return { kind: 'bowl', tint: n.includes('mutton') ? '#b5562b' : n.includes('veg') ? '#8bbf5a' : n.includes('egg') ? '#ffd166' : '#e89a4b' }
  if (/(kebab|seekh|65|tikka|tandoor|grill)/.test(n)) return { kind: 'skewer', tint: n.includes('paneer') ? '#f6d9a8' : n.includes('65') ? '#d8452f' : '#9c4a22' }
  if (/(roti|naan|paratha|kulcha)/.test(n)) return { kind: 'bread', tint: '#e9c88f' }
  if (n.includes('raita')) return { kind: 'katori', tint: '#f7f2e6' }
  if (/(salan|curry|gravy|dal)/.test(n)) return { kind: 'katori', tint: '#c8742c' }
  if (n.includes('chai') || n.includes('tea') || n.includes('coffee')) return { kind: 'cup', tint: '#c99a6b' }
  if (n.includes('lassi') || n.includes('milk')) return { kind: 'glass', tint: '#fff6e5' }
  if (/(soda|lime|juice|water|cola)/.test(n)) return { kind: 'glass', tint: '#cdeb8b' }
  if (/(meetha|kheer|halwa|dessert|ice)/.test(n)) return { kind: 'dessert', tint: n.includes('qubani') ? '#e8a04b' : '#c98a3b' }
  switch (item.station) {
    case 'grill': return { kind: 'skewer', tint: '#9c4a22' }
    case 'beverages': return { kind: 'glass', tint: '#cdeb8b' }
    case 'desserts': return { kind: 'dessert', tint: '#c98a3b' }
    default: return { kind: 'bowl', tint: '#e89a4b' }
  }
}

export function DishArt({ kind, tint, size = 64, style }: { kind: DishKind; tint: string; size?: number; style?: CSSProperties }) {
  return (
    <svg viewBox="0 0 120 120" width={size} height={size} style={style} aria-hidden="true">
      <ellipse cx="60" cy="100" rx="40" ry="7" fill="#000" opacity=".18" />
      {kind === 'handi' && (
        <g>
          <path d="M22 58c0 26 17 40 38 40s38-14 38-40z" fill={C.copper} />
          <path d="M30 66c5 12 15 20 30 20" stroke="#f0c27a" strokeOpacity=".5" strokeWidth="3" fill="none" strokeLinecap="round" />
          <rect x="16" y="52" width="88" height="10" rx="5" fill={C.cream} />
          <path d="M26 52c0-14 15-24 34-24s34 10 34 24z" fill={C.copperDark} />
          <rect x="55" y="20" width="10" height="10" rx="4" fill={C.brown} />
          <path d="M44 18c-3-5 3-7 0-12M60 14c-3-5 3-7 0-12M76 18c-3-5 3-7 0-12" stroke={C.plate} strokeWidth="2.5" strokeLinecap="round" fill="none" opacity=".7" />
        </g>
      )}
      {kind === 'bowl' && (
        <g>
          <path d="M18 62h84c0 20-18 34-42 34S18 82 18 62z" fill={C.copper} />
          <path d="M18 62h84" stroke={C.copperDark} strokeWidth="3" />
          <path d="M24 62c4-20 18-30 36-30s32 10 36 30z" fill={C.rice} />
          <g fill={tint}><circle cx="46" cy="48" r="7" /><circle cx="66" cy="44" r="8" /><circle cx="78" cy="54" r="6" /><circle cx="38" cy="57" r="5" /></g>
          <g fill={C.saffron}><rect x="52" y="38" width="5" height="3" rx="1.5" transform="rotate(20 54 39)" /><rect x="58" y="55" width="5" height="3" rx="1.5" /><rect x="70" y="36" width="5" height="3" rx="1.5" transform="rotate(-25 72 37)" /><rect x="32" y="50" width="5" height="3" rx="1.5" /></g>
          <path d="M84 40c6-6 12-4 14 0-6 3-10 3-14 0z" fill={C.leaf} />
        </g>
      )}
      {kind === 'skewer' && (
        <g>
          <ellipse cx="60" cy="88" rx="44" ry="10" fill={C.plate} />
          <path d="M14 82 106 38" stroke="#8a6a3a" strokeWidth="3" strokeLinecap="round" />
          {[28, 46, 64, 82].map((x, i) => <rect key={x} x={x - 9} y={76 - i * 9 - 10} width="18" height="16" rx="6" fill={tint} transform={`rotate(-25 ${x} ${76 - i * 9 - 2})`} />)}
          <path d="M30 92c6-6 12-4 14 0-6 3-10 3-14 0z" fill={C.leaf} />
          <circle cx="86" cy="86" r="5" fill={C.chilli} opacity=".85" />
        </g>
      )}
      {kind === 'bread' && (
        <g>
          <ellipse cx="60" cy="82" rx="44" ry="12" fill={C.plate} />
          <path d="M22 76c4-22 22-36 40-34s32 16 36 32c-20 8-54 10-76 2z" fill={tint} />
          <g fill="#b9853f" opacity=".7"><circle cx="44" cy="62" r="3" /><circle cx="62" cy="56" r="2.5" /><circle cx="76" cy="66" r="3" /><circle cx="54" cy="70" r="2" /></g>
          <path d="M30 72c18 4 40 4 60-2" stroke="#fff3d6" strokeWidth="2" fill="none" opacity=".6" />
        </g>
      )}
      {kind === 'katori' && (
        <g>
          <ellipse cx="60" cy="86" rx="40" ry="9" fill={C.plate} />
          <path d="M26 58h68c0 18-14 30-34 30S26 76 26 58z" fill="#c9cdd2" />
          <ellipse cx="60" cy="58" rx="34" ry="9" fill={tint} />
          <ellipse cx="60" cy="58" rx="34" ry="9" fill="none" stroke="#e3e6ea" strokeWidth="3" />
          <path d="M50 54c4-4 9-3 10 0-4 2-7 2-10 0z" fill={C.leaf} />
          <circle cx="70" cy="57" r="3" fill={C.chilli} opacity=".7" />
        </g>
      )}
      {kind === 'glass' && (
        <g>
          <path d="M38 26h44l-6 68a6 6 0 0 1-6 5H50a6 6 0 0 1-6-5z" fill="#ffffff" opacity=".22" />
          <path d="M41 44h38l-4 49a5 5 0 0 1-5 4H50a5 5 0 0 1-5-4z" fill={tint} />
          <path d="M38 26h44l-6 68a6 6 0 0 1-6 5H50a6 6 0 0 1-6-5z" fill="none" stroke="#f3ecdf" strokeWidth="2.5" />
          <circle cx="80" cy="30" r="10" fill="#d9ef9b" stroke="#9cc44a" strokeWidth="2" />
          <path d="M80 20v20M70 30h20" stroke="#9cc44a" strokeWidth="1.5" />
          <rect x="62" y="10" width="4" height="40" rx="2" fill={C.saffron} transform="rotate(12 64 30)" />
        </g>
      )}
      {kind === 'cup' && (
        <g>
          <ellipse cx="60" cy="90" rx="34" ry="8" fill={C.plate} />
          <path d="M36 50h44l-4 34a6 6 0 0 1-6 5H46a6 6 0 0 1-6-5z" fill="#f3ecdf" />
          <ellipse cx="58" cy="50" rx="22" ry="5" fill={tint} />
          <path d="M80 58c10 0 12 14 0 16" stroke="#f3ecdf" strokeWidth="4" fill="none" />
          <path d="M50 38c-3-5 3-7 0-12M62 36c-3-5 3-7 0-12" stroke={C.plate} strokeWidth="2.5" strokeLinecap="round" fill="none" opacity=".7" />
        </g>
      )}
      {kind === 'dessert' && (
        <g>
          <ellipse cx="60" cy="88" rx="40" ry="9" fill={C.plate} />
          <path d="M26 60h68c0 16-14 28-34 28S26 76 26 60z" fill="#f3ecdf" />
          <ellipse cx="60" cy="60" rx="34" ry="9" fill={tint} />
          <ellipse cx="60" cy="56" rx="16" ry="6" fill="#fff6e5" />
          <g fill="#7a9a3a"><rect x="46" y="54" width="6" height="2.5" rx="1" /><rect x="64" y="58" width="6" height="2.5" rx="1" transform="rotate(30 67 59)" /></g>
          <circle cx="56" cy="52" r="2.5" fill={C.chilli} opacity=".6" />
        </g>
      )}
    </svg>
  )
}

/** Dish tile used on menus and order pads. */
export function DishTile({ item, size = 64 }: { item: { name: string; station?: string }; size?: number }) {
  const a = artFor(item)
  return (
    <span className="dish-tile" style={{ width: size, height: size }} aria-hidden="true">
      <DishArt kind={a.kind} tint={a.tint} size={size - 4} />
    </span>
  )
}

/** Whole spices for the hero and section dressing. */
export function Spice({ kind, size = 48, style }: { kind: 'cardamom' | 'anise' | 'chilli' | 'bay' | 'clove'; size?: number; style?: CSSProperties }) {
  return (
    <svg viewBox="0 0 60 60" width={size} height={size} style={style} aria-hidden="true">
      {kind === 'cardamom' && <g><ellipse cx="30" cy="30" rx="12" ry="20" fill="#8fbf5a" transform="rotate(25 30 30)" /><path d="M24 16c4 10 8 20 12 28" stroke="#5f8f33" strokeWidth="2" fill="none" /></g>}
      {kind === 'anise' && <g fill="#7a3f16">{[0, 45, 90, 135, 180, 225, 270, 315].map((r) => <ellipse key={r} cx="30" cy="16" rx="5" ry="12" transform={`rotate(${r} 30 30)`} />)}<circle cx="30" cy="30" r="5" fill="#c8742c" /></g>}
      {kind === 'chilli' && <g><path d="M14 44c10-2 26-12 32-28 2 14-10 32-30 32z" fill="#e2574c" /><path d="M44 18c2-6 6-8 8-8" stroke="#4cb873" strokeWidth="4" strokeLinecap="round" fill="none" /></g>}
      {kind === 'bay' && <g><path d="M10 48C18 22 36 10 52 10 46 30 32 46 10 48z" fill="#6fa64a" /><path d="M12 46 50 12" stroke="#4d7f30" strokeWidth="2" /></g>}
      {kind === 'clove' && <g><rect x="27" y="22" width="6" height="30" rx="3" fill="#5e2f10" /><circle cx="30" cy="18" r="8" fill="#7a3f16" /></g>}
    </svg>
  )
}

/** Steps of dum cooking for the story section. */
export function StepArt({ step, size = 88 }: { step: 'marinate' | 'layer' | 'seal' | 'dum'; size?: number }) {
  return (
    <svg viewBox="0 0 100 100" width={size} height={size} aria-hidden="true">
      <circle cx="50" cy="50" r="46" fill="#3a2a14" />
      {step === 'marinate' && <g><path d="M22 52h56c0 16-12 26-28 26S22 68 22 52z" fill="#c8742c" /><ellipse cx="50" cy="52" rx="28" ry="7" fill="#e89a4b" /><g fill="#b5562b"><circle cx="40" cy="50" r="5" /><circle cx="56" cy="49" r="6" /></g><rect x="60" y="22" width="6" height="34" rx="3" fill="#f5e3c0" transform="rotate(30 63 39)" /></g>}
      {step === 'layer' && <g><rect x="24" y="30" width="52" height="10" rx="5" fill="#fff4dc" /><rect x="24" y="44" width="52" height="10" rx="5" fill="#e89a4b" /><rect x="24" y="58" width="52" height="10" rx="5" fill="#fff4dc" /><rect x="24" y="72" width="52" height="6" rx="3" fill="#b5562b" /><g fill="#f0a830"><rect x="34" y="33" width="5" height="3" rx="1.5" /><rect x="58" y="61" width="5" height="3" rx="1.5" /></g></g>}
      {step === 'seal' && <g><path d="M24 56c0 16 12 24 26 24s26-8 26-24z" fill="#c8742c" /><rect x="20" y="50" width="60" height="8" rx="4" fill="#f5e3c0" /><path d="M28 50c0-12 10-18 22-18s22 6 22 18z" fill="#7a3f16" /><path d="M22 50c6-3 10 3 16 0s10 3 16 0 10 3 16 0 6 2 8 0" stroke="#c9a46a" strokeWidth="2" fill="none" /></g>}
      {step === 'dum' && <g><path d="M28 50c0 14 10 22 22 22s22-8 22-22z" fill="#c8742c" /><path d="M32 50c0-10 8-16 18-16s18 6 18 16z" fill="#7a3f16" /><path d="M34 86c2-8 8-8 8-14 4 6 8 6 8 14M52 86c2-8 8-8 8-14 4 6 8 6 8 14" fill="#f0a830" /><path d="M42 26c-3-5 3-7 0-12M58 26c-3-5 3-7 0-12" stroke="#f3ecdf" strokeWidth="2.5" strokeLinecap="round" fill="none" /></g>}
    </svg>
  )
}

/** Top-down table with chairs; colour follows table state. */
export function TableArt({ seats, color, size = 72 }: { seats: number; color: string; size?: number }) {
  const round = seats <= 4
  const n = Math.min(Math.max(seats, 1), 8)
  const chairs = Array.from({ length: n }, (_, i) => {
    if (round) {
      const a = (i / n) * Math.PI * 2 - Math.PI / 2
      return { x: 50 + Math.cos(a) * 36, y: 50 + Math.sin(a) * 36, r: (a * 180) / Math.PI + 90 }
    }
    const perSide = Math.ceil(n / 2)
    const side = i < perSide ? -1 : 1
    const idx = i < perSide ? i : i - perSide
    const count = i < perSide ? perSide : n - perSide
    return { x: 50 + (idx - (count - 1) / 2) * 20, y: 50 + side * 33, r: side < 0 ? 0 : 180 }
  })
  return (
    <svg viewBox="0 0 100 100" width={size} height={size} aria-hidden="true">
      {chairs.map((c, i) => <rect key={i} x={c.x - 7} y={c.y - 5} width="14" height="10" rx="4" fill={color} opacity=".55" transform={`rotate(${c.r} ${c.x} ${c.y})`} />)}
      {round ? <circle cx="50" cy="50" r="24" fill={color} /> : <rect x={50 - Math.ceil(n / 2) * 10 - 4} y="30" width={Math.ceil(n / 2) * 20 + 8} height="40" rx="10" fill={color} />}
    </svg>
  )
}
