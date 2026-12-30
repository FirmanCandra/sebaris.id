import { useState, useEffect } from 'react'
import { Link } from 'react-router-dom'
import { IconClose, IconCheck, IconSearch, IconCheckVote, IconFileText, IconClock, IconXCircle, IconUpload } from './Icons'
import { api } from '../api/client'
import EReceiptModal from './EReceiptModal'
import PendingPaymentModal from './PendingPaymentModal'

function getStatusBadge(status, paymentMethod) {
  const isAutoGateway = paymentMethod === 'ipaymu' || paymentMethod === 'doku'
  switch (status) {
    case 'confirmed':
      return {
        label: 'Terverifikasi & Sah',
        cls: 'text-[#558223] bg-[#E9F4DE] dark:bg-[#70B325]/20 dark:text-[#8FE032]',
        Icon: IconCheck,
      }
    case 'waiting_approval':
      return {
        label: 'Menunggu Approval Admin',
        cls: 'text-sky-700 bg-sky-50 dark:bg-sky-950/50 dark:text-sky-300',
        Icon: IconClock,
      }
    case 'rejected':
      return {
        label: isAutoGateway ? 'Gagal / Kedaluwarsa' : 'Ditolak Admin',
        cls: 'text-red-700 bg-red-50 dark:bg-red-950/50 dark:text-red-300',
        Icon: IconXCircle,
      }
    default:
      return {
        label: isAutoGateway ? 'Menunggu Pembayaran Otomatis' : 'Belum Upload Bukti Bayar',
        cls: 'text-amber-800 bg-amber-50 dark:bg-amber-950/50 dark:text-amber-300',
        Icon: IconClock,
      }
  }
}

export default function CheckVoteModal({ isOpen, onClose, initialQuery = '' }) {
  const [query, setQuery] = useState(initialQuery)
  const [results, setResults] = useState([])
  const [loading, setLoading] = useState(false)
  const [searched, setSearched] = useState(false)
  const [selectedReceipt, setSelectedReceipt] = useState(null)
  const [selectedPendingVote, setSelectedPendingVote] = useState(null)

  useEffect(() => {
    if (!isOpen) return
    const onKeyDown = (e) => {
      if (e.key === 'Escape' && !selectedReceipt && !selectedPendingVote) onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [isOpen, onClose, selectedReceipt, selectedPendingVote])

  if (!isOpen) return null

  async function runSearch(searchStr) {
    if (!searchStr.trim()) return
    setLoading(true)
    setSearched(true)
    try {
      const res = await api(`/votes/check?query=${encodeURIComponent(searchStr.trim())}`)
      setResults(res.data || [])
    } catch {
      setResults([])
    } finally {
      setLoading(false)
    }
  }

  async function handleSearch(e) {
    e.preventDefault()
    await runSearch(query)
  }

  return (
    <>
      <div
        className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs animate-fadeIn"
        role="dialog"
        aria-modal="true"
        aria-labelledby="check-vote-title"
      >
        <div className="bg-white dark:bg-[#151C14] text-[#262A25] dark:text-gray-100 rounded-3xl max-w-lg w-full p-6 shadow-2xl border border-gray-100 dark:border-white/10 relative max-h-[90vh] overflow-y-auto">
          <button
            type="button"
            onClick={onClose}
            className="absolute top-4 right-4 p-2 text-gray-400 hover:text-gray-700 dark:hover:text-white rounded-full hover:bg-gray-100 dark:hover:bg-white/10 transition-colors cursor-pointer"
            aria-label="Tutup dialog"
          >
            <IconClose className="w-5 h-5" />
          </button>

          {/* Modal Header */}
          <div className="flex items-center gap-3 mb-4 pr-8">
            <div className="w-10 h-10 rounded-xl bg-[#F4F9EE] dark:bg-[#70B325]/20 text-[#70B325] dark:text-[#8FE032] flex items-center justify-center flex-shrink-0">
              <IconCheckVote className="w-6 h-6" />
            </div>
            <div>
              <h2 id="check-vote-title" className="text-lg font-extrabold text-[#262A25] dark:text-white">
                Cek Suara &amp; Status Pembayaran
              </h2>
              <p className="text-xs text-gray-500 dark:text-gray-400">
                Verifikasi keaslian suara atau unggah bukti pembayaran yang tertunda
              </p>
            </div>
          </div>

          {/* Search Input Form */}
          <form onSubmit={handleSearch} className="space-y-3 mb-5">
            <label htmlFor="vote-query-input" className="block text-xs font-bold text-gray-700 dark:text-gray-300">
              ID Voting, Kode Transaksi, atau Nomor Kontak
            </label>
            <div className="relative">
              <input
                id="vote-query-input"
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Contoh: SVT-20261210-XXXXXX atau 081234567890"
                className="w-full h-11 pl-10 pr-24 text-sm bg-gray-50 dark:bg-white/5 border border-gray-200 dark:border-white/10 rounded-xl focus:bg-white dark:focus:bg-white/10 focus:border-[#70B325] focus:outline-none text-[#262A25] dark:text-white"
                required
              />
              <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-gray-400">
                <IconSearch className="w-4 h-4" />
              </span>
              <button
                type="submit"
                disabled={loading}
                className="absolute right-1.5 top-1.5 bottom-1.5 px-3.5 bg-[#70B325] hover:bg-[#5F9A1E] text-white text-xs font-bold rounded-lg transition-colors flex items-center gap-1 cursor-pointer"
              >
                {loading ? 'Mengecek...' : 'Cari'}
              </button>
            </div>
            <p className="text-[11px] text-gray-400">
              Tips: Masukkan nomor HP/email atau Order ID SVT-... yang Anda gunakan saat memilih.
            </p>
          </form>

          {/* Verification Results */}
          {searched && (
            <div className="border-t border-gray-100 dark:border-white/10 pt-4 space-y-3">
              {results.length > 0 ? (
                results.map((vote) => {
                  const badge = getStatusBadge(vote.status, vote.payment_method)
                  const BadgeIcon = badge.Icon
                  return (
                    <div
                      key={vote.id}
                      className="bg-[#F8FAF7] dark:bg-white/5 border border-[#E1ECD7] dark:border-white/10 rounded-2xl p-4 space-y-2.5"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-gray-200/70 dark:border-white/10">
                        <span className={`inline-flex items-center gap-1.5 text-xs font-bold px-2.5 py-1 rounded-full ${badge.cls}`}>
                          <BadgeIcon className="w-3.5 h-3.5" />
                          <span>{badge.label}</span>
                        </span>
                        <span className="font-mono text-xs font-black text-gray-700 dark:text-gray-200">
                          {vote.reference_id || `SVT-${vote.id}`}
                        </span>
                      </div>

                      <div className="grid grid-cols-2 gap-2 text-xs">
                        <div>
                          <span className="text-gray-400 block text-[10px]">Ajang / Sesi</span>
                          <span className="font-semibold text-gray-800 dark:text-gray-200">
                            {vote.finalist?.category_name || 'Voting Sebaris.id'}
                          </span>
                        </div>
                        <div>
                          <span className="text-gray-400 block text-[10px]">Kandidat Pilihan</span>
                          <span className="font-black text-[#70B325] dark:text-[#8FE032]">
                            {vote.finalist?.name || 'Kandidat'}
                          </span>
                        </div>
                        <div>
                          <span className="text-gray-400 block text-[10px]">Jumlah Suara</span>
                          <span className="font-bold text-gray-800 dark:text-gray-200">
                            +{vote.vote_amount} Suara ({vote.type === 'free' ? 'Gratis' : `Rp ${Number(vote.total_price || 0).toLocaleString('id-ID')}`})
                          </span>
                        </div>
                        <div>
                          <span className="text-gray-400 block text-[10px]">Waktu Transaksi</span>
                          <span className="text-gray-600 dark:text-gray-300">
                            {vote.created_at ? new Date(vote.created_at).toLocaleDateString('id-ID') : '-'}
                          </span>
                        </div>
                      </div>

                      {vote.status === 'rejected' && vote.rejection_reason && (
                        <div className="p-2.5 rounded-xl bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900/50 text-[11px] text-red-700 dark:text-red-300 font-semibold">
                          Alasan ditolak: {vote.rejection_reason}
                        </div>
                      )}

                      <div className="pt-2 border-t border-dashed border-gray-200 dark:border-white/10 flex flex-wrap items-center justify-between gap-2">
                        <span className="text-[11px] text-gray-500 dark:text-gray-400 font-mono truncate max-w-[190px]">
                          {vote.voter_name} ({vote.voter_whatsapp || vote.voter_contact})
                        </span>

                        <div className="flex flex-wrap items-center gap-2">
                          {vote.reference_id && (
                            <Link
                              to={`/bukti/${vote.reference_id}`}
                              onClick={onClose}
                              className="px-2.5 py-1.5 rounded-xl border border-gray-200 dark:border-white/15 text-[11px] font-extrabold text-gray-700 dark:text-gray-200 hover:border-[#70B325] inline-flex items-center gap-1 min-h-[36px] no-underline"
                            >
                              <IconFileText className="w-3.5 h-3.5 text-[#70B325]" />
                              <span>Halaman Bukti</span>
                            </Link>
                          )}

                          {vote.status === 'confirmed' ? (
                            <button
                              type="button"
                              onClick={() => setSelectedReceipt(vote)}
                              className="text-xs font-bold text-[#70B325] dark:text-[#8FE032] hover:underline cursor-pointer inline-flex items-center gap-1 min-h-[36px]"
                            >
                              <IconFileText className="w-3.5 h-3.5" />
                              <span>E-Receipt</span>
                            </button>
                          ) : vote.type === 'paid' ? (
                            <button
                              type="button"
                              onClick={() => setSelectedPendingVote(vote)}
                              className="px-3 py-1.5 rounded-xl bg-[#70B325] hover:bg-[#5F9A1E] text-white text-xs font-bold cursor-pointer inline-flex items-center gap-1.5 min-h-[36px]"
                            >
                              <IconUpload className="w-3.5 h-3.5" />
                              <span>
                                {vote.payment_method === 'ipaymu' || vote.payment_method === 'doku'
                                  ? 'Lanjutkan Bayar / Cek Status'
                                  : vote.status === 'waiting_approval'
                                  ? 'Detail / Ganti Bukti'
                                  : vote.status === 'rejected'
                                  ? 'Upload Ulang Bukti'
                                  : 'Bayar & Upload Bukti'}
                              </span>
                            </button>
                          ) : null}
                        </div>
                      </div>
                    </div>
                  )
                })
              ) : (
                <div className="bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/40 rounded-2xl p-5 text-center space-y-1">
                  <p className="text-xs font-bold text-amber-900 dark:text-amber-200">
                    Data voting tidak ditemukan
                  </p>
                  <p className="text-[11px] text-amber-700 dark:text-amber-300">
                    Tidak ditemukan catatan vote untuk kata kunci &quot;{query}&quot;. Pastikan nomor HP/Email atau Kode Transaksi sudah tepat.
                  </p>
                </div>
              )}
            </div>
          )}

          <div className="mt-5 flex justify-end">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[40px] px-4 py-2 text-xs font-bold text-gray-600 dark:text-gray-300 hover:text-gray-900 dark:hover:text-white bg-gray-100 dark:bg-white/10 hover:bg-gray-200 dark:hover:bg-white/15 rounded-xl transition-colors cursor-pointer"
            >
              Tutup
            </button>
          </div>
        </div>
      </div>

      {/* Embedded E-Receipt Viewer */}
      {selectedReceipt && (
        <EReceiptModal
          isOpen={true}
          onClose={() => setSelectedReceipt(null)}
          data={{
            ...selectedReceipt,
            finalist_name: selectedReceipt.finalist?.name,
            category_name: selectedReceipt.finalist?.category_name,
          }}
        />
      )}

      {/* Pending / Rejected Payment Proof Upload Modal */}
      {selectedPendingVote && (
        <PendingPaymentModal
          isOpen={true}
          onClose={() => setSelectedPendingVote(null)}
          vote={selectedPendingVote}
          onStatusUpdated={() => runSearch(query)}
          onConfirmed={(confirmedVote) => {
            runSearch(query)
            setSelectedReceipt({
              ...confirmedVote,
              finalist_name: confirmedVote.finalist?.name,
              category_name: confirmedVote.finalist?.category_name,
            })
          }}
        />
      )}
    </>
  )
}
