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

/** Minimal ESC/POS text builder (58/80mm). QR printing uses GS ( k. Must be validated on the actual printer. */
export function escpos(lines: string[], qr?: string): string {
  const ESC = '\x1b', GS = '\x1d'
  let s = `${ESC}@` + lines.join('\n') + '\n'
  if (qr) {
    const data = new TextEncoder().encode(qr)
    const len = data.length + 3
    const pL = String.fromCharCode(len % 256), pH = String.fromCharCode(Math.floor(len / 256))
    s += `${ESC}a\x01${GS}(k\x04\x001A2\x00${GS}(k\x03\x001C\x06${GS}(k\x03\x001E1${GS}(k${pL}${pH}1P0${qr}${GS}(k\x03\x001Q0\n${ESC}a\x00`
  }
  s += `\n\n\n${GS}V\x01`
  return btoa(unescape(encodeURIComponent(s)))
}
