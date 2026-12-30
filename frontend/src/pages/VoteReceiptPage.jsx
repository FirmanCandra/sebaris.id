import { useCallback, useEffect, useState } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import { api, resolveStorageUrl } from '../api/client'
import PublicHeader from '../components/PublicHeader'
import PublicFooter from '../components/PublicFooter'
import CheckVoteModal from '../components/CheckVoteModal'
import ManualPaymentSection from '../components/ManualPaymentSection'
import SebarisLogo from '../components/SebarisLogo'
import {
  IconAlertTriangle,
  IconArrowUpRight,
  IconCheck,
  IconCheckCircle,
  IconCheckVote,
  IconClock,
  IconCopy,
  IconDownload,
  IconExternal,
  IconLink,
  IconUpload,
  IconWhatsApp,
  IconXCircle,
} from '../components/Icons'

function formatDateTimeWib(isoStr) {
  if (!isoStr) return '-'
  try {
    return (
      new Date(isoStr).toLocaleString('id-ID', {
        day: 'numeric',
        month: 'long',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      }) + ' WIB'
    )
  } catch {
    return isoStr
  }
}

export default function VoteReceiptPage() {
  const { referenceId } = useParams()
  const [searchParams] = useSearchParams()
  const [payload, setPayload] = useState(null)
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState('')
  const [copiedKey, setCopiedKey] = useState('')
  const [checkVoteOpen, setCheckVoteOpen] = useState(false)
  const [showReplaceProof, setShowReplaceProof] = useState(false)

  const fetchReceiptStatus = useCallback(
    async (silent = false) => {
      if (!referenceId) return
      if (!silent) setLoading(true)
      else setRefreshing(true)
      setError('')

      try {
        const trxId = searchParams.get('trx_id') || ''
        const sid = searchParams.get('sid') || ''
        const qs = new URLSearchParams()
        if (trxId) qs.set('trx_id', trxId)
        if (sid) qs.set('sid', sid)
        const suffix = qs.toString() ? `?${qs.toString()}` : ''
        const res = await api(`/votes/${encodeURIComponent(referenceId)}/status${suffix}`)
        setPayload(res)
      } catch (err) {
        if (!silent) {
          setError(
            err.status === 404
              ? `Data transaksi dengan kode "${referenceId}" tidak ditemukan.`
              : err.message || 'Gagal memuat data bukti status transaksi.'
          )
        }
      } finally {
        setLoading(false)
        setRefreshing(false)
      }
    },
    [referenceId, searchParams]
  )

  useEffect(() => {
    fetchReceiptStatus(false)
  }, [fetchReceiptStatus])

  const vote = payload?.data || null
  const status = vote?.status || 'pending'

  const isGatewayMethod = vote?.payment_method === 'doku' || vote?.payment_method === 'ipaymu'

  // Auto-poll while waiting_approval or pending gateway payment
  useEffect(() => {
    const shouldPoll =
      status === 'waiting_approval' ||
      (isGatewayMethod && status === 'pending')
    if (!referenceId || !shouldPoll) return
    const timer = setInterval(() => {
      fetchReceiptStatus(true)
    }, isGatewayMethod ? 4000 : 6000)
    return () => clearInterval(timer)
  }, [referenceId, status, isGatewayMethod, fetchReceiptStatus])

  function handleCopy(text, key) {
    if (!text) return
    navigator.clipboard.writeText(String(text))
    setCopiedKey(key)
    setTimeout(() => setCopiedKey(''), 2200)
  }

  function handlePrint() {
    window.print()
  }

  const finalistName = vote?.finalist?.name || 'Kandidat Pilihan'
  const categoryName = vote?.finalist?.category_name || 'Ajang Voting Sebaris.id'
  const categoryLink = vote?.finalist?.category_slug
    ? `/voting/${vote.finalist.category_slug}`
    : vote?.finalist?.category_id
    ? `/voting/${vote.finalist.category_id}`
    : '/events'

  const isFree = vote?.type === 'free' || Number(vote?.total_price || 0) === 0
  const totalFormatted = isFree
    ? 'GRATIS'
    : `Rp ${Number(vote?.total_price || 0).toLocaleString('id-ID')}`

  const shareUrl =
    typeof window !== 'undefined'
      ? window.location.href
      : `https://sebarisproject.id/bukti/${referenceId}`

  function handleShareWhatsApp() {
    if (!vote) return
    const text =
      status === 'confirmed'
        ? `Bukti resmi dukungan ${vote.vote_amount} suara sah untuk *${finalistName}* di ajang *${categoryName}* (Sebaris.id).\n\nKode Bukti: ${vote.reference_id}\nStatus: DISETUJUI & SAH\nDetail E-Receipt: ${shareUrl}`
        : `Tautan status transaksi voting Sebaris.id:\nKode: ${vote.reference_id}\nKandidat: ${finalistName}\nCek status: ${shareUrl}`
    window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, '_blank', 'noopener,noreferrer')
  }

  return (
    <div className="min-h-screen flex flex-col bg-[#F4F7F2] dark:bg-[#0F140E] text-[#262A25] dark:text-gray-100 print:bg-white print:text-black">
      <div className="print:hidden">
        <PublicHeader onOpenCheckVote={() => setCheckVoteOpen(true)} />
      </div>

      <main className="flex-1 w-full max-w-2xl mx-auto px-3 sm:px-4 pt-20 pb-14 sm:pt-28 print:p-0 print:max-w-none">
        {loading ? (
          <div className="bg-white dark:bg-[#151C14] border border-gray-200 dark:border-white/10 rounded-3xl p-10 text-center space-y-3 shadow-sm">
            <div className="w-8 h-8 border-3 border-[#70B325] border-t-transparent rounded-full animate-spin mx-auto" />
            <p className="text-sm font-bold text-gray-600 dark:text-gray-300">
              Memuat dokumen bukti status transaksi...
            </p>
          </div>
        ) : error || !vote ? (
          <div className="bg-white dark:bg-[#151C14] border border-red-200 dark:border-red-900/40 rounded-3xl p-8 text-center space-y-4 shadow-sm">
            <div className="w-12 h-12 rounded-2xl bg-red-50 dark:bg-red-950/40 text-red-600 dark:text-red-400 flex items-center justify-center mx-auto">
              <IconAlertTriangle className="w-6 h-6" />
            </div>
            <div className="space-y-1">
              <h1 className="text-lg font-black text-gray-900 dark:text-white">
                Bukti Transaksi Tidak Ditemukan
              </h1>
              <p className="text-xs text-gray-500 dark:text-gray-400 max-w-md mx-auto">
                {error || 'Pastikan kode transaksi SVT-... yang Anda buka sudah sesuai.'}
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => setCheckVoteOpen(true)}
                className="min-h-[44px] px-5 py-2.5 rounded-xl bg-[#70B325] hover:bg-[#5F9A1E] text-white text-xs font-black cursor-pointer"
              >
                Cari dengan Nomor WA / Email
              </button>
              <Link
                to="/"
                className="min-h-[44px] px-5 py-2.5 rounded-xl bg-gray-100 dark:bg-white/10 text-xs font-bold text-gray-700 dark:text-gray-200 inline-flex items-center no-underline"
              >
                Kembali ke Beranda
              </Link>
            </div>
          </div>
        ) : (
          <div className="space-y-6">
            {/* OFFICIAL PRINTABLE STATUS RECEIPT CARD */}
            <article className="bg-white dark:bg-[#151C14] border border-gray-200/90 dark:border-white/10 rounded-2xl sm:rounded-3xl p-4 sm:p-8 shadow-lg print:shadow-none print:border print:border-gray-300 print:rounded-2xl space-y-5 sm:space-y-6">
              {/* Branding Header */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-5 border-b border-dashed border-gray-200 dark:border-white/10 print:border-gray-300">
                <div className="space-y-1">
                  <SebarisLogo className="h-8 w-auto" />
                  <p className="text-[11px] font-bold text-gray-500 dark:text-gray-400">
                    Dokumen Resmi Bukti Pembayaran &amp; Status Suara E-Voting
                  </p>
                </div>

                <div className="sm:text-right">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-gray-400 block">
                    Kode Referensi
                  </span>
                  <div className="inline-flex items-center gap-2">
                    <span className="font-mono text-sm sm:text-base font-black text-gray-900 dark:text-white print:text-black">
                      {vote.reference_id}
                    </span>
                    <button
                      type="button"
                      onClick={() => handleCopy(vote.reference_id, 'ref')}
                      className="text-[11px] font-bold text-[#70B325] dark:text-[#8FE032] hover:underline cursor-pointer print:hidden"
                    >
                      {copiedKey === 'ref' ? 'Tersalin' : 'Salin'}
                    </button>
                  </div>
                </div>
              </div>

              {/* OFFICIAL STATUS BANNER (ALL 4 STATES) */}
              {status === 'confirmed' && (
                <div className="rounded-2xl bg-[#F2F9EC] dark:bg-[#70B325]/15 border-2 border-[#70B325] p-5 text-center space-y-1.5">
                  <div className="inline-flex items-center gap-1.5 px-3.5 py-1 rounded-full bg-[#70B325] text-white text-xs font-black uppercase tracking-wider">
                    <IconCheck className="w-4 h-4 stroke-3" />
                    <span>Pembayaran Disetujui · Suara Sah</span>
                  </div>
                  <h1 className="text-base sm:text-lg font-black text-[#123E2A] dark:text-white print:text-black pt-1">
                    +{vote.vote_amount} Suara Resmi Telah Masuk ke Perhitungan
                  </h1>
                  <p className="text-xs text-gray-600 dark:text-gray-300 print:text-gray-700">
                    Waktu Persetujuan: {formatDateTimeWib(vote.approved_at || vote.paid_at || vote.created_at)}
                  </p>
                </div>
              )}

              {status === 'rejected' && (
                <div className="rounded-2xl bg-red-50 dark:bg-red-950/35 border-2 border-red-400 dark:border-red-700 p-5 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 px-3.5 py-1 rounded-full bg-red-600 text-white text-xs font-black uppercase tracking-wider">
                      <IconXCircle className="w-4 h-4" />
                      <span>Pembayaran Tidak Disetujui (Ditolak)</span>
                    </span>
                    <span className="text-[11px] font-semibold text-red-700 dark:text-red-300">
                      {formatDateTimeWib(vote.rejected_at || vote.created_at)}
                    </span>
                  </div>

                  <div className="space-y-1">
                    <h1 className="text-base font-black text-red-900 dark:text-red-200 print:text-black">
                      Suara Belum Masuk ke Perolehan Kandidat
                    </h1>
                    <div className="p-3 rounded-xl bg-white dark:bg-black/30 border border-red-200 dark:border-red-800/60 text-xs">
                      <span className="font-black text-red-700 dark:text-red-300 block mb-0.5">
                        Catatan / Alasan Penolakan Admin:
                      </span>
                      <span className="text-gray-800 dark:text-gray-100 print:text-black font-semibold">
                        {vote.rejection_reason || 'Bukti pembayaran tidak sesuai atau dana belum masuk di mutasi rekening/QRIS.'}
                      </span>
                    </div>
                  </div>
                </div>
              )}

              {status === 'waiting_approval' && (
                <div className="rounded-2xl bg-sky-50 dark:bg-sky-950/35 border-2 border-sky-400 dark:border-sky-700 p-5 text-center space-y-1.5">
                  <div className="inline-flex items-center gap-1.5 px-3.5 py-1 rounded-full bg-sky-600 text-white text-xs font-black uppercase tracking-wider">
                    <IconClock className="w-4 h-4" />
                    <span>Bukti Diterima · Menunggu Verifikasi Admin</span>
                  </div>
                  <h1 className="text-base sm:text-lg font-black text-gray-900 dark:text-white print:text-black pt-1">
                    Bukti Pembayaran Sedang Diperiksa Panitia
                  </h1>
                  <p className="text-xs text-gray-600 dark:text-gray-300 print:text-gray-700">
                    Diunggah pada: {formatDateTimeWib(vote.payment_proof_uploaded_at || vote.created_at)}. Halaman ini otomatis memperbarui status saat admin selesai memverifikasi.
                  </p>
                </div>
              )}

              {status === 'pending' && (
                <div className="rounded-2xl bg-amber-50 dark:bg-amber-950/35 border-2 border-amber-400 dark:border-amber-700 p-5 text-center space-y-1.5">
                  <div className="inline-flex items-center gap-1.5 px-3.5 py-1 rounded-full bg-amber-500 text-amber-950 text-xs font-black uppercase tracking-wider">
                    <IconClock className="w-4 h-4" />
                    <span>Menunggu Pembayaran &amp; Bukti Transfer</span>
                  </div>
                  <h1 className="text-base sm:text-lg font-black text-gray-900 dark:text-white print:text-black pt-1">
                    Silakan Selesaikan Pembayaran dan Unggah Bukti di Bawah
                  </h1>
                  <p className="text-xs text-gray-600 dark:text-gray-300 print:text-gray-700">
                    Pesanan dibuat pada: {formatDateTimeWib(vote.created_at)}
                  </p>
                </div>
              )}

              {/* Candidate Card */}
              <div className="flex items-center gap-3.5 p-3.5 rounded-2xl bg-[#F8FAF7] dark:bg-white/5 border border-gray-200/80 dark:border-white/10 print:bg-gray-50">
                {vote.finalist?.photo ? (
                  <img
                    src={resolveStorageUrl(vote.finalist.photo)}
                    alt={finalistName}
                    className="w-14 h-14 rounded-2xl object-cover border-2 border-[#70B325] flex-shrink-0"
                  />
                ) : (
                  <div className="w-14 h-14 rounded-2xl bg-[#E9F3DF] text-[#48781B] font-black text-lg flex items-center justify-center flex-shrink-0">
                    {finalistName.slice(0, 2).toUpperCase()}
                  </div>
                )}
                <div className="min-w-0 flex-1">
                  <span className="text-[10px] font-black uppercase tracking-wider text-[#70B325] dark:text-[#8FE032] block">
                    {categoryName}
                  </span>
                  <h2 className="text-base font-black text-gray-900 dark:text-white print:text-black truncate">
                    {finalistName}
                  </h2>
                  <span className="text-xs font-bold text-gray-600 dark:text-gray-300">
                    Paket Dukungan: +{vote.vote_amount} Suara ({status === 'confirmed' ? 'Sah Terhitung' : 'Belum Terhitung'})
                  </span>
                </div>
              </div>

              {/* Detail Table */}
              <div className="divide-y divide-gray-100 dark:divide-white/10 print:divide-gray-200 text-xs">
                <div className="flex justify-between gap-3 py-2.5">
                  <span className="text-gray-500 dark:text-gray-400 font-semibold">Nama Pemilih</span>
                  <span className="font-bold text-gray-900 dark:text-white print:text-black text-right">
                    {vote.voter_name}
                  </span>
                </div>

                {vote.voter_whatsapp && (
                  <div className="flex justify-between gap-3 py-2.5">
                    <span className="text-gray-500 dark:text-gray-400 font-semibold">Nomor WhatsApp</span>
                    <span className="font-mono font-bold text-gray-800 dark:text-gray-200 print:text-black text-right">
                      {vote.voter_whatsapp}
                    </span>
                  </div>
                )}

                {vote.voter_contact && vote.voter_contact !== vote.voter_whatsapp && (
                  <div className="flex justify-between gap-3 py-2.5">
                    <span className="text-gray-500 dark:text-gray-400 font-semibold">Kontak / Email</span>
                    <span className="font-mono font-bold text-gray-800 dark:text-gray-200 print:text-black text-right break-all">
                      {vote.voter_contact}
                    </span>
                  </div>
                )}

                {vote.sender_name && (
                  <div className="flex justify-between gap-3 py-2.5">
                    <span className="text-gray-500 dark:text-gray-400 font-semibold">Nama Pengirim Rekening/E-Wallet</span>
                    <span className="font-bold text-gray-800 dark:text-gray-200 print:text-black text-right">
                      {vote.sender_name}
                    </span>
                  </div>
                )}

                <div className="flex justify-between gap-3 py-2.5">
                  <span className="text-gray-500 dark:text-gray-400 font-semibold">Metode Pembayaran</span>
                  <span className="font-bold text-gray-800 dark:text-gray-200 print:text-black text-right max-w-[260px]">
                    {vote.payment_destination_label || vote.payment_method_label || 'QRIS / Transfer Bank'}
                  </span>
                </div>

                <div className="flex justify-between items-center gap-3 py-3 px-3.5 mt-1 rounded-xl bg-gray-50 dark:bg-white/5 print:bg-gray-100">
                  <span className="font-black text-gray-800 dark:text-gray-200 print:text-black">
                    Total Nominal Pembayaran
                  </span>
                  <span className="text-base font-black text-[#48781B] dark:text-[#8FE032] print:text-black">
                    {totalFormatted}
                  </span>
                </div>
              </div>

              {/* Uploaded Payment Proof Preview */}
              {payload?.payment_proof_url && (
                <div className="pt-3 border-t border-dashed border-gray-200 dark:border-white/10 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-black uppercase tracking-wider text-gray-500 dark:text-gray-400">
                      Lampiran Bukti Pembayaran
                    </span>
                    <a
                      href={resolveStorageUrl(payload.payment_proof_url)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-xs font-bold text-[#70B325] dark:text-[#8FE032] hover:underline inline-flex items-center gap-1 print:hidden no-underline"
                    >
                      <IconExternal className="w-3.5 h-3.5" />
                      <span>Buka Ukuran Penuh</span>
                    </a>
                  </div>
                  <div className="rounded-2xl border border-gray-200 dark:border-white/10 bg-gray-50 dark:bg-black/30 p-2.5 text-center">
                    <img
                      src={resolveStorageUrl(payload.payment_proof_url)}
                      alt="Bukti pembayaran"
                      className="max-h-56 print:max-h-44 mx-auto rounded-xl object-contain"
                    />
                  </div>
                </div>
              )}

              {/* Verification Footer Seal */}
              <div className="pt-4 border-t border-dashed border-gray-200 dark:border-white/10 text-[11px] text-gray-500 dark:text-gray-400">
                <div className="flex items-start sm:items-center gap-2.5 min-w-0">
                  <div className="w-9 h-9 rounded-xl bg-[#123E2A] text-amber-300 flex items-center justify-center shrink-0">
                    <IconCheckVote className="w-5 h-5" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <strong className="text-gray-800 dark:text-gray-200 print:text-black block">
                      Sistem Verifikasi Resmi Sebaris.id
                    </strong>
                    <span className="block break-all leading-snug">{shareUrl}</span>
                  </div>
                </div>
              </div>

              {/* Action Buttons (Hidden on Print) */}
              <div className="pt-3 border-t border-gray-100 dark:border-white/10 space-y-2.5 print:hidden">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={handlePrint}
                    className="min-h-[44px] px-4 py-2.5 rounded-xl bg-[#123E2A] hover:bg-[#195439] text-white font-black text-xs cursor-pointer inline-flex items-center justify-center gap-2"
                  >
                    <IconDownload className="w-4 h-4 text-[#8FE032]" />
                    <span>Cetak / Simpan Bukti PDF</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => handleCopy(shareUrl, 'url')}
                    className="min-h-[44px] px-4 py-2.5 rounded-xl bg-gray-100 dark:bg-white/10 hover:bg-gray-200 dark:hover:bg-white/15 text-gray-800 dark:text-white font-bold text-xs cursor-pointer inline-flex items-center justify-center gap-2"
                  >
                    <IconLink className="w-4 h-4 text-[#70B325]" />
                    <span>{copiedKey === 'url' ? 'Link Bukti Tersalin!' : 'Salin Link Bukti'}</span>
                  </button>
                </div>

                {status === 'confirmed' && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <button
                      type="button"
                      onClick={handleShareWhatsApp}
                      className="min-h-[44px] px-4 py-2.5 rounded-xl bg-[#25D366] hover:bg-[#20BE5C] text-white font-black text-xs cursor-pointer inline-flex items-center justify-center gap-2"
                    >
                      <IconWhatsApp className="w-4 h-4" />
                      <span>Bagikan Bukti ke WhatsApp</span>
                    </button>

                    <Link
                      to={categoryLink}
                      className="min-h-[44px] px-4 py-2.5 rounded-xl bg-[#70B325] hover:bg-[#5F9A1E] text-white font-black text-xs inline-flex items-center justify-center gap-1.5 no-underline"
                    >
                      <span>Lihat Perolehan Suara</span>
                      <IconArrowUpRight className="w-4 h-4" />
                    </Link>
                  </div>
                )}

                {status === 'waiting_approval' && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <button
                      type="button"
                      disabled={refreshing}
                      onClick={() => fetchReceiptStatus(true)}
                      className="min-h-[44px] px-4 py-2.5 rounded-xl bg-[#70B325] hover:bg-[#5F9A1E] text-white font-black text-xs cursor-pointer inline-flex items-center justify-center gap-2 disabled:opacity-60"
                    >
                      <IconCheckCircle className="w-4 h-4" />
                      <span>{refreshing ? 'Memperbarui Status...' : 'Cek Status Terbaru'}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setShowReplaceProof((prev) => !prev)}
                      className="min-h-[44px] px-4 py-2.5 rounded-xl border border-gray-200 dark:border-white/15 text-xs font-bold text-gray-700 dark:text-gray-200 hover:bg-gray-50 dark:hover:bg-white/5 cursor-pointer inline-flex items-center justify-center gap-1.5"
                    >
                      <IconUpload className="w-4 h-4" />
                      <span>{showReplaceProof ? 'Tutup Form Upload' : 'Ganti Bukti Pembayaran'}</span>
                    </button>
                  </div>
                )}
              </div>
            </article>

            {/* GATEWAY (DOKU / IPAYMU) PENDING PAYMENT ACTION */}
            {vote.type === 'paid' && isGatewayMethod && status === 'pending' && (
              <section className="bg-white dark:bg-[#151C14] border border-gray-200 dark:border-white/10 rounded-2xl sm:rounded-3xl p-5 sm:p-7 shadow-md print:hidden space-y-4">
                <div>
                  <h2 className="text-base font-black text-gray-900 dark:text-white">
                    Menunggu Pembayaran {vote.payment_method === 'ipaymu' ? 'iPaymu' : 'DOKU'}
                  </h2>
                  <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">
                    Jika Anda sudah menyelesaikan pembayaran, status suara akan terkonfirmasi otomatis dalam beberapa detik.
                  </p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {(vote.ipaymu_payment_url || vote.doku_payment_url) && (
                    <a
                      href={vote.ipaymu_payment_url || vote.doku_payment_url}
                      className="min-h-[44px] px-4 py-2.5 rounded-xl bg-[#70B325] hover:bg-[#5F9A1E] text-white font-black text-xs inline-flex items-center justify-center gap-2 no-underline"
                    >
                      <IconExternal className="w-4 h-4" />
                      <span>Lanjutkan Bayar di {vote.payment_method === 'ipaymu' ? 'iPaymu' : 'DOKU'}</span>
                    </a>
                  )}
                  <button
                    type="button"
                    disabled={refreshing}
                    onClick={() => fetchReceiptStatus(true)}
                    className="min-h-[44px] px-4 py-2.5 rounded-xl border border-gray-200 dark:border-white/15 text-xs font-bold text-gray-700 dark:text-gray-200 hover:bg-gray-50 dark:hover:bg-white/5 cursor-pointer inline-flex items-center justify-center gap-2 disabled:opacity-60"
                  >
                    <IconCheckCircle className="w-4 h-4 text-[#70B325]" />
                    <span>{refreshing ? 'Memeriksa Status...' : 'Cek Status Pembayaran'}</span>
                  </button>
                </div>
              </section>
            )}

            {/* INLINE PAYMENT & RE-UPLOAD SECTION FOR MANUAL PENDING / REJECTED / REPLACE */}
            {vote.type === 'paid' &&
              !isGatewayMethod &&
              (status === 'pending' || status === 'rejected' || showReplaceProof) && (
                <section className="bg-white dark:bg-[#151C14] border border-gray-200 dark:border-white/10 rounded-2xl sm:rounded-3xl p-4 sm:p-7 shadow-md print:hidden space-y-4">
                  <div>
                    <h2 className="text-base font-black text-gray-900 dark:text-white">
                      {status === 'rejected'
                        ? 'Unggah Ulang Bukti Pembayaran yang Sesuai'
                        : status === 'waiting_approval'
                        ? 'Ganti Lampiran Bukti Pembayaran'
                        : 'Selesaikan Pembayaran & Unggah Bukti'}
                    </h2>
                    <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">
                      Scan QRIS Dinamis sesuai nominal atau transfer ke rekening resmi, lalu unggah tangkapan layar bukti bayar.
                    </p>
                  </div>

                  <ManualPaymentSection
                    referenceId={vote.reference_id}
                    totalPrice={vote.total_price}
                    voteAmount={vote.vote_amount}
                    candidateName={finalistName}
                    initialPaymentMethod={vote.payment_method || 'qris'}
                    initialBank={payload?.bank || null}
                    availableMethods={payload?.payment_methods || null}
                    qrisDynamicPayload={
                      payload?.payment_methods?.qris?.dynamic_payload ||
                      vote.qris_dynamic_payload ||
                      null
                    }
                    initialStatus={status === 'waiting_approval' ? 'pending' : status}
                    initialProofUrl={payload?.payment_proof_url || null}
                    initialRejectionReason={vote.rejection_reason || null}
                    initialSenderName={vote.sender_name || ''}
                    expiresAt={vote.expires_at || null}
                    hideReceiptLink={true}
                    onStatusChange={() => {
                      setShowReplaceProof(false)
                      fetchReceiptStatus(true)
                    }}
                    onConfirmed={() => {
                      setShowReplaceProof(false)
                      fetchReceiptStatus(true)
                    }}
                  />
                </section>
              )}
          </div>
        )}
      </main>

      <div className="print:hidden">
        <PublicFooter />
      </div>

      <CheckVoteModal
        isOpen={checkVoteOpen}
        onClose={() => setCheckVoteOpen(false)}
        initialQuery={referenceId || ''}
      />
    </div>
  )
}
