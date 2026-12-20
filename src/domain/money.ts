// All money is integer paise. Never use floating-point rupees for arithmetic.

export function assertPaise(n: number, label = 'amount'): number {
  if (!Number.isSafeInteger(n)) throw new Error(`${label} must be an integer number of paise`)
  return n
}

/** Format paise as Indian rupees, e.g. 72700 -> "₹727.00". */
export function formatINR(paise: number): string {
  const sign = paise < 0 ? '-' : ''
  const abs = Math.abs(paise)
  const rupees = Math.floor(abs / 100)
  const p = String(abs % 100).padStart(2, '0')
  return `${sign}₹${rupees.toLocaleString('en-IN')}.${p}`
}

/** Parse a rupee string like "249" or "249.50" into paise without float error. */
export function rupeesToPaise(input: string): number {
  const s = input.trim()
  if (!/^\d+(\.\d{1,2})?$/.test(s)) throw new Error('Enter a valid rupee amount (up to 2 decimals)')
  const [r, d = ''] = s.split('.')
  return Number(r) * 100 + Number(d.padEnd(2, '0'))
}

/** basis points: 500 = 5%. Rounds half up (away from zero for positive values). */
export function applyBp(paise: number, bp: number): number {
  assertPaise(paise)
  assertPaise(bp, 'basis points')
  const num = paise * bp
  const q = Math.floor(num / 10000)
  const r = num - q * 10000
  return r * 2 >= 10000 ? q + 1 : q
}

/**
 * Split `total` across `weights` proportionally using the largest-remainder method,
 * so the parts always sum exactly to `total`.
 */
export function allocate(total: number, weights: number[]): number[] {
  assertPaise(total)
  const sum = weights.reduce((a, b) => a + b, 0)
  if (sum <= 0) return weights.map(() => 0)
  const raw = weights.map((w) => (total * w) / sum)
  const base = raw.map(Math.floor)
  let rest = total - base.reduce((a, b) => a + b, 0)
  const order = raw.map((v, i) => ({ i, frac: v - Math.floor(v) })).sort((a, b) => b.frac - a.frac || a.i - b.i)
  for (const { i } of order) {
    if (rest <= 0) break
    base[i] += 1
    rest -= 1
  }
  return base
}
