/**
 * Customer web push via Firebase Cloud Messaging. Only active when VITE_FIREBASE_CONFIG_JSON and
 * VITE_FIREBASE_VAPID_KEY are set. Permission is requested only after the customer taps the opt-in
 * (never on page load). The in-app inbox works without push. iPhone requires the site to be added to
 * the Home Screen (iOS 16.4+). Tokens are registered server-side against the member's device session.
 */
import { api } from '../../data'

const cfgRaw = import.meta.env.VITE_FIREBASE_CONFIG_JSON as string | undefined
const vapid = import.meta.env.VITE_FIREBASE_VAPID_KEY as string | undefined

export function pushSupported(): boolean {
  return typeof window !== 'undefined' && 'Notification' in window && 'serviceWorker' in navigator && 'PushManager' in window
}

export async function requestPush(): Promise<NotificationPermission | 'unconfigured'> {
  if (!pushSupported()) return 'denied'
  const perm = await Notification.requestPermission()
  if (perm !== 'granted') return perm
  if (!cfgRaw || !vapid || api.mode !== 'supabase') return perm // inbox-only until FCM is configured
  try {
    const [{ initializeApp }, { getMessaging, getToken }] = await Promise.all([import('firebase/app'), import('firebase/messaging')])
    const app = initializeApp(JSON.parse(cfgRaw))
    const reg = await navigator.serviceWorker.ready
    const token = await getToken(getMessaging(app), { vapidKey: vapid, serviceWorkerRegistration: reg })
    const { createClient } = await import('@supabase/supabase-js')
    const sb = createClient(import.meta.env.VITE_SUPABASE_URL, import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY)
    await sb.rpc('api_register_device_token', { p_token: token, p_platform: /iphone|ipad/i.test(navigator.userAgent) ? 'ios_web' : 'web' })
  } catch (e) {
    console.warn('Push registration failed; inbox still works', e)
  }
  return perm
}
