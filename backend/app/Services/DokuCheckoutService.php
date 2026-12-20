<?php

namespace App\Services;

use App\Mail\VoteConfirmationMail;
use App\Models\PaymentSetting;
use App\Models\Vote;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\Mail;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;
use RuntimeException;

class DokuCheckoutService
{
    public static function resolveCredentials(): array
    {
        $envClientId = (string) config('services.doku.client_id', '');
        $envSecretKey = (string) config('services.doku.secret_key', '');
        $envIsProd = (bool) config('services.doku.is_production', false);

        try {
            if (Schema::hasTable('payment_settings') && Schema::hasColumn('payment_settings', 'doku_client_id')) {
                $setting = PaymentSetting::current();
                if (!empty($setting->doku_client_id) && !empty($setting->doku_secret_key)) {
                    return [
                        'enabled' => (bool) $setting->doku_enabled,
                        'client_id' => (string) $setting->doku_client_id,
                        'secret_key' => (string) $setting->doku_secret_key,
                        'is_production' => (bool) $setting->doku_is_production,
                    ];
                }
            }
        } catch (\Throwable) {
            // Fall back to .env if DB is not migrated yet
        }

        return [
            'enabled' => $envClientId !== '' && $envSecretKey !== '',
            'client_id' => $envClientId,
            'secret_key' => $envSecretKey,
            'is_production' => $envIsProd,
        ];
    }

    public static function isConfigured(): bool
    {
        $creds = self::resolveCredentials();
        return $creds['enabled'] && $creds['client_id'] !== '' && $creds['secret_key'] !== '';
    }

    public static function baseUrl(): string
    {
        return self::resolveCredentials()['is_production']
            ? 'https://api.doku.com'
            : 'https://api-sandbox.doku.com';
    }

    /**
     * Generate DOKU Jokul API v2 HMAC-SHA256 signature.
     */
    public static function generateSignature(
        string $clientId,
        string $secretKey,
        string $requestId,
        string $requestTimestamp,
        string $requestTarget,
        string $rawBody
    ): string {
        $digest = base64_encode(hash('sha256', $rawBody, true));

        $componentString = "Client-Id:{$clientId}\n"
            . "Request-Id:{$requestId}\n"
            . "Request-Timestamp:{$requestTimestamp}\n"
            . "Request-Target:{$requestTarget}\n"
            . "Digest:{$digest}";

        return 'HMACSHA256=' . base64_encode(hash_hmac('sha256', $componentString, $secretKey, true));
    }

    /**
     * Create a DOKU Checkout payment session and return the hosted payment URL.
     *
     * @throws RuntimeException
     */
    public static function createCheckoutSession(Vote $vote, string $callbackUrl, ?string $cancelUrl = null): array
    {
        $creds = self::resolveCredentials();
        $clientId = $creds['client_id'];
        $secretKey = $creds['secret_key'];

        if ($clientId === '' || $secretKey === '') {
            throw new RuntimeException('Kredensial DOKU (DOKU_CLIENT_ID / DOKU_SECRET_KEY) belum dikonfigurasi.');
        }

        $requestId = (string) Str::uuid();
        $requestTimestamp = gmdate('Y-m-d\TH:i:s\Z');
        $requestTarget = '/checkout/v1/payment';

        $customer = [
            'id' => (string) ($vote->user_id ?: 'GUEST-' . $vote->id),
            'name' => mb_substr(trim($vote->voter_name ?: 'Pemilih Sebaris'), 0, 50),
        ];

        if ($vote->voter_contact && filter_var($vote->voter_contact, FILTER_VALIDATE_EMAIL)) {
            $customer['email'] = $vote->voter_contact;
        }
        if ($vote->voter_whatsapp) {
            $wa = preg_replace('/[^0-9]/', '', $vote->voter_whatsapp);
            if (str_starts_with($wa, '08')) {
                $wa = '62' . substr($wa, 1);
            }
            if ($wa !== '') {
                $customer['phone'] = $wa;
            }
        }

        $payload = [
            'order' => [
                'amount' => (int) $vote->total_price,
                'invoice_number' => $vote->reference_id,
                'currency' => 'IDR',
                'callback_url' => $callbackUrl,
                'callback_url_cancel' => $cancelUrl ?: $callbackUrl,
                'auto_redirect' => true,
            ],
            'payment' => [
                'payment_due_date' => 60,
            ],
            'customer' => $customer,
        ];

        $jsonBody = json_encode($payload, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
        $signature = self::generateSignature(
            $clientId,
            $secretKey,
            $requestId,
            $requestTimestamp,
            $requestTarget,
            $jsonBody
        );

        $response = Http::timeout(20)
            ->withHeaders([
                'Client-Id' => $clientId,
                'Request-Id' => $requestId,
                'Request-Timestamp' => $requestTimestamp,
                'Signature' => $signature,
                'Content-Type' => 'application/json',
            ])
            ->withBody($jsonBody, 'application/json')
            ->post(self::baseUrl() . $requestTarget);

        $data = $response->json();

        if (!$response->successful() || empty($data['response']['payment']['url'])) {
            Log::error('DOKU Checkout API failed', [
                'status' => $response->status(),
                'invoice' => $vote->reference_id,
                'body' => $data ?? $response->body(),
            ]);

            $rawErr = $data['error']['message'] ?? $data['message'] ?? null;
            if (is_array($rawErr)) {
                $errMsg = implode(', ', array_filter($rawErr, 'is_string'));
            } elseif (is_string($rawErr) && $rawErr !== '') {
                $errMsg = $rawErr;
            } else {
                $errMsg = 'Gagal membuat sesi pembayaran DOKU. Silakan coba beberapa saat lagi.';
            }

            throw new RuntimeException($errMsg);
        }

        return [
            'payment_url' => $data['response']['payment']['url'],
            'token_id' => $data['response']['payment']['token_id'] ?? null,
            'expired_date' => $data['response']['payment']['expired_date'] ?? null,
            'raw' => $data,
        ];
    }

    /**
     * Verify incoming DOKU HTTP Notification webhook signature.
     * Supports raw REQUEST_URI, Request-Target header, and Laravel path behind Apache/LiteSpeed rewrites.
     */
    public static function verifyWebhookSignature(Request $request): bool
    {
        $secretKey = self::resolveCredentials()['secret_key'];
        if ($secretKey === '') {
            return false;
        }

        $clientId = (string) $request->header('Client-Id', '');
        $requestId = (string) $request->header('Request-Id', '');
        $requestTimestamp = (string) $request->header('Request-Timestamp', '');
        $incomingSignature = (string) $request->header('Signature', '');

        if ($clientId === '' || $requestId === '' || $requestTimestamp === '' || $incomingSignature === '') {
            return false;
        }

        $rawBody = $request->getContent();

        $rawRequestUriPath = parse_url((string) $request->server('REQUEST_URI', ''), PHP_URL_PATH);
        $laravelPath = '/' . ltrim($request->path(), '/');
        $headerTarget = (string) $request->header('Request-Target', '');

        $candidatePaths = array_values(array_unique(array_filter([
            is_string($rawRequestUriPath) ? $rawRequestUriPath : null,
            $laravelPath,
            $headerTarget !== '' ? $headerTarget : null,
        ])));

        foreach ($candidatePaths as $targetPath) {
            $expectedSignature = self::generateSignature(
                $clientId,
                $secretKey,
                $requestId,
                $requestTimestamp,
                $targetPath,
                $rawBody
            );

            if (hash_equals($expectedSignature, $incomingSignature)) {
                return true;
            }
        }

        return false;
    }

    /**
     * Query DOKU Order Status API as a fallback if user returns before webhook arrives.
     */
    public static function checkOrderStatus(string $invoiceNumber): ?array
    {
        $creds = self::resolveCredentials();
        $clientId = $creds['client_id'];
        $secretKey = $creds['secret_key'];

        if ($clientId === '' || $secretKey === '') {
            return null;
        }

        $requestId = (string) Str::uuid();
        $requestTimestamp = gmdate('Y-m-d\TH:i:s\Z');
        $requestTarget = "/orders/v1/status/{$invoiceNumber}";

        $componentString = "Client-Id:{$clientId}\n"
            . "Request-Id:{$requestId}\n"
            . "Request-Timestamp:{$requestTimestamp}\n"
            . "Request-Target:{$requestTarget}";

        $signature = 'HMACSHA256=' . base64_encode(hash_hmac('sha256', $componentString, $secretKey, true));

        try {
            $response = Http::timeout(10)
                ->withHeaders([
                    'Client-Id' => $clientId,
                    'Request-Id' => $requestId,
                    'Request-Timestamp' => $requestTimestamp,
                    'Signature' => $signature,
                ])
                ->get(self::baseUrl() . $requestTarget);

            return $response->successful() ? $response->json() : null;
        } catch (\Throwable $e) {
            Log::warning("DOKU status check failed for {$invoiceNumber}: " . $e->getMessage());
            return null;
        }
    }

    /**
     * Query DOKU Order Status API for a single reference/invoice and apply confirmation/expiry atomically.
     */
    public static function syncSingleVoteStatus(string $referenceId): ?Vote
    {
        if (!self::isConfigured() || trim($referenceId) === '') {
            return null;
        }

        $statusData = self::checkOrderStatus($referenceId);
        if (!is_array($statusData)) {
            return null;
        }

        $txStatus = strtoupper((string) ($statusData['transaction']['status'] ?? ''));
        $orderStatus = strtoupper((string) ($statusData['order']['status'] ?? ''));
        $channel = $statusData['transaction']['payment_channel']
            ?? $statusData['channel']['id']
            ?? $statusData['acquirer']['id']
            ?? $statusData['service']['id']
            ?? null;

        if ($txStatus === 'SUCCESS') {
            return self::confirmVoteFromGateway(
                $referenceId,
                is_string($channel) ? $channel : null,
                $statusData
            );
        }

        if (in_array($txStatus, ['FAILED', 'EXPIRED'], true) || $orderStatus === 'ORDER_EXPIRED') {
            self::failVoteFromGateway(
                $referenceId,
                'Pembayaran DOKU ' . strtolower($txStatus ?: 'expired'),
                $statusData
            );
        }

        return Vote::query()->where('reference_id', $referenceId)->first();
    }

    /**
     * Auto-sync recent pending DOKU votes against DOKU Order Status API.
     * Throttled via cache unless $force = true so public endpoints stay fast.
     */
    public static function syncRecentPendingVotes(?int $categoryId = null, int $limit = 6, bool $force = false): int
    {
        if (!self::isConfigured()) {
            return 0;
        }

        $lockKey = 'doku.autosync.' . ($categoryId ?: 'global');
        if (!$force && !Cache::add($lockKey, 1, 8)) {
            return 0;
        }

        $query = Vote::query()
            ->where('type', 'paid')
            ->where('payment_method', 'doku')
            ->where('status', 'pending')
            ->where('created_at', '>=', now()->subHours(24))
            ->latest();

        if ($categoryId) {
            $query->whereHas('finalist', fn ($q) => $q->where('category_id', $categoryId));
        }

        $pendingVotes = $query->limit(max(1, min(20, $limit)))->get(['id', 'reference_id']);
        $confirmedCount = 0;

        foreach ($pendingVotes as $pending) {
            if (!$pending->reference_id) {
                continue;
            }
            $perVoteKey = 'doku.ordercheck.' . $pending->reference_id;
            if (!$force && !Cache::add($perVoteKey, 1, 6)) {
                continue;
            }
            $synced = self::syncSingleVoteStatus($pending->reference_id);
            if ($synced && $synced->status === 'confirmed') {
                $confirmedCount++;
            }
        }

        return $confirmedCount;
    }

    /**
     * Atomically confirm a DOKU-paid vote and increment finalist vote count.
     */
    public static function confirmVoteFromGateway(string $referenceId, ?string $channel = null, ?array $gatewayPayload = null): ?Vote
    {
        $result = DB::transaction(function () use ($referenceId, $channel, $gatewayPayload) {
            $vote = Vote::query()
                ->with(['finalist.category', 'user'])
                ->where('reference_id', $referenceId)
                ->orWhere('doku_invoice_number', $referenceId)
                ->lockForUpdate()
                ->first();

            if (!$vote || $vote->type !== 'paid') {
                return ['vote' => null, 'just_confirmed' => false];
            }

            if ($vote->status === 'confirmed') {
                return ['vote' => $vote, 'just_confirmed' => false];
            }

            $channelLabel = $channel ? strtoupper($channel) : 'Online Payment';
            $vote->update([
                'status' => 'confirmed',
                'paid_at' => now(),
                'approved_at' => now(),
                'doku_payment_channel' => $channel ?: $vote->doku_payment_channel,
                'payment_destination_label' => "DOKU ({$channelLabel})",
                'gateway_payload' => $gatewayPayload ?? $vote->gateway_payload,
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
                    Log::warning("Gagal mengirim email konfirmasi DOKU ke {$targetEmail}: " . $mailErr->getMessage());
                }
            }

            FonnteService::sendVoteConfirmedNotification($confirmedVote);
            WebPushService::notifyAdminsForVote($confirmedVote, 'doku_confirmed');
        }

        return $confirmedVote;
    }

    /**
     * Mark a pending DOKU vote as rejected/expired if gateway reports failure.
     */
    public static function failVoteFromGateway(string $referenceId, string $reason, ?array $gatewayPayload = null): void
    {
        DB::transaction(function () use ($referenceId, $reason, $gatewayPayload) {
            $vote = Vote::query()
                ->where('reference_id', $referenceId)
                ->orWhere('doku_invoice_number', $referenceId)
                ->lockForUpdate()
                ->first();

            if (!$vote || $vote->status !== 'pending') {
                return;
            }

            $vote->update([
                'status' => 'rejected',
                'rejected_at' => now(),
                'rejection_reason' => $reason,
                'gateway_payload' => $gatewayPayload ?? $vote->gateway_payload,
            ]);
        });
    }
}
