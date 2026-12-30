import { useState, useEffect, useRef, useCallback } from 'react'
import { NavLink, Outlet, useLocation, Link } from 'react-router-dom'
import { useAuth } from '../auth/AuthProvider'
import SebarisLogo from '../components/SebarisLogo'
import {
  IconSun,
  IconMoon,
  IconExternal,
  IconTrophy,
  IconLayers,
  IconUsers,
  IconMenu,
  IconClose,
  IconBarChart,
  IconImage,
  IconWallet,
} from '../components/Icons'
import { api } from '../api/client'
import {
  isWebPushSupported,
  isIosNonStandalone,
  syncExistingAdminPushSubscription,
  enableAdminPushNotifications,
  disableAdminPushNotifications,
} from '../utils/pushNotifications'

const NAV_LINKS = [
  { to: '/admin/dashboard', label: 'Dashboard', icon: IconBarChart },
  { to: '/admin/payments', label: 'Pembayaran & QRIS', icon: IconWallet },
  { to: '/admin/proposals', label: 'Pengajuan Event', icon: IconTrophy },
  { to: '/admin/events', label: 'Event / Ajang', icon: IconTrophy },
  { to: '/admin/categories', label: 'Kategori', icon: IconLayers },
  { to: '/admin/finalists', label: 'Finalis', icon: IconUsers },
  { to: '/admin/participants', label: 'Partisipan', icon: IconUsers },
  { to: '/admin/banners', label: 'Banner Slider', icon: IconImage },
  { to: '/admin/admins', label: 'Admin & Tim', icon: IconUsers },
]

import { useTheme } from '../context/ThemeProvider'

export default function AdminLayout() {
  const { admin, logout, token } = useAuth()
  const location = useLocation()
  const { theme, toggleTheme } = useTheme()
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false)
  const [counts, setCounts] = useState({ payments: 0, proposals: 0, events: 0, categories: 0, finalists: 0, banners: 0, participants: 0 })
  const [notifOpen, setNotifOpen] = useState(false)
  const [recentConfirmed, setRecentConfirmed] = useState([])
  const [unreadVoteCount, setUnreadVoteCount] = useState(0)
  const [liveVoteToast, setLiveVoteToast] = useState(null)
  const lastSeenVoteIdRef = useRef(null)
  const notifContainerRef = useRef(null)

  const [pushSupported] = useState(() => isWebPushSupported())
  const [pushSubscribed, setPushSubscribed] = useState(false)
  const [pushDevicesCount, setPushDevicesCount] = useState(0)
  const [pushBusy, setPushBusy] = useState(false)
  const [pushFeedback, setPushFeedback] = useState({ text: '', type: 'success' })
  const [pushBannerDismissed, setPushBannerDismissed] = useState(() => {
    try {
      return sessionStorage.getItem('sebaris.push_banner_dismissed') === '1'
    } catch {
      return false
    }
  })

  const pollNotifications = useCallback(async (isInitial = false) => {
    if (!token) return
    try {
      const res = await api('/admin/notifications', { token })
      if (!res) return

      setCounts((prev) => ({
        ...prev,
        payments: Number(res.waiting_approval_count || 0),
        proposals: Number(res.pending_proposals_count || 0),
      }))

      const list = Array.isArray(res.recent_confirmed_votes) ? res.recent_confirmed_votes : []
      setRecentConfirmed(list)

      if (list.length > 0) {
        const newestId = Math.max(...list.map((v) => Number(v.id || 0)))
        if (isInitial || lastSeenVoteIdRef.current === null) {
          lastSeenVoteIdRef.current = newestId
        } else if (newestId > lastSeenVoteIdRef.current) {
          const freshVotes = list.filter((v) => Number(v.id || 0) > lastSeenVoteIdRef.current)
          lastSeenVoteIdRef.current = newestId
          if (freshVotes.length > 0) {
            setUnreadVoteCount((prev) => prev + freshVotes.length)
            setLiveVoteToast(freshVotes[0])
            window.dispatchEvent(new CustomEvent('sebaris:new-vote-confirmed', { detail: freshVotes }))
          }
        }
      }
    } catch {
      // Ignore transient network errors during background polling
    }
  }, [token])

  useEffect(() => {
    if (!token) return
    pollNotifications(true)
    const timer = setInterval(() => {
      pollNotifications(false)
    }, 10000)
    return () => clearInterval(timer)
  }, [token, pollNotifications])

  useEffect(() => {
    if (!token || !pushSupported) return
    let active = true
    syncExistingAdminPushSubscription(token)
      .then((res) => {
        if (!active || !res) return
        setPushSubscribed(Boolean(res.subscribed))
        setPushDevicesCount(Number(res.devicesCount || 0))
      })
      .catch(() => {})
    return () => {
      active = false
    }
  }, [token, pushSupported])

  async function handleEnablePush() {
    if (!token || pushBusy) return
    setPushBusy(true)
    setPushFeedback({ text: '', type: 'success' })
    try {
      const res = await enableAdminPushNotifications(token)
      setPushSubscribed(true)
      setPushDevicesCount(Number(res.devicesCount || 1))
      setPushFeedback({ text: res.message, type: 'success' })
    } catch (err) {
      setPushFeedback({ text: err.message || 'Gagal mengaktifkan notifikasi HP.', type: 'error' })
    } finally {
      setPushBusy(false)
    }
  }

  async function handleDisablePush() {
    if (!token || pushBusy) return
    setPushBusy(true)
    setPushFeedback({ text: '', type: 'success' })
    try {
      const res = await disableAdminPushNotifications(token)
      setPushSubscribed(false)
      setPushDevicesCount(Number(res.devicesCount || 0))
      setPushFeedback({ text: 'Notifikasi HP di perangkat ini dimatikan.', type: 'success' })
    } catch (err) {
      setPushFeedback({ text: err.message || 'Gagal menonaktifkan notifikasi.', type: 'error' })
    } finally {
      setPushBusy(false)
    }
  }

  async function handleSendTestPush() {
    if (!token || pushBusy) return
    setPushBusy(true)
    setPushFeedback({ text: '', type: 'success' })
    try {
      const res = await api('/admin/push/test', { method: 'POST', token })
      setPushFeedback({ text: res.message || 'Tes notifikasi terkirim!', type: 'success' })
    } catch (err) {
      setPushFeedback({ text: err.message || 'Gagal mengirim tes notifikasi.', type: 'error' })
    } finally {
      setPushBusy(false)
    }
  }

  async function handleAdminLogout() {
    await disableAdminPushNotifications(token).catch(() => {})
    logout()
  }

  useEffect(() => {
    if (!liveVoteToast) return
    const t = setTimeout(() => setLiveVoteToast(null), 7000)
    return () => clearTimeout(t)
  }, [liveVoteToast])

  useEffect(() => {
    if (!notifOpen) return
    function handleOutside(e) {
      if (notifContainerRef.current && !notifContainerRef.current.contains(e.target)) {
        setNotifOpen(false)
      }
    }
    document.addEventListener('mousedown', handleOutside)
    return () => document.removeEventListener('mousedown', handleOutside)
  }, [notifOpen])

  // Fetch count badges for sidebar
  useEffect(() => {
    if (!token) return
    Promise.allSettled([
      api('/admin/events', { token }),
      api('/admin/categories', { token }),
      api('/admin/finalists', { token }),
      api('/admin/banners', { token }),
      api('/admin/event-registrations', { token }),
      api('/admin/participants', { token }),
      api('/admin/payments?per_page=1', { token }),
    ]).then(([resEvents, resCats, resFinalists, resBanners, resProposals, resParticipants, resPayments]) => {
      setCounts({
        events: resEvents.status === 'fulfilled' && resEvents.value?.data ? resEvents.value.data.length : 0,
        categories: resCats.status === 'fulfilled' && resCats.value?.data ? resCats.value.data.length : 0,
        finalists: resFinalists.status === 'fulfilled' && resFinalists.value?.data ? resFinalists.value.data.length : 0,
        banners: resBanners.status === 'fulfilled' && resBanners.value?.data ? resBanners.value.data.length : 0,
        proposals: resProposals.status === 'fulfilled' && resProposals.value?.counts ? resProposals.value.counts.pending : 0,
        participants: resParticipants.status === 'fulfilled' && resParticipants.value?.kpi ? resParticipants.value.kpi.total_registered : 0,
        payments: resPayments.status === 'fulfilled' && resPayments.value?.counts ? resPayments.value.counts.waiting_approval : 0,
      })
    })
  }, [token, location.pathname])

  // Current page title from location
  const currentNav = NAV_LINKS.find((item) => location.pathname.startsWith(item.to)) || NAV_LINKS[0]

  return (
    <div className="admin-shell flex flex-col min-h-screen bg-[var(--neutral-bg)] text-[var(--neutral-text-main)]">
      {/* Top Header Bar */}
      <header className="admin-header flex items-center justify-between px-4 sm:px-6 border-b border-[var(--neutral-border)] bg-[var(--neutral-surface)]">
        <div className="flex items-center gap-3 sm:gap-6">
          {/* Mobile Sidebar Toggle */}
          <button
            type="button"
            onClick={() => setMobileSidebarOpen(!mobileSidebarOpen)}
            className="md:hidden p-2 rounded-lg text-gray-500 hover:text-gray-900 hover:bg-gray-100"
            aria-label="Toggle menu navigasi"
          >
            {mobileSidebarOpen ? <IconClose className="w-5 h-5" /> : <IconMenu className="w-5 h-5" />}
          </button>

          {/* Logo */}
          <Link to="/admin/categories" className="flex items-center no-underline">
            <SebarisLogo size="sm" variant={theme === 'dark' ? 'white' : 'default'} />
          </Link>

          {/* Breadcrumb Indicator */}
          <div className="hidden sm:flex items-center gap-2 pl-4 border-l border-gray-200 dark:border-gray-800 text-xs">
            <span className="text-gray-400 font-semibold">Admin</span>
            <span className="text-gray-400">/</span>
            <span className="text-[var(--brand-primary)] font-bold">{currentNav.label}</span>
          </div>
        </div>

        {/* Topbar Actions */}
        <div className="flex items-center gap-2 sm:gap-3">
          {/* Quick link to public website */}
          <Link
            to="/"
            target="_blank"
            rel="noopener noreferrer"
            className="hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold text-gray-600 dark:text-gray-300 hover:text-[var(--brand-primary)] hover:bg-[var(--brand-primary-light)] transition-colors no-underline"
            title="Buka Website Publik di tab baru"
          >
            <span>Lihat Website</span>
            <IconExternal className="w-3.5 h-3.5" />
          </Link>

          {/* Live Vote & Payment Notification Bell */}
          <div className="relative" ref={notifContainerRef}>
            <button
              type="button"
              onClick={() => {
                setNotifOpen((prev) => !prev)
                setUnreadVoteCount(0)
              }}
              className="relative p-2 rounded-lg text-gray-500 hover:text-[var(--brand-primary)] hover:bg-[var(--brand-primary-light)] transition-colors cursor-pointer"
              aria-label="Notifikasi Suara & Pembayaran"
              title="Notifikasi Suara Masuk & Pembayaran"
            >
              <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9" />
                <path d="M13.73 21a2 2 0 0 1-3.46 0" />
              </svg>
              {(unreadVoteCount + (counts.payments || 0)) > 0 && (
                <span className="absolute -top-0.5 -right-0.5 min-w-[18px] h-[18px] px-1 rounded-full bg-red-600 text-white text-[10px] font-black flex items-center justify-center shadow-xs">
                  {unreadVoteCount + (counts.payments || 0)}
                </span>
              )}
            </button>

            {notifOpen && (
              <div className="fixed left-3 right-3 top-[74px] sm:absolute sm:left-auto sm:right-0 sm:top-auto sm:mt-2 sm:w-96 max-h-[calc(100dvh-88px)] sm:max-h-[80vh] flex flex-col rounded-2xl bg-[var(--neutral-surface)] border border-[var(--neutral-border)] shadow-2xl z-50 overflow-hidden animate-fadeIn">
                <div className="px-4 py-3 border-b border-[var(--neutral-border)] flex items-center justify-between">
                  <div>
                    <span className="text-xs font-black text-[var(--neutral-text-main)] block">
                      Notifikasi Suara &amp; Pembayaran
                    </span>
                    <span className="text-[10px] text-gray-500">
                      Auto-sync DOKU &amp; suara masuk real-time
                    </span>
                  </div>
                  <Link
                    to="/admin/payments"
                    onClick={() => setNotifOpen(false)}
                    className="text-[11px] font-extrabold text-[var(--brand-primary)] hover:underline no-underline"
                  >
                    Lihat Semua
                  </Link>
                </div>

                {counts.payments > 0 && (
                  <Link
                    to="/admin/payments"
                    onClick={() => setNotifOpen(false)}
                    className="block px-4 py-2.5 bg-amber-50 dark:bg-amber-950/40 border-b border-amber-200 dark:border-amber-800/40 text-xs font-bold text-amber-800 dark:text-amber-300 no-underline hover:bg-amber-100/70"
                  >
                    {counts.payments} pembayaran manual menunggu persetujuan admin &rarr;
                  </Link>
                )}

                {/* Web Push Chrome Mobile/Desktop Control */}
                <div className="px-4 py-3 border-b border-[var(--neutral-border)] bg-[var(--neutral-bg)] space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <span className="text-[11px] font-black text-[var(--neutral-text-main)] block">
                        Notif Push Chrome (HP Admin)
                      </span>
                      <span className="text-[10px] text-gray-500 block">
                        {pushSubscribed
                          ? `Aktif di perangkat ini (${pushDevicesCount} perangkat)`
                          : 'Terima notif meski Chrome ditutup'}
                      </span>
                    </div>
                    <span
                      className={`w-2.5 h-2.5 rounded-full shrink-0 ${
                        pushSubscribed ? 'bg-[#70B325]' : 'bg-gray-300 dark:bg-gray-600'
                      }`}
                    />
                  </div>

                  {isIosNonStandalone() ? (
                    <p className="text-[10px] text-amber-700 dark:text-amber-300 font-semibold leading-snug">
                      Di iPhone: ketuk tombol Bagikan lalu <strong>Tambah ke Layar Utama</strong>, kemudian buka dari ikon untuk mengaktifkan notifikasi.
                    </p>
                  ) : !pushSupported ? (
                    <p className="text-[10px] text-gray-500">
                      Browser ini tidak mendukung push notification background.
                    </p>
                  ) : (
                    <div className="flex flex-wrap gap-1.5">
                      {!pushSubscribed ? (
                        <button
                          type="button"
                          disabled={pushBusy}
                          onClick={handleEnablePush}
                          className="flex-1 min-h-[34px] px-3 py-1.5 rounded-lg bg-[#70B325] hover:bg-[#5F9A1E] text-white text-[11px] font-black cursor-pointer disabled:opacity-50"
                        >
                          {pushBusy ? 'Mengaktifkan...' : 'Aktifkan Notif HP Ini'}
                        </button>
                      ) : (
                        <>
                          <button
                            type="button"
                            disabled={pushBusy}
                            onClick={handleSendTestPush}
                            className="flex-1 min-h-[32px] px-2.5 py-1 rounded-lg bg-[#70B325] hover:bg-[#5F9A1E] text-white text-[11px] font-black cursor-pointer disabled:opacity-50"
                          >
                            {pushBusy ? 'Mengirim...' : 'Tes Notif HP'}
                          </button>
                          <button
                            type="button"
                            disabled={pushBusy}
                            onClick={handleDisablePush}
                            className="min-h-[32px] px-2.5 py-1 rounded-lg bg-white dark:bg-white/10 border border-gray-200 dark:border-white/15 text-[11px] font-bold text-gray-600 dark:text-gray-300 cursor-pointer disabled:opacity-50"
                          >
                            Matikan
                          </button>
                        </>
                      )}
                    </div>
                  )}

                  {pushFeedback.text && (
                    <p
                      className={`text-[10px] font-bold leading-snug ${
                        pushFeedback.type === 'error'
                          ? 'text-red-600 dark:text-red-400'
                          : 'text-[#48781B] dark:text-[#8FE032]'
                      }`}
                    >
                      {pushFeedback.text}
                    </p>
                  )}
                </div>

                <div className="flex-1 min-h-0 max-h-72 sm:max-h-80 overflow-y-auto divide-y divide-[var(--neutral-border)]">
                  {recentConfirmed.length === 0 ? (
                    <div className="p-6 text-center text-xs text-gray-400">
                      Belum ada suara terkonfirmasi terbaru.
                    </div>
                  ) : (
                    recentConfirmed.map((v) => (
                      <Link
                        key={v.id}
                        to="/admin/payments"
                        onClick={() => setNotifOpen(false)}
                        className="block px-4 py-3 hover:bg-[var(--neutral-bg)] transition-colors no-underline"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-black text-[#48781B] dark:text-[#8FE032]">
                            +{v.vote_amount} Suara &middot; {v.finalist_name}
                          </span>
                          <span className="text-[10px] font-extrabold px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300 shrink-0">
                            {v.payment_method === 'ipaymu'
                              ? 'iPaymu'
                              : v.payment_method === 'doku'
                              ? 'DOKU'
                              : v.type === 'free'
                              ? 'Gratis'
                              : 'Lunas'}
                          </span>
                        </div>
                        <div className="text-[11px] text-gray-600 dark:text-gray-300 font-semibold mt-0.5 truncate">
                          {v.voter_name} &middot;{' '}
                          {v.total_price > 0
                            ? `Rp ${Number(v.total_price).toLocaleString('id-ID')}`
                            : 'Gratis'}
                        </div>
                        <div className="text-[10px] text-gray-400 mt-0.5 flex items-center justify-between">
                          <span className="truncate">{v.category_name}</span>
                          <span className="font-mono shrink-0 ml-2">{v.reference_id}</span>
                        </div>
                      </Link>
                    ))
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Theme Toggle Button */}
          <button
            type="button"
            onClick={toggleTheme}
            className="p-2 rounded-lg text-gray-500 hover:text-[var(--brand-primary)] hover:bg-[var(--brand-primary-light)] transition-colors"
            aria-label="Ubah tema warna"
            title={`Ubah ke mode ${theme === 'dark' ? 'terang' : 'gelap'}`}
          >
            {theme === 'dark' ? <IconSun className="w-4 h-4 text-amber-400" /> : <IconMoon className="w-4 h-4" />}
          </button>

          {/* Admin Profile & Logout */}
          <div className="flex items-center gap-2 pl-2 border-l border-gray-200 dark:border-gray-800">
            {admin?.avatar ? (
              <img
                src={admin.avatar}
                alt={admin.name || 'Admin'}
                className="w-8 h-8 rounded-full object-cover border border-[var(--neutral-border)] shadow-xs"
                referrerPolicy="no-referrer"
              />
            ) : (
              <div className="w-8 h-8 rounded-full bg-[var(--brand-primary)] text-white font-bold text-xs flex items-center justify-center shadow-xs">
                {admin?.name ? admin.name.charAt(0).toUpperCase() : 'A'}
              </div>
            )}
            <div className="hidden md:block text-left">
              <span className="block text-xs font-bold leading-tight">
                {admin?.name || 'Admin Sebaris'}
              </span>
              <span className="block text-[10px] text-[var(--brand-primary)] font-semibold">
                Superadmin
              </span>
            </div>
            <button
              type="button"
              onClick={handleAdminLogout}
              className="ml-1 sm:ml-2 px-2.5 py-1 text-xs font-bold text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40 rounded-lg transition-colors border-none bg-transparent cursor-pointer"
              title="Keluar dari akun admin"
            >
              Keluar
            </button>
          </div>
        </div>
      </header>

      {/* Live Vote Confirmed Toast Popup */}
      {liveVoteToast && (
        <div className="fixed top-[74px] left-3 right-3 sm:left-auto sm:top-20 sm:right-4 z-50 sm:max-w-sm sm:w-full bg-[var(--neutral-surface)] border-2 border-[#70B325] rounded-2xl p-4 shadow-2xl animate-fadeIn">
          <div className="flex items-start justify-between gap-3">
            <div className="space-y-1 min-w-0">
              <span className="inline-block text-[10px] font-black uppercase tracking-wider px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 dark:bg-emerald-950/70 dark:text-emerald-300">
                Suara Baru Masuk ({liveVoteToast.payment_method === 'ipaymu' ? 'Otomatis iPaymu' : liveVoteToast.payment_method === 'doku' ? 'Otomatis DOKU' : 'Sah'})
              </span>
              <p className="text-sm font-black text-[var(--neutral-text-main)] truncate">
                +{liveVoteToast.vote_amount} Suara &rarr; {liveVoteToast.finalist_name}
              </p>
              <p className="text-xs text-gray-500 dark:text-gray-300 truncate">
                Oleh <strong>{liveVoteToast.voter_name}</strong>
                {liveVoteToast.total_price > 0
                  ? ` (Rp ${Number(liveVoteToast.total_price).toLocaleString('id-ID')})`
                  : ''}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setLiveVoteToast(null)}
              className="p-1 text-gray-400 hover:text-gray-600 cursor-pointer"
              aria-label="Tutup notifikasi"
            >
              <IconClose className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* Main Layout Area */}
      <div className="flex-1 flex w-full">
        {/* Sidebar Navigation */}
        <aside
          className={`admin-sidebar p-4 space-y-6 flex flex-col justify-between ${
            mobileSidebarOpen
              ? 'fixed inset-y-0 left-0 z-50 shadow-2xl block'
              : 'hidden md:flex'
          }`}
        >
          <div className="space-y-4">
            <div className="px-3 pt-2">
              <span className="text-[10px] font-extrabold text-gray-400 uppercase tracking-wider block">
                Menu Manajemen
              </span>
            </div>

            <nav className="space-y-1.5" aria-label="Navigasi admin utama">
              {NAV_LINKS.map((link) => {
                const IconComponent = link.icon
                const countKey =
                  link.label === 'Pembayaran & QRIS'
                    ? 'payments'
                    : link.label === 'Pengajuan Event'
                    ? 'proposals'
                    : link.label === 'Event / Ajang'
                    ? 'events'
                    : link.label === 'Kategori'
                    ? 'categories'
                    : link.label === 'Finalis'
                    ? 'finalists'
                    : link.label === 'Partisipan'
                    ? 'participants'
                    : link.label === 'Banner Slider'
                    ? 'banners'
                    : null
                const badgeCount = counts[countKey]

                return (
                  <NavLink
                    key={link.to}
                    to={link.to}
                    onClick={() => setMobileSidebarOpen(false)}
                    className={({ isActive }) =>
                      `admin-nav-item ${isActive ? 'active' : ''}`
                    }
                  >
                    <div className="flex items-center gap-2.5">
                      <IconComponent className="w-4 h-4 flex-shrink-0" />
                      <span>{link.label}</span>
                    </div>

                    {badgeCount > 0 && (
                      <span
                        className={`text-[11px] font-bold px-2 py-0.5 rounded-full ${
                          countKey === 'proposals' || countKey === 'payments'
                            ? 'bg-amber-100 text-amber-800 dark:bg-amber-950/70 dark:text-amber-300 border border-amber-300 dark:border-amber-800'
                            : 'bg-gray-100 dark:bg-gray-800 text-gray-600 dark:text-gray-300'
                        }`}
                      >
                        {badgeCount}
                      </span>
                    )}
                  </NavLink>
                )
              })}
            </nav>
          </div>

          {/* Sidebar Footer Info */}
          <div className="p-3 bg-[var(--brand-primary-light)] rounded-xl border border-[var(--brand-primary)]/20 space-y-1">
            <div className="flex items-center gap-2">
              <span className="w-2 h-2 rounded-full bg-[var(--brand-primary)] animate-pulse" />
              <span className="text-xs font-bold text-[var(--brand-primary)]">
                Sistem Sebaris Aktif
              </span>
            </div>
            <p className="text-[11px] text-gray-500">
              API REST & E-Voting Engine terhubung normal.
            </p>
          </div>
        </aside>

        {/* Backdrop for mobile sidebar */}
        {mobileSidebarOpen && (
          <div
            onClick={() => setMobileSidebarOpen(false)}
            className="md:hidden fixed inset-0 bg-black/40 z-40 backdrop-blur-xs"
          />
        )}

        {/* Content Outlet */}
        <main className="flex-1 p-4 sm:p-6 lg:p-8 overflow-y-auto">
          {pushSupported && !pushSubscribed && !pushBannerDismissed && (
            <div className="mb-4 rounded-2xl border border-[#CADDB8] dark:border-[#70B325]/35 bg-[#F4F9EE] dark:bg-[#70B325]/10 px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-xs font-black text-[#123E2A] dark:text-[#8FE032]">
                  Aktifkan Notifikasi Chrome di HP Admin
                </p>
                <p className="text-[11px] text-gray-600 dark:text-gray-300">
                  {isIosNonStandalone()
                    ? 'Di iPhone, tambahkan halaman ini ke Layar Utama (Add to Home Screen) lalu buka dari ikon untuk mengaktifkan notifikasi.'
                    : 'Dapatkan notif otomatis di HP saat ada vote baru atau bukti bayar masuk, meskipun Chrome sudah ditutup.'}
                </p>
                {pushFeedback.text && (
                  <p
                    className={`mt-1.5 text-[11px] font-bold leading-snug ${
                      pushFeedback.type === 'error'
                        ? 'text-red-600 dark:text-red-400'
                        : 'text-[#48781B] dark:text-[#8FE032]'
                    }`}
                  >
                    {pushFeedback.text}
                  </p>
                )}
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {!isIosNonStandalone() && (
                  <button
                    type="button"
                    disabled={pushBusy}
                    onClick={handleEnablePush}
                    className="min-h-[36px] px-3.5 py-1.5 rounded-xl bg-[#70B325] hover:bg-[#5F9A1E] text-white text-xs font-black cursor-pointer disabled:opacity-50"
                  >
                    {pushBusy ? 'Mengaktifkan...' : 'Aktifkan Sekarang'}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setPushBannerDismissed(true)
                    try {
                      sessionStorage.setItem('sebaris.push_banner_dismissed', '1')
                    } catch {}
                  }}
                  className="min-h-[36px] px-2.5 py-1.5 rounded-xl text-[11px] font-bold text-gray-500 hover:text-gray-800 dark:hover:text-white cursor-pointer"
                >
                  Nanti
                </button>
              </div>
            </div>
          )}
          <Outlet />
        </main>
      </div>
    </div>
  )
}
