import { useEffect, useState, useRef } from 'react'

function parseWibTimestamp(isoValue, fallbackDate, fallbackTime, isEnd = false) {
  if (isoValue) {
    const parsed = new Date(isoValue).getTime()
    if (!Number.isNaN(parsed)) return parsed
  }
  if (!fallbackDate) return null
  const timePart = fallbackTime || (isEnd ? '23:59' : '00:00')
  const secPart = isEnd ? '59' : '00'
  const parsed = new Date(`${fallbackDate}T${timePart}:${secPart}+07:00`).getTime()
  return Number.isNaN(parsed) ? null : parsed
}

export default function VotingCountdown({
  startDate,
  startTime,
  endDate,
  endTime,
  startsAt,
  endsAt,
  status = 'active',
  onExpire,
  onPhaseChange,
}) {
  const [timeLeft, setTimeLeft] = useState(null)
  const [phase, setPhase] = useState('open') // 'upcoming' | 'open' | 'ended'

  const lastExpiredRef = useRef(null)
  const lastPhaseRef = useRef(null)

  useEffect(() => {
    const notifyState = (nextPhase, expired) => {
      if (lastPhaseRef.current !== nextPhase) {
        lastPhaseRef.current = nextPhase
        if (onPhaseChange) onPhaseChange(nextPhase)
      }
      if (lastExpiredRef.current !== expired) {
        lastExpiredRef.current = expired
        if (onExpire) onExpire(expired)
      }
    }

    if (status === 'inactive' || status === 'ended' || status === 'completed') {
      setPhase('ended')
      notifyState('ended', true)
      return
    }

    const startMs = parseWibTimestamp(startsAt, startDate, startTime, false)
    const endMs = parseWibTimestamp(endsAt, endDate, endTime, true)

    if (!startMs && !endMs) {
      setPhase('open')
      notifyState('open', false)
      return
    }

    function calculateTime() {
      const now = Date.now()

      if (startMs && now < startMs) {
        const diff = startMs - now
        setPhase('upcoming')
        setTimeLeft({
          days: Math.floor(diff / (1000 * 60 * 60 * 24)),
          hours: Math.floor((diff % (1000 * 60 * 60 * 24)) / (1000 * 60 * 60)),
          minutes: Math.floor((diff % (1000 * 60 * 60)) / (1000 * 60)),
          seconds: Math.floor((diff % (1000 * 60)) / 1000),
        })
        notifyState('upcoming', true)
        return
      }

      if (endMs && now > endMs) {
        setPhase('ended')
        setTimeLeft({ days: 0, hours: 0, minutes: 0, seconds: 0 })
        notifyState('ended', true)
        return
      }

      if (endMs) {
        const diff = endMs - now
        setPhase('open')
        setTimeLeft({
          days: Math.floor(diff / (1000 * 60 * 60 * 24)),
          hours: Math.floor((diff % (1000 * 60 * 60 * 24)) / (1000 * 60 * 60)),
          minutes: Math.floor((diff % (1000 * 60 * 60)) / (1000 * 60)),
          seconds: Math.floor((diff % (1000 * 60)) / 1000),
        })
        notifyState('open', false)
      } else {
        setPhase('open')
        setTimeLeft(null)
        notifyState('open', false)
      }
    }

    calculateTime()
    const timer = setInterval(calculateTime, 1000)
    return () => clearInterval(timer)
  }, [startDate, startTime, endDate, endTime, startsAt, endsAt, status, onExpire, onPhaseChange])

  if (!endDate && !startDate && !endsAt && !startsAt) return null

  if (phase === 'ended' || status === 'inactive') {
    return (
      <div className="bg-red-500/10 border border-red-500/30 rounded-2xl p-3 sm:p-4 text-center">
        <div className="inline-flex items-center gap-2 text-red-600 dark:text-red-400 font-extrabold text-xs sm:text-sm">
          <span>VOTING TELAH RESMI DITUTUP</span>
        </div>
        <p className="text-[11px] sm:text-xs text-red-700/80 dark:text-red-300/80 mt-0.5">
          Batas waktu pemilihan telah berakhir pada {endDate || '-'} pukul {endTime || '23:59'} WIB. Perolehan suara saat ini adalah hasil final.
        </p>
      </div>
    )
  }

  if (!timeLeft) return null

  const isUpcoming = phase === 'upcoming'

  return (
    <div className="bg-black/45 backdrop-blur-xl text-white rounded-2xl p-4 sm:p-5 shadow-2xl border border-white/15 w-full space-y-3.5">
      {/* Header */}
      <div className="flex items-center justify-between pb-1 border-b border-white/10">
        <div className="flex items-center gap-2">
          <span className={`w-2 h-2 rounded-full animate-pulse ${isUpcoming ? 'bg-amber-400' : 'bg-[#70B325]'}`} />
          <span className="text-xs font-black uppercase tracking-wider text-gray-200">
            {isUpcoming ? 'Voting Belum Dibuka · Dimulai Dalam' : 'Sisa Waktu Pemilihan'}
          </span>
        </div>
        <span className={`text-[10px] font-bold uppercase tracking-wider ${isUpcoming ? 'text-amber-300' : 'text-emerald-400/90'}`}>
          {isUpcoming ? 'Segera Dibuka' : 'Live Timer'}
        </span>
      </div>

      {/* 4 Counter Digital Blocks */}
      <div className="grid grid-cols-4 gap-2 sm:gap-2.5 text-center">
        {[
          { val: timeLeft.days, label: 'Hari' },
          { val: timeLeft.hours, label: 'Jam' },
          { val: timeLeft.minutes, label: 'Menit' },
          { val: timeLeft.seconds, label: 'Detik' },
        ].map((item, idx) => (
          <div
            key={idx}
            className="relative bg-[#08120A]/85 backdrop-blur-md rounded-xl py-2.5 sm:py-3 px-1 border border-white/10 shadow-inner flex flex-col items-center justify-center overflow-hidden"
          >
            <div className="absolute inset-x-0 top-1/2 h-px bg-white/10 pointer-events-none" />
            <span className="block text-lg sm:text-2xl lg:text-3xl font-black text-white font-mono tracking-wider leading-none">
              {String(item.val).padStart(2, '0')}
            </span>
            <span className={`text-[9px] sm:text-[10px] uppercase font-black mt-1.5 sm:mt-2 tracking-widest block ${isUpcoming ? 'text-amber-400' : 'text-[#70B325]'}`}>
              {item.label}
            </span>
          </div>
        ))}
      </div>

      {/* Subtitle footer */}
      <div className="text-center pt-0.5">
        {isUpcoming ? (
          <span className="text-[11px] text-amber-200/90 font-medium">
            Dibuka pada: <span className="text-white font-semibold">{startDate}</span> ({startTime || '00:00'} WIB)
          </span>
        ) : (
          <span className="text-[11px] text-gray-400 font-medium">
            Penutupan voting: <span className="text-white font-semibold">{endDate}</span> ({endTime || '23:59'} WIB)
          </span>
        )}
      </div>
    </div>
  )
}
