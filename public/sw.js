/* Biryani Shiz service worker.
 * - Caches only hashed static assets (never private API responses).
 * - Shows push notifications (FCM web push payloads). No sensitive data on the lock screen. */
const CACHE = 'bsos-static-v1'
self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()))
})
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url)
  if (e.request.method !== 'GET' || url.origin !== self.location.origin || !url.pathname.includes('/assets/')) return
  e.respondWith(caches.open(CACHE).then(async (c) => {
    const hit = await c.match(e.request)
    if (hit) return hit
    const res = await fetch(e.request)
    if (res.ok) c.put(e.request, res.clone())
    return res
  }))
})
self.addEventListener('push', (e) => {
  let p = {}
  try { p = e.data ? e.data.json() : {} } catch { p = {} }
  const n = p.notification || p.data || {}
  const title = n.title || 'Biryani Shiz'
  e.waitUntil(self.registration.showNotification(title, { body: n.body || '', icon: 'favicon.svg', tag: (p.data && p.data.collapse_key) || n.tag || undefined, data: { url: (p.data && p.data.url) || './#/membership' } }))
})
self.addEventListener('notificationclick', (e) => {
  e.notification.close()
  e.waitUntil(self.clients.openWindow(e.notification.data && e.notification.data.url ? e.notification.data.url : './'))
})
