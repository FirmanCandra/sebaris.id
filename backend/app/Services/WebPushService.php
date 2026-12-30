<?php

namespace App\Services;

use App\Models\AdminPushSubscription;
use App\Models\PaymentSetting;
use App\Models\Vote;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\Schema;
use RuntimeException;

class WebPushService
{
    private const SUBJECT = 'mailto:info@sebarisproject.id';

    public static function base64UrlEncode(string $data): string
    {
        return rtrim(strtr(base64_encode($data), '+/', '-_'), '=');
    }

    public static function base64UrlDecode(string $data): string
    {
        $remainder = strlen($data) % 4;
        if ($remainder > 0) {
            $data .= str_repeat('=', 4 - $remainder);
        }

        return base64_decode(strtr($data, '-_', '+/'), true) ?: '';
    }

    private static function resolveOpenSslConfigPath(): ?string
    {
        $candidates = [
            getenv('OPENSSL_CONF') ?: null,
            dirname(PHP_BINARY) . '/extras/ssl/openssl.cnf',
            dirname(PHP_BINARY) . '/../extras/ssl/openssl.cnf',
            'C:/laragon/bin/php/openssl.cnf',
        ];

        foreach ($candidates as $path) {
            if ($path && file_exists($path)) {
                return $path;
            }
        }

        return null;
    }

    private static function createEcKeyPair()
    {
        $args = [
            'curve_name' => 'prime256v1',
            'private_key_type' => OPENSSL_KEYTYPE_EC,
        ];

        $key = @openssl_pkey_new($args);
        if ($key !== false) {
            return $key;
        }

        $cnf = self::resolveOpenSslConfigPath();
        if ($cnf) {
            $args['config'] = $cnf;
            $key = @openssl_pkey_new($args);
            if ($key !== false) {
                return $key;
            }
        }

        throw new RuntimeException('Gagal membuat kunci EC P-256 OpenSSL untuk Web Push.');
    }

    private static function exportPrivatePem($key): string
    {
        $pem = '';
        if (@openssl_pkey_export($key, $pem)) {
            return $pem;
        }

        $cnf = self::resolveOpenSslConfigPath();
        if ($cnf && @openssl_pkey_export($key, $pem, null, ['config' => $cnf])) {
            return $pem;
        }

        throw new RuntimeException('Gagal mengekspor private key PEM untuk Web Push.');
    }

    /**
     * Get or generate persistent VAPID EC P-256 keypair stored in payment_settings.
     */
    public static function ensureVapidKeys(): array
    {
        $setting = PaymentSetting::current();

        if (!empty($setting->vapid_public_key) && !empty($setting->vapid_private_pem)) {
            return [
                'public_key' => $setting->vapid_public_key,
                'private_pem' => $setting->vapid_private_pem,
            ];
        }

        $key = self::createEcKeyPair();
        $details = openssl_pkey_get_details($key);
        $x = str_pad($details['ec']['x'] ?? '', 32, "\x00", STR_PAD_LEFT);
        $y = str_pad($details['ec']['y'] ?? '', 32, "\x00", STR_PAD_LEFT);
        $rawPublic = "\x04" . $x . $y;

        $publicKeyB64 = self::base64UrlEncode($rawPublic);
        $privatePem = self::exportPrivatePem($key);

        if (Schema::hasColumn('payment_settings', 'vapid_public_key')) {
            $setting->update([
                'vapid_public_key' => $publicKeyB64,
                'vapid_private_pem' => $privatePem,
            ]);
        }

        return [
            'public_key' => $publicKeyB64,
            'private_pem' => $privatePem,
        ];
    }

    public static function getPublicKey(): string
    {
        return self::ensureVapidKeys()['public_key'];
    }

    /**
     * Convert ASN.1 DER ECDSA signature into raw 64-byte IEEE P1363 (R || S) for ES256 JWT.
     */
    public static function derToRawEcdsa(string $der): string
    {
        if (strlen($der) < 8 || ord($der[0]) !== 0x30) {
            throw new RuntimeException('Format signature DER ECDSA tidak valid.');
        }

        $offset = 2;
        if (ord($der[1]) & 0x80) {
            $offset += (ord($der[1]) & 0x7f);
        }

        if (ord($der[$offset]) !== 0x02) {
            throw new RuntimeException('Komponen R ECDSA tidak valid.');
        }
        $rLen = ord($der[$offset + 1]);
        $r = substr($der, $offset + 2, $rLen);
        $offset += 2 + $rLen;

        if (ord($der[$offset]) !== 0x02) {
            throw new RuntimeException('Komponen S ECDSA tidak valid.');
        }
        $sLen = ord($der[$offset + 1]);
        $s = substr($der, $offset + 2, $sLen);

        $r = str_pad(ltrim($r, "\x00"), 32, "\x00", STR_PAD_LEFT);
        $s = str_pad(ltrim($s, "\x00"), 32, "\x00", STR_PAD_LEFT);

        return substr($r, -32) . substr($s, -32);
    }

    public static function buildVapidJwt(string $endpoint, string $privatePem, string $subject = self::SUBJECT): string
    {
        $parts = parse_url($endpoint);
        $scheme = $parts['scheme'] ?? 'https';
        $host = $parts['host'] ?? '';
        $port = isset($parts['port']) ? ':' . $parts['port'] : '';
        $audience = "{$scheme}://{$host}{$port}";

        $header = ['typ' => 'JWT', 'alg' => 'ES256'];
        $claims = [
            'aud' => $audience,
            'exp' => time() + 43200,
            'sub' => $subject,
        ];

        $signingInput = self::base64UrlEncode(json_encode($header, JSON_UNESCAPED_SLASHES))
            . '.'
            . self::base64UrlEncode(json_encode($claims, JSON_UNESCAPED_SLASHES));

        $privateKey = openssl_pkey_get_private($privatePem);
        if (!$privateKey) {
            throw new RuntimeException('VAPID private key PEM tidak dapat dimuat.');
        }

        $derSignature = '';
        if (!openssl_sign($signingInput, $derSignature, $privateKey, OPENSSL_ALGO_SHA256)) {
            throw new RuntimeException('Gagal menandatangani token VAPID ES256.');
        }

        $rawSignature = self::derToRawEcdsa($derSignature);

        return $signingInput . '.' . self::base64UrlEncode($rawSignature);
    }

    /**
     * Encrypt Web Push payload according to RFC 8291 (aes128gcm).
     */
    public static function encryptPayload(string $payload, string $uaPublicB64, string $uaAuthB64): string
    {
        $uaPublicKey = self::base64UrlDecode($uaPublicB64);
        $authSecret = self::base64UrlDecode($uaAuthB64);

        if (strlen($uaPublicKey) !== 65 || $uaPublicKey[0] !== "\x04") {
            throw new RuntimeException('Kunci p256dh subscriber tidak valid.');
        }
        if (strlen($authSecret) !== 16) {
            throw new RuntimeException('Auth secret subscriber tidak valid.');
        }

        // ASN.1 SubjectPublicKeyInfo header for uncompressed P-256 EC public key
        $spkiDer = hex2bin('3059301306072a8648ce3d020106082a8648ce3d030107034200') . $uaPublicKey;
        $uaPublicPem = "-----BEGIN PUBLIC KEY-----\n"
            . chunk_split(base64_encode($spkiDer), 64, "\n")
            . "-----END PUBLIC KEY-----\n";

        $localKey = self::createEcKeyPair();
        $localDetails = openssl_pkey_get_details($localKey);
        $asPublicKey = "\x04"
            . str_pad($localDetails['ec']['x'] ?? '', 32, "\x00", STR_PAD_LEFT)
            . str_pad($localDetails['ec']['y'] ?? '', 32, "\x00", STR_PAD_LEFT);

        $sharedSecret = openssl_pkey_derive($uaPublicPem, $localKey, 32);
        if ($sharedSecret === false) {
            throw new RuntimeException('Gagal menghitung shared secret ECDH.');
        }
        $sharedSecret = str_pad($sharedSecret, 32, "\x00", STR_PAD_LEFT);

        $salt = random_bytes(16);
        $ikmInfo = "WebPush: info\x00" . $uaPublicKey . $asPublicKey;
        $ikm = hash_hkdf('sha256', $sharedSecret, 32, $ikmInfo, $authSecret);
        $cek = hash_hkdf('sha256', $ikm, 16, "Content-Encoding: aes128gcm\x00", $salt);
        $nonce = hash_hkdf('sha256', $ikm, 12, "Content-Encoding: nonce\x00", $salt);

        $tag = '';
        $ciphertext = openssl_encrypt(
            $payload . "\x02",
            'aes-128-gcm',
            $cek,
            OPENSSL_RAW_DATA,
            $nonce,
            $tag,
            '',
            16
        );

        if ($ciphertext === false || strlen($tag) !== 16) {
            throw new RuntimeException('Enkripsi AES-128-GCM Web Push gagal.');
        }

        $header = $salt . pack('N', 4096) . chr(strlen($asPublicKey)) . $asPublicKey;

        return $header . $ciphertext . $tag;
    }

    /**
     * Broadcast a notification payload to all active admin push subscriptions (or one admin).
     */
    public static function sendToAdmins(array $payloadData, ?int $onlyAdminId = null): array
    {
        if (!Schema::hasTable('admin_push_subscriptions')) {
            return ['sent' => 0, 'failed' => 0, 'removed' => 0];
        }

        $query = AdminPushSubscription::query();
        if ($onlyAdminId !== null) {
            $query->where('admin_id', $onlyAdminId);
        }

        $subscriptions = $query->get();
        if ($subscriptions->isEmpty()) {
            return ['sent' => 0, 'failed' => 0, 'removed' => 0];
        }

        try {
            $vapid = self::ensureVapidKeys();
        } catch (\Throwable $e) {
            Log::warning('WebPush VAPID setup gagal: ' . $e->getMessage());
            return ['sent' => 0, 'failed' => $subscriptions->count(), 'removed' => 0];
        }

        $jsonPayload = json_encode($payloadData, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);

        $multi = curl_multi_init();
        $handles = [];

        foreach ($subscriptions as $sub) {
            try {
                $encryptedBody = self::encryptPayload($jsonPayload, $sub->p256dh, $sub->auth);
                $jwt = self::buildVapidJwt($sub->endpoint, $vapid['private_pem']);

                $ch = curl_init($sub->endpoint);
                curl_setopt_array($ch, [
                    CURLOPT_POST => true,
                    CURLOPT_POSTFIELDS => $encryptedBody,
                    CURLOPT_RETURNTRANSFER => true,
                    CURLOPT_CONNECTTIMEOUT => 3,
                    CURLOPT_TIMEOUT => 6,
                    CURLOPT_HTTPHEADER => [
                        'Content-Type: application/octet-stream',
                        'Content-Encoding: aes128gcm',
                        'TTL: 86400',
                        'Urgency: high',
                        "Authorization: vapid t={$jwt}, k={$vapid['public_key']}",
                        'Content-Length: ' . strlen($encryptedBody),
                    ],
                ]);
                curl_multi_add_handle($multi, $ch);
                $handles[] = ['ch' => $ch, 'sub' => $sub];
            } catch (\Throwable $e) {
                Log::warning("WebPush enkripsi gagal untuk subscription #{$sub->id}: " . $e->getMessage());
            }
        }

        $active = null;
        do {
            $mrc = curl_multi_exec($multi, $active);
            if ($active) {
                curl_multi_select($multi, 0.5);
            }
        } while ($active && $mrc === CURLM_OK);

        $sent = 0;
        $failed = 0;
        $removed = 0;
        $now = now();

        foreach ($handles as $entry) {
            $ch = $entry['ch'];
            /** @var AdminPushSubscription $sub */
            $sub = $entry['sub'];
            $statusCode = (int) curl_getinfo($ch, CURLINFO_HTTP_CODE);
            $curlErr = curl_error($ch);

            if ($statusCode >= 200 && $statusCode < 300) {
                $sent++;
                $sub->update(['last_notified_at' => $now]);
            } elseif (in_array($statusCode, [404, 410], true)) {
                $removed++;
                $sub->delete();
            } else {
                $failed++;
                Log::warning("WebPush gagal ke subscription #{$sub->id} (HTTP {$statusCode}): {$curlErr}");
            }

            curl_multi_remove_handle($multi, $ch);
            curl_close($ch);
        }

        curl_multi_close($multi);

        return [
            'sent' => $sent,
            'failed' => $failed,
            'removed' => $removed,
        ];
    }

    /**
     * Notify subscribed admin devices about incoming vote / payment proof activity.
     */
    public static function notifyAdminsForVote(Vote $vote, string $eventType = 'free_confirmed'): void
    {
        try {
            $vote->loadMissing('finalist.category');
            $finalistName = $vote->finalist?->name ?: 'Kandidat';
            $categoryName = $vote->finalist?->category?->name ?: 'E-Voting';
            $voterName = $vote->is_anonymous ? 'Pendukung Anonim' : ($vote->voter_name ?: 'Pemilih');
            $formattedPrice = 'Rp ' . number_format((int) $vote->total_price, 0, ',', '.');
            $votesCount = (int) $vote->vote_amount;

            if ($eventType === 'waiting_approval') {
                $title = "Bukti Bayar Masuk! {$formattedPrice} (+{$votesCount} Suara)";
                $body = "{$voterName} → {$finalistName} ({$categoryName}). Ketuk untuk verifikasi.";
                $url = '/admin/payments';
            } elseif ($eventType === 'ipaymu_confirmed') {
                $title = "iPaymu Lunas! +{$votesCount} Suara ({$formattedPrice})";
                $body = "{$voterName} → {$finalistName} ({$categoryName}).";
                $url = '/admin/payments';
            } elseif ($eventType === 'doku_confirmed') {
                $title = "DOKU Lunas! +{$votesCount} Suara ({$formattedPrice})";
                $body = "{$voterName} → {$finalistName} ({$categoryName}).";
                $url = '/admin/payments';
            } else {
                $title = "Vote Baru Masuk (+{$votesCount} Suara)";
                $body = "{$voterName} mendukung {$finalistName} ({$categoryName}).";
                $url = '/admin/payments';
            }

            self::sendToAdmins([
                'title' => $title,
                'body' => $body,
                'url' => $url,
                'tag' => "sebaris-vote-{$vote->reference_id}-{$eventType}",
                'reference_id' => $vote->reference_id,
                'event_type' => $eventType,
                'timestamp' => now()->timestamp * 1000,
            ]);
        } catch (\Throwable $e) {
            Log::warning('Gagal mengirim WebPush notifikasi vote ke admin: ' . $e->getMessage());
        }
    }
}
