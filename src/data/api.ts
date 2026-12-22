import type {
  AdminMenuItem, AuditEntry, CashSession, ClaimPreview, ClaimResult, ClubOffer, CustomerHome, FloorTable, Invoice, Kot, Menu, NewOrderLine,
  GuestQr, Order, OrderSource, TableBill, Payment, PaymentMethod, PriceVersion, PrintJob, Report, RewardRule, Role, StaffProfile, Table, Member,
} from './types'
import type { KotStatus, OrderStatus } from '../domain/states'

/**
 * Single contract implemented by:
 *  - SupabaseApi: calls Postgres RPCs (authoritative, RLS-protected) — production.
 *  - DemoApi: browser-local fixture engine for demos/dev only (clearly labelled in the UI).
 * Every mutation takes a requestId for idempotency.
 */
export interface Api {
  mode: 'supabase' | 'demo'

  // identity
  currentStaff(): Promise<StaffProfile | null>
  signInStaff(email: string, password: string): Promise<StaffProfile>
  demoSignIn?(staffId: string): Promise<StaffProfile>
  demoStaff?(): Promise<StaffProfile[]>
  signOut(): Promise<void>
  /** Owner TOTP MFA (Supabase mode). */
  mfaStatus?(): Promise<{ enrolled: boolean; level: string; factorId: string | null }>
  mfaEnroll?(): Promise<{ factorId: string; qrSvg: string; secret: string }>
  mfaVerify?(factorId: string, code: string): Promise<void>

  // public
  getMenu(): Promise<Menu>
  getTableByCode(code: string): Promise<{ id: string; label: string; active: boolean; hasOpenSession: boolean } | null>
  getTokenBoard(): Promise<{ preparing: number[]; ready: number[] }>

  // customer
  submitPublicOrder(args: { source: OrderSource; tableCode?: string; items: NewOrderLine[]; menuVersion: number; customerName: string; requestId: string }): Promise<Order>
  getPublicOrder(orderId: string): Promise<Order | null>
  /** The bill behind a club QR, so the guest can see it before joining. */
  previewClaim(token: string): Promise<ClaimPreview>
  /** The current club offer (public). */
  clubOffer(): Promise<ClubOffer>
  claimPaidBill(args: { token: string; name: string; phone: string; marketingConsent: boolean; requestId: string }): Promise<ClaimResult>
  /** Guest opens the bill the waiter showed (key from the QR). Returns the bill and lets this phone pay it. */
  openTableBill(invoiceId: string, key: string): Promise<Invoice>
  /** After paying on this phone: a fresh single-use "join the club" link for the bill, or null if already claimed. */
  billClaimLink(invoiceId: string): Promise<string | null>
  customerHome(): Promise<CustomerHome | null>
  recoverMember(code: string): Promise<CustomerHome>
  markInboxRead(id: string): Promise<void>
  setMarketingConsent(v: boolean): Promise<void>
  customerSignOut(): Promise<void>
  deleteMyData(confirm: string): Promise<void>

  // floor / orders
  getFloor(): Promise<FloorTable[]>
  openTable(tableId: string, requestId: string): Promise<FloorTable>
  closeTableSession(sessionId: string): Promise<void>
  markTableClean(tableId: string): Promise<void>
  submitStaffOrder(args: { sessionId?: string; source: OrderSource; items: NewOrderLine[]; menuVersion: number; customerName?: string; requestId: string }): Promise<Order>
  listOrders(filter?: { statuses?: OrderStatus[]; sources?: OrderSource[]; date?: string }): Promise<Order[]>
  acceptOrder(orderId: string, expectedVersion: number): Promise<Order>
  setOrderStatus(orderId: string, target: OrderStatus, expectedVersion: number, reason?: string): Promise<Order>
  /** Waiter: bills for a table session, and the QR to show the guest (pay link while unpaid, club link once paid). */
  tableBills(sessionId: string): Promise<TableBill[]>
  guestQr(invoiceId: string): Promise<GuestQr>
  cancelOrderItem(orderId: string, orderItemId: string, reason: string): Promise<Order>

  // kitchen
  listKots(active: boolean): Promise<Kot[]>
  transitionKot(kotId: string, target: KotStatus, expectedVersion: number): Promise<Kot>

  // billing
  finalizeInvoice(args: { orderId: string; memberCode?: string; voucherId?: string; requestId: string }): Promise<Invoice>
  listInvoices(filter?: { settlement?: ('unpaid' | 'partially_paid' | 'settled')[]; date?: string }): Promise<Invoice[]>
  getInvoice(id: string): Promise<Invoice>
  listPayments(invoiceId: string): Promise<Payment[]>
  recordPayment(args: { invoiceId: string; method: PaymentMethod; amountPaise: number; reference?: string; requestId: string }): Promise<Invoice>
  createGatewayPayment(invoiceId: string, requestId: string): Promise<{ paymentId: string; checkoutUrl: string | null; message: string }>
  lookupMember(memberCode: string): Promise<{ member: Member; vouchers: { id: string; itemName: string; expiresAt: string }[] } | null>
  printJob(kind: PrintJob['kind'], refId: string): Promise<PrintJob>
  listPrintJobs(): Promise<PrintJob[]>
  resolvePrintJob(id: string, printed: boolean): Promise<PrintJob>
  currentCashSession(): Promise<CashSession | null>
  openCashSession(openingPaise: number): Promise<CashSession>
  closeCashSession(countedPaise: number): Promise<CashSession>
  approveRefund(args: { paymentId: string; amountPaise: number; reason: string; requestId: string }): Promise<Payment>

  // owner / admin
  getAdminMenu(): Promise<{ categories: Menu['categories']; items: AdminMenuItem[] }>
  upsertMenuItem(item: Partial<AdminMenuItem> & { name: string; categoryId: string; pricePaise: number; costPaise: number }): Promise<AdminMenuItem>
  setAvailability(itemId: string, available: boolean): Promise<void>
  upsertCategory(name: string, id?: string): Promise<void>
  priceHistory(): Promise<PriceVersion[]>
  listTables(): Promise<Table[]>
  createTable(args: { label: string; zone: string; capacity: number }): Promise<Table>
  updateTable(id: string, patch: Partial<Pick<Table, 'label' | 'zone' | 'capacity' | 'active' | 'assignedWaiterId'>>): Promise<Table>
  listStaff(): Promise<StaffProfile[]>
  createStaff(args: { name: string; email: string; role: Role }): Promise<{ staff: StaffProfile; tempPassword: string | null; message: string }>
  setStaffActive(id: string, active: boolean): Promise<void>
  setStaffRole(id: string, role: Role): Promise<void>
  getRewardRules(): Promise<RewardRule[]>
  setRewardRule(rule: Omit<RewardRule, 'version'>): Promise<RewardRule>
  issueMonthlyRewards(month: string): Promise<{ issued: number }>
  listMembers(opts?: { search?: string; limit?: number; offset?: number }): Promise<Member[]>
  staffEraseMember(memberCode: string, reason: string): Promise<void>
  listAudit(): Promise<AuditEntry[]>
  getReport(from: string, to: string): Promise<Report>
  scheduleCampaign(args: { title: string; body: string }): Promise<{ queued: number; skipped: number }>

  // realtime hint: callback fires when operational data may have changed
  subscribe(cb: () => void): () => void
}

export function requestId(): string {
  return crypto.randomUUID()
}
