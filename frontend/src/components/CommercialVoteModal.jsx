import { useState, useEffect, useRef } from 'react'
import { api, ApiError, resolveStorageUrl } from '../api/client'
import { useUserAuth } from '../auth/AuthProvider'
import GoogleSignInButton from './GoogleSignInButton'
import ManualPaymentSection from './ManualPaymentSection'
import {
  IconClose,
  IconCheck,
  IconZap,
  IconGift,
  IconChevronRight,
  IconBank,
  IconQrCode,
  IconAlertTriangle,
  IconWhatsApp,
} from './Icons'

const DEFAULT_PACKAGES = [
  { amount: 2, price: 10000, label: '2 Suara', popular: false },
  { amount: 5, price: 25000, label: '5 Suara', popular: false },
  { amount: 10, price: 50000, label: '10 Suara', popular: true },
  { amount: 20, price: 100000, label: '20 Suara', popular: false },
  { amount: 50, price: 250000, label: '50 Suara', popular: false },
  { amount: 100, price: 500000, label: '100 Suara', popular: false },
]

export default function CommercialVoteModal({
  isOpen,
  onClose,
  finalist,
  category,
  onVoteSuccess,
}) {
  const { user, userToken, loginUserWithGoogle, loadUserVotes } = useUserAuth()

  const pricePerVote = category?.price_per_vote || 1000
  const activePackages = Array.isArray(category?.vote_packages) && category.vote_packages.length > 0
    ? category.vote_packages
    : DEFAULT_PACKAGES.map((pkg) => ({
        ...pkg,
        price: pkg.amount * pricePerVote,
      }))

  const defaultPkgIdx = Math.max(
    0,
    activePackages.findIndex((p) => p.popular)
  )
  const defaultPackageAmount = activePackages[defaultPkgIdx]?.amount || activePackages[0]?.amount || 10

  // Steps: 'select' -> 'payment'
  const [step, setStep] = useState('select')
  const [voteMode, setVoteMode] = useState(category?.allow_free_vote === false ? 'paid' : 'free')
  const [selectedPackageIndex, setSelectedPackageIndex] = useState(defaultPkgIdx)
  const [selectedPackage, setSelectedPackage] = useState(defaultPackageAmount)
  const [customAmount, setCustomAmount] = useState('')

  // Dynamic Payment Methods from backend
  const [paymentMethods, setPaymentMethods] = useState(null)
  const [loadingMethods, setLoadingMethods] = useState(false)
  const [methodsError, setMethodsError] = useState('')
  const [selectedOption, setSelectedOption] = useState('') // 'qris' | 'bank:<id>'

  // Voter Details
  const [form, setForm] = useState({
    voter_name: user?.name || '',
    voter_contact: user?.email || '',
    voter_whatsapp: '',
    message: '',
    is_anonymous: false,
  })
  const [fieldErrors, setFieldErrors] = useState({})
  const [submitting, setSubmitting] = useState(false)

  // Active Payment Order Session
  const [paymentSession, setPaymentSession] = useState(null)

  const wasOpenRef = useRef(false)
  const lastFinalistIdRef = useRef(finalist?.id)

  // Reset modal state on fresh open or finalist switch
  useEffect(() => {
    const isNewOpen = isOpen && !wasOpenRef.current
    const isDifferentFinalist = finalist?.id && finalist.id !== lastFinalistIdRef.current

    if (isNewOpen || isDifferentFinalist) {
      setStep('select')
      setFieldErrors({})
      setPaymentSession(null)
      setSelectedPackageIndex(defaultPkgIdx)
      setSelectedPackage(defaultPackageAmount)
      setCustomAmount('')
      setVoteMode(category?.allow_free_vote === false ? 'paid' : 'free')
      setForm((prev) => ({
        voter_name: user?.name || '',
        voter_contact: user?.email || '',
        voter_whatsapp: prev.voter_whatsapp || '',
        message: '',
        is_anonymous: false,
      }))
      lastFinalistIdRef.current = finalist?.id
    }
    wasOpenRef.current = isOpen
  }, [isOpen, finalist?.id])

  // Fetch configured payment methods (Bank Accounts + QRIS) whenever modal opens
  useEffect(() => {
    if (!isOpen) return
    let active = true
    setLoadingMethods(true)
    setMethodsError('')

    api('/payment-methods')
      .then((res) => {
        if (!active) return
        setPaymentMethods(res)
        if (res?.ipaymu?.enabled) {
          setSelectedOption((prev) => prev || 'ipaymu')
        } else if (res?.doku?.enabled) {
          setSelectedOption((prev) => prev || 'doku')
        } else if (res?.qris?.enabled) {
          setSelectedOption((prev) => prev || 'qris')
        } else if (res?.banks?.length > 0) {
          setSelectedOption((prev) => prev || `bank:${res.banks[0].id}`)
        } else {
          setSelectedOption('')
        }
      })
      .catch((err) => {
        if (!active) return
        setMethodsError(err.message || 'Gagal memuat metode pembayaran.')
      })
      .finally(() => {
        if (active) setLoadingMethods(false)
      })

    return () => {
      active = false
    }
  }, [isOpen])

  // Keyboard Escape handler
  useEffect(() => {
    if (!isOpen) return
    const onKeyDown = (e) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [isOpen, onClose])

  if (!isOpen || !finalist) return null

  const parsedCustom = parseInt(customAmount, 10)
  const isCustomVote = Boolean(customAmount && String(customAmount).trim() !== '' && !Number.isNaN(parsedCustom) && parsedCustom >= 1)
  const matchedPkg = !isCustomVote
    ? (selectedPackageIndex !== null && activePackages[selectedPackageIndex]
        ? activePackages[selectedPackageIndex]
        : activePackages.find((p) => p.amount === selectedPackage) || activePackages[0])
    : null
  const activeAmount = isCustomVote ? parsedCustom : (matchedPkg?.amount || selectedPackage || defaultPackageAmount)
  const activeTotalPrice = voteMode === 'free'
    ? 0
    : (isCustomVote ? activeAmount * pricePerVote : Number(matchedPkg?.price ?? activeAmount * pricePerVote))

  const ipaymuEnabled = Boolean(paymentMethods?.ipaymu?.enabled)
  const dokuEnabled = Boolean(paymentMethods?.doku?.enabled)
  const qrisEnabled = Boolean(paymentMethods?.qris?.enabled)
  const banksList = paymentMethods?.banks || []
  const hasAnyMethod = ipaymuEnabled || dokuEnabled || qrisEnabled || banksList.length > 0

  function getScheduleBlockReason() {
    if (!category) return null
    if (
      category.status === 'inactive' ||
      category.status === 'ended' ||
      category.status === 'completed' ||
      category.event?.status === 'inactive' ||
      category.event?.status === 'ended' ||
      category.event?.status === 'completed'
    ) {
      return 'Sesi voting untuk kategori ini sedang tidak aktif.'
    }
    if (category.voting_phase === 'upcoming') {
      return 'Voting belum dibuka. Silakan tunggu hingga jadwal dimulai.'
    }
    if (category.voting_phase === 'ended') {
      return 'Batas waktu voting untuk kategori ini telah resmi berakhir. Order baru tidak dapat dibuat.'
    }
    const startsAtStr =
      category.voting_starts_at ||
      (category.start_date ? `${category.start_date}T${(category.start_time || '00:00').slice(0, 5)}:00+07:00` : null)
    if (startsAtStr) {
      const startMs = new Date(startsAtStr).getTime()
      if (!Number.isNaN(startMs) && Date.now() < startMs) {
        return 'Voting belum dibuka. Silakan tunggu hingga jadwal dimulai.'
      }
    }
    const endsAtStr =
      category.voting_ends_at ||
      (category.end_date ? `${category.end_date}T${(category.end_time || '23:59').slice(0, 5)}:59+07:00` : null) ||
      (category.event?.end_date
        ? `${category.event.end_date}T${(category.event.end_time || '23:59').slice(0, 5)}:59+07:00`
        : null)
    if (endsAtStr) {
      const endMs = new Date(endsAtStr).getTime()
      if (!Number.isNaN(endMs) && Date.now() > endMs) {
        return 'Batas waktu voting untuk kategori ini telah resmi berakhir. Order baru tidak dapat dibuat.'
      }
    }
    return null
  }

  async function handleSubmitOrder(e) {
    e.preventDefault()
    setSubmitting(true)
    setFieldErrors({})

    const scheduleBlock = getScheduleBlockReason()
    if (scheduleBlock) {
      setFieldErrors({ general: scheduleBlock })
      setSubmitting(false)
      return
    }

    try {
      let payment_method = 'free'
      let bank_account_id = null

      if (voteMode === 'paid') {
        if (!hasAnyMethod) {
          setFieldErrors({ general: 'Metode pembayaran belum tersedia. Silakan hubungi panitia.' })
          setSubmitting(false)
          return
        }
        if (selectedOption === 'ipaymu') {
          payment_method = 'ipaymu'
        } else if (selectedOption === 'doku') {
          payment_method = 'doku'
        } else if (selectedOption === 'qris') {
          payment_method = 'qris'
        } else if (selectedOption.startsWith('bank:')) {
          payment_method = 'bank_transfer'
          bank_account_id = Number(selectedOption.replace('bank:', ''))
        } else if (ipaymuEnabled) {
          payment_method = 'ipaymu'
        } else if (dokuEnabled) {
          payment_method = 'doku'
        } else if (qrisEnabled) {
          payment_method = 'qris'
        } else if (banksList.length > 0) {
          payment_method = 'bank_transfer'
          bank_account_id = banksList[0].id
        }

        if (payment_method === 'ipaymu' && activeTotalPrice < 1000) {
          const minVotes = Math.max(1, Math.ceil(1000 / pricePerVote))
          setFieldErrors({
            general: `Minimal pembayaran otomatis via iPaymu adalah Rp 1.000 (minimal ${minVotes} suara). Silakan tambah jumlah suara atau pilih metode QRIS Manual.`,
          })
          setSubmitting(false)
          return
        }
      }

      const trimmedWa = (form.voter_whatsapp || '').trim()
      const trimmedContact = (form.voter_contact || '').trim()
      const effectiveContact =
        voteMode === 'paid'
          ? (user?.email || trimmedContact || trimmedWa)
          : trimmedContact

      const payload = {
        finalist_id: finalist.id,
        voter_name: form.voter_name,
        voter_contact: effectiveContact,
        ...(voteMode === 'paid' || trimmedWa ? { voter_whatsapp: trimmedWa } : {}),
        message: form.message?.trim() || null,
        is_anonymous: form.is_anonymous ? 1 : 0,
        type: voteMode,
        vote_amount: voteMode === 'free' ? 1 : activeAmount,
        pricing_mode: voteMode === 'free' ? 'package' : (isCustomVote ? 'custom' : 'package'),
        package_index: voteMode === 'free' || isCustomVote ? null : selectedPackageIndex,
        is_custom_amount: voteMode === 'free' ? 0 : (isCustomVote ? 1 : 0),
        payment_method,
        ...(bank_account_id ? { bank_account_id } : {}),
      }

      if (voteMode === 'paid' && (payment_method === 'qris' || payment_method === 'bank_transfer')) {
        const waDigits = trimmedWa.replace(/[\s\-.()]+/g, '')
        if (!/^(\+?62|0)8[0-9]{7,13}$/.test(waDigits)) {
          setFieldErrors({
            voter_whatsapp: 'Masukkan nomor WhatsApp aktif yang valid (contoh: 081234567890).',
          })
          setSubmitting(false)
          return
        }

        const methodsForAmount = await api(`/payment-methods?amount=${encodeURIComponent(activeTotalPrice)}`)
        const selectedBankObj =
          payment_method === 'bank_transfer'
            ? (methodsForAmount?.banks || banksList).find((b) => String(b.id) === String(bank_account_id)) || null
            : null

        setPaymentSession({
          is_draft: true,
          draft_payload: payload,
          reference_id: null,
          total_price: activeTotalPrice,
          vote_amount: activeAmount,
          payment_method,
          bank: selectedBankObj,
          qris: methodsForAmount?.qris || paymentMethods?.qris || null,
          available_methods: methodsForAmount || paymentMethods,
          expires_at: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
        })
        setStep('payment')
        return
      }

      const res = await api('/votes', {
        method: 'POST',
        token: userToken || undefined,
        body: payload,
      })

      if (voteMode === 'free') {
        if (userToken) loadUserVotes()
        onVoteSuccess({
          ...res.data,
          finalist_name: finalist.name,
          category_name: category?.name,
          voter_name: form.voter_name,
          voter_contact: form.voter_contact,
          vote_amount: 1,
          type: 'free',
          total_price: 0,
        })
        onClose()
      } else if (
        (res?.payment?.payment_method === 'doku' || res?.payment?.payment_method === 'ipaymu') &&
        res?.payment?.payment_url
      ) {
        if (userToken) loadUserVotes()
        window.location.href = res.payment.payment_url
      } else {
        if (userToken) loadUserVotes()
        setPaymentSession({
          ...res.payment,
          vote_data: res.data,
        })
        setStep('payment')
      }
    } catch (err) {
      if (err instanceof ApiError) {
        setFieldErrors(err.errors || {})
        if (err.message) {
          setFieldErrors((prev) => ({ ...prev, general: err.message }))
        }
      } else {
        setFieldErrors({ general: err.message })
      }
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      className="fixed inset-0 z-50 flex items-center justify-center p-2.5 sm:p-4 bg-black/60 dark:bg-black/75 backdrop-blur-xs animate-fadeIn overflow-y-auto"
    >
      <div className="bg-white dark:bg-[#151C14] text-[#262A25] dark:text-gray-100 rounded-2xl sm:rounded-3xl max-w-lg w-full p-4 sm:p-7 shadow-2xl border border-gray-100 dark:border-white/10 relative my-auto max-h-[93dvh] overflow-y-auto transition-colors ios-isolate">
        <button
          type="button"
          onClick={onClose}
          aria-label="Tutup dialog voting"
          className="absolute top-3 right-3 sm:top-4 sm:right-4 min-w-[40px] min-h-[40px] flex items-center justify-center text-gray-400 hover:text-gray-600 dark:hover:text-white rounded-full hover:bg-gray-100 dark:hover:bg-white/10 transition-colors cursor-pointer"
        >
          <IconClose className="w-5 h-5" />
        </button>

        {/* Candidate Summary Header */}
        <div className="flex items-center gap-3.5 pb-4 pr-8 border-b border-gray-100 dark:border-white/10">
          {finalist.photo_url || finalist.photo ? (
            <img
              src={resolveStorageUrl(finalist.photo_url || finalist.photo)}
              alt={finalist.name}
              className="w-14 h-14 rounded-2xl object-cover border-2 border-[#70B325] flex-shrink-0"
            />
          ) : (
            <div className="w-14 h-14 rounded-2xl bg-[#E9F3DF] dark:bg-[#70B325]/20 text-[#558223] dark:text-[#8FE032] font-black text-xl flex items-center justify-center flex-shrink-0">
              {finalist.name.slice(0, 2).toUpperCase()}
            </div>
          )}
          <div className="min-w-0 flex-1">
            <span className="text-[10px] font-black uppercase text-[#70B325] dark:text-[#8FE032] tracking-wider block">
              Dukung Kandidat Pilihan
            </span>
            <h3 className="text-base sm:text-lg font-black text-[#262A25] dark:text-white truncate">
              {finalist.name}
            </h3>
            <p className="text-xs text-gray-500 dark:text-gray-400 truncate">
              {category?.name || 'Ajang Voting'}
            </p>
          </div>
        </div>

        {/* STEP 1: FORM PEMILIHAN SUARA & METODE BAYAR */}
        {step === 'select' && (
          <form onSubmit={handleSubmitOrder} className="mt-5 space-y-5">
            {/* Mode Switch: Free vs Paid (tampilkan hanya jika Vote Gratis tersedia) */}
            {category?.allow_free_vote !== false && (
              <div className="space-y-1.5">
                <label className="block text-xs font-black text-gray-700 dark:text-gray-300 uppercase tracking-wider">
                  Pilih Jenis Dukungan
                </label>
                <div className="grid grid-cols-2 gap-1.5 p-1 bg-gray-100 dark:bg-white/5 rounded-2xl border border-transparent dark:border-white/10">
                  <button
                    type="button"
                    onClick={() => {
                      setVoteMode('free')
                      setFieldErrors({})
                    }}
                    className={`min-h-[44px] py-2 px-2.5 rounded-xl font-black text-[11px] sm:text-xs whitespace-nowrap transition-all flex items-center justify-center gap-1.5 cursor-pointer ${
                      voteMode === 'free'
                        ? 'bg-white dark:bg-white/10 text-[#70B325] dark:text-[#8FE032] shadow-xs'
                        : 'text-gray-500 dark:text-gray-400 hover:text-gray-800 dark:hover:text-white'
                    }`}
                  >
                    <IconGift className="w-4 h-4 shrink-0 text-[#70B325] dark:text-[#8FE032]" />
                    <span>Vote Gratis (1x)</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setVoteMode('paid')
                      setFieldErrors({})
                    }}
                    className={`min-h-[44px] py-2 px-2.5 rounded-xl font-black text-[11px] sm:text-xs whitespace-nowrap transition-all flex items-center justify-center gap-1.5 cursor-pointer ${
                      voteMode === 'paid'
                        ? 'bg-white dark:bg-white/10 text-[#70B325] dark:text-[#8FE032] shadow-xs'
                        : 'text-gray-500 dark:text-gray-400 hover:text-gray-800 dark:hover:text-white'
                    }`}
                  >
                    <IconZap className="w-4 h-4 shrink-0 text-amber-500" />
                    <span>Paket Suara Resmi</span>
                  </button>
                </div>
              </div>
            )}

            {/* PAID PACKAGES & METHODS */}
            {voteMode === 'paid' && (
              <div className="space-y-4">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-black text-gray-700 dark:text-gray-300 uppercase tracking-wider">
                    Pilih Paket Suara
                  </label>
                  <span className="text-[11px] font-bold text-[#70B325] dark:text-[#8FE032]">
                    Rp {pricePerVote.toLocaleString('id-ID')} / suara
                  </span>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                  {activePackages.map((pkg, idx) => {
                    const isSelected = !isCustomVote && (selectedPackageIndex === idx || (selectedPackageIndex === null && selectedPackage === pkg.amount))
                    return (
                      <button
                        key={`${pkg.amount}-${idx}`}
                        type="button"
                        onClick={() => {
                          setSelectedPackageIndex(idx)
                          setSelectedPackage(pkg.amount)
                          setCustomAmount('')
                        }}
                        className={`relative min-h-[60px] p-3 rounded-2xl border text-center transition-all cursor-pointer ${
                          isSelected
                            ? 'border-[#70B325] dark:border-[#8FE032] bg-[#F4F9EE] dark:bg-[#70B325]/15 ring-2 ring-[#70B325]/30'
                            : isCustomVote
                            ? 'border-gray-200/70 dark:border-white/5 bg-gray-50/60 dark:bg-white/[0.02] opacity-60 hover:opacity-100'
                            : 'border-gray-200 dark:border-white/10 hover:border-gray-300 dark:hover:border-white/20 bg-white dark:bg-white/5'
                        }`}
                      >
                        {pkg.popular && (
                          <span className="absolute -top-2 left-1/2 -translate-x-1/2 bg-amber-400 text-amber-950 font-black text-[9px] px-2 py-0.5 rounded-full uppercase tracking-wider shadow-xs">
                            Favorit
                          </span>
                        )}
                        <span className="block font-black text-sm text-[#262A25] dark:text-white">
                          {pkg.label}
                        </span>
                        <span className="block text-xs font-bold text-[#70B325] dark:text-[#8FE032] mt-0.5">
                          Rp {Number(pkg.price || 0).toLocaleString('id-ID')}
                        </span>
                      </button>
                    )
                  })}
                </div>

                {/* Custom Votes Input (Harga Satuan Terpisah dari Paket) */}
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="block text-[11px] font-bold text-gray-600 dark:text-gray-300">
                      Atau tentukan jumlah suara sendiri (Harga Satuan):
                    </label>
                    {isCustomVote && (
                      <button
                        type="button"
                        onClick={() => {
                          setCustomAmount('')
                          setSelectedPackageIndex(defaultPkgIdx)
                          setSelectedPackage(defaultPackageAmount)
                        }}
                        className="text-[10px] font-extrabold text-gray-500 hover:text-red-500 cursor-pointer"
                      >
                        Reset ke Paket
                      </button>
                    )}
                  </div>
                  <div className="relative">
                    <input
                      type="text"
                      inputMode="numeric"
                      pattern="[0-9]*"
                      placeholder={`Masukkan jumlah suara (Rp ${pricePerVote.toLocaleString('id-ID')} / suara)`}
                      value={customAmount}
                      onChange={(e) => {
                        const digits = e.target.value.replace(/[^0-9]/g, '').replace(/^0+/, '')
                        setCustomAmount(digits)
                        if (digits !== '') {
                          setSelectedPackageIndex(null)
                          setSelectedPackage(null)
                        } else {
                          setSelectedPackageIndex(defaultPkgIdx)
                          setSelectedPackage(defaultPackageAmount)
                        }
                      }}
                      className={`w-full h-11 pl-3.5 pr-28 text-xs text-[#262A25] dark:text-white rounded-xl focus:outline-none placeholder-gray-400 transition-all ${
                        isCustomVote
                          ? 'border-2 border-[#70B325] dark:border-[#8FE032] bg-[#F4F9EE] dark:bg-[#70B325]/15 ring-2 ring-[#70B325]/25 font-black'
                          : 'bg-gray-50 dark:bg-white/5 border border-gray-200 dark:border-white/10 focus:bg-white dark:focus:bg-white/10 focus:border-[#70B325]'
                      }`}
                    />
                    {isCustomVote && (
                      <span className="absolute right-3 top-1/2 -translate-y-1/2 text-xs font-extrabold text-[#48781B] dark:text-[#8FE032]">
                        = Rp {(activeAmount * pricePerVote).toLocaleString('id-ID')}
                      </span>
                    )}
                  </div>
                  {isCustomVote && (
                    <p className="text-[11px] font-bold text-[#48781B] dark:text-[#8FE032] mt-1">
                      Harga satuan aktif: {activeAmount} suara &times; Rp {pricePerVote.toLocaleString('id-ID')} = Rp {(activeAmount * pricePerVote).toLocaleString('id-ID')} (terpisah dari paket)
                    </p>
                  )}
                  {isCustomVote && selectedOption === 'ipaymu' && activeTotalPrice < 1000 && (
                    <p className="text-[11px] font-bold text-amber-700 dark:text-amber-300 mt-1">
                      Catatan: Minimal pembayaran otomatis via iPaymu adalah Rp 1.000 (minimal {Math.max(1, Math.ceil(1000 / pricePerVote))} suara).
                    </p>
                  )}
                </div>

                {/* Dynamic Payment Methods (Bank Accounts & QRIS) */}
                <div className="space-y-2 pt-1">
                  <label className="block text-xs font-black text-gray-700 dark:text-gray-300 uppercase tracking-wider">
                    Metode Pembayaran
                  </label>

                  {loadingMethods ? (
                    <div className="p-4 rounded-2xl border border-gray-200 dark:border-white/10 text-center text-xs text-gray-400">
                      Memuat daftar rekening bank dan QRIS...
                    </div>
                  ) : methodsError ? (
                    <div className="p-3 rounded-xl bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900/50 text-xs font-semibold text-red-600 dark:text-red-300">
                      {methodsError}
                    </div>
                  ) : !hasAnyMethod ? (
                    <div className="p-4 rounded-2xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/40 text-xs text-amber-800 dark:text-amber-200 flex items-start gap-2.5">
                      <IconAlertTriangle className="w-4 h-4 flex-shrink-0 mt-0.5 text-amber-600" />
                      <div>
                        <strong className="block">Metode pembayaran belum tersedia</strong>
                        <span>Admin belum mengatur rekening bank atau QRIS. Silakan hubungi panitia atau gunakan Vote Gratis jika tersedia.</span>
                      </div>
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {ipaymuEnabled && (
                        <label
                          className={`flex items-center justify-between p-3.5 rounded-2xl border cursor-pointer transition-all min-h-[56px] ${
                            selectedOption === 'ipaymu'
                              ? 'border-[#70B325] dark:border-[#8FE032] bg-[#F4F9EE] dark:bg-[#70B325]/15 ring-1 ring-[#70B325]/30'
                              : 'border-gray-200 dark:border-white/10 hover:border-gray-300 dark:hover:border-white/20 bg-white dark:bg-white/5'
                          }`}
                        >
                          <div className="flex items-center gap-3 min-w-0">
                            <input
                              type="radio"
                              name="payment_option"
                              value="ipaymu"
                              checked={selectedOption === 'ipaymu'}
                              onChange={() => setSelectedOption('ipaymu')}
                              className="text-[#70B325] focus:ring-[#70B325] flex-shrink-0"
                            />
                            <div className="w-8 h-8 rounded-xl bg-[#E9F4DE] dark:bg-[#70B325]/20 text-[#48781B] dark:text-[#8FE032] flex items-center justify-center flex-shrink-0">
                              <IconZap className="w-4 h-4" />
                            </div>
                            <div className="min-w-0">
                              <span className="font-extrabold text-xs text-gray-800 dark:text-gray-100 block truncate">
                                Pembayaran Otomatis (iPaymu)
                              </span>
                              <span className="text-[10px] text-gray-500 dark:text-gray-400 block truncate">
                                QRIS Otomatis, Virtual Account Bank &amp; Minimarket (Verifikasi Instan)
                              </span>
                            </div>
                          </div>
                          <span className="text-[10px] font-bold text-[#48781B] dark:text-[#8FE032] bg-[#E9F4DE] dark:bg-[#70B325]/20 px-2.5 py-0.5 rounded-full shrink-0 ml-2">
                            Otomatis
                          </span>
                        </label>
                      )}

                      {dokuEnabled && (
                        <label
                          className={`flex items-center justify-between p-3.5 rounded-2xl border cursor-pointer transition-all min-h-[56px] ${
                            selectedOption === 'doku'
                              ? 'border-[#70B325] dark:border-[#8FE032] bg-[#F4F9EE] dark:bg-[#70B325]/15 ring-1 ring-[#70B325]/30'
                              : 'border-gray-200 dark:border-white/10 hover:border-gray-300 dark:hover:border-white/20 bg-white dark:bg-white/5'
                          }`}
                        >
                          <div className="flex items-center gap-3 min-w-0">
                            <input
                              type="radio"
                              name="payment_option"
                              value="doku"
                              checked={selectedOption === 'doku'}
                              onChange={() => setSelectedOption('doku')}
                              className="text-[#70B325] focus:ring-[#70B325] flex-shrink-0"
                            />
                            <div className="w-8 h-8 rounded-xl bg-[#E9F4DE] dark:bg-[#70B325]/20 text-[#48781B] dark:text-[#8FE032] flex items-center justify-center flex-shrink-0">
                              <IconZap className="w-4 h-4" />
                            </div>
                            <div className="min-w-0">
                              <span className="font-extrabold text-xs text-gray-800 dark:text-gray-100 block truncate">
                                Pembayaran Otomatis (DOKU)
                              </span>
                              <span className="text-[10px] text-gray-500 dark:text-gray-400 block truncate">
                                QRIS, Virtual Account, E-Wallet &amp; Kartu (Verifikasi Instan)
                              </span>
                            </div>
                          </div>
                          <span className="text-[10px] font-bold text-[#48781B] dark:text-[#8FE032] bg-[#E9F4DE] dark:bg-[#70B325]/20 px-2.5 py-0.5 rounded-full shrink-0 ml-2">
                            Otomatis
                          </span>
                        </label>
                      )}

                      {qrisEnabled && (
                        <label
                          className={`flex items-center justify-between p-3.5 rounded-2xl border cursor-pointer transition-all min-h-[56px] ${
                            selectedOption === 'qris'
                              ? 'border-[#70B325] dark:border-[#8FE032] bg-[#F4F9EE] dark:bg-[#70B325]/15 ring-1 ring-[#70B325]/30'
                              : 'border-gray-200 dark:border-white/10 hover:border-gray-300 dark:hover:border-white/20 bg-white dark:bg-white/5'
                          }`}
                        >
                          <div className="flex items-center gap-3 min-w-0">
                            <input
                              type="radio"
                              name="payment_option"
                              value="qris"
                              checked={selectedOption === 'qris'}
                              onChange={() => setSelectedOption('qris')}
                              className="text-[#70B325] focus:ring-[#70B325] flex-shrink-0"
                            />
                            <div className="w-8 h-8 rounded-xl bg-[#E9F4DE] dark:bg-[#70B325]/20 text-[#558223] dark:text-[#8FE032] flex items-center justify-center flex-shrink-0">
                              <IconQrCode className="w-4 h-4" />
                            </div>
                            <div className="min-w-0">
                              <span className="font-extrabold text-xs text-gray-800 dark:text-gray-100 block truncate">
                                QRIS ({paymentMethods.qris.merchant_name || 'Semua E-Wallet & Bank'})
                              </span>
                              <span className="text-[10px] text-gray-500 dark:text-gray-400 block truncate">
                                GoPay, OVO, DANA, ShopeePay, BCA, Mandiri, BRI
                              </span>
                            </div>
                          </div>
                          <span className="text-[10px] font-bold text-[#558223] dark:text-[#8FE032] bg-[#E9F4DE] dark:bg-[#70B325]/20 px-2.5 py-0.5 rounded-full shrink-0 ml-2">
                            QRIS
                          </span>
                        </label>
                      )}

                      {banksList.map((bank) => {
                        const optKey = `bank:${bank.id}`
                        return (
                          <label
                            key={bank.id}
                            className={`flex items-center justify-between p-3.5 rounded-2xl border cursor-pointer transition-all min-h-[56px] ${
                              selectedOption === optKey
                                ? 'border-[#70B325] dark:border-[#8FE032] bg-[#F4F9EE] dark:bg-[#70B325]/15 ring-1 ring-[#70B325]/30'
                                : 'border-gray-200 dark:border-white/10 hover:border-gray-300 dark:hover:border-white/20 bg-white dark:bg-white/5'
                            }`}
                          >
                            <div className="flex items-center gap-3 min-w-0">
                              <input
                                type="radio"
                                name="payment_option"
                                value={optKey}
                                checked={selectedOption === optKey}
                                onChange={() => setSelectedOption(optKey)}
                                className="text-[#70B325] focus:ring-[#70B325] flex-shrink-0"
                              />
                              <div className="w-8 h-8 rounded-xl bg-gray-100 dark:bg-white/10 text-gray-700 dark:text-gray-200 flex items-center justify-center flex-shrink-0">
                                <IconBank className="w-4 h-4" />
                              </div>
                              <div className="min-w-0">
                                <span className="font-extrabold text-xs text-gray-800 dark:text-gray-100 block truncate">
                                  Transfer Bank {bank.bank_name}
                                </span>
                                <span className="text-[10px] text-gray-500 dark:text-gray-400 block truncate font-mono">
                                  {bank.account_number} · a.n. {bank.account_name}
                                </span>
                              </div>
                            </div>
                            <span className="text-[10px] font-bold text-gray-600 dark:text-gray-300 bg-gray-100 dark:bg-white/10 px-2.5 py-0.5 rounded-full flex-shrink-0 ml-2">
                              Bank
                            </span>
                          </label>
                        )
                      })}
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* VOTER CONTACT INFO */}
            <div className="space-y-3 pt-2 border-t border-gray-100 dark:border-white/10">
              <label className="block text-xs font-black text-gray-700 dark:text-gray-300 uppercase tracking-wider">
                Informasi Pemilih
              </label>

              {user ? (
                <div className="flex items-center gap-2.5 p-2.5 bg-[#F4F9EE] dark:bg-[#70B325]/10 border border-[#D5E6C4] dark:border-[#70B325]/30 rounded-xl text-xs">
                  <span className="w-2 h-2 rounded-full bg-[#70B325] dark:bg-[#8FE032]" />
                  <span className="font-bold text-gray-700 dark:text-gray-200 truncate">
                    Masuk sebagai: <strong>{user.name}</strong> ({user.email})
                  </span>
                </div>
              ) : (
                <div className="p-2.5 bg-gray-50 dark:bg-white/5 border border-dashed border-gray-200 dark:border-white/15 rounded-xl flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11px] text-gray-500 dark:text-gray-400 font-medium">
                    Autofill dengan Google:
                  </span>
                  <GoogleSignInButton
                    onCredentialResponse={async (credential) => {
                      try {
                        const payload = await loginUserWithGoogle(credential)
                        const u = payload.user?.data || payload.user
                        setForm((prev) => ({
                          ...prev,
                          voter_name: u.name || '',
                          voter_contact: u.email || '',
                        }))
                      } catch (e) {
                        setFieldErrors({ general: e.message })
                      }
                    }}
                    width={180}
                    size="small"
                  />
                </div>
              )}

              <div className="space-y-1">
                <input
                  type="text"
                  required
                  placeholder="Nama Lengkap Pemilih"
                  value={form.voter_name}
                  onChange={(e) => setForm({ ...form, voter_name: e.target.value })}
                  className="w-full h-11 px-3.5 text-xs bg-gray-50 dark:bg-white/5 text-[#262A25] dark:text-white border border-gray-200 dark:border-white/10 rounded-xl focus:bg-white dark:focus:bg-white/10 focus:border-[#70B325] focus:outline-none placeholder-gray-400"
                />
                {fieldErrors.voter_name && (
                  <p className="text-[11px] text-red-600 dark:text-red-400 font-bold">
                    {fieldErrors.voter_name[0] || fieldErrors.voter_name}
                  </p>
                )}
              </div>

              {voteMode === 'paid' ? (
                <>
                  <div className="space-y-1">
                    <label className="flex items-center gap-1.5 text-[11px] font-extrabold text-gray-700 dark:text-gray-200">
                      <IconWhatsApp className="w-3.5 h-3.5 text-[#25D366]" />
                      <span>Nomor WhatsApp Aktif (Wajib)</span>
                    </label>
                    <input
                      type="tel"
                      inputMode="tel"
                      required
                      placeholder="Contoh: 081234567890"
                      value={form.voter_whatsapp}
                      onChange={(e) => setForm({ ...form, voter_whatsapp: e.target.value })}
                      className="w-full h-11 px-3.5 text-xs bg-gray-50 dark:bg-white/5 text-[#262A25] dark:text-white border border-gray-200 dark:border-white/10 rounded-xl focus:bg-white dark:focus:bg-white/10 focus:border-[#70B325] focus:outline-none placeholder-gray-400 font-mono"
                    />
                    <p className="text-[10px] text-gray-500 dark:text-gray-400">
                      Pastikan nomor WhatsApp aktif untuk menerima notifikasi persetujuan dan bukti suara resmi.
                    </p>
                    {fieldErrors.voter_whatsapp && (
                      <p className="text-[11px] text-red-600 dark:text-red-400 font-bold">
                        {fieldErrors.voter_whatsapp[0] || fieldErrors.voter_whatsapp}
                      </p>
                    )}
                  </div>

                  {!user && (
                    <div className="space-y-1">
                      <input
                        type="email"
                        placeholder="Email (Opsional, untuk salinan E-Receipt ke email)"
                        value={form.voter_contact}
                        onChange={(e) => setForm({ ...form, voter_contact: e.target.value })}
                        className="w-full h-11 px-3.5 text-xs bg-gray-50 dark:bg-white/5 text-[#262A25] dark:text-white border border-gray-200 dark:border-white/10 rounded-xl focus:bg-white dark:focus:bg-white/10 focus:border-[#70B325] focus:outline-none placeholder-gray-400"
                      />
                      {fieldErrors.voter_contact && (
                        <p className="text-[11px] text-red-600 dark:text-red-400 font-bold">
                          {fieldErrors.voter_contact[0] || fieldErrors.voter_contact}
                        </p>
                      )}
                    </div>
                  )}
                </>
              ) : (
                <div className="space-y-1">
                  <input
                    type="text"
                    required
                    placeholder="Nomor WhatsApp atau Email"
                    value={form.voter_contact}
                    onChange={(e) => setForm({ ...form, voter_contact: e.target.value })}
                    className="w-full h-11 px-3.5 text-xs bg-gray-50 dark:bg-white/5 text-[#262A25] dark:text-white border border-gray-200 dark:border-white/10 rounded-xl focus:bg-white dark:focus:bg-white/10 focus:border-[#70B325] focus:outline-none placeholder-gray-400"
                  />
                  {fieldErrors.voter_contact && (
                    <p className="text-[11px] text-red-600 dark:text-red-400 font-bold">
                      {fieldErrors.voter_contact[0] || fieldErrors.voter_contact}
                    </p>
                  )}
                </div>
              )}

              {/* Wall of Support Message (Optional) */}
              <div className="space-y-1.5 pt-1">
                <div className="flex items-center justify-between">
                  <label className="text-[11px] font-bold text-gray-700 dark:text-gray-300">
                    Pesan Semangat / Doa (Wall of Support):
                  </label>
                  <span className="text-[10px] text-gray-400 font-semibold">
                    {(form.message || '').length}/500
                  </span>
                </div>
                <textarea
                  rows={2}
                  maxLength={500}
                  placeholder={`Tuliskan doa atau pesan semangat untuk ${finalist.name.split(' ')[0]}...`}
                  value={form.message}
                  onChange={(e) => setForm({ ...form, message: e.target.value })}
                  className="w-full p-2.5 text-xs bg-gray-50 dark:bg-white/5 text-[#262A25] dark:text-white border border-gray-200 dark:border-white/10 rounded-xl focus:bg-white dark:focus:bg-white/10 focus:border-[#70B325] focus:outline-none resize-none placeholder-gray-400"
                />
                <label className="flex items-center gap-2 cursor-pointer pt-0.5">
                  <input
                    type="checkbox"
                    checked={form.is_anonymous}
                    onChange={(e) => setForm({ ...form, is_anonymous: e.target.checked })}
                    className="rounded text-[#70B325] focus:ring-[#70B325] w-4 h-4 cursor-pointer"
                  />
                  <span className="text-[11px] font-semibold text-gray-500 dark:text-gray-400">
                    Kirim sebagai Anonim (sembunyikan nama Anda)
                  </span>
                </label>
              </div>
            </div>

            {/* Error Message */}
            {fieldErrors.general && (
              <div className="bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/50 text-red-700 dark:text-red-300 p-3 rounded-xl text-xs font-bold">
                {fieldErrors.general}
              </div>
            )}

            {/* Total Summary & Checkout Button */}
            <div className="pt-3 border-t border-gray-100 dark:border-white/10 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex sm:block items-baseline justify-between gap-2">
                <span className="text-[10px] text-gray-400 font-bold uppercase block">
                  Total Suara / Tagihan
                </span>
                <span className="text-base font-black text-[#262A25] dark:text-white">
                  {voteMode === 'free'
                    ? '1 Suara (GRATIS)'
                    : `${activeAmount} Suara · Rp ${activeTotalPrice.toLocaleString('id-ID')}`}
                </span>
              </div>

              <button
                type="submit"
                disabled={submitting || (voteMode === 'paid' && !hasAnyMethod)}
                className="w-full sm:w-auto min-h-[46px] py-3 px-6 bg-[#70B325] hover:bg-[#5F9A1E] disabled:bg-gray-300 dark:disabled:bg-gray-800 disabled:text-gray-500 text-white font-black text-xs sm:text-sm rounded-xl transition-all shadow-sm flex items-center justify-center gap-2 cursor-pointer"
              >
                {submitting ? (
                  <span>Memproses...</span>
                ) : (
                  <>
                    <IconCheck className="w-4 h-4 stroke-3" />
                    <span>{voteMode === 'free' ? 'Konfirmasi Vote' : 'Lanjut Bayar'}</span>
                    {voteMode !== 'free' && <IconChevronRight className="w-4 h-4" />}
                  </>
                )}
              </button>
            </div>
          </form>
        )}

        {/* STEP 2: MANUAL TRANSFER / QRIS & PROOF UPLOAD */}
        {step === 'payment' && paymentSession && (
          <div className="mt-5 animate-fadeIn">
            <ManualPaymentSection
              referenceId={paymentSession.reference_id}
              isDraft={Boolean(paymentSession.is_draft)}
              draftOrderPayload={paymentSession.draft_payload || null}
              userToken={userToken || undefined}
              totalPrice={paymentSession.total_price}
              voteAmount={paymentSession.vote_amount}
              candidateName={finalist.name}
              initialPaymentMethod={paymentSession.payment_method}
              initialBank={paymentSession.bank}
              availableMethods={paymentSession.available_methods || paymentMethods}
              qrisDynamicPayload={
                paymentSession.qris?.dynamic_payload ||
                paymentSession.vote_data?.qris_dynamic_payload ||
                null
              }
              initialStatus="pending"
              expiresAt={paymentSession.expires_at}
              onStatusChange={() => {
                if (userToken) loadUserVotes()
              }}
              onConfirmed={(confirmedVote) => {
                if (userToken) loadUserVotes()
                onVoteSuccess({
                  ...confirmedVote,
                  finalist_name: finalist.name,
                  category_name: category?.name,
                })
                onClose()
              }}
              onClose={onClose}
              onBackToSelect={() => setStep('select')}
            />
          </div>
        )}
      </div>
    </div>
  )
}
