import { istDate, istMonth } from './time'

export interface RewardRule {
  version: number
  memberDiscountBp: number // 500 = 5%
  visitsRequired: number // qualifying visits per calendar month
  minBillPaise: number // minimum eligible bill
  rewardItemName: string
  voucherValidDays: number
  effectiveAt: string // ISO; applies to bills paid on/after this time
}

export const DEFAULT_RULE: RewardRule = {
  version: 1,
  memberDiscountBp: 500,
  visitsRequired: 4,
  minBillPaise: 30000,
  rewardItemName: 'Chicken Dum Biryani',
  voucherValidDays: 30,
  effectiveAt: '2026-01-01T00:00:00+05:30',
}

/** Active rule at time `at`: the latest version whose effectiveAt <= at. */
export function ruleAt(rules: RewardRule[], at: string): RewardRule {
  const t = new Date(at).getTime()
  const sorted = [...rules].sort((a, b) => b.version - a.version)
  return sorted.find((r) => new Date(r.effectiveAt).getTime() <= t) ?? sorted[sorted.length - 1]
}

export interface StampRecord {
  invoiceId: string
  memberId: string
  paidDate: string // IST date
  ruleVersion: number
  reversed: boolean
}

export type StampDecision =
  | { award: true; paidDate: string }
  | { award: false; reason: 'ALREADY_STAMPED' | 'BELOW_MINIMUM' | 'SAME_DAY_LIMIT' | 'NOT_SETTLED' }

/**
 * One stamp per settled bill, at most one qualifying stamp per member per IST day
 * (prevents split-bill gaming). Bill total is the payable total after discounts.
 */
export function decideStamp(args: {
  invoiceId: string
  memberId: string
  invoiceTotalPaise: number
  settled: boolean
  paidAt: string
  rule: RewardRule
  existing: StampRecord[]
}): StampDecision {
  if (!args.settled) return { award: false, reason: 'NOT_SETTLED' }
  if (args.existing.some((s) => s.invoiceId === args.invoiceId)) return { award: false, reason: 'ALREADY_STAMPED' }
  if (args.invoiceTotalPaise < args.rule.minBillPaise) return { award: false, reason: 'BELOW_MINIMUM' }
  const paidDate = istDate(args.paidAt)
  if (args.existing.some((s) => s.memberId === args.memberId && s.paidDate === paidDate && !s.reversed))
    return { award: false, reason: 'SAME_DAY_LIMIT' }
  return { award: true, paidDate }
}

export function qualifyingVisits(stamps: StampRecord[], memberId: string, month: string): number {
  return stamps.filter((s) => s.memberId === memberId && !s.reversed && s.paidDate.slice(0, 7) === month).length
}

/** Month-end: members reaching the threshold in a CLOSED month get one voucher per member/rule/month. */
export function monthlyRewardEligible(args: {
  stamps: StampRecord[]
  memberId: string
  month: string
  rule: RewardRule
  now: string
  alreadyIssued: boolean
}): boolean {
  if (args.alreadyIssued) return false
  if (args.month >= istMonth(args.now)) return false // month not closed yet
  return qualifyingVisits(args.stamps, args.memberId, args.month) >= args.rule.visitsRequired
}

/** Random, human-friendly codes (no 0/O/1/I). Uses Web Crypto. */
export function randomCode(len: number, alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'): string {
  const out: string[] = []
  const buf = new Uint32Array(len)
  crypto.getRandomValues(buf)
  for (let i = 0; i < len; i++) out.push(alphabet[buf[i] % alphabet.length])
  return out.join('')
}

export async function sha256Hex(text: string): Promise<string> {
  const data = new TextEncoder().encode(text)
  const hash = await crypto.subtle.digest('SHA-256', data)
  return [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

export function normalisePhone(phone: string): string {
  const digits = phone.replace(/\D/g, '')
  const local = digits.length === 12 && digits.startsWith('91') ? digits.slice(2) : digits
  if (!/^[6-9]\d{9}$/.test(local)) throw new Error('Enter a valid 10-digit Indian mobile number')
  return local
}

export function maskPhone(phone: string): string {
  return phone.length >= 4 ? `••••••${phone.slice(-4)}` : '••••'
}
