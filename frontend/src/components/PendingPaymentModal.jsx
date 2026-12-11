import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { api } from '../api/client'
import ManualPaymentSection from './ManualPaymentSection'
import { IconClose } from './Icons'

export default function PendingPaymentModal({
  isOpen,
  onClose,
  vote,
  onConfirmed,
  onStatusUpdated,
}) {
  const [statusData, setStatusData] = useState(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    if (!isOpen || !vote?.reference_id) return
    let active = true
    setLoading(true)

    api(`/votes/${vote.reference_id}/status`)
      .then((res) => {
        if (active) setStatusData(res)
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

  useEffect(() => {
    if (!isOpen) return
    const onKeyDown = (e) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [isOpen, onClose])

  if (!isOpen || !vote) return null

  const activeVote = statusData?.data || vote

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
