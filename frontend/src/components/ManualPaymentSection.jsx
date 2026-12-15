import { useState, useEffect } from 'react'
import { Link } from 'react-router-dom'
import { api, ApiError, resolveStorageUrl } from '../api/client'
import { renderQrisDataUrl, downloadQrisCardPng } from '../utils/qrisHelper'
import {
  IconBank,
  IconQrCode,
  IconUpload,
  IconCopy,
  IconCheck,
  IconClock,
  IconDownload,
  IconAlertTriangle,
  IconCheckCircle,
  IconXCircle,
  IconEye,
  IconClose,
  IconFileText,
  IconLink,
} from './Icons'

export default function ManualPaymentSection({
  referenceId,
  isDraft = false,
  draftOrderPayload = null,
  userToken = undefined,
  totalPrice,
  voteAmount,
  candidateName = '',
  initialPaymentMethod = 'bank_transfer',
  initialBank = null,
  availableMethods = null,
  qrisDynamicPayload = null,
  initialStatus = 'pending',
  initialProofUrl = null,
  initialRejectionReason = null,
  initialSenderName = '',
  expiresAt = null,
  hideReceiptLink = false,
  onConfirmed,
  onStatusChange,
  onClose,
  onBackToSelect,
}) {
  const [activeReferenceId, setActiveReferenceId] = useState(referenceId || '')
  const [methods, setMethods] = useState(availableMethods)
  const [loadingMethods, setLoadingMethods] = useState(!availableMethods)
  const [selectedMethod, setSelectedMethod] = useState(initialPaymentMethod || 'qris')
  const [selectedBankId, setSelectedBankId] = useState(
    initialBank?.id || availableMethods?.banks?.[0]?.id || null
  )

  useEffect(() => {
    if (referenceId) {
      setActiveReferenceId(referenceId)
    }
  }, [referenceId])

  const [status, setStatus] = useState(initialStatus) // 'pending' | 'waiting_approval' | 'confirmed' | 'rejected'
  const [proofUrl, setProofUrl] = useState(initialProofUrl)
  const [rejectionReason, setRejectionReason] = useState(initialRejectionReason)
  const [senderName, setSenderName] = useState(initialSenderName || '')

  const [dynamicQrDataUrl, setDynamicQrDataUrl] = useState(null)
  const [downloadingQr, setDownloadingQr] = useState(false)

  const [proofFile, setProofFile] = useState(null)
  const [proofPreview, setProofPreview] = useState(null)
  const [uploading, setUploading] = useState(false)
  const [checkingStatus, setCheckingStatus] = useState(false)
  const [error, setError] = useState('')
  const [copiedField, setCopiedField] = useState('')
  const [zoomedQrisUrl, setZoomedQrisUrl] = useState(null)
  const [showReuploadForm, setShowReuploadForm] = useState(
    initialStatus === 'pending' || initialStatus === 'rejected'
  )

  // Countdown timer based on expiresAt (default 24h = 86400s)
  const [secondsLeft, setSecondsLeft] = useState(() => {
    if (!expiresAt) return 86400
    const diff = Math.floor((new Date(expiresAt).getTime() - Date.now()) / 1000)
    return Math.max(0, diff)
  })

  useEffect(() => {
    let active = true

    async function fetchMethodsIfNeeded() {
      if (availableMethods) {
        setMethods(availableMethods)
        if (!selectedBankId && availableMethods.banks?.length > 0) {
          setSelectedBankId(availableMethods.banks[0].id)
        }
        setLoadingMethods(false)

        // If dynamic QRIS is enabled but payload was not pre-attached, fetch status for this order
        if (
          activeReferenceId &&
          availableMethods.qris?.is_dynamic &&
          !qrisDynamicPayload &&
          !availableMethods.qris?.dynamic_payload
        ) {
          try {
            const st = await api(`/votes/${activeReferenceId}/status`)
            if (active && st?.payment_methods) {
              setMethods(st.payment_methods)
            }
          } catch {
            // keep existing methods
          }
        }
        return
      }

      setLoadingMethods(true)
      try {
        let loaded = null
        if (activeReferenceId) {
          try {
            const st = await api(`/votes/${activeReferenceId}/status`)
            loaded = st?.payment_methods || null
          } catch {
            loaded = null
          }
        }
        if (!loaded) {
          loaded = await api('/payment-methods')
        }
        if (!active) return
        setMethods(loaded)
        if (!selectedBankId && loaded?.banks?.length > 0) {
          setSelectedBankId(loaded.banks[0].id)
        }
        if (selectedMethod === 'qris' && !loaded?.qris?.enabled && loaded?.banks?.length > 0) {
          setSelectedMethod('bank_transfer')
        } else if (
          selectedMethod === 'bank_transfer' &&
          (!loaded?.banks || loaded.banks.length === 0) &&
          loaded?.qris?.enabled
        ) {
          setSelectedMethod('qris')
        }
      } catch {
        if (active) setError('Gagal memuat metode pembayaran.')
      } finally {
        if (active) setLoadingMethods(false)
      }
    }

    fetchMethodsIfNeeded()
    return () => {
      active = false
    }
  }, [availableMethods, activeReferenceId, qrisDynamicPayload])

  const activeDynamicPayload =
    qrisDynamicPayload || methods?.qris?.dynamic_payload || null

  // Render Dynamic QRIS payload locally via qrcode package
  useEffect(() => {
    let active = true
    if (!activeDynamicPayload) {
      setDynamicQrDataUrl(null)
      return
    }
    renderQrisDataUrl(activeDynamicPayload, 560)
      .then((url) => {
        if (active) setDynamicQrDataUrl(url)
      })
      .catch(() => {
        if (active) setDynamicQrDataUrl(null)
      })
    return () => {
      active = false
    }
  }, [activeDynamicPayload])

  // Countdown tick
  useEffect(() => {
    if (status === 'confirmed' || status === 'waiting_approval') return
    const timer = setInterval(() => {
      setSecondsLeft((prev) => (prev > 0 ? prev - 1 : 0))
    }, 1000)
    return () => clearInterval(timer)
  }, [status])

  // Auto-poll status while waiting_approval
  useEffect(() => {
    if (!activeReferenceId || status !== 'waiting_approval') return
    let mounted = true

    const interval = setInterval(async () => {
      try {
        const res = await api(`/votes/${activeReferenceId}/status`)
        if (!mounted) return
        if (res.is_confirmed) {
          clearInterval(interval)
          setStatus('confirmed')
          if (onConfirmed) onConfirmed(res.data)
        } else if (res.is_rejected) {
          clearInterval(interval)
          setStatus('rejected')
          setRejectionReason(res.data?.rejection_reason || 'Bukti pembayaran ditolak oleh admin.')
          setShowReuploadForm(true)
          if (onStatusChange) onStatusChange(res.data)
        }
      } catch {
        // silent retry
      }
    }, 5000)

    return () => {
      mounted = false
      clearInterval(interval)
    }
  }, [activeReferenceId, status, onConfirmed, onStatusChange])

  // Cleanup blob preview URL
  useEffect(() => {
    return () => {
      if (proofPreview) URL.revokeObjectURL(proofPreview)
    }
  }, [proofPreview])

  const formatTimer = (secs) => {
    const h = Math.floor(secs / 3600)
    const m = Math.floor((secs % 3600) / 60)
    const s = secs % 60
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
  }

  const receiptPath = activeReferenceId ? `/bukti/${activeReferenceId}` : null
  const fullReceiptUrl =
    receiptPath && typeof window !== 'undefined'
      ? `${window.location.origin}${receiptPath}`
      : receiptPath

  function handleCopy(text, key) {
    if (!text) return
    navigator.clipboard.writeText(String(text))
    setCopiedField(key)
    setTimeout(() => setCopiedField(''), 2000)
  }

  function handleFileSelect(e) {
    const file = e.target.files?.[0]
    if (!file) return
    if (file.size > 5 * 1024 * 1024) {
      setError('Ukuran gambar maksimal 5 MB.')
      return
    }
    setError('')
    setProofFile(file)
    if (proofPreview) URL.revokeObjectURL(proofPreview)
    setProofPreview(URL.createObjectURL(file))
  }

  const banks = methods?.banks || []
  const qris = methods?.qris || { enabled: false }
  const activeBank =
    banks.find((b) => String(b.id) === String(selectedBankId)) || banks[0] || initialBank

  const isDynamicQrisMode = Boolean(qris.is_dynamic)
  const isDynamicQrisRendered = Boolean(dynamicQrDataUrl)
  const displayedQrisImageSrc = isDynamicQrisMode
    ? dynamicQrDataUrl
    : (qris.image_url ? resolveStorageUrl(qris.image_url) : null)

  async function handleDownloadQrisCard() {
    if (!displayedQrisImageSrc || downloadingQr) return
    setDownloadingQr(true)
    try {
      await downloadQrisCardPng({
        qrSrc: displayedQrisImageSrc,
        merchantName: qris.merchant_name || 'SEBARIS OFFICIAL',
        nmid: qris.nmid || '',
        totalPrice,
        referenceId: activeReferenceId || 'SEBARIS-QRIS',
        candidateName,
        isDynamic: isDynamicQrisRendered,
      })
    } catch {
      window.open(displayedQrisImageSrc, '_blank', 'noopener,noreferrer')
    } finally {
      setDownloadingQr(false)
    }
  }

  async function handleUploadProof(e) {
    e.preventDefault()
    if (!proofFile) {
      setError('Silakan pilih gambar bukti transfer atau screenshot pembayaran QRIS.')
      return
    }

    setUploading(true)
    setError('')

    try {
      const fd = new FormData()
      fd.append('proof_image', proofFile)
      if (senderName.trim()) fd.append('sender_name', senderName.trim())
      fd.append('payment_method', selectedMethod)
      if (selectedMethod === 'bank_transfer' && selectedBankId) {
        fd.append('bank_account_id', String(selectedBankId))
      }

      let res
      if (isDraft && !activeReferenceId && draftOrderPayload) {
        Object.entries(draftOrderPayload).forEach(([key, val]) => {
          if (key === 'payment_method' || key === 'bank_account_id' || val === null || val === undefined) {
            return
          }
          fd.append(key, typeof val === 'boolean' ? (val ? '1' : '0') : String(val))
        })

        res = await api('/votes', {
          method: 'POST',
          token: userToken,
          body: fd,
        })

        const createdRef = res?.payment?.reference_id || res?.data?.reference_id || ''
        if (createdRef) {
          setActiveReferenceId(createdRef)
        }
        setProofUrl(res?.payment?.payment_proof_url || proofPreview)
      } else {
        res = await api(`/votes/${activeReferenceId}/upload-proof`, {
          method: 'POST',
          body: fd,
        })
        setProofUrl(res.payment_proof_url || proofPreview)
      }

      setStatus('waiting_approval')
      setRejectionReason(null)
      setShowReuploadForm(false)
      if (onStatusChange && res.data) onStatusChange(res.data)
    } catch (err) {
      if (err instanceof ApiError) {
        const firstErr = Object.values(err.errors || {})[0]
        setError(Array.isArray(firstErr) ? firstErr[0] : err.message)
      } else {
        setError(err.message || 'Gagal mengunggah bukti pembayaran.')
      }
    } finally {
      setUploading(false)
    }
  }

  async function handleManualCheckStatus() {
    if (!activeReferenceId) return
    setCheckingStatus(true)
    setError('')
    try {
      const res = await api(`/votes/${activeReferenceId}/status`)
      if (res.is_confirmed) {
        setStatus('confirmed')
        if (onConfirmed) onConfirmed(res.data)
      } else if (res.is_rejected) {
        setStatus('rejected')
        setRejectionReason(res.data?.rejection_reason || 'Bukti pembayaran ditolak admin.')
        setShowReuploadForm(true)
        if (onStatusChange) onStatusChange(res.data)
      } else if (res.is_waiting_approval) {
        setStatus('waiting_approval')
        setError('Bukti masih dalam antrean verifikasi admin. Mohon tunggu sebentar.')
      } else {
        setError('Pembayaran belum diunggah. Silakan transfer dan unggah bukti pembayaran.')
      }
    } catch (err) {
      setError(err.message || 'Gagal memeriksa status transaksi.')
    } finally {
      setCheckingStatus(false)
    }
  }

  return (
    <div className="space-y-3.5 sm:space-y-4">
      {/* Order Summary Banner */}
      <div className="bg-[#F8FAF7] dark:bg-white/5 border border-[#D5E6C4] dark:border-white/10 rounded-2xl p-3.5 sm:p-4 space-y-2.5">
        <div className="flex items-center justify-between gap-2 text-xs">
          {activeReferenceId ? (
            <button
              type="button"
              onClick={() => handleCopy(activeReferenceId, 'ref')}
              title="Klik untuk menyalin Order ID"
              className="min-w-0 inline-flex items-center gap-1.5 font-mono text-[11px] sm:text-xs font-black text-gray-800 dark:text-white bg-white dark:bg-black/30 hover:border-[#70B325] px-2.5 py-1.5 rounded-lg border border-gray-200 dark:border-white/10 cursor-pointer transition-colors"
            >
              <span className="truncate">{activeReferenceId}</span>
              <IconCopy className="w-3.5 h-3.5 text-[#70B325] dark:text-[#8FE032] shrink-0" />
              {copiedField === 'ref' && (
                <span className="font-sans text-[10px] font-extrabold text-[#70B325] dark:text-[#8FE032] shrink-0">
                  Tersalin
                </span>
              )}
            </button>
          ) : (
            <span className="inline-flex items-center gap-1.5 text-[10px] sm:text-[11px] font-black uppercase tracking-wider text-amber-800 dark:text-amber-300 bg-amber-100/80 dark:bg-amber-950/50 px-2.5 py-1 rounded-lg border border-amber-200 dark:border-amber-800/40">
              Wajib Unggah Bukti Bayar
            </span>
          )}

          {status !== 'waiting_approval' && status !== 'confirmed' && (
            <div className="shrink-0 inline-flex items-center gap-1 text-[11px] font-bold text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40 px-2.5 py-1.5 rounded-lg border border-amber-200 dark:border-amber-800/40">
              <IconClock className="w-3.5 h-3.5 shrink-0" />
              <span className="font-mono">{formatTimer(secondsLeft)}</span>
            </div>
          )}
        </div>

        <div className="flex items-center justify-between gap-2 pt-2.5 border-t border-gray-200/70 dark:border-white/10">
          <div className="min-w-0">
            <span className="text-[10px] font-bold uppercase tracking-wider text-gray-500 dark:text-gray-400 block">
              Total Tagihan ({voteAmount} Suara)
            </span>
            <span className="text-lg sm:text-2xl font-black text-[#70B325] dark:text-[#8FE032] leading-tight block">
              Rp {Number(totalPrice).toLocaleString('id-ID')}
            </span>
          </div>
          <button
            type="button"
            onClick={() => handleCopy(totalPrice, 'amount')}
            className="shrink-0 px-3 py-2 rounded-xl bg-white dark:bg-white/10 border border-gray-200 dark:border-white/15 text-xs font-bold text-gray-700 dark:text-gray-200 hover:border-[#70B325] cursor-pointer inline-flex items-center gap-1.5 min-h-[40px] whitespace-nowrap"
          >
            <IconCopy className="w-3.5 h-3.5 text-[#70B325] shrink-0" />
            <span>{copiedField === 'amount' ? 'Tersalin!' : 'Salin Nominal'}</span>
          </button>
        </div>

        {status !== 'waiting_approval' && status !== 'confirmed' && (
          <div className="rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/40 px-3 py-2 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <p className="text-[11px] font-semibold text-amber-900 dark:text-amber-200 leading-snug">
              Transfer <strong>wajib sama persis</strong> dengan tagihan (<strong>Rp {Number(totalPrice).toLocaleString('id-ID')}</strong> untuk <strong>{voteAmount} Suara</strong>). Ingin transfer nominal lain?
            </p>
            {onBackToSelect && (
              <button
                type="button"
                onClick={onBackToSelect}
                className="shrink-0 px-2.5 py-1.5 rounded-lg bg-white dark:bg-black/30 border border-amber-300 dark:border-amber-700/60 text-[11px] font-black text-amber-800 dark:text-amber-200 hover:bg-amber-100 dark:hover:bg-amber-900/40 cursor-pointer whitespace-nowrap"
              >
                Ubah Jumlah Suara
              </button>
            )}
          </div>
        )}

        {!hideReceiptLink && receiptPath && (
          <div className="pt-2.5 border-t border-dashed border-gray-200 dark:border-white/10 grid grid-cols-2 gap-2">
            <Link
              to={receiptPath}
              onClick={() => {
                if (onClose) onClose()
              }}
              className="min-h-[38px] px-2.5 py-1.5 rounded-xl bg-white dark:bg-white/5 border border-gray-200/80 dark:border-white/10 hover:border-[#70B325] font-extrabold text-[11px] text-[#48781B] dark:text-[#8FE032] inline-flex items-center justify-center gap-1.5 no-underline whitespace-nowrap transition-colors"
            >
              <IconFileText className="w-3.5 h-3.5 shrink-0" />
              <span>Bukti &amp; Status</span>
            </Link>
            <button
              type="button"
              onClick={() => handleCopy(fullReceiptUrl, 'receipt_link')}
              className="min-h-[38px] px-2.5 py-1.5 rounded-xl bg-white dark:bg-white/5 border border-gray-200/80 dark:border-white/10 hover:border-[#70B325] font-bold text-[11px] text-gray-700 dark:text-gray-200 hover:text-[#70B325] cursor-pointer inline-flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors"
            >
              <IconLink className="w-3.5 h-3.5 shrink-0" />
              <span>{copiedField === 'receipt_link' ? 'Link Disalin!' : 'Salin Link'}</span>
            </button>
          </div>
        )}
      </div>

      {/* WAITING APPROVAL STATE */}
      {status === 'waiting_approval' && !showReuploadForm && (
        <div className="space-y-4 animate-fadeIn">
          <div className="bg-sky-50 dark:bg-sky-950/30 border border-sky-200 dark:border-sky-800/40 rounded-2xl p-5 text-center space-y-3">
            <div className="w-12 h-12 rounded-2xl bg-sky-100 dark:bg-sky-900/50 text-sky-600 dark:text-sky-300 flex items-center justify-center mx-auto">
              <IconClock className="w-6 h-6" />
            </div>
            <div className="space-y-1">
              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-sky-600 text-white text-[11px] font-black uppercase tracking-wider">
                Menunggu Verifikasi Admin
              </span>
              <h4 className="text-base font-black text-gray-900 dark:text-white pt-1">
                Bukti Pembayaran Berhasil Diterima
              </h4>
              <p className="text-xs text-gray-600 dark:text-gray-300 leading-relaxed max-w-md mx-auto">
                Admin akan mengecek mutasi dan memverifikasi pembayaran Anda. Simpan link bukti transaksi di bawah ini untuk melihat status Disetujui (E-Receipt PDF) atau Tidak Disetujui.
              </p>
            </div>

            {proofUrl && (
              <div className="pt-2">
                <span className="text-[10px] font-bold uppercase text-gray-400 block mb-1.5">
                  Bukti Terunggah
                </span>
                <img
                  src={resolveStorageUrl(proofUrl)}
                  alt="Bukti pembayaran terkirim"
                  className="max-h-40 mx-auto rounded-xl border border-gray-200 dark:border-white/15 object-contain bg-white"
                />
              </div>
            )}
          </div>

          {error && (
            <div className="bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/50 text-amber-800 dark:text-amber-300 p-3 rounded-xl text-xs font-semibold text-center">
              {error}
            </div>
          )}

          {!hideReceiptLink && receiptPath && (
            <Link
              to={receiptPath}
              onClick={() => {
                if (onClose) onClose()
              }}
              className="w-full min-h-[44px] px-4 py-2.5 rounded-xl bg-[#123E2A] hover:bg-[#195439] text-white font-black text-xs transition-colors flex items-center justify-center gap-2 no-underline shadow-xs"
            >
              <IconFileText className="w-4 h-4 text-[#8FE032]" />
              <span>Buka &amp; Simpan Bukti Status Transaksi</span>
            </Link>
          )}

          <div className="flex flex-col sm:flex-row gap-2">
            <button
              type="button"
              onClick={handleManualCheckStatus}
              disabled={checkingStatus}
              className="flex-1 min-h-[44px] px-4 py-2.5 rounded-xl bg-[#70B325] hover:bg-[#5F9A1E] text-white font-black text-xs cursor-pointer transition-colors flex items-center justify-center gap-2 disabled:opacity-60"
            >
              <IconCheckCircle className="w-4 h-4" />
              <span>{checkingStatus ? 'Memeriksa Status...' : 'Cek Status Approval'}</span>
            </button>
            <button
              type="button"
              onClick={() => setShowReuploadForm(true)}
              className="min-h-[44px] px-4 py-2.5 rounded-xl bg-gray-100 dark:bg-white/10 hover:bg-gray-200 dark:hover:bg-white/15 text-gray-700 dark:text-gray-200 font-bold text-xs cursor-pointer transition-colors"
            >
              Ganti Bukti Bayar
            </button>
          </div>

          {onClose && (
            <button
              type="button"
              onClick={onClose}
              className="w-full min-h-[44px] py-2.5 rounded-xl border border-gray-200 dark:border-white/15 text-xs font-bold text-gray-600 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-white/5 cursor-pointer"
            >
              Tutup &amp; Cek Nanti via Menu Cek Vote
            </button>
          )}
        </div>
      )}

      {/* REJECTED NOTICE */}
      {status === 'rejected' && (
        <div className="bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/50 rounded-2xl p-4 space-y-2">
          <div className="flex items-center gap-2 text-red-700 dark:text-red-300 font-black text-xs">
            <IconXCircle className="w-4 h-4 flex-shrink-0" />
            <span>Pembayaran Tidak Disetujui Admin</span>
          </div>
          <p className="text-xs text-red-700 dark:text-red-200 font-semibold">
            Alasan: {rejectionReason || 'Bukti pembayaran tidak valid atau dana belum masuk.'}
          </p>
          <p className="text-[11px] text-red-600/80 dark:text-red-300/80">
            Silakan unggah ulang foto bukti transfer atau screenshot pembayaran QRIS yang sesuai di bawah ini.
          </p>
          {!hideReceiptLink && receiptPath && (
            <div className="pt-1">
              <Link
                to={receiptPath}
                onClick={() => {
                  if (onClose) onClose()
                }}
                className="inline-flex items-center gap-1.5 text-xs font-extrabold text-red-700 dark:text-red-300 underline"
              >
                <IconFileText className="w-3.5 h-3.5" />
                <span>Lihat Halaman Bukti Penolakan Resmi</span>
              </Link>
            </div>
          )}
        </div>
      )}

      {/* PAYMENT INSTRUCTIONS + UPLOAD PROOF FORM */}
      {showReuploadForm && status !== 'confirmed' && (
        <div className="space-y-4">
          {loadingMethods ? (
            <div className="p-6 text-center text-xs text-gray-400">
              Memuat rekening bank dan QRIS resmi...
            </div>
          ) : (
            <>
              {/* Payment Method Tabs (if both Bank and QRIS are configured) */}
              {(banks.length > 0 || qris.enabled) && (
                <div className="space-y-2">
                  <label className="block text-[11px] font-black uppercase tracking-wider text-gray-600 dark:text-gray-300">
                    Tujuan Pembayaran
                  </label>

                  {banks.length > 0 && qris.enabled && (
                    <div className="grid grid-cols-2 gap-1.5 p-1 bg-gray-100 dark:bg-white/5 rounded-xl border border-gray-200/70 dark:border-white/10">
                      <button
                        type="button"
                        onClick={() => setSelectedMethod('qris')}
                        className={`min-h-[44px] py-2 px-2.5 rounded-lg text-xs font-black flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer transition-all ${
                          selectedMethod === 'qris'
                            ? 'bg-white dark:bg-white/15 text-[#70B325] dark:text-[#8FE032] shadow-xs'
                            : 'text-gray-500 dark:text-gray-400'
                        }`}
                      >
                        <IconQrCode className="w-4 h-4 shrink-0" />
                        <span>QRIS</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setSelectedMethod('bank_transfer')}
                        className={`min-h-[44px] py-2 px-2.5 rounded-lg text-xs font-black flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer transition-all ${
                          selectedMethod === 'bank_transfer'
                            ? 'bg-white dark:bg-white/15 text-[#70B325] dark:text-[#8FE032] shadow-xs'
                            : 'text-gray-500 dark:text-gray-400'
                        }`}
                      >
                        <IconBank className="w-4 h-4 shrink-0" />
                        <span>Transfer Bank</span>
                      </button>
                    </div>
                  )}

                  {/* BANK TRANSFER DESTINATION */}
                  {selectedMethod === 'bank_transfer' && banks.length > 0 && (
                    <div className="space-y-2.5">
                      {banks.length > 1 && (
                        <div className="flex flex-wrap gap-1.5">
                          {banks.map((b) => (
                            <button
                              key={b.id}
                              type="button"
                              onClick={() => setSelectedBankId(b.id)}
                              className={`min-h-[36px] px-3 py-1.5 rounded-xl text-xs font-extrabold border cursor-pointer transition-all ${
                                String(activeBank?.id) === String(b.id)
                                  ? 'border-[#70B325] bg-[#F4F9EE] dark:bg-[#70B325]/20 text-[#558223] dark:text-[#8FE032]'
                                  : 'border-gray-200 dark:border-white/15 bg-white dark:bg-white/5 text-gray-600 dark:text-gray-300'
                              }`}
                            >
                              {b.bank_name}
                            </button>
                          ))}
                        </div>
                      )}

                      {activeBank && (
                        <div className="bg-white dark:bg-black/25 border-2 border-[#CADDB8] dark:border-white/15 rounded-2xl p-4 space-y-2.5">
                          <div className="flex items-center justify-between">
                            <span className="inline-flex items-center gap-1.5 text-xs font-black text-[#123E2A] dark:text-[#8FE032] bg-[#E9F4DE] dark:bg-[#70B325]/20 px-2.5 py-1 rounded-lg">
                              <IconBank className="w-3.5 h-3.5" />
                              <span>Bank {activeBank.bank_name}</span>
                            </span>
                            <span className="text-[11px] font-semibold text-gray-500 dark:text-gray-400">
                              Transfer Bank
                            </span>
                          </div>

                          <div className="flex items-center justify-between gap-2 bg-gray-50 dark:bg-white/5 px-3.5 py-2.5 rounded-xl border border-gray-200 dark:border-white/10">
                            <span className="font-mono text-base sm:text-lg font-black text-gray-900 dark:text-white tracking-wider break-all">
                              {activeBank.account_number}
                            </span>
                            <button
                              type="button"
                              onClick={() => handleCopy(activeBank.account_number, 'acc')}
                              className="flex-shrink-0 px-3 py-1.5 rounded-lg bg-[#70B325] hover:bg-[#5F9A1E] text-white text-xs font-bold cursor-pointer inline-flex items-center gap-1 min-h-[34px]"
                            >
                              <IconCopy className="w-3.5 h-3.5" />
                              <span>{copiedField === 'acc' ? 'Tersalin!' : 'Salin'}</span>
                            </button>
                          </div>

                          <p className="text-xs text-gray-600 dark:text-gray-300">
                            Atas Nama:{' '}
                            <strong className="text-gray-900 dark:text-white">
                              {activeBank.account_name}
                            </strong>
                          </p>
                        </div>
                      )}
                    </div>
                  )}

                  {/* DYNAMIC OR STATIC QRIS */}
                  {selectedMethod === 'qris' && qris.enabled && (displayedQrisImageSrc || isDynamicQrisMode) && (
                    <div className="bg-white dark:bg-black/25 border-2 border-[#CADDB8] dark:border-white/15 rounded-2xl p-3.5 sm:p-5 text-center space-y-3">
                      {(qris.merchant_name || qris.nmid) && (
                        <div className="space-y-0.5">
                          {qris.merchant_name && (
                            <p className="text-sm font-black text-gray-900 dark:text-white leading-tight">
                              {qris.merchant_name}
                            </p>
                          )}
                          {qris.nmid && (
                            <p className="text-[11px] font-mono text-gray-500 dark:text-gray-400">
                              NMID: {qris.nmid}
                            </p>
                          )}
                        </div>
                      )}

                      <div className="w-full max-w-[224px] sm:max-w-[240px] mx-auto bg-white rounded-2xl border border-gray-200 p-2.5 sm:p-3 shadow-xs">
                        {displayedQrisImageSrc ? (
                          <img
                            src={displayedQrisImageSrc}
                            alt="QRIS Pembayaran Sebaris.id"
                            onClick={() => setZoomedQrisUrl(displayedQrisImageSrc)}
                            className="w-full aspect-square object-contain rounded-xl cursor-zoom-in"
                          />
                        ) : (
                          <div className="w-full aspect-square rounded-xl bg-gray-50 flex flex-col items-center justify-center text-xs text-gray-500 p-4">
                            <span className="font-bold">Menyiapkan QRIS Dinamis...</span>
                          </div>
                        )}
                        {isDynamicQrisRendered && (
                          <div className="mt-2 pt-2 border-t border-dashed border-gray-200">
                            <span className="block text-sm sm:text-base font-black text-[#48781B]">
                              Rp {Number(totalPrice).toLocaleString('id-ID')}
                            </span>
                          </div>
                        )}
                      </div>

                      <div className="grid grid-cols-2 gap-2 w-full">
                        <button
                          type="button"
                          disabled={downloadingQr}
                          onClick={handleDownloadQrisCard}
                          className="min-h-[44px] px-3 py-2 rounded-xl bg-[#F4F9EE] dark:bg-[#70B325]/20 border border-[#CADDB8] dark:border-[#70B325]/40 text-xs font-extrabold text-[#48781B] dark:text-[#8FE032] hover:bg-[#E9F4DE] cursor-pointer inline-flex items-center justify-center gap-1.5 whitespace-nowrap disabled:opacity-60"
                        >
                          <IconDownload className="w-3.5 h-3.5 shrink-0" />
                          <span>{downloadingQr ? 'Menyiapkan...' : 'Unduh QRIS'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setZoomedQrisUrl(displayedQrisImageSrc)}
                          className="min-h-[44px] px-3 py-2 rounded-xl bg-gray-100 dark:bg-white/10 text-xs font-bold text-gray-700 dark:text-gray-200 hover:bg-gray-200 dark:hover:bg-white/15 cursor-pointer inline-flex items-center justify-center gap-1.5 whitespace-nowrap"
                        >
                          <IconEye className="w-3.5 h-3.5 shrink-0" />
                          <span>Perbesar</span>
                        </button>
                      </div>

                      <p className="text-[11px] text-gray-500 dark:text-gray-400 max-w-xs mx-auto leading-relaxed">
                        Scan melalui GoPay, OVO, DANA, ShopeePay, atau M-Banking, lalu unggah bukti pembayaran di bawah.
                      </p>
                    </div>
                  )}

                  {methods?.payment_instructions && (
                    <div className="bg-amber-50/70 dark:bg-amber-950/20 border border-amber-200/70 dark:border-amber-800/40 rounded-xl p-3 text-[11px] text-amber-900 dark:text-amber-200">
                      <strong className="block mb-0.5">Catatan Pembayaran:</strong>
                      <span className="whitespace-pre-line">{methods.payment_instructions}</span>
                    </div>
                  )}
                </div>
              )}

              {/* Proof Upload Form */}
              <form
                onSubmit={handleUploadProof}
                className="space-y-3 pt-2 border-t border-gray-100 dark:border-white/10"
              >
                <div>
                  <label className="block text-xs font-black text-gray-700 dark:text-gray-200 uppercase tracking-wider mb-1">
                    Unggah Bukti Pembayaran (Wajib)
                  </label>
                  <p className="text-[11px] text-gray-500 dark:text-gray-400 mb-2">
                    Unggah foto struk atau tangkapan layar bukti transfer/QRIS agar admin dapat menyetujui suara Anda.
                  </p>

                  <input
                    type="text"
                    placeholder="Nama pengirim di rekening / e-wallet (opsional)"
                    value={senderName}
                    onChange={(e) => setSenderName(e.target.value)}
                    className="w-full h-11 px-3.5 text-xs bg-gray-50 dark:bg-white/5 text-[#262A25] dark:text-white border border-gray-200 dark:border-white/10 rounded-xl focus:bg-white dark:focus:bg-white/10 focus:border-[#70B325] focus:outline-none placeholder-gray-400 mb-2.5"
                  />

                  <label className="block border-2 border-dashed border-gray-300 dark:border-white/20 hover:border-[#70B325] dark:hover:border-[#8FE032] rounded-2xl p-4 text-center cursor-pointer bg-gray-50/70 dark:bg-white/5 transition-colors">
                    <input
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      onChange={handleFileSelect}
                      className="sr-only"
                    />
                    {proofPreview ? (
                      <div className="space-y-2">
                        <img
                          src={proofPreview}
                          alt="Pratinjau bukti pembayaran"
                          className="max-h-44 mx-auto rounded-xl border border-gray-200 dark:border-white/15 object-contain bg-white"
                        />
                        <span className="inline-block text-[11px] font-bold text-[#70B325] dark:text-[#8FE032]">
                          {proofFile?.name} (Klik untuk ganti gambar)
                        </span>
                      </div>
                    ) : (
                      <div className="space-y-1.5 py-2">
                        <div className="w-10 h-10 rounded-xl bg-[#E9F4DE] dark:bg-[#70B325]/20 text-[#70B325] dark:text-[#8FE032] flex items-center justify-center mx-auto">
                          <IconUpload className="w-5 h-5" />
                        </div>
                        <span className="block text-xs font-extrabold text-gray-800 dark:text-gray-200">
                          Pilih Foto / Screenshot Bukti Bayar
                        </span>
                        <span className="block text-[10px] text-gray-400">
                          Format JPG, PNG, atau WEBP (maks. 5 MB)
                        </span>
                      </div>
                    )}
                  </label>
                </div>

                {error && (
                  <div className="bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/50 text-red-700 dark:text-red-300 p-3 rounded-xl text-xs font-bold flex items-start gap-2">
                    <IconAlertTriangle className="w-4 h-4 flex-shrink-0 mt-0.5" />
                    <span>{error}</span>
                  </div>
                )}

                <button
                  type="submit"
                  disabled={uploading || !proofFile}
                  className="w-full min-h-[46px] bg-[#70B325] hover:bg-[#5F9A1E] disabled:bg-gray-300 dark:disabled:bg-gray-800 disabled:text-gray-500 text-white font-black text-xs sm:text-sm rounded-xl transition-all shadow-xs flex items-center justify-center gap-2 cursor-pointer"
                >
                  <IconCheck className="w-4 h-4" />
                  <span>{uploading ? 'Mengunggah Bukti...' : 'Kirim Bukti Pembayaran'}</span>
                </button>
              </form>

              {status === 'waiting_approval' && showReuploadForm && (
                <button
                  type="button"
                  onClick={() => setShowReuploadForm(false)}
                  className="w-full text-center text-xs font-bold text-gray-500 hover:text-gray-700 dark:hover:text-gray-200 py-1 cursor-pointer"
                >
                  Batal Ganti Bukti
                </button>
              )}

              {onBackToSelect && status === 'pending' && (
                <button
                  type="button"
                  onClick={onBackToSelect}
                  className="w-full text-center text-xs text-gray-400 hover:text-gray-600 dark:hover:text-gray-300 py-1 cursor-pointer"
                >
                  Kembali ke Pilihan Paket
                </button>
              )}
            </>
          )}
        </div>
      )}

      {/* QRIS ZOOM LIGHTBOX */}
      {zoomedQrisUrl && (
        <div
          role="dialog"
          aria-modal="true"
          onClick={() => setZoomedQrisUrl(null)}
          className="fixed inset-0 z-[10050] bg-black/80 flex items-center justify-center p-4 cursor-pointer"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-white rounded-3xl p-4 sm:p-6 max-w-md w-full space-y-4 text-center relative cursor-default"
          >
            <button
              type="button"
              onClick={() => setZoomedQrisUrl(null)}
              className="absolute top-3 right-3 p-2 rounded-full bg-gray-100 hover:bg-gray-200 text-gray-700 cursor-pointer"
              aria-label="Tutup perbesaran QRIS"
            >
              <IconClose className="w-4 h-4" />
            </button>
            <div>
              <h4 className="text-sm font-black text-gray-900">
                {qris.merchant_name || 'QRIS Pembayaran Sebaris.id'}
              </h4>
              {isDynamicQrisRendered && (
                <p className="text-sm font-black text-[#48781B] mt-0.5">
                  Rp {Number(totalPrice).toLocaleString('id-ID')}
                </p>
              )}
            </div>
            <img
              src={zoomedQrisUrl}
              alt="QRIS Diperbesar"
              className="w-full max-h-[62vh] object-contain mx-auto rounded-xl"
            />
            <button
              type="button"
              disabled={downloadingQr}
              onClick={handleDownloadQrisCard}
              className="w-full min-h-[44px] py-2.5 rounded-xl bg-[#70B325] hover:bg-[#5F9A1E] text-white font-black text-xs cursor-pointer inline-flex items-center justify-center gap-2"
            >
              <IconDownload className="w-4 h-4" />
              <span>{downloadingQr ? 'Menyiapkan...' : 'Unduh Gambar QRIS'}</span>
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
