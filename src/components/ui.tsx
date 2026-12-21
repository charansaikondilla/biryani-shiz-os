import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import QRCode from 'qrcode'
import { formatINR } from '../domain/money'
import { DomainError } from '../domain/states'
import { api } from '../data'

// ---------- errors ----------
export function errorText(e: unknown): string {
  if (e instanceof DomainError) {
    if (e.code === 'PRICE_CHANGED') return 'Prices changed — please review your cart and confirm again.'
    return e.message
  }
  if (e instanceof Error) return e.message
  return 'Something went wrong'
}

// ---------- toasts ----------
type Toast = { id: number; text: string; kind: 'ok' | 'bad' | 'info' }
const ToastCtx = createContext<(text: string, kind?: Toast['kind']) => void>(() => {})
export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<Toast[]>([])
  const push = useCallback((text: string, kind: Toast['kind'] = 'info') => {
    const id = Date.now() + Math.random()
    setItems((x) => [...x, { id, text, kind }])
    setTimeout(() => setItems((x) => x.filter((t) => t.id !== id)), kind === 'bad' ? 6000 : 3500)
  }, [])
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="toast-wrap" role="status" aria-live="polite">
        {items.map((t) => <div key={t.id} className={`toast ${t.kind}`}>{t.text}</div>)}
      </div>
    </ToastCtx.Provider>
  )
}
export const useToast = () => useContext(ToastCtx)

/** Wraps a mutation: busy flag, error toast, optional success toast. */
export function useAction() {
  const toast = useToast()
  const [busy, setBusy] = useState(false)
  const run = useCallback(async <T,>(fn: () => Promise<T>, ok?: string): Promise<T | undefined> => {
    setBusy(true)
    try {
      const r = await fn()
      if (ok) toast(ok, 'ok')
      return r
    } catch (e) {
      toast(errorText(e), 'bad')
      return undefined
    } finally {
      setBusy(false)
    }
  }, [toast])
  return { busy, run }
}

// ---------- live data ----------
export function useOnline() {
  const [online, setOnline] = useState(typeof navigator === 'undefined' ? true : navigator.onLine)
  useEffect(() => {
    const on = () => setOnline(true), off = () => setOnline(false)
    window.addEventListener('online', on); window.addEventListener('offline', off)
    return () => { window.removeEventListener('online', on); window.removeEventListener('offline', off) }
  }, [])
  return online
}

/**
 * Fetches authoritative data, re-fetches on realtime hints, on reconnect and on a polling interval
 * (realtime is a hint, not a guarantee — PRD Part II §04).
 */
export function useLive<T>(fetcher: () => Promise<T>, deps: unknown[] = [], pollMs = 15000) {
  const [data, setData] = useState<T | undefined>(undefined)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const fRef = useRef(fetcher)
  useEffect(() => { fRef.current = fetcher })
  const reload = useCallback(async () => {
    try {
      const d = await fRef.current()
      setData(d)
      setError(null)
    } catch (e) {
      setError(errorText(e))
    } finally {
      setLoading(false)
    }
  }, [])
  useEffect(() => {
    setLoading(true)
    reload()
    // Realtime events arrive in bursts (one order touches several rows): coalesce them into one fetch.
    let timer: ReturnType<typeof setTimeout> | null = null
    const soon = () => { if (timer) clearTimeout(timer); timer = setTimeout(() => { timer = null; if (!document.hidden) reload() }, 300) }
    const unsub = api.subscribe(soon)
    // Polling is only a safety net when realtime is live; it stops while the tab is hidden.
    const interval = api.mode === 'supabase' ? Math.max(pollMs * 2, 20000) : pollMs
    const t = setInterval(() => { if (!document.hidden && navigator.onLine !== false) reload() }, interval)
    const onVisible = () => { if (!document.hidden) reload() }
    window.addEventListener('online', onVisible)
    document.addEventListener('visibilitychange', onVisible)
    return () => { unsub(); clearInterval(t); if (timer) clearTimeout(timer); window.removeEventListener('online', onVisible); document.removeEventListener('visibilitychange', onVisible) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps)
  return { data, error, loading, reload, setData }
}

export function useNow(ms = 30000) {
  const [now, setNow] = useState(Date.now())
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), ms); return () => clearInterval(t) }, [ms])
  return now
}

// ---------- presentational ----------
/** Money in rupees. `compact` drops “.00” for whole rupees (menus); bills always show paise. */
export const Money = ({ p, className, compact }: { p: number; className?: string; compact?: boolean }) => <span className={`nowrap ${className ?? ''}`}>{compact && p % 100 === 0 ? formatINR(p).slice(0, -3) : formatINR(p)}</span>

export function Loading({ label = 'Loading…' }: { label?: string }) {
  return <div className="row muted" style={{ padding: '1.5rem' }} role="status"><span className="spinner" /> {label}</div>
}
export function ErrorBox({ text, onRetry }: { text: string; onRetry?: () => void }) {
  return (
    <div className="alert bad row between" role="alert">
      <span>{text}</span>
      {onRetry && <button className="btn-sm" onClick={onRetry}>Retry</button>}
    </div>
  )
}
export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return <div className="empty"><h3>{title}</h3>{children && <div className="small">{children}</div>}</div>
}
export function Denied({ text = 'Your role does not have access to this screen.' }: { text?: string }) {
  return <div className="page narrow"><div className="alert warn" role="alert"><b>Permission denied.</b> {text}</div></div>
}

/** Standard loading / error / empty wrapper for live data. */
export function LiveState<T>({ live, empty, isEmpty, children }: { live: { data: T | undefined; error: string | null; loading: boolean; reload: () => void }; empty?: ReactNode; isEmpty?: (d: T) => boolean; children: (d: T) => ReactNode }) {
  if (live.loading && live.data === undefined) return <div className="stack"><div className="skeleton" /><div className="skeleton" /></div>
  if (live.error && live.data === undefined) return <ErrorBox text={live.error} onRetry={live.reload} />
  if (live.data === undefined) return null
  if (isEmpty?.(live.data)) return <>{empty ?? <Empty title="Nothing here yet" />}</>
  return <>{live.error && <ErrorBox text={`Showing last known data — ${live.error}`} onRetry={live.reload} />}{children(live.data)}</>
}

export function Modal({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', k)
    return () => window.removeEventListener('keydown', k)
  }, [onClose])
  return (
    <div className="modal-back" onClick={onClose}>
      <div className="modal" role="dialog" aria-modal="true" aria-label={title} onClick={(e) => e.stopPropagation()} style={wide ? { maxWidth: 900 } : undefined}>
        <div className="row between" style={{ marginBottom: '0.6rem' }}>
          <h2 style={{ margin: 0 }}>{title}</h2>
          <button className="btn-ghost btn-sm" onClick={onClose} aria-label="Close">✕</button>
        </div>
        {children}
      </div>
    </div>
  )
}

export function QR({ value, size = 180, label }: { value: string; size?: number; label?: string }) {
  const [src, setSrc] = useState<string | null>(null)
  useEffect(() => {
    let alive = true
    QRCode.toDataURL(value, { width: size, margin: 1, errorCorrectionLevel: 'M' }).then((s) => { if (alive) setSrc(s) }).catch(() => setSrc(null))
    return () => { alive = false }
  }, [value, size])
  return src ? <img src={src} width={size} height={size} alt={label ?? 'QR code'} style={{ background: '#fff', borderRadius: 8 }} /> : <div style={{ width: size, height: size }} className="skeleton" />
}

const STATUS_TONE: Record<string, string> = {
  submitted: 'info', accepted: 'info', queued: 'info', preparing: 'warn', ready: 'ok', served: 'ok', collected: 'ok', closed: '', cancelled: 'bad',
  unpaid: 'warn', partially_paid: 'warn', settled: 'ok', finalized: 'gold', voided: 'bad', pending: 'warn', verified: 'ok', failed: 'bad',
  refunded: 'bad', partially_refunded: 'warn', issued: 'gold', reserved: 'warn', redeemed: 'ok', expired: '', revoked: 'bad',
  available: 'ok', occupied: 'info', billing: 'gold', cleaning: '', inactive: '', needs_review: 'bad', printed: 'ok',
}
export function Status({ s }: { s: string }) {
  const text = s.replace(/_/g, ' ')
  return <span className={`badge ${STATUS_TONE[s] ?? ''}`}>{text.charAt(0).toUpperCase() + text.slice(1)}</span>
}

export function VegDot({ veg }: { veg: boolean }) {
  return <span className={`veg-dot ${veg ? 'veg' : 'nonveg'}`} role="img" aria-label={veg ? 'Vegetarian' : 'Non-vegetarian'} />
}

export function Tabs<T extends string>({ value, onChange, items }: { value: T; onChange: (v: T) => void; items: { id: T; label: string }[] }) {
  return (
    <div className="tabs" role="tablist">
      {items.map((i) => (
        <button key={i.id} role="tab" aria-selected={value === i.id} className={value === i.id ? 'active' : ''} onClick={() => onChange(i.id)}>{i.label}</button>
      ))}
    </div>
  )
}

export function fmtTime(iso: string) {
  return new Date(iso).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata' })
}
export function fmtDateTime(iso: string) {
  return new Date(iso).toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata' })
}

/** Two-step confirm (works where browser dialogs are blocked, e.g. embedded previews and kiosks). */
export function ConfirmButton({ onConfirm, children, confirmText = 'Tap again to confirm', className = '', disabled }: { onConfirm: () => void; children: ReactNode; confirmText?: string; className?: string; disabled?: boolean }) {
  const [armed, setArmed] = useState(false)
  useEffect(() => { if (!armed) return; const t = setTimeout(() => setArmed(false), 4000); return () => clearTimeout(t) }, [armed])
  return (
    <button className={`${className} ${armed ? 'btn-danger' : ''}`} disabled={disabled} aria-live="polite"
      onClick={() => { if (armed) { setArmed(false); onConfirm() } else setArmed(true) }}>
      {armed ? confirmText : children}
    </button>
  )
}
