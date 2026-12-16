/* Sebaris.id Service Worker - Web Push Notifications for Admin */

self.addEventListener('install', (event) => {
  event.waitUntil(self.skipWaiting())
})

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim())
})

self.addEventListener('push', (event) => {
  let payload = {
    title: 'Notifikasi Sebaris.id',
    body: 'Ada aktivitas voting baru.',
    url: '/admin/payments',
    tag: 'sebaris-admin-notif',
  }

  if (event.data) {
    try {
      const parsed = event.data.json()
      payload = { ...payload, ...parsed }
    } catch {
      const text = event.data.text()
      if (text) payload.body = text
    }
  }

  const options = {
    body: payload.body,
    icon: '/android-chrome-192x192.png',
    badge: '/favicon-48x48.png',
    vibrate: [200, 100, 200],
    tag: payload.tag || 'sebaris-admin-notif',
    renotify: true,
    requireInteraction: false,
    data: {
      url: payload.url || '/admin/payments',
    },
  }

  event.waitUntil(self.registration.showNotification(payload.title, options))
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()

  const targetPath = event.notification.data?.url || '/admin/payments'
  const targetUrl = new URL(targetPath, self.location.origin).href

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
      for (const client of clientList) {
        if (client.url.startsWith(self.location.origin) && 'focus' in client) {
          client.navigate(targetUrl).catch(() => {})
          return client.focus()
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl)
      }
      return null
    })
  )
})
