// POST { name, email, role } — owner only. Invites the employee by email (they set their own password),
// then links the auth user to a staff row via svc_create_staff, which re-checks that the caller is the owner.
import { cors, json, serviceClient } from '../_shared/util.ts'

const ROLES = ['owner', 'manager', 'waiter', 'order_exec', 'cashier', 'kitchen']

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405)
  try {
    const jwt = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '')
    const svc = serviceClient()
    const { data: caller, error: e0 } = await svc.auth.getUser(jwt)
    if (e0 || !caller?.user) return json({ error: 'UNAUTHORIZED: sign in' }, 401)
    const { name, email, role } = await req.json()
    if (typeof name !== 'string' || !name.trim() || typeof email !== 'string' || !/^\S+@\S+\.\S+$/.test(email) || !ROLES.includes(role)) return json({ error: 'VALIDATION: name, email and role required' }, 400)
    const { data: owner } = await svc.from('staff').select('id').eq('auth_user_id', caller.user.id).eq('role', 'owner').eq('active', true).maybeSingle()
    if (!owner) return json({ error: 'FORBIDDEN: only the owner can add staff' }, 403)
    const { data: invited, error: e1 } = await svc.auth.admin.inviteUserByEmail(email.trim().toLowerCase(), { redirectTo: Deno.env.get('STAFF_INVITE_REDIRECT') ?? undefined })
    if (e1 || !invited?.user) return json({ error: `Invite failed: ${e1?.message}` }, 400)
    const { data: staff, error: e2 } = await svc.rpc('svc_create_staff', { p_actor_auth: caller.user.id, p_auth_user: invited.user.id, p_name: name, p_email: email, p_role: role })
    if (e2) return json({ error: e2.message }, 400)
    return json({ staff, tempPassword: null, message: `Invitation emailed to ${email}. They set their own password from the link.` })
  } catch (e) {
    return json({ error: (e as Error).message }, 500)
  }
})
