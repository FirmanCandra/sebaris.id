<?php

namespace App\Http\Controllers;

use App\Services\DokuCheckoutService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Log;

class DokuWebhookController extends Controller
{
    public function handle(Request $request): JsonResponse
    {
        if (!DokuCheckoutService::verifyWebhookSignature($request)) {
            Log::warning('DOKU Webhook signature mismatch', [
                'path' => $request->path(),
                'client_id' => $request->header('Client-Id'),
                'request_id' => $request->header('Request-Id'),
            ]);

            return response()->json([
                'status' => 'FAILED',
                'message' => 'Invalid signature',
            ], 401);
        }

        $payload = json_decode($request->getContent(), true);
        if (!is_array($payload)) {
            return response()->json(['status' => 'OK'], 200);
        }

        $invoiceNumber = (string) ($payload['order']['invoice_number'] ?? '');
        $transactionStatus = strtoupper((string) ($payload['transaction']['status'] ?? ''));
        $channelId = $payload['channel']['id'] ?? ($payload['service']['id'] ?? null);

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

        return response()->json(['status' => 'OK'], 200);
    }
}
