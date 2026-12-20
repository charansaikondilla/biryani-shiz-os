/**
 * Printing bridge. On the Android kiosk/cashier app (Capacitor), the native `BiryaniPrinter` plugin
 * (android-bridge/) sends ESC/POS to a paired Bluetooth printer. In a normal browser we fall back to
 * window.print() of the on-screen receipt. Print outcome over Bluetooth is not proof of paper — the
 * operator confirms, and reprints are marked COPY. Printing never creates a new bill.
 */
interface NativePrinter { printEscPos(opts: { payloadBase64: string; jobId: string }): Promise<{ ok: boolean; error?: string }> }

declare global {
  interface Window { Capacitor?: { isNativePlatform?: () => boolean; Plugins?: { BiryaniPrinter?: NativePrinter } } }
}

export function nativePrinter(): NativePrinter | null {
  return window.Capacitor?.isNativePlatform?.() ? window.Capacitor.Plugins?.BiryaniPrinter ?? null : null
}

export function browserPrint() {
  window.print()
}

/**
 * Minimal ESC/POS builder (58/80 mm). Commands are written as byte numbers (no control characters in the bundle).
 * QR printing uses GS ( k. Must be validated on the actual printer.
 */
export function escpos(lines: string[], qr?: string): string {
  const ESC = 0x1b, GS = 0x1d, LF = 0x0a
  const enc = new TextEncoder()
  const out: number[] = [ESC, 0x40] // initialise
  for (const l of lines) out.push(...enc.encode(l), LF)
  if (qr) {
    const data = enc.encode(qr)
    const len = data.length + 3
    out.push(ESC, 0x61, 1) // centre
    out.push(GS, 0x28, 0x6b, 4, 0, 0x31, 0x41, 0x32, 0) // QR model 2
    out.push(GS, 0x28, 0x6b, 3, 0, 0x31, 0x43, 6) // module size 6
    out.push(GS, 0x28, 0x6b, 3, 0, 0x31, 0x45, 0x31) // error correction M
    out.push(GS, 0x28, 0x6b, len % 256, Math.floor(len / 256), 0x31, 0x50, 0x30, ...data) // store data
    out.push(GS, 0x28, 0x6b, 3, 0, 0x31, 0x51, 0x30, LF) // print
    out.push(ESC, 0x61, 0)
  }
  out.push(LF, LF, LF, GS, 0x56, 1) // feed + partial cut
  let bin = ''
  for (const b of out) bin += String.fromCharCode(b)
  return btoa(bin)
}
