import QRCode from 'qrcode'

/**
 * Render an EMVCo QRIS payload string into a crisp data:image/png;base64 URL locally.
 */
export async function renderQrisDataUrl(payload, width = 560) {
  if (!payload || typeof payload !== 'string') return null
  return QRCode.toDataURL(payload.trim(), {
    width,
    margin: 2,
    errorCorrectionLevel: 'M',
    color: {
      dark: '#111827',
      light: '#FFFFFF',
    },
  })
}

function loadImageElement(src) {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.crossOrigin = 'anonymous'
    img.onload = () => resolve(img)
    img.onerror = (err) => reject(err)
    img.src = src
  })
}

function drawRoundedRect(ctx, x, y, w, h, r) {
  ctx.beginPath()
  ctx.moveTo(x + r, y)
  ctx.lineTo(x + w - r, y)
  ctx.quadraticCurveTo(x + w, y, x + w, y + r)
  ctx.lineTo(x + w, y + h - r)
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h)
  ctx.lineTo(x + r, y + h)
  ctx.quadraticCurveTo(x, y + h, x, y + h - r)
  ctx.lineTo(x, y + r)
  ctx.quadraticCurveTo(x, y, x + r, y)
  ctx.closePath()
}

/**
 * Generate and download a ready-to-scan PNG card containing the QRIS image,
 * merchant identity, locked nominal, and order reference ID.
 */
export async function downloadQrisCardPng({
  qrSrc,
  merchantName = 'SEBARIS OFFICIAL',
  nmid = '',
  totalPrice = 0,
  referenceId = '',
  candidateName = '',
  isDynamic = false,
}) {
  if (!qrSrc) return

  const img = await loadImageElement(qrSrc)
  const canvas = document.createElement('canvas')
  const W = 800
  const H = 1080
  canvas.width = W
  canvas.height = H

  const ctx = canvas.getContext('2d')
  if (!ctx) return

  // Background
  ctx.fillStyle = '#F4F8F1'
  ctx.fillRect(0, 0, W, H)

  // Header Banner
  ctx.fillStyle = '#123E2A'
  ctx.fillRect(0, 0, W, 150)

  ctx.fillStyle = '#8FE032'
  ctx.font = '800 20px system-ui, -apple-system, sans-serif'
  ctx.textAlign = 'center'
  ctx.fillText(isDynamic ? 'QRIS DINAMIS RESMI (NOMINAL OTOMATIS)' : 'QRIS PEMBAYARAN RESMI', W / 2, 62)

  ctx.fillStyle = '#FFFFFF'
  ctx.font = '900 34px system-ui, -apple-system, sans-serif'
  ctx.fillText('SEBARIS.ID E-VOTING', W / 2, 108)

  // Main White Card
  drawRoundedRect(ctx, 48, 182, W - 96, 846, 32)
  ctx.fillStyle = '#FFFFFF'
  ctx.fill()
  ctx.lineWidth = 2
  ctx.strokeStyle = '#D5E6C4'
  ctx.stroke()

  // Merchant Info
  ctx.fillStyle = '#1F2937'
  ctx.font = '900 28px system-ui, -apple-system, sans-serif'
  ctx.fillText(String(merchantName).toUpperCase().slice(0, 34), W / 2, 240)

  if (nmid) {
    ctx.fillStyle = '#6B7280'
    ctx.font = '600 18px ui-monospace, SFMono-Regular, Menlo, monospace'
    ctx.fillText(`NMID: ${nmid}`, W / 2, 272)
  }

  // QR Frame
  const qrBoxSize = 470
  const qrX = (W - qrBoxSize) / 2
  const qrY = 300
  drawRoundedRect(ctx, qrX, qrY, qrBoxSize, qrBoxSize, 24)
  ctx.fillStyle = '#FFFFFF'
  ctx.fill()
  ctx.lineWidth = 2
  ctx.strokeStyle = '#E5E7EB'
  ctx.stroke()

  ctx.drawImage(img, qrX + 18, qrY + 18, qrBoxSize - 36, qrBoxSize - 36)

  // Nominal Box
  drawRoundedRect(ctx, 96, 800, W - 192, 118, 22)
  ctx.fillStyle = '#F4F9EE'
  ctx.fill()
  ctx.lineWidth = 2
  ctx.strokeStyle = '#70B325'
  ctx.stroke()

  ctx.fillStyle = '#48781B'
  ctx.font = '800 17px system-ui, -apple-system, sans-serif'
  ctx.fillText(
    isDynamic ? 'NOMINAL TAGIHAN TERKUNCI OTOMATIS' : 'NOMINAL TAGIHAN VOTING',
    W / 2,
    838
  )

  ctx.fillStyle = '#111827'
  ctx.font = '900 40px system-ui, -apple-system, sans-serif'
  ctx.fillText(`Rp ${Number(totalPrice || 0).toLocaleString('id-ID')}`, W / 2, 892)

  // Order Reference & Candidate
  ctx.fillStyle = '#374151'
  ctx.font = '700 19px ui-monospace, SFMono-Regular, Menlo, monospace'
  const metaLine = [referenceId ? `Order: ${referenceId}` : '', candidateName ? `Kandidat: ${candidateName}` : '']
    .filter(Boolean)
    .join('  |  ')
  ctx.fillText(metaLine.slice(0, 56), W / 2, 962)

  ctx.fillStyle = '#6B7280'
  ctx.font = '600 16px system-ui, -apple-system, sans-serif'
  ctx.fillText('Buka GoPay / OVO / DANA / M-Banking > Scan QRIS > Pilih Gambar dari Galeri', W / 2, 998)

  const dataUrl = canvas.toDataURL('image/png')
  const a = document.createElement('a')
  a.href = dataUrl
  a.download = `QRIS_Sebaris_${referenceId || 'Pembayaran'}.png`
  document.body.appendChild(a)
  a.click()
  a.remove()
}

async function decodeQrFromImageSrc(src) {
  const jsQRModule = await import('jsqr')
  const jsQR = jsQRModule.default || jsQRModule
  const img = await loadImageElement(src)
  const attempts = [1, 0.75, 0.5]

  for (const scale of attempts) {
    const w = Math.max(120, Math.round(img.naturalWidth * scale))
    const h = Math.max(120, Math.round(img.naturalHeight * scale))
    const canvas = document.createElement('canvas')
    canvas.width = w
    canvas.height = h
    const ctx = canvas.getContext('2d', { willReadFrequently: true })
    if (!ctx) continue
    ctx.drawImage(img, 0, 0, w, h)
    const imageData = ctx.getImageData(0, 0, w, h)
    const result = jsQR(imageData.data, w, h, { inversionAttempts: 'attemptBoth' })
    if (result?.data && result.data.trim().startsWith('000201')) {
      return result.data.trim()
    }
  }
  return null
}

/**
 * Decode a QR code string (000201...) from an uploaded QRIS poster image File using jsQR.
 */
export async function decodeQrFromImageFile(file) {
  if (!file) return null
  const objectUrl = URL.createObjectURL(file)
  try {
    return await decodeQrFromImageSrc(objectUrl)
  } finally {
    URL.revokeObjectURL(objectUrl)
  }
}

/**
 * Decode a QR code string (000201...) from an existing stored QRIS image URL.
 */
export async function decodeQrFromImageUrl(url) {
  if (!url) return null
  try {
    return await decodeQrFromImageSrc(url)
  } catch {
    return null
  }
}

/**
 * Normalize Indonesian phone number into 628xxxxxxxxxx format for wa.me links.
 */
export function normalizeWhatsAppDigits(raw) {
  if (!raw || typeof raw !== 'string') return null
  if (raw.includes('@')) return null
  const digits = raw.replace(/[^0-9]/g, '')
  if (digits.startsWith('08') && digits.length >= 9) {
    return '62' + digits.slice(1)
  }
  if (digits.startsWith('628') && digits.length >= 10) {
    return digits
  }
  if (digits.startsWith('8') && digits.length >= 8) {
    return '62' + digits
  }
  return null
}

/**
 * Build a pre-filled WhatsApp notification link for Admin -> Voter communication.
 */
export function buildVoterWhatsAppNotificationUrl(payment) {
  if (!payment) return null
  const phone =
    normalizeWhatsAppDigits(payment.voter_whatsapp) ||
    normalizeWhatsAppDigits(payment.voter_contact)
  if (!phone) return null

  const origin = typeof window !== 'undefined' ? window.location.origin : 'https://sebarisproject.id'
  const ref = payment.reference_id || `SVT-${payment.id}`
  const receiptUrl = `${origin}/bukti/${ref}`
  const voterName = payment.voter_name || 'Pemilih'
  const finalistName = payment.finalist?.name || payment.finalist_name || 'Kandidat Pilihan'
  const categoryName = payment.category?.name || payment.category_name || 'Sebaris.id'
  const voteAmount = payment.vote_amount || 1
  const totalPrice = Number(payment.total_price || 0).toLocaleString('id-ID')

  let message = ''

  if (payment.status === 'confirmed') {
    message = [
      `Halo Kak *${voterName}*,`,
      `Pembayaran voting Sebaris.id Anda telah *DISETUJUI*.`,
      '',
      `Kode Transaksi: *${ref}*`,
      `Kandidat: *${finalistName}* (${categoryName})`,
      `Jumlah Suara: *+${voteAmount} Suara Sah*`,
      `Nominal: *Rp ${totalPrice}*`,
      '',
      `Suara Anda sudah resmi tercatat di perolehan kandidat. Lihat dan unduh Bukti Sah E-Receipt (PDF) di:`,
      receiptUrl,
      '',
      `Terima kasih atas dukungan Anda.`,
    ].join('\n')
  } else if (payment.status === 'rejected') {
    const reason = payment.rejection_reason || 'Bukti pembayaran belum sesuai dengan mutasi.'
    message = [
      `Halo Kak *${voterName}*,`,
      `Mohon maaf, pembayaran voting Sebaris.id Anda *BELUM DAPAT DISETUJUI*.`,
      '',
      `Kode Transaksi: *${ref}*`,
      `Kandidat: *${finalistName}* (+${voteAmount} Suara)`,
      `Nominal: *Rp ${totalPrice}*`,
      `Alasan: *${reason}*`,
      '',
      `Silakan periksa detail status atau unggah ulang bukti pembayaran yang sesuai melalui tautan resmi berikut:`,
      receiptUrl,
    ].join('\n')
  } else {
    message = [
      `Halo Kak *${voterName}*,`,
      `Berikut tautan resmi status pesanan voting Sebaris.id Anda:`,
      '',
      `Kode Transaksi: *${ref}*`,
      `Kandidat: *${finalistName}* (+${voteAmount} Suara)`,
      `Nominal: *Rp ${totalPrice}*`,
      `Status Saat Ini: *${payment.status === 'waiting_approval' ? 'Menunggu Verifikasi Admin' : 'Menunggu Upload Bukti Bayar'}*`,
      '',
      `Cek status terbaru atau unggah bukti bayar di:`,
      receiptUrl,
    ].join('\n')
  }

  return `https://wa.me/${phone}?text=${encodeURIComponent(message)}`
}
