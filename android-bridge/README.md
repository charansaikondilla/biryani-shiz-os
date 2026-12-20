# Android print bridge (Capacitor)

Wraps the web app for the cashier/kiosk Android device and adds `BiryaniPrinter.printEscPos`.

```sh
npm install @capacitor/core @capacitor/cli @capacitor/android
npx cap init "Biryani Shiz" com.biryanishiz.app --web-dir dist
npm run build && npx cap add android
# copy android-bridge/src/main/java/com/biryanishiz/printer/BiryaniPrinterPlugin.kt into android/app/src/main/java/com/biryanishiz/printer/
# register it in MainActivity: registerPlugin(BiryaniPrinterPlugin::class.java)
# AndroidManifest: <uses-permission android:name="android.permission.BLUETOOTH_CONNECT"/> (+ BLUETOOTH for API ≤ 30)
npx cap sync android && npx cap open android
```

**Not hardware-tested.** Blockers before go-live: confirm printer model + ESC/POS dialect, 58 vs 80 mm width,
`GS ( k` QR support, Indian-language glyph support, pairing UX, and behaviour when Bluetooth drops mid-job.
