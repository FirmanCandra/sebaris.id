import { api } from '../api/client'

export function isWebPushSupported() {
  return (
    typeof window !== 'undefined' &&
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    'Notification' in window
  )
}

export function isIosNonStandalone() {
  if (typeof window === 'undefined') return false
  const ua = window.navigator.userAgent || ''
  const isIos = /iPhone|iPad|iPod/i.test(ua)
  const isStandalone =
    window.matchMedia?.('(display-mode: standalone)').matches ||
    window.navigator.standalone === true
  return isIos && !isStandalone
}

function urlBase64ToUint8Array(base64String) {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4)
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/')
  const rawData = window.atob(base64)
  const outputArray = new Uint8Array(rawData.length)
  for (let i = 0; i < rawData.length; i += 1) {
    outputArray[i] = rawData.charCodeAt(i)
  }
  return outputArray
}

export async function getSwRegistration() {
  if (!('serviceWorker' in navigator)) return null
  const existing = await navigator.serviceWorker.getRegistration('/')
  if (existing) return existing
  return navigator.serviceWorker.register('/sw.js', { scope: '/' })
}

export async function getCurrentPushEndpoint() {
  if (!isWebPushSupported()) return null
  try {
    const reg = await getSwRegistration()
    const sub = await reg?.pushManager.getSubscription()
    return sub?.endpoint || null
  } catch {
    return null
  }
}

export async function syncExistingAdminPushSubscription(token) {
  if (!token || !isWebPushSupported()) return { subscribed: false, devicesCount: 0 }
  if (Notification.permission !== 'granted') {
    const res = await api('/admin/push/status', { token })
    return {
      subscribed: false,
      devicesCount: res?.devices_count || 0,
    }
  }

  const reg = await getSwRegistration()
  await navigator.serviceWorker.ready
  let sub = await reg.pushManager.getSubscription()

  const statusRes = await api(
    `/admin/push/status${sub?.endpoint ? `?endpoint=${encodeURIComponent(sub.endpoint)}` : ''}`,
    { token }
  )

  if (!sub && statusRes?.public_key) {
    sub = await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(statusRes.public_key),
    })
  }

  if (sub && (!statusRes?.is_current_subscribed || !sub)) {
    const json = sub.toJSON()
    await api('/admin/push/subscribe', {
      method: 'POST',
      token,
      body: {
        endpoint: json.endpoint,
        keys: json.keys,
        content_encoding: 'aes128gcm',
      },
    })
    return { subscribed: true, devicesCount: Math.max(1, statusRes?.devices_count || 1) }
  }

  return {
    subscribed: Boolean(sub && statusRes?.is_current_subscribed),
    devicesCount: statusRes?.devices_count || 0,
  }
}

export async function enableAdminPushNotifications(token) {
  if (!isWebPushSupported()) {
    throw new Error('Browser ini tidak mendukung Web Push Notification.')
  }

  const permission = await Notification.requestPermission()
  if (permission !== 'granted') {
    throw new Error(
      permission === 'denied'
        ? 'Izin notifikasi diblokir di browser. Buka Pengaturan Situs Chrome lalu izinkan Notifikasi untuk sebarisproject.id.'
        : 'Izin notifikasi tidak diberikan.'
    )
  }

  const reg = await getSwRegistration()
  await navigator.serviceWorker.ready

  const statusRes = await api('/admin/push/status', { token })
  const publicKey = statusRes?.public_key
  if (!publicKey) {
    throw new Error('Kunci VAPID server belum tersedia.')
  }

  let sub = await reg.pushManager.getSubscription()
  if (!sub) {
    sub = await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(publicKey),
    })
  }

  const json = sub.toJSON()
  const saveRes = await api('/admin/push/subscribe', {
    method: 'POST',
    token,
    body: {
      endpoint: json.endpoint,
      keys: json.keys,
      content_encoding: 'aes128gcm',
    },
  })

  return {
    subscribed: true,
    devicesCount: saveRes?.data?.devices_count || 1,
    message: saveRes?.message || 'Notifikasi HP Admin aktif!',
  }
}

export async function disableAdminPushNotifications(token) {
  if (!isWebPushSupported()) return { subscribed: false, devicesCount: 0 }
  const reg = await navigator.serviceWorker.getRegistration('/')
  const sub = await reg?.pushManager.getSubscription()
  const endpoint = sub?.endpoint || ''

  if (sub) {
    await sub.unsubscribe().catch(() => {})
  }

  if (token && endpoint) {
    const res = await api('/admin/push/unsubscribe', {
      method: 'DELETE',
      token,
      body: { endpoint },
    })
    return { subscribed: false, devicesCount: res?.devices_count || 0 }
  }

  return { subscribed: false, devicesCount: 0 }
}
