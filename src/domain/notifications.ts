import { istHour } from './time'

export type NotificationKind = 'welcome' | 'stamp' | 'return_7d' | 'offer_15d' | 'monthly_reward' | 'voucher_expiry' | 'campaign' | 'receipt'
export const TRANSACTIONAL: NotificationKind[] = ['welcome', 'stamp', 'monthly_reward', 'voucher_expiry', 'receipt']

export interface SendPolicy {
  maxMarketingPerWeek: number
  windowStartHour: number // IST, inclusive
  windowEndHour: number // IST, exclusive
}
export const DEFAULT_SEND_POLICY: SendPolicy = { maxMarketingPerWeek: 2, windowStartHour: 11, windowEndHour: 19 }

export type SendCheck = { send: true } | { send: false; reason: 'NO_CONSENT' | 'QUIET_HOURS' | 'WEEKLY_CAP' | 'STALE' }

/** Re-checked immediately before every send (PRD: consent, quiet hours, cap, last visit). */
export function checkSend(args: {
  kind: NotificationKind
  marketingConsent: boolean
  now: string
  marketingSentLast7d: number
  lastVisitAt: string | null
  eventCreatedAt: string
  policy?: SendPolicy
}): SendCheck {
  const p = args.policy ?? DEFAULT_SEND_POLICY
  const transactional = TRANSACTIONAL.includes(args.kind)
  if (!transactional) {
    if (!args.marketingConsent) return { send: false, reason: 'NO_CONSENT' }
    const h = istHour(args.now)
    // 11:30 start per PRD: hour 11 allowed only from :30
    const minutes = new Date(new Date(args.now).getTime() + 330 * 60000).getUTCMinutes()
    if (h < p.windowStartHour || h >= p.windowEndHour || (h === 11 && minutes < 30)) return { send: false, reason: 'QUIET_HOURS' }
    if (args.marketingSentLast7d >= p.maxMarketingPerWeek) return { send: false, reason: 'WEEKLY_CAP' }
  }
  if ((args.kind === 'return_7d' || args.kind === 'offer_15d') && args.lastVisitAt && args.lastVisitAt > args.eventCreatedAt)
    return { send: false, reason: 'STALE' }
  return { send: true }
}

/** Exponential backoff with full jitter, capped. */
export function backoffMs(attempt: number, baseMs = 30000, capMs = 3600000, rnd = Math.random): number {
  const exp = Math.min(capMs, baseMs * 2 ** Math.max(0, attempt - 1))
  return Math.floor(rnd() * exp)
}
