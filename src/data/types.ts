import type { InvoiceStatus, KotStatus, OrderStatus, PaymentStatus, VoucherStatus } from '../domain/states'
import type { RewardRule } from '../domain/loyalty'
import type { Settlement } from '../domain/billing'
import type { NotificationKind } from '../domain/notifications'

export type Role = 'owner' | 'manager' | 'waiter' | 'order_exec' | 'cashier' | 'kitchen'
export type DeviceKind = 'kiosk' | 'tv'
export type Station = 'biryani' | 'grill' | 'beverages' | 'desserts'
export type OrderSource = 'dine_in' | 'takeaway' | 'kiosk' | 'pickup'

export interface StaffProfile {
  id: string
  name: string
  role: Role
  branchId: string
  active: boolean
  email?: string
}

export interface Category { id: string; name: string; sort: number }

export interface PublicMenuItem {
  id: string
  categoryId: string
  name: string
  description: string
  pricePaise: number
  taxRateBp: number
  veg: boolean
  spicy: boolean
  allergens: string[]
  available: boolean
  station: Station
  emoji: string
}
export interface AdminMenuItem extends PublicMenuItem { costPaise: number; published: boolean }

export interface Menu { version: number; categories: Category[]; items: PublicMenuItem[] }

export interface PriceVersion { itemId: string; itemName: string; oldPaise: number | null; newPaise: number; at: string; by: string }

export interface Table { id: string; label: string; zone: string; capacity: number; active: boolean; assignedWaiterId: string | null; code?: string }

export interface TableSession { id: string; tableId: string; status: 'open' | 'closed'; openedAt: string; openedBy: string }

export type TableState = 'available' | 'occupied' | 'preparing' | 'ready' | 'billing' | 'cleaning' | 'inactive'

export interface FloorTable extends Table { session: TableSession | null; state: TableState; openOrderCount: number; pendingTotalPaise: number }

export interface OrderItem {
  id: string
  itemId: string
  name: string
  qty: number
  unitPricePaise: number
  taxRateBp: number
  station: Station
  note: string
  cancelled: boolean
}

export interface Order {
  id: string
  token: number
  businessDate: string
  source: OrderSource
  status: OrderStatus
  version: number
  sessionId: string | null
  tableId: string | null
  tableLabel: string | null
  customerName: string | null
  createdBy: string | null
  createdAt: string
  items: OrderItem[]
  invoiceId: string | null
  prepaid: boolean
}

export interface KotItem { name: string; qty: number; note: string; cancelled: boolean }
export interface Kot {
  id: string
  orderId: string
  token: number
  tableLabel: string | null
  source: OrderSource
  revision: number
  station: Station
  status: KotStatus
  version: number
  items: KotItem[]
  createdAt: string
}

export interface InvoiceLine { orderItemId: string; name: string; qty: number; unitPricePaise: number; discountPaise: number; taxPaise: number; totalPaise: number }

export interface Invoice {
  id: string
  orderId: string
  number: string | null
  status: InvoiceStatus
  settlement: Settlement
  lines: InvoiceLine[]
  subtotalPaise: number
  discountPaise: number
  taxPaise: number
  roundOffPaise: number
  totalPaise: number
  paidPaise: number
  refundedPaise: number
  memberId: string | null
  memberName: string | null
  voucherId: string | null
  token: number
  tableLabel: string | null
  createdAt: string
  finalizedAt: string | null
  settledAt: string | null
  claimUrl: string | null // only present right after settlement for the cashier to print
  claimed: boolean
}

export type PaymentMethod = 'cash' | 'card_terminal' | 'upi_gateway'
export interface Payment {
  id: string
  invoiceId: string
  method: PaymentMethod
  amountPaise: number
  refundedPaise: number
  status: PaymentStatus
  externalRef: string | null
  createdAt: string
  createdBy: string | null
}

export interface Member {
  id: string
  name: string
  phoneMasked: string
  memberCode: string
  createdAt: string
  marketingConsent: boolean
  stampsThisMonth: number
  visitsRequired: number
  lifetimeStamps: number
}

export interface Voucher { id: string; memberId: string; month: string; status: VoucherStatus; itemName: string; expiresAt: string; ruleVersion: number }

export interface InboxMessage { id: string; kind: NotificationKind; title: string; body: string; at: string; read: boolean }

export interface CustomerHome { member: Member; vouchers: Voucher[]; inbox: InboxMessage[]; recentBills: { invoiceNumber: string; totalPaise: number; at: string; stamped: boolean }[] }

export interface CashSession { id: string; openedBy: string; openedAt: string; openingPaise: number; cashSalesPaise: number; refundsPaise: number; payoutsPaise: number; closedAt: string | null; countedPaise: number | null; variancePaise: number | null }

export interface AuditEntry { id: string; at: string; actor: string; action: string; detail: string }

export interface PrintJob { id: string; kind: 'kot' | 'invoice' | 'receipt' | 'token'; refId: string; status: 'queued' | 'printed' | 'failed' | 'needs_review'; copies: number; at: string }

export interface Report {
  from: string
  to: string
  grossSalesPaise: number
  discountsPaise: number
  taxPaise: number
  netSalesPaise: number
  refundsPaise: number
  orders: number
  paymentMix: Record<string, number>
  topItems: { name: string; qty: number; revenuePaise: number; costPaise: number }[]
  foodCostPaise: number
  members: number
  repeatMembers: number
  vouchersOutstanding: number
  vouchersRedeemed: number
  daily: { date: string; salesPaise: number; orders: number }[]
}

export interface ClaimResult { member: Member; recoveryCode: string | null; alreadyMember: boolean; stampAwarded: boolean; stampReason: string | null }

export interface NewOrderLine { itemId: string; qty: number; note?: string }

export type { RewardRule }

/** A bill for an open table, as the waiter sees it (no payment details). */
export interface TableBill { invoiceId: string; number: string | null; token: number; totalPaise: number; paidPaise: number; settlement: Settlement; claimed: boolean; memberName: string | null; claimExpiresAt: string | null }
/** What the waiter's "show to guest" QR should be right now. */
export interface GuestQr { kind: 'pay' | 'club' | 'done'; url: string | null; invoice: TableBill }
/** What a guest sees on the club page before joining: the paid bill (no personal data) and the current offer. */
export interface ClaimPreview {
  status: 'ready' | 'unpaid' | 'claimed' | 'expired'
  number: string | null; token: number; tableLabel: string | null; settledAt: string | null
  lines: { name: string; qty: number; amountPaise: number }[]
  subtotalPaise: number; discountPaise: number; taxPaise: number; roundOffPaise: number; totalPaise: number
  eligibleForStamp: boolean
  offer: { visitsRequired: number; rewardItemName: string; memberDiscountBp: number; minBillPaise: number }
}
export interface ClubOffer { visitsRequired: number; rewardItemName: string; memberDiscountBp: number; minBillPaise: number }
