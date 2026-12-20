// POST { invoiceId, requestId } → creates a pending payment for the invoice balance and a provider checkout link.
// Provider: Razorpay Payment Links (PAYMENT_PROVIDER=razorpay). UNVERIFIED until tested in the owner's sandbox.
// If no provider is configured the function returns a clear "not configured" message and never marks anything paid.
import { cors, json, serviceClient, userClient } from '../_shared/util.ts'

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405)
  try {
    const { invoiceId, requestId } = await req.json()
    if (typeof invoiceId !== 'string' || typeof requestId !== 'string') return json({ error: 'invalid body' }, 400)

    // Authorisation + amount are decided by the database, as the caller.
    const { data: intent, error } = await userClient(req).rpc('api_create_gateway_intent', { p_invoice_id: invoiceId, p_request_id: requestId })
    if (error) return json({ error: error.message }, 400)

    const provider = Deno.env.get('PAYMENT_PROVIDER')
    if (provider !== 'razorpay') {
      return json({ paymentId: intent.paymentId, checkoutUrl: null, message: 'Online payment is not configured yet. Please pay at the counter (cash or card).' })
    }
    const keyId = Deno.env.get('RAZORPAY_KEY_ID')!, keySecret = Deno.env.get('RAZORPAY_KEY_SECRET')!
    const res = await fetch('https://api.razorpay.com/v1/payment_links', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Basic ' + btoa(`${keyId}:${keySecret}`) },
      body: JSON.stringify({
        amount: intent.amountPaise, currency: 'INR', accept_partial: false, reference_id: intent.paymentId,
        description: `Biryani Shiz bill ${intent.invoiceNumber}`, callback_url: Deno.env.get('PAYMENT_RETURN_URL') ?? undefined, callback_method: 'get',
      }),
    })
    const link = await res.json()
    if (!res.ok || !link.id || !link.short_url) return json({ error: 'Payment provider error', detail: link?.error?.description ?? res.status }, 502)
    const { error: e2 } = await serviceClient().rpc('svc_attach_provider_ref', { p_payment_id: intent.paymentId, p_provider: 'razorpay', p_external_ref: link.id })
    if (e2) return json({ error: e2.message }, 500)
    return json({ paymentId: intent.paymentId, checkoutUrl: link.short_url, message: 'Complete the payment on the secure page. This screen updates automatically once the provider confirms.' })
  } catch (e) {
    return json({ error: (e as Error).message }, 500)
  }
})
