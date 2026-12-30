import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { Link } from 'react-router-dom'
import { api } from '../api/client'
import ManualPaymentSection from './ManualPaymentSection'
import { IconCheckCircle, IconClock, IconClose, IconExternal, IconFileText } from './Icons'

export default function PendingPaymentModal({
  isOpen,
  onClose,
  vote,
  onConfirmed,
  onStatusUpdated,
}) {
  const [statusData, setStatusData] = useState(null)
  const [loading, setLoading] = useState(true)
  const [checkingGateway, setCheckingGateway] = useState(false)

  useEffect(() => {
    if (!isOpen || !vote?.reference_id) return
    let active = true
    setLoading(true)

    api(`/votes/${vote.reference_id}/status`)
      .then((res) => {
        if (!active) return
        setStatusData(res)
        if (res?.is_confirmed && onConfirmed) {
          onConfirmed(res.data)
          onClose()
        }
      })
      .catch(() => {
        if (active) setStatusData(null)
      })
      .finally(() => {
        if (active) setLoading(false)
      })

    return () => {
      active = false
    }
  }, [isOpen, vote?.reference_id])

  const activeVote = statusData?.data || vote
  const isAutoGateway =
    activeVote?.payment_method === 'ipaymu' || activeVote?.payment_method === 'doku'
  const gatewayLabel = activeVote?.payment_method === 'ipaymu' ? 'iPaymu' : 'DOKU'
  const gatewayUrl = activeVote?.ipaymu_payment_url || activeVote?.doku_payment_url || null

  // Auto-poll pending gateway status while modal is open
  useEffect(() => {
    if (!isOpen || !isAutoGateway || !activeVote?.reference_id || activeVote?.status !== 'pending') {
      return
    }
    let mounted = true
    const timer = setInterval(async () => {
      try {
        const res = await api(`/votes/${activeVote.reference_id}/status`)
        if (!mounted) return
        setStatusData(res)
        if (res?.is_confirmed) {
          clearInterval(timer)
          if (onConfirmed) onConfirmed(res.data)
          onClose()
        } else if (res?.is_rejected && onStatusUpdated) {
          onStatusUpdated(res.data)
        }
      } catch {
        // ignore transient polling error
      }
    }, 4500)
    return () => {
      mounted = false
      clearInterval(timer)
    }
  }, [isOpen, isAutoGateway, activeVote?.reference_id, activeVote?.status, onConfirmed, onStatusUpdated, onClose])

  useEffect(() => {
    if (!isOpen) return
    const onKeyDown = (e) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [isOpen, onClose])

  if (!isOpen || !vote) return null

  async function handleManualGatewayCheck() {
    if (!activeVote?.reference_id || checkingGateway) return
    setCheckingGateway(true)
    try {
      const res = await api(`/votes/${activeVote.reference_id}/status`)
      setStatusData(res)
      if (res?.is_confirmed) {
        if (onConfirmed) onConfirmed(res.data)
        onClose()
      } else if (onStatusUpdated && res?.data) {
        onStatusUpdated(res.data)
      }
    } catch {
      // ignore
    } finally {
      setCheckingGateway(false)
    }
  }

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      onClick={onClose}
      className="fixed inset-0 z-[10010] flex items-center justify-center p-2.5 sm:p-4 bg-black/70 backdrop-blur-xs animate-fadeIn overflow-y-auto cursor-pointer"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="bg-white dark:bg-[#151C14] text-[#262A25] dark:text-gray-100 rounded-2xl sm:rounded-3xl max-w-lg w-full p-4 sm:p-7 shadow-2xl border border-gray-100 dark:border-white/10 relative my-auto max-h-[93dvh] overflow-y-auto cursor-default"
      >
        <button
          type="button"
          onClick={onClose}
          aria-label="Tutup dialog pembayaran"
          className="absolute top-3 right-3 sm:top-4 sm:right-4 min-w-[40px] min-h-[40px] flex items-center justify-center text-gray-400 hover:text-gray-700 dark:hover:text-white rounded-full hover:bg-gray-100 dark:hover:bg-white/10 transition-colors cursor-pointer"
        >
          <IconClose className="w-5 h-5" />
        </button>

        <div className="pb-4 pr-8 border-b border-gray-100 dark:border-white/10">
          <span className="text-[10px] font-black uppercase text-[#70B325] dark:text-[#8FE032] tracking-wider block">
            Pembayaran Vote Resmi
          </span>
          <h3 className="text-base sm:text-lg font-black text-[#262A25] dark:text-white truncate">
            {activeVote.finalist?.name || activeVote.finalist_name || 'Kandidat Pilihan'}
          </h3>
          <p className="text-xs text-gray-500 dark:text-gray-400 truncate">
            {activeVote.finalist?.category_name || activeVote.category_name || 'Sebaris.id'}
          </p>
        </div>

        <div className="mt-5">
          {loading ? (
            <div className="py-10 text-center text-xs text-gray-400">
              Memuat detail transaksi...
            </div>
          ) : isAutoGateway ? (
            <div className="space-y-4">
              <div className="bg-[#F8FAF7] dark:bg-white/5 border border-[#D5E6C4] dark:border-white/10 rounded-2xl p-4 space-y-2.5">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="font-mono font-black text-gray-800 dark:text-white">
                    {activeVote.reference_id}
                  </span>
                  <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-black bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300">
                    <IconClock className="w-3.5 h-3.5" />
                    <span>
                      {activeVote.status === 'rejected'
                        ? 'Kedaluwarsa / Batal'
                        : `Menunggu Bayar ${gatewayLabel}`}
                    </span>
                  </span>
                </div>
                <div className="pt-2 border-t border-gray-200/70 dark:border-white/10 flex items-baseline justify-between">
                  <span className="text-[11px] font-bold text-gray-500 dark:text-gray-400">
                    Tagihan ({activeVote.vote_amount} Suara)
                  </span>
                  <span className="text-lg font-black text-[#70B325] dark:text-[#8FE032]">
                    Rp {Number(activeVote.total_price || 0).toLocaleString('id-ID')}
                  </span>
                </div>
              </div>

              <p className="text-xs text-gray-600 dark:text-gray-300 leading-relaxed">
                Transaksi ini menggunakan pembayaran otomatis <strong>{gatewayLabel}</strong> (tanpa perlu unggah bukti manual). Suara akan masuk otomatis begitu pembayaran diselesaikan.
              </p>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {gatewayUrl && activeVote.status === 'pending' && (
                  <a
                    href={gatewayUrl}
                    className="min-h-[44px] px-4 py-2.5 rounded-xl bg-[#70B325] hover:bg-[#5F9A1E] text-white font-black text-xs inline-flex items-center justify-center gap-2 no-underline"
                  >
                    <IconExternal className="w-4 h-4" />
                    <span>Lanjutkan Bayar di {gatewayLabel}</span>
                  </a>
                )}
                <button
                  type="button"
                  disabled={checkingGateway}
                  onClick={handleManualGatewayCheck}
                  className="min-h-[44px] px-4 py-2.5 rounded-xl border border-gray-200 dark:border-white/15 text-xs font-bold text-gray-700 dark:text-gray-200 hover:bg-gray-50 dark:hover:bg-white/5 cursor-pointer inline-flex items-center justify-center gap-2 disabled:opacity-60"
                >
                  <IconCheckCircle className="w-4 h-4 text-[#70B325]" />
                  <span>{checkingGateway ? 'Memeriksa...' : 'Cek Status Otomatis'}</span>
                </button>
              </div>

              {activeVote.reference_id && (
                <Link
                  to={`/bukti/${activeVote.reference_id}`}
                  onClick={onClose}
                  className="w-full min-h-[42px] px-4 py-2 rounded-xl bg-gray-100 dark:bg-white/10 hover:bg-gray-200 dark:hover:bg-white/15 text-xs font-extrabold text-gray-800 dark:text-white inline-flex items-center justify-center gap-2 no-underline"
                >
                  <IconFileText className="w-4 h-4 text-[#70B325]" />
                  <span>Buka Halaman Bukti &amp; Status</span>
                </Link>
              )}
            </div>
          ) : (
            <ManualPaymentSection
              referenceId={activeVote.reference_id}
              totalPrice={activeVote.total_price}
              voteAmount={activeVote.vote_amount}
              candidateName={activeVote.finalist?.name || activeVote.finalist_name || ''}
              initialPaymentMethod={activeVote.payment_method || 'qris'}
              initialBank={statusData?.bank || null}
              availableMethods={statusData?.payment_methods || null}
              qrisDynamicPayload={
                statusData?.payment_methods?.qris?.dynamic_payload ||
                activeVote.qris_dynamic_payload ||
                null
              }
              initialStatus={activeVote.status}
              initialProofUrl={statusData?.payment_proof_url || activeVote.payment_proof_url || null}
              initialRejectionReason={activeVote.rejection_reason || null}
              initialSenderName={activeVote.sender_name || ''}
              expiresAt={activeVote.expires_at || null}
              onStatusChange={(updated) => {
                if (onStatusUpdated) onStatusUpdated(updated)
              }}
              onConfirmed={(confirmedVote) => {
                if (onConfirmed) onConfirmed(confirmedVote)
                onClose()
              }}
              onClose={onClose}
            />
          )}
        </div>
      </div>
    </div>,
    document.body
  )
}
