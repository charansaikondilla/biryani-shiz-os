// Provider webhook. Verifies the HMAC signature over the RAW body before trusting anything, then hands a
// normalised event to svc_gateway_event (idempotent, amount + currency checked, never regresses verified state).
// Razorpay: header X-Razorpay-Signature = hex HMAC-SHA256(raw body, RAZORPAY_WEBHOOK_SECRET). UNVERIFIED in sandbox.
import { json, hmacSha256Hex, safeEqual, serviceClient, sha256Hex } from '../_shared/util.ts'

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405)
  const len = Number(req.headers.get('content-length') ?? '0')
  if (len > 65536) return json({ error: 'payload too large' }, 413)
  const raw = await req.text()
  if (raw.length > 65536) return json({ error: 'payload too large' }, 413)
  const secret = Deno.env.get('RAZORPAY_WEBHOOK_SECRET')
  if (!secret) return json({ error: 'webhook not configured' }, 503)
  const sig = req.headers.get('x-razorpay-signature') ?? ''
  if (!safeEqual(await hmacSha256Hex(secret, raw), sig)) return json({ error: 'invalid signature' }, 401)

  let evt: any
  try { evt = JSON.parse(raw) } catch { return json({ error: 'bad json' }, 400) }
  const eventId = req.headers.get('x-razorpay-event-id') ?? (await sha256Hex(raw))
  const link = evt?.payload?.payment_link?.entity
  const pay = evt?.payload?.payment?.entity
  let success: boolean | null = null
  if (evt.event === 'payment_link.paid') success = true
  else if (evt.event === 'payment_link.cancelled' || evt.event === 'payment_link.expired') success = false
  if (success === null || !link?.id) return json({ ok: true, ignored: evt.event })

  const { data, error } = await serviceClient().rpc('svc_gateway_event', {
    p_provider: 'razorpay', p_event_id: eventId, p_external_ref: link.id,
    p_amount_paise: Number(pay?.amount ?? link.amount_paid ?? 0), p_currency: String(pay?.currency ?? link.currency ?? ''),
    p_success: success, p_payload_hash: await sha256Hex(raw),
  })
  if (error) return json({ error: error.message }, 500) // provider will retry
  return json({ ok: true, outcome: data })
})
