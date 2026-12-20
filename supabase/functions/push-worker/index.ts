// Scheduled worker (invoke every 5 min via Supabase Cron or an external scheduler with the service key).
// Leases due notification jobs (SKIP LOCKED in SQL), sends via FCM HTTP v1, records acceptance (not delivery),
// removes invalid tokens and retries transient errors with backoff. Lock-screen text never contains personal data.
import { json, serviceClient } from '../_shared/util.ts'

async function googleAccessToken(sa: { client_email: string; private_key: string }) {
  const now = Math.floor(Date.now() / 1000)
  const enc = (o: unknown) => btoa(JSON.stringify(o)).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_')
  const unsigned = `${enc({ alg: 'RS256', typ: 'JWT' })}.${enc({ iss: sa.client_email, scope: 'https://www.googleapis.com/auth/firebase.messaging', aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600 })}`
  const pem = sa.private_key.replace(/-----[^-]+-----/g, '').replace(/\s+/g, '')
  const key = await crypto.subtle.importKey('pkcs8', Uint8Array.from(atob(pem), (c) => c.charCodeAt(0)), { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign'])
  const sig = new Uint8Array(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(unsigned)))
  const jwt = `${unsigned}.${btoa(String.fromCharCode(...sig)).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_')}`
  const r = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: `grant_type=urn:ietf:params:oauth:grant-type:jwt-bearer&assertion=${jwt}` })
  const t = await r.json()
  if (!t.access_token) throw new Error('FCM auth failed')
  return t.access_token as string
}

Deno.serve(async (req) => {
  const expected = Deno.env.get('WORKER_SECRET')
  if (!expected || req.headers.get('x-worker-secret') !== expected) return json({ error: 'unauthorized' }, 401)
  const svc = serviceClient()
  const { data: jobs, error } = await svc.rpc('svc_lease_notification_jobs', { p_batch: 100 })
  if (error) return json({ error: error.message }, 500)
  const saRaw = Deno.env.get('FCM_SERVICE_ACCOUNT_JSON')
  const projectId = Deno.env.get('FCM_PROJECT_ID')
  let token: string | null = null
  if (saRaw && projectId && jobs.length) token = await googleAccessToken(JSON.parse(saRaw))
  let sent = 0
  for (const j of jobs as { id: string; title: string; body: string; kind: string; tokens: string[]; collapseKey: string }[]) {
    if (!token) { await svc.rpc('svc_complete_notification_job', { p_id: j.id, p_accepted: 0, p_error: 'FCM not configured', p_invalid_tokens: [] }); continue }
    let accepted = 0; const invalid: string[] = []; let transient: string | null = null
    for (const t of j.tokens) {
      const r = await fetch(`https://fcm.googleapis.com/v1/projects/${projectId}/messages:send`, {
        method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: { token: t, notification: { title: j.title, body: j.body }, data: { url: './#/membership', collapse_key: j.collapseKey, event_id: j.id }, webpush: { headers: { Urgency: 'normal', Topic: j.collapseKey.slice(0, 32) } } } }),
      })
      if (r.ok) accepted++
      else if (r.status === 404 || r.status === 400) invalid.push(t)
      else transient = `FCM ${r.status}`
    }
    await svc.rpc('svc_complete_notification_job', { p_id: j.id, p_accepted: accepted, p_error: accepted === 0 && transient ? transient : null, p_invalid_tokens: invalid })
    sent += accepted
  }
  return json({ leased: jobs.length, accepted: sent })
})
