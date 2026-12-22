/**
 * SupabaseApi — production adapter. Every read and write goes through SECURITY DEFINER RPCs
 * (supabase/migrations/*) that authenticate the caller, check role + branch, validate state and
 * write an audit row. The browser holds only the publishable key; RLS denies direct table writes.
 */
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import type { Api } from './api'
import { DomainError, type ErrorCode } from '../domain/states'
import type { GuestQr, Invoice, PrintJob, RewardRule, StaffProfile } from './types'

const absUrl = (u: string) => (u.startsWith('#') ? location.href.split('#')[0] + u : u)

// The raw claim token is returned only once (at settlement or receipt reprint); the server stores only its hash.
// Keep it in memory for this tab so the cashier can print it.
const claimCache = new Map<string, string>()
function fixInvoice(inv: Invoice): Invoice {
  if (!inv) return inv
  if (inv.claimUrl) {
    const url = inv.claimUrl.startsWith('#') ? location.href.split('#')[0] + inv.claimUrl : inv.claimUrl
    claimCache.set(inv.id, url)
    return { ...inv, claimUrl: url }
  }
  const cached = claimCache.get(inv.id)
  if (cached && !inv.claimed && inv.settlement === 'settled') return { ...inv, claimUrl: cached }
  return inv
}

export function createSupabaseApi(url: string, key: string): Api {
  const sb: SupabaseClient = createClient(url, key, { auth: { persistSession: true, autoRefreshToken: true } })

  async function rpc<T>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
    const { data, error } = await sb.rpc(fn, args)
    if (error) {
      // Server raises: 'CODE: message' via RAISE EXCEPTION ... USING ERRCODE 'P0001'
      const m = /^([A-Z_]+):\s*(.*)$/s.exec(error.message)
      const code = (m?.[1] ?? 'RETRYABLE') as ErrorCode
      throw new DomainError(code, m?.[2] ?? error.message, code === 'RETRYABLE')
    }
    return data as T
  }

  async function fn<T>(name: string, body: Record<string, unknown>): Promise<T> {
    const { data, error } = await sb.functions.invoke(name, { body })
    if (error) throw new DomainError('RETRYABLE', error.message, true)
    return data as T
  }

  async function ensureCustomerSession() {
    const { data } = await sb.auth.getSession()
    if (data.session) return
    const { error } = await sb.auth.signInAnonymously()
    if (error) throw new DomainError('RETRYABLE', 'Could not start a secure session. Anonymous sign-in must be enabled in Supabase Auth.', true)
  }

  const api: Api = {
    mode: 'supabase',
    async currentStaff() {
      const { data } = await sb.auth.getSession()
      if (!data.session || data.session.user.is_anonymous) return null
      try { return await rpc<StaffProfile | null>('api_me') } catch { return null }
    },
    async signInStaff(email, password) {
      const { error } = await sb.auth.signInWithPassword({ email, password })
      if (error) throw new DomainError('UNAUTHORIZED', error.message)
      const me = await rpc<StaffProfile | null>('api_me')
      if (!me) { await sb.auth.signOut(); throw new DomainError('FORBIDDEN', 'This account is not an active staff member') }
      if (me.role === 'owner') {
        const { data: aal } = await sb.auth.mfa.getAuthenticatorAssuranceLevel()
        if (aal?.currentLevel !== 'aal2' && aal?.nextLevel === 'aal2') throw new DomainError('UNAUTHORIZED', 'MFA_REQUIRED')
      }
      return me
    },
    async signOut() { await sb.auth.signOut() },
    async mfaStatus() {
      const { data: f } = await sb.auth.mfa.listFactors()
      const { data: aal } = await sb.auth.mfa.getAuthenticatorAssuranceLevel()
      const verified = (f?.totp ?? []).find((x) => x.status === 'verified')
      return { enrolled: !!verified, level: aal?.currentLevel ?? 'aal1', factorId: verified?.id ?? null }
    },
    async mfaEnroll() {
      const { data, error } = await sb.auth.mfa.enroll({ factorType: 'totp' })
      if (error || !data) throw new DomainError('RETRYABLE', error?.message ?? 'MFA enrolment failed', true)
      return { factorId: data.id, qrSvg: data.totp.qr_code, secret: data.totp.secret }
    },
    async mfaVerify(factorId, code) {
      const { data: ch, error: e1 } = await sb.auth.mfa.challenge({ factorId })
      if (e1 || !ch) throw new DomainError('RETRYABLE', e1?.message ?? 'Challenge failed', true)
      const { error } = await sb.auth.mfa.verify({ factorId, challengeId: ch.id, code })
      if (error) throw new DomainError('UNAUTHORIZED', 'Invalid code')
    },

    getMenu: () => rpc('api_public_menu'),
    getTableByCode: (code) => rpc('api_table_by_code', { p_code: code }),
    getTokenBoard: () => rpc('api_token_board'),

    async submitPublicOrder(a) {
      await ensureCustomerSession()
      return rpc('api_submit_public_order', { p_source: a.source, p_table_code: a.tableCode ?? null, p_items: a.items, p_menu_version: a.menuVersion, p_customer_name: a.customerName, p_request_id: a.requestId })
    },
    getPublicOrder: (id) => rpc('api_public_order', { p_order_id: id }),
    async clubOffer() {
      // Reuse the public rules list; the current rule is the newest one already in effect.
      const rules = await rpc<RewardRule[]>('api_reward_rules')
      const nowIso = new Date().toISOString()
      const r = rules.filter((x) => !x.effectiveAt || x.effectiveAt <= nowIso).sort((a, b) => b.version - a.version)[0] ?? rules[0]
      return { visitsRequired: r.visitsRequired, rewardItemName: r.rewardItemName, memberDiscountBp: r.memberDiscountBp, minBillPaise: r.minBillPaise }
    },
    async previewClaim(token) {
      await ensureCustomerSession()
      return rpc('api_claim_preview', { p_token: token })
    },
    async claimPaidBill(a) {
      await ensureCustomerSession()
      return rpc('api_claim_paid_bill', { p_token: a.token, p_name: a.name, p_phone: a.phone, p_marketing: a.marketingConsent, p_request_id: a.requestId })
    },
    async openTableBill(invoiceId, key) {
      await ensureCustomerSession()
      return fixInvoice(await rpc<Invoice>('api_open_table_bill', { p_invoice_id: invoiceId, p_key: key }))
    },
    async billClaimLink(invoiceId) {
      const url = await rpc<string | null>('api_bill_claim_link', { p_invoice_id: invoiceId })
      return url ? absUrl(url) : null
    },
    async customerHome() {
      const { data } = await sb.auth.getSession()
      if (!data.session) return null
      return rpc('api_customer_home')
    },
    async recoverMember(code) { await ensureCustomerSession(); return rpc('api_recover_member', { p_code: code }) },
    markInboxRead: (id) => rpc('api_mark_inbox_read', { p_id: id }),
    setMarketingConsent: (v) => rpc('api_set_marketing_consent', { p_value: v }),
    async customerSignOut() { await sb.auth.signOut() },
    async deleteMyData(confirm) { await rpc('api_delete_my_data', { p_confirm: confirm }); await sb.auth.signOut() },

    getFloor: () => rpc('api_floor'),
    openTable: (tableId, requestId) => rpc('api_open_table', { p_table_id: tableId, p_request_id: requestId }),
    closeTableSession: (sessionId) => rpc('api_close_table_session', { p_session_id: sessionId }),
    markTableClean: (tableId) => rpc('api_mark_table_clean', { p_table_id: tableId }),
    submitStaffOrder: (a) => rpc('api_submit_staff_order', { p_session_id: a.sessionId ?? null, p_source: a.source, p_items: a.items, p_menu_version: a.menuVersion, p_customer_name: a.customerName ?? null, p_request_id: a.requestId }),
    listOrders: (f) => rpc('api_list_orders', { p_statuses: f?.statuses ?? null, p_sources: f?.sources ?? null, p_date: f?.date ?? null }),
    acceptOrder: (id, v) => rpc('api_accept_order', { p_order_id: id, p_expected_version: v }),
    setOrderStatus: (id, t, v, reason) => rpc('api_set_order_status', { p_order_id: id, p_target: t, p_expected_version: v, p_reason: reason ?? null }),
    tableBills: (sessionId) => rpc('api_table_bills', { p_session_id: sessionId }),
    async guestQr(invoiceId) {
      const r = await rpc<GuestQr>('api_guest_qr', { p_invoice_id: invoiceId })
      return { ...r, url: r.url ? absUrl(r.url) : null }
    },
    cancelOrderItem: (oid, iid, reason) => rpc('api_cancel_order_item', { p_order_id: oid, p_order_item_id: iid, p_reason: reason }),

    listKots: (active) => rpc('api_list_kots', { p_active: active }),
    transitionKot: (id, t, v) => rpc('api_transition_kot', { p_kot_id: id, p_target: t, p_expected_version: v }),

    finalizeInvoice: async (a) => fixInvoice(await rpc<Invoice>('api_finalize_invoice', { p_order_id: a.orderId, p_member_code: a.memberCode ?? null, p_voucher_id: a.voucherId ?? null, p_request_id: a.requestId })),
    listInvoices: async (f) => (await rpc<Invoice[]>('api_list_invoices', { p_settlement: f?.settlement ?? null, p_date: f?.date ?? null })).map(fixInvoice),
    getInvoice: async (id) => fixInvoice(await rpc<Invoice>('api_get_invoice', { p_invoice_id: id })),
    listPayments: (id) => rpc('api_list_payments', { p_invoice_id: id }),
    recordPayment: async (a) => fixInvoice(await rpc<Invoice>('api_record_payment', { p_invoice_id: a.invoiceId, p_method: a.method, p_amount_paise: a.amountPaise, p_reference: a.reference ?? null, p_request_id: a.requestId })),
    async createGatewayPayment(invoiceId, requestId) {
      await ensureCustomerSession()
      try {
        return await fn<{ paymentId: string; checkoutUrl: string | null; message: string }>('payment-create', { invoiceId, requestId })
      } catch {
        // Gateway not deployed/configured yet: record the intent so it can be reconciled, but never mark it paid.
        const intent = await rpc<{ paymentId: string }>('api_create_gateway_intent', { p_invoice_id: invoiceId, p_request_id: requestId })
        return { paymentId: intent.paymentId, checkoutUrl: null, message: 'Online payment is not configured yet. Please pay at the counter (cash or card).' }
      }
    },
    lookupMember: (code) => rpc('api_lookup_member', { p_member_code: code }),
    printJob: async (kind, refId) => {
      const r = await rpc<PrintJob & { invoice?: Invoice }>('api_print_job', { p_kind: kind, p_ref_id: refId })
      if (r.invoice) fixInvoice(r.invoice)
      return r
    },
    listPrintJobs: () => rpc('api_list_print_jobs'),
    resolvePrintJob: (id, printed) => rpc('api_resolve_print_job', { p_id: id, p_printed: printed }),
    currentCashSession: () => rpc('api_current_cash_session'),
    openCashSession: (p) => rpc('api_open_cash_session', { p_opening_paise: p }),
    closeCashSession: (p) => rpc('api_close_cash_session', { p_counted_paise: p }),
    approveRefund: (a) => rpc('api_approve_refund', { p_payment_id: a.paymentId, p_amount_paise: a.amountPaise, p_reason: a.reason, p_request_id: a.requestId }),

    getAdminMenu: () => rpc('api_admin_menu'),
    upsertMenuItem: (item) => rpc('api_upsert_menu_item', { p_item: item }),
    setAvailability: (id, v) => rpc('api_set_availability', { p_item_id: id, p_available: v }),
    upsertCategory: (name, id) => rpc('api_upsert_category', { p_name: name, p_id: id ?? null }),
    priceHistory: () => rpc('api_price_history'),
    listTables: () => rpc('api_list_tables'),
    createTable: (a) => rpc('api_create_table', { p_label: a.label, p_zone: a.zone, p_capacity: a.capacity }),
    updateTable: (id, patch) => rpc('api_update_table', { p_table_id: id, p_patch: patch }),
    listStaff: () => rpc('api_list_staff'),
    createStaff: (a) => fn('admin-create-staff', a),
    setStaffActive: (id, v) => rpc('api_set_staff_active', { p_staff_id: id, p_active: v }),
    setStaffRole: (id, role) => rpc('api_set_staff_role', { p_staff_id: id, p_role: role }),
    getRewardRules: () => rpc('api_reward_rules'),
    setRewardRule: (r) => rpc('api_set_reward_rule', { p_rule: r }),
    issueMonthlyRewards: (month) => rpc('api_issue_monthly_rewards', { p_month: month }),
    listMembers: (o) => rpc('api_list_members', { p_search: o?.search ?? null, p_limit: o?.limit ?? 50, p_offset: o?.offset ?? 0 }),
    staffEraseMember: (code, reason) => rpc('api_staff_erase_member', { p_member_code: code, p_reason: reason }),
    listAudit: () => rpc('api_list_audit'),
    getReport: (from, to) => rpc('api_report', { p_from: from, p_to: to }),
    scheduleCampaign: (a) => rpc('api_schedule_campaign', { p_title: a.title, p_body: a.body }),

    subscribe(cb) {
      // Realtime events are hints only; screens re-fetch authoritative state.
      const ch = sb.channel('ops')
        .on('postgres_changes', { event: '*', schema: 'public', table: 'orders' }, cb)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'kot_tickets' }, cb)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'invoices' }, cb)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'table_sessions' }, cb)
        .subscribe()
      const onAuth = sb.auth.onAuthStateChange(() => cb())
      return () => { sb.removeChannel(ch); onAuth.data.subscription.unsubscribe() }
    },
  }
  return api
}
