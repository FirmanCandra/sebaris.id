import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { api, ApiError, resolveStorageUrl } from '../api/client'
import { useAuth } from '../auth/AuthProvider'
import {
  buildVoterWhatsAppNotificationUrl,
  decodeQrFromImageFile,
  decodeQrFromImageUrl,
  renderQrisDataUrl,
} from '../utils/qrisHelper'
import {
  IconBank,
  IconCheck,
  IconCheckCircle,
  IconClock,
  IconClose,
  IconEdit,
  IconExternal,
  IconEye,
  IconFileText,
  IconPlus,
  IconQrCode,
  IconSearch,
  IconTrash,
  IconUpload,
  IconWallet,
  IconWhatsApp,
  IconXCircle,
} from '../components/Icons'

const REJECT_PRESETS = [
  'Foto bukti transfer buram atau nominal tidak terbaca.',
  'Nominal yang ditransfer tidak sesuai dengan total tagihan.',
  'Dana belum masuk ke mutasi rekening atau QRIS kami.',
  'Bukti pembayaran yang diunggah bukan struk transaksi yang sah.',
]

function StatusPill({ status, paymentMethod }) {
  const isAutoGateway = paymentMethod === 'doku' || paymentMethod === 'ipaymu'
  const gwLabel = paymentMethod === 'ipaymu' ? 'iPaymu' : 'DOKU'
  switch (status) {
    case 'confirmed':
      return (
        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-black bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800/50">
          <IconCheckCircle className="w-3.5 h-3.5" />
          <span>{isAutoGateway ? `Lunas (Otomatis ${gwLabel})` : 'Disetujui'}</span>
        </span>
      )
    case 'waiting_approval':
      return (
        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-black bg-sky-100 text-sky-800 dark:bg-sky-950/60 dark:text-sky-300 border border-sky-200 dark:border-sky-800/50">
          <IconClock className="w-3.5 h-3.5" />
          <span>Menunggu Approval</span>
        </span>
      )
    case 'rejected':
      return (
        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-black bg-red-100 text-red-800 dark:bg-red-950/60 dark:text-red-300 border border-red-200 dark:border-red-800/50">
          <IconXCircle className="w-3.5 h-3.5" />
          <span>{isAutoGateway ? 'Gagal / Kedaluwarsa' : 'Ditolak'}</span>
        </span>
      )
    default:
      return (
        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-black bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300 border border-amber-200 dark:border-amber-800/50">
          <IconClock className="w-3.5 h-3.5" />
          <span>{isAutoGateway ? `Menunggu Bayar ${gwLabel}` : 'Belum Upload Bukti'}</span>
        </span>
      )
  }
}

export default function AdminPaymentsPage() {
  const { token } = useAuth()

  const [activeTab, setActiveTab] = useState('approvals') // 'approvals' | 'settings'
  const [toast, setToast] = useState({ type: 'success', text: '' })

  // ─── Tab 1: Approvals State ───────────────────────────────────────────────
  const [payments, setPayments] = useState([])
  const [counts, setCounts] = useState({
    all: 0,
    waiting_approval: 0,
    pending: 0,
    confirmed: 0,
    rejected: 0,
    confirmed_revenue: 0,
    confirmed_votes: 0,
  })
  const [filterLists, setFilterLists] = useState({ events: [], categories: [] })
  const [loadingList, setLoadingList] = useState(true)
  const [listError, setListError] = useState('')

  const [statusFilter, setStatusFilter] = useState('all')
  const [eventFilter, setEventFilter] = useState('')
  const hasAutoSelectedEventRef = useRef(false)
  const [categoryFilter, setCategoryFilter] = useState('')
  const [methodFilter, setMethodFilter] = useState('')
  const [searchInput, setSearchInput] = useState('')
  const [searchQuery, setSearchQuery] = useState('')
  const [page, setPage] = useState(1)
  const [meta, setMeta] = useState({ current_page: 1, last_page: 1, total: 0 })

  // Detail & Verification Modal
  const [selectedPayment, setSelectedPayment] = useState(null)
  const [rejectMode, setRejectMode] = useState(false)
  const [rejectReason, setRejectReason] = useState('')
  const [adjustMode, setAdjustMode] = useState(false)
  const [adjustPrice, setAdjustPrice] = useState('')
  const [adjustVotes, setAdjustVotes] = useState('')
  const [processingId, setProcessingId] = useState(null)

  // ─── Tab 2: Settings (QRIS & Bank Accounts) State ─────────────────────────
  const [loadingSettings, setLoadingSettings] = useState(true)
  const [qrisForm, setQrisForm] = useState({
    enabled: false,
    use_dynamic: true,
    static_payload: '',
    is_payload_valid: false,
    sample_dynamic_payload: null,
    image_url: null,
    merchant_name: '',
    nmid: '',
    payment_instructions: '',
  })
  const [qrisFile, setQrisFile] = useState(null)
  const [qrisPreview, setQrisPreview] = useState(null)
  const [qrisDecodeNotice, setQrisDecodeNotice] = useState('')
  const [sampleDynamicQrImg, setSampleDynamicQrImg] = useState(null)
  const [savingQris, setSavingQris] = useState(false)

  const [bankAccounts, setBankAccounts] = useState([])
  const [bankModalOpen, setBankModalOpen] = useState(false)
  const [editingBank, setEditingBank] = useState(null)
  const [bankForm, setBankForm] = useState({
    bank_name: '',
    account_number: '',
    account_name: '',
    is_active: true,
  })
  const [savingBank, setSavingBank] = useState(false)

  // Integrasi Otomatis (Fonnte WhatsApp & DOKU Payment Gateway)
  const [integrationsForm, setIntegrationsForm] = useState({
    fonnte_enabled: false,
    fonnte_token: '',
    has_fonnte_token: false,
    fonnte_token_masked: '',
    doku_enabled: false,
    doku_client_id: '',
    doku_secret_key: '',
    has_doku_secret_key: false,
    doku_secret_key_masked: '',
    doku_is_production: true,
    ipaymu_enabled: false,
    ipaymu_va: '',
    ipaymu_api_key: '',
    has_ipaymu_api_key: false,
    ipaymu_api_key_masked: '',
    ipaymu_is_production: true,
    fonnte_device_status: null,
  })
  const [savingIntegrations, setSavingIntegrations] = useState(false)
  const [testWaPhone, setTestWaPhone] = useState('')
  const [testingFonnte, setTestingFonnte] = useState(false)
  const [testingIpaymu, setTestingIpaymu] = useState(false)
  const [ipaymuTestResult, setIpaymuTestResult] = useState(null)
  const [syncingDoku, setSyncingDoku] = useState(false)
  const [sendingFonnteId, setSendingFonnteId] = useState(null)

  function showToast(text, type = 'success') {
    setToast({ text, type })
    setTimeout(() => setToast({ text: '', type: 'success' }), 4000)
  }

  async function handleSaveIntegrations(e) {
    e.preventDefault()
    setSavingIntegrations(true)
    try {
      const payload = {
        fonnte_enabled: integrationsForm.fonnte_enabled,
        doku_enabled: integrationsForm.doku_enabled,
        doku_client_id: integrationsForm.doku_client_id.trim(),
        doku_is_production: integrationsForm.doku_is_production,
        ipaymu_enabled: integrationsForm.ipaymu_enabled,
        ipaymu_va: integrationsForm.ipaymu_va.trim(),
        ipaymu_is_production: integrationsForm.ipaymu_is_production,
      }
      if (integrationsForm.fonnte_token.trim()) {
        payload.fonnte_token = integrationsForm.fonnte_token.trim()
      }
      if (integrationsForm.doku_secret_key.trim()) {
        payload.doku_secret_key = integrationsForm.doku_secret_key.trim()
      }
      if (integrationsForm.ipaymu_api_key.trim()) {
        payload.ipaymu_api_key = integrationsForm.ipaymu_api_key.trim()
      }

      const res = await api('/admin/payment-settings/integrations', {
        method: 'POST',
        token,
        body: payload,
      })
      if (res.integrations) {
        setIntegrationsForm((prev) => ({
          ...prev,
          fonnte_enabled: Boolean(res.integrations.fonnte_enabled),
          has_fonnte_token: Boolean(res.integrations.has_fonnte_token),
          fonnte_token_masked: res.integrations.fonnte_token_masked || '',
          fonnte_token: '',
          doku_enabled: Boolean(res.integrations.doku_enabled),
          doku_client_id: res.integrations.doku_client_id || '',
          has_doku_secret_key: Boolean(res.integrations.has_doku_secret_key),
          doku_secret_key_masked: res.integrations.doku_secret_key_masked || '',
          doku_secret_key: '',
          doku_is_production: Boolean(res.integrations.doku_is_production),
          ipaymu_enabled: Boolean(res.integrations.ipaymu_enabled),
          ipaymu_va: res.integrations.ipaymu_va || '',
          has_ipaymu_api_key: Boolean(res.integrations.has_ipaymu_api_key),
          ipaymu_api_key_masked: res.integrations.ipaymu_api_key_masked || '',
          ipaymu_api_key: '',
          ipaymu_is_production: res.integrations.ipaymu_is_production !== undefined ? Boolean(res.integrations.ipaymu_is_production) : true,
          fonnte_device_status: res.integrations.fonnte_device_status || null,
        }))
      }
      showToast(res.message || 'Pengaturan integrasi berhasil disimpan.')
    } catch (err) {
      showToast(err.message || 'Gagal menyimpan pengaturan integrasi.', 'error')
    } finally {
      setSavingIntegrations(false)
    }
  }

  async function handleTestFonnte() {
    if (!testWaPhone.trim()) {
      showToast('Masukkan nomor WhatsApp tujuan terlebih dahulu (contoh: 081234567890).', 'error')
      return
    }
    setTestingFonnte(true)
    try {
      const res = await api('/admin/payment-settings/test-fonnte', {
        method: 'POST',
        token,
        body: {
          target_phone: testWaPhone.trim(),
          ...(integrationsForm.fonnte_token.trim() ? { token: integrationsForm.fonnte_token.trim() } : {}),
        },
      })
      if (res.integrations) {
        setIntegrationsForm((prev) => ({
          ...prev,
          fonnte_enabled: Boolean(res.integrations.fonnte_enabled),
          has_fonnte_token: Boolean(res.integrations.has_fonnte_token),
          fonnte_token_masked: res.integrations.fonnte_token_masked || '',
          fonnte_token: '',
          fonnte_device_status: res.integrations.fonnte_device_status || null,
        }))
      }
      showToast(res.message || 'Pesan uji coba WhatsApp berhasil dikirim!')
    } catch (err) {
      showToast(err.message || 'Gagal mengirim pesan uji coba WhatsApp.', 'error')
    } finally {
      setTestingFonnte(false)
    }
  }

  async function handleTestIpaymu() {
    setTestingIpaymu(true)
    setIpaymuTestResult(null)
    try {
      const res = await api('/admin/payment-settings/test-ipaymu', {
        method: 'POST',
        token,
        body: {
          ...(integrationsForm.ipaymu_va.trim() ? { va: integrationsForm.ipaymu_va.trim() } : {}),
          ...(integrationsForm.ipaymu_api_key.trim() ? { api_key: integrationsForm.ipaymu_api_key.trim() } : {}),
          is_production: integrationsForm.ipaymu_is_production,
        },
      })
      setIpaymuTestResult(res)
      showToast(res.message || 'Tes koneksi iPaymu selesai.', res.ip_whitelisted ? 'success' : 'error')
    } catch (err) {
      setIpaymuTestResult({ credentials_valid: false, ip_whitelisted: false, message: err.message })
      showToast(err.message || 'Gagal menguji koneksi iPaymu.', 'error')
    } finally {
      setTestingIpaymu(false)
    }
  }

  async function handleResendFonnteWa(payment) {
    if (!payment?.id) return
    setSendingFonnteId(payment.id)
    try {
      const res = await api(`/admin/payments/${payment.id}/send-wa`, {
        method: 'POST',
        token,
      })
      showToast(res.message || 'E-Receipt WhatsApp berhasil dikirim via Fonnte!')
    } catch (err) {
      showToast(err.message || 'Gagal mengirim E-Receipt WhatsApp via Fonnte.', 'error')
    } finally {
      setSendingFonnteId(null)
    }
  }

  async function handleSyncDoku() {
    setSyncingDoku(true)
    try {
      const res = await api('/admin/payments/sync-doku', {
        method: 'POST',
        token,
        body: categoryFilter ? { category_id: Number(categoryFilter) } : {},
      })
      showToast(res.message || 'Sinkronisasi DOKU selesai.')
      loadPayments()
    } catch (err) {
      showToast(err.message || 'Gagal menyinkronkan status DOKU.', 'error')
    } finally {
      setSyncingDoku(false)
    }
  }

  const loadPayments = useCallback(async (silent = false) => {
    if (!token) return
    if (!silent) {
      setLoadingList(true)
      setListError('')
    }
    try {
      const params = new URLSearchParams({ page: String(page), status: statusFilter })
      if (eventFilter) params.set('event_id', eventFilter)
      if (categoryFilter) params.set('category_id', categoryFilter)
      if (methodFilter) params.set('payment_method', methodFilter)
      if (searchQuery.trim()) params.set('search', searchQuery.trim())

      const res = await api(`/admin/payments?${params.toString()}`, { token })
      setPayments(res.data || [])
      if (res.counts) setCounts(res.counts)
      if (res.meta) setMeta(res.meta)
      if (res.filters) {
        setFilterLists(res.filters)
        if (!hasAutoSelectedEventRef.current && !eventFilter && Array.isArray(res.filters.events) && res.filters.events.length > 0) {
          hasAutoSelectedEventRef.current = true
          const preferredEvent = res.filters.events.find((ev) => ev.is_ongoing) || res.filters.events[0]
          if (preferredEvent?.id) {
            setEventFilter(String(preferredEvent.id))
          }
        }
      }
    } catch (err) {
      if (!silent) {
        setListError(err.message || 'Gagal memuat daftar pembayaran.')
      }
    } finally {
      if (!silent) {
        setLoadingList(false)
      }
    }
  }, [token, page, statusFilter, eventFilter, categoryFilter, methodFilter, searchQuery])

  // Auto-refresh payments silently every 12s while viewing Approvals tab + listen for live vote events
  useEffect(() => {
    if (!token || activeTab !== 'approvals') return
    const timer = setInterval(() => {
      loadPayments(true)
    }, 12000)
    const onNewVote = () => loadPayments(true)
    window.addEventListener('sebaris:new-vote-confirmed', onNewVote)
    return () => {
      clearInterval(timer)
      window.removeEventListener('sebaris:new-vote-confirmed', onNewVote)
    }
  }, [token, activeTab, loadPayments])

  const loadSettings = useCallback(async () => {
    if (!token) return
    setLoadingSettings(true)
    try {
      const res = await api('/admin/payment-settings', { token })
      if (res.qris) {
        const loadedStatic = res.qris.static_payload || ''
        setQrisForm({
          enabled: Boolean(res.qris.enabled),
          use_dynamic: res.qris.use_dynamic !== undefined ? Boolean(res.qris.use_dynamic) : true,
          static_payload: loadedStatic,
          is_payload_valid: Boolean(res.qris.is_payload_valid),
          sample_dynamic_payload: res.qris.sample_dynamic_payload || null,
          image_url: res.qris.image_url || null,
          merchant_name: res.qris.merchant_name || '',
          nmid: res.qris.nmid || '',
          payment_instructions: res.qris.payment_instructions || '',
        })

        // Auto-extract QR string if an image was previously uploaded without static_payload
        if (!loadedStatic && res.qris.image_url) {
          decodeQrFromImageUrl(resolveStorageUrl(res.qris.image_url)).then((decoded) => {
            if (decoded) {
              setQrisForm((prev) =>
                prev.static_payload
                  ? prev
                  : { ...prev, use_dynamic: true, static_payload: decoded }
              )
              setQrisDecodeNotice(
                'Kode QRIS terdeteksi otomatis dari poster yang sudah terunggah! Klik Simpan Pengaturan QRIS untuk mengunci nominal otomatis.'
              )
            }
          })
        }
      }
      setBankAccounts(res.bank_accounts || [])
      if (res.integrations) {
        setIntegrationsForm((prev) => ({
          ...prev,
          fonnte_enabled: Boolean(res.integrations.fonnte_enabled),
          has_fonnte_token: Boolean(res.integrations.has_fonnte_token),
          fonnte_token_masked: res.integrations.fonnte_token_masked || '',
          fonnte_token: '',
          doku_enabled: Boolean(res.integrations.doku_enabled),
          doku_client_id: res.integrations.doku_client_id || '',
          has_doku_secret_key: Boolean(res.integrations.has_doku_secret_key),
          doku_secret_key_masked: res.integrations.doku_secret_key_masked || '',
          doku_secret_key: '',
          doku_is_production: res.integrations.doku_is_production !== undefined ? Boolean(res.integrations.doku_is_production) : true,
          ipaymu_enabled: Boolean(res.integrations.ipaymu_enabled),
          ipaymu_va: res.integrations.ipaymu_va || '',
          has_ipaymu_api_key: Boolean(res.integrations.has_ipaymu_api_key),
          ipaymu_api_key_masked: res.integrations.ipaymu_api_key_masked || '',
          ipaymu_api_key: '',
          ipaymu_is_production: res.integrations.ipaymu_is_production !== undefined ? Boolean(res.integrations.ipaymu_is_production) : true,
          fonnte_device_status: res.integrations.fonnte_device_status || null,
        }))
      }
    } catch (err) {
      showToast(err.message || 'Gagal memuat pengaturan rekening & QRIS.', 'error')
    } finally {
      setLoadingSettings(false)
    }
  }, [token])

  useEffect(() => {
    loadPayments()
  }, [loadPayments])

  useEffect(() => {
    loadSettings()
  }, [loadSettings])

  // Escape key closes open modals
  useEffect(() => {
    const onKeyDown = (e) => {
      if (e.key !== 'Escape') return
      if (bankModalOpen) setBankModalOpen(false)
      else if (selectedPayment) {
        setSelectedPayment(null)
        setRejectMode(false)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [bankModalOpen, selectedPayment])

  // Cleanup blob preview for QRIS
  useEffect(() => {
    return () => {
      if (qrisPreview) URL.revokeObjectURL(qrisPreview)
    }
  }, [qrisPreview])

  // Render live sample Dynamic QRIS preview (Rp 50.000) for admin scan test
  useEffect(() => {
    let active = true
    if (!qrisForm.use_dynamic || !qrisForm.sample_dynamic_payload) {
      setSampleDynamicQrImg(null)
      return
    }
    renderQrisDataUrl(qrisForm.sample_dynamic_payload, 400)
      .then((url) => {
        if (active) setSampleDynamicQrImg(url)
      })
      .catch(() => {
        if (active) setSampleDynamicQrImg(null)
      })
    return () => {
      active = false
    }
  }, [qrisForm.use_dynamic, qrisForm.sample_dynamic_payload])

  const filteredCategories = useMemo(() => {
    if (!eventFilter) return filterLists.categories || []
    return (filterLists.categories || []).filter((c) => String(c.event_id) === String(eventFilter))
  }, [filterLists.categories, eventFilter])

  async function handleApprovePayment(payment) {
    if (!payment || processingId) return
    setProcessingId(payment.id)
    try {
      const res = await api(`/admin/payments/${payment.id}/approve`, {
        method: 'POST',
        token,
      })
      showToast(res.message || 'Pembayaran berhasil disetujui!')
      if (res.data) {
        setSelectedPayment(res.data)
      }
      setRejectMode(false)
      await loadPayments()
    } catch (err) {
      showToast(err.message || 'Gagal menyetujui pembayaran.', 'error')
    } finally {
      setProcessingId(null)
    }
  }

  async function handleRejectPayment(e) {
    e.preventDefault()
    if (!selectedPayment || processingId) return
    if (!rejectReason.trim()) {
      showToast('Isi alasan penolakan terlebih dahulu.', 'error')
      return
    }
    setProcessingId(selectedPayment.id)
    try {
      const res = await api(`/admin/payments/${selectedPayment.id}/reject`, {
        method: 'POST',
        token,
        body: { rejection_reason: rejectReason.trim() },
      })
      showToast(res.message || 'Pembayaran ditolak.')
      if (res.data) {
        setSelectedPayment(res.data)
      }
      setRejectMode(false)
      setRejectReason('')
      await loadPayments()
    } catch (err) {
      showToast(err.message || 'Gagal menolak pembayaran.', 'error')
    } finally {
      setProcessingId(null)
    }
  }

  function openAdjustMode(payment) {
    if (!payment) return
    setAdjustPrice(String(payment.total_price || ''))
    setAdjustVotes(String(payment.vote_amount || ''))
    setAdjustMode(true)
    setRejectMode(false)
  }

  async function handleAdjustPayment(e) {
    e.preventDefault()
    if (!selectedPayment || processingId) return
    const nextPrice = parseInt(adjustPrice, 10)
    const nextVotes = parseInt(adjustVotes, 10)
    if (!nextPrice || nextPrice < 100 || !nextVotes || nextVotes < 1) {
      showToast('Masukkan nominal (minimal Rp 100) dan jumlah suara (minimal 1) yang valid.', 'error')
      return
    }
    setProcessingId(selectedPayment.id)
    try {
      const res = await api(`/admin/payments/${selectedPayment.id}/adjust`, {
        method: 'POST',
        token,
        body: {
          total_price: nextPrice,
          vote_amount: nextVotes,
        },
      })
      showToast(res.message || 'Nominal & jumlah suara berhasil disesuaikan!')
      if (res.data) {
        setSelectedPayment(res.data)
      }
      setAdjustMode(false)
      await loadPayments()
    } catch (err) {
      showToast(err.message || 'Gagal menyesuaikan nominal transaksi.', 'error')
    } finally {
      setProcessingId(null)
    }
  }

  async function handleQrisFileChange(e) {
    const file = e.target.files?.[0]
    if (!file) return
    if (file.size > 5 * 1024 * 1024) {
      showToast('Ukuran gambar QRIS maksimal 5 MB.', 'error')
      return
    }
    setQrisFile(file)
    setQrisDecodeNotice('Membaca data kode QRIS dari gambar...')
    if (qrisPreview) URL.revokeObjectURL(qrisPreview)
    setQrisPreview(URL.createObjectURL(file))
    setQrisForm((prev) => ({ ...prev, enabled: true, static_payload: '' }))

    try {
      const decodedPayload = await decodeQrFromImageFile(file)
      if (decodedPayload) {
        setQrisForm((prev) => ({
          ...prev,
          enabled: true,
          use_dynamic: true,
          static_payload: decodedPayload,
        }))
        setQrisDecodeNotice(
          'Kode QRIS berhasil terbaca otomatis dari gambar! Klik Simpan Pengaturan QRIS untuk mengaktifkan nominal otomatis.'
        )
      } else {
        setQrisForm((prev) => ({
          ...prev,
          use_dynamic: false,
          static_payload: '',
        }))
        setQrisDecodeNotice(
          'Kode QR tidak terbaca otomatis dari gambar ini (akan tampil sebagai QRIS statis). Unggah gambar QRIS asli yang tajam atau tempel string 000201... jika ingin nominal otomatis.'
        )
      }
    } catch {
      setQrisDecodeNotice('')
    }
  }

  async function handleSaveQris(e) {
    e.preventDefault()
    setSavingQris(true)
    try {
      const fd = new FormData()
      if (qrisFile) fd.append('qris_image', qrisFile)
      fd.append('qris_enabled', qrisForm.enabled ? '1' : '0')
      fd.append('qris_use_dynamic', qrisForm.use_dynamic ? '1' : '0')
      fd.append('qris_static_payload', qrisForm.static_payload || '')
      fd.append('qris_merchant_name', qrisForm.merchant_name || '')
      fd.append('qris_nmid', qrisForm.nmid || '')
      fd.append('payment_instructions', qrisForm.payment_instructions || '')

      const res = await api('/admin/payment-settings/qris', {
        method: 'POST',
        token,
        body: fd,
      })

      setQrisFile(null)
      setQrisDecodeNotice('')
      if (qrisPreview) {
        URL.revokeObjectURL(qrisPreview)
        setQrisPreview(null)
      }
      if (res.qris) {
        const loadedStatic = res.qris.static_payload || ''
        setQrisForm({
          enabled: Boolean(res.qris.enabled),
          use_dynamic: res.qris.use_dynamic !== undefined ? Boolean(res.qris.use_dynamic) : true,
          static_payload: loadedStatic,
          is_payload_valid: Boolean(res.qris.is_payload_valid),
          sample_dynamic_payload: res.qris.sample_dynamic_payload || null,
          image_url: res.qris.image_url || null,
          merchant_name: res.qris.merchant_name || '',
          nmid: res.qris.nmid || '',
          payment_instructions: res.qris.payment_instructions || '',
        })

        // Auto-extract QR string if an image was previously uploaded without static_payload
        if (!loadedStatic && res.qris.image_url) {
          decodeQrFromImageUrl(resolveStorageUrl(res.qris.image_url)).then((decoded) => {
            if (decoded) {
              setQrisForm((prev) =>
                prev.static_payload
                  ? prev
                  : { ...prev, use_dynamic: true, static_payload: decoded }
              )
              setQrisDecodeNotice(
                'Kode QRIS terdeteksi otomatis dari poster yang sudah terunggah! Klik Simpan Pengaturan QRIS untuk mengunci nominal otomatis.'
              )
            }
          })
        }
      }
      showToast(res.message || 'Pengaturan QRIS berhasil disimpan.')
    } catch (err) {
      if (err instanceof ApiError) {
        const firstErr = Object.values(err.errors || {})[0]
        showToast(Array.isArray(firstErr) ? firstErr[0] : err.message, 'error')
      } else {
        showToast(err.message || 'Gagal menyimpan pengaturan QRIS.', 'error')
      }
    } finally {
      setSavingQris(false)
    }
  }

  async function handleDeleteQrisImage() {
    if (!window.confirm('Hapus gambar poster QRIS yang diunggah?')) return
    setSavingQris(true)
    try {
      const res = await api('/admin/payment-settings/qris-image', { method: 'DELETE', token })
      if (res?.qris) {
        setQrisForm({
          enabled: Boolean(res.qris.enabled),
          use_dynamic: res.qris.use_dynamic !== undefined ? Boolean(res.qris.use_dynamic) : true,
          static_payload: res.qris.static_payload || '',
          is_payload_valid: Boolean(res.qris.is_payload_valid),
          sample_dynamic_payload: res.qris.sample_dynamic_payload || null,
          image_url: res.qris.image_url || null,
          merchant_name: res.qris.merchant_name || '',
          nmid: res.qris.nmid || '',
          payment_instructions: res.qris.payment_instructions || '',
        })
      } else {
        setQrisForm((prev) => ({ ...prev, image_url: null }))
      }
      setQrisFile(null)
      setQrisPreview(null)
      showToast(res?.message || 'Gambar QRIS dihapus.')
    } catch (err) {
      showToast(err.message || 'Gagal menghapus gambar QRIS.', 'error')
    } finally {
      setSavingQris(false)
    }
  }

  function openCreateBank() {
    setEditingBank(null)
    setBankForm({ bank_name: '', account_number: '', account_name: '', is_active: true })
    setBankModalOpen(true)
  }

  function openEditBank(bank) {
    setEditingBank(bank)
    setBankForm({
      bank_name: bank.bank_name || '',
      account_number: bank.account_number || '',
      account_name: bank.account_name || '',
      is_active: Boolean(bank.is_active),
    })
    setBankModalOpen(true)
  }

  async function handleSaveBank(e) {
    e.preventDefault()
    setSavingBank(true)
    try {
      if (editingBank) {
        await api(`/admin/bank-accounts/${editingBank.id}`, {
          method: 'PUT',
          token,
          body: bankForm,
        })
        showToast('Rekening bank berhasil diperbarui.')
      } else {
        await api('/admin/bank-accounts', {
          method: 'POST',
          token,
          body: bankForm,
        })
        showToast('Rekening bank baru ditambahkan.')
      }
      setBankModalOpen(false)
      await loadSettings()
    } catch (err) {
      showToast(err.message || 'Gagal menyimpan rekening bank.', 'error')
    } finally {
      setSavingBank(false)
    }
  }

  async function handleToggleBankActive(bank) {
    try {
      await api(`/admin/bank-accounts/${bank.id}`, {
        method: 'PUT',
        token,
        body: { is_active: !bank.is_active },
      })
      showToast(`Rekening ${bank.bank_name} ${!bank.is_active ? 'diaktifkan' : 'dinonaktifkan'}.`)
      await loadSettings()
    } catch (err) {
      showToast(err.message || 'Gagal mengubah status rekening.', 'error')
    }
  }

  async function handleDeleteBank(bank) {
    if (!window.confirm(`Hapus rekening ${bank.bank_name} (${bank.account_number})?`)) return
    try {
      await api(`/admin/bank-accounts/${bank.id}`, { method: 'DELETE', token })
      showToast('Rekening bank dihapus.')
      await loadSettings()
    } catch (err) {
      showToast(err.message || 'Gagal menghapus rekening.', 'error')
    }
  }

  const displayedQrisSrc = qrisPreview || (qrisForm.image_url ? resolveStorageUrl(qrisForm.image_url) : null)

  return (
    <div className="max-w-7xl mx-auto space-y-6">
      {/* Toast Notification */}
      {toast.text && (
        <div
          className={`p-4 rounded-2xl text-white font-bold text-xs shadow-lg flex items-center justify-between animate-fadeIn ${
            toast.type === 'error' ? 'bg-red-600' : 'bg-[#70B325]'
          }`}
        >
          <span>{toast.text}</span>
          <button type="button" onClick={() => setToast({ text: '', type: 'success' })} className="cursor-pointer p-1">
            <IconClose className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Header + Tab Switcher */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-4 border-b border-[var(--neutral-border)]">
        <div>
          <h1 className="text-2xl sm:text-3xl font-extrabold text-[var(--neutral-text-main)] tracking-tight">
            Pembayaran Manual &amp; QRIS
          </h1>
          <p className="text-xs sm:text-sm text-gray-500 dark:text-gray-400 mt-1">
            Verifikasi bukti transfer pemilih secara manual serta atur rekening bank dan gambar QRIS resmi.
          </p>
        </div>

        <div className="flex items-center gap-2 p-1 bg-[var(--neutral-surface)] border border-[var(--neutral-border)] rounded-2xl self-start md:self-auto">
          <button
            type="button"
            onClick={() => setActiveTab('approvals')}
            className={`min-h-[42px] px-4 py-2 rounded-xl text-xs font-extrabold flex items-center gap-2 cursor-pointer transition-all ${
              activeTab === 'approvals'
                ? 'bg-[var(--brand-primary)] text-white shadow-xs'
                : 'text-gray-600 dark:text-gray-300 hover:text-[var(--neutral-text-main)]'
            }`}
          >
            <IconCheckCircle className="w-4 h-4" />
            <span>Verifikasi Pembayaran</span>
            {counts.waiting_approval > 0 && (
              <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-amber-400 text-amber-950">
                {counts.waiting_approval}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('settings')}
            className={`min-h-[42px] px-4 py-2 rounded-xl text-xs font-extrabold flex items-center gap-2 cursor-pointer transition-all ${
              activeTab === 'settings'
                ? 'bg-[var(--brand-primary)] text-white shadow-xs'
                : 'text-gray-600 dark:text-gray-300 hover:text-[var(--neutral-text-main)]'
            }`}
          >
            <IconWallet className="w-4 h-4" />
            <span>Rekening Bank &amp; QRIS</span>
          </button>
        </div>
      </div>

      {/* =================================================================== */}
      {/* TAB 1: ANTREAN VERIFIKASI PEMBAYARAN MANUAL                        */}
      {/* =================================================================== */}
      {activeTab === 'approvals' && (
        <div className="space-y-6">
          {/* Per-Event Scope Selector (Above KPI so stats & money never mix) */}
          {(filterLists.events || []).length > 0 && (
            <div className="bg-[var(--neutral-surface)] border border-[var(--neutral-border)] rounded-2xl p-3.5 sm:p-4 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="text-[11px] font-black uppercase tracking-wider text-gray-500 dark:text-gray-400 block">
                    Pilih Event (Data &amp; Uang Terpisah Per Event)
                  </span>
                  <span className="text-xs font-extrabold text-[var(--neutral-text-main)]">
                    {eventFilter
                      ? (filterLists.events || []).find((ev) => String(ev.id) === String(eventFilter))?.name || 'Event Terpilih'
                      : 'Semua Event (Gabungan)'}
                  </span>
                </div>
                {eventFilter && (
                  <button
                    type="button"
                    onClick={() => {
                      hasAutoSelectedEventRef.current = true
                      setEventFilter('')
                      setCategoryFilter('')
                      setPage(1)
                    }}
                    className="text-[11px] font-bold text-[var(--brand-primary)] hover:underline cursor-pointer"
                  >
                    Tampilkan Semua Event
                  </button>
                )}
              </div>

              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => {
                    hasAutoSelectedEventRef.current = true
                    setEventFilter('')
                    setCategoryFilter('')
                    setPage(1)
                  }}
                  className={`min-h-[38px] px-3.5 py-1.5 rounded-xl text-xs font-extrabold cursor-pointer inline-flex items-center gap-2 transition-all ${
                    eventFilter === ''
                      ? 'bg-[#123E2A] text-white shadow-2xs'
                      : 'bg-[var(--neutral-bg)] text-gray-600 dark:text-gray-300 border border-[var(--neutral-border)] hover:border-[#70B325]'
                  }`}
                >
                  <span>Semua Event</span>
                  {(filterLists.events || []).reduce((acc, ev) => acc + Number(ev.waiting_approval_count || 0), 0) > 0 && (
                    <span className="px-1.5 py-0.5 rounded-full text-[10px] font-black bg-amber-400 text-amber-950">
                      {(filterLists.events || []).reduce((acc, ev) => acc + Number(ev.waiting_approval_count || 0), 0)}
                    </span>
                  )}
                </button>

                {(filterLists.events || []).map((ev) => {
                  const isActive = String(eventFilter) === String(ev.id)
                  const waitCnt = Number(ev.waiting_approval_count || 0)
                  return (
                    <button
                      key={ev.id}
                      type="button"
                      onClick={() => {
                        hasAutoSelectedEventRef.current = true
                        setEventFilter(String(ev.id))
                        setCategoryFilter('')
                        setPage(1)
                      }}
                      className={`min-h-[38px] px-3.5 py-1.5 rounded-xl text-xs font-extrabold cursor-pointer inline-flex items-center gap-2 transition-all ${
                        isActive
                          ? 'bg-[#70B325] text-white shadow-2xs'
                          : 'bg-[var(--neutral-bg)] text-gray-700 dark:text-gray-200 border border-[var(--neutral-border)] hover:border-[#70B325]'
                      }`}
                    >
                      <span
                        className={`w-2 h-2 rounded-full shrink-0 ${
                          ev.is_ongoing
                            ? isActive
                              ? 'bg-white'
                              : 'bg-[#70B325]'
                            : isActive
                            ? 'bg-white/60'
                            : 'bg-gray-400'
                        }`}
                      />
                      <span className="truncate max-w-[220px] sm:max-w-xs">{ev.name}</span>
                      <span
                        className={`px-1.5 py-0.5 rounded-md text-[10px] font-bold shrink-0 ${
                          isActive
                            ? 'bg-white/20 text-white'
                            : ev.is_ongoing
                            ? 'bg-[#E9F4DE] text-[#48781B] dark:bg-[#70B325]/20 dark:text-[#8FE032]'
                            : 'bg-gray-200/80 text-gray-600 dark:bg-white/10 dark:text-gray-400'
                        }`}
                      >
                        {ev.is_ongoing ? 'Berlangsung' : 'Selesai'}
                      </span>
                      {waitCnt > 0 && (
                        <span className="px-1.5 py-0.5 rounded-full text-[10px] font-black bg-amber-400 text-amber-950 shrink-0">
                          {waitCnt}
                        </span>
                      )}
                    </button>
                  )
                })}
              </div>
            </div>
          )}

          {/* KPI Summary Strip */}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3 sm:gap-4">
            <div className="bg-[var(--neutral-surface)] border border-[var(--neutral-border)] rounded-2xl p-4">
              <span className="text-[10px] font-extrabold uppercase tracking-wider text-gray-400 block">
                Menunggu Approval
              </span>
              <span className={`text-2xl font-black mt-1 block ${counts.waiting_approval > 0 ? 'text-sky-600 dark:text-sky-400' : 'text-[var(--neutral-text-main)]'}`}>
                {counts.waiting_approval}
              </span>
              <span className="text-[11px] text-gray-400">sudah upload bukti</span>
            </div>

            <div className="bg-[var(--neutral-surface)] border border-[var(--neutral-border)] rounded-2xl p-4">
              <span className="text-[10px] font-extrabold uppercase tracking-wider text-gray-400 block">
                Belum Upload Bukti
              </span>
              <span className="text-2xl font-black mt-1 block text-amber-600 dark:text-amber-400">
                {counts.pending}
              </span>
              <span className="text-[11px] text-gray-400">pesanan tertunda</span>
            </div>

            <div className="bg-[var(--neutral-surface)] border border-[var(--neutral-border)] rounded-2xl p-4">
              <span className="text-[10px] font-extrabold uppercase tracking-wider text-gray-400 block">
                Disetujui
              </span>
              <span className="text-2xl font-black mt-1 block text-[#70B325]">
                {counts.confirmed}
              </span>
              <span className="text-[11px] text-gray-400">
                {Number(counts.confirmed_votes || 0).toLocaleString('id-ID')} suara masuk
              </span>
            </div>

            <div className="bg-[var(--neutral-surface)] border border-[var(--neutral-border)] rounded-2xl p-4">
              <span className="text-[10px] font-extrabold uppercase tracking-wider text-gray-400 block">
                Ditolak
              </span>
              <span className="text-2xl font-black mt-1 block text-red-600 dark:text-red-400">
                {counts.rejected}
              </span>
              <span className="text-[11px] text-gray-400">perlu upload ulang</span>
            </div>

            <div className="col-span-2 sm:col-span-1 bg-[var(--neutral-surface)] border border-[var(--neutral-border)] rounded-2xl p-4">
              <span className="text-[10px] font-extrabold uppercase tracking-wider text-gray-400 block">
                Revenue Terverifikasi
              </span>
              <span className="text-lg sm:text-xl font-black mt-1 block text-[var(--neutral-text-main)]">
                Rp {Number(counts.confirmed_revenue || 0).toLocaleString('id-ID')}
              </span>
              <span className="text-[11px] text-gray-400">
                {eventFilter ? 'total disetujui event ini' : 'total disetujui semua event'}
              </span>
            </div>
          </div>

          {/* Filter & Search Bar */}
          <div className="bg-[var(--neutral-surface)] border border-[var(--neutral-border)] rounded-2xl p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                {[
                  { key: 'all', label: `Semua (${counts.all})` },
                  { key: 'waiting_approval', label: `Menunggu Approval (${counts.waiting_approval})` },
                  { key: 'pending', label: `Belum Bayar (${counts.pending})` },
                  { key: 'confirmed', label: `Disetujui (${counts.confirmed})` },
                  { key: 'rejected', label: `Ditolak (${counts.rejected})` },
                ].map((tab) => (
                  <button
                    key={tab.key}
                    type="button"
                    onClick={() => {
                      setStatusFilter(tab.key)
                      setPage(1)
                    }}
                    className={`min-h-[38px] px-3.5 py-1.5 rounded-xl text-xs font-bold cursor-pointer transition-colors ${
                      statusFilter === tab.key
                        ? 'bg-[#70B325] text-white shadow-2xs'
                        : 'bg-[var(--neutral-bg)] text-gray-600 dark:text-gray-300 border border-[var(--neutral-border)] hover:border-[#70B325]'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              <button
                type="button"
                disabled={syncingDoku}
                onClick={handleSyncDoku}
                className="min-h-[38px] px-3.5 py-1.5 rounded-xl text-xs font-extrabold cursor-pointer bg-[#F4F9EE] dark:bg-[#70B325]/15 text-[#48781B] dark:text-[#8FE032] border border-[#CADDB8] dark:border-[#70B325]/30 hover:bg-[#E7F3DC] disabled:opacity-60 transition-colors"
              >
                {syncingDoku ? 'Menyinkronkan Gateway...' : 'Sinkronkan Gateway Otomatis'}
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <select
                value={categoryFilter}
                onChange={(e) => {
                  setCategoryFilter(e.target.value)
                  setPage(1)
                }}
                className="h-10 px-3 text-xs font-semibold bg-[var(--neutral-bg)] border border-[var(--neutral-border)] rounded-xl text-[var(--neutral-text-main)] focus:border-[var(--brand-primary)] focus:outline-none"
              >
                <option value="">Semua Kategori</option>
                {filteredCategories.map((cat) => (
                  <option key={cat.id} value={cat.id}>{cat.name}</option>
                ))}
              </select>

              <select
                value={methodFilter}
                onChange={(e) => {
                  setMethodFilter(e.target.value)
                  setPage(1)
                }}
                className="h-10 px-3 text-xs font-semibold bg-[var(--neutral-bg)] border border-[var(--neutral-border)] rounded-xl text-[var(--neutral-text-main)] focus:border-[var(--brand-primary)] focus:outline-none"
              >
                <option value="">Semua Metode</option>
                <option value="ipaymu">iPaymu (Otomatis)</option>
                <option value="doku">DOKU (Otomatis)</option>
                <option value="bank_transfer">Transfer Bank</option>
                <option value="qris">QRIS</option>
              </select>

              <form
                onSubmit={(e) => {
                  e.preventDefault()
                  setSearchQuery(searchInput)
                  setPage(1)
                }}
                className="flex gap-1.5"
              >
                <div className="relative flex-1">
                  <IconSearch className="w-3.5 h-3.5 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={searchInput}
                    onChange={(e) => setSearchInput(e.target.value)}
                    placeholder="Order ID / Nama / Kontak..."
                    className="w-full h-10 pl-8 pr-3 text-xs bg-[var(--neutral-bg)] border border-[var(--neutral-border)] rounded-xl text-[var(--neutral-text-main)] focus:border-[var(--brand-primary)] focus:outline-none"
                  />
                </div>
                <button type="submit" className="btn-primary text-xs px-3.5 h-10 min-h-0">
                  Cari
                </button>
              </form>
            </div>
          </div>

          {/* List / Table Container */}
          <div className="bg-[var(--neutral-surface)] border border-[var(--neutral-border)] rounded-2xl shadow-[var(--shadow-subtle)] overflow-hidden">
            {loadingList ? (
              <div className="p-12 text-center text-gray-400 space-y-2">
                <div className="w-7 h-7 border-3 border-[var(--brand-primary)] border-t-transparent rounded-full animate-spin mx-auto" />
                <p className="text-xs font-semibold">Memuat daftar transaksi pembayaran...</p>
              </div>
            ) : listError ? (
              <div className="p-10 text-center space-y-3">
                <p className="text-xs font-bold text-red-600">{listError}</p>
                <button type="button" onClick={loadPayments} className="btn-primary text-xs px-4 py-2">
                  Coba Muat Ulang
                </button>
              </div>
            ) : payments.length === 0 ? (
              <div className="p-12 text-center text-gray-400 space-y-2">
                <IconWallet className="w-9 h-9 mx-auto opacity-30" />
                <p className="text-sm font-bold text-gray-500">Tidak ada transaksi pembayaran</p>
                <p className="text-xs">
                  {statusFilter === 'waiting_approval'
                    ? 'Semua bukti pembayaran yang masuk sudah selesai diverifikasi.'
                    : 'Transaksi vote berbayar dari pemilih akan tampil di sini.'}
                </p>
              </div>
            ) : (
              <>
                {/* Desktop Table */}
                <div className="hidden lg:block overflow-x-auto">
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th>Order ID &amp; Waktu</th>
                        <th>Pemilih &amp; Pengirim</th>
                        <th>Kandidat &amp; Suara</th>
                        <th>Metode &amp; Nominal</th>
                        <th>Bukti Bayar</th>
                        <th>Status</th>
                        <th>Aksi</th>
                      </tr>
                    </thead>
                    <tbody>
                      {payments.map((p) => (
                        <tr key={p.id}>
                          <td>
                            <span className="font-mono text-xs font-black text-[var(--neutral-text-main)] block">
                              {p.reference_id}
                            </span>
                            <span className="text-[11px] text-gray-400 block">
                              {p.created_at ? new Date(p.created_at).toLocaleString('id-ID') : '-'}
                            </span>
                          </td>

                          <td>
                            <span className="text-xs font-bold text-[var(--neutral-text-main)] block">
                              {p.voter_name}
                            </span>
                            {p.voter_whatsapp && (
                              <span className="text-[11px] font-mono font-bold text-[#25D366] flex items-center gap-1">
                                <IconWhatsApp className="w-3 h-3" />
                                <span>{p.voter_whatsapp}</span>
                              </span>
                            )}
                            {p.voter_contact && p.voter_contact !== p.voter_whatsapp && (
                              <span className="text-[11px] text-gray-500 block">{p.voter_contact}</span>
                            )}
                            {p.sender_name && (
                              <span className="text-[10px] font-semibold text-[#70B325] block mt-0.5">
                                Pengirim: {p.sender_name}
                              </span>
                            )}
                          </td>

                          <td>
                            <span className="text-xs font-bold text-[var(--neutral-text-main)] block">
                              {p.finalist?.name || '-'}
                            </span>
                            <span className="text-[11px] text-gray-400 block truncate max-w-[180px]">
                              {p.category?.name || '-'}
                            </span>
                            <span className="inline-block mt-1 px-2 py-0.5 rounded-md text-[10px] font-black bg-[#F2F9EC] dark:bg-[#70B325]/20 text-[#558223] dark:text-[#8FE032]">
                              +{p.vote_amount} Suara
                            </span>
                          </td>

                          <td>
                            <span className="text-xs font-black text-[var(--neutral-text-main)] block">
                              Rp {Number(p.total_price || 0).toLocaleString('id-ID')}
                            </span>
                            <span className="text-[11px] text-gray-500 block truncate max-w-[200px]">
                              {p.payment_destination_label || (p.payment_method === 'qris' ? 'QRIS' : 'Transfer Bank')}
                            </span>
                          </td>

                          <td>
                            {p.payment_proof_url ? (
                              <button
                                type="button"
                                onClick={() => {
                                  setSelectedPayment(p)
                                  setRejectMode(false)
                                  setRejectReason('')
                                }}
                                className="group relative w-12 h-12 rounded-xl overflow-hidden border border-[var(--neutral-border)] cursor-pointer bg-white"
                                title="Klik untuk melihat bukti bayar"
                              >
                                <img
                                  src={p.payment_proof_url}
                                  alt="Bukti bayar"
                                  className="w-full h-full object-cover group-hover:scale-105 transition-transform"
                                />
                              </button>
                            ) : p.payment_method === 'doku' || p.payment_method === 'ipaymu' ? (
                              <span className="text-[11px] font-bold text-[#48781B] dark:text-[#8FE032]">
                                Otomatis ({p.payment_method === 'ipaymu' ? 'iPaymu' : 'DOKU'})
                              </span>
                            ) : (
                              <span className="text-[11px] text-gray-400 italic">Belum ada</span>
                            )}
                          </td>

                          <td>
                            <StatusPill status={p.status} paymentMethod={p.payment_method} />
                          </td>

                          <td>
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => {
                                  setSelectedPayment(p)
                                  setRejectMode(false)
                                  setRejectReason('')
                                }}
                                className={`min-h-[38px] px-3 py-1.5 rounded-xl text-xs font-extrabold cursor-pointer inline-flex items-center gap-1.5 transition-colors ${
                                  p.status === 'waiting_approval'
                                    ? 'bg-[#70B325] hover:bg-[#5F9A1E] text-white shadow-2xs'
                                    : 'bg-[var(--neutral-bg)] hover:bg-gray-100 dark:hover:bg-white/10 text-[var(--neutral-text-main)] border border-[var(--neutral-border)]'
                                }`}
                              >
                                <IconEye className="w-3.5 h-3.5" />
                                <span>{p.status === 'waiting_approval' ? 'Periksa & Proses' : 'Detail'}</span>
                              </button>

                              {buildVoterWhatsAppNotificationUrl(p) && (
                                <a
                                  href={buildVoterWhatsAppNotificationUrl(p)}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  title="Kirim info status via WhatsApp ke pemilih"
                                  className="min-h-[38px] min-w-[38px] px-2.5 py-1.5 rounded-xl bg-[#25D366]/15 hover:bg-[#25D366] text-[#1D9E4E] hover:text-white border border-[#25D366]/30 inline-flex items-center justify-center transition-colors no-underline"
                                >
                                  <IconWhatsApp className="w-4 h-4" />
                                </a>
                              )}
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {/* Mobile & Tablet Card List */}
                <div className="lg:hidden divide-y divide-[var(--neutral-border)]">
                  {payments.map((p) => (
                    <div key={p.id} className="p-4 space-y-3">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <span className="font-mono text-xs font-black text-[var(--neutral-text-main)] block">
                            {p.reference_id}
                          </span>
                          <span className="text-[11px] text-gray-400">
                            {p.created_at ? new Date(p.created_at).toLocaleString('id-ID') : '-'}
                          </span>
                        </div>
                        <StatusPill status={p.status} paymentMethod={p.payment_method} />
                      </div>

                      <div className="grid grid-cols-2 gap-2 text-xs">
                        <div>
                          <span className="text-[10px] text-gray-400 block">Pemilih</span>
                          <span className="font-bold text-[var(--neutral-text-main)] block truncate">
                            {p.voter_name}
                          </span>
                          {p.voter_whatsapp && (
                            <span className="text-[11px] font-mono font-bold text-[#25D366] block truncate">
                              WA: {p.voter_whatsapp}
                            </span>
                          )}
                          {p.voter_contact && p.voter_contact !== p.voter_whatsapp && (
                            <span className="text-[11px] text-gray-500 block truncate">{p.voter_contact}</span>
                          )}
                        </div>
                        <div>
                          <span className="text-[10px] text-gray-400 block">Kandidat (+{p.vote_amount} suara)</span>
                          <span className="font-bold text-[#70B325] block truncate">{p.finalist?.name || '-'}</span>
                          <span className="text-[11px] text-gray-500 block truncate">{p.category?.name || '-'}</span>
                        </div>
                      </div>

                      <div className="flex items-center justify-between gap-3 pt-2 border-t border-dashed border-[var(--neutral-border)]">
                        <div>
                          <span className="text-sm font-black text-[var(--neutral-text-main)] block">
                            Rp {Number(p.total_price || 0).toLocaleString('id-ID')}
                          </span>
                          <span className="text-[10px] text-gray-500 block truncate max-w-[190px]">
                            {p.payment_destination_label || p.payment_method}
                          </span>
                        </div>

                        <button
                          type="button"
                          onClick={() => {
                            setSelectedPayment(p)
                            setRejectMode(false)
                            setRejectReason('')
                          }}
                          className={`min-h-[44px] px-4 py-2 rounded-xl text-xs font-extrabold cursor-pointer inline-flex items-center gap-1.5 ${
                            p.status === 'waiting_approval'
                              ? 'bg-[#70B325] text-white'
                              : 'bg-[var(--neutral-bg)] text-[var(--neutral-text-main)] border border-[var(--neutral-border)]'
                          }`}
                        >
                          <IconEye className="w-4 h-4" />
                          <span>{p.status === 'waiting_approval' ? 'Verifikasi' : 'Detail'}</span>
                        </button>
                      </div>
                    </div>
                  ))}
                </div>

                {/* Pagination */}
                {meta.last_page > 1 && (
                  <div className="flex items-center justify-between px-4 py-3 border-t border-[var(--neutral-border)] text-xs">
                    <span className="text-gray-500">
                      Halaman {meta.current_page} dari {meta.last_page} ({meta.total} transaksi)
                    </span>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        disabled={meta.current_page <= 1}
                        onClick={() => setPage((p) => Math.max(1, p - 1))}
                        className="min-h-[36px] px-3 py-1 rounded-lg border border-[var(--neutral-border)] disabled:opacity-40 cursor-pointer"
                      >
                        Sebelumnya
                      </button>
                      <button
                        type="button"
                        disabled={meta.current_page >= meta.last_page}
                        onClick={() => setPage((p) => p + 1)}
                        className="min-h-[36px] px-3 py-1 rounded-lg border border-[var(--neutral-border)] disabled:opacity-40 cursor-pointer"
                      >
                        Berikutnya
                      </button>
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      )}

      {/* =================================================================== */}
      {/* TAB 2: PENGATURAN REKENING BANK & UPLOAD QRIS                       */}
      {/* =================================================================== */}
      {activeTab === 'settings' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* LEFT: UPLOAD & CONFIGURE QRIS */}
          <div className="lg:col-span-5 bg-[var(--neutral-surface)] border border-[var(--neutral-border)] rounded-2xl p-5 sm:p-6 shadow-[var(--shadow-subtle)] space-y-5">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-[#E9F4DE] dark:bg-[#70B325]/20 text-[#558223] dark:text-[#8FE032] flex items-center justify-center flex-shrink-0">
                  <IconQrCode className="w-5 h-5" />
                </div>
                <div>
                  <h2 className="text-base font-extrabold text-[var(--neutral-text-main)]">
                    Pembayaran QRIS Dinamis &amp; Statis
                  </h2>
                  <p className="text-xs text-gray-500 dark:text-gray-400">
                    Nominal terkunci otomatis sesuai paket tanpa potongan payment gateway
                  </p>
                </div>
              </div>

              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={qrisForm.enabled}
                  onChange={(e) => setQrisForm((prev) => ({ ...prev, enabled: e.target.checked }))}
                  className="w-4 h-4 rounded text-[#70B325] focus:ring-[#70B325] cursor-pointer"
                />
                <span className="text-xs font-bold text-[var(--neutral-text-main)]">
                  {qrisForm.enabled ? 'Aktif' : 'Nonaktif'}
                </span>
              </label>
            </div>

            {loadingSettings ? (
              <div className="py-10 text-center text-xs text-gray-400">Memuat pengaturan QRIS...</div>
            ) : (
              <form onSubmit={handleSaveQris} className="space-y-4">
                {/* Dynamic QRIS Mode Switch */}
                <div className="p-3.5 rounded-2xl bg-[#F4F9EE] dark:bg-[#70B325]/15 border border-[#CADDB8] dark:border-[#70B325]/30 space-y-1.5">
                  <label className="flex items-center justify-between gap-2 cursor-pointer">
                    <span className="text-xs font-black text-[#123E2A] dark:text-[#8FE032]">
                      Aktifkan QRIS Dinamis (Nominal Otomatis)
                    </span>
                    <input
                      type="checkbox"
                      checked={qrisForm.use_dynamic}
                      onChange={(e) =>
                        setQrisForm((prev) => ({ ...prev, use_dynamic: e.target.checked }))
                      }
                      className="w-4 h-4 rounded text-[#70B325] focus:ring-[#70B325] cursor-pointer"
                    />
                  </label>
                  <p className="text-[11px] text-gray-600 dark:text-gray-300 leading-relaxed">
                    Mengubah QRIS statis merchant menjadi QRIS dinamis sesuai nominal checkout pemilih (standar EMVCo + CRC16). Dana tetap masuk 100% langsung ke rekening merchant Anda.
                  </p>
                </div>

                {/* QRIS Image Upload & Auto Decoder */}
                <div className="space-y-2">
                  <label className="block text-xs font-bold text-gray-700 dark:text-gray-300">
                    Poster / Gambar QRIS Statis (Otomatis Baca Data QR)
                  </label>

                  <label className="block border-2 border-dashed border-gray-300 dark:border-white/20 hover:border-[#70B325] rounded-2xl p-4 text-center cursor-pointer bg-[var(--neutral-bg)] transition-colors">
                    <input
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      onChange={handleQrisFileChange}
                      className="sr-only"
                    />
                    {displayedQrisSrc ? (
                      <div className="space-y-2.5">
                        <div className="w-48 max-w-full mx-auto bg-white p-2.5 rounded-xl border border-gray-200 shadow-2xs">
                          <img
                            src={displayedQrisSrc}
                            alt="Pratinjau QRIS"
                            className="w-full max-h-52 object-contain mx-auto rounded-lg"
                          />
                        </div>
                        <span className="inline-block text-xs font-bold text-[#70B325]">
                          {qrisFile ? `${qrisFile.name} (Klik untuk ganti)` : 'Klik untuk ganti gambar QRIS'}
                        </span>
                      </div>
                    ) : (
                      <div className="py-5 space-y-2">
                        <div className="w-11 h-11 rounded-xl bg-[#E9F4DE] dark:bg-[#70B325]/20 text-[#70B325] flex items-center justify-center mx-auto">
                          <IconUpload className="w-5 h-5" />
                        </div>
                        <span className="block text-xs font-extrabold text-[var(--neutral-text-main)]">
                          Unggah Poster / Screenshot QRIS Merchant
                        </span>
                        <span className="block text-[11px] text-gray-400">
                          Sistem otomatis mengekstrak kode 000201... dari gambar
                        </span>
                      </div>
                    )}
                  </label>

                  {qrisDecodeNotice && (
                    <div className="p-2.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800/50 text-[11px] font-bold text-emerald-800 dark:text-emerald-300">
                      {qrisDecodeNotice}
                    </div>
                  )}

                  {qrisForm.image_url && !qrisFile && (
                    <button
                      type="button"
                      onClick={handleDeleteQrisImage}
                      className="text-xs font-bold text-red-600 hover:underline cursor-pointer inline-flex items-center gap-1"
                    >
                      <IconTrash className="w-3.5 h-3.5" />
                      <span>Hapus Gambar Poster QRIS</span>
                    </button>
                  )}
                </div>

                {/* Raw Static QRIS Payload String */}
                <div>
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <label className="block text-xs font-bold text-gray-700 dark:text-gray-300">
                      Data String QRIS Statis (000201...)
                    </label>
                    {qrisForm.static_payload && (
                      <span
                        className={`text-[10px] font-black px-2 py-0.5 rounded-full ${
                          qrisForm.static_payload.trim().startsWith('000201')
                            ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300'
                            : 'bg-amber-100 text-amber-800'
                        }`}
                      >
                        {qrisForm.static_payload.trim().startsWith('000201') ? 'Terdeteksi EMVCo' : 'Periksa Format'}
                      </span>
                    )}
                  </div>
                  <textarea
                    rows={3}
                    value={qrisForm.static_payload}
                    onChange={(e) =>
                      setQrisForm((prev) => ({ ...prev, static_payload: e.target.value }))
                    }
                    placeholder="00020101021126..."
                    className="form-input text-[11px] font-mono resize-y"
                  />
                  <p className="text-[10px] text-gray-400 mt-1">
                    Terisi otomatis saat Anda mengunggah gambar QRIS, atau tempel manual string QRIS statis Anda.
                  </p>
                </div>

                {/* Live Sample Dynamic QRIS Preview (Rp 50.000) */}
                {qrisForm.use_dynamic && sampleDynamicQrImg && (
                  <div className="p-3.5 rounded-2xl bg-[var(--neutral-bg)] border border-[var(--neutral-border)] flex items-center gap-3.5">
                    <img
                      src={sampleDynamicQrImg}
                      alt="Simulasi QRIS Dinamis Rp 50.000"
                      className="w-24 h-24 rounded-xl border border-gray-200 bg-white p-1 flex-shrink-0"
                    />
                    <div className="min-w-0 space-y-1">
                      <span className="inline-block text-[10px] font-black uppercase px-2 py-0.5 rounded-full bg-[#E9F4DE] dark:bg-[#70B325]/20 text-[#48781B] dark:text-[#8FE032]">
                        Uji Scan QRIS Dinamis
                      </span>
                      <p className="text-xs font-extrabold text-[var(--neutral-text-main)]">
                        Simulasi Nominal Rp 50.000
                      </p>
                      <p className="text-[11px] text-gray-500 dark:text-gray-400 leading-snug">
                        Coba scan QR di samping dari m-banking/GoPay untuk memastikan nama merchant dan nominal Rp 50.000 muncul otomatis (jangan dibayar).
                      </p>
                    </div>
                  </div>
                )}

                <div>
                  <label className="block text-xs font-bold text-gray-700 dark:text-gray-300 mb-1">
                    Nama Merchant / Pemilik QRIS
                  </label>
                  <input
                    type="text"
                    value={qrisForm.merchant_name}
                    onChange={(e) => setQrisForm((prev) => ({ ...prev, merchant_name: e.target.value }))}
                    placeholder="Contoh: SEBARIS PROJECT OFFICIAL"
                    className="form-input text-xs"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-gray-700 dark:text-gray-300 mb-1">
                    NMID (Opsional)
                  </label>
                  <input
                    type="text"
                    value={qrisForm.nmid}
                    onChange={(e) => setQrisForm((prev) => ({ ...prev, nmid: e.target.value }))}
                    placeholder="Contoh: ID1020304050607"
                    className="form-input text-xs font-mono"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-gray-700 dark:text-gray-300 mb-1">
                    Catatan Tambahan untuk Pemilih (Opsional)
                  </label>
                  <textarea
                    rows={2}
                    value={qrisForm.payment_instructions}
                    onChange={(e) => setQrisForm((prev) => ({ ...prev, payment_instructions: e.target.value }))}
                    placeholder="Misal: Transfer sesuai nominal tepat hingga digit terakhir dan unggah bukti transaksi."
                    className="form-input text-xs resize-y"
                  />
                </div>

                <button
                  type="submit"
                  disabled={savingQris}
                  className="btn-primary w-full min-h-[44px] text-xs font-black justify-center"
                >
                  <IconCheck className="w-4 h-4" />
                  <span>{savingQris ? 'Menyimpan...' : 'Simpan Pengaturan QRIS'}</span>
                </button>
              </form>
            )}
          </div>

          {/* RIGHT: BANK ACCOUNTS CRUD */}
          <div className="lg:col-span-7 bg-[var(--neutral-surface)] border border-[var(--neutral-border)] rounded-2xl p-5 sm:p-6 shadow-[var(--shadow-subtle)] space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-gray-100 dark:bg-white/10 text-gray-700 dark:text-gray-200 flex items-center justify-center flex-shrink-0">
                  <IconBank className="w-5 h-5" />
                </div>
                <div>
                  <h2 className="text-base font-extrabold text-[var(--neutral-text-main)]">
                    Daftar Rekening Bank Transfer
                  </h2>
                  <p className="text-xs text-gray-500 dark:text-gray-400">
                    Rekening tujuan yang tampil kepada pemilih saat checkout vote berbayar
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={openCreateBank}
                className="btn-primary min-h-[42px] px-4 py-2 text-xs font-black inline-flex items-center gap-1.5"
              >
                <IconPlus className="w-4 h-4" />
                <span>Tambah Rekening</span>
              </button>
            </div>

            {loadingSettings ? (
              <div className="py-10 text-center text-xs text-gray-400">Memuat daftar rekening bank...</div>
            ) : bankAccounts.length === 0 ? (
              <div className="p-8 rounded-2xl border border-dashed border-[var(--neutral-border)] text-center space-y-3">
                <IconBank className="w-9 h-9 mx-auto text-gray-300" />
                <div>
                  <p className="text-sm font-bold text-gray-600 dark:text-gray-300">
                    Belum ada rekening bank terdaftar
                  </p>
                  <p className="text-xs text-gray-400 mt-0.5">
                    Tambahkan minimal 1 rekening bank (BCA, BRI, Mandiri, BNI, dll.) agar pemilih dapat melakukan transfer bank.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={openCreateBank}
                  className="btn-primary text-xs px-4 py-2 mx-auto"
                >
                  Tambah Rekening Pertama
                </button>
              </div>
            ) : (
              <div className="space-y-3">
                {bankAccounts.map((bank) => (
                  <div
                    key={bank.id}
                    className={`p-4 rounded-2xl border transition-all flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                      bank.is_active
                        ? 'bg-[var(--neutral-bg)] border-[var(--neutral-border)]'
                        : 'bg-gray-50/50 dark:bg-white/2 border-dashed border-gray-200 dark:border-white/10 opacity-70'
                    }`}
                  >
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="px-2.5 py-0.5 rounded-lg bg-[#E9F4DE] dark:bg-[#70B325]/20 text-[#48781B] dark:text-[#8FE032] text-xs font-black">
                          {bank.bank_name}
                        </span>
                        <span className="font-mono text-sm sm:text-base font-black text-[var(--neutral-text-main)]">
                          {bank.account_number}
                        </span>
                        <span
                          className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                            bank.is_active
                              ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300'
                              : 'bg-gray-200 text-gray-600 dark:bg-gray-800 dark:text-gray-400'
                          }`}
                        >
                          {bank.is_active ? 'Aktif' : 'Nonaktif'}
                        </span>
                      </div>
                      <p className="text-xs text-gray-500 dark:text-gray-400">
                        Atas Nama: <strong className="text-[var(--neutral-text-main)]">{bank.account_name}</strong>
                      </p>
                    </div>

                    <div className="flex items-center gap-2 flex-shrink-0">
                      <button
                        type="button"
                        onClick={() => handleToggleBankActive(bank)}
                        className="min-h-[38px] px-3 py-1.5 rounded-xl border border-[var(--neutral-border)] bg-[var(--neutral-surface)] text-xs font-bold text-gray-600 dark:text-gray-300 hover:border-[#70B325] cursor-pointer"
                      >
                        {bank.is_active ? 'Nonaktifkan' : 'Aktifkan'}
                      </button>
                      <button
                        type="button"
                        onClick={() => openEditBank(bank)}
                        className="min-h-[38px] min-w-[38px] p-2 rounded-xl border border-[var(--neutral-border)] bg-[var(--neutral-surface)] text-gray-600 dark:text-gray-300 hover:text-[#70B325] cursor-pointer flex items-center justify-center"
                        title="Edit rekening"
                      >
                        <IconEdit className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteBank(bank)}
                        className="min-h-[38px] min-w-[38px] p-2 rounded-xl border border-red-200 dark:border-red-900/40 bg-red-50 dark:bg-red-950/30 text-red-600 hover:bg-red-100 cursor-pointer flex items-center justify-center"
                        title="Hapus rekening"
                      >
                        <IconTrash className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* FULL WIDTH: INTEGRASI OTOMATIS (WHATSAPP FONNTE & DOKU PAYMENT GATEWAY) */}
          <div className="lg:col-span-12 bg-[var(--neutral-surface)] border border-[var(--neutral-border)] rounded-2xl p-5 sm:p-6 shadow-[var(--shadow-subtle)] space-y-5">
            <div>
              <h2 className="text-base font-extrabold text-[var(--neutral-text-main)]">
                Integrasi Otomatis (WhatsApp Fonnte &amp; Payment Gateway DOKU)
              </h2>
              <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">
                Simpan token Fonnte &amp; kredensial DOKU langsung dari dashboard tanpa perlu mengedit file .env di server.
              </p>
            </div>

            <form onSubmit={handleSaveIntegrations} className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              {/* FONNTE WHATSAPP */}
              <div className="p-4 sm:p-5 rounded-2xl border border-[var(--neutral-border)] bg-[var(--neutral-bg)] space-y-4">
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5">
                    <div className="w-9 h-9 rounded-xl bg-[#25D366]/15 text-[#1CA64E] flex items-center justify-center shrink-0">
                      <IconWhatsApp className="w-5 h-5" />
                    </div>
                    <div>
                      <h3 className="text-sm font-black text-[var(--neutral-text-main)]">
                        Notifikasi WhatsApp (Fonnte)
                      </h3>
                      <p className="text-[11px] text-gray-500 dark:text-gray-400">
                        Kirim E-Receipt otomatis ke WA pemilih saat suara disetujui
                      </p>
                    </div>
                  </div>
                  <label className="inline-flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={integrationsForm.fonnte_enabled}
                      onChange={(e) =>
                        setIntegrationsForm((prev) => ({ ...prev, fonnte_enabled: e.target.checked }))
                      }
                      className="w-4 h-4 rounded text-[#70B325] focus:ring-[#70B325] cursor-pointer"
                    />
                    <span className="text-xs font-bold text-[var(--neutral-text-main)]">
                      {integrationsForm.fonnte_enabled ? 'Aktif' : 'Nonaktif'}
                    </span>
                  </label>
                </div>

                <div className="space-y-1.5">
                  <label className="block text-xs font-bold text-[var(--neutral-text-main)]">
                    Fonnte Device Token
                  </label>
                  <input
                    type="password"
                    autoComplete="off"
                    value={integrationsForm.fonnte_token}
                    onChange={(e) => {
                      const val = e.target.value
                      setIntegrationsForm((prev) => ({
                        ...prev,
                        fonnte_token: val,
                        fonnte_enabled: val.trim() !== '' ? true : prev.fonnte_enabled,
                      }))
                    }}
                    placeholder={
                      integrationsForm.has_fonnte_token
                        ? `Token tersimpan (${integrationsForm.fonnte_token_masked || 'aktif'}) — isi untuk mengganti`
                        : 'Tempel Token Device dari dashboard Fonnte (md.fonnte.com)'
                    }
                    className="form-input text-xs font-mono"
                  />
                  <p className="text-[11px] text-gray-500 dark:text-gray-400">
                    Ambil dari Fonnte Dashboard &rarr; menu <strong>Device</strong> &rarr; tombol <strong>Token</strong> pada perangkat WhatsApp yang sudah terhubung.
                  </p>
                </div>

                {integrationsForm.fonnte_device_status?.configured && (
                  <div
                    className={`p-3 rounded-xl border text-xs font-bold flex items-start justify-between gap-2 ${
                      integrationsForm.fonnte_device_status.connected
                        ? 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800/50 text-emerald-800 dark:text-emerald-300'
                        : 'bg-red-50 dark:bg-red-950/30 border-red-200 dark:border-red-900/50 text-red-700 dark:text-red-300'
                    }`}
                  >
                    <div className="space-y-0.5">
                      <span className="block">
                        Status Device:{' '}
                        {integrationsForm.fonnte_device_status.connected
                          ? `Terhubung (${integrationsForm.fonnte_device_status.device || 'Aktif'})`
                          : 'Terputus (Disconnected)'}
                      </span>
                      <span className="block text-[11px] font-medium opacity-90">
                        {integrationsForm.fonnte_device_status.message}
                      </span>
                    </div>
                  </div>
                )}

                <div className="pt-2 border-t border-[var(--neutral-border)] space-y-2">
                  <label className="block text-[11px] font-bold text-[var(--neutral-text-main)]">
                    Uji Coba Kirim Pesan WhatsApp
                  </label>
                  <div className="flex gap-2">
                    <input
                      type="tel"
                      value={testWaPhone}
                      onChange={(e) => setTestWaPhone(e.target.value)}
                      placeholder="Contoh: 081234567890"
                      className="form-input text-xs font-mono flex-1"
                    />
                    <button
                      type="button"
                      disabled={testingFonnte}
                      onClick={handleTestFonnte}
                      className="min-h-[44px] px-4 rounded-xl bg-[#25D366] hover:bg-[#1EB958] text-white font-bold text-xs cursor-pointer disabled:opacity-60 shrink-0"
                    >
                      {testingFonnte ? 'Mengirim...' : 'Test Kirim WA'}
                    </button>
                  </div>
                </div>
              </div>

              {/* IPAYMU PAYMENT GATEWAY */}
              <div className="p-4 sm:p-5 rounded-2xl border border-[var(--neutral-border)] bg-[var(--neutral-bg)] space-y-4">
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5">
                    <div className="w-9 h-9 rounded-xl bg-[#E9F4DE] dark:bg-[#70B325]/20 text-[#48781B] dark:text-[#8FE032] flex items-center justify-center shrink-0">
                      <IconWallet className="w-5 h-5" />
                    </div>
                    <div>
                      <h3 className="text-sm font-black text-[var(--neutral-text-main)]">
                        iPaymu Payment Gateway
                      </h3>
                      <p className="text-[11px] text-gray-500 dark:text-gray-400">
                        Checkout otomatis QRIS, VA Bank (BCA, BRI, Mandiri, BNI, BSI) &amp; Minimarket
                      </p>
                    </div>
                  </div>
                  <label className="inline-flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={integrationsForm.ipaymu_enabled}
                      onChange={(e) =>
                        setIntegrationsForm((prev) => ({ ...prev, ipaymu_enabled: e.target.checked }))
                      }
                      className="w-4 h-4 rounded text-[#70B325] focus:ring-[#70B325] cursor-pointer"
                    />
                    <span className="text-xs font-bold text-[var(--neutral-text-main)]">
                      {integrationsForm.ipaymu_enabled ? 'Aktif' : 'Nonaktif'}
                    </span>
                  </label>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <label className="block text-xs font-bold text-[var(--neutral-text-main)]">
                      iPaymu Nomor VA Merchant
                    </label>
                    <input
                      type="text"
                      value={integrationsForm.ipaymu_va}
                      onChange={(e) =>
                        setIntegrationsForm((prev) => ({ ...prev, ipaymu_va: e.target.value }))
                      }
                      placeholder="117900..."
                      className="form-input text-xs font-mono"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="block text-xs font-bold text-[var(--neutral-text-main)]">
                      iPaymu API Key
                    </label>
                    <input
                      type="password"
                      autoComplete="off"
                      value={integrationsForm.ipaymu_api_key}
                      onChange={(e) =>
                        setIntegrationsForm((prev) => ({ ...prev, ipaymu_api_key: e.target.value }))
                      }
                      placeholder={
                        integrationsForm.has_ipaymu_api_key
                          ? `Tersimpan (${integrationsForm.ipaymu_api_key_masked || 'aktif'})`
                          : 'XXXXXXXX-XXXX-...'
                      }
                      className="form-input text-xs font-mono"
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <label className="inline-flex items-center gap-2 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={integrationsForm.ipaymu_is_production}
                      onChange={(e) =>
                        setIntegrationsForm((prev) => ({ ...prev, ipaymu_is_production: e.target.checked }))
                      }
                      className="w-4 h-4 accent-[#70B325] rounded cursor-pointer"
                    />
                    <span className="font-bold text-[var(--neutral-text-main)]">
                      Mode Production (Live)
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-black ${
                        integrationsForm.ipaymu_is_production
                          ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                          : 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300'
                      }`}
                    >
                      {integrationsForm.ipaymu_is_production ? 'LIVE' : 'SANDBOX'}
                    </span>
                  </label>
                  <button
                    type="button"
                    disabled={testingIpaymu}
                    onClick={handleTestIpaymu}
                    className="min-h-[34px] px-3 py-1.5 rounded-xl border border-[#CADDB8] dark:border-[#70B325]/40 bg-[#F4F9EE] dark:bg-[#70B325]/15 text-[#48781B] dark:text-[#8FE032] text-xs font-extrabold cursor-pointer disabled:opacity-60"
                  >
                    {testingIpaymu ? 'Mengecek iPaymu...' : 'Tes Koneksi & Cek Whitelist IP'}
                  </button>
                </div>

                <div className="text-[11px] text-gray-500 dark:text-gray-400 space-y-1 font-mono bg-[var(--neutral-surface)] p-2.5 rounded-xl border border-[var(--neutral-border)]">
                  <div>Notify/Callback URL: https://sebarisproject.id/api/payments/ipaymu/notification</div>
                  <div>Whitelist IP Server di my.ipaymu.com: 46.202.186.254</div>
                </div>

                {ipaymuTestResult && (
                  <div
                    className={`p-3 rounded-xl text-xs font-semibold border ${
                      ipaymuTestResult.credentials_valid && ipaymuTestResult.ip_whitelisted
                        ? 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800/50 text-emerald-800 dark:text-emerald-300'
                        : 'bg-amber-50 dark:bg-amber-950/30 border-amber-200 dark:border-amber-800/50 text-amber-800 dark:text-amber-300'
                    }`}
                  >
                    {ipaymuTestResult.message}
                  </div>
                )}
              </div>

              {/* DOKU PAYMENT GATEWAY */}
              <div className="p-4 sm:p-5 rounded-2xl border border-[var(--neutral-border)] bg-[var(--neutral-bg)] space-y-4">
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5">
                    <div className="w-9 h-9 rounded-xl bg-[#E9F4DE] dark:bg-[#70B325]/20 text-[#48781B] dark:text-[#8FE032] flex items-center justify-center shrink-0">
                      <IconWallet className="w-5 h-5" />
                    </div>
                    <div>
                      <h3 className="text-sm font-black text-[var(--neutral-text-main)]">
                        DOKU Payment Gateway (Jokul)
                      </h3>
                      <p className="text-[11px] text-gray-500 dark:text-gray-400">
                        Checkout otomatis QRIS, VA Bank &amp; E-Wallet tanpa approval manual
                      </p>
                    </div>
                  </div>
                  <label className="inline-flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={integrationsForm.doku_enabled}
                      onChange={(e) =>
                        setIntegrationsForm((prev) => ({ ...prev, doku_enabled: e.target.checked }))
                      }
                      className="w-4 h-4 rounded text-[#70B325] focus:ring-[#70B325] cursor-pointer"
                    />
                    <span className="text-xs font-bold text-[var(--neutral-text-main)]">
                      {integrationsForm.doku_enabled ? 'Aktif' : 'Nonaktif'}
                    </span>
                  </label>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <label className="block text-xs font-bold text-[var(--neutral-text-main)]">
                      DOKU Client ID
                    </label>
                    <input
                      type="text"
                      value={integrationsForm.doku_client_id}
                      onChange={(e) =>
                        setIntegrationsForm((prev) => ({ ...prev, doku_client_id: e.target.value }))
                      }
                      placeholder="BRN-0227-..."
                      className="form-input text-xs font-mono"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="block text-xs font-bold text-[var(--neutral-text-main)]">
                      DOKU Secret Key
                    </label>
                    <input
                      type="password"
                      autoComplete="off"
                      value={integrationsForm.doku_secret_key}
                      onChange={(e) =>
                        setIntegrationsForm((prev) => ({ ...prev, doku_secret_key: e.target.value }))
                      }
                      placeholder={
                        integrationsForm.has_doku_secret_key
                          ? `Tersimpan (${integrationsForm.doku_secret_key_masked || 'aktif'})`
                          : 'SK-...'
                      }
                      className="form-input text-xs font-mono"
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <label className="inline-flex items-center gap-2 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={integrationsForm.doku_is_production}
                      onChange={(e) =>
                        setIntegrationsForm((prev) => ({ ...prev, doku_is_production: e.target.checked }))
                      }
                      className="w-4 h-4 accent-[#70B325] rounded cursor-pointer"
                    />
                    <span className="font-bold text-[var(--neutral-text-main)]">
                      Mode Production (Live)
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-black ${
                        integrationsForm.doku_is_production
                          ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                          : 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300'
                      }`}
                    >
                      {integrationsForm.doku_is_production ? 'LIVE' : 'SANDBOX'}
                    </span>
                  </label>
                  <span className="text-[11px] text-gray-500 dark:text-gray-400 font-mono">
                    Webhook: /api/webhooks/doku
                  </span>
                </div>
              </div>

              <div className="lg:col-span-2 flex justify-end">
                <button
                  type="submit"
                  disabled={savingIntegrations}
                  className="min-h-[44px] px-6 py-2.5 rounded-xl bg-[#70B325] hover:bg-[#5F9A1E] text-white font-black text-xs sm:text-sm cursor-pointer disabled:opacity-60 inline-flex items-center gap-2 shadow-sm"
                >
                  <IconCheck className="w-4 h-4" />
                  <span>{savingIntegrations ? 'Menyimpan...' : 'Simpan Pengaturan Integrasi'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* =================================================================== */}
      {/* MODAL: DETAIL & VERIFIKASI BUKTI PEMBAYARAN                         */}
      {/* =================================================================== */}
      {selectedPayment && (
        <div
          role="dialog"
          aria-modal="true"
          onClick={() => {
            setSelectedPayment(null)
            setRejectMode(false)
            setAdjustMode(false)
          }}
          className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto cursor-pointer"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-[var(--neutral-surface)] text-[var(--neutral-text-main)] rounded-3xl max-w-3xl w-full p-5 sm:p-7 shadow-2xl border border-[var(--neutral-border)] relative my-auto max-h-[92dvh] overflow-y-auto cursor-default"
          >
            <button
              type="button"
              onClick={() => {
                setSelectedPayment(null)
                setRejectMode(false)
                setAdjustMode(false)
              }}
              aria-label="Tutup detail pembayaran"
              className="absolute top-4 right-4 p-2 rounded-full text-gray-400 hover:text-gray-700 dark:hover:text-white hover:bg-gray-100 dark:hover:bg-white/10 cursor-pointer"
            >
              <IconClose className="w-5 h-5" />
            </button>

            <div className="flex flex-wrap items-center gap-3 pb-4 pr-8 border-b border-[var(--neutral-border)]">
              <div>
                <span className="text-[10px] font-black uppercase tracking-wider text-[#70B325] block">
                  Verifikasi Transaksi Voting
                </span>
                <h3 className="text-lg font-black font-mono">{selectedPayment.reference_id}</h3>
              </div>
              <StatusPill status={selectedPayment.status} paymentMethod={selectedPayment.payment_method} />
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-6 mt-5">
              {/* Left: Proof Image */}
              <div className="space-y-2.5">
                <span className="text-xs font-extrabold uppercase tracking-wider text-gray-500 block">
                  Bukti Pembayaran
                </span>
                {selectedPayment.payment_proof_url ? (
                  <div className="space-y-2">
                    <div className="rounded-2xl border border-[var(--neutral-border)] bg-black/5 dark:bg-black/30 p-2">
                      <img
                        src={selectedPayment.payment_proof_url}
                        alt="Bukti transfer pemilih"
                        className="w-full max-h-[380px] object-contain rounded-xl mx-auto"
                      />
                    </div>
                    <a
                      href={selectedPayment.payment_proof_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 text-xs font-bold text-[#70B325] hover:underline no-underline"
                    >
                      <IconExternal className="w-3.5 h-3.5" />
                      <span>Buka Gambar Ukuran Penuh</span>
                    </a>
                  </div>
                ) : (
                  <div className="rounded-2xl border border-dashed border-[var(--neutral-border)] p-8 text-center text-xs text-gray-400 space-y-1">
                    <IconClock className="w-8 h-8 mx-auto opacity-40" />
                    <p className="font-bold text-gray-500">Pemilih belum mengunggah bukti pembayaran</p>
                    <p>Anda tetap dapat menyetujui secara manual jika dana sudah dipastikan masuk di mutasi.</p>
                  </div>
                )}
              </div>

              {/* Right: Transaction Info & Actions */}
              <div className="space-y-4">
                <div className="bg-[var(--neutral-bg)] border border-[var(--neutral-border)] rounded-2xl p-4 space-y-2.5 text-xs">
                  <div className="flex justify-between gap-2">
                    <span className="text-gray-400">Nominal Tagihan</span>
                    <span className="font-black text-base text-[#70B325]">
                      Rp {Number(selectedPayment.total_price || 0).toLocaleString('id-ID')}
                    </span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="text-gray-400">Jumlah Suara</span>
                    <span className="font-black">+{selectedPayment.vote_amount} Suara</span>
                  </div>
                  <div className="pt-1">
                    {!adjustMode ? (
                      <button
                        type="button"
                        onClick={() => openAdjustMode(selectedPayment)}
                        className="w-full py-1.5 px-3 rounded-xl border border-amber-300 dark:border-amber-700/50 bg-amber-50/80 dark:bg-amber-950/30 hover:bg-amber-100 dark:hover:bg-amber-900/40 text-amber-800 dark:text-amber-200 text-[11px] font-black cursor-pointer transition-colors"
                      >
                        Sesuaikan Nominal &amp; Suara (Jika Bukti Transfer Berbeda)
                      </button>
                    ) : (
                      <form
                        onSubmit={handleAdjustPayment}
                        className="p-3 rounded-xl bg-amber-50/80 dark:bg-amber-950/25 border border-amber-200 dark:border-amber-800/50 space-y-2.5"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[11px] font-black text-amber-900 dark:text-amber-200">
                            Koreksi Nominal &amp; Jumlah Suara
                          </span>
                          <span className="text-[10px] font-bold text-amber-700 dark:text-amber-300">
                            Tarif: Rp {Number(selectedPayment.category?.price_per_vote || 1000).toLocaleString('id-ID')}/suara
                          </span>
                        </div>
                        <div className="grid grid-cols-2 gap-2">
                          <div>
                            <label className="block text-[10px] font-bold text-gray-600 dark:text-gray-300 mb-1">
                              Nominal Transfer (Rp)
                            </label>
                            <input
                              type="number"
                              min={100}
                              required
                              value={adjustPrice}
                              onChange={(e) => {
                                const val = e.target.value
                                setAdjustPrice(val)
                                const num = parseInt(val, 10)
                                const unit = Math.max(1, Number(selectedPayment.category?.price_per_vote || 1000))
                                if (!Number.isNaN(num) && num >= unit) {
                                  setAdjustVotes(String(Math.floor(num / unit)))
                                }
                              }}
                              className="form-input text-xs py-1.5"
                            />
                          </div>
                          <div>
                            <label className="block text-[10px] font-bold text-gray-600 dark:text-gray-300 mb-1">
                              Jumlah Suara
                            </label>
                            <input
                              type="number"
                              min={1}
                              required
                              value={adjustVotes}
                              onChange={(e) => setAdjustVotes(e.target.value)}
                              className="form-input text-xs py-1.5"
                            />
                          </div>
                        </div>
                        {selectedPayment.status === 'confirmed' && (
                          <p className="text-[10px] font-semibold text-amber-800 dark:text-amber-300">
                            Transaksi sudah disetujui: selisih{' '}
                            <strong>
                              {(() => {
                                const delta = (parseInt(adjustVotes, 10) || 0) - (selectedPayment.vote_amount || 0)
                                return delta >= 0 ? `+${delta}` : delta
                              })()}{' '}
                              suara
                            </strong>{' '}
                            akan otomatis dikoreksi pada total suara kandidat.
                          </p>
                        )}
                        <div className="flex gap-2">
                          <button
                            type="submit"
                            disabled={processingId === selectedPayment.id}
                            className="flex-1 min-h-[36px] px-3 py-1.5 rounded-lg bg-[#70B325] hover:bg-[#5F9A1E] text-white font-black text-[11px] cursor-pointer"
                          >
                            {processingId === selectedPayment.id ? 'Menyimpan...' : 'Simpan Penyesuaian'}
                          </button>
                          <button
                            type="button"
                            onClick={() => setAdjustMode(false)}
                            className="min-h-[36px] px-3 py-1.5 rounded-lg bg-white dark:bg-white/10 border border-gray-200 dark:border-white/15 text-[11px] font-bold cursor-pointer"
                          >
                            Batal
                          </button>
                        </div>
                      </form>
                    )}
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="text-gray-400">Kandidat</span>
                    <span className="font-bold text-right">{selectedPayment.finalist?.name || '-'}</span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="text-gray-400">Kategori / Event</span>
                    <span className="font-semibold text-right">
                      {selectedPayment.category?.name || '-'}
                      {selectedPayment.event?.name ? ` (${selectedPayment.event.name})` : ''}
                    </span>
                  </div>
                  <div className="flex justify-between gap-2 pt-2 border-t border-[var(--neutral-border)]">
                    <span className="text-gray-400">Pemilih</span>
                    <span className="font-bold text-right">{selectedPayment.voter_name}</span>
                  </div>
                  {selectedPayment.voter_whatsapp && (
                    <div className="flex justify-between gap-2">
                      <span className="text-gray-400">WhatsApp Aktif</span>
                      <span className="font-mono font-bold text-[#25D366] text-right">
                        {selectedPayment.voter_whatsapp}
                      </span>
                    </div>
                  )}
                  {selectedPayment.voter_contact &&
                    selectedPayment.voter_contact !== selectedPayment.voter_whatsapp && (
                      <div className="flex justify-between gap-2">
                        <span className="text-gray-400">Kontak / Email</span>
                        <span className="font-mono text-right break-all">{selectedPayment.voter_contact}</span>
                      </div>
                    )}
                  {selectedPayment.sender_name && (
                    <div className="flex justify-between gap-2">
                      <span className="text-gray-400">Nama Pengirim</span>
                      <span className="font-bold text-[#70B325] text-right">{selectedPayment.sender_name}</span>
                    </div>
                  )}
                  <div className="flex justify-between gap-2">
                    <span className="text-gray-400">Tujuan Bayar</span>
                    <span className="font-semibold text-right max-w-[200px]">
                      {selectedPayment.payment_destination_label || selectedPayment.payment_method}
                    </span>
                  </div>
                  {selectedPayment.approved_by_name && (
                    <div className="flex justify-between gap-2 pt-2 border-t border-[var(--neutral-border)]">
                      <span className="text-gray-400">Diproses Oleh</span>
                      <span className="font-bold text-right">{selectedPayment.approved_by_name}</span>
                    </div>
                  )}
                </div>

                {selectedPayment.status === 'rejected' && selectedPayment.rejection_reason && (
                  <div className="p-3 rounded-xl bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900/50 text-xs text-red-700 dark:text-red-300">
                    <strong className="block">Alasan Penolakan:</strong>
                    <span>{selectedPayment.rejection_reason}</span>
                  </div>
                )}

                {/* Official Receipt Link & WhatsApp Notification Action */}
                <div className="flex flex-col sm:flex-row gap-2">
                  {selectedPayment.reference_id && (
                    <Link
                      to={`/bukti/${selectedPayment.reference_id}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex-1 min-h-[42px] px-3.5 py-2 rounded-xl border border-[var(--neutral-border)] bg-[var(--neutral-bg)] hover:border-[#70B325] text-xs font-extrabold text-[var(--neutral-text-main)] inline-flex items-center justify-center gap-1.5 no-underline"
                    >
                      <IconFileText className="w-4 h-4 text-[#70B325]" />
                      <span>Buka Bukti Status</span>
                    </Link>
                  )}

                  {buildVoterWhatsAppNotificationUrl(selectedPayment) && (
                    <a
                      href={buildVoterWhatsAppNotificationUrl(selectedPayment)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex-1 min-h-[42px] px-3.5 py-2 rounded-xl bg-[#25D366] hover:bg-[#20BE5C] text-white text-xs font-black inline-flex items-center justify-center gap-1.5 no-underline shadow-2xs"
                    >
                      <IconWhatsApp className="w-4 h-4" />
                      <span>
                        {selectedPayment.status === 'confirmed'
                          ? 'Buka Chat WA Manual'
                          : selectedPayment.status === 'rejected'
                          ? 'Kirim WA Info Penolakan'
                          : 'Hubungi WA Pemilih'}
                      </span>
                    </a>
                  )}

                  {selectedPayment.status === 'confirmed' && (
                    <button
                      type="button"
                      disabled={sendingFonnteId === selectedPayment.id}
                      onClick={() => handleResendFonnteWa(selectedPayment)}
                      className="w-full min-h-[42px] px-4 py-2 rounded-xl bg-[#70B325] hover:bg-[#5F9A1E] text-white font-black text-xs cursor-pointer inline-flex items-center justify-center gap-2 disabled:opacity-60 shadow-2xs"
                    >
                      <IconWhatsApp className="w-4 h-4" />
                      <span>
                        {sendingFonnteId === selectedPayment.id
                          ? 'Mengirim E-Receipt via Fonnte...'
                          : 'Kirim Otomatis E-Receipt via Fonnte'}
                      </span>
                    </button>
                  )}
                </div>

                {selectedPayment.status !== 'confirmed' && (
                  <div className="space-y-3 pt-1">
                    {!rejectMode ? (
                      <div className="flex flex-col sm:flex-row gap-2">
                        <button
                          type="button"
                          disabled={processingId === selectedPayment.id}
                          onClick={() => handleApprovePayment(selectedPayment)}
                          className="flex-1 min-h-[46px] px-4 py-2.5 rounded-xl bg-[#70B325] hover:bg-[#5F9A1E] disabled:opacity-50 text-white font-black text-xs cursor-pointer inline-flex items-center justify-center gap-2 shadow-xs"
                        >
                          <IconCheckCircle className="w-4 h-4" />
                          <span>
                            {processingId === selectedPayment.id
                              ? 'Memproses...'
                              : `Setujui & Tambah +${selectedPayment.vote_amount} Suara`}
                          </span>
                        </button>
                        <button
                          type="button"
                          disabled={processingId === selectedPayment.id}
                          onClick={() => setRejectMode(true)}
                          className="min-h-[46px] px-4 py-2.5 rounded-xl bg-red-50 dark:bg-red-950/30 hover:bg-red-100 dark:hover:bg-red-950/50 text-red-700 dark:text-red-300 border border-red-200 dark:border-red-900/50 font-black text-xs cursor-pointer inline-flex items-center justify-center gap-1.5"
                        >
                          <IconXCircle className="w-4 h-4" />
                          <span>Tolak</span>
                        </button>
                      </div>
                    ) : (
                      <form onSubmit={handleRejectPayment} className="space-y-2.5 p-3.5 rounded-2xl bg-red-50/70 dark:bg-red-950/20 border border-red-200 dark:border-red-900/40">
                        <label className="block text-xs font-black text-red-800 dark:text-red-300">
                          Alasan Penolakan (tampil ke pemilih)
                        </label>
                        <div className="flex flex-wrap gap-1.5">
                          {REJECT_PRESETS.map((preset) => (
                            <button
                              key={preset}
                              type="button"
                              onClick={() => setRejectReason(preset)}
                              className="text-[10px] font-semibold px-2 py-1 rounded-lg bg-white dark:bg-black/30 border border-red-200 dark:border-red-900/50 text-red-700 dark:text-red-300 hover:bg-red-100 cursor-pointer text-left"
                            >
                              {preset}
                            </button>
                          ))}
                        </div>
                        <textarea
                          rows={2}
                          required
                          value={rejectReason}
                          onChange={(e) => setRejectReason(e.target.value)}
                          placeholder="Tuliskan alasan penolakan pembayaran..."
                          className="form-input text-xs resize-none"
                        />
                        <div className="flex gap-2">
                          <button
                            type="submit"
                            disabled={processingId === selectedPayment.id}
                            className="flex-1 min-h-[42px] px-4 py-2 rounded-xl bg-red-600 hover:bg-red-700 text-white font-black text-xs cursor-pointer"
                          >
                            {processingId === selectedPayment.id ? 'Menolak...' : 'Konfirmasi Tolak'}
                          </button>
                          <button
                            type="button"
                            onClick={() => setRejectMode(false)}
                            className="min-h-[42px] px-3 py-2 rounded-xl bg-white dark:bg-white/10 border border-gray-200 dark:border-white/15 text-xs font-bold cursor-pointer"
                          >
                            Batal
                          </button>
                        </div>
                      </form>
                    )}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* =================================================================== */}
      {/* MODAL: TAMBAH / EDIT REKENING BANK                                  */}
      {/* =================================================================== */}
      {bankModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          onClick={() => setBankModalOpen(false)}
          className="fixed inset-0 z-50 bg-black/65 backdrop-blur-xs flex items-center justify-center p-4 cursor-pointer"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-[var(--neutral-surface)] text-[var(--neutral-text-main)] rounded-3xl max-w-md w-full p-6 shadow-2xl border border-[var(--neutral-border)] relative space-y-4 cursor-default"
          >
            <button
              type="button"
              onClick={() => setBankModalOpen(false)}
              aria-label="Tutup form rekening bank"
              className="absolute top-4 right-4 p-2 rounded-full text-gray-400 hover:text-gray-700 dark:hover:text-white cursor-pointer"
            >
              <IconClose className="w-5 h-5" />
            </button>

            <div>
              <h3 className="text-lg font-black">
                {editingBank ? 'Edit Rekening Bank' : 'Tambah Rekening Bank'}
              </h3>
              <p className="text-xs text-gray-400">
                Masukkan detail rekening bank resmi untuk menerima transfer pembayaran vote.
              </p>
            </div>

            <form onSubmit={handleSaveBank} className="space-y-3.5">
              <div>
                <label className="block text-xs font-bold mb-1">Nama Bank</label>
                <input
                  type="text"
                  required
                  value={bankForm.bank_name}
                  onChange={(e) => setBankForm((p) => ({ ...p, bank_name: e.target.value }))}
                  placeholder="Contoh: BCA, Mandiri, BRI, BNI, BSI"
                  className="form-input text-xs"
                />
              </div>

              <div>
                <label className="block text-xs font-bold mb-1">Nomor Rekening</label>
                <input
                  type="text"
                  required
                  value={bankForm.account_number}
                  onChange={(e) => setBankForm((p) => ({ ...p, account_number: e.target.value }))}
                  placeholder="Contoh: 1234567890"
                  className="form-input text-xs font-mono"
                />
              </div>

              <div>
                <label className="block text-xs font-bold mb-1">Atas Nama Pemilik Rekening</label>
                <input
                  type="text"
                  required
                  value={bankForm.account_name}
                  onChange={(e) => setBankForm((p) => ({ ...p, account_name: e.target.value }))}
                  placeholder="Contoh: PT Sebaris Karya Digital"
                  className="form-input text-xs"
                />
              </div>

              <label className="flex items-center gap-2 cursor-pointer pt-1">
                <input
                  type="checkbox"
                  checked={bankForm.is_active}
                  onChange={(e) => setBankForm((p) => ({ ...p, is_active: e.target.checked }))}
                  className="w-4 h-4 rounded text-[#70B325] focus:ring-[#70B325]"
                />
                <span className="text-xs font-bold">Aktifkan rekening ini di halaman pembayaran pemilih</span>
              </label>

              <div className="flex justify-end gap-2 pt-3 border-t border-[var(--neutral-border)]">
                <button
                  type="button"
                  onClick={() => setBankModalOpen(false)}
                  className="min-h-[42px] px-4 py-2 rounded-xl border border-[var(--neutral-border)] text-xs font-bold cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={savingBank}
                  className="btn-primary min-h-[42px] px-5 py-2 text-xs font-black"
                >
                  {savingBank ? 'Menyimpan...' : 'Simpan Rekening'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  )
}
