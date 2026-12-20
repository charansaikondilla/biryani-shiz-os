import { describe, expect, it } from 'vitest'
import { allocate, applyBp, formatINR, rupeesToPaise } from '../src/domain/money'
import { calculateBill, assertPaymentFits, settlementOf } from '../src/domain/billing'
import { canOrder, canKot, canVoucher, canInvoice } from '../src/domain/states'
import { DEFAULT_RULE, decideStamp, monthlyRewardEligible, normalisePhone, ruleAt, type StampRecord } from '../src/domain/loyalty'
import { istDate, istMonth, previousMonth } from '../src/domain/time'
import { checkSend, backoffMs } from '../src/domain/notifications'

describe('money', () => {
  it('formats and parses without float error', () => {
    expect(formatINR(72700)).toBe('₹727.00')
    expect(formatINR(123456789)).toBe('₹12,34,567.89')
    expect(rupeesToPaise('249')).toBe(24900)
    expect(rupeesToPaise('0.1')).toBe(10)
    expect(() => rupeesToPaise('1.234')).toThrow()
  })
  it('rounds basis points half up', () => {
    expect(applyBp(72700, 500)).toBe(3635)
    expect(applyBp(10, 500)).toBe(1) // 0.5 -> 1
    expect(applyBp(9, 500)).toBe(0) // 0.45 -> 0
  })
  it('allocates exactly', () => {
    const parts = allocate(100, [1, 1, 1])
    expect(parts.reduce((a, b) => a + b)).toBe(100)
    expect(parts).toEqual([34, 33, 33])
  })
})

describe('billing', () => {
  const lines = [
    { orderItemId: 'a', name: 'Chicken Dum Biryani', qty: 2, unitPricePaise: 24900, taxRateBp: 0 },
    { orderItemId: 'b', name: 'Veg Biryani', qty: 1, unitPricePaise: 22900, taxRateBp: 0 },
  ]
  it('matches PRD example: 2x24900 + 22900 = 72700 paise', () => {
    const b = calculateBill(lines, { memberDiscountBp: 0, roundToRupee: false })
    expect(b.subtotalPaise).toBe(72700)
    expect(b.totalPaise).toBe(72700)
  })
  it('applies member discount then per-line tax; lines sum to total', () => {
    const taxed = lines.map((l) => ({ ...l, taxRateBp: 500 }))
    const b = calculateBill(taxed, { memberDiscountBp: 500, roundToRupee: false })
    expect(b.memberDiscountPaise).toBe(3635)
    expect(b.lines.reduce((a, l) => a + l.discountPaise, 0)).toBe(3635)
    expect(b.lines.reduce((a, l) => a + l.totalPaise, 0)).toBe(b.totalPaise)
    expect(b.totalPaise).toBe(72700 - 3635 + b.taxPaise)
  })
  it('voucher removes exactly one unit of the voucher item', () => {
    const b = calculateBill(lines, { memberDiscountBp: 0, voucherOrderItemId: 'a', roundToRupee: false })
    expect(b.voucherDiscountPaise).toBe(24900)
    expect(b.totalPaise).toBe(47800)
  })
  it('rounds to rupee with explicit round-off', () => {
    const b = calculateBill([{ orderItemId: 'x', name: 'x', qty: 1, unitPricePaise: 10050, taxRateBp: 0 }], { memberDiscountBp: 0, roundToRupee: true })
    expect(b.totalPaise).toBe(10100)
    expect(b.roundOffPaise).toBe(50)
  })
  it('rejects bad input and over-allocation', () => {
    expect(() => calculateBill([{ ...lines[0], qty: 0 }], { memberDiscountBp: 0, roundToRupee: false })).toThrow()
    expect(() => assertPaymentFits(1000, 600, 500)).toThrow()
    expect(() => assertPaymentFits(1000, 600, 400)).not.toThrow()
    expect(settlementOf(1000, 0)).toBe('unpaid')
    expect(settlementOf(1000, 400)).toBe('partially_paid')
    expect(settlementOf(1000, 1000)).toBe('settled')
  })
})

describe('state machines', () => {
  it('enforces allowed transitions', () => {
    expect(canOrder('submitted', 'accepted')).toBe(true)
    expect(canOrder('closed', 'accepted')).toBe(false)
    expect(canKot('ready', 'preparing')).toBe(false)
    expect(canInvoice('finalized', 'draft')).toBe(false)
    expect(canVoucher('redeemed', 'issued')).toBe(false)
  })
})

describe('time (IST)', () => {
  it('derives business date across the UTC/IST boundary', () => {
    expect(istDate('2026-01-31T18:29:59Z')).toBe('2026-01-31')
    expect(istDate('2026-01-31T18:30:00Z')).toBe('2026-02-01')
    expect(istMonth('2026-01-31T18:30:00Z')).toBe('2026-02')
    expect(previousMonth('2026-01')).toBe('2025-12')
  })
})

describe('loyalty', () => {
  const rule = DEFAULT_RULE
  const base = { memberId: 'm1', invoiceTotalPaise: 40000, settled: true, rule }
  it('awards once per bill, blocks below-minimum and same-day', () => {
    const existing: StampRecord[] = []
    const d1 = decideStamp({ ...base, invoiceId: 'i1', paidAt: '2026-03-01T08:00:00Z', existing })
    expect(d1.award).toBe(true)
    existing.push({ invoiceId: 'i1', memberId: 'm1', paidDate: '2026-03-01', ruleVersion: 1, reversed: false })
    expect(decideStamp({ ...base, invoiceId: 'i1', paidAt: '2026-03-01T08:00:00Z', existing })).toEqual({ award: false, reason: 'ALREADY_STAMPED' })
    expect(decideStamp({ ...base, invoiceId: 'i2', paidAt: '2026-03-01T10:00:00Z', existing })).toEqual({ award: false, reason: 'SAME_DAY_LIMIT' })
    expect(decideStamp({ ...base, invoiceId: 'i3', invoiceTotalPaise: 29999, paidAt: '2026-03-02T10:00:00Z', existing })).toEqual({ award: false, reason: 'BELOW_MINIMUM' })
    expect(decideStamp({ ...base, invoiceId: 'i4', settled: false, paidAt: '2026-03-02T10:00:00Z', existing })).toEqual({ award: false, reason: 'NOT_SETTLED' })
  })
  it('month-end reward only for closed months and only once', () => {
    const stamps: StampRecord[] = ['01', '05', '09', '20'].map((d, i) => ({ invoiceId: `i${i}`, memberId: 'm1', paidDate: `2026-03-${d}`, ruleVersion: 1, reversed: false }))
    expect(monthlyRewardEligible({ stamps, memberId: 'm1', month: '2026-03', rule, now: '2026-03-31T10:00:00Z', alreadyIssued: false })).toBe(false)
    expect(monthlyRewardEligible({ stamps, memberId: 'm1', month: '2026-03', rule, now: '2026-04-01T00:00:00Z', alreadyIssued: false })).toBe(true)
    expect(monthlyRewardEligible({ stamps, memberId: 'm1', month: '2026-03', rule, now: '2026-04-01T00:00:00Z', alreadyIssued: true })).toBe(false)
    stamps[0].reversed = true // refund reverses a stamp
    expect(monthlyRewardEligible({ stamps, memberId: 'm1', month: '2026-03', rule, now: '2026-04-02T00:00:00Z', alreadyIssued: false })).toBe(false)
  })
  it('picks rule by effective date', () => {
    const r2 = { ...rule, version: 2, visitsRequired: 5, effectiveAt: '2026-06-01T00:00:00+05:30' }
    expect(ruleAt([rule, r2], '2026-05-31T12:00:00Z').version).toBe(1)
    expect(ruleAt([rule, r2], '2026-06-01T12:00:00Z').version).toBe(2)
  })
  it('validates Indian mobile numbers', () => {
    expect(normalisePhone('+91 98765 43210')).toBe('9876543210')
    expect(() => normalisePhone('12345')).toThrow()
  })
})

describe('notifications', () => {
  const base = { marketingConsent: true, marketingSentLast7d: 0, lastVisitAt: null, eventCreatedAt: '2026-03-01T00:00:00Z' }
  it('enforces consent, IST window, cap and staleness', () => {
    expect(checkSend({ ...base, kind: 'campaign', now: '2026-03-05T07:00:00Z' })).toEqual({ send: true }) // 12:30 IST
    expect(checkSend({ ...base, kind: 'campaign', now: '2026-03-05T05:45:00Z' })).toEqual({ send: false, reason: 'QUIET_HOURS' }) // 11:15
    expect(checkSend({ ...base, kind: 'campaign', now: '2026-03-05T14:00:00Z' })).toEqual({ send: false, reason: 'QUIET_HOURS' }) // 19:30
    expect(checkSend({ ...base, kind: 'campaign', marketingConsent: false, now: '2026-03-05T07:00:00Z' })).toEqual({ send: false, reason: 'NO_CONSENT' })
    expect(checkSend({ ...base, kind: 'campaign', marketingSentLast7d: 2, now: '2026-03-05T07:00:00Z' })).toEqual({ send: false, reason: 'WEEKLY_CAP' })
    expect(checkSend({ ...base, kind: 'return_7d', lastVisitAt: '2026-03-03T00:00:00Z', now: '2026-03-05T07:00:00Z' })).toEqual({ send: false, reason: 'STALE' })
    expect(checkSend({ ...base, kind: 'stamp', marketingConsent: false, now: '2026-03-05T22:00:00Z' })).toEqual({ send: true })
  })
  it('backs off with a cap', () => {
    expect(backoffMs(1, 1000, 10000, () => 0.999)).toBeLessThan(1000)
    expect(backoffMs(20, 1000, 10000, () => 0.999)).toBeLessThan(10000)
  })
})
