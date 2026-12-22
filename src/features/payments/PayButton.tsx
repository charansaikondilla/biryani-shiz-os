import { useEffect, useRef, useState, type ReactNode } from 'react'
import { api, demo, requestId } from '../../data'
import { Money, QR, errorText } from '../../components/ui'

/**
 * "Pay online" for one bill.
 *  - Demo mode: opens a realistic demo checkout (UPI / card / netbanking). No real money moves; on "Pay" it plays the
 *    provider round-trip and then simulates the provider's signed webhook, exactly where production would receive it.
 *  - Supabase mode: creates the payment on the server and sends the guest to the provider's secure page.
 * The bill is marked paid only by the server (webhook), never by this screen.
 */
export function PayButton({ invoiceId, amountPaise, label, onPaid, className = 'btn-gold btn-lg' }: { invoiceId: string; amountPaise: number; label?: ReactNode; onPaid?: () => void; className?: string }) {
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<string | null>(null)
  const [checkout, setCheckout] = useState<{ paymentId: string; checkoutUrl: string | null; message: string } | null>(null)

  async function start() {
    setBusy(true); setMsg(null)
    try {
      const r = await api.createGatewayPayment(invoiceId, requestId())
      setCheckout(r)
      if (demo) setOpen(true)
      else if (r.checkoutUrl) location.href = r.checkoutUrl
      else setMsg(r.message)
    } catch (e) { setMsg(errorText(e)) } finally { setBusy(false) }
  }

  return (
    <>
      <button className={className} disabled={busy || amountPaise <= 0} onClick={start}>{busy ? 'Opening secure payment…' : label ?? <>Pay <Money p={amountPaise} /> online</>}</button>
      {msg && <div className="alert info small">{msg}</div>}
      {open && checkout && demo && <DemoCheckout paymentId={checkout.paymentId} amountPaise={amountPaise} onClose={() => setOpen(false)} onPaid={() => { setOpen(false); onPaid?.() }} />}
    </>
  )
}

type Method = 'upi' | 'card' | 'bank'
type Stage = 'choose' | 'processing' | 'success' | 'failed'
const BANKS = ['Demo National Bank', 'Sample Co-operative Bank', 'Example Bank of India', 'Test Federal Bank']

function DemoCheckout({ paymentId, amountPaise, onClose, onPaid }: { paymentId: string; amountPaise: number; onClose: () => void; onPaid: () => void }) {
  const [method, setMethod] = useState<Method>('upi')
  const [stage, setStage] = useState<Stage>('choose')
  const [bank, setBank] = useState(BANKS[0])
  const [error, setError] = useState<string | null>(null)
  const ref = useRef(`pay_DEMO${paymentId.replace(/-/g, '').slice(0, 10).toUpperCase()}`)
  const timer = useRef<number | undefined>(undefined)
  useEffect(() => () => window.clearTimeout(timer.current), [])
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape' && stage !== 'processing') onClose() }
    window.addEventListener('keydown', k)
    return () => window.removeEventListener('keydown', k)
  }, [stage, onClose])

  function pay(success: boolean) {
    setStage('processing'); setError(null)
    timer.current = window.setTimeout(async () => {
      try {
        await demo!.demoVerifyGateway(paymentId, success)
        setStage(success ? 'success' : 'failed')
        if (success) timer.current = window.setTimeout(onPaid, 1600)
      } catch (e) { setError(errorText(e)); setStage('failed') }
    }, 1700)
  }

  return (
    <div className="modal-back gw-back" onClick={() => stage !== 'processing' && onClose()}>
      <div className="gw" role="dialog" aria-modal="true" aria-label="Demo payment gateway" onClick={(e) => e.stopPropagation()}>
        <div className="gw-head">
          <div className="row between nw">
            <div className="row nw" style={{ gap: '.6rem' }}>
              <span className="gw-logo" aria-hidden="true">BS</span>
              <div><b>Biryani Shiz</b><div className="tiny gw-dim">Bill payment</div></div>
            </div>
            {stage !== 'processing' && <button className="gw-x" onClick={onClose} aria-label="Close payment">✕</button>}
          </div>
          <div className="gw-amount"><Money p={amountPaise} /></div>
          <div className="gw-demo">Demo gateway · no real money moves</div>
        </div>

        {stage === 'choose' && (
          <div className="gw-body">
            <div className="gw-tabs" role="tablist" aria-label="Payment method">
              {([['upi', 'UPI'], ['card', 'Card'], ['bank', 'Netbanking']] as [Method, string][]).map(([id, l]) => (
                <button key={id} role="tab" aria-selected={method === id} className={method === id ? 'on' : ''} onClick={() => setMethod(id)}>{l}</button>
              ))}
            </div>

            {method === 'upi' && (
              <div className="gw-upi">
                <div className="gw-qr"><QR value={`DEMO ONLY - NOT A PAYMENT CODE - ${ref.current}`} size={168} label="Demo UPI QR code" /></div>
                <p className="small">Scan with any UPI app, or tap pay below.</p>
                <p className="tiny gw-dim">Demo QR — scanning it does nothing.</p>
                <div className="gw-field"><span className="tiny gw-dim">UPI ID</span><span className="mono">guest@demo-upi</span></div>
              </div>
            )}

            {method === 'card' && (
              <div className="gw-card-wrap">
                <div className="gw-cardart" aria-hidden="true">
                  <div className="row between"><span className="gw-chip" /><span className="tiny">TEST CARD</span></div>
                  <div className="mono gw-num">4111 1111 1111 1111</div>
                  <div className="row between tiny"><span>DEMO GUEST</span><span>12/30</span></div>
                </div>
                <div className="gw-field"><span className="tiny gw-dim">Card number</span><span className="mono">4111 1111 1111 1111</span></div>
                <div className="row nw" style={{ gap: '.6rem' }}>
                  <div className="gw-field grow"><span className="tiny gw-dim">Expiry</span><span className="mono">12/30</span></div>
                  <div className="gw-field grow"><span className="tiny gw-dim">CVV</span><span className="mono">•••</span></div>
                </div>
                <p className="tiny gw-dim">A fixed test card is used. Never type a real card number into a demo.</p>
              </div>
            )}

            {method === 'bank' && (
              <div className="gw-banks" role="radiogroup" aria-label="Bank">
                {BANKS.map((b) => (
                  <button key={b} role="radio" aria-checked={bank === b} className={bank === b ? 'on' : ''} onClick={() => setBank(b)}>
                    <span className="gw-bank-dot" aria-hidden="true">{b[0]}</span>{b}
                  </button>
                ))}
              </div>
            )}

            <button className="gw-pay" onClick={() => pay(true)}>Pay <Money p={amountPaise} /></button>
            <button className="gw-fail" onClick={() => pay(false)}>Simulate a failed payment</button>
            <p className="tiny gw-dim center">🔒 Secured by your payment provider in production</p>
          </div>
        )}

        {stage === 'processing' && (
          <div className="gw-body gw-state">
            <div className="gw-spin" aria-hidden="true" />
            <h3>Confirming with your {method === 'bank' ? 'bank' : method === 'card' ? 'card issuer' : 'UPI app'}…</h3>
            <p className="small gw-dim">Please don't close this screen.</p>
          </div>
        )}

        {stage === 'success' && (
          <div className="gw-body gw-state" role="status">
            <svg className="gw-tick" viewBox="0 0 52 52" aria-hidden="true"><circle cx="26" cy="26" r="24" /><path d="M15 27l7 7 15-16" /></svg>
            <h3>Payment successful</h3>
            <p className="small"><Money p={amountPaise} /> paid · ref <span className="mono">{ref.current}</span></p>
            <p className="tiny gw-dim">Taking you back…</p>
          </div>
        )}

        {stage === 'failed' && (
          <div className="gw-body gw-state" role="alert">
            <svg className="gw-cross" viewBox="0 0 52 52" aria-hidden="true"><circle cx="26" cy="26" r="24" /><path d="M18 18l16 16M34 18L18 34" /></svg>
            <h3>Payment failed</h3>
            <p className="small gw-dim">{error ?? 'No money was taken. You can try again or pay at the counter.'}</p>
            <button className="gw-pay" onClick={onClose}>Close and try again</button>
          </div>
        )}
      </div>
    </div>
  )
}
