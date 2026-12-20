// Independent state machines (PRD Part IV: API and state contracts).

export type OrderStatus = 'draft' | 'submitted' | 'accepted' | 'preparing' | 'ready' | 'served' | 'collected' | 'closed' | 'cancelled'
export type KotStatus = 'queued' | 'accepted' | 'preparing' | 'ready' | 'cancelled'
export type InvoiceStatus = 'draft' | 'finalized' | 'voided'
export type PaymentStatus = 'pending' | 'verified' | 'failed' | 'partially_refunded' | 'refunded'
export type VoucherStatus = 'issued' | 'reserved' | 'redeemed' | 'expired' | 'revoked'
export type JobStatus = 'queued' | 'leased' | 'succeeded' | 'retry_wait' | 'dead_letter'

const ORDER: Record<OrderStatus, OrderStatus[]> = {
  draft: ['submitted', 'cancelled'],
  submitted: ['accepted', 'cancelled'],
  accepted: ['preparing', 'ready', 'cancelled'],
  preparing: ['ready', 'cancelled'],
  ready: ['served', 'collected', 'preparing'],
  served: ['closed', 'preparing'],
  collected: ['closed'],
  closed: [],
  cancelled: [],
}

const KOT: Record<KotStatus, KotStatus[]> = {
  queued: ['accepted', 'preparing', 'cancelled'],
  accepted: ['preparing', 'cancelled'],
  preparing: ['ready', 'cancelled'],
  ready: [],
  cancelled: [],
}

const INVOICE: Record<InvoiceStatus, InvoiceStatus[]> = {
  draft: ['finalized'],
  finalized: ['voided'],
  voided: [],
}

const PAYMENT: Record<PaymentStatus, PaymentStatus[]> = {
  pending: ['verified', 'failed'],
  verified: ['partially_refunded', 'refunded'],
  partially_refunded: ['partially_refunded', 'refunded'],
  failed: [],
  refunded: [],
}

const VOUCHER: Record<VoucherStatus, VoucherStatus[]> = {
  issued: ['reserved', 'redeemed', 'expired', 'revoked'],
  reserved: ['redeemed', 'issued', 'expired', 'revoked'],
  redeemed: [],
  expired: [],
  revoked: [],
}

function can<T extends string>(map: Record<T, T[]>, from: T, to: T) {
  return map[from]?.includes(to) ?? false
}

export const canOrder = (f: OrderStatus, t: OrderStatus) => can(ORDER, f, t)
export const canKot = (f: KotStatus, t: KotStatus) => can(KOT, f, t)
export const canInvoice = (f: InvoiceStatus, t: InvoiceStatus) => can(INVOICE, f, t)
export const canPayment = (f: PaymentStatus, t: PaymentStatus) => can(PAYMENT, f, t)
export const canVoucher = (f: VoucherStatus, t: VoucherStatus) => can(VOUCHER, f, t)

export class DomainError extends Error {
  code: ErrorCode
  retryable: boolean
  constructor(code: ErrorCode, message: string, retryable = false) {
    super(message)
    this.code = code
    this.retryable = retryable
  }
}

export type ErrorCode =
  | 'UNAUTHORIZED'
  | 'FORBIDDEN'
  | 'INVALID_STATE'
  | 'PRICE_CHANGED'
  | 'CONFLICT'
  | 'PAYMENT_PENDING'
  | 'TOKEN_EXPIRED'
  | 'ALREADY_CLAIMED'
  | 'RETRYABLE'
  | 'NOT_FOUND'
  | 'VALIDATION'

export function assertTransition<T extends string>(ok: boolean, entity: string, from: T, to: T): void {
  if (!ok) throw new DomainError('INVALID_STATE', `${entity} cannot move from ${from} to ${to}`)
}
