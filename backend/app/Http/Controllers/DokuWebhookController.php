<?php

namespace App\Http\Controllers;

use App\Models\Vote;
use App\Services\DokuCheckoutService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Log;

class DokuWebhookController extends Controller
{
    public function handle(Request $request): JsonResponse
    {
        $rawContent = $request->getContent();
        $payload = json_decode($rawContent, true);
        if (!is_array($payload)) {
            $payload = $request->all();
        }

        // Extract invoice / reference ID across Jokul Non-SNAP, BI-SNAP VA, and Legacy O2O notifications
        $invoiceNumber = trim((string) (
            $payload['order']['invoice_number']
            ?? $payload['trxId']
            ?? $payload['additionalInfo']['invoice_number']
            ?? $payload['additionalInfo']['trxId']
            ?? $request->input('TRANSIDMERCHANT', '')
        ));

        $isJokulVerified = DokuCheckoutService::verifyWebhookSignature($request);

        if ($isJokulVerified) {
            $transactionStatus = strtoupper((string) ($payload['transaction']['status'] ?? ''));
            $channelId = $payload['channel']['id']
                ?? $payload['transaction']['payment_channel']
                ?? $payload['service']['id']
                ?? null;

            if ($invoiceNumber !== '') {
                if ($transactionStatus === 'SUCCESS') {
                    DokuCheckoutService::confirmVoteFromGateway(
                        $invoiceNumber,
                        is_string($channelId) ? $channelId : null,
                        $payload
                    );
                } elseif (in_array($transactionStatus, ['FAILED', 'EXPIRED'], true)) {
                    DokuCheckoutService::failVoteFromGateway(
                        $invoiceNumber,
                        'Pembayaran DOKU ' . strtolower($transactionStatus),
                        $payload
                    );
                }
            }

            return response()->json([
                'status' => 'OK',
                'responseCode' => '2002500',
                'responseMessage' => 'Success',
            ], 200);
        }

        // Fallback for BI-SNAP Virtual Account / Legacy notifications (which use X-SIGNATURE or WORDS instead of Jokul Signature):
        // Never trust the incoming body directly; instead verify authoritative status via DOKU Order Status API using our Secret Key!
        if ($invoiceNumber !== '' && DokuCheckoutService::isConfigured()) {
            $exists = Vote::query()
                ->where('reference_id', $invoiceNumber)
                ->orWhere('doku_invoice_number', $invoiceNumber)
                ->exists();

            if ($exists) {
                DokuCheckoutService::syncSingleVoteStatus($invoiceNumber);

                return response()->json([
                    'status' => 'OK',
                    'responseCode' => '2002500',
                    'responseMessage' => 'Success',
                ], 200);
            }
        }

        // If SNAP sent virtualAccountNo without invoiceNumber, sync recent pending DOKU votes via DOKU Order Status API
        if (($request->hasHeader('X-SIGNATURE') || isset($payload['virtualAccountNo'])) && DokuCheckoutService::isConfigured()) {
            DokuCheckoutService::syncRecentPendingVotes(null, 10, true);

            return response()->json([
                'status' => 'OK',
                'responseCode' => '2002500',
                'responseMessage' => 'Success',
            ], 200);
        }

        Log::warning('DOKU Webhook unverified request rejected', [
            'path' => $request->path(),
            'request_uri' => $request->server('REQUEST_URI'),
            'client_id' => $request->header('Client-Id'),
            'has_x_signature' => $request->hasHeader('X-SIGNATURE'),
            'invoice' => $invoiceNumber,
        ]);

        return response()->json([
            'status' => 'FAILED',
            'message' => 'Invalid signature',
        ], 401);
    }
}
