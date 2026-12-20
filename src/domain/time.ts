// Business dates are always derived in Asia/Kolkata (IST, UTC+05:30, no DST).
const IST_OFFSET_MS = 330 * 60 * 1000

/** YYYY-MM-DD business date in IST for a timestamp. */
export function istDate(at: Date | string | number = Date.now()): string {
  const t = new Date(at).getTime() + IST_OFFSET_MS
  return new Date(t).toISOString().slice(0, 10)
}

/** YYYY-MM month in IST. */
export function istMonth(at: Date | string | number = Date.now()): string {
  return istDate(at).slice(0, 7)
}

/** The calendar month before `month` (YYYY-MM). */
export function previousMonth(month: string): string {
  const [y, m] = month.split('-').map(Number)
  const d = new Date(Date.UTC(y, m - 2, 1))
  return d.toISOString().slice(0, 7)
}

/** Hour (0-23) in IST. */
export function istHour(at: Date | string | number = Date.now()): number {
  return new Date(new Date(at).getTime() + IST_OFFSET_MS).getUTCHours()
}

export function addDays(at: Date | string | number, days: number): string {
  return new Date(new Date(at).getTime() + days * 86400000).toISOString()
}

export function minutesSince(at: string, now = Date.now()): number {
  return Math.max(0, Math.floor((now - new Date(at).getTime()) / 60000))
}
