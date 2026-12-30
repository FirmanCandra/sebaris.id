import { useState } from 'react'
import { createPortal } from 'react-dom'
import { Link } from 'react-router-dom'
import { useUserAuth } from '../auth/AuthProvider'
import GoogleSignInButton from './GoogleSignInButton'
import SebarisLogo from './SebarisLogo'
import EReceiptModal from './EReceiptModal'
import PendingPaymentModal from './PendingPaymentModal'
import { IconClose, IconCheckVote, IconChevronRight, IconArrowUpRight, IconUpload } from './Icons'

export default function UserAuthModal({ isOpen, onClose }) {
  const { user, userVotes, loginUserWithGoogle, logoutUser, loadUserVotes } = useUserAuth()
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [activeTab, setActiveTab] = useState('profile') // 'profile' | 'votes'
  const [selectedReceipt, setSelectedReceipt] = useState(null)
  const [selectedPendingVote, setSelectedPendingVote] = useState(null)

  if (!isOpen) return null

  async function handleGoogleCredential(credential) {
    setLoading(true)
    setError('')
    try {
      await loginUserWithGoogle(credential)
      await loadUserVotes()
    } catch (err) {
      setError(err.message || 'Login dengan Google gagal. Silakan coba kembali.')
    } finally {
      setLoading(false)
    }
  }

  return createPortal(
    <>
      <div
        onClick={onClose}
        className="fixed inset-0 z-[9999] bg-black/60 dark:bg-black/80 backdrop-blur-xs flex items-center justify-center p-4 animate-fadeIn pointer-events-auto cursor-pointer"
        role="dialog"
        aria-modal="true"
      >
        <div
          onClick={(e) => e.stopPropagation()}
          className="bg-white dark:bg-[#151C14] text-[#262A25] dark:text-gray-100 rounded-3xl max-w-md w-full p-6 sm:p-7 space-y-5 shadow-2xl border border-gray-100 dark:border-white/10 relative max-h-[90vh] overflow-y-auto transition-colors pointer-events-auto cursor-default"
        >
          {/* Close Button */}
          <button
            type="button"
            onClick={onClose}
            className="absolute top-5 right-5 p-2 rounded-full text-gray-400 hover:text-gray-600 dark:hover:text-white hover:bg-gray-100 dark:hover:bg-white/10 transition-colors cursor-pointer"
            aria-label="Tutup"
          >
            <IconClose className="w-5 h-5" />
          </button>

          {!user ? (
            /* NOT LOGGED IN: SHOW GOOGLE SIGN IN FOR VOTERS */
            <div className="space-y-5 text-center pt-2">
              <div className="flex justify-center mb-1">
                <SebarisLogo size="md" />
              </div>

              <div className="space-y-1.5">
                <h2 className="text-xl font-extrabold text-[#262A25] dark:text-white">
                  Masuk sebagai Pemilih
                </h2>
                <p className="text-xs text-gray-500 dark:text-gray-400 leading-relaxed px-2">
                  Gunakan akun Google Anda untuk memberikan suara dengan cepat, menyimpan bukti voting, dan memantau riwayat pemilihan secara transparan.
                </p>
              </div>

              {error && (
                <div className="bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/50 text-red-700 dark:text-red-300 p-3 rounded-xl text-xs font-bold text-left">
                  {error}
                </div>
              )}

              {/* Google Sign In Button */}
              <div className="pt-2 flex flex-col items-center">
                <GoogleSignInButton
                  onCredentialResponse={handleGoogleCredential}
                  text="continue_with"
                  width={320}
                />
                {loading && (
                  <p className="text-xs text-[#70B325] dark:text-[#8FE032] font-semibold mt-2 animate-pulse">
                    Memverifikasi akun Google...
                  </p>
                )}
              </div>

              <div className="pt-4 border-t border-gray-100 dark:border-white/10 space-y-2">
                <p className="text-[11px] text-gray-400 dark:text-gray-400">
                  Akun yang masuk lewat Google terdaftar sebagai <strong>Pengguna / Pemilih</strong>.
                </p>
                <div className="text-xs text-gray-500 dark:text-gray-400">
                  <span>Anda pengelola sistem? </span>
                  <Link
                    to="/admin/login"
                    onClick={onClose}
                    className="font-bold text-[#70B325] dark:text-[#8FE032] hover:underline"
                  >
                    Masuk Portal Admin
                  </Link>
                </div>
              </div>
            </div>
          ) : (
            /* LOGGED IN: SHOW USER PROFILE & VOTING HISTORY */
            <div className="space-y-5">
              {/* Header User Card */}
              <div className="flex items-center gap-3.5 pb-4 border-b border-gray-100 dark:border-white/10">
                {user.avatar ? (
                  <img
                    src={user.avatar}
                    alt={user.name}
                    className="w-14 h-14 rounded-full object-cover border-2 border-[#70B325] shadow-xs flex-shrink-0"
                    referrerPolicy="no-referrer"
                  />
                ) : (
                  <div className="w-14 h-14 rounded-full bg-[#E9F3DF] dark:bg-[#70B325]/20 text-[#558223] dark:text-[#8FE032] font-black text-xl flex items-center justify-center flex-shrink-0">
                    {user.name?.charAt(0)?.toUpperCase() || 'U'}
                  </div>
                )}
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5 mb-0.5">
                    <span className="text-[10px] font-extrabold uppercase px-2 py-0.5 rounded-full bg-[#E9F3DF] dark:bg-[#70B325]/20 text-[#558223] dark:text-[#8FE032]">
                      Akun Pemilih
                    </span>
                  </div>
                  <h3 className="font-extrabold text-base text-[#262A25] dark:text-white truncate">
                    {user.name}
                  </h3>
                  <p className="text-xs text-gray-500 dark:text-gray-400 truncate">{user.email}</p>
                </div>
              </div>

              {/* Nav Tabs */}
              <div className="flex border-b border-gray-100 dark:border-white/10 gap-4 text-xs font-bold">
                <button
                  type="button"
                  onClick={() => setActiveTab('profile')}
                  className={`pb-2 border-b-2 cursor-pointer transition-colors ${
                    activeTab === 'profile'
                      ? 'border-[#70B325] text-[#70B325] dark:text-[#8FE032]'
                      : 'border-transparent text-gray-400 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-200'
                  }`}
                >
                  Informasi Akun
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('votes')}
                  className={`pb-2 border-b-2 cursor-pointer transition-colors flex items-center gap-1.5 ${
                    activeTab === 'votes'
                      ? 'border-[#70B325] text-[#70B325] dark:text-[#8FE032]'
                      : 'border-transparent text-gray-400 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-200'
                  }`}
                >
                  <span>Riwayat Vote</span>
                  <span className="px-1.5 py-0.2 rounded-full bg-gray-100 dark:bg-white/10 text-gray-600 dark:text-gray-300 text-[10px] font-black">
                    {userVotes.length}
                  </span>
                </button>
              </div>

              {/* Tab 1: Profile Info (Clickable Card) */}
              {activeTab === 'profile' && (
                <div className="space-y-4">
                  <div
                    onClick={() => setActiveTab('votes')}
                    className="bg-[#F8FAF7] dark:bg-white/5 border border-[#CADDB8]/60 dark:border-white/10 hover:border-[#70B325] dark:hover:border-[#70B325] rounded-2xl p-4 space-y-2.5 text-xs cursor-pointer transition-all hover:shadow-md group"
                    title="Klik untuk membuka riwayat & bukti suara"
                  >
                    <div className="flex justify-between items-center">
                      <span className="text-gray-500 dark:text-gray-400">Metode Masuk</span>
                      <span className="font-bold text-gray-800 dark:text-white flex items-center gap-1.5">
                        <span className="w-2 h-2 rounded-full bg-green-500 inline-block" />
                        Google OAuth2
                      </span>
                    </div>
                    <div className="flex justify-between items-center">
                      <span className="text-gray-500 dark:text-gray-400">Peran Akun</span>
                      <span className="font-bold text-[#558223] dark:text-[#8FE032]">Pengguna / Pemilih Publik</span>
                    </div>
                    
                    {/* Clickable Total Vote Row */}
                    <div className="flex justify-between items-center pt-2 border-t border-gray-100 dark:border-white/10">
                      <span className="text-gray-500 dark:text-gray-400 group-hover:text-[#70B325] dark:group-hover:text-[#8FE032] transition-colors font-medium">
                        Total Suara Diberikan
                      </span>
                      <span className="font-black text-[#70B325] dark:text-[#8FE032] flex items-center gap-1 group-hover:underline">
                        <span>{userVotes.length} vote</span>
                        <IconChevronRight className="w-3.5 h-3.5 group-hover:translate-x-1 transition-transform" />
                      </span>
                    </div>

                    <div className="w-full mt-2 py-2 px-3 bg-[#70B325]/10 dark:bg-[#70B325]/20 group-hover:bg-[#70B325] text-[#4E7D1C] dark:text-[#8FE032] group-hover:text-white rounded-xl font-bold flex items-center justify-between transition-all text-xs">
                      <span>{userVotes.length > 0 ? `Buka ${userVotes.length} Bukti & Riwayat Suara` : 'Lihat Riwayat Suara'}</span>
                      <IconChevronRight className="w-4 h-4 group-hover:translate-x-1 transition-transform" />
                    </div>
                  </div>

                  <p className="text-[11px] text-gray-400 dark:text-gray-400 leading-relaxed">
                    Saat Anda memberikan suara pada finalis, nama dan email dari akun Google Anda otomatis digunakan untuk verifikasi keabsahan suara.
                  </p>
                </div>
              )}

              {/* Tab 2: Voting History (Fully Clickable Cards for E-Receipt) */}
              {activeTab === 'votes' && (
                <div className="space-y-3">
                  {userVotes.length === 0 ? (
                    <div className="text-center py-6 text-gray-400 dark:text-gray-400 space-y-1">
                      <IconCheckVote className="w-8 h-8 mx-auto text-gray-300 dark:text-gray-600" />
                      <p className="text-xs font-semibold">Belum ada riwayat suara.</p>
                      <p className="text-[11px] text-gray-400">
                        Suara yang Anda berikan pada kategori voting akan muncul di sini.
                      </p>
                    </div>
                  ) : (
                    <div className="space-y-2.5 max-h-56 overflow-y-auto pr-1">
                      {userVotes.map((v) => {
                        const isConfirmed = v.status === 'confirmed'
                        const isWaiting = v.status === 'waiting_approval'
                        const isRejected = v.status === 'rejected'

                        return (
                          <div
                            key={v.id}
                            onClick={() => {
                              if (isConfirmed) {
                                setSelectedReceipt({
                                  ...v,
                                  voter_name: user?.name,
                                  voter_contact: user?.email,
                                })
                              } else if (v.type === 'paid') {
                                setSelectedPendingVote(v)
                              }
                            }}
                            className="p-3.5 rounded-2xl bg-[#F8FAF7] dark:bg-white/5 border border-gray-200/80 dark:border-white/10 hover:border-[#70B325] dark:hover:border-[#70B325] hover:shadow-md transition-all flex items-center justify-between gap-3 text-xs cursor-pointer group active:scale-[0.99]"
                            title={isConfirmed ? 'Klik untuk membuka bukti sah e-receipt suara ini' : 'Klik untuk cek atau unggah bukti pembayaran'}
                          >
                            <div className="min-w-0 flex-1">
                              <span className="font-black text-sm text-[#262A25] dark:text-white group-hover:text-[#70B325] dark:group-hover:text-[#8FE032] transition-colors block truncate">
                                {v.finalist_name}
                              </span>
                              <span className="text-[11px] font-semibold text-gray-500 dark:text-gray-400 block truncate mt-0.5">
                                {v.category_name}
                              </span>
                              <div className="flex flex-wrap items-center gap-2 text-[10px] text-gray-400 mt-1">
                                <span>{v.created_at}</span>
                                {v.reference_id && (
                                  <span className="font-mono bg-black/5 dark:bg-white/10 px-1.5 py-0.2 rounded text-gray-600 dark:text-gray-300">
                                    #{v.reference_id}
                                  </span>
                                )}
                              </div>
                            </div>

                            <div className="text-right flex-shrink-0 space-y-1 flex flex-col items-end">
                              <span
                                className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[10px] font-black border ${
                                  isConfirmed
                                    ? 'bg-[#EBF7E3] dark:bg-[#70B325]/20 text-[#48781B] dark:text-[#8FE032] border-[#70B325]/20'
                                    : isWaiting
                                    ? 'bg-sky-50 dark:bg-sky-950/50 text-sky-700 dark:text-sky-300 border-sky-200 dark:border-sky-800/40'
                                    : isRejected
                                    ? 'bg-red-50 dark:bg-red-950/50 text-red-700 dark:text-red-300 border-red-200 dark:border-red-800/40'
                                    : 'bg-amber-50 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-800/40'
                                }`}
                              >
                                {isConfirmed
                                  ? `${v.vote_amount} Suara Sah`
                                  : isWaiting
                                  ? 'Menunggu Approval'
                                  : isRejected
                                  ? (v.payment_method === 'ipaymu' || v.payment_method === 'doku' ? 'Kedaluwarsa' : 'Ditolak Admin')
                                  : (v.payment_method === 'ipaymu' || v.payment_method === 'doku' ? 'Menunggu Bayar' : 'Belum Upload Bukti')}
                              </span>
                              <span className="inline-flex items-center gap-1 text-[10px] font-bold text-[#70B325] dark:text-[#8FE032] group-hover:underline">
                                {isConfirmed ? (
                                  <>
                                    <span>Lihat Bukti</span>
                                    <IconArrowUpRight className="w-3 h-3" />
                                  </>
                                ) : v.payment_method === 'ipaymu' || v.payment_method === 'doku' ? (
                                  <>
                                    <span>Bayar / Cek Status</span>
                                    <IconArrowUpRight className="w-3 h-3" />
                                  </>
                                ) : (
                                  <>
                                    <IconUpload className="w-3 h-3" />
                                    <span>{isWaiting ? 'Detail Bayar' : 'Upload Bukti'}</span>
                                  </>
                                )}
                              </span>
                            </div>
                          </div>
                        )
                      })}
                    </div>
                  )}
                </div>
              )}

              {/* Footer Buttons */}
              <div className="pt-3 border-t border-gray-100 dark:border-white/10 flex items-center justify-between gap-3">
                <button
                  type="button"
                  onClick={async (e) => {
                    e.stopPropagation()
                    try {
                      await logoutUser()
                    } finally {
                      onClose()
                    }
                  }}
                  className="px-4 py-2 rounded-xl text-xs font-bold text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 transition-colors cursor-pointer"
                >
                  Keluar Akun Google
                </button>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation()
                    onClose()
                  }}
                  className="px-5 py-2 rounded-xl text-xs font-bold bg-[#70B325] hover:bg-[#5F9A1E] text-white transition-colors cursor-pointer shadow-xs"
                >
                  Selesai
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* POP-UP E-RECEIPT BUKTI SAH VOTING */}
      {selectedReceipt && (
        <EReceiptModal
          isOpen={!!selectedReceipt}
          onClose={() => setSelectedReceipt(null)}
          data={selectedReceipt}
        />
      )}

      {/* POP-UP UPLOAD BUKTI PEMBAYARAN TERTUNDA */}
      {selectedPendingVote && (
        <PendingPaymentModal
          isOpen={!!selectedPendingVote}
          onClose={() => setSelectedPendingVote(null)}
          vote={selectedPendingVote}
          onStatusUpdated={() => loadUserVotes()}
          onConfirmed={(confirmedVote) => {
            loadUserVotes()
            setSelectedReceipt({
              ...confirmedVote,
              voter_name: user?.name,
              voter_contact: user?.email,
              finalist_name: confirmedVote.finalist?.name || selectedPendingVote.finalist_name,
              category_name: confirmedVote.finalist?.category_name || selectedPendingVote.category_name,
            })
          }}
        />
      )}
    </>,
    document.body
  )
}
