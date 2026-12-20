import { allocate, applyBp, assertPaise } from './money'

export interface BillLineInput {
  orderItemId: string
  name: string
  qty: number
  unitPricePaise: number // confirmed price snapshot (incl. add-ons)
  taxRateBp: number // snapshot, e.g. 500 = 5%
}

export interface BillLine extends BillLineInput {
  grossPaise: number
  discountPaise: number
  taxablePaise: number
  taxPaise: number
  totalPaise: number
}

export interface BillOptions {
  /** Member discount in basis points (0 when not a member or not eligible). */
  memberDiscountBp: number
  /** Free-item voucher: reduces the matching line by one unit price. */
  voucherOrderItemId?: string | null
  /** Round final payable to the nearest rupee. Pending accountant approval. */
  roundToRupee: boolean
}

export interface Bill {
  lines: BillLine[]
  subtotalPaise: number
  voucherDiscountPaise: number
  memberDiscountPaise: number
  discountPaise: number
  taxPaise: number
  roundOffPaise: number
  totalPaise: number
}

/**
 * Discount order (documented, pending owner/accountant sign-off):
 *  1. Voucher removes one unit of the voucher item.
 *  2. Member % discount applies to the remaining subtotal.
 *  3. Discounts are allocated to lines proportionally, then tax is computed per line on the discounted base.
 *  4. Optional rounding to the nearest rupee is shown as a separate round-off line.
 */
export function calculateBill(input: BillLineInput[], opts: BillOptions): Bill {
  const lines = input.map((l) => {
    if (!Number.isInteger(l.qty) || l.qty <= 0) throw new Error('Quantity must be a positive integer')
    assertPaise(l.unitPricePaise, 'unit price')
    if (l.unitPricePaise < 0) throw new Error('Price cannot be negative')
    return { ...l, grossPaise: l.qty * l.unitPricePaise }
  })
  const subtotal = lines.reduce((a, l) => a + l.grossPaise, 0)

  let voucherDiscount = 0
  const voucherAlloc = lines.map(() => 0)
  if (opts.voucherOrderItemId) {
    const idx = lines.findIndex((l) => l.orderItemId === opts.voucherOrderItemId)
    if (idx < 0) throw new Error('Voucher item is not on this bill')
    voucherDiscount = lines[idx].unitPricePaise
    voucherAlloc[idx] = voucherDiscount
  }

  const afterVoucher = lines.map((l, i) => l.grossPaise - voucherAlloc[i])
  const memberDiscount = applyBp(afterVoucher.reduce((a, b) => a + b, 0), opts.memberDiscountBp)
  const memberAlloc = allocate(memberDiscount, afterVoucher)

  const billLines: BillLine[] = lines.map((l, i) => {
    const discountPaise = voucherAlloc[i] + memberAlloc[i]
    const taxablePaise = l.grossPaise - discountPaise
    const taxPaise = applyBp(taxablePaise, l.taxRateBp)
    return { ...l, discountPaise, taxablePaise, taxPaise, totalPaise: taxablePaise + taxPaise }
  })

  const raw = billLines.reduce((a, l) => a + l.totalPaise, 0)
  const rounded = opts.roundToRupee ? Math.round(raw / 100) * 100 : raw
  return {
    lines: billLines,
    subtotalPaise: subtotal,
    voucherDiscountPaise: voucherDiscount,
    memberDiscountPaise: memberDiscount,
    discountPaise: voucherDiscount + memberDiscount,
    taxPaise: billLines.reduce((a, l) => a + l.taxPaise, 0),
    roundOffPaise: rounded - raw,
    totalPaise: rounded,
  }
}

export type Settlement = 'unpaid' | 'partially_paid' | 'settled'

export function settlementOf(totalPaise: number, verifiedPaidPaise: number): Settlement {
  if (verifiedPaidPaise <= 0) return 'unpaid'
  return verifiedPaidPaise >= totalPaise ? 'settled' : 'partially_paid'
}

/** Rejects over-allocation: a payment may not exceed the outstanding balance. */
export function assertPaymentFits(totalPaise: number, alreadyPaid: number, amount: number): void {
  assertPaise(amount)
  if (amount <= 0) throw new Error('Payment amount must be positive')
  if (alreadyPaid + amount > totalPaise) throw new Error('Payment exceeds outstanding balance')
}
