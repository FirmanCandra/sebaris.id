<?php

namespace App\Services;

use App\Models\PaymentSetting;
use App\Models\Vote;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\Schema;

class FonnteService
{
    public static function resolveConfig(): array
    {
        $envToken = (string) config('services.fonnte.token', '');

        try {
            if (Schema::hasTable('payment_settings') && Schema::hasColumn('payment_settings', 'fonnte_token')) {
                $setting = PaymentSetting::current();
                if (!empty($setting->fonnte_token)) {
                    return [
                        'enabled' => (bool) $setting->fonnte_enabled,
                        'token' => (string) $setting->fonnte_token,
                    ];
                }
            }
        } catch (\Throwable) {
            // Fall back to .env config if DB is not migrated yet
        }

        return [
            'enabled' => $envToken !== '',
            'token' => $envToken,
        ];
    }

    public static function isEnabled(): bool
    {
        $cfg = self::resolveConfig();
        return $cfg['enabled'] && $cfg['token'] !== '';
    }

    /**
     * Normalize Indonesian phone number to 628... format for Fonnte.
     */
    public static function normalizePhone(?string $raw): ?string
    {
        if (!$raw || str_contains($raw, '@')) {
            return null;
        }

        $digits = preg_replace('/[^0-9]/', '', $raw);
        if (!$digits || strlen($digits) < 9 || strlen($digits) > 15) {
            return null;
        }

        if (str_starts_with($digits, '0')) {
            $digits = '62' . substr($digits, 1);
        } elseif (str_starts_with($digits, '8')) {
            $digits = '62' . $digits;
        }

        return $digits;
    }

    /**
     * Send a WhatsApp message via Fonnte API.
     */
    public static function sendMessage(string $targetPhone, string $message, ?string $overrideToken = null): array
    {
        $token = $overrideToken ?: self::resolveConfig()['token'];
        if ($token === '') {
            return ['ok' => false, 'message' => 'Token Fonnte belum dikonfigurasi.'];
        }

        $normalized = self::normalizePhone($targetPhone);
        if (!$normalized) {
            return ['ok' => false, 'message' => 'Nomor WhatsApp tujuan tidak valid.'];
        }

        try {
            $response = Http::timeout(15)
                ->withHeaders([
                    'Authorization' => $token,
                ])
                ->asForm()
                ->post('https://api.fonnte.com/send', [
                    'target' => $normalized,
                    'message' => $message,
                    'countryCode' => '62',
                ]);

            $data = $response->json();
            $isSuccess = $response->successful() && (($data['status'] ?? false) === true);

            if (!$isSuccess) {
                $reason = (string) ($data['reason'] ?? $data['detail'] ?? 'Gagal mengirim pesan WhatsApp via Fonnte.');
                Log::warning('Fonnte API send failed', [
                    'target' => $normalized,
                    'status' => $response->status(),
                    'response' => $data ?? $response->body(),
                ]);

                if (stripos($reason, 'disconnected') !== false) {
                    $reason = 'Perangkat WhatsApp di Fonnte sedang terputus (Disconnected). Buka md.fonnte.com -> menu Device -> klik Connect dan scan ulang QR WhatsApp.';
                }

                return [
                    'ok' => false,
                    'message' => $reason,
                    'raw' => $data,
                ];
            }

            return [
                'ok' => true,
                'message' => 'Pesan WhatsApp berhasil dikirim.',
                'raw' => $data,
            ];
        } catch (\Throwable $e) {
            Log::warning("Fonnte exception sending to {$normalized}: " . $e->getMessage());
            return [
                'ok' => false,
                'message' => $e->getMessage(),
            ];
        }
    }

    /**
     * Query Fonnte device connection status using /device endpoint.
     */
    public static function getDeviceStatus(?string $overrideToken = null): array
    {
        $cfg = self::resolveConfig();
        $token = $overrideToken ?: $cfg['token'];
        if ($token === '') {
            return [
                'configured' => false,
                'connected' => false,
                'status' => 'unconfigured',
                'device' => null,
                'name' => null,
                'message' => 'Token Fonnte belum diisi.',
            ];
        }

        try {
            $response = Http::timeout(6)
                ->withHeaders(['Authorization' => $token])
                ->post('https://api.fonnte.com/device');

            $data = $response->json();
            $deviceStatus = strtolower((string) ($data['device_status'] ?? ($data['status'] === true ? 'connect' : 'disconnect')));
            $isConnected = in_array($deviceStatus, ['connect', 'connected'], true);

            return [
                'configured' => true,
                'connected' => $isConnected,
                'status' => $isConnected ? 'connected' : 'disconnected',
                'device' => $data['device'] ?? null,
                'name' => $data['name'] ?? null,
                'message' => $isConnected
                    ? 'Perangkat WhatsApp terhubung dan siap mengirim otomatis.'
                    : 'Perangkat WhatsApp terputus (Disconnected). Scan ulang QR di md.fonnte.com -> menu Device.',
            ];
        } catch (\Throwable $e) {
            return [
                'configured' => true,
                'connected' => false,
                'status' => 'unknown',
                'device' => null,
                'name' => null,
                'message' => 'Tidak dapat memeriksa status device Fonnte: ' . $e->getMessage(),
            ];
        }
    }

    /**
     * Send official vote confirmation receipt to voter's WhatsApp when vote is confirmed.
     */
    public static function sendVoteConfirmedNotification(Vote $vote, bool $ignoreEnabledFlag = false): array
    {
        $cfg = self::resolveConfig();
        if (!$ignoreEnabledFlag && !($cfg['enabled'] && $cfg['token'] !== '')) {
            return ['ok' => false, 'message' => 'Notifikasi Fonnte sedang nonaktif atau token belum diisi.'];
        }
        if ($cfg['token'] === '') {
            return ['ok' => false, 'message' => 'Token Fonnte belum dikonfigurasi.'];
        }

        $targetPhone = self::normalizePhone($vote->voter_whatsapp)
            ?? self::normalizePhone($vote->voter_contact);

        if (!$targetPhone) {
            return ['ok' => false, 'message' => 'Pemilih tidak mencantumkan nomor WhatsApp yang valid.'];
        }

        $vote->loadMissing('finalist.category');

        $voterName = trim((string) ($vote->voter_name ?: 'Pemilih Sebaris'));
        $finalistName = $vote->finalist?->name ?? 'Kandidat Pilihan';
        $categoryName = $vote->finalist?->category?->name ?? 'Ajang Voting Sebaris.id';
        $voteAmount = max(1, (int) $vote->vote_amount);
        $isFree = $vote->type === 'free' || (int) $vote->total_price === 0;
        $totalFormatted = $isFree
            ? 'GRATIS'
            : 'Rp ' . number_format((int) $vote->total_price, 0, ',', '.');

        $methodLabel = match ($vote->payment_method) {
            'doku' => $vote->doku_payment_channel
                ? 'DOKU (' . strtoupper($vote->doku_payment_channel) . ')'
                : 'DOKU Payment Gateway',
            'qris' => 'QRIS',
            'bank_transfer' => 'Transfer Bank',
            'free' => 'Vote Gratis',
            default => $vote->payment_destination_label ?: 'Resmi',
        };

        $baseUrl = rtrim((string) config('app.url', 'https://sebarisproject.id'), '/');
        if ($baseUrl === '' || str_contains($baseUrl, 'localhost')) {
            $baseUrl = 'https://sebarisproject.id';
        }
        $receiptUrl = "{$baseUrl}/bukti/{$vote->reference_id}";

        $message = "*SEBARIS.ID - BUKTI SUARA RESMI*\n\n"
            . "Halo *{$voterName}*,\n"
            . "Terima kasih! Dukungan suara Anda telah resmi terverifikasi dan masuk ke perhitungan:\n\n"
            . "- *Kode Bukti:* {$vote->reference_id}\n"
            . "- *Kandidat:* {$finalistName}\n"
            . "- *Ajang:* {$categoryName}\n"
            . "- *Jumlah Suara:* +{$voteAmount} Suara\n"
            . "- *Total:* {$totalFormatted}\n"
            . "- *Metode:* {$methodLabel}\n\n"
            . "Lihat & unduh E-Receipt resmi Anda di:\n"
            . "{$receiptUrl}\n\n"
            . "_Pesan otomatis dari Sebaris.id_";

        return self::sendMessage($targetPhone, $message, $cfg['token']);
    }
}
