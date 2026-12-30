<?php

namespace App\Services;

use App\Mail\VoteConfirmationMail;
use App\Models\PaymentSetting;
use App\Models\Vote;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\Mail;
use Illuminate\Support\Facades\Schema;
use RuntimeException;

class IpaymuCheckoutService
{
    public static function resolveCredentials(): array
    {
        $envVa = (string) config('services.ipaymu.va', '');
        $envApiKey = (string) config('services.ipaymu.api_key', '');
        $envIsProd = (bool) config('services.ipaymu.is_production', true);

        try {
            if (Schema::hasTable('payment_settings') && Schema::hasColumn('payment_settings', 'ipaymu_va')) {
                $setting = PaymentSetting::current();
                if (!empty($setting->ipaymu_va) && !empty($setting->ipaymu_api_key)) {
                    return [
                        'enabled' => (bool) $setting->ipaymu_enabled,
                        'va' => trim((string) $setting->ipaymu_va),
                        'api_key' => trim((string) $setting->ipaymu_api_key),
                        'is_production' => (bool) ($setting->ipaymu_is_production ?? true),
                    ];
                }
            }
        } catch (\Throwable) {
            // Fall back to config if DB not ready
        }

        return [
            'enabled' => $envVa !== '' && $envApiKey !== '',
            'va' => $envVa,
            'api_key' => $envApiKey,
            'is_production' => $envIsProd,
        ];
    }

    public static function isConfigured(): bool
    {
        $creds = self::resolveCredentials();
        return $creds['enabled'] && $creds['va'] !== '' && $creds['api_key'] !== '';
    }

    public static function baseUrl(?bool $isProduction = null): string
    {
        $prod = $isProduction ?? self::resolveCredentials()['is_production'];
        return $prod ? 'https://my.ipaymu.com' : 'https://sandbox.ipaymu.com';
    }

    /**
     * Generate iPaymu API v2 HMAC-SHA256 signature:
     * StringToSign = METHOD:VA:lowercase(sha256(jsonBody)):APIKEY
     */
    public static function generateSignature(string $method, string $va, string $apiKey, string $jsonBody): string
    {
        $bodyHash = strtolower(hash('sha256', $jsonBody));
        $stringToSign = strtoupper($method) . ':' . $va . ':' . $bodyHash . ':' . $apiKey;

        return hash_hmac('sha256', $stringToSign, $apiKey);
    }

    public static function postApi(string $endpoint, array $payload, ?array $overrideCreds = null): array
    {
        $creds = $overrideCreds ?? self::resolveCredentials();
        $va = trim((string) ($creds['va'] ?? ''));
        $apiKey = trim((string) ($creds['api_key'] ?? ''));
        $isProd = (bool) ($creds['is_production'] ?? true);

        if ($va === '' || $apiKey === '') {
            throw new RuntimeException('Kredensial iPaymu (VA / API Key) belum dikonfigurasi.');
        }

        $jsonBody = empty($payload)
            ? '{}'
            : json_encode($payload, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);

        $signature = self::generateSignature('POST', $va, $apiKey, $jsonBody);
        $timestamp = date('YmdHis');

        $options = [];
        if (defined('CURL_IPRESOLVE_V4') && defined('CURLOPT_IPRESOLVE')) {
            $options['curl'] = [CURLOPT_IPRESOLVE => CURL_IPRESOLVE_V4];
        }

        $response = Http::timeout(15)
            ->withOptions($options)
            ->withHeaders([
                'Accept' => 'application/json',
                'Content-Type' => 'application/json',
                'va' => $va,
                'signature' => $signature,
                'timestamp' => $timestamp,
            ])
            ->withBody($jsonBody, 'application/json')
            ->post(self::baseUrl($isProd) . $endpoint);

        return [
            'http_code' => $response->status(),
            'successful' => $response->successful(),
            'json' => $response->json(),
            'raw' => $response->body(),
        ];
    }

    /**
     * Create iPaymu Redirect Payment v2 session and return checkout URL + SessionID.
     */
    public static function createCheckoutSession(
        Vote $vote,
        string $returnUrl,
        string $cancelUrl,
        string $notifyUrl
    ): array {
        $vote->loadMissing('finalist.category');
        $finalistName = $vote->finalist?->name ?: 'Kandidat';
        $productLabel = mb_substr("Voting {$vote->vote_amount} Suara - {$finalistName}", 0, 100);

        $buyerEmail = ($vote->voter_contact && filter_var($vote->voter_contact, FILTER_VALIDATE_EMAIL))
            ? $vote->voter_contact
            : 'voter@sebarisproject.id';

        $rawPhone = preg_replace('/[^0-9]/', '', (string) ($vote->voter_whatsapp ?: $vote->voter_contact ?: ''));
        if (str_starts_with($rawPhone, '628')) {
            $rawPhone = '0' . substr($rawPhone, 2);
        }
        $buyerPhone = preg_match('/^08[0-9]{7,13}$/', $rawPhone) ? $rawPhone : '081234567890';

        $payload = [
            'product' => [$productLabel],
            'qty' => [1],
            'price' => [(int) $vote->total_price],
            'returnUrl' => $returnUrl,
            'cancelUrl' => $cancelUrl,
            'notifyUrl' => $notifyUrl,
            'referenceId' => $vote->reference_id,
            'buyerName' => mb_substr(trim($vote->voter_name ?: 'Pemilih Sebaris'), 0, 50),
            'buyerEmail' => $buyerEmail,
            'buyerPhone' => $buyerPhone,
        ];

        $res = self::postApi('/api/v2/payment', $payload);
        $data = $res['json'];
        $paymentUrl = (string) ($data['Data']['Url'] ?? $data['Data']['url'] ?? '');
        $sessionId = (string) ($data['Data']['SessionID'] ?? $data['Data']['SessionId'] ?? $data['Data']['sid'] ?? '');

        if (!$res['successful'] || (int) ($data['Status'] ?? 0) !== 200 || $paymentUrl === '') {
            $msg = (string) ($data['Message'] ?? 'Gagal membuat sesi pembayaran iPaymu.');
            Log::error('iPaymu Checkout API failed', [
                'http_code' => $res['http_code'],
                'reference_id' => $vote->reference_id,
                'body' => $data ?? $res['raw'],
            ]);

            if (stripos($msg, 'invalid ip') !== false) {
                throw new RuntimeException(
                    'IP Server belum di-whitelist di dashboard iPaymu. Tambahkan IP server di pengaturan Whitelist IP iPaymu terlebih dahulu.'
                );
            }

            throw new RuntimeException('iPaymu Checkout gagal: ' . $msg);
        }

        return [
            'payment_url' => $paymentUrl,
            'session_id' => $sessionId,
            'raw' => $data,
        ];
    }

    /**
     * Test VA + API Key validity and check whether server IP is whitelisted on iPaymu.
     */
    public static function testConnection(?string $va = null, ?string $apiKey = null, ?bool $isProduction = null): array
    {
        $saved = self::resolveCredentials();
        $creds = [
            'va' => $va !== null && trim($va) !== '' ? trim($va) : $saved['va'],
            'api_key' => $apiKey !== null && trim($apiKey) !== '' ? trim($apiKey) : $saved['api_key'],
            'is_production' => $isProduction ?? $saved['is_production'],
        ];

        if ($creds['va'] === '' || $creds['api_key'] === '') {
            throw new RuntimeException('Masukkan Nomor VA dan API Key iPaymu terlebih dahulu.');
        }

        $methodsRes = self::postApi('/api/v2/payment-method-list', [], $creds);
        $methodsJson = $methodsRes['json'];

        if (!$methodsRes['successful'] || (int) ($methodsJson['Status'] ?? 0) !== 200) {
            $errMsg = (string) ($methodsJson['Message'] ?? 'VA atau API Key iPaymu tidak valid.');
            return [
                'credentials_valid' => false,
                'ip_whitelisted' => false,
                'active_channels' => [],
                'message' => 'Autentikasi iPaymu gagal: ' . $errMsg,
            ];
        }

        $channels = [];
        foreach ($methodsJson['Data'] ?? [] as $group) {
            if (!empty($group['Code'])) {
                $channels[] = strtoupper((string) $group['Code']);
            }
        }

        $histRes = self::postApi('/api/v2/history', ['limit' => 1], $creds);
        $histJson = $histRes['json'];
        $histMsg = (string) ($histJson['Message'] ?? '');
        $ipWhitelisted = stripos($histMsg, 'invalid ip') === false && ((int) ($histJson['Status'] ?? 0) === 200);

        return [
            'credentials_valid' => true,
            'ip_whitelisted' => $ipWhitelisted,
            'active_channels' => $channels,
            'message' => $ipWhitelisted
                ? 'Koneksi iPaymu berhasil! VA, API Key, dan Whitelist IP Server sudah siap menerima pembayaran (' . implode(', ', $channels) . ').'
                : 'VA & API Key iPaymu VALID (' . implode(', ', $channels) . ' aktif), tetapi IP Server (46.202.186.254) belum ditambahkan ke Whitelist IP di dashboard my.ipaymu.com.',
        ];
    }

    public static function checkTransactionById(int|string $transactionId): ?array
    {
        $creds = self::resolveCredentials();
        if ($creds['va'] === '' || $creds['api_key'] === '' || trim((string) $transactionId) === '') {
            return null;
        }

        try {
            $res = self::postApi('/api/v2/transaction', [
                'transactionId' => is_numeric($transactionId) ? (int) $transactionId : (string) $transactionId,
                'account' => $creds['va'],
            ], $creds);

            $json = $res['json'];
            if ($res['successful'] && (int) ($json['Status'] ?? 0) === 200 && is_array($json['Data'] ?? null)) {
                return $json['Data'];
            }
        } catch (\Throwable $e) {
            Log::warning("iPaymu transaction check failed for trxId {$transactionId}: " . $e->getMessage());
        }

        return null;
    }

    /**
     * Authoritatively verify an iPaymu vote order via /api/v2/transaction (or /api/v2/history) and confirm/fail it.
     */
    public static function syncSingleVoteStatus(Vote $vote, ?string $trxIdHint = null): ?Vote
    {
        $creds = self::resolveCredentials();
        if ($creds['va'] === '' || $creds['api_key'] === '') {
            return null;
        }

        $trxId = trim((string) ($trxIdHint ?: $vote->ipaymu_transaction_id ?: ''));
        $txData = null;

        if ($trxId !== '') {
            if ($vote->ipaymu_transaction_id !== $trxId) {
                $vote->update(['ipaymu_transaction_id' => $trxId]);
            }
            $txData = self::checkTransactionById($trxId);
        }

        // If trx_id wasn't stored yet, look up recent merchant history by ReferenceId / SessionId
        if (!$txData) {
            try {
                $histRes = self::postApi('/api/v2/history', ['limit' => 25], $creds);
                $list = $histRes['json']['Data']['Transaction'] ?? $histRes['json']['Data'] ?? [];
                if (is_array($list)) {
                    foreach ($list as $row) {
                        if (!is_array($row)) {
                            continue;
                        }
                        $ref = (string) ($row['ReferenceId'] ?? $row['reference_id'] ?? '');
                        $sid = (string) ($row['SessionId'] ?? $row['Sid'] ?? '');
                        if (
                            ($ref !== '' && $ref === $vote->reference_id) ||
                            ($sid !== '' && $vote->ipaymu_session_id && $sid === $vote->ipaymu_session_id)
                        ) {
                            $foundId = $row['TransactionId'] ?? $row['trx_id'] ?? null;
                            if ($foundId) {
                                $vote->update(['ipaymu_transaction_id' => (string) $foundId]);
                                $txData = self::checkTransactionById($foundId) ?: $row;
                            } else {
                                $txData = $row;
                            }
                            break;
                        }
                    }
                }
            } catch (\Throwable) {
                // Ignore if history IP not whitelisted or transient network error
            }
        }

        if (!is_array($txData)) {
            return null;
        }

        // Verify reference_id matches if provided in response
        $txRef = trim((string) ($txData['ReferenceId'] ?? $txData['reference_id'] ?? ''));
        if ($txRef !== '' && $txRef !== $vote->reference_id) {
            Log::warning("iPaymu trx reference mismatch: expected {$vote->reference_id}, got {$txRef}");
            return null;
        }

        $statusCode = isset($txData['Status']) ? (int) $txData['Status'] : null;
        $statusDesc = strtolower(trim((string) ($txData['StatusDesc'] ?? $txData['PaidStatus'] ?? '')));
        $via = trim((string) ($txData['Via'] ?? ''));
        $channel = trim((string) ($txData['Channel'] ?? ''));
        $channelLabel = trim(strtoupper($via . ($channel !== '' ? " {$channel}" : ''))) ?: 'Online';

        $paidAmount = (int) round((float) ($txData['SubTotal'] ?? $txData['Total'] ?? $vote->total_price));

        if (($statusCode === 1 || $statusDesc === 'berhasil' || $statusDesc === 'paid') && $paidAmount >= (int) $vote->total_price) {
            return self::confirmVoteFromGateway(
                $vote->reference_id,
                (string) ($txData['TransactionId'] ?? $trxId),
                $channelLabel,
                $txData
            );
        }

        if (in_array($statusCode, [-2, 2], true) || in_array($statusDesc, ['expired', 'batal', 'cancelled'], true)) {
            self::failVoteFromGateway(
                $vote->reference_id,
                'Pembayaran iPaymu ' . ($statusDesc ?: 'kedaluwarsa'),
                $txData
            );
        } elseif ($channelLabel !== 'ONLINE' && $vote->ipaymu_payment_channel !== $channelLabel) {
            $vote->update([
                'ipaymu_payment_channel' => $channelLabel,
                'payment_destination_label' => "iPaymu ({$channelLabel})",
            ]);
        }

        return $vote->fresh(['finalist.category', 'user']);
    }

    public static function syncRecentPendingVotes(?int $categoryId = null, int $limit = 8, bool $force = false): int
    {
        $creds = self::resolveCredentials();
        if ($creds['va'] === '' || $creds['api_key'] === '') {
            return 0;
        }

        $lockKey = 'ipaymu.sync_pending.' . ($categoryId ?: 'all');
        if (!$force && !Cache::add($lockKey, 1, 8)) {
            return 0;
        }

        $query = Vote::query()
            ->where('type', 'paid')
            ->where('payment_method', 'ipaymu')
            ->where('status', 'pending')
            ->where('created_at', '>=', now()->subHours(48))
            ->orderByDesc('id')
            ->limit($limit);

        if ($categoryId) {
            $query->whereHas('finalist', fn ($q) => $q->where('category_id', $categoryId));
        }

        $pendingVotes = $query->get();
        $confirmedCount = 0;

        foreach ($pendingVotes as $pending) {
            $perVoteKey = "ipaymu.sync_vote.{$pending->id}";
            if (!$force && !Cache::add($perVoteKey, 1, 6)) {
                continue;
            }
            $updated = self::syncSingleVoteStatus($pending);
            if ($updated && $updated->status === 'confirmed') {
                $confirmedCount++;
            }
        }

        return $confirmedCount;
    }

    public static function confirmVoteFromGateway(
        string $referenceId,
        ?string $transactionId = null,
        ?string $channel = null,
        ?array $gatewayPayload = null
    ): ?Vote {
        $result = DB::transaction(function () use ($referenceId, $transactionId, $channel, $gatewayPayload) {
            $vote = Vote::query()
                ->with(['finalist.category', 'user'])
                ->where('reference_id', $referenceId)
                ->lockForUpdate()
                ->first();

            if (!$vote || $vote->type !== 'paid') {
                return ['vote' => $vote, 'just_confirmed' => false];
            }

            if ($vote->status === 'confirmed') {
                return ['vote' => $vote, 'just_confirmed' => false];
            }

            $channelLabel = $channel ? strtoupper($channel) : 'Online Payment';
            $vote->update([
                'status' => 'confirmed',
                'paid_at' => now(),
                'approved_at' => now(),
                'ipaymu_transaction_id' => $transactionId ?: $vote->ipaymu_transaction_id,
                'ipaymu_payment_channel' => $channel ?: $vote->ipaymu_payment_channel,
                'payment_destination_label' => "iPaymu ({$channelLabel})",
                'gateway_payload' => $gatewayPayload ?? $vote->gateway_payload,
                'rejection_reason' => null,
                'rejected_at' => null,
            ]);

            if ($vote->finalist) {
                $vote->finalist->increment('vote_count', max(1, (int) $vote->vote_amount));
                Cache::forget("public.finalists.{$vote->finalist->category_id}");
            }
            Cache::forget('public.categories.top_champions');
            Cache::forget('public.categories.all');
            Cache::forget('public.events');

            return ['vote' => $vote->fresh(['finalist.category', 'user']), 'just_confirmed' => true];
        });

        $confirmedVote = $result['vote'];
        if ($confirmedVote && $result['just_confirmed']) {
            $contact = $confirmedVote->voter_contact;
            $targetEmail = filter_var($contact, FILTER_VALIDATE_EMAIL)
                ? $contact
                : ($confirmedVote->user?->email ?? null);

            if ($targetEmail && filter_var($targetEmail, FILTER_VALIDATE_EMAIL)) {
                try {
                    Mail::to($targetEmail)->send(new VoteConfirmationMail($confirmedVote));
                } catch (\Throwable $mailErr) {
                    Log::warning("Gagal mengirim email konfirmasi iPaymu ke {$targetEmail}: " . $mailErr->getMessage());
                }
            }

            FonnteService::sendVoteConfirmedNotification($confirmedVote);
            WebPushService::notifyAdminsForVote($confirmedVote, 'ipaymu_confirmed');
        }

        return $confirmedVote;
    }

    public static function failVoteFromGateway(string $referenceId, string $reason, ?array $gatewayPayload = null): void
    {
        DB::transaction(function () use ($referenceId, $reason, $gatewayPayload) {
            $vote = Vote::query()
                ->where('reference_id', $referenceId)
                ->lockForUpdate()
                ->first();

            if (!$vote || $vote->status === 'confirmed') {
                return;
            }

            $vote->update([
                'status' => 'rejected',
                'rejection_reason' => $reason,
                'rejected_at' => now(),
                'gateway_payload' => $gatewayPayload ?? $vote->gateway_payload,
            ]);
        });
    }
}
