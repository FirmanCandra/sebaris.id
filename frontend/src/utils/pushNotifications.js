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
  await navigator.serviceWorker.register('/sw.js', { scope: '/' })
  return navigator.serviceWorker.ready
}

async function subscribeWithVapid(reg, publicKey) {
  const appServerKey = urlBase64ToUint8Array(publicKey)
  let sub = await reg.pushManager.getSubscription()
  if (sub) {
    // Check if existing subscription has matching applicationServerKey
    const existingKey = sub.options?.applicationServerKey
    if (existingKey) {
      const existingArr = new Uint8Array(existingKey)
      const same =
        existingArr.length === appServerKey.length &&
        existingArr.every((v, i) => v === appServerKey[i])
      if (!same) {
        await sub.unsubscribe().catch(() => {})
        sub = null
      }
    }
  }

  if (sub) return sub

  try {
    return await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: appServerKey,
    })
  } catch (err) {
    if (err?.name === 'InvalidStateError') {
      const stale = await reg.pushManager.getSubscription()
      if (stale) await stale.unsubscribe().catch(() => {})
      return reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: appServerKey,
      })
    }
    const rawMsg = String(err?.message || '').toLowerCase()
    if (err?.name === 'AbortError' || rawMsg.includes('push service')) {
      throw new Error(
        'Browser gagal terhubung ke layanan Google Push (push service error). Pastikan: (1) bukan mode Incognito/Tamu, (2) jika pakai Brave aktifkan "Use Google services for push messaging" di brave://settings/privacy, (3) VPN/DNS/AdBlock tidak memblokir fcm.googleapis.com.'
      )
    }
    throw err
  }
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
  let sub = await reg?.pushManager.getSubscription()

  const statusRes = await api(
    `/admin/push/status${sub?.endpoint ? `?endpoint=${encodeURIComponent(sub.endpoint)}` : ''}`,
    { token }
  )

  if (!sub && statusRes?.public_key) {
    sub = await subscribeWithVapid(reg, statusRes.public_key)
  }

  if (sub && !statusRes?.is_current_subscribed) {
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
  const statusRes = await api('/admin/push/status', { token })
  const publicKey = statusRes?.public_key
  if (!publicKey) {
    throw new Error('Kunci VAPID server belum tersedia.')
  }

  const sub = await subscribeWithVapid(reg, publicKey)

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
